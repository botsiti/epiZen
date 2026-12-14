import userEvent from '@testing-library/user-event';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { ALL_PLUGINS } from '../lib/plugins';
import { buildTree } from '../lib/tree';
import { Sidebar } from './Sidebar';
import { useExplorer } from './workspace/useExplorer';
import { useShortcuts } from './workspace/useShortcuts';

vi.mock('../lib/api', () => ({ onMenu: () => Promise.resolve(() => {}) }));
const tree = buildTree(['Notes/Projects/Selected.md', 'Notes/Elsewhere.md', 'Reading/Book.md', 'Habits/Walk.md', 'Templates/Daily.md', 'Notes/Templates/Example.md'].map((path) => ({ kind: 'note', path })));
const noop = () => {};
function Explorer(actions: Partial<Pick<Parameters<typeof Sidebar>[0], 'onCreateFolder' | 'onMoveNote' | 'onSearchFiles' | 'plugins' | 'onNewNote' | 'onNewBase' | 'onRevealInFinder'>> = {}) {
  const [visible, setVisible] = useState(true);
  const explorer = useExplorer(tree, 'Notes/Projects/Selected.md');
  useShortcuts({ newFolder: noop, revealCurrent: noop, showExplorer: noop, recentFiles: noop, searchFiles: noop, newTab: noop, closeTab: noop, closeOthers: noop, editNote: noop, toggleLeftSidebar: () => setVisible((shown) => !shown), toggleRightSidebar: noop, collapseFolders: explorer.collapseAll, newNote: noop, settings: noop, home: noop, library: noop, today: noop, back: noop, forward: noop, cycle: noop, showTab: noop });
  return <>{visible && <Sidebar onRevealFolder={explorer.reveal} folderParent="Notes" vaultName="Test" tree={tree} selected="Notes/Projects/Selected.md" isFolderOpen={explorer.isOpen} onToggleFolder={explorer.toggle} onCollapseFolders={explorer.collapseAll} onOpenNote={noop} onHome={noop} onNewNote={noop} onOpenFolder={noop} onSettings={noop} onGraph={noop} onCalendar={noop} onLibrary={noop} onQuests={noop} onStatistics={noop} onNoteMenu={noop} {...actions} />}</>;
}

it('collapses selected-note ancestors and nested folders, and retains state across hiding the explorer', () => {
  render(<Explorer />);
  expect(screen.getByRole('button', { name: 'Selected' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Reading' }));
  fireEvent.keyDown(window, { key: '7', metaKey: true });
  expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
  fireEvent.keyDown(window, { key: '7', metaKey: true });
  expect(screen.getByRole('button', { name: 'Book' })).toBeVisible();
  fireEvent.keyDown(window, { key: '7', metaKey: true });
  fireEvent.keyDown(window, { key: '3', ctrlKey: true });
  fireEvent.keyDown(window, { key: '7', metaKey: true });
  expect(screen.queryByRole('button', { name: 'Selected' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Book' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Notes' }));
  expect(screen.getByRole('button', { name: 'Projects' }).closest('li')).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
  expect(screen.getByRole('button', { name: 'Selected' }).closest('li')).toHaveAttribute('aria-selected', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Collapse all folders' }));
  expect(screen.queryByRole('button', { name: 'Selected' })).not.toBeInTheDocument();
});

it('hides only the root habit and template folders from Files', () => {
  render(<Explorer />);
  const visible = screen.getAllByTestId('tree-folder').map((node) => node.dataset.path);
  expect(visible).not.toContain('Habits');
  expect(visible).not.toContain('Templates');
  expect(visible).toContain('Notes/Templates');
});

it('creates a named folder inline and retains the draft after a collision', async () => {
  const user = userEvent.setup();
  const create = vi.fn().mockRejectedValueOnce(new Error('Already exists')).mockResolvedValueOnce(undefined);
  render(<Explorer onCreateFolder={create} />);
  const button = screen.getByRole('button', { name: 'New folder' });
  await user.click(button);
  const input = screen.getByRole('textbox', { name: 'Folder name' });
  expect(input).toHaveFocus();
  expect(input).toHaveValue('Untitled folder');
  expect((input as HTMLInputElement).selectionEnd).toBe('Untitled folder'.length);
  await user.keyboard('Projects');
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('alert')).toHaveTextContent('Already exists');
  expect(input).toHaveValue('Projects');
  await user.clear(input); await user.type(input, 'Memo');
  await user.click(screen.getByRole('button', { name: 'Create folder' }));
  expect(create.mock.calls).toEqual([['Notes/Projects'], ['Notes/Memo']]);
  expect(screen.queryByRole('textbox', { name: 'Folder name' })).not.toBeInTheDocument();
  expect(button).toHaveFocus();
  await user.click(button); await user.keyboard('{Escape}');
  expect(create).toHaveBeenCalledTimes(2);
});

it('accepts a drag from this explorer and ignores foreign and same-folder drops', () => {
  const move = vi.fn();
  render(<Explorer onMoveNote={move} />);
  const data = new Map<string, string>();
  const transfer = { get types() { return [...data.keys()]; }, setData: (type: string, value: string) => data.set(type, value), getData: (type: string) => data.get(type) };
  const source = screen.getByRole('button', { name: 'Selected' });
  const target = screen.getByRole('button', { name: 'Reading' });
  fireEvent.drop(target, { dataTransfer: transfer });
  fireEvent.dragStart(source, { dataTransfer: transfer });
  fireEvent.drop(screen.getByRole('button', { name: 'Projects' }), { dataTransfer: transfer });
  expect(move).not.toHaveBeenCalled();
  fireEvent.dragOver(target, { dataTransfer: transfer });
  expect(target).toHaveClass('is-drop-target');
  fireEvent.drop(target, { dataTransfer: transfer });
  expect(move).toHaveBeenCalledExactlyOnceWith('Notes/Projects/Selected.md', 'Reading');
  expect(target).not.toHaveClass('is-drop-target');
  fireEvent.dragStart(source, { dataTransfer: transfer });
  fireEvent.drop(screen.getByTestId('tree-root-drop'), { dataTransfer: transfer });
  expect(move).toHaveBeenLastCalledWith('Notes/Projects/Selected.md', '');
});

it('distinguishes plugin destinations from notes and keeps modified clicks and tab selection', () => {
  const open = vi.fn();
  const props = { vaultName: 'Test', tree, isFolderOpen: () => false, onToggleFolder: noop, onCollapseFolders: noop,
    onOpenNote: noop, onHome: noop, onNewNote: noop, onOpenFolder: noop, onSettings: noop, onGraph: noop, onCalendar: open,
    onLibrary: noop, onQuests: noop, onStatistics: noop, onHabits: noop, onNoteMenu: noop };
  const { rerender } = render(<Sidebar {...props} plugins={{ ...ALL_PLUGINS, library: false }} currentView="calendar" />);
  const launcher = within(screen.getByRole('region', { name: 'Pinned tools' }));
  const calendar = launcher.getByRole('button', { name: 'Calendar', current: 'page' });
  expect(launcher.queryByRole('button', { name: 'Library' })).toBeNull();
  fireEvent.click(calendar, { metaKey: true });
  fireEvent.click(calendar);
  expect(open.mock.calls).toEqual([[true], [false]]);
  expect(screen.queryByRole('region', { name: 'Plugins' })).toBeNull();
  rerender(<Sidebar {...props} plugins={{ ...ALL_PLUGINS, habits: false, periodic: false }} />);
  expect(screen.getByTestId('tree-root-drop')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Habits' }).closest('li')).toHaveAttribute('role', 'treeitem');
  expect(screen.getByRole('button', { name: 'Templates' })).toBeVisible();
  rerender(<Sidebar {...props} currentView="summaries" />);
  expect(launcher.getByRole('button', { name: 'Statistics', current: 'page' })).toBeVisible();
  rerender(<Sidebar {...props} currentView="settings" />);
  expect(launcher.queryByRole('button', { current: 'page' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Settings', current: 'page' })).toBeVisible();
});

it('offers scoped search for the selected folder and removes the command when Search is disabled', () => {
  const search = vi.fn();
  const { rerender } = render(<Explorer onSearchFiles={search} />);
  const folder = screen.getByRole('button', { name: 'Projects' });
  fireEvent.contextMenu(folder);
  const item = screen.getByRole('menuitem', { name: 'Search in folder…' });
  expect(screen.getByRole('menuitem', { name: 'New note…' })).toHaveFocus();
  fireEvent.click(item);
  expect(search).toHaveBeenCalledExactlyOnceWith('Notes/Projects');
  expect(screen.queryByRole('menu')).toBeNull();
  rerender(<Explorer onSearchFiles={search} plugins={{ ...ALL_PLUGINS, search: false }} />);
  fireEvent.contextMenu(folder);
  expect(screen.queryByRole('menuitem', { name: 'Search in folder…' })).toBeNull();
  expect(screen.getByRole('menuitem', { name: 'New note…' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Search vault' })).toBeNull();
});

it('targets the right-clicked folder for creation and restores focus to its row', async () => {
  const user = userEvent.setup();
  const create = vi.fn().mockResolvedValue(undefined);
  const note = vi.fn(), base = vi.fn();
  render(<Explorer onCreateFolder={create} onNewNote={note} onNewBase={base} />);
  const reading = screen.getByRole('button', { name: 'Reading' });
  fireEvent.contextMenu(reading, { clientX: 40, clientY: 80 });
  const menu = within(screen.getByRole('menu', { name: 'Reading' }));
  expect(menu.getByRole('menuitem', { name: 'New note…' })).toHaveFocus();
  expect(reading).toHaveAttribute('data-open', 'false');
  await user.keyboard('{Enter}');
  expect(note).toHaveBeenCalledExactlyOnceWith('Reading');

  const projects = screen.getByRole('button', { name: 'Projects' });
  fireEvent.contextMenu(projects);
  await user.click(screen.getByRole('menuitem', { name: 'New base…' }));
  expect(base).toHaveBeenCalledExactlyOnceWith('Notes/Projects');

  fireEvent.contextMenu(reading);
  await user.click(screen.getByRole('menuitem', { name: 'New folder…' }));
  const name = screen.getByRole('textbox', { name: 'Folder name' });
  expect(reading).toHaveAttribute('data-open', 'true');
  expect(name).toHaveFocus();
  await user.keyboard('Archive{Enter}');
  expect(create).toHaveBeenCalledExactlyOnceWith('Reading/Archive');
  expect(reading).toHaveFocus();
});

it('offers folder search, clipboard and Finder actions with keyboard dismissal and failure recovery', async () => {
  const user = userEvent.setup();
  const search = vi.fn();
  const reveal = vi.fn().mockRejectedValueOnce(new Error('Folder missing')).mockResolvedValueOnce(undefined);
  render(<Explorer onSearchFiles={search} onRevealInFinder={reveal} />);
  const folder = screen.getByRole('button', { name: 'Projects' });
  folder.focus();
  await user.keyboard('{Shift>}{F10}{/Shift}');
  await user.keyboard('{ArrowDown}{Enter}');
  expect(search).toHaveBeenCalledExactlyOnceWith('Notes/Projects');
  fireEvent.contextMenu(folder);
  await user.click(screen.getByRole('menuitem', { name: 'Copy relative path' }));
  expect(await navigator.clipboard.readText()).toBe('Notes/Projects');
  expect(await screen.findByRole('status')).toHaveTextContent('Folder path copied.');

  fireEvent.contextMenu(folder);
  await user.keyboard('{End}{Enter}');
  expect(await screen.findByRole('alert')).toHaveTextContent('Folder missing');
  expect(reveal).toHaveBeenLastCalledWith('Notes/Projects');
  fireEvent.contextMenu(folder);
  await user.keyboard('{End}{Enter}');
  expect(reveal).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  fireEvent.contextMenu(folder);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  expect(folder).toHaveFocus();
});
