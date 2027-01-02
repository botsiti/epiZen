import { Prec } from '@codemirror/state';
import { keymap, type EditorView } from '@codemirror/view';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import * as vaultApi from '../../lib/api';
import type { VaultFile } from '../../lib/api';
import type { LinkTarget } from '../../lib/completion';
import { extractHeadings, type HeadingIndex, type NoteHeading } from '../../lib/headingLinks';
import { bodyWithoutCover, type KindSpec } from '../../lib/library';
import type { WikilinkMatch } from '../../lib/links';
import { flushLiveEditors, registerLiveEditor, type RegisteredEditor } from '../../lib/editorRegistry';
import { createBlockPickerSource, createNoteLinkAdapters } from '../../lib/noteLinkAdapters';
import { flushBeforeClose, registerNoteDraft, trackSave } from '../../lib/saving';
import { lineEnding } from '../../lib/text';
import { composeThoughtsOverlay, firstThoughtLead, locateJumpInThoughts, splitThoughts } from '../../lib/thoughts';
import { applyExternalSyncToView } from '../editor/editorSync';
import { Editor } from '../Editor';
import { useSaveTimer } from '../useSaveTimer';
import { NoteMarkdown, type HeadingJump } from '../NoteMarkdown';
import { order } from '../periodic/effects';

interface Props {
  spec: KindSpec;
  path: string;
  vaultRoot?: string;
  /** The note as it is now. */
  text: string;
  files: VaultFile[];
  /** Per-note heading index for cross-note heading links, autocomplete, and validation. */
  headings?: HeadingIndex;
  /** Vault note texts for lazy on-demand block lookup. */
  texts?: ReadonlyMap<string, string>;
  /** Incoming heading or block jump targeting this media note. */
  scrollToHeading?: HeadingJump;
  /** The cover's embed in the note's body: the hero shows it, so the text doesn't again. */
  cover?: WikilinkMatch;
  onOpenLink: (target: string, fromPath: string, newTab?: boolean) => void;
  /** Called once saved edits settle so heading renames propagate across incoming links. */
  onHeadingSettled?: (path: string, before: readonly NoteHeading[], after: readonly NoteHeading[]) => Promise<void> | void;
  /** Quiet in-card affordance to open the right sidebar Relationships / Backlinks / Neighborhood panel. */
  onOpenConnections?: () => void;
  /** Notifies workspace when a closed target note receives a new ^block-id via CAS write. */
  onExternalNoteUpdated?: (path: string, text: string) => void;
  linkTargets: LinkTarget[];
  /** Rewrites the end of the note the page owns from `before` to `after` (see `replaceThoughts`); rejects with why it couldn't. */
  onSave: (before: string, after: string) => Promise<void>;
  /** The page was left with text that couldn't be saved. */
  onUnsaved: (thoughts: string, message: string) => void;
  /**
   * Hands over a flush while the text is open for writing (`undefined` once it closes): it saves
   * what is left and resolves to whether all of it is in the note.
   */
  onFlush?: (flush: (() => Promise<boolean>) | undefined) => void;
}

/**
 * What was thought of it: the note's own text, under its properties, its overview link and its
 * cover, written right here like any note. A click on the text (or on "Write") opens it for
 * writing; it saves on its own after a short pause, and Done, Escape or ⌘↵ closes it once saved.
 * The lines above the text are never touched.
 */
export function Thoughts({
  spec,
  path,
  vaultRoot,
  text,
  files,
  headings,
  texts,
  scrollToHeading,
  cover,
  onOpenLink,
  onHeadingSettled,
  onOpenConnections,
  onExternalNoteUpdated,
  linkTargets,
  onSave,
  onUnsaved,
  onFlush,
}: Props) {
  const [editing, setEditing] = useState(false);
  const parts = useMemo(() => splitThoughts(text), [text]);
  // The hero shows the cover: it is left out of whichever part holds it.
  const inLinks = cover !== undefined && cover.index < parts.links.length;
  const links = bodyWithoutCover(parts.links, inLinks ? cover : undefined).trim();
  const shown = bodyWithoutCover(parts.thoughts, cover && !inLinks ? { ...cover, index: cover.index - parts.links.length } : undefined).trim();
  // A note with mixed line endings is only shown: saving would change lines that weren't touched.
  const separator = lineEnding(text);
  const jumpRegion = useMemo(
    () => (scrollToHeading ? locateJumpInThoughts(text, scrollToHeading, cover) : undefined),
    [scrollToHeading, text, cover],
  );
  const linksJump = jumpRegion === 'links' ? scrollToHeading : undefined;
  const thoughtsJump = jumpRegion === 'thoughts' ? scrollToHeading : undefined;

  const open = (event: MouseEvent) => {
    if (!separator || (event.target as Element).closest('a, button')) return;
    // Selecting words to copy them isn't asking to write.
    if (window.getSelection()?.toString()) return;
    setEditing(true);
  };

  const above = links && (
    <div className="media-thoughts-links">
      <NoteMarkdown
        path={path}
        body={links}
        files={files}
        vaultRoot={vaultRoot}
        headings={headings}
        texts={texts}
        scrollToHeading={linksJump}
        onOpenLink={onOpenLink}
      />
    </div>
  );

  return (
    <section className="card glass rise media-text media-thoughts" style={order(2)} data-testid="media-text" data-from-path={path}>
      {editing && separator ? (
        <ThoughtsEditor
          path={path}
          vaultRoot={vaultRoot}
          fullText={text}
          files={files}
          headings={headings}
          texts={texts}
          scrollToHeading={thoughtsJump}
          initial={parts.thoughts}
          lead={parts.thoughts ? '' : firstThoughtLead(text)}
          separator={separator}
          hint={`What did you think of this ${spec.one}?`}
          linkTargets={linkTargets}
          above={above}
          onOpenLink={onOpenLink}
          onHeadingSettled={onHeadingSettled}
          onOpenConnections={onOpenConnections}
          onExternalNoteUpdated={onExternalNoteUpdated}
          onSave={onSave}
          onUnsaved={onUnsaved}
          onFlush={onFlush}
          onDone={() => setEditing(false)}
        />
      ) : (
        <>
          <div className="card-head">
            <p className="tile-label">Thoughts</p>
            <span className="media-thoughts-actions">
              {onOpenConnections && (
                <button
                  type="button"
                  className="nav-chip"
                  onClick={onOpenConnections}
                  title="Open Relationships, Backlinks and Neighborhood"
                  data-testid="media-open-connections"
                >
                  Links
                </button>
              )}
              {separator && shown && (
                <button type="button" className="nav-chip" onClick={() => setEditing(true)} data-testid="thoughts-write">
                  Write
                </button>
              )}
            </span>
          </div>
          {above}
          {shown ? (
            <div className={separator ? 'media-thoughts-text is-writable' : 'media-thoughts-text'} onClick={open} data-testid="thoughts-text">
              <NoteMarkdown
                path={path}
                body={shown}
                files={files}
                headings={headings}
                scrollToHeading={thoughtsJump}
                onOpenLink={onOpenLink}
              />
            </div>
          ) : (
            separator && (
              <button type="button" className="media-thoughts-empty" onClick={() => setEditing(true)} data-testid="thoughts-write">
                What did you think of this {spec.one}?
              </button>
            )
          )}
        </>
      )}
    </section>
  );
}

type SaveState = { kind: 'idle' | 'pending' | 'saving' | 'saved' } | { kind: 'failed'; message: string };

// Escape and ⌘↵ in the editor ask to be done, as an event its box hears. Above the default keys,
// whose ⌘↵ adds a line; below the completion's, so Escape first closes the `[[` list.
const DONE = 'epizen-thoughts-done';
const DONE_KEYS = [
  Prec.high(
    keymap.of(
      ['Escape', 'Mod-Enter'].map((key) => ({
        key,
        run: (view: EditorView) => {
          view.dom.dispatchEvent(new CustomEvent(DONE, { bubbles: true }));
          return true;
        },
      })),
    ),
  ),
];

interface EditorProps {
  path: string;
  vaultRoot?: string;
  fullText: string;
  files: VaultFile[];
  headings?: HeadingIndex;
  texts?: ReadonlyMap<string, string>;
  scrollToHeading?: HeadingJump;
  initial: string;
  /** What a first thought is written after (`firstThoughtLead`); `''` when the note has text. */
  lead: string;
  separator: '\n' | '\r\n';
  hint: string;
  linkTargets: LinkTarget[];
  above: ReactNode;
  onOpenLink: Props['onOpenLink'];
  onHeadingSettled?: Props['onHeadingSettled'];
  onOpenConnections?: Props['onOpenConnections'];
  onExternalNoteUpdated?: Props['onExternalNoteUpdated'];
  onSave: Props['onSave'];
  onUnsaved: Props['onUnsaved'];
  onFlush: Props['onFlush'];
  onDone: () => void;
}

/**
 * The text open for writing. As the note editor does, it saves one write at a time, each over
 * what the last one left; if one can't be written, saving stops and says so, the text stays on
 * screen, Done stays put, and leaving hands it to `onUnsaved`.
 *
 * What it writes is the end of the note it owns: the text, after the lead a first thought needs.
 * Erased, the text takes its lead with it, and the note is as it was.
 */
function ThoughtsEditor({
  path,
  vaultRoot,
  fullText,
  files,
  headings,
  texts,
  scrollToHeading,
  initial,
  lead,
  separator,
  hint,
  linkTargets,
  above,
  onOpenLink,
  onHeadingSettled,
  onOpenConnections,
  onExternalNoteUpdated,
  onSave,
  onUnsaved,
  onFlush,
  onDone,
}: EditorProps) {
  const [syncedDoc, setSyncedDoc] = useState<{ fullText: string; lead: string }>({ fullText, lead });
  const leadRef = useRef(lead);
  const owned = useCallback((text: string) => (text ? leadRef.current + text : ''), []);
  const [draft, setDraft] = useState(initial);
  const [state, setState] = useState<SaveState>({ kind: 'idle' });
  const saved = useRef(initial);
  const latest = useRef(initial);
  const fullTextRef = useRef(fullText);
  const cmViewRef = useRef<EditorView | null>(null);
  const registryEntryRef = useRef<RegisteredEditor | undefined>(undefined);
  const savingRef = useRef(false);
  const initialHeadings = useRef<readonly NoteHeading[]>(extractHeadings(fullText));
  const queue = useRef(Promise.resolve());
  const failure = useRef<string | undefined>(undefined);
  const mounted = useRef(true);
  const report = useRef({ onSave, onUnsaved, onDone, onHeadingSettled });
  useEffect(() => {
    fullTextRef.current = fullText;
  }, [fullText]);
  useEffect(() => {
    report.current = { onSave, onUnsaved, onDone, onHeadingSettled };
  }, [onSave, onUnsaved, onDone, onHeadingSettled]);
  useEffect(() => {
    // Set here too: StrictMode runs this cleanup once before the editor is really gone.
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Register the entire Thoughts draft lifetime so background/agent/rename jobs never collide.
  const draftHandle = useRef<ReturnType<typeof registerNoteDraft> | undefined>(undefined);
  useEffect(() => {
    const handle = registerNoteDraft(path, 'editing');
    draftHandle.current = handle;
    return () => {
      handle.release();
      if (draftHandle.current === handle) draftHandle.current = undefined;
    };
  }, [path]);
  useEffect(() => {
    const nextState =
      state.kind === 'failed'
        ? 'unsaved'
        : state.kind === 'saving'
          ? 'saving'
          : draft !== saved.current
            ? 'dirty'
            : 'editing';
    draftHandle.current?.update(nextState);
  }, [state.kind, draft]);

  const settleHeadings = useCallback((): Promise<void> => {
    if (failure.current !== undefined) return Promise.resolve();
    const before = initialHeadings.current;
    const savedFull = composeThoughtsOverlay(fullTextRef.current, saved.current, leadRef.current);
    const after = extractHeadings(savedFull);
    initialHeadings.current = after;
    if (
      before.length === after.length &&
      before.every((h, i) => h.text === after[i]!.text && h.level === after[i]!.level && h.line === after[i]!.line)
    ) {
      return Promise.resolve();
    }
    const result = report.current.onHeadingSettled?.(path, before, after);
    return result ? Promise.resolve(result) : Promise.resolve();
  }, [path]);

  const save = useCallback(() => {
    queue.current = queue.current.then(async () => {
      savingRef.current = true;
      try {
        while (failure.current === undefined && latest.current !== saved.current) {
          const next = latest.current;
          if (mounted.current) setState({ kind: 'saving' });
          try {
            await report.current.onSave(owned(saved.current), owned(next));
            saved.current = next;
            fullTextRef.current = composeThoughtsOverlay(fullTextRef.current, next, leadRef.current);
            if (mounted.current && latest.current === next) setState({ kind: 'saved' });
          } catch (err) {
            failure.current = err instanceof Error ? err.message : String(err);
            if (mounted.current) setState({ kind: 'failed', message: failure.current });
          }
        }
        if (failure.current !== undefined && !mounted.current && latest.current !== saved.current) {
          report.current.onUnsaved(latest.current, failure.current);
        }
      } finally {
        savingRef.current = false;
      }
    });
    return queue.current;
  }, [owned]);

  const timer = useSaveTimer(350);
  const change = useCallback((value: string) => {
    latest.current = value;
    setDraft(value);
    if (failure.current !== undefined) return;
    if (value === saved.current && !savingRef.current) {
      timer.cancel();
      setState({ kind: 'saved' });
      return;
    }
    setState({ kind: 'pending' });
    timer.schedule(() => { void save(); });
  }, [save, timer]);

  const flush = useCallback(async () => {
    timer.cancel();
    await save();
    if (failure.current === undefined) {
      await settleHeadings();
      return true;
    }
    return false;
  }, [save, settleHeadings, timer]);

  // Leaving the page or quitting flushes what is left (or hands it to recovery) and settles headings.
  useEffect(
    () => () => {
      void trackSave(
        flush().then((ok) => (ok ? undefined : path)),
        'note',
        path,
      );
    },
    [flush, path],
  );
  useEffect(() => flushBeforeClose(() => flush().then((ok) => (ok ? undefined : path))), [flush, path]);
  useEffect(() => {
    onFlush?.(flush);
    return () => onFlush?.(undefined);
  }, [onFlush, flush]);

  const done = useCallback(
    () =>
      void flush().then((isSaved) => {
        if (isSaved) report.current.onDone();
      }),
    [flush],
  );
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = box.current;
    element?.addEventListener(DONE, done);
    return () => element?.removeEventListener(DONE, done);
  }, [done]);

  const [blockNotice, setBlockNotice] = useState<string>();

  // Register ThoughtsEditor as a slice owner so external mutations never clobber it and clean
  // slices stay synchronized when a sibling hover editor writes to the same media note.
  useEffect(() => {
    const entry: RegisteredEditor = {
      root: vaultRoot,
      path,
      role: 'thoughts-slice',
      isSlice: true,
      getSnapshot: () => composeThoughtsOverlay(fullTextRef.current, latest.current, leadRef.current),
      isDirty: () => latest.current !== saved.current,
      isBusyOrFailed: () => failure.current !== undefined || savingRef.current,
      hasFailure: () => failure.current !== undefined,
      applyRawInsert: () => false,
      applyExternalSync: (nextFullText) => {
        if (failure.current !== undefined || savingRef.current || latest.current !== saved.current) return false;
        fullTextRef.current = nextFullText;
        initialHeadings.current = extractHeadings(nextFullText);
        const nextParts = splitThoughts(nextFullText);
        if (nextParts.thoughts === latest.current) return true;
        const hadLead = leadRef.current !== '';
        saved.current = nextParts.thoughts;
        latest.current = nextParts.thoughts;
        const nextLead = nextParts.thoughts ? '' : firstThoughtLead(nextFullText);
        leadRef.current = nextLead;
        if (mounted.current) {
          setSyncedDoc({ fullText: nextFullText, lead: nextLead });
          setDraft(nextParts.thoughts);
        }
        const view = cmViewRef.current;
        if (view) applyExternalSyncToView(view, nextParts.thoughts, separator);
        // If unfocused or lead semantics changed while clean, exit slice edit back to MediaPage reading view.
        if (mounted.current && (!view?.hasFocus || (hadLead && nextParts.thoughts !== ''))) {
          report.current.onDone();
        }
        return true;
      },
      flushSave: () => flush(),
    };
    registryEntryRef.current = entry;
    const unregister = registerLiveEditor(entry);
    return () => {
      unregister();
      if (registryEntryRef.current === entry) registryEntryRef.current = undefined;
    };
  }, [vaultRoot, path, separator, flush]);

  const effectiveFullText = syncedDoc.fullText;
  const effectiveLead = syncedDoc.lead;
  const { headingsFor, resolvePreviewLink, resolvePreviewAsset } = useMemo(
    () =>
      createNoteLinkAdapters({
        path,
        vaultRoot,
        files,
        headings,
        texts,
        overlaySelfDoc: (sliceDoc) => composeThoughtsOverlay(effectiveFullText, sliceDoc, effectiveLead),
      }),
    [path, vaultRoot, files, headings, texts, effectiveFullText, effectiveLead],
  );

  const blockSource = useMemo(
    () =>
      createBlockPickerSource({
        path,
        vaultRoot,
        lineSeparator: separator,
        files,
        texts,
        overlaySelfDoc: (sliceDoc) => {
          const parts = splitThoughts(effectiveFullText);
          const overlaid = composeThoughtsOverlay(effectiveFullText, sliceDoc, effectiveLead);
          const sliceStartRaw = parts.properties.length + parts.links.length + (sliceDoc ? effectiveLead.length : 0);
          return {
            fullText: overlaid,
            sliceStartRaw,
            sliceEndRaw: sliceStartRaw + sliceDoc.length,
          };
        },
        io: {
          readNote: (p, r) => vaultApi.readNote(p, r),
          writeNoteScoped: (r, p, t, e) => vaultApi.writeNoteScoped(r, p, t, e),
          onExternalNoteUpdated,
        },
        onNotice: (message) => setBlockNotice(message),
      }),
    [path, vaultRoot, separator, files, texts, effectiveFullText, effectiveLead, onExternalNoteUpdated],
  );

  const label = { idle: '', pending: 'Saving…', saving: 'Saving…', saved: 'Saved', failed: 'Not saved' }[state.kind];
  return (
    <>
      <div className="card-head">
        <p className="tile-label">Thoughts</p>
        <span className="media-thoughts-actions">
          <span className="save-state" data-testid="thoughts-state">
            {label}
          </span>
          {onOpenConnections && (
            <button
              type="button"
              className="nav-chip"
              onClick={onOpenConnections}
              title="Open Relationships, Backlinks and Neighborhood"
              data-testid="media-open-connections"
            >
              Links
            </button>
          )}
          <button type="button" className="nav-chip is-action" onClick={done} data-testid="thoughts-done">
            Done
          </button>
        </span>
      </div>
      {above}
      {state.kind === 'failed' && (
        <p className="note-warning" role="alert" data-testid="thoughts-error">
          Couldn’t save your thoughts. {state.message} Your text is still here.{' '}
          <button type="button" className="quiet-button" onClick={() => {
            failure.current = undefined;
            setState({ kind: latest.current === saved.current ? 'saved' : 'saving' });
            void save();
          }}>Retry</button>
        </p>
      )}
      {blockNotice && (
        <p className="note-warning" role="status" data-testid="block-link-notice">
          {blockNotice}{' '}
          <button type="button" className="quiet-button" onClick={() => setBlockNotice(undefined)}>Dismiss</button>
        </p>
      )}
      <div
        className="media-thoughts-editor"
        ref={box}
        onFocusCapture={() => {
          void flushLiveEditors(vaultRoot, path, { exclude: registryEntryRef.current, dirtyOnly: true });
        }}
      >
        <Editor
          path={path}
          onViewReady={(view) => { cmViewRef.current = view; }}
          live
          documentMode="slice"
          initial={initial}
          lineSeparator={separator}
          onChange={change}
          linkTargets={linkTargets}
          headingsFor={headingsFor}
          blockSource={blockSource}
          resolvePreviewLink={resolvePreviewLink}
          resolvePreviewAsset={resolvePreviewAsset}
          previewRevision={texts ?? headings}
          onOpenWikiLink={(target) => onOpenLink(target, path, true)}
          scrollToHeading={scrollToHeading}
          extensions={DONE_KEYS}
          placeholder={hint}
        />
      </div>
    </>
  );
}
