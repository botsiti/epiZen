import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useRef, useState } from 'react';
import type { NoteNavMeta, VaultFile } from '../../lib/api';
import { extractNoteNavMeta } from '../../lib/navigator/extractMeta';
import { DEFAULT_NAVIGATOR_PREFERENCES } from '../../lib/navigator/preferences';
import type { NavigatorPreferences } from '../../lib/navigator/types';
import { buildTree } from '../../lib/tree';
import { Sidebar, type SidebarCommands } from '../Sidebar';
import type { NotePeekRequest } from './NotebookNavigator';

vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return {
    ...actual,
    readImage: vi.fn(() => Promise.resolve(new ArrayBuffer(0))),
  };
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

function buildLargeFixture(count: number) {
  const baseMs = Date.UTC(2026, 11, 26, 14, 0, 0);
  const files: VaultFile[] = [];
  const navMeta = new Map<string, NoteNavMeta>();
  for (let i = 0; i < count; i += 1) {
    const folder = i % 2 === 0 ? 'Projects/Alpha' : 'Notes';
    const path = `${folder}/Item-${String(i).padStart(3, '0')}.md`;
    const ms = baseMs - i * 60_000;
    const text = `---\ntitle: Title ${i}\ncreatedAt: ${i === 0 ? '2026-12-26T14:00:00Z' : '2026-12-20T10:00:00Z'}\ntags: [work/sub, focus]\n---\nBody line for note ${i}.\n`;
    const file: VaultFile = { path, kind: 'note', created: ms, modified: ms, size: text.length };
    files.push(file);
    navMeta.set(path, extractNoteNavMeta(path, text, file));
  }
  const folders = ['Notes', 'Projects', 'Projects/Alpha'];
  const tree = buildTree(files, folders);
  return { files, folders, navMeta, tree };
}

describe('Notebook Navigator spatial keyboard navigation, guarded actions, and hover/calendar seams', () => {
  it('traverses Filter -> Navigation -> List -> Editor, retains focus across virtual End/Home jumps, and routes F2 / ⌘⌫ through guarded note actions', async () => {
    const { files, folders, navMeta, tree } = buildLargeFixture(120);
    const onOpenNote = vi.fn();
    const onSelectNoteAction = vi.fn();
    const onFocusEditor = vi.fn();
    const onOpenPeriodicDay = vi.fn();

    function Harness() {
      const ref = useRef<SidebarCommands>(null);
      const [prefs, setPrefs] = useState<NavigatorPreferences>({
        ...DEFAULT_NAVIGATOR_PREFERENCES,
        mode: 'dual',
        shortcuts: [{ kind: 'tag', tag: 'work' }],
        expandedFolders: ['Projects'],
      });
      const noop = () => undefined;

      return (
        <>
          <button type="button" onClick={() => ref.current?.filterNavigatorByDate?.('2026-12-26')}>
            Browse Day
          </button>
          <Sidebar
            ref={ref}
            vaultName="Keyboard Vault"
            tree={tree}
            selected="Projects/Alpha/Item-000.md"
            isFolderOpen={() => true}
            onToggleFolder={noop}
            onCollapseFolders={noop}
            onOpenNote={onOpenNote}
            onHome={noop}
            onNewNote={noop}
            onOpenFolder={noop}
            onSettings={noop}
            onGraph={noop}
            onCalendar={noop}
            onLibrary={noop}
            onQuests={noop}
            onStatistics={noop}
            onNoteMenu={noop}
            navigator={{
              files,
              folders,
              navMeta,
              recentFiles: ['Projects/Alpha/Item-000.md'],
              todayIso: '2026-12-26',
              timeZone: 'UTC',
              prefs,
              effectiveMode: 'dual',
              onChangePrefs: setPrefs,
              onChangeMode: (mode) => setPrefs((p) => ({ ...p, mode })),
              onResizeSidebar: noop,
              onResetSidebarWidth: noop,
              onNudgeSidebarWidth: noop,
              onOpenPeriodicDay,
              onSelectNoteAction,
              onFocusEditor,
            }}
          />
        </>
      );
    }

    render(<Harness />);

    const list = screen.getByTestId('nav-list-pane');
    const firstCard = screen.getAllByTestId('nav-note-card')[0]!;
    firstCard.focus();
    expect(firstCard).toHaveFocus();

    // ArrowDown moves selection to second card
    fireEvent.keyDown(list, { key: 'ArrowDown' });
    expect(screen.getAllByTestId('nav-note-card')[1]).toHaveFocus();

    // End jumps across virtual window to last item (Item-119) and retains focus once mounted
    fireEvent.keyDown(list, { key: 'End' });
    const lastCard = await screen.findByText('Item-119');
    expect(lastCard.closest('[data-testid="nav-note-card"]')).toHaveFocus();

    // F2 triggers guarded rename action; ⌘+Backspace triggers guarded delete action
    fireEvent.keyDown(list, { key: 'F2' });
    expect(onSelectNoteAction).toHaveBeenLastCalledWith('Notes/Item-119.md', 'rename');

    fireEvent.keyDown(list, { key: 'Backspace', metaKey: true });
    expect(onSelectNoteAction).toHaveBeenLastCalledWith('Notes/Item-119.md', 'delete');

    // Enter opens note and focuses editor; ⌘+Enter opens in new tab without stealing focus
    fireEvent.keyDown(list, { key: 'Enter', metaKey: true });
    expect(onOpenNote).toHaveBeenLastCalledWith('Notes/Item-119.md', true);
    expect(onFocusEditor).not.toHaveBeenCalled();

    fireEvent.keyDown(list, { key: 'Enter' });
    expect(onOpenNote).toHaveBeenLastCalledWith('Notes/Item-119.md', false);
    expect(onFocusEditor).toHaveBeenCalledTimes(1);

    // ArrowRight moves focus to Editor; ArrowLeft moves focus to Navigation Pane
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    expect(onFocusEditor).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(list, { key: 'ArrowLeft' });
    const allScope = screen.getByTestId('nav-scope-all');
    await act(async () => { await new Promise((r) => requestAnimationFrame(r)); });
    expect(allScope).toHaveFocus();

    // Backspace on shortcut row removes the shortcut cleanly
    const shortcutRow = screen.getByTestId('nav-shortcut-row');
    shortcutRow.focus();
    fireEvent.keyDown(screen.getByTestId('nav-navigation-pane'), { key: 'Backspace' });
    expect(screen.queryByTestId('nav-shortcut-row')).toBeNull();

    // Date group header click opens Today's Periodic Note
    fireEvent.keyDown(list, { key: 'Home' });
    const dailyBtn = await screen.findByTestId('nav-group-day-2026-12-26');
    fireEvent.click(dailyBtn);
    expect(onOpenPeriodicDay).toHaveBeenCalledWith('2026-12-26');

    // Calendar Day Creations handoff (`filterNavigatorByDate`) sets @c:YYYY-MM-DD filter
    fireEvent.click(screen.getByRole('button', { name: 'Browse Day' }));
    expect(screen.getByTestId('nav-filter-input')).toHaveValue('@c:2026-12-26');
    expect(screen.getAllByTestId('nav-note-card')).toHaveLength(1);
    expect(screen.getByTestId('nav-note-card')).toHaveAttribute('data-path', 'Projects/Alpha/Item-000.md');

    // Escape in filter input clears query first, then closes filter bar
    const filterInput = screen.getByTestId('nav-filter-input');
    fireEvent.keyDown(filterInput, { key: 'Escape' });
    expect(filterInput).toHaveValue('');
    fireEvent.keyDown(filterInput, { key: 'Escape' });
    expect(screen.queryByTestId('nav-filter-bar')).toBeNull();
  });

  it('triggers ⌘+Hover peek request after 220ms dwell and cancels immediately on mousedown or mouseleave', () => {
    vi.useFakeTimers();
    const { files, folders, navMeta, tree } = buildLargeFixture(4);
    const onPeek = vi.fn<(req: NotePeekRequest) => void>();
    const noop = () => undefined;

    render(
      <Sidebar
        vaultName="Peek Vault"
        tree={tree}
        isFolderOpen={() => true}
        onToggleFolder={noop}
        onCollapseFolders={noop}
        onOpenNote={noop}
        onHome={noop}
        onNewNote={noop}
        onOpenFolder={noop}
        onSettings={noop}
        onGraph={noop}
        onCalendar={noop}
        onLibrary={noop}
        onQuests={noop}
        onStatistics={noop}
        onNoteMenu={noop}
        navigator={{
          files,
          folders,
          navMeta,
          recentFiles: [],
          todayIso: '2026-12-26',
          timeZone: 'UTC',
          prefs: { ...DEFAULT_NAVIGATOR_PREFERENCES, mode: 'dual' },
          effectiveMode: 'dual',
          onChangePrefs: noop,
          onChangeMode: noop,
          onResizeSidebar: noop,
          onResetSidebarWidth: noop,
          onNudgeSidebarWidth: noop,
          onNotePeekRequest: onPeek,
        }}
      />,
    );

    const card = screen.getAllByTestId('nav-note-card')[0]!;
    // Plain hover without Meta does NOT trigger peek
    fireEvent.mouseEnter(card, { metaKey: false });
    act(() => { vi.advanceTimersByTime(300); });
    expect(onPeek).not.toHaveBeenCalled();

    // Holding Meta while hovered triggers after 220ms
    fireEvent.keyDown(window, { key: 'Meta' });
    act(() => { vi.advanceTimersByTime(219); });
    expect(onPeek).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(2); });
    expect(onPeek).toHaveBeenCalledTimes(1);
    expect(onPeek.mock.calls[0]![0]).toMatchObject({
      path: 'Projects/Alpha/Item-000.md',
      source: 'navigator-card',
    });

    // mousedown cancels pending dwell so ⌘+Click opens cleanly without popping peek
    fireEvent.mouseLeave(card);
    fireEvent.mouseEnter(card, { metaKey: true });
    act(() => { vi.advanceTimersByTime(100); });
    fireEvent.mouseDown(card);
    act(() => { vi.advanceTimersByTime(250); });
    expect(onPeek).toHaveBeenCalledTimes(1);
  });
});
