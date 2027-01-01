import { EditableName } from './workspace/NoteTitle';
import { SidebarRename } from './workspace/useInlineRename';
import { PluginIcon } from './PluginIcon';
import { WorkspaceSwitch } from './workspace/WorkspaceSwitch';
import { PluginShortcuts, type PluginDestination } from './workspace/PluginShortcuts';
import type { PluginDisplays } from '../lib/pluginDisplay';
import type { View } from '../lib/tabs';
import { PreferenceIcon } from './settings/icons';
import './workspace/creation.css';
import { memo, useCallback, useContext, useEffect, useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import type { NoteNavMeta, VaultFile } from '../lib/api';
import { clampWidth, LEFT_WIDTH_LIMITS, navigationSplitLimits, sidebarWidthForMode } from '../lib/navigator/preferences';
import type { NavigatorPreferences, SidebarMode } from '../lib/navigator/types';
import type { TreeNode } from '../lib/tree';
import { noteTitle } from '../lib/links';
import { openClicks } from './workspace/clicks';
import type { Period } from '../lib/periodic';
import type { PluginSettings } from '../lib/plugins';
import { FileMenu, type FileMenuAction } from './workspace/FileMenu';
import { InlineFolder } from './workspace/InlineFolder';
import { useNoteDrag } from './workspace/useNoteDrag';
import { SidebarDivider } from './navigator/SidebarDivider';
import { CollapseFoldersButton } from './navigator/CollapseFoldersButton';
import { NavigatorGlyph } from './navigator/NavigatorGlyph';
import { ModeSwitcher } from './navigator/ModeSwitcher';
import { NotebookNavigator, type NotebookNavigatorHandle } from './navigator/NotebookNavigator';

/** Opens a view; `newTab` for a ⌘-click or a middle click. */
type Open = (newTab: boolean) => void;

export interface SidebarCommands {
  newFolder: () => void;
  focusFiles: (selected?: boolean) => void;
  focusNavigatorFilter?: () => void;
  filterNavigatorByDate?: (dayIso: string) => boolean;
  revealInNavigator?: (path: string) => void;
}

export interface SidebarNavigatorProps {
  files: readonly VaultFile[];
  folders: readonly string[];
  navMeta: ReadonlyMap<string, NoteNavMeta>;
  recentFiles: readonly string[];
  todayIso: string;
  timeZone?: string;
  periodicByPath?: ReadonlyMap<string, { period: Period; date: Date }>;
  isExcluded?: (path: string) => boolean;
  resolveLink?: (target: string, fromPath: string) => VaultFile | undefined;
  prefs: NavigatorPreferences;
  effectiveMode: SidebarMode;
  onChangePrefs: (next: NavigatorPreferences) => void;
  onChangeMode: (mode: SidebarMode) => void;
  onPreviewSidebarWidth?: (nextWidth: number) => void;
  onResizeSidebar: (nextWidth: number) => void;
  onResetSidebarWidth: () => void;
  onNudgeSidebarWidth: (deltaPx: number) => void;
  onOpenPeriodicDay?: (dayIso: string) => void;
  onSelectNoteAction?: (path: string, action: 'rename' | 'delete') => void;
  onFocusEditor?: () => void;
}

interface Props {
  ref?: Ref<SidebarCommands>;
  revealedFile?: string;
  plugins?: PluginSettings;
  vaultName: string;
  tree: TreeNode[];
  selected?: string;
  currentView?: View['kind'];
  onCommands?: () => void;
  onBusiness?: () => void;
  pluginDisplay?: PluginDisplays;
  isFolderOpen: (path: string) => boolean;
  onToggleFolder: (path: string) => void;
  onCollapseFolders: () => void;
  onRetrySidebarSave?: () => void;
  onOpenNote: (path: string, newTab: boolean) => void;
  onHome: Open;
  onNewNote: (folder?: string) => void;
  folderParent?: string;
  onCreateFolder?: (path: string) => Promise<void>;
  onRevealFolder?: (folder: string) => void;
  onMoveNote?: (path: string, folder: string) => void;
  searchPanel?: ReactNode;
  onCloseSearch?: () => void;
  onSearchFiles?: (folder?: string, initialQuery?: string, fullText?: boolean) => void;
  onNewBase?: (folder?: string) => void;
  onRevealInFinder?: (folder: string) => Promise<void>;
  onOpenFolder: () => void;
  onSettings: Open;
  onGraph: Open;
  onCalendar: Open;
  onLibrary: Open;
  onQuests: Open;
  onStatistics: Open;
  onHabits?: Open;
  onTriage?: Open;
  triageCount?: number;
  onNoteMenu: (path: string, x: number, y: number) => void;
  /** The focus timer while it runs, at the top. */
  timer?: ReactNode;
  /** Mounted once above the explorer in every sidebar layout. */
  calendar?: ReactNode;
  /** Optional Notebook Navigator 3-mode rail controller. */
  navigator?: SidebarNavigatorProps;
}

export const Sidebar = memo(function Sidebar(props: Props) {
  const { ref, vaultName, tree, selected, isFolderOpen, onToggleFolder, onCollapseFolders, onOpenNote, onHome, onNewNote, onOpenFolder, onSettings, onGraph, onCalendar, onLibrary, onQuests, onStatistics, onHabits, onNoteMenu, timer, calendar, revealedFile, plugins, onCreateFolder } = props;
  const [folderMenu, setFolderMenu] = useState<{ path: string; x: number; y: number; trigger: HTMLButtonElement }>();
  const search = props.plugins?.search === false ? undefined : props.onSearchFiles;
  const [folderFeedback, setFolderFeedback] = useState<{ text: string; failed?: boolean }>();
  const [creating, setCreating] = useState<{ parent: string; trigger?: HTMLButtonElement }>();
  const sidebarRef = useRef<HTMLElement>(null);
  const newFolder = useRef<HTMLButtonElement>(null);
  const explorer = useRef<HTMLDivElement>(null);
  const fileTree = useRef<HTMLUListElement>(null);
  const navHandle = useRef<NotebookNavigatorHandle>(null);
  const nav = props.navigator;
  const navActive = Boolean(nav && nav.effectiveMode !== 'classic');
  const drag = useNoteDrag(props.onMoveNote);
  const reveal = props.onRevealFolder;
  useEffect(() => {
    if (!drag.over || !reveal) return;
    const folder = drag.over;
    const timer = setTimeout(() => reveal(folder), 650);
    return () => clearTimeout(timer);
  }, [drag.over, reveal]);
  const habitsOff = plugins?.habits === false;
  const periodicOff = plugins?.periodic === false;
  const visibleTree = useMemo(() => {
    if (navActive) return EMPTY_TREE;
    return tree.filter((node) => {
      if (node.kind !== 'folder' || revealedFile?.startsWith(`${node.path}/`)) return true;
      if (node.path === 'Habits') return habitsOff;
      if (node.path === 'Templates') return periodicOff;
      return true;
    });
  }, [navActive, tree, revealedFile, habitsOff, periodicOff]);
  const hasCreateFolder = Boolean(onCreateFolder);
  const flatRows = useMemo(
    () => (navActive ? EMPTY_FLAT_ROWS : flattenVisibleTree(visibleTree, isFolderOpen, creating?.parent, Boolean(creating && hasCreateFolder))),
    [navActive, visibleTree, isFolderOpen, creating, hasCreateFolder],
  );
  const virtualized = flatRows.length > VIRTUAL_TREE_THRESHOLD;
  const [treeWindow, setTreeWindow] = useState<{ start: number; end: number }>({ start: 0, end: 60 });
  const pendingFocusPath = useRef<string | undefined>(undefined);

  const measureTreeWindow = useCallback(() => {
    if (!virtualized) return;
    const container = explorer.current;
    const list = fileTree.current;
    if (!container || !list) return;
    const listOffset = list.offsetTop;
    const viewportHeight = container.clientHeight > 0 ? container.clientHeight : 720;
    const relTop = Math.max(0, container.scrollTop - listOffset);
    const start = Math.max(0, Math.floor(relTop / TREE_ROW_HEIGHT) - TREE_OVERSCAN);
    const visibleCount = Math.ceil(viewportHeight / TREE_ROW_HEIGHT) + TREE_OVERSCAN * 2;
    const end = Math.min(flatRows.length, start + Math.max(visibleCount, 30));
    setTreeWindow((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, [virtualized, flatRows.length]);

  useEffect(() => {
    if (!virtualized) return;
    measureTreeWindow();
    const container = explorer.current;
    if (!container) return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        measureTreeWindow();
      });
    };
    container.addEventListener('scroll', onScroll, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(onScroll);
    observer?.observe(container);
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      observer?.disconnect();
      container.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [virtualized, measureTreeWindow, props.searchPanel]);

  const scrollTreeIndexIntoView = useCallback((index: number, focusPath?: string) => {
    if (focusPath) pendingFocusPath.current = focusPath;
    if (virtualized) {
      const container = explorer.current;
      const list = fileTree.current;
      if (container && list) {
        const targetTop = list.offsetTop + index * TREE_ROW_HEIGHT;
        const viewportHeight = container.clientHeight > 0 ? container.clientHeight : 720;
        if (targetTop < container.scrollTop) {
          container.scrollTop = Math.max(0, targetTop - TREE_ROW_HEIGHT);
        } else if (targetTop + TREE_ROW_HEIGHT > container.scrollTop + viewportHeight) {
          container.scrollTop = Math.max(0, targetTop - viewportHeight + TREE_ROW_HEIGHT * 2);
        }
      }
      setTreeWindow((prev) => {
        if (index >= prev.start && index < prev.end) return prev;
        const start = Math.max(0, index - TREE_OVERSCAN);
        const end = Math.min(flatRows.length, index + 40);
        return { start, end };
      });
    }
  }, [virtualized, flatRows.length]);

  useEffect(() => {
    const path = pendingFocusPath.current;
    if (!path) return;
    const button = fileTree.current?.querySelector<HTMLButtonElement>(`button[data-path="${CSS.escape(path)}"]`);
    if (button) {
      pendingFocusPath.current = undefined;
      button.focus();
      button.scrollIntoView?.({ block: 'nearest' });
    }
  }, [treeWindow, flatRows]);

  useImperativeHandle(ref, () => ({
    newFolder: () => {
      if (navActive) {
        navHandle.current?.newFolder();
        return;
      }
      newFolder.current?.click();
    },
    focusFiles: (focusSelected) => {
      if (navActive) {
        navHandle.current?.focusList(focusSelected);
        return;
      }
      if (focusSelected && selected) {
        const idx = flatRows.findIndex((row) => row.kind === 'note' && row.path === selected);
        if (idx >= 0 && virtualized) {
          scrollTreeIndexIntoView(idx, selected);
        }
      }
      const row = focusSelected && fileTree.current?.querySelector<HTMLButtonElement>('[aria-selected="true"] > button');
      const target = row || fileTree.current?.querySelector('button') || fileTree.current;
      target?.focus();
      target?.scrollIntoView?.({ block: 'nearest' });
    },
    focusNavigatorFilter: () => navHandle.current?.focusFilter(),
    filterNavigatorByDate: (dayIso: string) => {
      if (!navHandle.current) return false;
      navHandle.current.filterByDate(dayIso);
      return true;
    },
    revealInNavigator: (path: string) => navHandle.current?.revealNote(path),
  }), [flatRows, navActive, selected, virtualized, scrollTreeIndexIntoView]);

  const onTreeKeyDown = useCallback((event: KeyboardEvent<HTMLUListElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const active = document.activeElement as HTMLElement | null;
    if (!active || active.tagName === 'INPUT' || active.isContentEditable) return;
    const currentPath = active.dataset.path;
    const navigable = flatRows.filter((r): r is Exclude<FlatTreeRow, { kind: 'draft' }> => r.kind !== 'draft');
    if (navigable.length === 0) return;
    const currentIdx = currentPath ? navigable.findIndex((r) => r.path === currentPath) : -1;
    if (event.key === 'ArrowRight' && currentIdx >= 0) {
      const row = navigable[currentIdx];
      if (row && row.kind === 'folder' && !row.open) {
        event.preventDefault();
        onToggleFolder(row.path);
      }
      return;
    }
    if (event.key === 'ArrowLeft' && currentIdx >= 0) {
      const row = navigable[currentIdx];
      if (!row) return;
      if (row.kind === 'folder' && row.open) {
        event.preventDefault();
        onToggleFolder(row.path);
        return;
      }
      const parentSlash = row.path.lastIndexOf('/');
      if (parentSlash > 0) {
        const parentPath = row.path.slice(0, parentSlash);
        const parentIdx = flatRows.findIndex((r) => r.kind === 'folder' && r.path === parentPath);
        if (parentIdx >= 0) {
          event.preventDefault();
          const btn = fileTree.current?.querySelector<HTMLButtonElement>(`button[data-path="${CSS.escape(parentPath)}"]`);
          if (btn) btn.focus();
          else scrollTreeIndexIntoView(parentIdx, parentPath);
        }
      }
      return;
    }
    let nextNavIdx = currentIdx;
    if (event.key === 'ArrowDown') nextNavIdx = currentIdx < 0 ? 0 : Math.min(navigable.length - 1, currentIdx + 1);
    else if (event.key === 'ArrowUp') nextNavIdx = currentIdx < 0 ? navigable.length - 1 : Math.max(0, currentIdx - 1);
    else if (event.key === 'Home') nextNavIdx = 0;
    else if (event.key === 'End') nextNavIdx = navigable.length - 1;
    if (nextNavIdx === currentIdx || nextNavIdx < 0) return;
    const target = navigable[nextNavIdx];
    if (!target) return;
    event.preventDefault();
    const flatIdx = flatRows.indexOf(target);
    const btn = fileTree.current?.querySelector<HTMLButtonElement>(`button[data-path="${CSS.escape(target.path)}"]`);
    if (btn) {
      btn.focus();
      btn.scrollIntoView?.({ block: 'nearest' });
    } else if (flatIdx >= 0) {
      scrollTreeIndexIntoView(flatIdx, target.path);
    }
  }, [flatRows, onToggleFolder, scrollTreeIndexIntoView]);
  const parentVisible = (nodes: TreeNode[], path: string): boolean => nodes.some((node) => node.kind === 'folder' && (node.path === path || (path.startsWith(`${node.path}/`) && parentVisible(node.children, path))));
  const beginFolder = (parent: string, trigger?: HTMLButtonElement) => {
    if (creating) return;
    props.onRevealFolder?.(parent);
    setCreating({ parent, trigger });
  };
  const closeFolder = () => {
    setCreating(undefined);
    (creating?.trigger ?? newFolder.current)?.focus();
  };
  const folderDraft = (depth: number) => creating && props.onCreateFolder && <InlineFolder key={creating.parent} parent={creating.parent} depth={depth} onCreate={props.onCreateFolder} onClose={closeFolder} />;
  const folderMenuGroups = (target: NonNullable<typeof folderMenu>): FileMenuAction[][] => {
    const { path, trigger } = target;
    const { onNewBase, onRevealInFinder } = props;
    const report = (action: Promise<void>, failure: string, success?: string) => {
      void action.then(() => { if (success) setFolderFeedback({ text: success }); })
        .catch((error: unknown) => setFolderFeedback({ text: `${failure} ${String(error)}`, failed: true }));
    };
    return [
      [
        { label: 'New note…', run: () => onNewNote(path) },
        ...(props.onCreateFolder ? [{ label: 'New folder…', run: () => beginFolder(path, trigger), disabled: Boolean(creating) }] : []),
        ...(onNewBase ? [{ label: 'New base…', run: () => onNewBase(path) }] : []),
      ],
      search ? [{ label: 'Search in folder…', run: () => search(path) }] : [],
      [
        { label: 'Copy relative path', run: () => report(
          navigator.clipboard?.writeText(path) ?? Promise.reject(new Error('Clipboard access is unavailable.')),
          'Could not copy the folder path.', 'Folder path copied.',
        ) },
        ...(onRevealInFinder ? [{ label: 'Reveal in Finder', run: () => report(onRevealInFinder(path), 'Could not reveal the folder.') }] : []),
      ],
    ];
  };

  const visibleDestinations = useMemo<PluginDestination[]>(() => {
    const destinations: PluginDestination[] = [
      ['calendar', onCalendar], ['library', onLibrary], ['quests', onQuests],
      ...(onHabits ? [['habits', onHabits] as const] : []), ['statistics', onStatistics], ['graph', onGraph],
    ];
    return destinations.filter(([id]) => plugins?.[id] !== false && (props.pluginDisplay?.[id].placement ?? 'left') === 'left');
  }, [onCalendar, onLibrary, onQuests, onHabits, onStatistics, onGraph, plugins, props.pluginDisplay]);

  const mode = nav?.effectiveMode ?? 'classic';
  const calendarOpen = nav?.prefs.calendarDockedOpen ?? true;
  const splitLimits = navigationSplitLimits(nav?.prefs.leftWidthDual ?? LEFT_WIDTH_LIMITS.dual.default);
  const split = clampWidth(nav?.prefs.navPaneWidth, splitLimits.min, splitLimits.max, splitLimits.default);

  return (
    <nav
      ref={sidebarRef}
      className={'sidebar sidebar-layout is-' + mode + (navActive ? ' is-navigator' : '')}
      aria-label="Notes"
      data-testid={navActive ? 'notebook-navigator' : undefined}
      data-navigator-mode={mode}
      style={mode === 'dual' ? { '--nav-pane-width': split + 'px' } as CSSProperties : undefined}
      onDragEnd={drag.cancel}
    >
      <div className="sidebar-chrome">
        {props.onBusiness && <WorkspaceSwitch onChange={props.onBusiness} />}
        <div className="sidebar-head">
          <button type="button" className="vault-name" title={vaultName} aria-current={props.currentView === 'home' ? 'page' : undefined} {...openClicks(onHome)} data-testid="sidebar-vault">
            <img className="app-mark" src="/brand/epizen.png" alt="" />
            <span className="sidebar-vault-label">{vaultName}</span>
          </button>
          {nav && <ModeSwitcher mode={nav.prefs.mode} effectiveMode={nav.effectiveMode} onChange={nav.onChangeMode} />}
          {props.onCommands && <button type="button" className="icon-button" title="Commands (⇧⌘P)" aria-label="Commands" onClick={props.onCommands}>⌘</button>}
        </div>
        <div className="sidebar-destinations">
          <PluginShortcuts destinations={visibleDestinations} current={props.currentView} />
          {props.onTriage && (
            <button
              type="button"
              className="sidebar-triage-entry"
              aria-current={props.currentView === 'triage' ? 'page' : undefined}
              {...openClicks(props.onTriage)}
              data-testid="open-triage-inbox"
              title="Triage Inbox"
              aria-label="Triage Inbox"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" aria-hidden="true">
                <path d="M1.5 9 4 3h8l2.5 6v3.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1Z" />
                <path d="M1.5 9H5l1 1.8h4L11 9h3.5" />
              </svg>
              <span className="sidebar-triage-label">Inbox</span>
              {(props.triageCount ?? 0) > 0 && (
                <span className="sidebar-triage-badge" data-testid="sidebar-triage-count">{props.triageCount}</span>
              )}
            </button>
          )}
        </div>
        {timer}
        {calendar && (
          <div className="nav-docked-calendar" data-testid="nav-docked-calendar">
            {nav && (
              <button
                type="button"
                className="nav-calendar-toggle"
                aria-expanded={calendarOpen}
                aria-label={calendarOpen ? 'Collapse calendar' : 'Show calendar'}
                title={calendarOpen ? 'Collapse calendar' : 'Show calendar'}
                data-testid="nav-calendar-toggle"
                onClick={() => nav.onChangePrefs({ ...nav.prefs, calendarDockedOpen: !calendarOpen })}
              >
                <span className={calendarOpen ? 'chevron is-open' : 'chevron'} aria-hidden="true" />
                {!calendarOpen && 'Calendar'}
              </button>
            )}
            {calendarOpen && calendar}
          </div>
        )}
      </div>
      {nav && nav.effectiveMode !== 'classic' ? (
        <NotebookNavigator
          ref={navHandle}
          files={nav.files}
          folders={nav.folders}
          navMeta={nav.navMeta}
          recentFiles={nav.recentFiles}
          todayIso={nav.todayIso}
          timeZone={nav.timeZone}
          periodicByPath={nav.periodicByPath}
          isExcluded={nav.isExcluded}
          resolveLink={nav.resolveLink}
          selected={selected}
          revealedFile={revealedFile}
          plugins={plugins}
          prefs={nav.prefs}
          effectiveMode={nav.effectiveMode}
          onChangePrefs={nav.onChangePrefs}
          onCollapseFolders={onCollapseFolders}
          searchPanel={props.searchPanel}
          onCloseSearch={props.onCloseSearch}
          onSearchFiles={props.onSearchFiles}
          onOpenNote={onOpenNote}
          onNewNote={onNewNote}
          folderParent={props.folderParent}
          onCreateFolder={onCreateFolder}
          onNewBase={props.onNewBase}
          onMoveNote={props.onMoveNote}
          onRevealInFinder={props.onRevealInFinder}
          onNoteMenu={onNoteMenu}
          onOpenPeriodicDay={nav.onOpenPeriodicDay}
          onSelectNoteAction={nav.onSelectNoteAction}
          onFocusEditor={nav.onFocusEditor}
        />
      ) : (
        <div className="sidebar-explorer" ref={explorer}>
          {props.searchPanel || <>
            <div className="explorer-tools" role="toolbar" aria-label="File actions"><span className={drag.over === '' ? 'tree-drop-root is-drop-target' : 'tree-drop-root'} {...drag.dropTarget('')} data-testid="tree-root-drop">{drag.dragged ? 'Vault root' : 'Files'}</span>
              {search && <button type="button" className="icon-button" onClick={() => search()} title="Search vault" aria-label="Search vault" data-testid="open-search"><PluginIcon name="search" /></button>}
              <CollapseFoldersButton onCollapse={onCollapseFolders} />
              <button type="button" className="icon-button" onClick={() => onNewNote()} title="New note (⌘N)" aria-label="New note" aria-keyshortcuts="Meta+N" data-testid="new-note-button">
                <NavigatorGlyph name="compose" size={18} />
              </button>
              {props.onNewBase && <button type="button" className="icon-button" onClick={() => props.onNewBase?.()} title="New base or import an Obsidian Base" aria-label="New base" data-testid="new-base-button"><PreferenceIcon name="bases" /></button>}
              {props.onCreateFolder && <button ref={newFolder} type="button" className="icon-button" onClick={() => beginFolder(props.folderParent ?? '')}
                title="New folder" aria-label="New folder" data-testid="new-folder-button"><PreferenceIcon name="folder" /></button>}
            </div>
            {folderFeedback && <p className="tree-action-error" role={folderFeedback.failed ? 'alert' : 'status'}>{folderFeedback.text}</p>}
            <ul className="tree" role="tree" aria-label="Files" tabIndex={-1} ref={fileTree} onKeyDown={onTreeKeyDown}>
              {virtualized ? (
                <VirtualTreeItems
                  rows={flatRows}
                  window={treeWindow}
                  selected={selected}
                  toggle={onToggleFolder}
                  onOpenNote={onOpenNote}
                  onNoteMenu={onNoteMenu}
                  onFolderMenu={(path, x, y, trigger) => { setFolderFeedback(undefined); setFolderMenu({ path, x, y, trigger }); }}
                  drag={drag}
                  canMove={Boolean(props.onMoveNote)}
                  folderDraft={folderDraft}
                />
              ) : (
                <>
                  {creating && (!creating.parent || !parentVisible(visibleTree, creating.parent)) && folderDraft(0)}
                  <TreeItems nodes={visibleTree} depth={0} selected={selected} isOpen={isFolderOpen} toggle={onToggleFolder}
                    onOpenNote={onOpenNote} onNoteMenu={onNoteMenu}
                    onFolderMenu={(path, x, y, trigger) => { setFolderFeedback(undefined); setFolderMenu({ path, x, y, trigger }); }}
                    drag={drag} canMove={Boolean(props.onMoveNote)} draftParent={creating?.parent} folderDraft={folderDraft} />
                </>
              )}
            </ul>
          </>}
        </div>
      )}
      {!navActive && folderMenu && <FileMenu label={folderMenu.path.split('/').at(-1)!} x={folderMenu.x} y={folderMenu.y}
        onClose={() => setFolderMenu(undefined)} returnFocus={folderMenu.trigger} testId="folder-menu"
        groups={folderMenuGroups(folderMenu)} />}
      <div className="sidebar-foot">
        {props.onRetrySidebarSave && (
          <div className="nav-save-error" role="alert">
            <span>Sidebar changes couldn’t be saved.</span>
            <button type="button" aria-label="Retry saving sidebar settings" onClick={props.onRetrySidebarSave}>Retry</button>
          </div>
        )}
        <div className="sidebar-utilities">
          <button type="button" className="sidebar-action" aria-current={props.currentView === 'settings' ? 'page' : undefined}
            {...openClicks(onSettings)} data-testid="open-settings"><PreferenceIcon name="settings" />Settings</button>
          <button type="button" className="sidebar-action" onClick={onOpenFolder} title="Open or manage vaults" aria-label="Open vaults" data-testid="open-folder">
            <PreferenceIcon name="files" />Open vault…
          </button>
        </div>
      </div>
      {nav && mode === 'dual' && (
        <SidebarDivider
          inner
          value={split}
          limits={splitLimits}
          onPreview={(width) => sidebarRef.current?.style.setProperty('--nav-pane-width', width + 'px')}
          onCommit={(width) => nav.onChangePrefs({ ...nav.prefs, navPaneWidth: width })}
          onNudge={(delta) => nav.onChangePrefs({
            ...nav.prefs, navPaneWidth: clampWidth(split + delta, splitLimits.min, splitLimits.max, split),
          })}
          onReset={() => nav.onChangePrefs({ ...nav.prefs, navPaneWidth: splitLimits.default })}
        />
      )}
      {nav && (
        <SidebarDivider
          key={mode}
          value={sidebarWidthForMode(nav.prefs, mode)}
          limits={LEFT_WIDTH_LIMITS[mode]}
          onPreview={(width) => nav.onPreviewSidebarWidth?.(width)}
          onCommit={nav.onResizeSidebar}
          onNudge={nav.onNudgeSidebarWidth}
          onReset={nav.onResetSidebarWidth}
        />
      )}
    </nav>
  );
});

interface ItemsProps {
  nodes: TreeNode[];
  depth: number;
  selected?: string;
  isOpen: (path: string) => boolean;
  toggle: (path: string) => void;
  onOpenNote: (path: string, newTab: boolean) => void;
  onNoteMenu: (path: string, x: number, y: number) => void;
  onFolderMenu?: (path: string, x: number, y: number, trigger: HTMLButtonElement) => void;
  drag: ReturnType<typeof useNoteDrag>;
  canMove: boolean;
  draftParent?: string;
  folderDraft: (depth: number) => ReactNode;
}

// Match the Navigator column. A note sits one step past its parent folder's label.
function treeIndent(depth: number, kind: 'note' | 'folder') {
  const labelOffset = kind === 'note' ? 48 : 0;
  return { paddingLeft: `min(${depth * 16 + labelOffset}px, 100% - ${128 - labelOffset}px)` };
}

function TreeItems({ nodes, depth, selected, isOpen, toggle, onOpenNote, onNoteMenu, onFolderMenu, drag, canMove, draftParent, folderDraft }: ItemsProps) {
  const renaming = useContext(SidebarRename);
  const indent = treeIndent(depth, 'folder');
  return nodes.map((node) => {
    if (node.kind === 'note') {
      const current = node.path === selected;
      if (renaming?.path === node.path) return <li key={node.path} role="treeitem" aria-selected={current}
        className="tree-rename-row" style={treeIndent(depth, 'note')}>
        <EditableName inTree title={noteTitle(node.path)} rename={renaming.edit} />
      </li>;
      return (
        <li key={node.path} role="treeitem" aria-selected={current}>
          <button
            type="button"
            className={current ? 'tree-row is-selected' : 'tree-row'}
            style={treeIndent(depth, 'note')}
            title={node.name}
            {...openClicks((newTab) => onOpenNote(node.path, newTab))}
            onContextMenu={(event) => { event.preventDefault(); onNoteMenu(node.path, event.clientX, event.clientY); }}
            draggable={canMove && /\.md$/i.test(node.path)}
            onDragStart={(event) => drag.start(event, node.path)}
            data-testid="tree-note"
            data-path={node.path}
            data-hover-note={/\.md$/i.test(node.path) ? node.path : undefined}
          >
            <span className="tree-label">{node.name}</span>
          </button>
        </li>
      );
    }
    const open = isOpen(node.path) || draftParent === node.path || Boolean(draftParent?.startsWith(`${node.path}/`));
    return (
      <li key={node.path} role="treeitem" aria-expanded={open} aria-selected={false}>
        <button
          type="button"
          className={drag.over === node.path ? 'tree-row tree-folder is-drop-target' : 'tree-row tree-folder'}
          style={indent}
          onClick={() => toggle(node.path)}
          aria-haspopup={onFolderMenu ? 'menu' : undefined}
          onContextMenu={onFolderMenu ? (event) => {
            event.preventDefault();
            onFolderMenu(node.path, event.clientX, event.clientY, event.currentTarget);
          } : undefined}
          onKeyDown={onFolderMenu ? (event) => {
            if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
            event.preventDefault();
            const row = event.currentTarget.getBoundingClientRect();
            onFolderMenu(node.path, row.left, row.bottom, event.currentTarget);
          } : undefined}
          {...drag.dropTarget(node.path)}
          title={drag.over === node.path ? `${drag.label} into ${noteTitle(node.path)}` : node.name}
          data-testid="tree-folder"
          data-path={node.path}
          data-open={open}
        >
          <span className={open ? 'chevron is-open' : 'chevron'} aria-hidden="true" />
          <NavigatorGlyph name="folder" />
          <span className="tree-label">{node.name}</span>
        </button>
        {open && (
          <ul role="group">
            {draftParent === node.path && folderDraft(depth + 1)}
            <TreeItems
              nodes={node.children}
              depth={depth + 1}
              selected={selected}
              isOpen={isOpen}
              toggle={toggle}
              onOpenNote={onOpenNote}
              onNoteMenu={onNoteMenu}
              onFolderMenu={onFolderMenu}
              drag={drag}
              canMove={canMove}
              draftParent={draftParent}
              folderDraft={folderDraft}
            />
          </ul>
        )}
      </li>
    );
  });
}

const VIRTUAL_TREE_THRESHOLD = 80;
const EMPTY_TREE: TreeNode[] = [];
const EMPTY_FLAT_ROWS: FlatTreeRow[] = [];
const TREE_ROW_HEIGHT = 30;
const TREE_OVERSCAN = 12;

type FlatTreeRow =
  | { kind: 'note'; node: Extract<TreeNode, { kind: 'note' }>; path: string; depth: number }
  | { kind: 'folder'; node: Extract<TreeNode, { kind: 'folder' }>; path: string; depth: number; open: boolean }
  | { kind: 'draft'; parent: string; depth: number };

function flattenVisibleTree(
  nodes: TreeNode[],
  isOpen: (path: string) => boolean,
  draftParent: string | undefined,
  hasDraft: boolean,
): FlatTreeRow[] {
  const rows: FlatTreeRow[] = [];
  let draftPlaced = false;
  const walk = (list: TreeNode[], depth: number) => {
    for (const node of list) {
      if (node.kind === 'note') {
        rows.push({ kind: 'note', node, path: node.path, depth });
        continue;
      }
      const open = isOpen(node.path) || draftParent === node.path || Boolean(draftParent?.startsWith(`${node.path}/`));
      rows.push({ kind: 'folder', node, path: node.path, depth, open });
      if (open) {
        if (hasDraft && draftParent === node.path) {
          rows.push({ kind: 'draft', parent: node.path, depth: depth + 1 });
          draftPlaced = true;
        }
        walk(node.children, depth + 1);
      }
    }
  };
  walk(nodes, 0);
  if (hasDraft && !draftPlaced) {
    rows.unshift({ kind: 'draft', parent: draftParent ?? '', depth: 0 });
  }
  return rows;
}

interface VirtualItemsProps {
  rows: FlatTreeRow[];
  window: { start: number; end: number };
  selected?: string;
  toggle: (path: string) => void;
  onOpenNote: (path: string, newTab: boolean) => void;
  onNoteMenu: (path: string, x: number, y: number) => void;
  onFolderMenu?: (path: string, x: number, y: number, trigger: HTMLButtonElement) => void;
  drag: ReturnType<typeof useNoteDrag>;
  canMove: boolean;
  folderDraft: (depth: number) => ReactNode;
}

function VirtualTreeItems({ rows, window, selected, toggle, onOpenNote, onNoteMenu, onFolderMenu, drag, canMove, folderDraft }: VirtualItemsProps) {
  const renaming = useContext(SidebarRename);
  const start = Math.min(window.start, rows.length);
  const end = Math.min(Math.max(window.end, start), rows.length);
  const topHeight = start * TREE_ROW_HEIGHT;
  const bottomHeight = Math.max(0, (rows.length - end) * TREE_ROW_HEIGHT);
  const slice = rows.slice(start, end);
  return (
    <>
      {topHeight > 0 && <li role="presentation" aria-hidden="true" style={{ height: topHeight }} />}
      {slice.map((row) => {
        if (row.kind === 'draft') return folderDraft(row.depth);
        if (row.kind === 'note') {
          const current = row.path === selected;
          if (renaming?.path === row.path) return <li key={row.path} role="treeitem" aria-selected={current}
            className="tree-rename-row" style={treeIndent(row.depth, 'note')}>
            <EditableName inTree title={noteTitle(row.path)} rename={renaming.edit} />
          </li>;
          return (
            <li key={row.path} role="treeitem" aria-level={row.depth + 1} aria-selected={current}>
              <button
                type="button"
                className={current ? 'tree-row is-selected' : 'tree-row'}
                style={treeIndent(row.depth, 'note')}
                title={row.node.name}
                {...openClicks((newTab) => onOpenNote(row.path, newTab))}
                onContextMenu={(event) => { event.preventDefault(); onNoteMenu(row.path, event.clientX, event.clientY); }}
                draggable={canMove && /\.md$/i.test(row.path)}
                onDragStart={(event) => drag.start(event, row.path)}
                data-testid="tree-note"
                data-path={row.path}
                data-hover-note={/\.md$/i.test(row.path) ? row.path : undefined}
              >
                <span className="tree-label">{row.node.name}</span>
              </button>
            </li>
          );
        }
        return (
          <li key={row.path} role="treeitem" aria-level={row.depth + 1} aria-expanded={row.open} aria-selected={false}>
            <button
              type="button"
              className={drag.over === row.path ? 'tree-row tree-folder is-drop-target' : 'tree-row tree-folder'}
              style={treeIndent(row.depth, 'folder')}
              onClick={() => toggle(row.path)}
              aria-haspopup={onFolderMenu ? 'menu' : undefined}
              onContextMenu={onFolderMenu ? (event) => {
                event.preventDefault();
                onFolderMenu(row.path, event.clientX, event.clientY, event.currentTarget);
              } : undefined}
              onKeyDown={onFolderMenu ? (event) => {
                if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
                event.preventDefault();
                const rect = event.currentTarget.getBoundingClientRect();
                onFolderMenu(row.path, rect.left, rect.bottom, event.currentTarget);
              } : undefined}
              {...drag.dropTarget(row.path)}
              title={drag.over === row.path ? `${drag.label} into ${noteTitle(row.path)}` : row.node.name}
              data-testid="tree-folder"
              data-path={row.path}
              data-open={row.open}
            >
              <span className={row.open ? 'chevron is-open' : 'chevron'} aria-hidden="true" />
              <NavigatorGlyph name="folder" />
              <span className="tree-label">{row.node.name}</span>
            </button>
          </li>
        );
      })}
      {bottomHeight > 0 && <li role="presentation" aria-hidden="true" style={{ height: bottomHeight }} />}
    </>
  );
}
