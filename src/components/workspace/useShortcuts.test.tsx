import { useLayoutEffect } from 'react';
import { DEFAULT_FILE_KEYS, FILE_COMMANDS } from './fileShortcuts';

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { onMenu, type MenuItemId } from '../../lib/api';
import { useShortcuts, type ShortcutActions } from './useShortcuts';

vi.mock('../../lib/api', () => ({ onMenu: vi.fn() }));
let menu: (item: MenuItemId) => void;
const stop = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(onMenu).mockImplementation((handler) => { menu = handler; return Promise.resolve(stop); });
});
function actions(): ShortcutActions {
  return {
    newFolder: vi.fn(), revealCurrent: vi.fn(), showExplorer: vi.fn(), recentFiles: vi.fn(), searchFiles: vi.fn(),
    newTab: vi.fn(), closeTab: vi.fn(), closeOthers: vi.fn(), editNote: vi.fn(), toggleLeftSidebar: vi.fn(), toggleRightSidebar: vi.fn(), collapseFolders: vi.fn(),
    newNote: vi.fn(), neighborhood: vi.fn(), settings: vi.fn(), home: vi.fn(), library: vi.fn(), today: vi.fn(), back: vi.fn(), forward: vi.fn(), cycle: vi.fn(), showTab: vi.fn(),
  };
}
const command = (key: string, options: KeyboardEventInit = {}) => fireEvent.keyDown(window, { key, metaKey: true, ...options });

describe('workspace shortcuts', () => {
  it('keeps keyboard commands working if the native menu listener is unavailable', async () => {
    const callbacks = actions();
    vi.mocked(onMenu).mockRejectedValueOnce(new Error('Menu events unavailable'));
    renderHook(() => useShortcuts(callbacks));
    await act(async () => { await Promise.resolve(); });
    command('7'); command('t');
    expect(callbacks.toggleLeftSidebar).toHaveBeenCalledOnce();
    expect(callbacks.newTab).toHaveBeenCalledOnce();
  });

  it('closes other tabs via the exact chord or native menu and opens editing with Command E', () => {
    const callbacks = actions();
    renderHook(() => useShortcuts(callbacks));
    command('o', { metaKey: false, ctrlKey: true });
    command('o', { metaKey: false, ctrlKey: true, shiftKey: true });
    command('e');
    expect(callbacks.closeOthers).toHaveBeenCalledOnce();
    expect(callbacks.editNote).toHaveBeenCalledOnce();
    act(() => menu('close-other-tabs'));
    expect(callbacks.closeOthers).toHaveBeenCalledTimes(2);
  });

  it('reserves Command 7 and 9 for sidebars, Control 3 for folders, and keeps all tabs reachable', () => {
    const act = actions();
    renderHook(() => useShortcuts(act));
    command('7'); expect(command('8')).toBe(true); command('9'); command('3', { metaKey: false, ctrlKey: true });
    expect(act.toggleLeftSidebar).toHaveBeenCalledOnce();
    expect(act.toggleRightSidebar).toHaveBeenCalledOnce();
    expect(act.collapseFolders).toHaveBeenCalledOnce();
    expect(act.showTab).not.toHaveBeenCalled();
    command('3'); command('7', { altKey: true }); command('9', { altKey: true });
    expect(act.showTab).toHaveBeenNthCalledWith(1, 2);
    expect(act.showTab).toHaveBeenNthCalledWith(2, 6);
    expect(act.showTab).toHaveBeenNthCalledWith(3, Infinity);
    command('b', { altKey: true });
    expect(act.toggleRightSidebar).toHaveBeenCalledTimes(2);
  });

  it('opens useful destinations and a new-note form with exact modifiers, including Cyrillic layouts', () => {
    const act = actions();
    renderHook(() => useShortcuts(act));
    command('т', { code: 'KeyN' }); command('б', { code: 'Comma' });
    command('р', { code: 'KeyH', shiftKey: true });
    command('д', { code: 'KeyL', shiftKey: true });
    command('в', { code: 'KeyD', shiftKey: true });
    for (const name of ['newNote', 'settings', 'home', 'library', 'today'] as const) expect(act[name]).toHaveBeenCalledOnce();
    command('n', { shiftKey: true }); command('7', { ctrlKey: true }); command('3', { metaKey: false, ctrlKey: true, shiftKey: true });
    expect(act.newNote).toHaveBeenCalledOnce();
    expect(act.neighborhood).toHaveBeenCalledOnce();
    expect(act.toggleLeftSidebar).not.toHaveBeenCalled();
    expect(act.collapseFolders).not.toHaveBeenCalled();
  });

  it('preserves editing keys, consumed events, composition and repeat while allowing sidebar keys in fields', () => {
    const act = actions();
    renderHook(() => useShortcuts(act));
    render(<><input aria-label="Title" /><div contentEditable suppressContentEditableWarning><span>Editor</span></div></>);
    expect(fireEvent.keyDown(screen.getByRole('textbox'), { key: '[', metaKey: true })).toBe(true);
    expect(fireEvent.keyDown(screen.getByText('Editor'), { key: ']', metaKey: true })).toBe(true);
    expect(act.back).not.toHaveBeenCalled(); expect(act.forward).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('textbox'), { key: '7', metaKey: true });
    command('7', { repeat: true }); command('7', { isComposing: true });
    const handled = new KeyboardEvent('keydown', { key: '7', metaKey: true, cancelable: true });
    handled.preventDefault(); window.dispatchEvent(handled);
    expect(act.toggleLeftSidebar).toHaveBeenCalledOnce();
    command('['); command(']');
    expect(act.back).toHaveBeenCalledOnce(); expect(act.forward).toHaveBeenCalledOnce();
  });

  it('blocks keyboard and native menu navigation during a modal and before a vault is ready', () => {
    const act = actions();
    const hook = renderHook(({ enabled }) => useShortcuts(act, enabled), { initialProps: { enabled: false } });
    command('n'); menu('new-note');
    expect(act.newNote).not.toHaveBeenCalled();
    hook.rerender({ enabled: true });
    const dialog = render(<div role="dialog" aria-modal="true">Draft</div>);
    expect(command('w')).toBe(false);
    command('7'); expect(command('8')).toBe(true); command('9'); command('n'); command('Tab', { metaKey: false, ctrlKey: true });
    menu('left-sidebar'); menu('right-sidebar'); menu('today');
    for (const callback of Object.values(act)) expect(callback).not.toHaveBeenCalled();
    dialog.unmount();
    command('7'); menu('today');
    expect(act.toggleLeftSidebar).toHaveBeenCalledOnce(); expect(act.today).toHaveBeenCalledOnce();
  });

  it('routes native menu commands, uses current callbacks, and cleans up listeners', async () => {
    const first = actions(); const next = actions();
    const hook = renderHook(({ callbacks }) => useShortcuts(callbacks), { initialProps: { callbacks: first } });
    await act(async () => {});
    hook.rerender({ callbacks: next });
    for (const id of ['left-sidebar', 'right-sidebar', 'collapse-folders', 'new-note', 'settings', 'home', 'library', 'today', 'new-tab', 'close-tab'] as const) menu(id);
    for (const callback of Object.values(first)) expect(callback).not.toHaveBeenCalled();
    expect(next.closeTab).toHaveBeenCalledOnce(); expect(next.collapseFolders).toHaveBeenCalledOnce();
    expect(next.newNote).toHaveBeenCalledOnce(); expect(next.settings).toHaveBeenCalledOnce();
    hook.unmount();
    command('w');
    expect(next.closeTab).toHaveBeenCalledOnce(); expect(stop).toHaveBeenCalledOnce();
  });

  it('retains tab cycling and releases a menu subscription that resolves after unmount', async () => {
    const act = actions();
    let resolve!: (stop: () => void) => void;
    vi.mocked(onMenu).mockImplementation(() => new Promise((done) => { resolve = done; }));
    const hook = renderHook(() => useShortcuts(act));
    command('Tab', { ctrlKey: true, metaKey: false });
    command('Tab', { ctrlKey: true, metaKey: false, shiftKey: true });
    command('{', { shiftKey: true }); command('}', { shiftKey: true });
    expect(vi.mocked(act.cycle).mock.calls).toEqual([[1], [-1], [-1], [1]]);
    hook.unmount(); resolve(stop);
    await Promise.resolve();
    expect(stop).toHaveBeenCalledOnce();
  });
});

it('dispatches the configured file shortcuts, keeps the two defaults, and routes all five menu items', () => {
  const callbacks = actions();
  renderHook(() => useShortcuts(callbacks, true, {
    ...DEFAULT_FILE_KEYS, newFolder: ['⇧⌘N'], recentFiles: ['⌘O'], showExplorer: ['⇧⌘E'],
  }));
  for (const key of ['n', 'r', 'e', 'f']) command(key, { shiftKey: true });
  command('щ', { code: 'KeyO' });
  for (const name of ['new-folder', 'recent-files', 'reveal-current', 'show-explorer', 'search-files'] as const) menu(name);
  for (const { id } of FILE_COMMANDS) expect(callbacks[id]).toHaveBeenCalledTimes(2);
});

it('uses a newly displayed binding before passive effects run', () => {
  const callbacks = actions();
  const changed = { ...DEFAULT_FILE_KEYS, recentFiles: ['⌘O'] };
  const { rerender } = renderHook(({ keys }) => {
    useShortcuts(callbacks, true, keys);
    useLayoutEffect(() => { if (keys === changed) command('o'); }, [keys]);
  }, { initialProps: { keys: DEFAULT_FILE_KEYS } });
  rerender({ keys: changed });
  expect(callbacks.recentFiles).toHaveBeenCalledOnce();
});

it('dispatches inlineSynthesis on Shift+Cmd+K without claiming plain Cmd+K', () => {
  const callbacks = { ...actions(), inlineSynthesis: vi.fn() };
  renderHook(() => useShortcuts(callbacks));
  command('k');
  expect(callbacks.inlineSynthesis).not.toHaveBeenCalled();
  command('k', { shiftKey: true });
  expect(callbacks.inlineSynthesis).toHaveBeenCalledOnce();
});

it('suppresses workspace commands and native menu events while recording a hotkey filter and recovers afterward', async () => {
  const callbacks = actions();
  renderHook(() => useShortcuts(callbacks));
  await act(async () => { await Promise.resolve(); });

  const pill = render(
    <button type="button" data-recording-shortcut="true">
      Press hotkey…
    </button>,
  );

  command('n');
  command('7');
  act(() => menu('new-note'));
  act(() => menu('today'));
  expect(callbacks.newNote).not.toHaveBeenCalled();
  expect(callbacks.toggleLeftSidebar).not.toHaveBeenCalled();
  expect(callbacks.today).not.toHaveBeenCalled();

  pill.unmount();

  command('n');
  act(() => menu('today'));
  expect(callbacks.newNote).toHaveBeenCalledOnce();
  expect(callbacks.today).toHaveBeenCalledOnce();
});
