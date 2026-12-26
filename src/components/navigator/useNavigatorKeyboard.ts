import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { GROUP_HEADER_HEIGHT } from '../../lib/navigator/grouping';
import type { NavigatorListRow, NavigatorScope, NavigatorShortcut, SidebarMode } from '../../lib/navigator/types';
import { scrollIndexSafely, type PrefixLayout } from '../../lib/navigator/virtualWindow';
import type { NavFlatRow } from './NavigationPane';

export interface UseNavigatorKeyboardOptions {
  effectiveMode: Exclude<SidebarMode, 'classic'>;
  rows: readonly NavigatorListRow[];
  selectedPath?: string;
  filterOpen: boolean;
  filterQuery: string;
  setFilterQuery: (next: string) => void;
  setFilterOpen: (next: boolean) => void;
  setSinglePaneView: (view: 'nav' | 'list') => void;
  setActivePane: (pane: 'nav' | 'list') => void;
  filterInputRef: RefObject<HTMLInputElement | null>;
  navScrollRef: RefObject<HTMLDivElement | null>;
  listScrollRef: RefObject<HTMLDivElement | null>;
  onSelectScope: (scope: NavigatorScope) => void;
  onToggleFolder: (path: string) => void;
  onToggleTag: (tag: string) => void;
  onRemoveShortcut: (shortcut: NavigatorShortcut) => void;
  onOpenNote: (path: string, newTab: boolean) => void;
  onSelectNoteAction?: (path: string, action: 'rename' | 'delete') => void;
  onFocusEditor?: () => void;
}

const isNavigableNavRow = (row: NavFlatRow): boolean => row.kind !== 'section';

/**
 * Spatial keyboard traversal across Filter Input, Navigation Pane, List Pane, and Note Editor
 * (`↑/↓/←/→`, `Tab`/`⇧Tab`, `Enter`/`⌘Enter`, `F2`, `⌘⌫`/`Delete`, `Escape`) with WCAG 2.2
 * `scrollIndexSafely` (`28px` sticky-header clearance) and focus retention across virtual jumps.
 */
export function useNavigatorKeyboard({
  effectiveMode,
  rows,
  selectedPath,
  filterOpen,
  filterQuery,
  setFilterQuery,
  setFilterOpen,
  setSinglePaneView,
  setActivePane,
  filterInputRef,
  navScrollRef,
  listScrollRef,
  onSelectScope,
  onToggleFolder,
  onToggleTag,
  onRemoveShortcut,
  onOpenNote,
  onSelectNoteAction,
  onFocusEditor,
}: UseNavigatorKeyboardOptions) {
  const [focusedPath, setFocusedPath] = useState<string | undefined>(selectedPath);
  const [focusRequest, setFocusRequest] = useState<{ path: string; token: number }>();
  const [navFocusRequest, setNavFocusRequest] = useState<{ key: string; token: number }>();
  const focusTokenRef = useRef(0);
  const navFocusTokenRef = useRef(0);
  const pendingNavFocusKeyRef = useRef<string | undefined>(undefined);

  const requestCardFocus = useCallback((path: string) => {
    focusTokenRef.current += 1;
    setFocusedPath(path);
    setFocusRequest({ path, token: focusTokenRef.current });
  }, []);

  // Resolve pending Navigation Pane focus after view switches (e.g. Single-Pane list -> nav).
  useEffect(() => {
    const key = pendingNavFocusKeyRef.current;
    if (!key) return;
    const node = key === '__FIRST__'
      ? (navScrollRef.current?.querySelector<HTMLElement>('[role="treeitem"][aria-selected="true"]')
          ?? navScrollRef.current?.querySelector<HTMLElement>('[role="treeitem"]'))
      : navScrollRef.current?.querySelector<HTMLElement>(`[data-nav-key="${CSS.escape(key)}"]`);
    if (node) {
      pendingNavFocusKeyRef.current = undefined;
      node.focus();
    }
  });

  const focusListPane = useCallback(
    (preferPath?: string) => {
      if (effectiveMode === 'single') setSinglePaneView('list');
      setActivePane('list');
      const hasNote = (candidate?: string): boolean =>
        Boolean(candidate && rows.some((r) => r.kind === 'note' && r.item.path === candidate));
      const target =
        (hasNote(preferPath) ? preferPath : undefined)
        ?? (hasNote(focusedPath) ? focusedPath : undefined)
        ?? (hasNote(selectedPath) ? selectedPath : undefined)
        ?? rows.find((r): r is Extract<NavigatorListRow, { kind: 'note' }> => r.kind === 'note')?.item.path;
      if (target) {
        requestCardFocus(target);
      } else {
        requestAnimationFrame(() => listScrollRef.current?.focus());
      }
    },
    [effectiveMode, focusedPath, listScrollRef, requestCardFocus, rows, selectedPath, setActivePane, setSinglePaneView],
  );

  const focusNavPane = useCallback(
    (navKey = '__FIRST__') => {
      if (effectiveMode === 'single') setSinglePaneView('nav');
      setActivePane('nav');
      pendingNavFocusKeyRef.current = navKey;
      navFocusTokenRef.current += 1;
      setNavFocusRequest({ key: navKey, token: navFocusTokenRef.current });
      requestAnimationFrame(() => {
        const node = navKey === '__FIRST__'
          ? (navScrollRef.current?.querySelector<HTMLElement>('[role="treeitem"][aria-selected="true"]')
              ?? navScrollRef.current?.querySelector<HTMLElement>('[role="treeitem"]'))
          : navScrollRef.current?.querySelector<HTMLElement>(`[data-nav-key="${CSS.escape(navKey)}"]`);
        if (node) {
          pendingNavFocusKeyRef.current = undefined;
          node.focus();
        }
      });
    },
    [effectiveMode, navScrollRef, setActivePane, setSinglePaneView],
  );

  const onFilterKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === 'ArrowDown' || event.key === 'Enter') {
        event.preventDefault();
        focusListPane();
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        if (event.shiftKey) focusNavPane();
        else focusListPane();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        if (filterQuery) {
          setFilterQuery('');
        } else {
          setFilterOpen(false);
          focusListPane();
        }
      }
    },
    [filterQuery, focusListPane, focusNavPane, setFilterOpen, setFilterQuery],
  );

  const scrollNavRowIntoView = useCallback(
    (flatRows: readonly NavFlatRow[], targetKey: string, layout?: PrefixLayout) => {
      if (!layout) return;
      const scroller = navScrollRef.current;
      if (!scroller) return;
      const flatIdx = flatRows.findIndex((r) => r.key === targetKey);
      if (flatIdx < 0) return;
      const viewH = scroller.clientHeight > 0 ? scroller.clientHeight : 640;
      const nextTop = scrollIndexSafely(layout, flatIdx, scroller.scrollTop, viewH, 0, 'nearest');
      if (nextTop !== scroller.scrollTop) {
        scroller.scrollTop = nextTop;
        scroller.dispatchEvent(new Event('scroll'));
      }
    },
    [navScrollRef],
  );

  const onNavKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>, flatRows: readonly NavFlatRow[], layout?: PrefixLayout) => {
      if (event.nativeEvent.isComposing) return;
      const active = document.activeElement as HTMLElement | null;
      if (active?.tagName === 'INPUT') return;

      const navigable = flatRows.filter(isNavigableNavRow);
      if (navigable.length === 0) return;

      const currentKey = active?.closest<HTMLElement>('[data-nav-key]')?.dataset.navKey;
      const currentIdx = currentKey ? navigable.findIndex((r) => r.key === currentKey) : -1;
      const currentRow = currentIdx >= 0 ? navigable[currentIdx] : undefined;

      if (event.key === 'Escape') {
        event.preventDefault();
        onFocusEditor?.();
        return;
      }
      if (event.key === 'Tab' && !event.shiftKey) {
        event.preventDefault();
        focusListPane();
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        if (currentRow?.kind === 'folder' && currentRow.hasChildren && !currentRow.open) {
          onToggleFolder(currentRow.node.path);
          return;
        }
        if (currentRow?.kind === 'tag' && currentRow.hasChildren && !currentRow.open) {
          onToggleTag(currentRow.node.tag);
          return;
        }
        focusListPane();
        return;
      }
      if (event.key === 'ArrowLeft' && currentRow) {
        event.preventDefault();
        if (currentRow.kind === 'folder') {
          if (currentRow.hasChildren && currentRow.open) {
            onToggleFolder(currentRow.node.path);
            return;
          }
          const slash = currentRow.node.path.lastIndexOf('/');
          if (slash > 0) {
            const parentKey = `folder:${currentRow.node.path.slice(0, slash)}`;
            scrollNavRowIntoView(flatRows, parentKey, layout);
            focusNavPane(parentKey);
          }
          return;
        }
        if (currentRow.kind === 'tag') {
          if (currentRow.hasChildren && currentRow.open) {
            onToggleTag(currentRow.node.tag);
            return;
          }
          const slash = currentRow.node.tag.lastIndexOf('/');
          if (slash > 0) {
            const parentKey = `tag:${currentRow.node.tag.slice(0, slash).toLowerCase()}`;
            scrollNavRowIntoView(flatRows, parentKey, layout);
            focusNavPane(parentKey);
          }
          return;
        }
        return;
      }
      if ((event.key === 'Backspace' || event.key === 'Delete') && currentRow?.kind === 'shortcut') {
        event.preventDefault();
        onRemoveShortcut(currentRow.shortcut);
        const fallback = navigable[Math.min(currentIdx + 1, navigable.length - 1)] ?? navigable[Math.max(0, currentIdx - 1)];
        if (fallback && fallback.key !== currentRow.key) focusNavPane(fallback.key);
        return;
      }
      if (event.key === 'Enter' && currentRow) {
        event.preventDefault();
        if (currentRow.kind === 'all') {
          onSelectScope({ kind: 'all' });
          focusListPane();
        } else if (currentRow.kind === 'recent') {
          onSelectScope({ kind: 'recent' });
          focusListPane();
        } else if (currentRow.kind === 'folder') {
          onSelectScope({ kind: 'folder', path: currentRow.node.path });
          focusListPane();
        } else if (currentRow.kind === 'tag') {
          onSelectScope({ kind: 'tag', tag: currentRow.node.tag });
          focusListPane();
        } else if (currentRow.kind === 'shortcut') {
          const s = currentRow.shortcut;
          if (s.kind === 'note') onOpenNote(s.path, event.metaKey || event.ctrlKey);
          else if (s.kind === 'folder') { onSelectScope({ kind: 'folder', path: s.path }); focusListPane(); }
          else if (s.kind === 'tag') { onSelectScope({ kind: 'tag', tag: s.tag }); focusListPane(); }
          else { onSelectScope({ kind: 'query', label: s.label, query: s.query }); focusListPane(); }
        }
        return;
      }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        let nextIdx = currentIdx;
        if (event.key === 'ArrowDown') nextIdx = currentIdx < 0 ? 0 : Math.min(navigable.length - 1, currentIdx + 1);
        else if (event.key === 'ArrowUp') nextIdx = currentIdx < 0 ? navigable.length - 1 : Math.max(0, currentIdx - 1);
        else if (event.key === 'Home') nextIdx = 0;
        else if (event.key === 'End') nextIdx = navigable.length - 1;
        const target = navigable[nextIdx];
        if (target) {
          scrollNavRowIntoView(flatRows, target.key, layout);
          focusNavPane(target.key);
        }
      }
    },
    [focusListPane, focusNavPane, onFocusEditor, onOpenNote, onRemoveShortcut, onSelectScope, onToggleFolder, onToggleTag, scrollNavRowIntoView],
  );

  const onListKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>, layout: PrefixLayout) => {
      if (event.nativeEvent.isComposing) return;
      const active = document.activeElement as HTMLElement | null;
      if (active?.tagName === 'INPUT') return;

      const noteRowIndices: number[] = [];
      for (let i = 0; i < rows.length; i += 1) {
        if (rows[i]!.kind === 'note') noteRowIndices.push(i);
      }

      if (event.key === 'Escape') {
        event.preventDefault();
        onFocusEditor?.();
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        focusNavPane();
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        onFocusEditor?.();
        return;
      }
      if (event.key === 'Tab') {
        event.preventDefault();
        if (event.shiftKey) {
          if (filterOpen || filterQuery) filterInputRef.current?.focus();
          else focusNavPane();
        } else {
          onFocusEditor?.();
        }
        return;
      }

      if (noteRowIndices.length === 0) return;

      const currentPath =
        active?.closest<HTMLElement>('[data-path]')?.dataset.path
        ?? focusedPath
        ?? selectedPath;
      const currentNotePos = currentPath
        ? noteRowIndices.findIndex((rowIdx) => {
            const row = rows[rowIdx];
            return row?.kind === 'note' && row.item.path === currentPath;
          })
        : -1;

      if (event.key === 'Enter') {
        const targetRowIdx = currentNotePos >= 0 ? noteRowIndices[currentNotePos]! : noteRowIndices[0]!;
        const targetRow = rows[targetRowIdx];
        if (targetRow?.kind === 'note') {
          event.preventDefault();
          onOpenNote(targetRow.item.path, event.metaKey || event.ctrlKey);
          if (!event.metaKey && !event.ctrlKey) {
            onFocusEditor?.();
          }
        }
        return;
      }

      if (event.key === 'F2') {
        const targetRowIdx = currentNotePos >= 0 ? noteRowIndices[currentNotePos]! : -1;
        const targetRow = targetRowIdx >= 0 ? rows[targetRowIdx] : undefined;
        if (targetRow?.kind === 'note' && onSelectNoteAction) {
          event.preventDefault();
          onSelectNoteAction(targetRow.item.path, 'rename');
        }
        return;
      }

      if ((event.key === 'Backspace' && (event.metaKey || event.ctrlKey)) || event.key === 'Delete') {
        const targetRowIdx = currentNotePos >= 0 ? noteRowIndices[currentNotePos]! : -1;
        const targetRow = targetRowIdx >= 0 ? rows[targetRowIdx] : undefined;
        if (targetRow?.kind === 'note' && onSelectNoteAction) {
          event.preventDefault();
          onSelectNoteAction(targetRow.item.path, 'delete');
        }
        return;
      }

      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        let nextNotePos = currentNotePos;
        if (event.key === 'ArrowDown') {
          nextNotePos = currentNotePos < 0 ? 0 : Math.min(noteRowIndices.length - 1, currentNotePos + 1);
        } else if (event.key === 'ArrowUp') {
          nextNotePos = currentNotePos < 0 ? noteRowIndices.length - 1 : Math.max(0, currentNotePos - 1);
        } else if (event.key === 'Home') {
          nextNotePos = 0;
        } else if (event.key === 'End') {
          nextNotePos = noteRowIndices.length - 1;
        }

        const targetRowIdx = noteRowIndices[nextNotePos];
        if (targetRowIdx === undefined) return;
        const targetRow = rows[targetRowIdx];
        if (!targetRow || targetRow.kind !== 'note') return;

        const nextPath = targetRow.item.path;
        requestCardFocus(nextPath);

        const scroller = listScrollRef.current;
        if (scroller) {
          const viewH = scroller.clientHeight > 0 ? scroller.clientHeight : 640;
          const nextTop = scrollIndexSafely(layout, targetRowIdx, scroller.scrollTop, viewH, GROUP_HEADER_HEIGHT, 'nearest');
          if (nextTop !== scroller.scrollTop) {
            scroller.scrollTop = nextTop;
            scroller.dispatchEvent(new Event('scroll'));
          }
        }
      }
    },
    [
      filterInputRef,
      filterOpen,
      filterQuery,
      focusedPath,
      focusNavPane,
      listScrollRef,
      onFocusEditor,
      onOpenNote,
      onSelectNoteAction,
      requestCardFocus,
      rows,
      selectedPath,
    ],
  );

  return {
    focusedPath,
    focusRequest,
    navFocusRequest,
    setFocusedPath,
    onFilterKeyDown,
    onNavKeyDown,
    onListKeyDown,
    focusListPane,
    focusNavPane,
  };
}
