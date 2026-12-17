import { PluginIcon } from './PluginIcon';
import { PluginShortcuts, type PluginDestination } from './workspace/PluginShortcuts';
import type { PluginDisplays } from '../lib/pluginDisplay';
import type { View } from '../lib/tabs';
import { PreferenceIcon } from './settings/icons';
import './workspace/creation.css';
import { memo, useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import type { TreeNode } from '../lib/tree';
import { noteTitle } from '../lib/links';
import { openClicks } from './workspace/clicks';
import type { PluginSettings } from '../lib/plugins';
import { FileMenu, type FileMenuAction } from './workspace/FileMenu';
import { InlineFolder } from './workspace/InlineFolder';
import { useNoteDrag } from './workspace/useNoteDrag';

/** Opens a view; `newTab` for a ⌘-click or a middle click. */
type Open = (newTab: boolean) => void;

export interface SidebarCommands {
  newFolder: () => void;
  focusFiles: (selected?: boolean) => void;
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
  pluginDisplay?: PluginDisplays;
  isFolderOpen: (path: string) => boolean;
  onToggleFolder: (path: string) => void;
  onCollapseFolders: () => void;
  onOpenNote: (path: string, newTab: boolean) => void;
  onHome: Open;
  onNewNote: (folder?: string) => void;
  folderParent?: string;
  onCreateFolder?: (path: string) => Promise<void>;
  onRevealFolder?: (folder: string) => void;
  onMoveNote?: (path: string, folder: string) => void;
  searchPanel?: ReactNode;
  onSearchFiles?: (folder?: string) => void;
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
  onNoteMenu: (path: string, x: number, y: number) => void;
  /** The focus timer while it runs, at the top. */
  timer?: ReactNode;
  /** Shown above the notes. */
  calendar?: ReactNode;
}

export const Sidebar = memo(function Sidebar({ ref, ...props }: Props) {
  const { vaultName, tree, selected, isFolderOpen, onToggleFolder, onCollapseFolders, onOpenNote, onHome, onNewNote, onOpenFolder, onSettings, onGraph, onCalendar, onLibrary, onQuests, onStatistics, onHabits, onNoteMenu, timer, calendar } = props;
  const [folderMenu, setFolderMenu] = useState<{ path: string; x: number; y: number; trigger: HTMLButtonElement }>();
  const search = props.plugins?.search === false ? undefined : props.onSearchFiles;
  const [folderFeedback, setFolderFeedback] = useState<{ text: string; failed?: boolean }>();
  const [creating, setCreating] = useState<{ parent: string; trigger?: HTMLButtonElement }>();
  const newFolder = useRef<HTMLButtonElement>(null);
  const fileTree = useRef<HTMLUListElement>(null);
  useImperativeHandle(ref, () => ({
    newFolder: () => newFolder.current?.click(),
    focusFiles: (selected) => {
      const row = selected && fileTree.current?.querySelector<HTMLButtonElement>('[aria-selected="true"] > button');
      const target = row || fileTree.current?.querySelector('button') || fileTree.current;
      target?.focus();
      target?.scrollIntoView?.({ block: 'nearest' });
    },
  }), []);
  const drag = useNoteDrag(props.onMoveNote);
  const reveal = props.onRevealFolder;
  useEffect(() => {
    if (!drag.over || !reveal) return;
    const folder = drag.over;
    const timer = setTimeout(() => reveal(folder), 650);
    return () => clearTimeout(timer);
  }, [drag.over, reveal]);
  const visibleTree = tree.filter((node) => {
    if (node.kind !== 'folder' || props.revealedFile?.startsWith(`${node.path}/`)) return true;
    if (node.path === 'Habits') return props.plugins?.habits === false;
    if (node.path === 'Templates') return props.plugins?.periodic === false;
    return true;
  });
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

  const destinations: PluginDestination[] = [
    ['calendar', onCalendar], ['library', onLibrary], ['quests', onQuests],
    ...(onHabits ? [['habits', onHabits] as const] : []), ['statistics', onStatistics], ['graph', onGraph],
  ];
  const visibleDestinations = destinations.filter(([id]) => props.plugins?.[id] !== false && (props.pluginDisplay?.[id].placement ?? 'left') === 'left');

  return (
    <nav className="sidebar" aria-label="Notes" onDragEnd={drag.cancel}>
      <div className="sidebar-explorer">
        <div className="sidebar-head">
          <button type="button" className="vault-name" aria-current={props.currentView === 'home' ? 'page' : undefined} {...openClicks(onHome)} data-testid="sidebar-vault">
            <img className="app-mark" src="/brand/epizen.png" alt="" />
            {vaultName}
          </button>
          {props.onCommands && <button type="button" className="icon-button" title="Commands (⇧⌘P)" aria-label="Commands" onClick={props.onCommands}>⌘</button>}
        </div>
        <PluginShortcuts destinations={visibleDestinations} current={props.currentView} />
        {props.searchPanel || <>
        {timer}
        {calendar}
        <div className="explorer-tools" role="toolbar" aria-label="File actions"><span className={drag.over === '' ? 'tree-drop-root is-drop-target' : 'tree-drop-root'} {...drag.dropTarget('')} data-testid="tree-root-drop">{drag.dragged ? 'Vault root' : 'Files'}</span>
          {search && <button type="button" className="icon-button" onClick={() => search()} title="Search vault" aria-label="Search vault" data-testid="open-search"><PluginIcon name="search" /></button>}
          <button type="button" className="icon-button" onClick={onCollapseFolders} title="Collapse all folders (⌃3)" aria-label="Collapse all folders" aria-keyshortcuts="Control+3" data-testid="collapse-folders">
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m4 6 4-3 4 3M4 10l4 3 4-3" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          <button type="button" className="icon-button" onClick={() => onNewNote()} title="New note (⌘N)" aria-label="New note" aria-keyshortcuts="Meta+N" data-testid="new-note-button">
            <PreferenceIcon name="note" />
          </button>
          {props.onNewBase && <button type="button" className="icon-button" onClick={() => props.onNewBase?.()} title="New base or import an Obsidian Base" aria-label="New base" data-testid="new-base-button"><PreferenceIcon name="bases" /></button>}
          {props.onCreateFolder && <button ref={newFolder} type="button" className="icon-button" onClick={() => beginFolder(props.folderParent ?? '')}
            title="New folder" aria-label="New folder" data-testid="new-folder-button"><PreferenceIcon name="folder" /></button>}
        </div>
        {folderFeedback && <p className="tree-action-error" role={folderFeedback.failed ? 'alert' : 'status'}>{folderFeedback.text}</p>}
        <ul className="tree" role="tree" aria-label="Files" tabIndex={-1} ref={fileTree}>
          {creating && (!creating.parent || !parentVisible(visibleTree, creating.parent)) && folderDraft(0)}
          <TreeItems nodes={visibleTree} depth={0} selected={selected} isOpen={isFolderOpen} toggle={onToggleFolder}
            onOpenNote={onOpenNote} onNoteMenu={onNoteMenu}
            onFolderMenu={(path, x, y, trigger) => { setFolderFeedback(undefined); setFolderMenu({ path, x, y, trigger }); }}
            drag={drag} canMove={Boolean(props.onMoveNote)} draftParent={creating?.parent} folderDraft={folderDraft} />
        </ul>
        </>}
      </div>
      {folderMenu && <FileMenu label={folderMenu.path.split('/').at(-1)!} x={folderMenu.x} y={folderMenu.y}
        onClose={() => setFolderMenu(undefined)} returnFocus={folderMenu.trigger} testId="folder-menu"
        groups={folderMenuGroups(folderMenu)} />}
      <div className="sidebar-foot">
        <div className="sidebar-utilities">
          <button type="button" className="sidebar-action" aria-current={props.currentView === 'settings' ? 'page' : undefined}
            {...openClicks(onSettings)} data-testid="open-settings"><PreferenceIcon name="settings" />Settings</button>
          <button type="button" className="sidebar-action" onClick={onOpenFolder} title="Open or manage vaults" aria-label="Open vaults" data-testid="open-folder">
            <PreferenceIcon name="files" />Open vault…
          </button>
        </div>
      </div>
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

// Each level indents one chevron's width, so a folder's notes sit under its name.
const STEP = 16;
const CHEVRON = 20;

function TreeItems({ nodes, depth, selected, isOpen, toggle, onOpenNote, onNoteMenu, onFolderMenu, drag, canMove, draftParent, folderDraft }: ItemsProps) {
  const indent = { paddingLeft: `${12 + depth * STEP}px` };
  return nodes.map((node) => {
    if (node.kind === 'note') {
      const current = node.path === selected;
      return (
        <li key={node.path} role="treeitem" aria-selected={current}>
          <button
            type="button"
            className={current ? 'tree-row is-selected' : 'tree-row'}
            style={{ paddingLeft: `${12 + depth * STEP + CHEVRON}px` }}
            title={node.name}
            {...openClicks((newTab) => onOpenNote(node.path, newTab))}
            onContextMenu={(event) => { event.preventDefault(); onNoteMenu(node.path, event.clientX, event.clientY); }}
            draggable={canMove && /\.md$/i.test(node.path)}
            onDragStart={(event) => drag.start(event, node.path)}
            data-testid="tree-note"
            data-path={node.path}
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
