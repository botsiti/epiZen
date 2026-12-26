import type { EditorView } from '@codemirror/view';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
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
import { flushBeforeClose } from '../../lib/saving';
import { Editor } from '../Editor';
import { useVaultImage } from '../useVaultImage';
import { MobileEditorToolbar } from './MobileEditorToolbar';
import { validateMobileNoteTitle } from './mobileHabits';

const SAVE_DEBOUNCE_MS = 600;
const MOBILE_HEADER_HEIGHT = 30;
const MOBILE_CARD_BASE_HEIGHT = 74;
const MOBILE_CARD_EXCERPT_HEIGHT = 104;

export interface MobileNotesBrowserProps {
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
    <button
      type="button"
      className={`mobile-note-item ${showThumb ? 'has-cover' : ''}`}
      style={{ height: `${height}px` }}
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
  const [saveError, setSaveError] = useState<{ path: string; message: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [editorView, setEditorView] = useState<EditorView | null>(null);

  // Virtual list state
  const listRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);

  // Monotonic debounced save state keyed per note path so switching/back never loses expected token
  const activePathRef = useRef<string | undefined>(activeNotePath);
  const savedByPathRef = useRef<Map<string, string>>(
    new Map(activeNotePath ? [[activeNotePath, texts.get(activeNotePath) ?? '']] : []),
  );
  const pendingDraftRef = useRef<string | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const onSaveNoteRef = useRef(onSaveNote);
  useEffect(() => {
    onSaveNoteRef.current = onSaveNote;
  }, [onSaveNote]);

  const flushPendingSave = useCallback(async (): Promise<string | undefined> => {
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const path = activePathRef.current;
    const draft = pendingDraftRef.current;
    if (!path || draft === null) {
      pendingDraftRef.current = null;
      return undefined;
    }
    const currentExpected = savedByPathRef.current.get(path) ?? '';
    if (draft === currentExpected) {
      pendingDraftRef.current = null;
      return undefined;
    }
    const nextToWrite = draft;
    pendingDraftRef.current = null;

    let failedPath: string | undefined;
    const run = saveChainRef.current.then(async () => {
      const expected = savedByPathRef.current.get(path) ?? '';
      if (nextToWrite === expected) return;
      try {
        await onSaveNoteRef.current(path, nextToWrite, expected);
        savedByPathRef.current.set(path, nextToWrite);
        setSaveError(null);
      } catch (error) {
        failedPath = path;
        if (activePathRef.current === path) {
          pendingDraftRef.current = nextToWrite;
        }
        setSaveError({ path, message: error instanceof Error ? error.message : String(error) });
      }
    });
    saveChainRef.current = run.catch(() => undefined);
    await run;
    return failedPath;
  }, []);

  // Sync savedByPathRef when switching notes (flushing any prior dirty note first)
  useEffect(() => {
    const prevPath = activePathRef.current;
    if (prevPath && prevPath !== activeNotePath && pendingDraftRef.current !== null) {
      void flushPendingSave();
    }
    activePathRef.current = activeNotePath;
    if (activeNotePath) {
      savedByPathRef.current.set(activeNotePath, texts.get(activeNotePath) ?? '');
    }
    pendingDraftRef.current = null;
  }, [activeNotePath, flushPendingSave]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep savedByPathRef fresh on external reload when no local draft is dirty
  useEffect(() => {
    if (!activeNotePath) return;
    if (pendingDraftRef.current === null && saveTimerRef.current === null) {
      savedByPathRef.current.set(activeNotePath, texts.get(activeNotePath) ?? '');
    }
  }, [activeNotePath, texts]);

  // Register with global flushBeforeClose + visibilitychange + unmount flush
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
      void flushPendingSave();
    };
  }, [flushPendingSave]);

  const scheduleDraftSave = useCallback(
    (next: string) => {
      pendingDraftRef.current = next;
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        void flushPendingSave();
      }, SAVE_DEBOUNCE_MS);
    },
    [flushPendingSave],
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
  const range = useMemo(
    () => computeVirtualRange(layout, scrollTop, viewportHeight > 0 ? viewportHeight : 640, 8),
    [layout, scrollTop, viewportHeight],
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

  if (activeNotePath) {
    const currentText = texts.get(activeNotePath) ?? '';
    const title = activeNotePath.split('/').pop()?.replace(/\.md$/i, '') ?? activeNotePath;
    return (
      <section className="mobile-notes" data-testid="mobile-note-detail">
        <div className="mobile-period-nav">
          <button
            type="button"
            className="mobile-icon-btn"
            aria-label="Back to notes"
            onClick={() => {
              void flushPendingSave();
              setEditing(false);
              onSelectNote(undefined);
            }}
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
            onClick={() => {
              if (editing) {
                void flushPendingSave();
                setEditing(false);
              } else {
                setEditing(true);
              }
            }}
            data-testid="mobile-note-edit-btn"
          >
            {editing ? 'Done' : 'Edit'}
          </button>
        </div>

        {saveError && saveError.path === activeNotePath && (
          <div className="vault-sync-notice is-error" role="alert" data-testid="mobile-note-save-error">
            <span>Couldn’t save note: {saveError.message}</span>{' '}
            <button
              type="button"
              className="mobile-icon-btn"
              onClick={() => void flushPendingSave()}
            >
              Retry
            </button>
          </div>
        )}

        <div
          className="mobile-editor-wrap"
          onClick={(event) => {
            if (editing) return;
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
            lineSeparator={currentText.includes('\r\n') ? '\r\n' : '\n'}
            live={!editing}
            passive={!editing}
            linkTargets={linkTargets}
            onOpenWikiLink={onOpenWikiLink}
            onViewReady={setEditorView}
            onChange={scheduleDraftSave}
            placeholder="Start writing…"
          />
        </div>

        <MobileEditorToolbar
          view={editorView}
          visible={editing}
          onDone={() => {
            void flushPendingSave();
            setEditing(false);
          }}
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
              <div key={row.key} className="mobile-note-group-header" data-testid={`mobile-group-${row.key}`}>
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
              onOpen={onSelectNote}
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
