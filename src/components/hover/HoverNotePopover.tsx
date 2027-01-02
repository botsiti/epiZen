import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from 'react';
import * as vaultApi from '../../lib/api';
import { readNote, type VaultFile } from '../../lib/api';
import type { LinkTarget } from '../../lib/completion';
import type { EditorPreferences } from '../../lib/editorPreferences';
import { broadcastExternalSync, flushLiveEditors, getLiveEditors } from '../../lib/editorRegistry';
import type { HeadingIndex, NoteHeading } from '../../lib/headingLinks';
import { noteTitle } from '../../lib/links';
import { createBlockPickerSource, createNoteLinkAdapters } from '../../lib/noteLinkAdapters';
import { serializeByPath, whenPathSaved } from '../../lib/saving';
import { opensInNewTab } from '../../lib/tabs';
import { Editor } from '../Editor';
import { ErrorBoundary } from '../ErrorBoundary';
import { Layer } from '../Layer';
import type { HeadingJump } from '../NoteMarkdown';
import { VaultImage } from '../VaultImage';
import { useExternalPreviewRevision, useNoteEditorSession, type PendingEditorHandoff } from '../editor/useNoteEditorSession';
import type { HoverPopoverEntry, PopoverFlushHandle } from './useHoverNoteController';
import './hoverNote.css';

const READ_ONLY_EXTENSIONS = [EditorView.editable.of(false), EditorState.readOnly.of(true)];

export interface HoverNotePopoverProps {
  entry: HoverPopoverEntry;
  vaultRoot?: string;
  files: VaultFile[];
  headings?: HeadingIndex;
  texts: ReadonlyMap<string, string>;
  linkTargets: LinkTarget[];
  editingMode?: EditorPreferences['editingMode'];
  /** Tab ID of an open `{ kind: 'unsaved', path }` recovery tab for this note, if any. */
  recoveryTabId?: number;
  onFocusRecoveryTab?: (tabId: number) => void;
  onSaved: (path: string, text: string) => void;
  onExternalNoteUpdated?: (path: string, text: string) => void;
  onHeadingSettled?: (path: string, before: readonly NoteHeading[], after: readonly NoteHeading[]) => Promise<void> | void;
  onUnsaved: (path: string, text: string, message: string) => void;
  onOpenLink: (target: string, fromPath: string, newTab?: boolean) => void;
  onPromote: (id: number, handoff: PendingEditorHandoff, newTab: boolean) => void;
  onOpenImage: (id: number, path: string, newTab: boolean) => void;
  onPin: (id: number) => void;
  onRegisterHandle: (id: number, handle: PopoverFlushHandle | null) => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}

interface ComputedPosition {
  left: number;
  top: number;
  placement: 'below' | 'above' | 'right' | 'left';
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(value, max));
}

function computePopoverPosition(
  entry: HoverPopoverEntry,
  measuredWidth: number,
  measuredHeight: number,
  parentRect?: { left: number; top: number } | null,
): ComputedPosition {
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 800;
  const width = measuredWidth > 0 ? measuredWidth : Math.min(460, vw - 24);
  const height = measuredHeight > 0 ? measuredHeight : 280;
  const margin = 12;

  if (entry.placementHint === 'side-right') {
    const left = clamp(entry.anchorRect.right + 10, margin, vw - width - margin);
    const top = clamp(entry.anchorRect.top - 8, margin, vh - height - margin);
    return { left, top, placement: 'right' };
  }
  if (entry.placementHint === 'side-left') {
    const left = clamp(entry.anchorRect.left - width - 10, margin, vw - width - margin);
    const top = clamp(entry.anchorRect.top - 8, margin, vh - height - margin);
    return { left, top, placement: 'left' };
  }

  const spaceBelow = vh - entry.anchorRect.bottom - 18;
  const spaceAbove = entry.anchorRect.top - 18;
  const flipAbove = spaceBelow < 220 && spaceAbove > spaceBelow;
  let left = clamp(entry.anchorRect.left, margin, vw - width - margin);
  let top = flipAbove
    ? clamp(entry.anchorRect.top - 6 - height, margin, vh - height - margin)
    : clamp(entry.anchorRect.bottom + 6, margin, vh - height - margin);

  // Offset nested L2 slightly so stacked floating cards stay visually distinct.
  if (entry.depth === 2 && parentRect && Math.abs(left - parentRect.left) < 16 && Math.abs(top - parentRect.top) < 12) {
    left = clamp(parentRect.left + 20, margin, vw - width - margin);
    top = clamp(parentRect.top + 16, margin, vh - height - margin);
  }

  return { left, top, placement: flipAbove ? 'above' : 'below' };
}

function ExpandIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <path
        d="M8.5 2H12V5.5M5.5 12H2V8.5M12 2L7.75 6.25M2 12L6.25 7.75"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

interface EditorBodyProps {
  entry: HoverPopoverEntry;
  initialText: string;
  vaultRoot?: string;
  files: VaultFile[];
  headings?: HeadingIndex;
  texts: ReadonlyMap<string, string>;
  linkTargets: LinkTarget[];
  editingMode: EditorPreferences['editingMode'];
  readOnly: boolean;
  siblingConflict?: boolean;
  onSiblingConflict?: () => void;
  recoveryTabId?: number;
  onFocusRecoveryTab?: (tabId: number) => void;
  onSaved: (path: string, text: string) => void;
  onExternalNoteUpdated?: (path: string, text: string) => void;
  onHeadingSettled?: (path: string, before: readonly NoteHeading[], after: readonly NoteHeading[]) => Promise<void> | void;
  onUnsaved: (path: string, text: string, message: string) => void;
  onOpenLink: (target: string, fromPath: string, newTab?: boolean) => void;
  onPromote: (id: number, handoff: PendingEditorHandoff, newTab: boolean) => void;
  onPin: (id: number) => void;
  onRegisterHandle: (id: number, handle: PopoverFlushHandle | null) => void;
  cardRef: React.RefObject<HTMLElement | null>;
}

function HoverNoteEditorBody({
  entry,
  initialText,
  vaultRoot,
  files,
  headings,
  texts,
  linkTargets,
  editingMode,
  readOnly,
  siblingConflict = false,
  onSiblingConflict,
  recoveryTabId,
  onFocusRecoveryTab,
  onSaved,
  onExternalNoteUpdated,
  onHeadingSettled,
  onUnsaved,
  onOpenLink,
  onPromote,
  onPin,
  onRegisterHandle,
  cardRef,
}: EditorBodyProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const pinnedRef = useRef(entry.pinned);
  const pendingSiblingSyncRef = useRef<Promise<boolean> | null>(null);
  useEffect(() => {
    pinnedRef.current = entry.pinned;
  }, [entry.pinned]);

  const handleSaved = useCallback((nextText: string) => {
    onSaved(entry.path, nextText);
  }, [entry.path, onSaved]);

  const handleUnsaved = useCallback((draft: string, message: string) => {
    onUnsaved(entry.path, draft, message);
  }, [entry.path, onUnsaved]);

  const session = useNoteEditorSession({
    role: 'hover',
    path: entry.path,
    vaultRoot,
    text: initialText,
    readOnly,
    onSaved: handleSaved,
    onUnsaved: handleUnsaved,
    onHeadingSettled,
  });

  const { separator, state, setView, markDirty, save, retry, settleHeadings, syncSiblingsBeforeEdit, captureHandoff, isDirty, hasFailure } = session;

  useEffect(() => {
    const handle: PopoverFlushHandle = {
      flushAndCheck: async () => {
        if (readOnly) return true;
        await save(true);
        if (hasFailure()) return false;
        await settleHeadings();
        return true;
      },
      isDirtyOrFailed: () => !readOnly && (isDirty() || hasFailure()),
      getElement: () => cardRef.current,
    };
    onRegisterHandle(entry.id, handle);
    return () => onRegisterHandle(entry.id, null);
  }, [cardRef, entry.id, hasFailure, isDirty, onRegisterHandle, readOnly, save, settleHeadings]);

  const scrollToHeading = useMemo<HeadingJump | undefined>(
    () => (entry.heading || entry.blockId ? { heading: entry.heading, blockId: entry.blockId, token: entry.jumpToken } : undefined),
    [entry.heading, entry.blockId, entry.jumpToken],
  );

  const { headingsFor, resolvePreviewLink, resolvePreviewAsset } = useMemo(
    () => createNoteLinkAdapters({ path: entry.path, vaultRoot, files, headings, texts }),
    [entry.path, vaultRoot, files, headings, texts],
  );
  const externalPreviewRevision = useExternalPreviewRevision(entry.path, files, headings, texts);

  const blockSource = useMemo(
    () =>
      !readOnly && separator
        ? createBlockPickerSource({
            path: entry.path,
            vaultRoot,
            lineSeparator: separator,
            files,
            texts,
            io: {
              readNote: (p, r) => vaultApi.readNote(p, r),
              writeNoteScoped: (r, p, t, e) => vaultApi.writeNoteScoped(r, p, t, e),
              onExternalNoteUpdated,
            },
          })
        : undefined,
    [entry.path, vaultRoot, readOnly, separator, files, texts, onExternalNoteUpdated],
  );

  const promoteNow = useCallback((newTab: boolean) => {
    if (readOnly && recoveryTabId !== undefined && onFocusRecoveryTab) {
      onFocusRecoveryTab(recoveryTabId);
      return;
    }
    const finishPromote = (preserveSiblingConflict = false) => {
      if (preserveSiblingConflict || siblingConflict) {
        const baseline = session.materialize();
        onPromote(
          entry.id,
          {
            root: vaultRoot,
            path: entry.path,
            draftText: baseline,
            savedBaseline: baseline,
            failure: undefined,
            wasEditing: true,
          },
          newTab,
        );
        return;
      }
      const wasEditing = !readOnly && (pinnedRef.current || isDirty() || hasFailure());
      const handoff = captureHandoff(wasEditing, scrollerRef.current);
      onPromote(entry.id, handoff, newTab);
    };
    const siblingEditors = !readOnly
      ? getLiveEditors(vaultRoot, entry.path).filter((editor) => editor.role !== 'hover')
      : [];
    if (siblingEditors.some((editor) => Boolean(editor.hasFailure?.()))) {
      onSiblingConflict?.();
      finishPromote(true);
      return;
    }
    const hasBusyOrDirtySibling = siblingEditors.some((editor) => editor.isDirty() || editor.isBusyOrFailed());
    if (pendingSiblingSyncRef.current || hasBusyOrDirtySibling) {
      void (async () => {
        const ok = await (pendingSiblingSyncRef.current ?? syncSiblingsBeforeEdit());
        if (!ok) {
          onSiblingConflict?.();
          finishPromote(true);
          return;
        }
        finishPromote(false);
      })();
      return;
    }
    finishPromote(false);
  }, [captureHandoff, entry.id, entry.path, hasFailure, isDirty, onFocusRecoveryTab, onPromote, onSiblingConflict, readOnly, recoveryTabId, session, siblingConflict, syncSiblingsBeforeEdit, vaultRoot]);

  const handleExpandClick = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    promoteNow(opensInNewTab(event));
  }, [promoteNow]);

  const handleFocusCapture = useCallback(() => {
    if (readOnly) return;
    onPin(entry.id);
    const sync = syncSiblingsBeforeEdit();
    pendingSiblingSyncRef.current = sync;
    void sync.then((ok) => {
      if (pendingSiblingSyncRef.current === sync) pendingSiblingSyncRef.current = null;
      if (!ok) onSiblingConflict?.();
    });
  }, [entry.id, onPin, onSiblingConflict, readOnly, syncSiblingsBeforeEdit]);

  const handleKeyDownCapture = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!event.metaKey || event.ctrlKey || event.shiftKey || event.nativeEvent.isComposing) return;
    if (event.altKey && event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) promoteNow(false);
      return;
    }
    if (!event.altKey && (event.code === 'KeyS' || event.key.toLowerCase() === 's')) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && !readOnly) void (hasFailure() ? retry() : save(true));
    }
  }, [hasFailure, promoteNow, readOnly, retry, save]);

  return (
    <div
      className="hover-note-body"
      data-has-error={state.kind === 'failed' ? 'true' : undefined}
      style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: '1 1 auto' }}
      onPointerDown={() => { if (!readOnly) onPin(entry.id); }}
      onFocusCapture={handleFocusCapture}
      onKeyDownCapture={handleKeyDownCapture}
    >
      {state.kind === 'failed' && (
        <div
          className="hover-note-error"
          role="alert"
          title={state.message}
          data-testid="hover-note-save-error"
        >
          Not saved{' '}
          {!readOnly && <button type="button" className="quiet-button" onClick={() => { void retry(); }}>Retry</button>}
        </div>
      )}
      {readOnly && recoveryTabId !== undefined && (
        <div className="hover-note-notice" role="status" data-testid="hover-note-recovery-notice">
          Unsaved recovery draft open in tab
        </div>
      )}
      {readOnly && recoveryTabId === undefined && siblingConflict && (
        <div className="hover-note-notice" role="status" data-testid="hover-note-conflict-notice">
          Unsaved draft open in tab — click ⤢ to view
        </div>
      )}
      <button
        type="button"
        className="hover-note-expand"
        aria-label={readOnly && recoveryTabId !== undefined ? `Switch to unsaved recovery tab for ${noteTitle(entry.path)}` : `Open ${noteTitle(entry.path)} in tab`}
        title={readOnly && recoveryTabId !== undefined ? 'Switch to unsaved recovery tab' : 'Open in tab (⌥⌘↵)'}
        data-testid="hover-note-expand"
        onMouseDown={(event) => event.preventDefault()}
        onClick={handleExpandClick}
      >
        <ExpandIcon />
      </button>
      <div ref={scrollerRef} className="hover-note-scroller">
        {separator ? (
          <Editor
            path={entry.path}
            autoFocus={entry.autoFocus && !readOnly}
            live={editingMode === 'live'}
            passive={readOnly}
            initial={session.initialText}
            lineSeparator={separator}
            extensions={readOnly ? READ_ONLY_EXTENSIONS : undefined}
            onViewReady={setView}
            onDirty={readOnly ? undefined : markDirty}
            onOpenWikiLink={(target) => onOpenLink(target, entry.path, true)}
            scrollToHeading={scrollToHeading}
            preservePreviewOnJump={!entry.pinned}
            linkTargets={linkTargets}
            headingsFor={headingsFor}
            blockSource={blockSource}
            resolvePreviewLink={resolvePreviewLink}
            resolvePreviewAsset={resolvePreviewAsset}
            previewRevision={externalPreviewRevision}
          />
        ) : (
          <p className="hover-note-mixed" data-testid="hover-note-mixed-line-endings">
            This note mixes line endings, so Epizen won’t edit it.
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Chromeless floating Note Editor card portaled via `<Layer>` and isolated inside `<ErrorBoundary>`.
 * Unpinned mode previews without stealing parent focus; clicking inside pins and enables live CM6 editing.
 */
export function HoverNotePopover(props: HoverNotePopoverProps) {
  const { entry } = props;
  const fallbackPos = useMemo<ComputedPosition>(
    () => computePopoverPosition(entry, 460, entry.fileKind === 'image' ? 260 : 280),
    [entry],
  );
  const fallbackStyle: CSSProperties = {
    left: `${Math.round(fallbackPos.left)}px`,
    top: `${Math.round(fallbackPos.top)}px`,
  };
  return (
    <Layer>
      <ErrorBoundary
        label="Note preview"
        frame={(message) => (
          <article
            className="hover-note-popover hover-note-crashed"
            style={fallbackStyle}
            data-hover-popover-depth={entry.depth}
            data-placement={fallbackPos.placement}
          >
            {message}
          </article>
        )}
      >
        <HoverNotePopoverContent {...props} />
      </ErrorBoundary>
    </Layer>
  );
}

function HoverNotePopoverContent({
  entry,
  vaultRoot,
  files,
  headings,
  texts,
  linkTargets,
  editingMode = 'live',
  recoveryTabId,
  onFocusRecoveryTab,
  onSaved,
  onExternalNoteUpdated,
  onHeadingSettled,
  onUnsaved,
  onOpenLink,
  onPromote,
  onOpenImage,
  onPin,
  onRegisterHandle,
  onMouseEnter,
  onMouseLeave,
}: HoverNotePopoverProps) {
  const cardRef = useRef<HTMLElement>(null);
  const [siblingConflict, setSiblingConflict] = useState<boolean>(() => (
    entry.fileKind === 'note'
    && getLiveEditors(vaultRoot, entry.path).some((editor) => editor.role !== 'hover' && Boolean(editor.hasFailure?.()))
  ));
  const readOnly = recoveryTabId !== undefined || siblingConflict;

  // Paint synchronously from live editor snapshot or hydrated `texts` (0ms flash),
  // then reconcile after flushing dirty siblings + awaiting target path save queue.
  const [loadedText, setLoadedText] = useState<string | undefined>(() => {
    if (entry.fileKind !== 'note') return '';
    const liveClean = getLiveEditors(vaultRoot, entry.path).find((editor) => !editor.isBusyOrFailed());
    return liveClean?.getSnapshot() ?? texts.get(entry.path);
  });
  const [loadError, setLoadError] = useState<string>();

  useEffect(() => {
    if (entry.fileKind !== 'note') return;
    let cancelled = false;
    void (async () => {
      try {
        if (!readOnly) {
          const flushed = await flushLiveEditors(vaultRoot, entry.path, { dirtyOnly: true });
          if (cancelled) return;
          if (!flushed) {
            setSiblingConflict(true);
          }
        }
        await whenPathSaved(vaultRoot, entry.path);
        const diskText = await serializeByPath(vaultRoot, entry.path, () => readNote(entry.path, vaultRoot));
        if (cancelled || typeof diskText !== 'string') return;
        setLoadedText((prev) => (prev === undefined ? diskText : prev));
        broadcastExternalSync(vaultRoot, entry.path, diskText);
      } catch (err) {
        if (!cancelled) {
          setLoadedText((prev) => {
            if (prev === undefined) setLoadError(err instanceof Error ? err.message : String(err));
            return prev;
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [entry.fileKind, entry.path, readOnly, vaultRoot]);

  // Register lightweight handle for image or loading state so close/corridor checks always find the DOM node.
  useEffect(() => {
    if (entry.fileKind === 'note' && loadedText !== undefined) return;
    onRegisterHandle(entry.id, {
      flushAndCheck: () => Promise.resolve(true),
      isDirtyOrFailed: () => false,
      getElement: () => cardRef.current,
    });
    return () => onRegisterHandle(entry.id, null);
  }, [entry.fileKind, entry.id, loadedText, onRegisterHandle]);

  const initialPos = useMemo<ComputedPosition>(
    () => computePopoverPosition(entry, 460, entry.fileKind === 'image' ? 260 : 280),
    [entry],
  );

  useLayoutEffect(() => {
    const applyLayout = () => {
      const el = cardRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const parentEl = entry.depth === 2 ? document.querySelector<HTMLElement>('[data-hover-popover-depth="1"]') : null;
      const parentRect = parentEl ? parentEl.getBoundingClientRect() : null;
      const next = computePopoverPosition(entry, rect.width, rect.height, parentRect);
      el.style.left = `${Math.round(next.left)}px`;
      el.style.top = `${Math.round(next.top)}px`;
      el.dataset.placement = next.placement;
    };
    applyLayout();
    window.addEventListener('resize', applyLayout);
    return () => window.removeEventListener('resize', applyLayout);
  }, [entry, loadedText]);

  const style: CSSProperties = {
    left: `${Math.round(initialPos.left)}px`,
    top: `${Math.round(initialPos.top)}px`,
  };

  return (
    <article
      ref={cardRef}
      className="hover-note-popover"
      style={style}
      role="dialog"
      aria-modal="false"
      aria-label={noteTitle(entry.path)}
      data-testid={entry.depth === 1 ? 'hover-note-popover' : 'hover-note-popover-nested'}
      data-hover-popover-depth={entry.depth}
      data-path={entry.path}
      data-from-path={entry.path}
      data-pinned={entry.pinned ? 'true' : 'false'}
      data-placement={initialPos.placement}
      data-kind={entry.fileKind}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    >
      {entry.fileKind === 'image' ? (
        <>
          <button
            type="button"
            className="hover-note-expand"
            aria-label={`Open ${noteTitle(entry.path)} in tab`}
            title="Open in tab"
            data-testid="hover-note-expand"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onOpenImage(entry.id, entry.path, opensInNewTab(event));
            }}
          >
            <ExpandIcon />
          </button>
          <div className="hover-note-image-wrap">
            <VaultImage
              path={entry.path}
              alt={noteTitle(entry.path)}
              thumbWidth={640}
              className="hover-note-image"
            />
          </div>
        </>
      ) : loadError ? (
        <div className="hover-note-scroller">
          <p className="hover-note-mixed" role="alert">Couldn’t read this note: {loadError}</p>
        </div>
      ) : loadedText === undefined ? null : (
        <HoverNoteEditorBody
          key={`${entry.id}:${entry.path}:${readOnly ? 'ro' : 'rw'}`}
          entry={entry}
          initialText={loadedText}
          vaultRoot={vaultRoot}
          files={files}
          headings={headings}
          texts={texts}
          linkTargets={linkTargets}
          editingMode={editingMode}
          readOnly={readOnly}
          siblingConflict={siblingConflict}
          onSiblingConflict={() => setSiblingConflict(true)}
          recoveryTabId={recoveryTabId}
          onFocusRecoveryTab={onFocusRecoveryTab}
          onSaved={onSaved}
          onExternalNoteUpdated={onExternalNoteUpdated}
          onHeadingSettled={onHeadingSettled}
          onUnsaved={onUnsaved}
          onOpenLink={onOpenLink}
          onPromote={onPromote}
          onPin={onPin}
          onRegisterHandle={onRegisterHandle}
          cardRef={cardRef}
        />
      )}
    </article>
  );
}
