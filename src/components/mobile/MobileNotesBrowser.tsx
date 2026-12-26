import type { EditorView } from '@codemirror/view';
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { NoteNavMeta, VaultFile } from '../../lib/api';
import type { LinkTarget } from '../../lib/completion';
import { formatDate, today } from '../../lib/dates';
import { createNavMetaIndex } from '../../lib/navigator/extractMeta';
import { filterNavigatorItems, projectNavigatorItems } from '../../lib/navigator/filter';
import { buildNavigatorRows, formatCardDate } from '../../lib/navigator/grouping';
import { buildFolderCountTree, buildTagTree } from '../../lib/navigator/tagTree';
import type {
  FolderTreeNode,
  NavigatorNoteItem,
  NavigatorScope,
  NavigatorSort,
  TagTreeNode,
} from '../../lib/navigator/types';
import { buildPrefixSums, computeVirtualRange } from '../../lib/navigator/virtualWindow';
import {
  flushBeforeClose,
  registerNoteDraft,
  serializeByPath,
  trackSave,
  whenPathSaved,
} from '../../lib/saving';
import { lineEnding } from '../../lib/text';
import { Editor } from '../Editor';
import { useVaultImage } from '../useVaultImage';
import { MobileEditorToolbar } from './MobileEditorToolbar';
import { validateMobileNoteTitle } from './mobileHabits';

const SAVE_DEBOUNCE_MS = 600;
// Fixed row wrapper heights include the 8px bottom spacing so prefix sums match rendered DOM 1:1.
const MOBILE_HEADER_HEIGHT = 34;
const MOBILE_CARD_BASE_HEIGHT = 82;
const MOBILE_CARD_EXCERPT_HEIGHT = 112;

export interface MobileNotesBrowserProps {
  vaultRoot?: string;
  files: VaultFile[];
  folders?: readonly string[];
  texts: ReadonlyMap<string, string>;
  navMeta?: ReadonlyMap<string, NoteNavMeta>;
  todayIso?: string;
  timeZone?: string;
  preferFrontmatterTitle?: boolean;
  frontmatterTagsOnly?: boolean;
  activeNotePath?: string;
  linkTargets: LinkTarget[];
  onSelectNote: (path: string | undefined) => void;
  onSaveNote: (path: string, nextText: string, expected: string) => Promise<void> | void;
  onCreateNote: (title: string) => Promise<string | undefined> | void;
  onOpenWikiLink?: (target: string) => void;
}

function findFolderNode(nodes: readonly FolderTreeNode[], targetPath: string): FolderTreeNode | undefined {
  for (const node of nodes) {
    if (node.path === targetPath) return node;
    if (targetPath.startsWith(`${node.path}/`)) {
      const found = findFolderNode(node.children, targetPath);
      if (found) return found;
    }
  }
  return undefined;
}

function findTagNode(nodes: readonly TagTreeNode[], targetLower: string): TagTreeNode | undefined {
  for (const node of nodes) {
    const lower = node.tag.toLowerCase();
    if (lower === targetLower) return node;
    if (targetLower.startsWith(`${lower}/`)) {
      const found = findTagNode(node.children, targetLower);
      if (found) return found;
    }
  }
  return undefined;
}

interface MobileNoteCardProps {
  item: NavigatorNoteItem;
  height: number;
  showFolder: boolean;
  todayIso: string;
  timeZone?: string;
  sortByCreated: boolean;
  onOpen: (path: string) => void;
}

const MobileNoteCard = memo(function MobileNoteCard({
  item,
  height,
  showFolder,
  todayIso,
  timeZone,
  sortByCreated,
  onOpen,
}: MobileNoteCardProps) {
  const [failedUrl, setFailedUrl] = useState<string>();
  const thumb = useVaultImage(item.coverPath, Boolean(item.coverPath), 112, item.coverModified);
  const showThumb = Boolean(item.coverPath && thumb.url && !thumb.failed && failedUrl !== thumb.url);

  const dateIso = sortByCreated ? item.createdDay : item.modifiedDay;
  const dateMs = sortByCreated ? item.createdMs : item.modifiedMs;
  const dateLabel = formatCardDate(dateIso, dateMs, todayIso, timeZone);
  const folderShort = showFolder && item.folder ? item.folder.split('/').at(-1) : undefined;
  const visibleTags = item.tags.slice(0, 2);

  return (
    <div className="mobile-note-row" style={{ height: `${height}px` }}>
      <button
        type="button"
        className={`mobile-note-item ${showThumb ? 'has-cover' : ''}`}
        onClick={() => onOpen(item.path)}
        data-testid={`mobile-note-item-${item.stem}`}
        data-path={item.path}
      >
        <div className="mobile-note-item-main">
          <span className="mobile-note-item-title">{item.displayTitle}</span>
          {item.meta.excerpt ? (
            <span className="mobile-note-item-excerpt">{item.meta.excerpt}</span>
          ) : (
            <span className="mobile-note-item-path">{item.path}</span>
          )}
          <span className="mobile-note-item-meta">
            {dateLabel && <span>{dateLabel}</span>}
            {folderShort && <span className="mobile-note-item-folder">{folderShort}</span>}
            {item.meta.tasksTotal > 0 && (
              <span>
                {item.meta.tasksTotal - item.meta.tasksOpen}/{item.meta.tasksTotal}
              </span>
            )}
            {visibleTags.map((tag) => (
              <span key={tag} className="mobile-note-item-tag">#{tag}</span>
            ))}
          </span>
        </div>
        {showThumb && (
          <img
            className="mobile-note-item-thumb"
            src={thumb.url}
            alt=""
            width={56}
            height={56}
            decoding="async"
            loading="lazy"
            onError={() => setFailedUrl(thumb.url)}
            data-testid="mobile-note-thumb"
          />
        )}
      </button>
    </div>
  );
});

const SORT_LABELS: Record<NavigatorSort, string> = {
  'modified-desc': 'Modified',
  'modified-asc': 'Modified ↑',
  'created-desc': 'Created',
  'created-asc': 'Created ↑',
  'title-asc': 'Title A–Z',
  'title-desc': 'Title Z–A',
};

export function MobileNotesBrowser({
  vaultRoot,
  files,
  folders = [],
  texts,
  navMeta,
  todayIso: todayIsoProp,
  timeZone,
  preferFrontmatterTitle = false,
  frontmatterTagsOnly = false,
  activeNotePath,
  linkTargets,
  onSelectNote,
  onSaveNote,
  onCreateNote,
  onOpenWikiLink,
}: MobileNotesBrowserProps) {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [scope, setScope] = useState<NavigatorScope>({ kind: 'all' });
  const [browseTab, setBrowseTab] = useState<'folders' | 'tags'>('folders');
  const [sort, setSort] = useState<NavigatorSort>('modified-desc');
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<{ path: string; message: string; draft: string } | null>(null);
  const [copiedDraft, setCopiedDraft] = useState(false);
  const [savingNav, setSavingNav] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editorView, setEditorView] = useState<EditorView | null>(null);
  const [localTextByPath, setLocalTextByPath] = useState<ReadonlyMap<string, { text: string; baseExternal: string }>>(
    () => new Map(),
  );

  // Virtual list state
  const listRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);

  // Per-path lossless save tracking: prevents stale v1 reload on rapid Back -> Reopen
  // and keeps unsaved drafts intact if a save rejects.
  const activePathRef = useRef<string | undefined>(activeNotePath);
  const savedByPathRef = useRef<Map<string, string>>(
    new Map(activeNotePath ? [[activeNotePath, texts.get(activeNotePath) ?? '']] : []),
  );
  const prevExternalTextByPathRef = useRef<Map<string, string>>(
    new Map(activeNotePath ? [[activeNotePath, texts.get(activeNotePath) ?? '']] : []),
  );
  const pendingDraftByPathRef = useRef<Map<string, string>>(new Map());
  const inflightDraftByPathRef = useRef<Map<string, string>>(new Map());
  const inflightCountByPathRef = useRef<Map<string, number>>(new Map());
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftHandleRef = useRef<ReturnType<typeof registerNoteDraft> | null>(null);
  const onSaveNoteRef = useRef(onSaveNote);
  useEffect(() => {
    onSaveNoteRef.current = onSaveNote;
  }, [onSaveNote]);

  const flushPath = useCallback(
    async (targetPath?: string): Promise<string | undefined> => {
      const path = targetPath ?? activePathRef.current;
      if (!path) return undefined;
      if (path === activePathRef.current && saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }

      const draft = pendingDraftByPathRef.current.get(path);
      if (draft === undefined) {
        // Wait for any already in-flight save for this path before claiming clean.
        if ((inflightCountByPathRef.current.get(path) ?? 0) > 0) {
          await whenPathSaved(vaultRoot, path);
        }
        return pendingDraftByPathRef.current.has(path) ? path : undefined;
      }

      const nextToWrite = draft;
      const baseExternal = texts.get(path) ?? '';
      setLocalTextByPath((prev) => {
        const next = new Map(prev);
        next.set(path, { text: nextToWrite, baseExternal });
        return next;
      });
      pendingDraftByPathRef.current.delete(path);
      inflightDraftByPathRef.current.set(path, nextToWrite);
      inflightCountByPathRef.current.set(path, (inflightCountByPathRef.current.get(path) ?? 0) + 1);
      if (activePathRef.current === path) {
        draftHandleRef.current?.update('saving');
      }

      const work = serializeByPath(vaultRoot, path, async (): Promise<string | undefined> => {
        const expected = savedByPathRef.current.get(path) ?? texts.get(path) ?? '';
        if (nextToWrite === expected) {
          setSaveError((prev) => (prev?.path === path ? null : prev));
          return undefined;
        }
        try {
          await onSaveNoteRef.current(path, nextToWrite, expected);
          savedByPathRef.current.set(path, nextToWrite);
          setSaveError((prev) => (prev?.path === path ? null : prev));
          setCopiedDraft(false);
          if (activePathRef.current === path && !pendingDraftByPathRef.current.has(path)) {
            draftHandleRef.current?.update('editing');
          }
          return undefined;
        } catch (error) {
          // Restore failed draft only if the user hasn't typed something even newer.
          if (!pendingDraftByPathRef.current.has(path)) {
            pendingDraftByPathRef.current.set(path, nextToWrite);
          }
          if (activePathRef.current === path) {
            draftHandleRef.current?.update('unsaved');
          }
          setSaveError({
            path,
            message: error instanceof Error ? error.message : String(error),
            draft: pendingDraftByPathRef.current.get(path) ?? nextToWrite,
          });
          return path;
        } finally {
          const remaining = (inflightCountByPathRef.current.get(path) ?? 1) - 1;
          if (remaining <= 0) {
            inflightCountByPathRef.current.delete(path);
            inflightDraftByPathRef.current.delete(path);
          } else {
            inflightCountByPathRef.current.set(path, remaining);
          }
        }
      });

      return trackSave(work, 'note', path);
    },
    [texts, vaultRoot],
  );

  const flushPendingSave = useCallback((): Promise<string | undefined> => flushPath(), [flushPath]);

  // Register open mobile note with shared active-draft coordinator so Git Sync / background writers wait.
  useEffect(() => {
    draftHandleRef.current?.release();
    draftHandleRef.current = null;
    if (!activeNotePath) return;
    const initialState = pendingDraftByPathRef.current.has(activeNotePath) ? 'dirty' : 'editing';
    const handle = registerNoteDraft(activeNotePath, initialState);
    draftHandleRef.current = handle;
    return () => {
      handle.release();
      if (draftHandleRef.current === handle) draftHandleRef.current = null;
    };
  }, [activeNotePath]);

  // Sync baselines when switching activeNotePath (flushing any prior dirty note without losing its draft).
  useEffect(() => {
    const prevPath = activePathRef.current;
    if (prevPath && prevPath !== activeNotePath && pendingDraftByPathRef.current.has(prevPath)) {
      void flushPath(prevPath);
    }
    activePathRef.current = activeNotePath;
    if (activeNotePath) {
      const fromTexts = texts.get(activeNotePath) ?? '';
      if (!prevExternalTextByPathRef.current.has(activeNotePath)) {
        prevExternalTextByPathRef.current.set(activeNotePath, fromTexts);
      }
      const hasLocalOrInflight =
        pendingDraftByPathRef.current.has(activeNotePath) ||
        inflightDraftByPathRef.current.has(activeNotePath) ||
        (inflightCountByPathRef.current.get(activeNotePath) ?? 0) > 0;
      if (!hasLocalOrInflight && !savedByPathRef.current.has(activeNotePath)) {
        savedByPathRef.current.set(activeNotePath, fromTexts);
      }
    }
  }, [activeNotePath, flushPath]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep savedByPathRef fresh ONLY when external `texts` genuinely changed AND no local draft/save is active.
  useEffect(() => {
    if (!activeNotePath) return;
    const fromTexts = texts.get(activeNotePath);
    if (fromTexts === undefined) return;
    const prevExternal = prevExternalTextByPathRef.current.get(activeNotePath);
    if (prevExternal === fromTexts) return;
    prevExternalTextByPathRef.current.set(activeNotePath, fromTexts);
    const isBusy =
      pendingDraftByPathRef.current.has(activeNotePath) ||
      inflightDraftByPathRef.current.has(activeNotePath) ||
      (inflightCountByPathRef.current.get(activeNotePath) ?? 0) > 0 ||
      saveTimerRef.current !== null ||
      saveError?.path === activeNotePath;
    if (!isBusy) {
      savedByPathRef.current.set(activeNotePath, fromTexts);
    }
  }, [activeNotePath, saveError?.path, texts]);

  // Register with global flushBeforeClose + visibilitychange + unmount flush (wrapped in trackSave).
  useEffect(() => {
    const unregister = flushBeforeClose(() => flushPendingSave(), 'note');
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushPendingSave();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      unregister();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      void flushPendingSave();
    };
  }, [flushPendingSave]);

  const scheduleDraftSave = useCallback(
    (next: string) => {
      const path = activePathRef.current;
      if (!path) return;
      pendingDraftByPathRef.current.set(path, next);
      draftHandleRef.current?.update('dirty');
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        void flushPath(path);
      }, SAVE_DEBOUNCE_MS);
    },
    [flushPath],
  );

  // Track virtual list container size
  useEffect(() => {
    const el = listRef.current;
    if (!el || activeNotePath) return;
    setViewportHeight(el.clientHeight);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      setViewportHeight(el.clientHeight);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeNotePath]);

  const readLocalNavMeta = useMemo(() => createNavMetaIndex(), []);
  const effectiveNavMeta = useMemo(
    () => navMeta ?? readLocalNavMeta(files, texts),
    [navMeta, readLocalNavMeta, files, texts],
  );
  const todayIso = useMemo(() => todayIsoProp ?? formatDate(today(), 'YYYY-MM-DD'), [todayIsoProp]);

  const allItems = useMemo(
    () =>
      projectNavigatorItems(files, effectiveNavMeta, {
        preferFrontmatterTitle,
        frontmatterTagsOnly,
        timeZone,
      }),
    [files, effectiveNavMeta, preferFrontmatterTitle, frontmatterTagsOnly, timeZone],
  );

  const folderTreeData = useMemo(() => buildFolderCountTree(files, folders), [files, folders]);
  const tagTree = useMemo(() => buildTagTree(allItems), [allItems]);

  const filteredItems = useMemo(
    () =>
      filterNavigatorItems(allItems, scope, deferredQuery, {
        includeSubfolders: true,
        todayIso,
      }),
    [allItems, scope, deferredQuery, todayIso],
  );

  const rows = useMemo(() => {
    const built = buildNavigatorRows(filteredItems, {
      groupBy: sort.startsWith('title-') ? 'none' : 'date',
      sort,
      density: 'comfortable',
      todayIso,
      showPinnedGroup: false,
    });
    return built.map((row) =>
      row.kind === 'header'
        ? { ...row, height: MOBILE_HEADER_HEIGHT }
        : { ...row, height: row.item.meta.excerpt ? MOBILE_CARD_EXCERPT_HEIGHT : MOBILE_CARD_BASE_HEIGHT },
    );
  }, [filteredItems, sort, todayIso]);

  const layout = useMemo(() => buildPrefixSums(rows.map((r) => r.height)), [rows]);
  const effectiveViewportH = viewportHeight > 0 ? viewportHeight : 640;
  const maxScroll = Math.max(0, layout.totalHeight - effectiveViewportH);
  const clampedScrollTop = Math.min(scrollTop, maxScroll);

  useLayoutEffect(() => {
    if (listRef.current && listRef.current.scrollTop > maxScroll) {
      listRef.current.scrollTop = maxScroll;
    }
    if (scrollTop <= maxScroll) return;
    const raf = requestAnimationFrame(() => {
      setScrollTop((prev) => (prev > maxScroll ? maxScroll : prev));
    });
    return () => cancelAnimationFrame(raf);
  }, [maxScroll, scrollTop]);

  const range = useMemo(
    () => computeVirtualRange(layout, clampedScrollTop, effectiveViewportH, 8),
    [layout, clampedScrollTop, effectiveViewportH],
  );
  const visibleRows = useMemo(() => rows.slice(range.start, range.end), [rows, range.start, range.end]);

  // Nested drill-down pills for active folder or tag scope
  const currentFolderNode = scope.kind === 'folder' && scope.path
    ? findFolderNode(folderTreeData.nodes, scope.path)
    : undefined;
  const folderChildren = currentFolderNode ? currentFolderNode.children : folderTreeData.nodes;
  const parentFolderPath = scope.kind === 'folder' && scope.path.includes('/')
    ? scope.path.slice(0, scope.path.lastIndexOf('/'))
    : undefined;

  const currentTagNode = scope.kind === 'tag'
    ? findTagNode(tagTree, scope.tag.toLowerCase())
    : undefined;
  const tagChildren = currentTagNode ? currentTagNode.children : tagTree;
  const parentTag = scope.kind === 'tag' && scope.tag.includes('/')
    ? scope.tag.slice(0, scope.tag.lastIndexOf('/'))
    : undefined;

  const resetScroll = () => {
    setScrollTop(0);
    if (listRef.current) listRef.current.scrollTop = 0;
  };

  const handleBack = useCallback(async () => {
    if (savingNav) return;
    setSavingNav(true);
    try {
      const failed = await flushPendingSave();
      if (failed !== undefined) {
        // Keep the user's draft open with inline Retry / Copy recovery (zero silent data loss).
        return;
      }
      setEditing(false);
      onSelectNote(undefined);
    } finally {
      setSavingNav(false);
    }
  }, [flushPendingSave, onSelectNote, savingNav]);

  const handleDoneEditing = useCallback(async () => {
    if (savingNav) return;
    setSavingNav(true);
    try {
      const failed = await flushPendingSave();
      if (failed !== undefined) {
        return;
      }
      setEditing(false);
    } finally {
      setSavingNav(false);
    }
  }, [flushPendingSave, savingNav]);

  const handleSelectNoteGuarded = useCallback(
    async (nextPath: string) => {
      if (activePathRef.current && activePathRef.current !== nextPath) {
        const failed = await flushPendingSave();
        if (failed !== undefined) return;
      }
      onSelectNote(nextPath);
    },
    [flushPendingSave, onSelectNote],
  );

  if (activeNotePath) {
    const externalText = texts.get(activeNotePath) ?? '';
    const localEntry = localTextByPath.get(activeNotePath);
    const currentText =
      localEntry && localEntry.baseExternal === externalText ? localEntry.text : externalText;
    const detectedEol = lineEnding(currentText);
    const mixedLineEndings = detectedEol === undefined;
    const isEditingAllowed = editing && !mixedLineEndings;
    const title = activeNotePath.split('/').pop()?.replace(/\.md$/i, '') ?? activeNotePath;
    return (
      <section className="mobile-notes" data-testid="mobile-note-detail">
        <div className="mobile-period-nav">
          <button
            type="button"
            className="mobile-icon-btn"
            aria-label="Back to notes"
            disabled={savingNav}
            onClick={() => { void handleBack(); }}
            data-testid="mobile-note-back"
          >
            ‹ Notes
          </button>
          <div className="mobile-period-label-wrap">
            <span className="mobile-period-label">{title}</span>
            <span className="mobile-period-sub">{activeNotePath}</span>
          </div>
          <button
            type="button"
            className="mobile-icon-btn is-accent"
            disabled={savingNav || mixedLineEndings}
            onClick={() => {
              if (isEditingAllowed) {
                void handleDoneEditing();
              } else if (!mixedLineEndings) {
                setEditing(true);
              }
            }}
            data-testid="mobile-note-edit-btn"
          >
            {isEditingAllowed ? 'Done' : 'Edit'}
          </button>
        </div>

        {mixedLineEndings && (
          <div className="vault-sync-notice" role="status" data-testid="mobile-note-mixed-eol">
            This note has mixed line endings (CRLF and LF) and is read-only here so unchanged lines are never rewritten.
          </div>
        )}

        {saveError && saveError.path === activeNotePath && (
          <div className="vault-sync-notice is-error" role="alert" data-testid="mobile-note-save-error">
            <span>Couldn’t save note: {saveError.message}</span>{' '}
            <button
              type="button"
              className="mobile-icon-btn"
              onClick={() => void flushPendingSave()}
              data-testid="mobile-note-save-retry"
            >
              Retry
            </button>{' '}
            <button
              type="button"
              className="mobile-icon-btn"
              onClick={() => {
                const draftToCopy = pendingDraftByPathRef.current.get(activeNotePath) ?? saveError.draft;
                void navigator.clipboard?.writeText(draftToCopy).then(() => setCopiedDraft(true)).catch(() => undefined);
              }}
              data-testid="mobile-note-save-copy"
            >
              {copiedDraft ? 'Copied' : 'Copy draft'}
            </button>
          </div>
        )}

        <div
          className="mobile-editor-wrap"
          onClick={(event) => {
            if (isEditingAllowed || mixedLineEndings) return;
            const target = event.target as HTMLElement | null;
            if (target?.closest('a, button, .cm-link, .cm-wikilink, .cm-note-link, [data-wikilink]')) {
              return;
            }
            setEditing(true);
          }}
        >
          <Editor
            key={activeNotePath}
            initial={currentText}
            lineSeparator={detectedEol ?? '\n'}
            live={!isEditingAllowed}
            passive={!isEditingAllowed}
            linkTargets={linkTargets}
            onOpenWikiLink={onOpenWikiLink}
            onViewReady={setEditorView}
            onChange={mixedLineEndings ? undefined : scheduleDraftSave}
            placeholder="Start writing…"
          />
        </div>

        <MobileEditorToolbar
          view={editorView}
          visible={isEditingAllowed}
          onDone={() => { void handleDoneEditing(); }}
        />
      </section>
    );
  }

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    setCreateError(null);
    const validation = validateMobileNoteTitle(newTitle, files);
    if (!validation.ok) {
      setCreateError(validation.error);
      return;
    }
    try {
      const createdPath = await onCreateNote(validation.title);
      setNewTitle('');
      setCreateError(null);
      setCreating(false);
      if (createdPath) {
        onSelectNote(createdPath);
        setEditing(true);
      }
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : String(error));
    }
  };

  const sortByCreated = sort === 'created-desc' || sort === 'created-asc';
  const showFolderInCard = scope.kind !== 'folder' || Boolean(currentFolderNode?.children.length);

  return (
    <section className="mobile-notes" data-testid="mobile-notes-browser">
      <div className="mobile-search-bar">
        <input
          type="search"
          className="mobile-search-input"
          placeholder="Filter notes, #tag, @date…"
          aria-label="Search notes"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            resetScroll();
          }}
          data-testid="mobile-notes-search"
        />
        <label className="mobile-sort-wrap">
          <span className="sr-only">Sort notes</span>
          <select
            className="mobile-sort-select"
            aria-label="Sort notes"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as NavigatorSort);
              resetScroll();
            }}
            data-testid="mobile-notes-sort"
          >
            {(Object.keys(SORT_LABELS) as NavigatorSort[]).map((opt) => (
              <option key={opt} value={opt}>{SORT_LABELS[opt]}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="mobile-icon-btn is-accent"
          onClick={() => {
            setCreateError(null);
            setCreating((prev) => !prev);
          }}
          data-testid="mobile-new-note-btn"
        >
          + New
        </button>
      </div>

      {creating && (
        <form className="mobile-card" onSubmit={(e) => void handleCreate(e)} data-testid="mobile-new-note-form">
          <input
            type="text"
            className="mobile-summary-input"
            placeholder="Note title…"
            aria-label="New note title"
            value={newTitle}
            onChange={(e) => {
              setNewTitle(e.target.value);
              if (createError) setCreateError(null);
            }}
            autoFocus
          />
          {createError && (
            <p className="vault-sync-notice is-error" role="alert" data-testid="mobile-new-note-error">
              {createError}
            </p>
          )}
          <button type="submit" className="mobile-primary-btn" disabled={!newTitle.trim()}>
            Create Note
          </button>
        </form>
      )}

      <div className="mobile-browse-bar">
        <div className="mobile-folder-pills" role="tablist" aria-label="Note folders and tags">
          <button
            type="button"
            role="tab"
            aria-selected={scope.kind === 'all'}
            className={`mobile-folder-pill ${scope.kind === 'all' ? 'is-active' : ''}`}
            onClick={() => {
              setScope({ kind: 'all' });
              resetScroll();
            }}
            data-testid="mobile-pill-all"
          >
            All ({folderTreeData.allCount})
          </button>

          {tagTree.length > 0 && (
            <button
              type="button"
              className={`mobile-folder-pill ${browseTab === 'tags' ? 'is-active' : ''}`}
              onClick={() => {
                setBrowseTab((prev) => (prev === 'folders' ? 'tags' : 'folders'));
              }}
              data-testid="mobile-toggle-tags"
            >
              {browseTab === 'tags' ? 'Folders' : '#Tags'}
            </button>
          )}

          {browseTab === 'folders' ? (
            <>
              {scope.kind === 'folder' && (
                <button
                  type="button"
                  className="mobile-folder-pill is-back"
                  onClick={() => {
                    setScope(parentFolderPath ? { kind: 'folder', path: parentFolderPath } : { kind: 'all' });
                    resetScroll();
                  }}
                  data-testid="mobile-folder-up"
                >
                  ‹ {parentFolderPath ? parentFolderPath.split('/').at(-1) : 'All'}
                </button>
              )}
              {scope.kind === 'folder' && (
                <span className="mobile-folder-pill is-active" data-testid="mobile-folder-current">
                  {scope.path.split('/').at(-1)} ({filteredItems.length})
                </span>
              )}
              {folderChildren.map((node) => (
                <button
                  key={node.path}
                  type="button"
                  role="tab"
                  aria-selected={scope.kind === 'folder' && scope.path === node.path}
                  className={`mobile-folder-pill ${scope.kind === 'folder' && scope.path === node.path ? 'is-active' : ''}`}
                  onClick={() => {
                    setScope({ kind: 'folder', path: node.path });
                    resetScroll();
                  }}
                  data-testid={`mobile-folder-pill-${node.path}`}
                >
                  {node.name} ({node.totalCount})
                </button>
              ))}
            </>
          ) : (
            <>
              {scope.kind === 'tag' && (
                <button
                  type="button"
                  className="mobile-folder-pill is-back"
                  onClick={() => {
                    setScope(parentTag ? { kind: 'tag', tag: parentTag } : { kind: 'all' });
                    resetScroll();
                  }}
                  data-testid="mobile-tag-up"
                >
                  ‹ {parentTag ? `#${parentTag}` : 'All'}
                </button>
              )}
              {scope.kind === 'tag' && (
                <span className="mobile-folder-pill is-active" data-testid="mobile-tag-current">
                  #{scope.tag} ({filteredItems.length})
                </span>
              )}
              {tagChildren.map((node) => (
                <button
                  key={node.tag}
                  type="button"
                  role="tab"
                  aria-selected={scope.kind === 'tag' && scope.tag.toLowerCase() === node.tag.toLowerCase()}
                  className={`mobile-folder-pill ${scope.kind === 'tag' && scope.tag.toLowerCase() === node.tag.toLowerCase() ? 'is-active' : ''}`}
                  onClick={() => {
                    setScope({ kind: 'tag', tag: node.tag });
                    resetScroll();
                  }}
                  data-testid={`mobile-tag-pill-${node.tag}`}
                >
                  #{node.segment} ({node.totalCount})
                </button>
              ))}
            </>
          )}
        </div>
      </div>

      <div
        ref={listRef}
        className="mobile-note-list"
        data-scroll-root="true"
        data-testid="mobile-note-list"
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      >
        {range.topSpacer > 0 && <div style={{ height: `${range.topSpacer}px`, flexShrink: 0 }} aria-hidden="true" />}
        {visibleRows.map((row) => {
          if (row.kind === 'header') {
            return (
              <div
                key={row.key}
                className="mobile-note-group-header"
                style={{ height: `${row.height}px` }}
                data-testid={`mobile-group-${row.key}`}
              >
                <span>{row.label}</span>
                <span className="mobile-note-group-count">{row.count}</span>
              </div>
            );
          }
          return (
            <MobileNoteCard
              key={row.key}
              item={row.item}
              height={row.height}
              showFolder={showFolderInCard}
              todayIso={todayIso}
              timeZone={timeZone}
              sortByCreated={sortByCreated}
              onOpen={(p) => { void handleSelectNoteGuarded(p); }}
            />
          );
        })}
        {range.bottomSpacer > 0 && (
          <div style={{ height: `${range.bottomSpacer}px`, flexShrink: 0 }} aria-hidden="true" />
        )}
        {filteredItems.length === 0 && (
          <p className="vault-sync-notice">No matching notes found.</p>
        )}
      </div>
    </section>
  );
}
