import { PluginIcon } from './PluginIcon';
import { manifests } from '../lib/pluginCatalog';
import type { View } from '../lib/tabs';
import { PreferenceIcon } from './settings/icons';
import './workspace/creation.css';
import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import type { TreeNode } from '../lib/tree';
import { noteTitle } from '../lib/links';
import { openClicks } from './workspace/clicks';
import type { PluginSettings } from '../lib/plugins';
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
  onManagePlugins?: Open;
  isFolderOpen: (path: string) => boolean;
  onToggleFolder: (path: string) => void;
  onCollapseFolders: () => void;
  onOpenNote: (path: string, newTab: boolean) => void;
  onHome: Open;
  onNewNote: () => void;
  folderParent?: string;
  onCreateFolder?: (path: string) => Promise<void>;
  onRevealFolder?: (folder: string) => void;
  onMoveNote?: (path: string, folder: string) => void;
  onNewBase?: () => void;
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
  /** Why the last folder the user picked couldn't be opened. */
  folderError?: string;
  /** Shown above the notes. */
  calendar?: ReactNode;
}

export function Sidebar({ ref, ...props }: Props) {
  const { vaultName, tree, selected, isFolderOpen, onToggleFolder, onCollapseFolders, onOpenNote, onHome, onNewNote, onOpenFolder, onSettings, onGraph, onCalendar, onLibrary, onQuests, onStatistics, onHabits, onNoteMenu, timer, folderError, calendar } = props;
  const [creating, setCreating] = useState<string>();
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
  const visibleTree = tree.filter((node) => node.kind !== 'folder' || props.revealedFile?.startsWith(`${node.path}/`) || (node.path !== 'Habits' && node.path !== 'Templates'));
  const parentVisible = (nodes: TreeNode[], path: string): boolean => nodes.some((node) => node.kind === 'folder' && (node.path === path || (path.startsWith(`${node.path}/`) && parentVisible(node.children, path))));
  const closeFolder = () => { setCreating(undefined); newFolder.current?.focus(); };
  const folderDraft = (depth: number) => creating !== undefined && props.onCreateFolder && <InlineFolder key={creating} parent={creating} depth={depth} onCreate={props.onCreateFolder} onClose={closeFolder} />;

  const destinations = [
    ['calendar', onCalendar], ['library', onLibrary], ['quests', onQuests],
    ...(onHabits ? [['habits', onHabits] as const] : []), ['statistics', onStatistics], ['graph', onGraph],
  ] as const;
  const visibleDestinations = destinations.filter(([id]) => props.plugins?.[id] !== false);

  return (
    <nav className="sidebar" aria-label="Notes" onDragEnd={drag.cancel}>
      <div className="sidebar-explorer">
        <div className="sidebar-head">
          <button type="button" className="vault-name" aria-current={props.currentView === 'home' ? 'page' : undefined} {...openClicks(onHome)} data-testid="sidebar-vault">
            <img className="app-mark" src="/brand/epizen.png" alt="" />
            {vaultName}
          </button>
        </div>
        {timer}
        {calendar}
        <div className="explorer-tools" role="toolbar" aria-label="File actions"><span className={drag.over === '' ? 'tree-drop-root is-drop-target' : 'tree-drop-root'} {...drag.dropTarget('')} data-testid="tree-root-drop">{drag.dragged ? 'Vault root' : 'Files'}</span>
          <button type="button" className="icon-button" onClick={onCollapseFolders} title="Collapse all folders (⌃3)" aria-label="Collapse all folders" aria-keyshortcuts="Control+3" data-testid="collapse-folders">
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="m4 6 4-3 4 3M4 10l4 3 4-3" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </button>
          <button type="button" className="icon-button" onClick={onNewNote} title="New note (⌘N)" aria-label="New note" aria-keyshortcuts="Meta+N" data-testid="new-note-button">
            <PreferenceIcon name="note" />
          </button>
          {props.onNewBase && <button type="button" className="icon-button" onClick={props.onNewBase} title="New base or import an Obsidian Base" aria-label="New base" data-testid="new-base-button"><PreferenceIcon name="bases" /></button>}
          {props.onCreateFolder && <button ref={newFolder} type="button" className="icon-button" onClick={() => {
            if (creating !== undefined) return;
            const parent = props.folderParent ?? '';
            props.onRevealFolder?.(parent);
            setCreating(parent);
          }} title="New folder" aria-label="New folder" data-testid="new-folder-button"><PreferenceIcon name="folder" /></button>}
        </div>
        <ul className="tree" role="tree" aria-label="Files" tabIndex={-1} ref={fileTree}>
          {creating !== undefined && (!creating || !parentVisible(visibleTree, creating)) && folderDraft(0)}
          <TreeItems nodes={visibleTree} depth={0} selected={selected} isOpen={isFolderOpen} toggle={onToggleFolder} onOpenNote={onOpenNote} onNoteMenu={onNoteMenu} drag={drag} canMove={Boolean(props.onMoveNote)} draftParent={creating} folderDraft={folderDraft} />
        </ul>
      </div>
      <div className="sidebar-foot">
        {visibleDestinations.length > 0 && <section className="sidebar-plugins" aria-label="Plugins">
          <header>
            <h2>Plugins</h2>
            {props.onManagePlugins && <button type="button" className="sidebar-manage" aria-label="Manage plugins" {...openClicks(props.onManagePlugins)}>Manage</button>}
          </header>
          <div className="sidebar-launcher">
            {visibleDestinations.map(([id, open]) => <button type="button" key={id} className="sidebar-plugin"
              aria-current={props.currentView === id || (id === 'statistics' && props.currentView === 'summaries') ? 'page' : undefined}
              {...openClicks(open)} data-testid={`open-${id}`}>
              <PluginIcon name={id} /><span>{manifests[id].name}</span>
            </button>)}
          </div>
        </section>}
        <div className="sidebar-utilities">
          <button type="button" className="sidebar-action" aria-current={props.currentView === 'settings' ? 'page' : undefined}
            {...openClicks(onSettings)} data-testid="open-settings"><PreferenceIcon name="settings" />Settings</button>
          <button type="button" className="sidebar-action" onClick={onOpenFolder} title="Open another vault…" aria-label="Open another vault…" data-testid="open-folder">
            <PreferenceIcon name="files" />Open vault…
          </button>
        </div>
        {folderError && <p className="sidebar-error">{folderError}</p>}
      </div>
    </nav>
  );
}

interface ItemsProps {
  nodes: TreeNode[];
  depth: number;
  selected?: string;
  isOpen: (path: string) => boolean;
  toggle: (path: string) => void;
  onOpenNote: (path: string, newTab: boolean) => void;
  onNoteMenu: (path: string, x: number, y: number) => void;
  drag: ReturnType<typeof useNoteDrag>;
  canMove: boolean;
  draftParent?: string;
  folderDraft: (depth: number) => ReactNode;
}

// Each level indents one chevron's width, so a folder's notes sit under its name.
const STEP = 16;
const CHEVRON = 20;

function TreeItems({ nodes, depth, selected, isOpen, toggle, onOpenNote, onNoteMenu, drag, canMove, draftParent, folderDraft }: ItemsProps) {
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
