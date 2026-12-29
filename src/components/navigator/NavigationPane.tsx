import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { noteTitle } from '../../lib/links';
import type { TagOption } from '../../lib/navigator/tagFilter';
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
import { CollapseFoldersButton } from './CollapseFoldersButton';
import { NavigatorGlyph } from './NavigatorGlyph';
import type { useNoteDrag } from '../workspace/useNoteDrag';

const NAV_VIRTUAL_THRESHOLD = 80;
const NAV_SECTION_HEIGHT = 34;
const NAV_ROW_HEIGHT = 28;
// Reserve the disclosure, glyph, a readable label and count even deep in a narrow tree.
const rowIndent = (depth: number) => ({ paddingLeft: `min(${depth * 16}px, 100% - 144px)` });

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
  selectedTags: ReadonlySet<string>;
  activeQuery: string;
  tagCounts?: ReadonlyMap<string, TagOption>;
  onBackToList?: () => void;
  onCollapseFolders: () => void;
  onToggleFolder: (path: string) => void;
  onToggleTag: (tag: string) => void;
  onToggleSection: (sectionId: string) => void;
  onRemoveShortcut: (shortcut: NavigatorShortcut) => void;
  onFolderMenu?: (path: string, x: number, y: number, trigger: HTMLButtonElement) => void;
  onTagMenu?: (tag: string, x: number, y: number, trigger: HTMLButtonElement) => void;
  drag: ReturnType<typeof useNoteDrag>;
  navScrollRef?: RefObject<HTMLDivElement | null>;
  navFocusRequest?: { key: string; token: number };
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>, rows: readonly NavFlatRow[], layout?: PrefixLayout) => void;
  onFocusPane?: () => void;
  creatingFolder?: { parent: string; trigger?: HTMLButtonElement };
  onCreateFolder?: (path: string) => Promise<void>;
  onCloseFolderDraft?: () => void;
}

function isScopeRowSelected(row: NavFlatRow, scope: NavigatorScope, tags: ReadonlySet<string>, query: string): boolean {
  if (row.kind === 'all') return scope.kind === 'all' && !query;
  if (row.kind === 'recent') return scope.kind === 'recent';
  if (row.kind === 'folder') return scope.kind === 'folder' && scope.path === row.node.path;
  if (row.kind === 'tag') return tags.has(row.node.tag.toLowerCase());
  if (row.kind === 'shortcut' && row.shortcut.kind === 'tag') return tags.has(row.shortcut.tag.toLowerCase());
  if (row.kind === 'shortcut' && row.shortcut.kind === 'query') {
    return query === row.shortcut.query && scope.kind === 'all';
  }
  return false;
}

function countDescription(count: number) {
  return count === 1 ? '1 note' : count + ' notes';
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
  selectedTags,
  activeQuery,
  tagCounts,
  onBackToList,
  onCollapseFolders,
  onToggleFolder,
  onToggleTag,
  onToggleSection,
  onRemoveShortcut,
  onFolderMenu,
  onTagMenu,
  drag,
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
  const focusedFolder = useRef<HTMLElement | null>(null);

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

  // Collapsing all folders can remove the focused row. Resume keyboard
  // navigation at its visible ancestor without moving focus out of the editor.
  useLayoutEffect(() => {
    const previous = focusedFolder.current;
    if (!previous || previous.isConnected) return;
    focusedFolder.current = null;
    if (expandedFolders.size || document.activeElement !== document.body) return;
    const root = previous.dataset.path?.split('/')[0];
    const parent = root && scrollRef.current?.querySelector<HTMLElement>(`[data-nav-key="${CSS.escape('folder:' + root)}"]`);
    (parent || scrollRef.current)?.focus();
  }, [expandedFolders, range, scrollRef]);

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
      onFocusCapture={(event) => {
        focusedFolder.current = event.target.closest<HTMLElement>('button[data-path]');
        onFocusPane?.();
      }}
      onBlurCapture={(event) => { if (event.relatedTarget) focusedFolder.current = null; }}
      onKeyDown={(event) => onKeyDown?.(event, flatRows, layout)}
    >
      {onBackToList && (
        <button type="button" className="nav-return-list" onClick={onBackToList} data-testid="nav-return-list">
          <span>Folders &amp; tags</span>
          <span>Notes <NavigatorGlyph name="forward" size={14} /></span>
        </button>
      )}
      <div
        ref={scrollRef}
        className="nav-pane-scroll"
        role="tree"
        aria-label="Folders and tags"
        aria-multiselectable="true"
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
              <div key={row.key} className="nav-section">
                <button
                  type="button"
                  className="nav-section-head"
                  aria-expanded={!row.collapsed}
                  onClick={() => onToggleSection(row.sectionId)}
                  data-testid={`nav-section-${row.sectionId}`}
                >
                  <span className={row.collapsed ? 'chevron' : 'chevron is-open'} aria-hidden="true" />
                  <span>{row.label}</span>
                </button>
                {row.sectionId === 'folders' && <CollapseFoldersButton onCollapse={onCollapseFolders} />}
              </div>
            );
          }

          const selected = isScopeRowSelected(row, scope, selectedTags, activeQuery);
          const focusedClass = selected && activePane === 'nav' ? 'is-focused-pane' : '';

          if (row.kind === 'all') {
            return (
              <button
                key={row.key}
                type="button"
                role="treeitem"
                aria-selected={selected}
                className={`nav-row ${selected ? 'is-selected' : ''} ${focusedClass} ${drag.over === '' ? 'is-drop-target' : ''}`}
                data-nav-key={row.key}
                data-testid="nav-scope-all"
                aria-label={drag.dragged ? 'Vault root' : 'All Notes'}
                aria-description={countDescription(row.count)}
                onClick={() => onSelectScope({ kind: 'all' })}
                {...drag.dropTarget('')}
              >
                <span className="nav-row-icon" aria-hidden="true">
                  <NavigatorGlyph name="notes" />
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
                data-nav-key={row.key}
                data-testid="nav-scope-recent"
                aria-label="Recent"
                aria-description={countDescription(row.count)}
                onClick={() => onSelectScope({ kind: 'recent' })}
              >
                <span className="nav-row-icon" aria-hidden="true">
                  <NavigatorGlyph name="recent" />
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
                  <NavigatorGlyph name="star" size={15} filled />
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
                  <NavigatorGlyph name="close" size={13} />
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
                style={rowIndent(row.node.depth)}
                data-nav-key={row.key}
                data-path={row.node.path}
                data-testid="nav-folder-row"
                aria-label={row.node.name}
                aria-description={countDescription(row.node.totalCount)}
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
                <span className="nav-row-icon"><NavigatorGlyph name="folder" /></span>
                <span className="nav-row-label" title={row.node.path}>{row.node.name}</span>
                <span className="nav-row-count">{row.node.totalCount}</span>
              </button>
            );
          }

          // While filtering, show the size of the intersection a further click will produce.
          const matchCount = tagCounts ? (tagCounts.get(row.node.tag.toLowerCase())?.count ?? 0) : row.node.totalCount;
          return (
            <button
              key={row.key}
              type="button"
              role="treeitem"
              aria-level={row.node.depth + 1}
              aria-expanded={row.hasChildren ? row.open : undefined}
              aria-selected={selected}
              className={`nav-row ${selected ? 'is-selected' : ''} ${focusedClass}`}
              style={rowIndent(row.node.depth)}
              data-nav-key={row.key}
              aria-label={'#' + row.node.tag}
              aria-description={countDescription(matchCount)}
              data-tag={row.node.tag}
              data-testid="nav-tag-row"
              title={(selected ? 'Remove #' : 'Filter by #') + row.node.tag}
              onClick={() => onSelectScope({ kind: 'tag', tag: row.node.tag })}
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
              <span className="nav-row-icon nav-tag-mark"><NavigatorGlyph name="tag" size={15} /></span>
              <span className="nav-row-label">{row.node.segment}</span>
              <span className="nav-row-count" title={tagCounts ? 'Notes matching all selected tags' : 'Notes with this tag'}>{matchCount}</span>
            </button>
          );
        })}

        {range && range.bottomSpacer > 0 && <div style={{ height: `${range.bottomSpacer}px` }} aria-hidden="true" />}
      </div>
    </div>
  );
});
