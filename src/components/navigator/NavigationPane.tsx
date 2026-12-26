import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { noteTitle } from '../../lib/links';
import { shortcutKey } from '../../lib/navigator/preferences';
import { flattenFolderTree, flattenTagTree } from '../../lib/navigator/tagTree';
import type {
  FolderTreeNode,
  NavigatorScope,
  NavigatorShortcut,
  TagTreeNode,
} from '../../lib/navigator/types';
import { buildPrefixSums, computeVirtualRange, type PrefixLayout } from '../../lib/navigator/virtualWindow';
import { InlineFolder } from '../workspace/InlineFolder';
import type { useNoteDrag } from '../workspace/useNoteDrag';

const NAV_VIRTUAL_THRESHOLD = 80;
const NAV_SECTION_HEIGHT = 34;
const NAV_ROW_HEIGHT = 28;
const INDENT_STEP = 14;

export type NavFlatRow =
  | { kind: 'section'; key: string; sectionId: string; label: string; collapsed: boolean; height: number }
  | { kind: 'shortcut'; key: string; shortcut: NavigatorShortcut; label: string; height: number }
  | { kind: 'all'; key: string; count: number; height: number }
  | { kind: 'recent'; key: string; count: number; height: number }
  | { kind: 'folder'; key: string; node: FolderTreeNode; open: boolean; hasChildren: boolean; height: number }
  | { kind: 'tag'; key: string; node: TagTreeNode; open: boolean; hasChildren: boolean; height: number };

export interface NavigationPaneProps {
  allCount: number;
  recentCount: number;
  folderTree: readonly FolderTreeNode[];
  tagTree: readonly TagTreeNode[];
  shortcuts: readonly NavigatorShortcut[];
  scope: NavigatorScope;
  expandedFolders: ReadonlySet<string>;
  expandedTags: ReadonlySet<string>;
  collapsedSections: ReadonlySet<string>;
  activePane: 'nav' | 'list';
  onSelectScope: (scope: NavigatorScope) => void;
  onOpenNote: (path: string, newTab: boolean) => void;
  onAppendTagFilter: (tag: string) => void;
  onToggleFolder: (path: string) => void;
  onToggleTag: (tag: string) => void;
  onToggleSection: (sectionId: string) => void;
  onRemoveShortcut: (shortcut: NavigatorShortcut) => void;
  onFolderMenu?: (path: string, x: number, y: number, trigger: HTMLButtonElement) => void;
  onTagMenu?: (tag: string, x: number, y: number, trigger: HTMLButtonElement) => void;
  drag: ReturnType<typeof useNoteDrag>;
  calendar?: ReactNode;
  calendarMonthLabel?: string;
  calendarOpen?: boolean;
  onToggleCalendar?: () => void;
  showSplitResizer?: boolean;
  onStartSplitResize?: (clientX: number) => void;
  onResetSplitResize?: () => void;
  onNudgeSplitResize?: (deltaPx: number) => void;
  isSplitting?: boolean;
  navScrollRef?: RefObject<HTMLDivElement | null>;
  navFocusRequest?: { key: string; token: number };
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>, rows: readonly NavFlatRow[], layout?: PrefixLayout) => void;
  onFocusPane?: () => void;
  creatingFolder?: { parent: string; trigger?: HTMLButtonElement };
  onCreateFolder?: (path: string) => Promise<void>;
  onCloseFolderDraft?: () => void;
}

function isScopeRowSelected(row: NavFlatRow, scope: NavigatorScope): boolean {
  if (row.kind === 'all') return scope.kind === 'all';
  if (row.kind === 'recent') return scope.kind === 'recent';
  if (row.kind === 'folder') return scope.kind === 'folder' && scope.path === row.node.path;
  if (row.kind === 'tag') return scope.kind === 'tag' && scope.tag.toLowerCase() === row.node.tag.toLowerCase();
  if (row.kind === 'shortcut' && row.shortcut.kind === 'query') {
    return scope.kind === 'query' && scope.query === row.shortcut.query;
  }
  return false;
}

export const NavigationPane = memo(function NavigationPane({
  allCount,
  recentCount,
  folderTree,
  tagTree,
  shortcuts,
  scope,
  expandedFolders,
  expandedTags,
  collapsedSections,
  activePane,
  onSelectScope,
  onOpenNote,
  onAppendTagFilter,
  onToggleFolder,
  onToggleTag,
  onToggleSection,
  onRemoveShortcut,
  onFolderMenu,
  onTagMenu,
  drag,
  calendar,
  calendarMonthLabel,
  calendarOpen = true,
  onToggleCalendar,
  showSplitResizer,
  onStartSplitResize,
  onResetSplitResize,
  onNudgeSplitResize,
  isSplitting,
  navScrollRef,
  navFocusRequest,
  onKeyDown,
  onFocusPane,
  creatingFolder,
  onCreateFolder,
  onCloseFolderDraft,
}: NavigationPaneProps) {
  const internalScrollRef = useRef<HTMLDivElement>(null);
  const scrollRef = navScrollRef ?? internalScrollRef;
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(640);
  const appliedNavFocusTokenRef = useRef(0);

  const flatRows = useMemo<NavFlatRow[]>(() => {
    const rows: NavFlatRow[] = [];

    if (shortcuts.length > 0) {
      const collapsed = collapsedSections.has('shortcuts');
      rows.push({ kind: 'section', key: 'sec:shortcuts', sectionId: 'shortcuts', label: 'Shortcuts', collapsed, height: NAV_SECTION_HEIGHT });
      if (!collapsed) {
        for (const s of shortcuts) {
          const label =
            s.kind === 'note' ? noteTitle(s.path)
              : s.kind === 'folder' ? (s.path.split('/').at(-1) ?? s.path)
                : s.kind === 'tag' ? `#${s.tag}`
                  : s.label;
          rows.push({ kind: 'shortcut', key: `sc:${shortcutKey(s)}`, shortcut: s, label, height: NAV_ROW_HEIGHT });
        }
      }
    }

    const foldersCollapsed = collapsedSections.has('folders');
    rows.push({ kind: 'section', key: 'sec:folders', sectionId: 'folders', label: 'Folders', collapsed: foldersCollapsed, height: NAV_SECTION_HEIGHT });
    if (!foldersCollapsed) {
      rows.push({ kind: 'all', key: 'all', count: allCount, height: NAV_ROW_HEIGHT });
      if (recentCount > 0) {
        rows.push({ kind: 'recent', key: 'recent', count: recentCount, height: NAV_ROW_HEIGHT });
      }
      const flatFolders = flattenFolderTree(folderTree, expandedFolders);
      for (const node of flatFolders) {
        rows.push({
          kind: 'folder',
          key: `folder:${node.path}`,
          node,
          open: expandedFolders.has(node.path),
          hasChildren: node.children.length > 0,
          height: NAV_ROW_HEIGHT,
        });
      }
    }

    if (tagTree.length > 0) {
      const tagsCollapsed = collapsedSections.has('tags');
      rows.push({ kind: 'section', key: 'sec:tags', sectionId: 'tags', label: 'Tags', collapsed: tagsCollapsed, height: NAV_SECTION_HEIGHT });
      if (!tagsCollapsed) {
        const flatTags = flattenTagTree(tagTree, expandedTags);
        for (const node of flatTags) {
          rows.push({
            kind: 'tag',
            key: `tag:${node.tag.toLowerCase()}`,
            node,
            open: expandedTags.has(node.tag.toLowerCase()),
            hasChildren: node.children.length > 0,
            height: NAV_ROW_HEIGHT,
          });
        }
      }
    }

    return rows;
  }, [shortcuts, collapsedSections, allCount, recentCount, folderTree, expandedFolders, tagTree, expandedTags]);

  const virtualized = flatRows.length > NAV_VIRTUAL_THRESHOLD;
  const layout = useMemo(
    () => (virtualized ? buildPrefixSums(flatRows.map((r) => r.height)) : undefined),
    [virtualized, flatRows],
  );

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !virtualized) return;
    if (el.clientHeight > 0) setViewportHeight(el.clientHeight);
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setScrollTop(el.scrollTop);
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        if (el.clientHeight > 0) setViewportHeight(el.clientHeight);
      });
      ro.observe(el);
    }
    return () => {
      el.removeEventListener('scroll', onScroll);
      ro?.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [scrollRef, virtualized]);

  const maxScroll = layout ? Math.max(0, layout.totalHeight - viewportHeight) : 0;
  const effectiveScrollTop = layout ? Math.min(scrollTop, maxScroll) : 0;

  useLayoutEffect(() => {
    if (!layout) return;
    if (scrollRef.current && scrollRef.current.scrollTop > maxScroll) {
      scrollRef.current.scrollTop = maxScroll;
    }
    if (scrollTop <= maxScroll) return;
    const raf = requestAnimationFrame(() => {
      setScrollTop((prev) => (prev > maxScroll ? maxScroll : prev));
    });
    return () => cancelAnimationFrame(raf);
  }, [layout, maxScroll, scrollRef, scrollTop]);

  const range = useMemo(
    () => (layout ? computeVirtualRange(layout, effectiveScrollTop, viewportHeight, 8) : undefined),
    [layout, effectiveScrollTop, viewportHeight],
  );
  const visibleRows = range ? flatRows.slice(range.start, range.end) : flatRows;

  // Focus virtualized navigation row deterministically once its DOM element mounts after scroll.
  useEffect(() => {
    if (!navFocusRequest || navFocusRequest.token <= appliedNavFocusTokenRef.current) return;
    const node = navFocusRequest.key === '__FIRST__'
      ? (scrollRef.current?.querySelector<HTMLElement>('[role="treeitem"][aria-selected="true"]')
          ?? scrollRef.current?.querySelector<HTMLElement>('[role="treeitem"]'))
      : scrollRef.current?.querySelector<HTMLElement>(`[data-nav-key="${CSS.escape(navFocusRequest.key)}"]`);
    if (node) {
      appliedNavFocusTokenRef.current = navFocusRequest.token;
      node.focus({ preventScroll: true });
    }
  }, [navFocusRequest, range, scrollRef]);

  const activateShortcut = useCallback(
    (s: NavigatorShortcut, newTab: boolean) => {
      if (s.kind === 'note') onOpenNote(s.path, newTab);
      else if (s.kind === 'folder') onSelectScope({ kind: 'folder', path: s.path });
      else if (s.kind === 'tag') onSelectScope({ kind: 'tag', tag: s.tag });
      else onSelectScope({ kind: 'query', label: s.label, query: s.query });
    },
    [onOpenNote, onSelectScope],
  );

  return (
    <div
      className="nav-pane"
      data-testid="nav-navigation-pane"
      onFocusCapture={onFocusPane}
      onKeyDown={(event) => onKeyDown?.(event, flatRows, layout)}
    >
      <div
        ref={scrollRef}
        className="nav-pane-scroll"
        role="tree"
        aria-label="Folders and tags"
        data-scroll-root="true"
        tabIndex={-1}
      >
        {creatingFolder && onCreateFolder && onCloseFolderDraft && (
          <ul className="nav-folder-draft" role="none">
            <InlineFolder
              key={creatingFolder.parent}
              parent={creatingFolder.parent}
              depth={creatingFolder.parent ? creatingFolder.parent.split('/').length : 0}
              onCreate={onCreateFolder}
              onClose={onCloseFolderDraft}
            />
          </ul>
        )}

        {range && range.topSpacer > 0 && <div style={{ height: `${range.topSpacer}px` }} aria-hidden="true" />}

        {visibleRows.map((row) => {
          if (row.kind === 'section') {
            return (
              <button
                key={row.key}
                type="button"
                className="nav-section-head"
                aria-expanded={!row.collapsed}
                onClick={() => onToggleSection(row.sectionId)}
                data-testid={`nav-section-${row.sectionId}`}
              >
                <span>{row.label}</span>
                <span className={row.collapsed ? 'chevron' : 'chevron is-open'} aria-hidden="true" />
              </button>
            );
          }

          const selected = isScopeRowSelected(row, scope);
          const focusedClass = selected && activePane === 'nav' ? 'is-focused-pane' : '';

          if (row.kind === 'all') {
            return (
              <button
                key={row.key}
                type="button"
                role="treeitem"
                aria-selected={selected}
                className={`nav-row ${selected ? 'is-selected' : ''} ${focusedClass} ${drag.over === '' ? 'is-drop-target' : ''}`}
                style={{ paddingLeft: '8px' }}
                data-nav-key={row.key}
                data-testid="nav-scope-all"
                onClick={() => onSelectScope({ kind: 'all' })}
                {...drag.dropTarget('')}
              >
                <span className="nav-row-icon" aria-hidden="true">
                  <svg viewBox="0 0 16 16" width="13" height="13"><rect x="2.5" y="2.5" width="11" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3" /><path d="M5 6h6M5 9.5h4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
                </span>
                <span className="nav-row-label">{drag.dragged ? 'Vault root' : 'All Notes'}</span>
                <span className="nav-row-count">{row.count}</span>
              </button>
            );
          }

          if (row.kind === 'recent') {
            return (
              <button
                key={row.key}
                type="button"
                role="treeitem"
                aria-selected={selected}
                className={`nav-row ${selected ? 'is-selected' : ''} ${focusedClass}`}
                style={{ paddingLeft: '8px' }}
                data-nav-key={row.key}
                data-testid="nav-scope-recent"
                onClick={() => onSelectScope({ kind: 'recent' })}
              >
                <span className="nav-row-icon" aria-hidden="true">
                  <svg viewBox="0 0 16 16" width="13" height="13"><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.3" /><path d="M8 5v3.2l2.2 1.3" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" /></svg>
                </span>
                <span className="nav-row-label">Recent</span>
                <span className="nav-row-count">{row.count}</span>
              </button>
            );
          }

          if (row.kind === 'shortcut') {
            const hoverNotePath = row.shortcut.kind === 'note' ? row.shortcut.path : undefined;
            return (
              <div
                key={row.key}
                role="treeitem"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                className={`nav-row ${selected ? 'is-selected' : ''} ${focusedClass}`}
                style={{ paddingLeft: '8px' }}
                data-nav-key={row.key}
                data-hover-note={hoverNotePath}
                data-wikilink={hoverNotePath ? `/${hoverNotePath}` : undefined}
                data-testid="nav-shortcut-row"
                onClick={(event) => activateShortcut(row.shortcut, event.metaKey || event.ctrlKey)}
                onKeyDown={(event) => {
                  if (event.key === ' ') {
                    event.preventDefault();
                    event.stopPropagation();
                    activateShortcut(row.shortcut, event.metaKey || event.ctrlKey);
                  }
                }}
              >
                <span className="nav-row-icon" aria-hidden="true">
                  <svg viewBox="0 0 12 12" width="11" height="11"><path d="M6 1.5l1.3 2.7 3 .4-2.2 2.1.5 3L6 8.3 3.4 9.7l.5-3L1.7 4.6l3-.4z" fill="currentColor" /></svg>
                </span>
                <span className="nav-row-label" title={row.label}>{row.label}</span>
                <button
                  type="button"
                  tabIndex={-1}
                  className="nav-row-remove"
                  aria-label={`Remove shortcut ${row.label}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onRemoveShortcut(row.shortcut);
                  }}
                >
                  ×
                </button>
              </div>
            );
          }

          if (row.kind === 'folder') {
            return (
              <button
                key={row.key}
                type="button"
                role="treeitem"
                aria-level={row.node.depth + 1}
                aria-expanded={row.hasChildren ? row.open : undefined}
                aria-selected={selected}
                className={`nav-row ${selected ? 'is-selected' : ''} ${focusedClass} ${drag.over === row.node.path ? 'is-drop-target' : ''}`}
                style={{ paddingLeft: `${6 + row.node.depth * INDENT_STEP}px` }}
                data-nav-key={row.key}
                data-path={row.node.path}
                data-testid="nav-folder-row"
                onClick={() => onSelectScope({ kind: 'folder', path: row.node.path })}
                onContextMenu={onFolderMenu ? (event) => {
                  event.preventDefault();
                  onFolderMenu(row.node.path, event.clientX, event.clientY, event.currentTarget);
                } : undefined}
                {...drag.dropTarget(row.node.path)}
              >
                {row.hasChildren ? (
                  <span
                    className="nav-row-chevron"
                    aria-hidden="true"
                    onClick={(event) => {
                      event.stopPropagation();
                      onToggleFolder(row.node.path);
                    }}
                  >
                    <span className={row.open ? 'chevron is-open' : 'chevron'} />
                  </span>
                ) : (
                  <span className="nav-row-chevron-spacer" aria-hidden="true" />
                )}
                <span className="nav-row-label" title={row.node.path}>{row.node.name}</span>
                <span className="nav-row-count">{row.node.totalCount}</span>
              </button>
            );
          }

          // Tag row
          return (
            <button
              key={row.key}
              type="button"
              role="treeitem"
              aria-level={row.node.depth + 1}
              aria-expanded={row.hasChildren ? row.open : undefined}
              aria-selected={selected}
              className={`nav-row ${selected ? 'is-selected' : ''} ${focusedClass}`}
              style={{ paddingLeft: `${6 + row.node.depth * INDENT_STEP}px` }}
              data-nav-key={row.key}
              data-tag={row.node.tag}
              data-testid="nav-tag-row"
              title={`#${row.node.tag} (⌘+Click to add to filter)`}
              onClick={(event) => {
                if (event.metaKey || event.ctrlKey) {
                  onAppendTagFilter(row.node.tag);
                } else {
                  onSelectScope({ kind: 'tag', tag: row.node.tag });
                }
              }}
              onContextMenu={onTagMenu ? (event) => {
                event.preventDefault();
                onTagMenu(row.node.tag, event.clientX, event.clientY, event.currentTarget);
              } : undefined}
            >
              {row.hasChildren ? (
                <span
                  className="nav-row-chevron"
                  aria-hidden="true"
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggleTag(row.node.tag);
                  }}
                >
                  <span className={row.open ? 'chevron is-open' : 'chevron'} />
                </span>
              ) : (
                <span className="nav-row-chevron-spacer" aria-hidden="true" />
              )}
              <span className="nav-row-label">#{row.node.segment}</span>
              <span className="nav-row-count">{row.node.totalCount}</span>
            </button>
          );
        })}

        {range && range.bottomSpacer > 0 && <div style={{ height: `${range.bottomSpacer}px` }} aria-hidden="true" />}
      </div>

      {calendar && (
        <div className="nav-docked-calendar" data-testid="nav-docked-calendar">
          <button
            type="button"
            className="nav-docked-calendar-toggle"
            aria-expanded={calendarOpen}
            onClick={onToggleCalendar}
            data-testid="nav-calendar-toggle"
          >
            <span>{calendarMonthLabel ?? 'Calendar'}</span>
            <span className={calendarOpen ? 'chevron is-open' : 'chevron'} aria-hidden="true" />
          </button>
          {calendarOpen && (
            <div className="nav-docked-calendar-body">
              {calendar}
            </div>
          )}
        </div>
      )}

      {showSplitResizer && onStartSplitResize && (
        <div
          className={`nav-split-resizer ${isSplitting ? 'is-dragging' : ''}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize navigation pane"
          tabIndex={0}
          data-testid="nav-split-resizer"
          onPointerDown={(event) => {
            event.preventDefault();
            onStartSplitResize(event.clientX);
          }}
          onDoubleClick={() => onResetSplitResize?.()}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft') { event.preventDefault(); onNudgeSplitResize?.(-16); }
            else if (event.key === 'ArrowRight') { event.preventDefault(); onNudgeSplitResize?.(16); }
          }}
        />
      )}
    </div>
  );
});
