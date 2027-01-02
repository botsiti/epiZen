import { EditorView } from '@codemirror/view';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { writeNote, type VaultFile } from '../../lib/api';
import { rawOffsetToCmOffset } from '../../lib/blockIdInsert';
import {
  broadcastExternalSync,
  flushLiveEditors,
  registerLiveEditor,
  type EditorRole,
  type ExternalSyncMeta,
  type RegisteredEditor,
} from '../../lib/editorRegistry';
import { extractHeadings, type HeadingIndex, type NoteHeading } from '../../lib/headingLinks';
import { flushBeforeClose, registerNoteDraft, serializeByPath, trackSave, whenPathSaved } from '../../lib/saving';
import { lineEnding } from '../../lib/text';
import { applyExternalSyncToView } from './editorSync';

export type SaveState = { kind: 'idle' | 'saving' | 'saved' } | { kind: 'failed'; message: string };

/**
 * Lossless snapshot transferred when promoting a floating hover editor (`⤢`) into a full tab.
 * Preserves unsaved draft text, CAS baseline, failure state, cursor selection, and character-offset
 * scroll anchor across line-wrapping width changes.
 */
export interface PendingEditorHandoff {
  root: string | undefined;
  path: string;
  draftText: string;
  savedBaseline: string;
  failure: string | undefined;
  selection?: { anchor: number; head: number };
  topDocPos?: number;
  wasEditing: boolean;
  /** Optional internal token tying any already-in-flight write from the closing popover to its recipient. */
  handoffToken?: symbol;
}

export interface NoteEditorSessionOptions {
  role: EditorRole;
  path: string;
  vaultRoot?: string;
  text: string;
  handoff?: PendingEditorHandoff;
  onConsumeHandoff?: () => void;
  /** Disables writes and live-editor ownership registration (used when a recovery tab is open). */
  readOnly?: boolean;
  onSaved: (text: string) => void;
  onUnsaved: (text: string, message: string) => void;
  onHeadingSettled?: (path: string, before: readonly NoteHeading[], after: readonly NoteHeading[]) => Promise<void> | void;
}

export interface NoteEditorSession {
  initialText: string;
  separator: '\n' | '\r\n' | undefined;
  state: SaveState;
  cmViewRef: RefObject<EditorView | null>;
  setView: (view: EditorView | null) => void;
  markDirty: (read: () => string) => void;
  save: (drainAll?: boolean) => Promise<void>;
  settleHeadings: () => Promise<void>;
  syncSiblingsBeforeEdit: () => Promise<boolean>;
  captureHandoff: (wasEditing: boolean, scrollContainer?: HTMLElement | null) => PendingEditorHandoff;
  materialize: () => string;
  isDirty: () => boolean;
  hasFailure: () => boolean;
}

function measureTopDocPos(view: EditorView, scrollContainer?: HTMLElement | null): number {
  const scroller = scrollContainer ?? view.scrollDOM;
  let heightOffset = scroller.scrollTop + 4;
  if (scrollContainer) {
    const scrollerRect = scrollContainer.getBoundingClientRect();
    const contentRect = view.contentDOM.getBoundingClientRect();
    if (scrollerRect.height > 0 || contentRect.height > 0) {
      heightOffset = Math.max(0, scrollerRect.top - contentRect.top + 4);
    }
  }
  try {
    return view.lineBlockAtHeight(heightOffset).from;
  } catch {
    return 0;
  }
}

function restoreViewPosition(view: EditorView, handoff: PendingEditorHandoff): void {
  const docLen = view.state.doc.length;
  const selection = handoff.selection
    ? {
        anchor: Math.max(0, Math.min(handoff.selection.anchor, docLen)),
        head: Math.max(0, Math.min(handoff.selection.head, docLen)),
      }
    : undefined;
  const topPos = handoff.topDocPos !== undefined
    ? Math.max(0, Math.min(handoff.topDocPos, docLen))
    : undefined;
  if (selection || topPos !== undefined) {
    view.dispatch({
      ...(selection ? { selection } : {}),
      ...(topPos !== undefined ? { effects: EditorView.scrollIntoView(topPos, { y: 'start' }) } : {}),
    });
  }
  if (handoff.wasEditing) {
    view.contentDOM.focus({ preventScroll: true });
  }
}

/**
 * Shared CAS autosave, external live-sync, and lossless handoff session used by both full-tab
 * `NoteEditor` and floating `HoverNotePopover`.
 */
export function useNoteEditorSession({
  role,
  path,
  vaultRoot,
  text,
  handoff,
  onConsumeHandoff,
  readOnly = false,
  onSaved,
  onUnsaved,
  onHeadingSettled,
}: NoteEditorSessionOptions): NoteEditorSession {
  const [initialSeed] = useState(() => ({
    draftText: handoff ? handoff.draftText : text,
    savedBaseline: handoff ? handoff.savedBaseline : text,
    failure: handoff?.failure,
    handoff,
  }));
  // Decided once: saves keep the note's line ending, so it can't change under the editor.
  const [separator] = useState(() => lineEnding(initialSeed.draftText));
  const [state, setState] = useState<SaveState>(() =>
    initialSeed.failure !== undefined ? { kind: 'failed', message: initialSeed.failure } : { kind: 'idle' },
  );
  const saved = useRef(initialSeed.savedBaseline);
  const latest = useRef(initialSeed.draftText);
  const reader = useRef<(() => string) | undefined>(undefined);
  const dirty = useRef(initialSeed.draftText !== initialSeed.savedBaseline);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const running = useRef<Promise<void> | undefined>(undefined);
  const draining = useRef(false);
  const failure = useRef<string | undefined>(initialSeed.failure);
  const handedOff = useRef(false);
  const outgoingHandoffToken = useRef<symbol | undefined>(undefined);
  const acceptedHandoffToken = useRef<symbol | undefined>(initialSeed.handoff?.handoffToken);
  const appliedHandoffRef = useRef<PendingEditorHandoff | undefined>(initialSeed.handoff);
  const pendingInitialRestore = useRef<PendingEditorHandoff | undefined>(initialSeed.handoff);
  const mounted = useRef(true);
  const initialHeadings = useRef<readonly NoteHeading[]>(extractHeadings(initialSeed.savedBaseline));
  const cmViewRef = useRef<EditorView | null>(null);
  const registryEntryRef = useRef<RegisteredEditor | undefined>(undefined);
  const report = useRef({ onSaved, onUnsaved, onHeadingSettled, onConsumeHandoff });
  useEffect(() => {
    report.current = { onSaved, onUnsaved, onHeadingSettled, onConsumeHandoff };
  }, [onSaved, onUnsaved, onHeadingSettled, onConsumeHandoff]);
  useEffect(() => {
    // Set here too: StrictMode runs this cleanup once before the editor is really gone.
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const materialize = useCallback(() => {
    if (dirty.current && reader.current) {
      latest.current = reader.current();
      dirty.current = false;
    }
    return latest.current;
  }, []);

  // Idle timer writes at most one snapshot, then re-arms if typing happened during I/O.
  // Explicit flushes (Cmd+S, Done, unmount, app close) pass `drainAll = true` and drain until clean.
  const save = useCallback((drainAll = false): Promise<void> => {
    if (readOnly) return Promise.resolve();
    clearTimeout(timer.current);
    timer.current = undefined;
    if (drainAll) {
      draining.current = true;
      // Materialize synchronously before any unmount destroys the CodeMirror view.
      materialize();
    }
    if (running.current) return running.current;
    const execute = async () => {
      try {
        while (failure.current === undefined) {
          const next = materialize();
          if (next === saved.current) break;
          if (mounted.current) setState({ kind: 'saving' });
          try {
            let wrote = false;
            await serializeByPath(vaultRoot, path, async () => {
              const expected = saved.current;
              if (next === expected) return;
              await writeNote(path, next, expected, vaultRoot);
              wrote = true;
              saved.current = next;
              report.current.onSaved(next);
              broadcastExternalSync(vaultRoot, path, next, registryEntryRef.current, {
                previousBaseline: expected,
                handoffToken: outgoingHandoffToken.current,
              });
            });
            if (mounted.current && !dirty.current && latest.current === next) setState({ kind: 'saved' });
            if (!wrote && !draining.current) break;
          } catch (err) {
            failure.current = String(err);
            if (mounted.current) setState({ kind: 'failed', message: failure.current });
            break;
          }
          if (!draining.current) break;
        }
        const current = materialize();
        if (failure.current !== undefined && !mounted.current && !handedOff.current && current !== saved.current) {
          report.current.onUnsaved(current, failure.current);
        }
      } finally {
        const shouldRearm = !draining.current && !handedOff.current && failure.current === undefined && (dirty.current || latest.current !== saved.current);
        draining.current = false;
        running.current = undefined;
        if (shouldRearm && mounted.current) {
          clearTimeout(timer.current);
          timer.current = setTimeout(() => { void save(false); }, 600);
        }
      }
    };
    // A clean flush finishes synchronously. Do not retain its already-resolved
    // promise as a running save, or the next edit (including a paste) never saves.
    if (failure.current !== undefined || materialize() === saved.current) return execute();
    const active = execute();
    running.current = active;
    return active;
  }, [materialize, path, readOnly, vaultRoot]);

  const unsaved = useCallback(() => (failure.current === undefined ? undefined : path), [path]);

  // Register this editor path across tabs so background/agent writes never clobber a draft.
  const draftHandle = useRef<ReturnType<typeof registerNoteDraft> | undefined>(undefined);
  useEffect(() => {
    if (readOnly) return;
    const initialState = failure.current !== undefined
      ? 'unsaved'
      : dirty.current || latest.current !== saved.current
        ? 'dirty'
        : 'editing';
    const handle = registerNoteDraft(path, initialState);
    draftHandle.current = handle;
    return () => {
      handle.release();
      if (draftHandle.current === handle) draftHandle.current = undefined;
    };
  }, [path, readOnly]);
  useEffect(() => {
    if (readOnly) return;
    const nextState = state.kind === 'failed' ? 'unsaved' : state.kind === 'saving' ? 'saving' : dirty.current || latest.current !== saved.current ? 'dirty' : 'editing';
    draftHandle.current?.update(nextState);
  }, [readOnly, state.kind]);

  const settleHeadings = useCallback((): Promise<void> => {
    if (readOnly || failure.current !== undefined) return Promise.resolve();
    const before = initialHeadings.current;
    const after = extractHeadings(saved.current);
    initialHeadings.current = after;
    const result = report.current.onHeadingSettled?.(path, before, after);
    return result ? Promise.resolve(result) : Promise.resolve();
  }, [path, readOnly]);

  // Leaving the note saves what is left, or hands it on if it can't be saved.
  // Tracked, so a quit right after leaving waits for this save too.
  useEffect(() => () => {
    clearTimeout(timer.current);
    if (readOnly) return;
    if (handedOff.current) {
      if (running.current) {
        void trackSave(running.current.then(() => undefined), 'note', path);
      }
      return;
    }
    void trackSave(save(true).then(() => settleHeadings()).then(() => unsaved()), 'note', path);
  }, [path, readOnly, save, settleHeadings, unsaved]);

  // So does closing the window or quitting, which never unmounts the editor.
  useEffect(() => {
    if (readOnly) return;
    return flushBeforeClose(() => save(true).then(() => settleHeadings()).then(() => unsaved()));
  }, [readOnly, save, settleHeadings, unsaved]);

  const markDirty = useCallback((read: () => string) => {
    if (readOnly) return;
    draftHandle.current?.update('dirty');
    reader.current = read;
    dirty.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { void save(false); }, 600);
  }, [readOnly, save]);

  const saveForRegistry = useRef(save);
  useEffect(() => { saveForRegistry.current = save; }, [save]);

  useLayoutEffect(() => {
    if (readOnly || !separator) return;
    const entry: RegisteredEditor = {
      root: vaultRoot,
      path,
      role,
      isSlice: false,
      getSnapshot: () => {
        const view = cmViewRef.current;
        if (!view) return latest.current;
        const current = view.state.doc.toString();
        return separator === '\n' ? current : current.replaceAll('\n', separator);
      },
      isDirty: () => dirty.current || latest.current !== saved.current,
      isBusyOrFailed: () => failure.current !== undefined || running.current !== undefined,
      hasFailure: () => failure.current !== undefined,
      applyRawInsert: (rawFrom, rawTo, insert) => {
        const view = cmViewRef.current;
        if (!view) return false;
        const cmDoc = view.state.doc.toString();
        const rawDoc = separator === '\n' ? cmDoc : cmDoc.replaceAll('\n', separator);
        const cmFrom = rawOffsetToCmOffset(rawDoc, rawFrom, separator);
        const cmTo = rawOffsetToCmOffset(rawDoc, rawTo, separator);
        view.dispatch({ changes: { from: cmFrom, to: cmTo, insert }, userEvent: 'input.blockid' });
        return true;
      },
      applyExternalSync: (nextText: string, meta?: ExternalSyncMeta) => {
        if (failure.current !== undefined) return false;
        // Handoff recipient whose closing popover's already-in-flight save just landed on disk:
        // advance CAS baseline even if our own save() is already queued in serializeByPath!
        if (
          meta?.handoffToken !== undefined
          && meta.handoffToken === acceptedHandoffToken.current
          && meta.previousBaseline !== undefined
          && saved.current === meta.previousBaseline
        ) {
          saved.current = nextText;
          initialHeadings.current = extractHeadings(nextText);
          if (materialize() === nextText) {
            dirty.current = false;
            reader.current = undefined;
            if (mounted.current && running.current === undefined) setState({ kind: 'saved' });
            draftHandle.current?.update('editing');
          }
          return true;
        }
        if (running.current !== undefined) return false;
        const current = materialize();
        const isClean = !dirty.current && current === saved.current;
        // Clean sibling editor: adopt newly persisted disk text seamlessly.
        if (isClean) {
          if (nextText === saved.current) return true;
          saved.current = nextText;
          latest.current = nextText;
          reader.current = undefined;
          dirty.current = false;
          initialHeadings.current = extractHeadings(nextText);
          if (cmViewRef.current) applyExternalSyncToView(cmViewRef.current, nextText, separator);
          if (mounted.current) setState({ kind: 'idle' });
          draftHandle.current?.update('editing');
          return true;
        }
        // Dirty editor whose exact in-flight draft just landed on disk: advance CAS baseline cleanly.
        if (meta?.previousBaseline !== undefined && saved.current === meta.previousBaseline && current === nextText) {
          saved.current = nextText;
          dirty.current = false;
          reader.current = undefined;
          initialHeadings.current = extractHeadings(nextText);
          if (mounted.current) setState({ kind: 'saved' });
          draftHandle.current?.update('editing');
          return true;
        }
        return false;
      },
      flushSave: async () => {
        await saveForRegistry.current(true);
        return failure.current === undefined;
      },
    };
    registryEntryRef.current = entry;
    const unregister = registerLiveEditor(entry);
    return () => {
      unregister();
      if (registryEntryRef.current === entry) registryEntryRef.current = undefined;
    };
  }, [vaultRoot, path, role, readOnly, separator, materialize]);

  const setView = useCallback((view: EditorView | null) => {
    cmViewRef.current = view;
    if (view && pendingInitialRestore.current) {
      const initialHandoff = pendingInitialRestore.current;
      pendingInitialRestore.current = undefined;
      restoreViewPosition(view, initialHandoff);
    }
  }, []);

  // Consume initial mount handoff and flush handed-off unsaved edits promptly once any prior path write settles.
  useLayoutEffect(() => {
    const initialHandoff = initialSeed.handoff;
    if (!initialHandoff) return;
    if (cmViewRef.current && pendingInitialRestore.current === initialHandoff) {
      pendingInitialRestore.current = undefined;
      restoreViewPosition(cmViewRef.current, initialHandoff);
    }
    report.current.onConsumeHandoff?.();
    if (!readOnly && initialHandoff.failure === undefined && initialHandoff.draftText !== initialHandoff.savedBaseline) {
      void whenPathSaved(vaultRoot, path).then(() => {
        if (mounted.current && !handedOff.current && failure.current === undefined && (dirty.current || latest.current !== saved.current)) {
          void save(true);
        }
      });
    }
  }, [initialSeed.handoff, path, readOnly, save, vaultRoot]);

  // Apply a subsequent handoff when this editor was ALREADY mounted on the same path.
  useLayoutEffect(() => {
    if (!handoff || handoff === appliedHandoffRef.current) return;
    appliedHandoffRef.current = handoff;
    const localDraft = materialize();
    const hasLocalConflict = failure.current !== undefined;
    const hasDivergentLocalDirty =
      (dirty.current || localDraft !== saved.current)
      && localDraft !== handoff.draftText
      && localDraft !== handoff.savedBaseline;
    if (hasLocalConflict || hasDivergentLocalDirty) {
      if (handoff.draftText === handoff.savedBaseline && handoff.failure === undefined) {
        // Promoted popover held no edits of its own: preserve the mounted conflict/dirty draft intact.
        report.current.onConsumeHandoff?.();
        return;
      }
      // Preserve the existing mounted conflict/dirty draft in a recovery tab before applying the promoted draft.
      report.current.onUnsaved(
        localDraft,
        failure.current ?? 'Replaced by promoted hover draft',
      );
    }
    acceptedHandoffToken.current = handoff.handoffToken;
    saved.current = handoff.savedBaseline;
    latest.current = handoff.draftText;
    reader.current = undefined;
    dirty.current = handoff.draftText !== handoff.savedBaseline;
    failure.current = handoff.failure;
    initialHeadings.current = extractHeadings(handoff.savedBaseline);
    setState(handoff.failure !== undefined ? { kind: 'failed', message: handoff.failure } : { kind: 'idle' });
    const view = cmViewRef.current;
    if (view && separator) {
      applyExternalSyncToView(view, handoff.draftText, separator);
      restoreViewPosition(view, handoff);
    }
    report.current.onConsumeHandoff?.();
    if (!readOnly && handoff.failure === undefined && handoff.draftText !== handoff.savedBaseline) {
      void whenPathSaved(vaultRoot, path).then(() => {
        if (mounted.current && !handedOff.current && failure.current === undefined && (dirty.current || latest.current !== saved.current)) {
          void save(true);
        }
      });
    }
  }, [handoff, materialize, path, readOnly, save, separator, vaultRoot]);

  const syncSiblingsBeforeEdit = useCallback(
    () => flushLiveEditors(vaultRoot, path, { exclude: registryEntryRef.current, dirtyOnly: true }),
    [vaultRoot, path],
  );

  const captureHandoff = useCallback(
    (wasEditing: boolean, scrollContainer?: HTMLElement | null): PendingEditorHandoff => {
      clearTimeout(timer.current);
      timer.current = undefined;
      handedOff.current = true;
      const token = Symbol(`handoff:${path}`);
      outgoingHandoffToken.current = token;
      const draftText = materialize();
      const view = cmViewRef.current;
      let selection: { anchor: number; head: number } | undefined;
      let topDocPos: number | undefined;
      if (view) {
        if (wasEditing) {
          const mainSel = view.state.selection.main;
          selection = { anchor: mainSel.anchor, head: mainSel.head };
        }
        topDocPos = measureTopDocPos(view, scrollContainer);
      }
      return {
        root: vaultRoot,
        path,
        draftText,
        savedBaseline: saved.current,
        failure: failure.current,
        selection,
        topDocPos,
        wasEditing,
        handoffToken: token,
      };
    },
    [materialize, path, vaultRoot],
  );

  const isDirty = useCallback(() => dirty.current || latest.current !== saved.current, []);
  const hasFailure = useCallback(() => failure.current !== undefined, []);

  return {
    initialText: initialSeed.draftText,
    separator,
    state,
    cmViewRef,
    setView,
    markDirty,
    save,
    settleHeadings,
    syncSiblingsBeforeEdit,
    captureHandoff,
    materialize,
    isDirty,
    hasFailure,
  };
}

/**
 * Computes a monotonic revision token for Live Preview external link/heading refreshes while
 * ignoring own-note autosaves (when `files` is unchanged and only `path`'s own text/headings moved).
 */
export function useExternalPreviewRevision(
  path: string,
  files: readonly VaultFile[],
  headings?: HeadingIndex,
  texts?: ReadonlyMap<string, string>,
): number {
  const selfText = texts?.get(path);
  const selfHeadings = headings?.get(path);
  const [tracker, setTracker] = useState(() => ({
    rev: 0,
    path,
    files,
    headings,
    texts,
    selfText,
    selfHeadings,
  }));

  if (
    tracker.path !== path
    || tracker.files !== files
    || tracker.headings !== headings
    || tracker.texts !== texts
  ) {
    const filesChanged = tracker.files !== files || tracker.path !== path;
    const textsChanged = tracker.texts !== texts;
    const headingsChanged = tracker.headings !== headings;
    const ownTextChanged = textsChanged && selfText !== tracker.selfText && texts?.size === tracker.texts?.size;
    const ownHeadingsChanged = headingsChanged && selfHeadings !== tracker.selfHeadings && headings?.size === tracker.headings?.size;
    const externalChanged =
      filesChanged
      || (textsChanged && !ownTextChanged)
      || (headingsChanged && !ownHeadingsChanged);
    setTracker({
      rev: externalChanged ? tracker.rev + 1 : tracker.rev,
      path,
      files,
      headings,
      texts,
      selfText,
      selfHeadings,
    });
  }

  return tracker.rev;
}
