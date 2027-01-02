import { pasteImages, pasteClipboardImages, type PasteImageOptions } from './editor/pasteImage';
import type { SearchLocation } from '../lib/fileSearch';
import { autocompletion, type CompletionSource } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { findBlockMatch } from '../lib/blockLinks';
import { createLivePreview, livePreviewRefreshEffect, noteMarkdown, previewConfigFacet, type LivePreviewAssetResolver, type LivePreviewDocumentMode, type LivePreviewLinkResolver } from './editor/livePreview';
import { extractHeadings, findHeadingMatch } from '../lib/headingLinks';
import { findTableAtPos, findTableCellAtPos, serializeGfmTable, updateTableCell } from '../lib/gfmTables';
import type { OutlineSource } from './workspace/outlineSource';
import type { HeadingJump } from './NoteMarkdown';
import { usePluginDisplay } from './workspace/PluginDisplay';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { Compartment, EditorState, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, keymap, placeholder } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { createPortal } from 'react-dom';
import { externalSyncAnnotation, findSourceLinkAtCoords, previewJumpAnnotation } from './editor/editorSync';
import { selectionMenu } from './editor/formatMenu';
import {
  EditorContextMenu,
  type EditorClipboardAction,
  type EditorInsertKind,
  type EditorTableMenuInfo,
} from './editor/EditorContextMenu';
import {
  applyTableAction,
  focusTableCell,
  getTableTargetFromElement,
  insertTableAt,
  inspectTableAt,
  type TableAction,
  type TableContextTarget,
} from './editor/liveTables';
import { useCallback, useContext, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { wikilinkSource, type HeadingTargetLookup, type LinkTarget } from '../lib/completion';
import { MARKDOWN_KEYS } from './workspace/markdownKeys';
import { HighlightBindings } from './editor/HighlightBindings';
import { highlightSelection } from './editor/highlighter';
import { primaryHighlight } from './editor/formatCommands';
import { HIGHLIGHT_COMMANDS, highlightChord } from './workspace/fileShortcuts';
import { NoteFormatting } from './NoteFormatting';

export interface EditorHandle {
  getSelection: () => { from: number; to: number; text: string };
  insertAtCursor: (markdown: string) => void;
  appendSection: (title: string, markdown: string) => void;
}

interface Props {
  outline?: OutlineSource;
  images?: PasteImageOptions;
  editorRef?: Ref<EditorHandle>;
  /** Optional vault-relative note path for resolving local Markdown links in Source & Live Preview modes. */
  path?: string;
  /** Focus CodeMirror on mount (default `true`; pass `false` for unpinned hover preview). */
  autoFocus?: boolean;
  searchLocation?: SearchLocation;
  formatting?: boolean;
  live?: boolean;
  /** 'note' (default) parses leading YAML frontmatter; 'slice' (e.g. Thoughts) treats leading `---` as a normal divider. */
  documentMode?: LivePreviewDocumentMode;
  /** True on passive preview hosts where mutating Live Preview controls (such as task checkboxes) must stay disabled. */
  passive?: boolean;
  onOpenWikiLink?: (target: string) => void;
  toolbar?: boolean;
  /** The text the editor starts with. Later changes to it are ignored; remount to load another note. */
  initial: string;
  /**
   * The note's line ending. The editor splits lines on any ending, so pasted text can't bring
   * foreign ones in, and joins them with this one, so a CRLF note stays CRLF throughout.
   */
  lineSeparator: '\n' | '\r\n';
  onChange?: (text: string) => void;
  /** Called on doc changes without serializing the whole document; call `read()` lazily on save. */
  onDirty?: (read: () => string) => void;
  /** What `[[` offers. Kept current without rebuilding the editor. */
  linkTargets?: LinkTarget[];
  /** What `[[Note#` and `[[#` offer. Kept current without rebuilding the editor. */
  headingsFor?: HeadingTargetLookup;
  /** Optional inline block picker completion source (`[[Note^`, `[[#^`). */
  blockSource?: CompletionSource;
  /** Optional resolver so live preview renders heading/block links and missing states. */
  resolvePreviewLink?: LivePreviewLinkResolver;
  /** Optional resolver so live preview renders standalone vault image embeds. */
  resolvePreviewAsset?: LivePreviewAssetResolver;
  /** Optional opaque revision token to refresh live-preview link decorations when target notes change. */
  previewRevision?: unknown;
  /** Scroll smoothly to a matching heading in the document. */
  scrollToHeading?: HeadingJump;
  /** Keep Live Preview syntax folded on programmatic heading/block jumps (used for unpinned hover previews). */
  preservePreviewOnJump?: boolean;
  /** More CodeMirror extensions. */
  extensions?: Extension[];
  /** What an empty editor shows. */
  placeholder?: string;
  /** Exposes the mounted CodeMirror view for external toolbars (such as mobile formatting). */
  onViewReady?: (view: EditorView | null) => void;
}

const setJumpHighlight = StateEffect.define<{ from: number; to: number } | null>();
const jumpHighlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(setJumpHighlight)) {
        if (!effect.value) {
          next = Decoration.none;
        } else {
          const from = Math.max(0, Math.min(effect.value.from, tr.state.doc.length));
          const to = Math.max(from, Math.min(effect.value.to, tr.state.doc.length));
          next = to > from
            ? Decoration.set([Decoration.mark({ class: 'cm-jump-target' }).range(from, to)])
            : Decoration.set([Decoration.line({ class: 'cm-jump-target' }).range(tr.state.doc.lineAt(from).from)]);
        }
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});

interface ContextMenuState {
  x: number;
  y: number;
  pos: number;
  hasSelection: boolean;
  selectedText: string;
  cellSelection: { start: number; end: number } | null;
  wasEditingCell: boolean;
  readOnly: boolean;
  tableTarget: TableContextTarget | null;
  tableInfo: EditorTableMenuInfo | null;
  returnTarget: HTMLElement | null;
}

function insertBlockSnippet(view: EditorView, pos: number, block: string, cursorOffsetInBlock: number): void {
  const docText = view.state.doc.toString();
  const fmMatch = /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(docText);
  const minPos = fmMatch ? fmMatch[0].length : (docText.startsWith('\uFEFF') ? 1 : 0);
  const at = Math.max(minPos, Math.min(view.state.doc.length, pos));
  const before = view.state.sliceDoc(Math.max(0, at - 2), at);
  const after = view.state.sliceDoc(at, Math.min(view.state.doc.length, at + 2));
  const atStart = at === 0 || (docText.startsWith('\uFEFF') && at === 1);
  const lead = atStart || before === '\n\n' ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const trail = at === view.state.doc.length ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  const insert = `${lead}${block}${trail}`;
  const anchor = at + lead.length + cursorOffsetInBlock;
  view.dispatch({
    changes: { from: at, to: at, insert },
    selection: { anchor },
    userEvent: 'input.insert',
  });
  view.focus();
}

// The source looks like the note it makes: headings sized, emphasis set, Markdown's own marks faint.
const highlight = HighlightStyle.define([
  { tag: tags.heading1, fontSize: '1.45em', fontWeight: '600' },
  { tag: tags.heading2, fontSize: '1.25em', fontWeight: '600' },
  { tag: tags.heading3, fontSize: '1.1em', fontWeight: '600' },
  { tag: [tags.heading4, tags.heading5, tags.heading6], fontWeight: '600', color: 'var(--text-muted)' },
  { tag: tags.strong, fontWeight: '600' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--accent)' },
  { tag: tags.monospace, fontFamily: 'var(--font-mono)', fontSize: '0.9em' },
  { tag: [tags.processingInstruction, tags.meta, tags.contentSeparator], color: 'var(--text-faint)' },
  { tag: tags.quote, color: 'var(--text-muted)' },
]);

const theme = EditorView.theme(
  {
    '&': { color: 'var(--text)', backgroundColor: 'transparent', fontSize: 'var(--note-font-size)' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'var(--font-note)', lineHeight: '1.7' },
    '.cm-content': { padding: '0', caretColor: 'var(--accent)', overflowWrap: 'break-word' },
    '.cm-line': { padding: '0' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
      backgroundColor: 'var(--accent-soft)',
    },
    '.cm-placeholder': { color: 'var(--text-faint)' },
    '.cm-tooltip.cm-tooltip-autocomplete': {
      backgroundColor: 'var(--surface-floating)',
      border: '1px solid var(--hairline-strong)',
      borderRadius: 'var(--radius-md)',
      boxShadow: 'var(--rim-specular), var(--shadow-float)',
      overflow: 'hidden',
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul': {
      fontFamily: 'var(--font-ui)',
      fontSize: '13.5px',
      maxHeight: '300px',
      maxWidth: '480px',
      minWidth: '240px',
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
      display: 'flex',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: '12px',
      padding: '7px 12px',
      color: 'var(--text-muted)',
      whiteSpace: 'pre-wrap',
      lineHeight: '1.45',
      borderBottom: '1px solid var(--hairline-subtle)',
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul > li:last-child': {
      borderBottom: 'none',
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      backgroundColor: 'var(--accent-soft)',
      color: 'var(--text)',
    },
    '.cm-completionLabel': {
      display: '-webkit-box',
      WebkitLineClamp: '3',
      WebkitBoxOrient: 'vertical',
      overflow: 'hidden',
      flex: '1 1 auto',
      wordBreak: 'break-word',
    },
    '.cm-completionDetail': {
      marginLeft: '8px',
      marginTop: '2px',
      padding: '1px 6px',
      borderRadius: '4px',
      border: '1px solid var(--hairline-subtle)',
      backgroundColor: 'var(--surface-recessed)',
      flex: '0 0 auto',
      fontSize: '11px',
      fontFamily: 'var(--font-mono)',
      lineHeight: '1.35',
      color: 'var(--text-muted)',
      fontStyle: 'normal',
      alignSelf: 'flex-start',
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected] .cm-completionDetail': {
      color: 'var(--text)',
      borderColor: 'var(--hairline)',
    },
    '.cm-completionMatchedText': { color: 'var(--accent)', textDecoration: 'none' },
  },
  { dark: true },
);

/** A plain-text Markdown editor. The text it reports is exactly what the file will hold. */
export function Editor({ editorRef, outline, images, path, autoFocus = true, searchLocation, scrollToHeading, preservePreviewOnJump = false, formatting, live = false, documentMode = 'note', passive = false, onOpenWikiLink, toolbar = false, initial, lineSeparator, onChange, onDirty, linkTargets = [], headingsFor, blockSource, resolvePreviewLink, resolvePreviewAsset, previewRevision, extensions, placeholder: empty = 'Start writing…', onViewReady }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const [workspace, setWorkspace] = useState<HTMLElement | null>(null);
  const [menuError, setMenuError] = useState<string>();
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const menu = useRef<ReturnType<typeof selectionMenu> | undefined>(undefined);
  const mode = useRef(new Compartment());
  const preferences = usePluginDisplay('editingToolbar');
  const shortcuts = useContext(HighlightBindings);
  const openWiki = useRef(onOpenWikiLink);
  const fromPathRef = useRef(path);
  useEffect(() => { openWiki.current = onOpenWikiLink; }, [onOpenWikiLink]);
  useEffect(() => { fromPathRef.current = path; }, [path]);
  const report = useRef(onChange);
  const reportDirty = useRef(onDirty);
  const outlineRef = useRef(outline);
  const imageOptions = useRef(images);
  useEffect(() => { imageOptions.current = images; }, [images]);
  const targets = useRef(linkTargets);
  const headingsLookup = useRef(headingsFor);
  const blockLookup = useRef(blockSource);
  const previewLinkResolver = useRef(resolvePreviewLink);
  const previewAssetResolver = useRef(resolvePreviewAsset);
  const livePlugin = useRef<ReturnType<typeof createLivePreview> | null>(null);
  const readyRef = useRef(onViewReady);
  useEffect(() => { readyRef.current = onViewReady; }, [onViewReady]);
  useEffect(() => {
    report.current = onChange;
    reportDirty.current = onDirty;
    targets.current = linkTargets;
    headingsLookup.current = headingsFor;
    blockLookup.current = blockSource;
    previewLinkResolver.current = resolvePreviewLink;
    previewAssetResolver.current = resolvePreviewAsset;
  }, [onChange, onDirty, linkTargets, headingsFor, blockSource, resolvePreviewLink, resolvePreviewAsset]);

  const consumedJumpRef = useRef<number | undefined>(undefined);
  const pendingJumpRef = useRef<HeadingJump | undefined>(scrollToHeading);
  const preservePreviewJumpRef = useRef(preservePreviewOnJump);
  const jumpTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    pendingJumpRef.current = scrollToHeading;
    preservePreviewJumpRef.current = preservePreviewOnJump;
  }, [scrollToHeading, preservePreviewOnJump]);

  const applyHeadingJump = useCallback((view: EditorView, jump: HeadingJump) => {
    if (consumedJumpRef.current === jump.token) return;
    let targetFrom: number | undefined;
    let targetTo: number | undefined;
    if (jump.line !== undefined) {
      if (jump.line < 1 || jump.line > view.state.doc.lines) return;
      const line = view.state.doc.line(jump.line);
      targetFrom = line.from;
      targetTo = line.to;
    } else if (jump.blockId) {
      const match = findBlockMatch(view.state.doc.toString(), jump.blockId);
      if (match.status === 'found') {
        targetFrom = Math.min(match.block.from, view.state.doc.length);
        targetTo = Math.min(match.block.to, view.state.doc.length);
      }
    } else if (jump.heading) {
      const matched = findHeadingMatch(extractHeadings(view.state.doc.toString()), jump.heading);
      if (matched) {
        const line = view.state.doc.line(Math.min(matched.line, view.state.doc.lines));
        targetFrom = line.from;
        targetTo = line.to;
      }
    }
    if (targetFrom === undefined || targetTo === undefined) return;
    consumedJumpRef.current = jump.token;
    view.dispatch({
      selection: { anchor: targetFrom },
      effects: [
        EditorView.scrollIntoView(targetFrom, { y: 'start', yMargin: 24 }),
        setJumpHighlight.of({ from: targetFrom, to: targetTo }),
      ],
      ...(preservePreviewJumpRef.current ? { annotations: previewJumpAnnotation.of(true) } : {}),
    });
    clearTimeout(jumpTimerRef.current);
    jumpTimerRef.current = setTimeout(() => {
      if (editor.current === view) view.dispatch({ effects: setJumpHighlight.of(null) });
    }, 1600);
  }, []);
  const applyHeadingJumpRef = useRef(applyHeadingJump);
  useEffect(() => { applyHeadingJumpRef.current = applyHeadingJump; }, [applyHeadingJump]);

  // Built once per mount: the parent remounts the editor (with `key`) to show another note.
  const setup = useRef({ initial, lineSeparator, extensions, empty, documentMode, passive, autoFocus, path, live });
  const appliedModeRef = useRef({ live, passive });
  const appliedRevisionRef = useRef<unknown>(previewRevision);
  useEffect(() => {
    const { initial: doc, lineSeparator: separator, extensions: extra = [], empty: hint, documentMode: docMode, passive: isPassive, autoFocus: shouldAutoFocus, path: initialPath, live: initialLive } = setup.current;
    livePlugin.current = createLivePreview({
      resolveLink: (destination, docText) => previewLinkResolver.current?.(destination, docText),
      resolveAsset: (target) => previewAssetResolver.current?.(target),
      imageControls: !!imageOptions.current && !isPassive,
      fromPath: initialPath,
      documentMode: docMode,
      passive: isPassive,
      onOpenLink: (target) => openWiki.current?.(target),
    });
    const initialModeExt = initialLive && livePlugin.current
      ? [livePlugin.current, previewConfigFacet.of({ passive: isPassive })]
      : [];
    const view = new EditorView({
      parent: host.current ?? undefined,
      state: EditorState.create({
        doc,
        extensions: [
          history(),
          pasteImages(() => imageOptions.current),
          keymap.of([...MARKDOWN_KEYS, ...defaultKeymap, ...historyKeymap, indentWithTab]),
          noteMarkdown,
          mode.current.of(initialModeExt),
          syntaxHighlighting(highlight),
          EditorView.lineWrapping,
          EditorView.domEventHandlers({ mousedown(event, currentView) {
            if (!event.metaKey || !openWiki.current || !(event.target instanceof Element)) return false;
            const target = event.target.closest<HTMLElement>('[data-wikilink]')?.dataset.wikilink
              ?? findSourceLinkAtCoords(currentView, event.clientX, event.clientY, fromPathRef.current)?.target;
            if (!target) return false;
            event.preventDefault(); openWiki.current(target); return true;
          } }),
          jumpHighlightField,
          placeholder(hint),
          autocompletion({
            override: [
              wikilinkSource(
                () => targets.current,
                (noteQuery, doc) =>
                  headingsLookup.current
                    ? headingsLookup.current(noteQuery, doc)
                    : !noteQuery
                      ? extractHeadings(doc)
                      : [],
              ),
              (context) => (blockLookup.current ? blockLookup.current(context) : null),
            ],
            icons: false,
            interactionDelay: 0,
          }),
          theme,
          EditorView.updateListener.of((update) => {
            if (!update.docChanged) return;
            outlineRef.current?.changed();
            if (update.transactions.every((tr) => tr.annotation(externalSyncAnnotation))) {
              const pendingJump = pendingJumpRef.current;
              if (pendingJump && consumedJumpRef.current !== pendingJump.token) {
                queueMicrotask(() => {
                  if (editor.current === update.view && pendingJumpRef.current === pendingJump) {
                    applyHeadingJumpRef.current(update.view, pendingJump);
                  }
                });
              }
              return;
            }
            if (reportDirty.current) {
              const docState = update.state.doc;
              reportDirty.current(() => {
                const text = docState.toString();
                return separator === '\n' ? text : text.replaceAll('\n', separator);
              });
            }
            if (report.current) {
              const text = update.state.doc.toString();
              report.current(separator === '\n' ? text : text.replaceAll('\n', separator));
            }
          }),
          ...extra,
        ],
      }),
    });
    // Focus without scrolling the pane past the note's title.
    if (shouldAutoFocus) view.contentDOM.focus({ preventScroll: true });
    editor.current = view;
    readyRef.current?.(view);
    setWorkspace(view.dom.closest('.workspace'));
    return () => { clearTimeout(jumpTimerRef.current); readyRef.current?.(null); editor.current = null; view.destroy(); };
  }, []);

  useEffect(() => {
    outlineRef.current = outline;
    if (outline && editor.current) return outline.attach(editor.current);
  }, [outline]);

  useEffect(() => {
    if (appliedModeRef.current.live === live && appliedModeRef.current.passive === passive) return;
    appliedModeRef.current = { live, passive };
    editor.current?.dispatch({
      effects: mode.current.reconfigure(
        live && livePlugin.current ? [livePlugin.current, previewConfigFacet.of({ passive })] : [],
      ),
    });
  }, [live, passive]);
  // Refresh live-preview link decorations when target notes / headings / texts change externally.
  useEffect(() => {
    if (previewRevision === undefined || appliedRevisionRef.current === previewRevision) return;
    appliedRevisionRef.current = previewRevision;
    editor.current?.dispatch({ effects: livePreviewRefreshEffect.of(undefined) });
  }, [previewRevision]);

  useEffect(() => {
    const view = editor.current;
    if (!scrollToHeading || !view) return;
    applyHeadingJump(view, scrollToHeading);
  }, [applyHeadingJump, scrollToHeading]);
  useEffect(() => {
    const view = editor.current;
    if (!searchLocation || !view) return;
    const line = view.state.doc.line(Math.min(searchLocation.line, view.state.doc.lines));
    const anchor = Math.min(line.to, line.from + searchLocation.column);
    const head = Math.min(line.to, anchor + searchLocation.length);
    view.dispatch({ selection: { anchor, head }, effects: EditorView.scrollIntoView(anchor, { y: 'center' }) });
    view.focus();
  }, [searchLocation]);
  useImperativeHandle(
    editorRef,
    () => ({
      getSelection: () => {
        const view = editor.current;
        if (!view) return { from: 0, to: 0, text: '' };
        const { from, to } = view.state.selection.main;
        return { from, to, text: view.state.sliceDoc(from, to) };
      },
      insertAtCursor: (markdown: string) => {
        const view = editor.current;
        const clean = markdown.trim();
        if (!view || !clean) return;
        const { from, to } = view.state.selection.main;
        const docText = view.state.doc.toString();
        const fmMatch = /^\uFEFF?---\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(docText);
        const minPos = fmMatch ? fmMatch[0].length : (docText.startsWith('\uFEFF') ? 1 : 0);
        const pos = Math.max(minPos, Math.max(from, to));
        const before = view.state.sliceDoc(Math.max(0, pos - 2), pos);
        const after = view.state.sliceDoc(pos, Math.min(view.state.doc.length, pos + 2));
        const lead = pos === 0 || before === '\n\n' ? '' : before.endsWith('\n') ? '\n' : '\n\n';
        const trail = pos === view.state.doc.length ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
        const insert = `${lead}${clean}${trail}`;
        view.dispatch({
          changes: { from: pos, to: pos, insert },
          selection: { anchor: pos + insert.length },
          userEvent: 'input.synthesis',
        });
        view.focus();
      },
      appendSection: (title: string, markdown: string) => {
        const view = editor.current;
        const clean = markdown.trim();
        if (!view || !clean) return;
        const docLen = view.state.doc.length;
        const tail = view.state.sliceDoc(Math.max(0, docLen - 2), docLen);
        const lead = docLen === 0 ? '' : tail === '\n\n' ? '' : tail.endsWith('\n') ? '\n' : '\n\n';
        const heading = title.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) || 'Synthesis';
        const insert = `${lead}## ${heading}\n\n${clean}\n`;
        view.dispatch({
          changes: { from: docLen, to: docLen, insert },
          selection: { anchor: docLen + insert.length },
          userEvent: 'input.synthesis',
        });
        view.focus();
      },
    }),
    [],
  );
  useEffect(() => {
    const instance = selectionMenu(preferences);
    menu.current = instance;
    return () => { instance.close(); };
  }, [preferences]);
  const focusEditor = useCallback(() => editor.current?.focus(), []);
  const controls = toolbar && <NoteFormatting returnFocus={focusEditor} apply={(command) => {
    if (editor.current) { command(editor.current); editor.current.focus(); }
  }} />;
  const openMenu = (x: number, y: number) => {
    const current = editor.current;
    if (!current) return;
    setMenuError(undefined);
    void menu.current?.show(current, x, y).catch((error: unknown) => {
      if (editor.current === current) setMenuError('Couldn’t open the formatting menu. ' + String(error));
    });
  };
  const openEditorContextMenu = (x: number, y: number, eventTarget: EventTarget | null) => {
    const view = editor.current;
    if (!view) return;
    const liveTableTarget = getTableTargetFromElement(eventTarget);
    const coordsPos = liveTableTarget ? liveTableTarget.tableFrom : view.posAtCoords({ x, y });
    const pos = coordsPos ?? view.state.selection.main.head;
    const sourceTable = liveTableTarget
      ? null
      : findTableCellAtPos(view.state.doc.toString(), pos);
    const tableTarget: TableContextTarget | null = liveTableTarget
      ?? (sourceTable ? { tableFrom: sourceTable.table.from, row: sourceTable.row, col: sourceTable.col } : null);
    const tableInfo = tableTarget ? inspectTableAt(view.state, tableTarget) : null;
    const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const activeTextarea = activeEl instanceof HTMLTextAreaElement && activeEl.dataset.tableInput === 'true'
      ? activeEl
      : null;
    const cellSelection = activeTextarea
      ? { start: activeTextarea.selectionStart ?? 0, end: activeTextarea.selectionEnd ?? 0 }
      : null;
    const { from, to } = view.state.selection.main;
    const selectedText = activeTextarea && cellSelection
      ? activeTextarea.value.slice(cellSelection.start, cellSelection.end)
      : view.state.sliceDoc(from, to);
    const hasSelection = selectedText.length > 0;
    const readOnly = view.state.readOnly || !view.state.facet(EditorView.editable);
    setContextMenu({
      x,
      y,
      pos,
      hasSelection,
      selectedText,
      cellSelection,
      wasEditingCell: activeTextarea !== null && liveTableTarget !== null,
      readOnly,
      tableTarget,
      tableInfo,
      returnTarget: activeEl,
    });
  };
  const closeContextMenu = useCallback((restoreFocus: boolean) => {
    setContextMenu((prev) => {
      if (restoreFocus && prev) {
        queueMicrotask(() => {
          const view = editor.current;
          if (prev.wasEditingCell && prev.tableTarget && view) {
            view.dispatch({
              effects: focusTableCell.of({
                from: prev.tableTarget.tableFrom,
                row: prev.tableTarget.row,
                col: prev.tableTarget.col,
              }),
            });
          } else if (prev.returnTarget && prev.returnTarget.isConnected) {
            prev.returnTarget.focus({ preventScroll: true });
          } else {
            view?.focus();
          }
        });
      }
      return null;
    });
  }, []);
  const handleInsert = useCallback((kind: EditorInsertKind) => {
    const view = editor.current;
    if (!view || !contextMenu || contextMenu.readOnly) return;
    switch (kind) {
      case 'table':
        insertTableAt(view, contextMenu.pos);
        break;
      case 'callout':
        insertBlockSnippet(view, contextMenu.pos, '> [!note]\n> ', '> [!note]\n> '.length);
        break;
      case 'hr':
        insertBlockSnippet(view, contextMenu.pos, '---', '---'.length);
        break;
      case 'codeBlock':
        insertBlockSnippet(view, contextMenu.pos, '```\n\n```', '```\n'.length);
        break;
    }
  }, [contextMenu]);
  const handleTableAction = useCallback((action: TableAction) => {
    const view = editor.current;
    if (!view || !contextMenu?.tableTarget || contextMenu.readOnly) return;
    applyTableAction(view, contextMenu.tableTarget, action);
  }, [contextMenu]);
  const handleClipboard = useCallback((action: EditorClipboardAction) => {
    const view = editor.current;
    if (!view || !contextMenu) return;

    if (contextMenu.wasEditingCell && contextMenu.tableTarget) {
      const target = contextMenu.tableTarget;
      const table = findTableAtPos(view.state.doc.toString(), target.tableFrom);
      const cellValue = table
        ? (target.row === 0 ? (table.headers[target.col] ?? '') : (table.rows[target.row - 1]?.[target.col] ?? ''))
        : '';

      if (action === 'copy' && contextMenu.selectedText) {
        void navigator.clipboard?.writeText(contextMenu.selectedText).catch(() => undefined);
        view.dispatch({ effects: focusTableCell.of({ from: target.tableFrom, row: target.row, col: target.col }) });
        return;
      }
      if (action === 'cut' && table && contextMenu.cellSelection && contextMenu.selectedText && !contextMenu.readOnly) {
        void navigator.clipboard?.writeText(contextMenu.selectedText).catch(() => undefined);
        const { start, end } = contextMenu.cellSelection;
        const nextVal = cellValue.slice(0, start) + cellValue.slice(end);
        const nextTable = updateTableCell(table, target.row, target.col, nextVal);
        view.dispatch({
          changes: { from: table.from, to: table.to, insert: serializeGfmTable(nextTable, '\n') },
          effects: focusTableCell.of({ from: table.from, row: target.row, col: target.col }),
          userEvent: 'delete.cut',
        });
        return;
      }
      if (action === 'paste' && table && !contextMenu.readOnly) {
        void navigator.clipboard?.readText().then((clip) => {
          if (!clip || editor.current !== view) return;
          const fresh = findTableAtPos(view.state.doc.toString(), target.tableFrom);
          if (!fresh) return;
          const current = target.row === 0 ? (fresh.headers[target.col] ?? '') : (fresh.rows[target.row - 1]?.[target.col] ?? '');
          const start = contextMenu.cellSelection?.start ?? current.length;
          const end = contextMenu.cellSelection?.end ?? current.length;
          const nextVal = current.slice(0, start) + clip + current.slice(end);
          const nextTable = updateTableCell(fresh, target.row, target.col, nextVal);
          view.dispatch({
            changes: { from: fresh.from, to: fresh.to, insert: serializeGfmTable(nextTable, '\n') },
            effects: focusTableCell.of({ from: fresh.from, row: target.row, col: target.col }),
            userEvent: 'input.paste',
          });
        }).catch(() => undefined);
        return;
      }
      if (action === 'selectAll') {
        view.dispatch({ effects: focusTableCell.of({ from: target.tableFrom, row: target.row, col: target.col }) });
        queueMicrotask(() => {
          const input = document.activeElement;
          if (input instanceof HTMLTextAreaElement && input.dataset.tableInput === 'true') {
            input.select();
          }
        });
        return;
      }
      return;
    }

    const { from, to } = view.state.selection.main;
    if (action === 'selectAll') {
      view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
      view.focus();
      return;
    }
    if (action === 'copy' && from !== to) {
      void navigator.clipboard?.writeText(view.state.sliceDoc(from, to)).catch(() => undefined);
      view.focus();
      return;
    }
    if (action === 'cut' && from !== to && !contextMenu.readOnly) {
      void navigator.clipboard?.writeText(view.state.sliceDoc(from, to)).catch(() => undefined);
      view.dispatch({ changes: { from, to, insert: '' }, selection: { anchor: from }, userEvent: 'delete.cut' });
      view.focus();
      return;
    }
    if (action === 'paste' && !contextMenu.readOnly) {
      void pasteClipboardImages(view).then(async handled => {
        if (handled || editor.current !== view) return;
        const clip = await navigator.clipboard?.readText();
        if (!clip || editor.current !== view) return;
        const { from: s, to: e } = view.state.selection.main;
        view.dispatch({
          changes: { from: s, to: e, insert: clip },
          selection: { anchor: s + clip.length },
          userEvent: 'input.paste',
        });
        view.focus();
      }).catch(() => setMenuError('Clipboard unavailable. Try ⌘V in the note.'));
    }
  }, [contextMenu]);
  return <div className="note-writing-surface" data-highlighter={preferences.style}>
    {workspace && controls ? createPortal(controls, workspace) : controls}
    {menuError && <p className="note-warning" role="status">{menuError}</p>}
    <div className="editor" ref={host} data-testid="editor" onKeyDownCapture={event => {
      const view = editor.current;
      if (!toolbar || passive || !view || getTableTargetFromElement(event.target) !== null || event.defaultPrevented || event.nativeEvent.isComposing || !view.contentDOM.contains(event.target as Node)) return;
      const chord = highlightChord(event.nativeEvent);
      if (!chord) return;
      const primary = chord === '⌥⇧⌘H';
      const action = HIGHLIGHT_COMMANDS.find(({ id }) => shortcuts[id].includes(chord));
      if (!primary && (!action || view.state.selection.main.empty)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (primary) primaryHighlight(preferences)(view);
      else if (action) highlightSelection(action.id === 'clearHighlight' ? null : preferences.colors[action.id])(view);
    }} onContextMenu={(event) => {
      if (event.defaultPrevented || (event.target instanceof Element && event.target.closest('.note-image-controls'))) return;
      const view = editor.current;
      if (!view || !view.dom.contains(event.target as Node)) return;
      const insideTable = getTableTargetFromElement(event.target) !== null;
      if (formatting && !insideTable && !view.state.selection.main.empty && view.contentDOM.contains(event.target as Node)) {
        event.preventDefault();
        openMenu(event.clientX, event.clientY);
        return;
      }
      event.preventDefault();
      openEditorContextMenu(event.clientX, event.clientY, event.target);
    }} onKeyDown={(event) => {
      const view = editor.current;
      if (!view || !(event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) return;
      const insideTable = getTableTargetFromElement(event.target) !== null;
      if (formatting && !insideTable && !view.state.selection.main.empty) {
        event.preventDefault();
        const at = view.coordsAtPos(view.state.selection.main.head) ?? view.dom.getBoundingClientRect();
        openMenu(at.left, at.bottom);
        return;
      }
      event.preventDefault();
      const targetRect = event.target instanceof HTMLElement ? event.target.getBoundingClientRect() : null;
      const at = insideTable && targetRect
        ? targetRect
        : (view.coordsAtPos(view.state.selection.main.head) ?? view.dom.getBoundingClientRect());
      openEditorContextMenu(at.left, at.bottom, event.target);
    }} />
    {contextMenu && (
      <EditorContextMenu
        x={contextMenu.x}
        y={contextMenu.y}
        hasSelection={contextMenu.hasSelection}
        readOnly={contextMenu.readOnly}
        tableContext={contextMenu.tableInfo}
        onInsert={handleInsert}
        onTableAction={contextMenu.tableTarget ? handleTableAction : undefined}
        onClipboard={handleClipboard}
        onClose={closeContextMenu}
      />
    )}
  </div>;
}
