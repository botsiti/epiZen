import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from 'react';
import type { NoteNavMeta, VaultFile } from '../../lib/api';
import { noteFolder } from '../../lib/links';
import { filterNavigatorItems, projectNavigatorItems } from '../../lib/navigator/filter';
import { buildNavigatorRows } from '../../lib/navigator/grouping';
import {
  addNavigatorShortcut,
  clampWidth,
  LEFT_WIDTH_LIMITS,
  removeNavigatorShortcut,
} from '../../lib/navigator/preferences';
import { buildFolderCountTree, buildTagTree } from '../../lib/navigator/tagTree';
import type {
  NavigatorPreferences,
  NavigatorScope,
  NavigatorShortcut,
  SidebarMode,
} from '../../lib/navigator/types';
import { ScrollIntentQueue } from '../../lib/navigator/virtualWindow';
import type { Period } from '../../lib/periodic';
import type { PluginSettings } from '../../lib/plugins';
import type { View } from '../../lib/tabs';
import { PreferenceIcon } from '../settings/icons';
import { openClicks } from '../workspace/clicks';
import { FileMenu, type FileMenuAction } from '../workspace/FileMenu';
import { PluginShortcuts, type PluginDestination } from '../workspace/PluginShortcuts';
import { useNoteDrag } from '../workspace/useNoteDrag';
import { ListPane } from './ListPane';
import { ModeSwitcher } from './ModeSwitcher';
import { NavigationPane } from './NavigationPane';
import { NavigatorHeader } from './NavigatorHeader';
import { useNavigatorKeyboard } from './useNavigatorKeyboard';
import './navigator.css';

type Open = (newTab: boolean) => void;

export interface NotebookNavigatorHandle {
  newFolder: () => void;
  focusFilter: () => void;
  focusList: (selected?: boolean) => void;
  filterByDate: (dayIso: string) => void;
  revealNote: (path: string) => void;
}

export interface NotebookNavigatorProps {
  ref?: Ref<NotebookNavigatorHandle>;
  vaultName: string;
  files: readonly VaultFile[];
  folders: readonly string[];
  navMeta: ReadonlyMap<string, NoteNavMeta>;
  recentFiles: readonly string[];
  todayIso: string;
  timeZone?: string;
  periodicByPath?: ReadonlyMap<string, { period: Period; date: Date }>;
  isExcluded?: (path: string) => boolean;
  selected?: string;
  revealedFile?: string;
  currentView?: View['kind'];
  plugins?: PluginSettings;
  visibleDestinations: PluginDestination[];
  prefs: NavigatorPreferences;
  effectiveMode: Exclude<SidebarMode, 'classic'>;
  onChangePrefs: (next: NavigatorPreferences) => void;
  onChangeMode: (mode: SidebarMode) => void;
  onCommands?: () => void;
  onHome: Open;
  onTriage?: Open;
  triageCount?: number;
  timer?: ReactNode;
  calendar?: ReactNode;
  calendarMonthLabel?: string;
  searchPanel?: ReactNode;
  onSearchFiles?: (folder?: string, initialQuery?: string) => void;
  onOpenNote: (path: string, newTab: boolean) => void;
  onNewNote: (folder?: string) => void;
  folderParent?: string;
  onCreateFolder?: (path: string) => Promise<void>;
  onNewBase?: (folder?: string) => void;
  onMoveNote?: (path: string, folder: string) => void;
  onRevealInFinder?: (folder: string) => Promise<void>;
  onNoteMenu: (path: string, x: number, y: number) => void;
  onOpenPeriodicDay?: (dayIso: string) => void;
  onSettings: Open;
  onOpenFolder: () => void;
  onPreviewSidebarWidth?: (nextWidth: number) => void;
  onResizeSidebar?: (nextWidth: number) => void;
  onResetSidebarWidth?: () => void;
  onNudgeSidebarWidth?: (deltaPx: number) => void;
  onSelectNoteAction?: (path: string, action: 'rename' | 'delete') => void;
  onFocusEditor?: () => void;
}

export const NotebookNavigator = memo(function NotebookNavigator({
  ref,
  vaultName,
  files,
  folders,
  navMeta,
  recentFiles,
  todayIso,
  timeZone,
  periodicByPath,
  isExcluded,
  selected,
  revealedFile,
  currentView,
  plugins,
  visibleDestinations,
  prefs,
  effectiveMode,
  onChangePrefs,
  onChangeMode,
  onCommands,
  onHome,
  onTriage,
  triageCount,
  timer,
  calendar,
  calendarMonthLabel,
  searchPanel,
  onSearchFiles,
  onOpenNote,
  onNewNote,
  folderParent,
  onCreateFolder,
  onNewBase,
  onMoveNote,
  onRevealInFinder,
  onNoteMenu,
  onOpenPeriodicDay,
  onSettings,
  onOpenFolder,
  onPreviewSidebarWidth,
  onResizeSidebar,
  onResetSidebarWidth,
  onNudgeSidebarWidth,
  onSelectNoteAction,
  onFocusEditor,
}: NotebookNavigatorProps) {
  const [scope, setScope] = useState<NavigatorScope>({ kind: 'all' });
  const [singlePaneView, setSinglePaneView] = useState<'nav' | 'list'>('list');
  const [filterOpen, setFilterOpen] = useState(false);
  const [filterQuery, setFilterQuery] = useState('');
  const deferredQuery = useDeferredValue(filterQuery);
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set());
  const [activePane, setActivePane] = useState<'nav' | 'list'>('list');

  const [folderMenu, setFolderMenu] = useState<{ path: string; x: number; y: number; trigger: HTMLButtonElement }>();
  const [tagMenu, setTagMenu] = useState<{ tag: string; x: number; y: number; trigger: HTMLButtonElement }>();
  const [creatingFolder, setCreatingFolder] = useState<{ parent: string; trigger?: HTMLButtonElement }>();
  const [feedback, setFeedback] = useState<{ text: string; failed?: boolean }>();
  const [splitting, setSplitting] = useState(false);
  const [resizingOuter, setResizingOuter] = useState(false);
  const [liveNavWidth, setLiveNavWidth] = useState<number>();

  const filterInputRef = useRef<HTMLInputElement>(null);
  const navScrollRef = useRef<HTMLDivElement>(null);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const intentQueueRef = useRef<ScrollIntentQueue>(new ScrollIntentQueue());
  const rowVersionRef = useRef<{ rows: readonly unknown[] | null; ver: number }>({ rows: null, ver: 0 });
  const prevDeferredQueryRef = useRef(deferredQuery);
  const splitCleanupRef = useRef<(() => void) | null>(null);
  const outerCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => {
    splitCleanupRef.current?.();
    outerCleanupRef.current?.();
  }, []);

  const drag = useNoteDrag(onMoveNote);

  const hiddenRoots = useMemo(() => {
    const set = new Set<string>();
    if (plugins?.habits !== false && !revealedFile?.startsWith('Habits/')) set.add('Habits');
    if (plugins?.periodic !== false && !revealedFile?.startsWith('Templates/')) set.add('Templates');
    return set;
  }, [plugins?.habits, plugins?.periodic, revealedFile]);

  const pinnedSet = useMemo(() => new Set(prefs.pinnedNotes), [prefs.pinnedNotes]);
  const collapsedSections = useMemo(() => new Set(prefs.collapsedSections), [prefs.collapsedSections]);
  const expandedFolders = useMemo(() => new Set(prefs.expandedFolders), [prefs.expandedFolders]);
  const expandedTags = useMemo(() => new Set(prefs.expandedTags.map((t) => t.toLowerCase())), [prefs.expandedTags]);

  // Auto-expand hovered folder after 650ms during drag-and-drop.
  useEffect(() => {
    if (!drag.over) return;
    const target = drag.over;
    const handle = setTimeout(() => {
      if (!prefs.expandedFolders.includes(target)) {
        onChangePrefs({ ...prefs, expandedFolders: [...prefs.expandedFolders, target] });
      }
    }, 650);
    return () => clearTimeout(handle);
  }, [drag.over, onChangePrefs, prefs]);

  const libraryEnabled = plugins?.library !== false;
  const allItems = useMemo(
    () =>
      projectNavigatorItems(files, navMeta, {
        preferFrontmatterTitle: prefs.preferFrontmatterTitle,
        frontmatterTagsOnly: prefs.frontmatterTagsOnly,
        pinnedNotes: pinnedSet,
        timeZone,
        hiddenRoots,
        periodicByPath,
        libraryEnabled,
        isExcluded,
      }),
    [files, navMeta, prefs.preferFrontmatterTitle, prefs.frontmatterTagsOnly, pinnedSet, timeZone, hiddenRoots, periodicByPath, libraryEnabled, isExcluded],
  );

  const folderCountData = useMemo(
    () => buildFolderCountTree(files, folders, hiddenRoots, isExcluded),
    [files, folders, hiddenRoots, isExcluded],
  );
  const tagTree = useMemo(() => buildTagTree(allItems), [allItems]);

  const filteredItems = useMemo(
    () =>
      filterNavigatorItems(allItems, scope, deferredQuery, {
        includeSubfolders: prefs.includeSubfolders,
        todayIso,
        recentFiles,
      }),
    [allItems, scope, deferredQuery, prefs.includeSubfolders, todayIso, recentFiles],
  );

  const rows = useMemo(
    () =>
      buildNavigatorRows(filteredItems, {
        groupBy: scope.kind === 'recent' ? 'none' : prefs.groupBy,
        sort: prefs.sort,
        density: prefs.density,
        todayIso,
        preserveOrder: scope.kind === 'recent',
        showPinnedGroup: scope.kind !== 'recent',
        collapsedGroups,
      }),
    [filteredItems, scope.kind, prefs.groupBy, prefs.sort, prefs.density, todayIso, collapsedGroups],
  );

  if (rowVersionRef.current.rows !== rows) {
    rowVersionRef.current = { rows, ver: rowVersionRef.current.ver + 1 };
  }
  const indexVersion = rowVersionRef.current.ver;

  // Synchronize scroll-to-top with `useDeferredValue(filterQuery)` once the filtered rows actually settle.
  useEffect(() => {
    if (prevDeferredQueryRef.current !== deferredQuery) {
      prevDeferredQueryRef.current = deferredQuery;
      intentQueueRef.current.enqueue({ reason: 'top', indexVersion, targetIndex: 0, align: 'start' });
      if (listScrollRef.current) listScrollRef.current.scrollTop = 0;
    }
  }, [deferredQuery, indexVersion]);

  const showFolderInCard = useMemo(() => {
    if (scope.kind === 'all' || scope.kind === 'tag' || scope.kind === 'recent' || scope.kind === 'query') return true;
    return scope.kind === 'folder' && prefs.includeSubfolders;
  }, [scope, prefs.includeSubfolders]);

  const handleSelectScope = useCallback(
    (nextScope: NavigatorScope) => {
      const sameScope =
        nextScope.kind === scope.kind
        && (nextScope.kind !== 'folder' || (scope.kind === 'folder' && nextScope.path === scope.path))
        && (nextScope.kind !== 'tag' || (scope.kind === 'tag' && nextScope.tag === scope.tag))
        && (nextScope.kind !== 'query' || (scope.kind === 'query' && nextScope.query === scope.query));
      setScope(nextScope);
      intentQueueRef.current.enqueue({
        reason: 'folder-nav',
        indexVersion: sameScope ? indexVersion : indexVersion + 1,
        targetIndex: 0,
        align: 'start',
      });
      if (sameScope && listScrollRef.current) {
        listScrollRef.current.scrollTop = 0;
      }
      if (effectiveMode === 'single') {
        setSinglePaneView('list');
      }
    },
    [effectiveMode, indexVersion, scope],
  );

  const handleAppendTagFilter = useCallback((tag: string) => {
    setFilterOpen(true);
    setFilterQuery((prev) => {
      const token = `#${tag}`;
      if (prev.toLowerCase().includes(token.toLowerCase())) return prev;
      return prev.trim() ? `${prev.trim()} ${token}` : token;
    });
    if (effectiveMode === 'single') setSinglePaneView('list');
  }, [effectiveMode]);

  const handleClickCardTag = useCallback(
    (tag: string, appendToFilter: boolean) => {
      if (appendToFilter) handleAppendTagFilter(tag);
      else handleSelectScope({ kind: 'tag', tag });
    },
    [handleAppendTagFilter, handleSelectScope],
  );

  const handleToggleFolder = useCallback(
    (path: string) => {
      const has = prefs.expandedFolders.includes(path);
      onChangePrefs({
        ...prefs,
        expandedFolders: has
          ? prefs.expandedFolders.filter((p) => p !== path)
          : [...prefs.expandedFolders, path],
      });
    },
    [onChangePrefs, prefs],
  );

  const handleToggleTag = useCallback(
    (tag: string) => {
      const lower = tag.toLowerCase();
      const has = prefs.expandedTags.some((t) => t.toLowerCase() === lower);
      onChangePrefs({
        ...prefs,
        expandedTags: has
          ? prefs.expandedTags.filter((t) => t.toLowerCase() !== lower)
          : [...prefs.expandedTags, tag],
      });
    },
    [onChangePrefs, prefs],
  );

  const handleToggleSection = useCallback(
    (sectionId: string) => {
      const has = prefs.collapsedSections.includes(sectionId);
      onChangePrefs({
        ...prefs,
        collapsedSections: has
          ? prefs.collapsedSections.filter((id) => id !== sectionId)
          : [...prefs.collapsedSections, sectionId],
      });
    },
    [onChangePrefs, prefs],
  );

  const handleToggleGroup = useCallback((groupKey: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  }, []);

  const handleSaveQueryShortcut = useCallback(
    (query: string) => {
      const trimmed = query.trim();
      if (!trimmed) return;
      onChangePrefs(addNavigatorShortcut(prefs, { kind: 'query', label: trimmed, query: trimmed }));
    },
    [onChangePrefs, prefs],
  );

  const handleRemoveShortcut = useCallback(
    (shortcut: NavigatorShortcut) => {
      onChangePrefs(removeNavigatorShortcut(prefs, shortcut));
    },
    [onChangePrefs, prefs],
  );

  const beginFolderDraft = useCallback(
    (parent: string, trigger?: HTMLButtonElement) => {
      if (!onCreateFolder) return;
      if (effectiveMode === 'single') setSinglePaneView('nav');
      setActivePane('nav');
      if (prefs.collapsedSections.includes('folders')) {
        onChangePrefs({
          ...prefs,
          collapsedSections: prefs.collapsedSections.filter((id) => id !== 'folders'),
        });
      }
      setCreatingFolder({ parent, trigger });
    },
    [effectiveMode, onChangePrefs, onCreateFolder, prefs],
  );

  const closeFolderDraft = useCallback(() => {
    const trigger = creatingFolder?.trigger;
    setCreatingFolder(undefined);
    trigger?.focus();
  }, [creatingFolder]);

  const keyboard = useNavigatorKeyboard({
    effectiveMode,
    rows,
    selectedPath: selected,
    filterOpen,
    filterQuery,
    setFilterQuery,
    setFilterOpen,
    setSinglePaneView,
    setActivePane,
    filterInputRef,
    navScrollRef,
    listScrollRef,
    onSelectScope: handleSelectScope,
    onToggleFolder: handleToggleFolder,
    onToggleTag: handleToggleTag,
    onRemoveShortcut: handleRemoveShortcut,
    onOpenNote,
    onSelectNoteAction,
    onFocusEditor,
  });

  useImperativeHandle(
    ref,
    () => ({
      newFolder: () => {
        const parent = scope.kind === 'folder' ? scope.path : (folderParent ?? '');
        beginFolderDraft(parent);
      },
      focusFilter: () => {
        setFilterOpen(true);
        if (effectiveMode === 'single') setSinglePaneView('list');
        requestAnimationFrame(() => filterInputRef.current?.focus());
      },
      focusList: (focusSelected) => {
        if (effectiveMode === 'single') setSinglePaneView('list');
        setActivePane('list');
        if (focusSelected && selected) {
          intentQueueRef.current.enqueue({
            reason: 'reveal',
            indexVersion,
            targetKey: `note:${selected}`,
            align: 'nearest',
          });
        }
        requestAnimationFrame(() => {
          const card = focusSelected && selected
            ? listScrollRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(selected)}"]`)
            : undefined;
          (card ?? listScrollRef.current)?.focus();
        });
      },
      filterByDate: (dayIso: string) => {
        const nextQuery = `@c:${dayIso}`;
        setScope({ kind: 'all' });
        setFilterOpen(true);
        setFilterQuery(nextQuery);
        if (effectiveMode === 'single') setSinglePaneView('list');
        if (deferredQuery === nextQuery && listScrollRef.current) {
          listScrollRef.current.scrollTop = 0;
        }
        // `deferredQuery` effect enqueues scroll-to-top once the filtered rows actually settle.
      },
      revealNote: (path: string) => {
        const folder = noteFolder(path);
        const targetScope: NavigatorScope = folder ? { kind: 'folder', path: folder } : { kind: 'all' };
        const sameScope =
          targetScope.kind === scope.kind
          && (targetScope.kind !== 'folder' || (scope.kind === 'folder' && targetScope.path === scope.path));
        if (folder) {
          const ancestors: string[] = [];
          let acc = '';
          for (const part of folder.split('/')) {
            acc = acc ? `${acc}/${part}` : part;
            if (!prefs.expandedFolders.includes(acc)) ancestors.push(acc);
          }
          if (ancestors.length > 0) {
            onChangePrefs({ ...prefs, expandedFolders: [...prefs.expandedFolders, ...ancestors] });
          }
        }
        setScope(targetScope);
        if (effectiveMode === 'single') setSinglePaneView('list');
        intentQueueRef.current.enqueue({
          reason: 'reveal',
          indexVersion: sameScope ? indexVersion : indexVersion + 1,
          targetKey: `note:${path}`,
          align: 'center',
        });
      },
    }),
    [beginFolderDraft, deferredQuery, effectiveMode, folderParent, indexVersion, onChangePrefs, prefs, scope, selected],
  );

  // Inner Dual-Pane split drag resizer
  const startSplitResize = useCallback(
    (startX: number) => {
      splitCleanupRef.current?.();
      const startWidth = prefs.navPaneWidth;
      setSplitting(true);
      let latest = startWidth;
      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        if (splitCleanupRef.current === cleanup) splitCleanupRef.current = null;
      };
      const onMove = (event: PointerEvent) => {
        latest = clampWidth(
          startWidth + (event.clientX - startX),
          LEFT_WIDTH_LIMITS.navPane.min,
          LEFT_WIDTH_LIMITS.navPane.max,
          LEFT_WIDTH_LIMITS.navPane.default,
        );
        setLiveNavWidth(latest);
      };
      const onUp = () => {
        cleanup();
        setSplitting(false);
        setLiveNavWidth(undefined);
        if (latest !== prefs.navPaneWidth) {
          onChangePrefs({ ...prefs, navPaneWidth: latest });
        }
      };
      const onCancel = () => {
        cleanup();
        setSplitting(false);
        setLiveNavWidth(undefined);
      };
      splitCleanupRef.current = cleanup;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    },
    [onChangePrefs, prefs],
  );

  // Outer left-rail drag resizer: previews via CSS custom property on pointermove (zero IPC/React renders)
  // and commits a single settings persistence call on pointerup.
  const startOuterResize = useCallback(
    (startX: number) => {
      if (!onResizeSidebar && !onPreviewSidebarWidth) return;
      outerCleanupRef.current?.();
      const limits = effectiveMode === 'dual' ? LEFT_WIDTH_LIMITS.dual : LEFT_WIDTH_LIMITS.single;
      const startWidth = effectiveMode === 'dual' ? prefs.leftWidthDual : prefs.leftWidthSingle;
      setResizingOuter(true);
      let latest = startWidth;
      const cleanup = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        if (outerCleanupRef.current === cleanup) outerCleanupRef.current = null;
      };
      const onMove = (event: PointerEvent) => {
        latest = clampWidth(startWidth + (event.clientX - startX), limits.min, limits.max, limits.default);
        onPreviewSidebarWidth?.(latest);
      };
      const onUp = () => {
        cleanup();
        setResizingOuter(false);
        if (latest !== startWidth) {
          onResizeSidebar?.(latest);
        }
      };
      const onCancel = () => {
        cleanup();
        setResizingOuter(false);
        onPreviewSidebarWidth?.(startWidth);
      };
      outerCleanupRef.current = cleanup;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    },
    [effectiveMode, onPreviewSidebarWidth, onResizeSidebar, prefs.leftWidthDual, prefs.leftWidthSingle],
  );

  const search = plugins?.search === false ? undefined : onSearchFiles;

  const folderMenuGroups = (target: NonNullable<typeof folderMenu>): FileMenuAction[][] => {
    const { path } = target;
    const isShortcut = prefs.shortcuts.some((s) => s.kind === 'folder' && s.path === path);
    const report = (action: Promise<void>, failure: string, success?: string) => {
      void action
        .then(() => { if (success) setFeedback({ text: success }); })
        .catch((error: unknown) => setFeedback({ text: `${failure} ${String(error)}`, failed: true }));
    };
    return [
      [
        { label: 'New note…', run: () => onNewNote(path) },
        ...(onCreateFolder ? [{ label: 'New folder…', run: () => beginFolderDraft(path, target.trigger), disabled: Boolean(creatingFolder) }] : []),
        ...(onNewBase ? [{ label: 'New base…', run: () => onNewBase(path) }] : []),
        {
          label: isShortcut ? 'Remove from Shortcuts' : 'Add to Shortcuts',
          run: () => onChangePrefs(
            isShortcut
              ? removeNavigatorShortcut(prefs, { kind: 'folder', path })
              : addNavigatorShortcut(prefs, { kind: 'folder', path }),
          ),
        },
      ],
      search ? [{ label: 'Search in folder…', run: () => search(path) }] : [],
      [
        {
          label: 'Copy relative path',
          run: () => report(
            navigator.clipboard?.writeText(path) ?? Promise.reject(new Error('Clipboard access is unavailable.')),
            'Could not copy the folder path.',
            'Folder path copied.',
          ),
        },
        ...(onRevealInFinder ? [{ label: 'Reveal in Finder', run: () => report(onRevealInFinder(path), 'Could not reveal the folder.') }] : []),
      ],
    ];
  };

  const navPaneStyle = effectiveMode === 'dual'
    ? ({ '--nav-pane-width': `${liveNavWidth ?? prefs.navPaneWidth}px` } as CSSProperties)
    : undefined;

  const listPaneContent = searchPanel ? (
    <div className="nav-search-host" data-scroll-root="true">{searchPanel}</div>
  ) : (
    <>
      <NavigatorHeader
        scope={scope}
        count={filteredItems.length}
        singlePane={effectiveMode === 'single'}
        onBackToNav={() => { setSinglePaneView('nav'); setActivePane('nav'); }}
        includeSubfolders={prefs.includeSubfolders}
        onToggleSubfolders={() => onChangePrefs({ ...prefs, includeSubfolders: !prefs.includeSubfolders })}
        sort={prefs.sort}
        onChangeSort={(sort) => onChangePrefs({ ...prefs, sort })}
        groupBy={prefs.groupBy}
        onChangeGroupBy={(groupBy) => onChangePrefs({ ...prefs, groupBy })}
        density={prefs.density}
        onChangeDensity={(density) => onChangePrefs({ ...prefs, density })}
        filterOpen={filterOpen}
        onToggleFilter={() => {
          setFilterOpen((prev) => {
            const next = !prev;
            if (next) requestAnimationFrame(() => filterInputRef.current?.focus());
            return next;
          });
        }}
        filterQuery={filterQuery}
        onChangeFilterQuery={setFilterQuery}
        filterInputRef={filterInputRef}
        onFilterKeyDown={keyboard.onFilterKeyDown}
        onNewNote={onNewNote}
        onSaveQueryShortcut={handleSaveQueryShortcut}
      />

      <ListPane
        rows={rows}
        indexVersion={indexVersion}
        selectedPath={selected}
        focusedPath={keyboard.focusedPath}
        focusRequest={keyboard.focusRequest}
        density={prefs.density}
        showFolderInCard={showFolderInCard}
        todayIso={todayIso}
        timeZone={timeZone}
        sortByCreated={prefs.sort === 'created-desc' || prefs.sort === 'created-asc'}
        canMove={Boolean(onMoveNote)}
        filterQuery={filterQuery}
        onClearFilter={() => setFilterQuery('')}
        onEscalateFullSearch={search ? (q) => search(scope.kind === 'folder' ? scope.path : undefined, q) : undefined}
        onToggleGroup={handleToggleGroup}
        onOpenPeriodicDay={onOpenPeriodicDay}
        onOpenNote={onOpenNote}
        onNoteMenu={onNoteMenu}
        onDragStart={drag.start}
        onClickTag={handleClickCardTag}
        onFocusCard={keyboard.setFocusedPath}
        listScrollRef={listScrollRef}
        intentQueue={intentQueueRef.current}
        onKeyDown={keyboard.onListKeyDown}
        onFocusPane={() => setActivePane('list')}
      />
    </>
  );

  const navPaneElement = (
    <NavigationPane
      allCount={folderCountData.allCount}
      recentCount={recentFiles.length}
      folderTree={folderCountData.nodes}
      tagTree={tagTree}
      shortcuts={prefs.shortcuts}
      scope={scope}
      expandedFolders={expandedFolders}
      expandedTags={expandedTags}
      collapsedSections={collapsedSections}
      activePane={activePane}
      onSelectScope={handleSelectScope}
      onOpenNote={onOpenNote}
      onAppendTagFilter={handleAppendTagFilter}
      onToggleFolder={handleToggleFolder}
      onToggleTag={handleToggleTag}
      onToggleSection={handleToggleSection}
      onRemoveShortcut={handleRemoveShortcut}
      onFolderMenu={(path, x, y, trigger) => { setFeedback(undefined); setFolderMenu({ path, x, y, trigger }); }}
      onTagMenu={(tag, x, y, trigger) => { setFeedback(undefined); setTagMenu({ tag, x, y, trigger }); }}
      drag={drag}
      calendar={calendar}
      calendarMonthLabel={calendarMonthLabel}
      calendarOpen={prefs.calendarDockedOpen}
      onToggleCalendar={() => onChangePrefs({ ...prefs, calendarDockedOpen: !prefs.calendarDockedOpen })}
      showSplitResizer={effectiveMode === 'dual'}
      onStartSplitResize={startSplitResize}
      onResetSplitResize={() => onChangePrefs({ ...prefs, navPaneWidth: LEFT_WIDTH_LIMITS.navPane.default })}
      onNudgeSplitResize={(delta) =>
        onChangePrefs({
          ...prefs,
          navPaneWidth: clampWidth(
            prefs.navPaneWidth + delta,
            LEFT_WIDTH_LIMITS.navPane.min,
            LEFT_WIDTH_LIMITS.navPane.max,
            LEFT_WIDTH_LIMITS.navPane.default,
          ),
        })
      }
      isSplitting={splitting}
      navScrollRef={navScrollRef}
      navFocusRequest={keyboard.navFocusRequest}
      onKeyDown={keyboard.onNavKeyDown}
      onFocusPane={() => setActivePane('nav')}
      creatingFolder={creatingFolder}
      onCreateFolder={onCreateFolder}
      onCloseFolderDraft={closeFolderDraft}
    />
  );

  return (
    <nav
      className={`sidebar is-navigator is-${effectiveMode}`}
      aria-label="Notes"
      data-testid="notebook-navigator"
      data-navigator-mode={effectiveMode}
      onDragEnd={drag.cancel}
    >
      <div className="nav-shell">
        <div className="nav-chrome">
          <div className="sidebar-head">
            <button
              type="button"
              className="vault-name"
              aria-current={currentView === 'home' ? 'page' : undefined}
              {...openClicks(onHome)}
              data-testid="sidebar-vault"
            >
              <img className="app-mark" src="/brand/epizen.png" alt="" />
              {vaultName}
            </button>
            <ModeSwitcher mode={prefs.mode} effectiveMode={effectiveMode} onChange={onChangeMode} />
            {onCommands && (
              <button type="button" className="icon-button" title="Commands (⇧⌘P)" aria-label="Commands" onClick={onCommands}>
                ⌘
              </button>
            )}
          </div>
          <PluginShortcuts destinations={visibleDestinations} current={currentView} />
          {onTriage && (
            <button
              type="button"
              className="sidebar-triage-entry"
              aria-current={currentView === 'triage' ? 'page' : undefined}
              {...openClicks(onTriage)}
              data-testid="open-triage-inbox"
            >
              <span className="sidebar-triage-label">Triage Inbox</span>
              {(triageCount ?? 0) > 0 && (
                <span className="sidebar-triage-badge" data-testid="sidebar-triage-count">{triageCount}</span>
              )}
            </button>
          )}
          {timer}
          {feedback && (
            <p className="tree-action-error" role={feedback.failed ? 'alert' : 'status'}>
              {feedback.text}
            </p>
          )}
        </div>

        <div className={`nav-body is-${effectiveMode}`} style={navPaneStyle}>
          {effectiveMode === 'dual' ? (
            <>
              {navPaneElement}
              <div className="nav-list-pane">{listPaneContent}</div>
            </>
          ) : searchPanel ? (
            <div className="nav-list-pane">{listPaneContent}</div>
          ) : singlePaneView === 'nav' ? (
            navPaneElement
          ) : (
            <div className="nav-list-pane">{listPaneContent}</div>
          )}
        </div>

        {folderMenu && (
          <FileMenu
            label={folderMenu.path.split('/').at(-1)!}
            x={folderMenu.x}
            y={folderMenu.y}
            onClose={() => setFolderMenu(undefined)}
            returnFocus={folderMenu.trigger}
            testId="folder-menu"
            groups={folderMenuGroups(folderMenu)}
          />
        )}

        {tagMenu && (
          <FileMenu
            label={`#${tagMenu.tag}`}
            x={tagMenu.x}
            y={tagMenu.y}
            onClose={() => setTagMenu(undefined)}
            returnFocus={tagMenu.trigger}
            testId="nav-tag-menu"
            groups={[[
              { label: `Filter by #${tagMenu.tag}`, run: () => handleAppendTagFilter(tagMenu.tag) },
              {
                label: prefs.shortcuts.some((s) => s.kind === 'tag' && s.tag.toLowerCase() === tagMenu.tag.toLowerCase())
                  ? 'Remove from Shortcuts'
                  : 'Add to Shortcuts',
                run: () => {
                  const exists = prefs.shortcuts.some((s) => s.kind === 'tag' && s.tag.toLowerCase() === tagMenu.tag.toLowerCase());
                  onChangePrefs(
                    exists
                      ? removeNavigatorShortcut(prefs, { kind: 'tag', tag: tagMenu.tag })
                      : addNavigatorShortcut(prefs, { kind: 'tag', tag: tagMenu.tag }),
                  );
                },
              },
            ]]}
          />
        )}

        <div className="sidebar-foot">
          <div className="sidebar-utilities">
            <button
              type="button"
              className="sidebar-action"
              aria-current={currentView === 'settings' ? 'page' : undefined}
              {...openClicks(onSettings)}
              data-testid="open-settings"
            >
              <PreferenceIcon name="settings" />Settings
            </button>
            <button
              type="button"
              className="sidebar-action"
              onClick={onOpenFolder}
              title="Open or manage vaults"
              aria-label="Open vaults"
              data-testid="open-folder"
            >
              <PreferenceIcon name="files" />Open vault…
            </button>
          </div>
        </div>
      </div>

      {onResizeSidebar && (
        <div
          className={`sidebar-resizer ${resizingOuter ? 'is-dragging' : ''}`}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          tabIndex={0}
          data-testid="sidebar-resizer"
          onPointerDown={(event) => {
            event.preventDefault();
            startOuterResize(event.clientX);
          }}
          onDoubleClick={() => onResetSidebarWidth?.()}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft') { event.preventDefault(); onNudgeSidebarWidth?.(-16); }
            else if (event.key === 'ArrowRight') { event.preventDefault(); onNudgeSidebarWidth?.(16); }
          }}
        />
      )}
    </nav>
  );
});
