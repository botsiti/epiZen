import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import type { NoteNavMeta, VaultFile } from '../../lib/api';
import { noteFolder } from '../../lib/links';
import { createNavigatorProjection } from '../../lib/navigator/filter';
import {
  commitTags, countTagMatches, emptyFilter, filterExpression, fullSearchQuery, toggleFilterTag, type NavigatorFilter,
} from '../../lib/navigator/tagFilter';
import { createNavigatorListPipeline } from '../../lib/navigator/grouping';
import {
  addNavigatorShortcut,
  removeNavigatorShortcut,
} from '../../lib/navigator/preferences';
import type {
  NavigatorPreferences,
  NavigatorScope,
  NavigatorShortcut,
  SidebarMode,
} from '../../lib/navigator/types';
import { ScrollIntentQueue } from '../../lib/navigator/virtualWindow';
import type { Period } from '../../lib/periodic';
import type { PluginSettings } from '../../lib/plugins';
import { FileMenu, type FileMenuAction } from '../workspace/FileMenu';
import { useNoteDrag } from '../workspace/useNoteDrag';
import { ListPane } from './ListPane';
import { NavigationPane } from './NavigationPane';
import { NavigatorFilterBar } from './NavigatorFilterBar';
import { NavigatorHeader } from './NavigatorHeader';
import { useNavigatorKeyboard } from './useNavigatorKeyboard';
import './navigator.css';

export interface NotebookNavigatorHandle {
  newFolder: () => void;
  focusFilter: () => void;
  focusList: (selected?: boolean) => void;
  filterByDate: (dayIso: string) => void;
  revealNote: (path: string) => void;
}

export interface NotebookNavigatorProps {
  ref?: Ref<NotebookNavigatorHandle>;
  files: readonly VaultFile[];
  folders: readonly string[];
  navMeta: ReadonlyMap<string, NoteNavMeta>;
  recentFiles: readonly string[];
  todayIso: string;
  timeZone?: string;
  periodicByPath?: ReadonlyMap<string, { period: Period; date: Date }>;
  isExcluded?: (path: string) => boolean;
  resolveLink?: (target: string, fromPath: string) => VaultFile | undefined;
  selected?: string;
  revealedFile?: string;
  plugins?: PluginSettings;
  prefs: NavigatorPreferences;
  effectiveMode: Exclude<SidebarMode, 'classic'>;
  onChangePrefs: (next: NavigatorPreferences) => void;
  onCollapseFolders: () => void;
  searchPanel?: ReactNode;
  onCloseSearch?: () => void;
  onSearchFiles?: (folder?: string, initialQuery?: string, fullText?: boolean) => void;
  onOpenNote: (path: string, newTab: boolean) => void;
  onNewNote: (folder?: string) => void;
  folderParent?: string;
  onCreateFolder?: (path: string) => Promise<void>;
  onNewBase?: (folder?: string) => void;
  onMoveNote?: (path: string, folder: string) => void;
  onRevealInFinder?: (folder: string) => Promise<void>;
  onNoteMenu: (path: string, x: number, y: number) => void;
  onOpenPeriodicDay?: (dayIso: string) => void;
  onSelectNoteAction?: (path: string, action: 'rename' | 'delete') => void;
  onFocusEditor?: () => void;
}

export const NotebookNavigator = memo(function NotebookNavigator({
  ref,
  files,
  folders,
  navMeta,
  recentFiles,
  todayIso,
  timeZone,
  periodicByPath,
  isExcluded,
  resolveLink,
  selected,
  revealedFile,
  plugins,
  prefs,
  effectiveMode,
  onChangePrefs,
  onCollapseFolders,
  searchPanel,
  onCloseSearch,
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
  onSelectNoteAction,
  onFocusEditor,
}: NotebookNavigatorProps) {
  const [scope, setScope] = useState<NavigatorScope>({ kind: 'all' });
  const [singlePaneView, setSinglePaneView] = useState<'nav' | 'list'>('list');
  const [filterOpen, setFilterOpen] = useState(false);
  const [filter, setFilter] = useState<NavigatorFilter>(emptyFilter);
  const filterQuery = filterExpression(filter);
  const selectedTags = useMemo(() => new Set(commitTags(filter).tags.map((tag) => tag.toLowerCase())), [filter]);
  const setFilterQuery = useCallback((text: string) => setFilter({ tags: [], text }), []);
  const deferredQuery = useDeferredValue(filterQuery);
  const [collapsedGroups, setCollapsedGroups] = useState<ReadonlySet<string>>(() => new Set());
  const [activePane, setActivePane] = useState<'nav' | 'list'>('list');

  const [folderMenu, setFolderMenu] = useState<{ path: string; x: number; y: number; trigger: HTMLButtonElement }>();
  const [cardTags, setCardTags] = useState<{ tags: readonly string[]; x: number; y: number; trigger: HTMLElement }>();
  const showCardTags = useCallback((tags: readonly string[], trigger: HTMLElement) => {
    const rect = trigger.getBoundingClientRect();
    setCardTags({ tags, trigger, x: rect.left, y: rect.bottom + 4 });
  }, []);
  const [tagMenu, setTagMenu] = useState<{ tag: string; x: number; y: number; trigger: HTMLButtonElement }>();
  const [creatingFolder, setCreatingFolder] = useState<{ parent: string; trigger?: HTMLButtonElement }>();
  const [feedback, setFeedback] = useState<{ text: string; failed?: boolean }>();
  const filterInputRef = useRef<HTMLInputElement>(null);
  const navScrollRef = useRef<HTMLDivElement>(null);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const intentQueueRef = useRef<ScrollIntentQueue>(new ScrollIntentQueue());
  const rowVersionRef = useRef<{ rows: readonly unknown[] | null; ver: number }>({ rows: null, ver: 0 });
  const prevDeferredQueryRef = useRef(deferredQuery);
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
  const readProjection = useMemo(() => createNavigatorProjection(), []);
  const projection = useMemo(
    () =>
      readProjection(files, navMeta, folders, {
        preferFrontmatterTitle: prefs.preferFrontmatterTitle,
        frontmatterTagsOnly: prefs.frontmatterTagsOnly,
        pinnedNotes: pinnedSet,
        timeZone,
        hiddenRoots,
        periodicByPath,
        libraryEnabled,
        isExcluded,
        resolveLink,
      }),
    [readProjection, files, navMeta, folders, prefs.preferFrontmatterTitle, prefs.frontmatterTagsOnly, pinnedSet, timeZone, hiddenRoots, periodicByPath, libraryEnabled, isExcluded, resolveLink],
  );
  const allItems = projection.items;
  const folderCountData = projection.folderCountData;
  const tagTree = projection.tagTree;

  const readListPipeline = useMemo(() => createNavigatorListPipeline(), []);
  const listPipeline = useMemo(
    () =>
      readListPipeline(allItems, scope, deferredQuery, {
        includeSubfolders: prefs.includeSubfolders,
        todayIso,
        recentFiles,
        groupBy: prefs.groupBy,
        sort: prefs.sort,
        density: prefs.density,
        collapsedGroups,
      }),
    [readListPipeline, allItems, scope, deferredQuery, prefs.includeSubfolders, todayIso, recentFiles, prefs.groupBy, prefs.sort, prefs.density, collapsedGroups],
  );
  const filteredItems = listPipeline.filteredItems;
  const rows = listPipeline.rows;
  const tagCounts = useMemo(() => (
    filter.tags.length > 0 && !filter.text && deferredQuery === filterQuery
      ? countTagMatches(filteredItems)
      : undefined
  ), [filter.tags.length, filter.text, deferredQuery, filterQuery, filteredItems]);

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

  const handleToggleFilterTag = useCallback((tag: string) => {
    if (searchPanel) onCloseSearch?.();
    setFilterOpen(true);
    setFilter((prev) => toggleFilterTag(prev, tag));
    if (effectiveMode === 'single') setSinglePaneView('list');
  }, [effectiveMode, onCloseSearch, searchPanel]);

  const handleSelectScope = useCallback(
    (nextScope: NavigatorScope) => {
      if (nextScope.kind === 'tag') {
        handleToggleFilterTag(nextScope.tag);
        return;
      }
      if (searchPanel) onCloseSearch?.();
      if (nextScope.kind === 'query') {
        // Saved filters re-open as editable chips, never as an invisible second query.
        setFilter(commitTags({ tags: [], text: nextScope.query }));
        setFilterOpen(true);
        setScope({ kind: 'all' });
      } else {
        if (nextScope.kind === 'all') setFilter(emptyFilter);
        setScope(nextScope);
      }
      if (listScrollRef.current) listScrollRef.current.scrollTop = 0;
      if (effectiveMode === 'single') setSinglePaneView('list');
    },
    [effectiveMode, handleToggleFilterTag, onCloseSearch, searchPanel],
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
      const shortcut = { kind: 'query' as const, label: trimmed, query: trimmed };
      const exists = prefs.shortcuts.some((item) => item.kind === 'query' && item.query === trimmed);
      onChangePrefs(exists ? removeNavigatorShortcut(prefs, shortcut) : addNavigatorShortcut(prefs, shortcut));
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
        setFilter(emptyFilter);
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
    [beginFolderDraft, deferredQuery, effectiveMode, folderParent, indexVersion, onChangePrefs, prefs, scope, selected, setFilterQuery],
  );

  const search = plugins?.search === false ? undefined : onSearchFiles;
  const openFullSearch = search
    ? () => search(scope.kind === 'folder' ? scope.path : undefined, fullSearchQuery(filter), true)
    : undefined;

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
        onResetScope={() => setScope({ kind: 'all' })}
        filtered={Boolean(filterQuery)}
        onFullSearch={openFullSearch}
        onNewNote={onNewNote}
      />
      <NavigatorFilterBar
        filter={filter}
        open={filterOpen}
        onOpen={() => {
          setFilterOpen(true);
          requestAnimationFrame(() => filterInputRef.current?.focus());
        }}
        onChange={setFilter}
        inputRef={filterInputRef}
        onKeyDown={keyboard.onFilterKeyDown}
        items={allItems}
        tagTree={tagTree}
        tagCounts={tagCounts}
        scope={scope}
        todayIso={todayIso}
        includeSubfolders={prefs.includeSubfolders}
        recentFiles={recentFiles}
        onSave={handleSaveQueryShortcut}
        saved={prefs.shortcuts.some((s) => s.kind === 'query' && s.query === filterQuery)}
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
        onEscalateFullSearch={openFullSearch}
        onToggleGroup={handleToggleGroup}
        onOpenPeriodicDay={onOpenPeriodicDay}
        onOpenNote={onOpenNote}
        onNoteMenu={onNoteMenu}
        onDragStart={drag.start}
        onClickTag={handleToggleFilterTag}
        selectedTags={selectedTags}
        onShowTags={showCardTags}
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
      selectedTags={selectedTags}
      activeQuery={filterQuery}
      tagCounts={tagCounts}
      onBackToList={effectiveMode === 'single' ? () => { setSinglePaneView('list'); setActivePane('list'); } : undefined}
      onCollapseFolders={onCollapseFolders}
      onToggleFolder={handleToggleFolder}
      onToggleTag={handleToggleTag}
      onToggleSection={handleToggleSection}
      onRemoveShortcut={handleRemoveShortcut}
      onFolderMenu={(path, x, y, trigger) => { setFeedback(undefined); setFolderMenu({ path, x, y, trigger }); }}
      onTagMenu={(tag, x, y, trigger) => { setFeedback(undefined); setTagMenu({ tag, x, y, trigger }); }}
      drag={drag}
      navScrollRef={navScrollRef}
      navFocusRequest={keyboard.navFocusRequest}
      onKeyDown={keyboard.onNavKeyDown}
      onFocusPane={() => setActivePane('nav')}
      creatingFolder={creatingFolder}
      onCreateFolder={onCreateFolder}
      onCloseFolderDraft={closeFolderDraft}
    />
  );

  const showTree = effectiveMode === 'dual' || (!searchPanel && singlePaneView === 'nav');
  return (
    <>
      {showTree && navPaneElement}
      {(effectiveMode === 'dual' || !showTree) && (
        <div className="nav-list-pane" onDragEnd={drag.cancel}>
          {feedback && (
            <p className="tree-action-error" role={feedback.failed ? 'alert' : 'status'}>
              {feedback.text}
            </p>
          )}
          {listPaneContent}
        </div>
      )}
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

      {cardTags && (
        <FileMenu
          label="Note tags"
          x={cardTags.x}
          y={cardTags.y}
          onClose={() => setCardTags(undefined)}
          returnFocus={cardTags.trigger}
          testId="nav-card-tags"
          groups={[cardTags.tags.map((tag) => ({
            label: (selectedTags.has(tag.toLowerCase()) ? 'Remove #' : '#') + tag,
            run: () => handleToggleFilterTag(tag),
          }))]}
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
            { label: (selectedTags.has(tagMenu.tag.toLowerCase()) ? 'Remove #' : 'Filter by #') + tagMenu.tag, run: () => handleToggleFilterTag(tagMenu.tag) },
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
    </>
  );
});
