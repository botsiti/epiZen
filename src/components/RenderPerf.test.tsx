import { Profiler, useCallback, useState } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { readNote } from '../lib/api';
import { day } from '../lib/dates';
import { setSummary } from '../lib/edits';
import { builtInPeriodicText } from '../lib/periodic';
import { NoteMarkdown } from './NoteMarkdown';
import { NoteView } from './NoteView';
import { Sidebar } from './Sidebar';
import { DEFAULT_NAVIGATOR_PREFERENCES } from '../lib/navigator/preferences';
import type { NoteNavMeta, VaultFile } from '../lib/api';
import { TimerProvider, useTimerController, useTimerFocusSession, type TimerDeps } from './calendar/useTimer';
import { DayPage } from './periodic/DayPage';
import type { PeriodicActions, PeriodicSpec } from './periodic/types';

vi.mock('../lib/api', () => ({ readNote: vi.fn(), writeNote: vi.fn(), readImage: vi.fn(() => Promise.resolve(new ArrayBuffer(0))) }));

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('causes 0 NoteMarkdown and Sidebar commits on 30-second timer heartbeats while still persisting recovery state', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 7, 14, 10, 0, 0));

  const save = vi.fn(() => Promise.resolve());
  const write = vi.fn(() => Promise.resolve());
  const chime = vi.fn();
  let markdownCommits = 0;
  let sidebarCommits = 0;
  const noop = () => undefined;
  const alwaysClosed = () => false;
  const files = [{ path: 'Note.md', kind: 'note' as const }];
  const tree = [{ kind: 'note' as const, path: 'Note.md', name: 'Note' }];

  function Harness() {
    const deps: TimerDeps = { save, write, chime };
    const controller = useTimerController(deps, undefined, true, true);
    const session = useTimerFocusSession(controller, '/vault', true);
    const startOne = useCallback(() => {
      controller.start(
        { vault: '/vault', day: '2026-08-14', path: 'day.md', line: 5, label: 'Code' },
        'pomodoro',
        25,
      );
    }, [controller]);

    return (
      <TimerProvider controller={controller}>
        <button type="button" onClick={startOne}>Start</button>
        <span data-testid="session-id">{session?.id ?? 'none'}</span>
        <Profiler id="sidebar" onRender={() => { sidebarCommits += 1; }}>
          <Sidebar
            vaultName="Vault"
            tree={tree}
            isFolderOpen={alwaysClosed}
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
            onHabits={noop}
            onStatistics={noop}
            onNoteMenu={noop}
          />
        </Profiler>
        <Profiler id="markdown" onRender={() => { markdownCommits += 1; }}>
          <NoteMarkdown path="Note.md" body="# Heading\n\nSome prose." files={files} onOpenLink={noop} />
        </Profiler>
      </TimerProvider>
    );
  }

  render(<Harness />);
  act(() => { screen.getByRole('button', { name: 'Start' }).click(); });
  expect(screen.getByTestId('session-id').textContent).not.toBe('none');

  const mdAfterStart = markdownCommits;
  const sbAfterStart = sidebarCommits;
  const savesAfterStart = save.mock.calls.length;

  // Advance 90 seconds (3 full 30-second heartbeats): heartbeat persists to settings, 0 React commits!
  await act(async () => { await vi.advanceTimersByTimeAsync(91_000); });
  expect(save.mock.calls.length).toBeGreaterThanOrEqual(savesAfterStart + 3);
  expect(markdownCommits).toBe(mdAfterStart);
  expect(sidebarCommits).toBe(sbAfterStart);
});

it('keeps DayPage Tabs ResizeObserver stable and avoids Sidebar commits during Summary typing', async () => {
  const user = userEvent.setup();
  let observeCalls = 0;
  let disconnectCalls = 0;
  const OriginalRO = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class MockRO {
    observe() { observeCalls += 1; }
    unobserve() {}
    disconnect() { disconnectCalls += 1; }
  };

  try {
    const date = day(2026, 7, 14);
    const initial = builtInPeriodicText('day', date);
    const noop = () => undefined;
    const isFolderOpen = vi.fn(() => false);
    const tree = [{ kind: 'folder' as const, path: 'Calendar', name: 'Calendar', children: [{ kind: 'note' as const, path: 'day.md', name: 'day' }] }];
    const spec: PeriodicSpec = {
      period: 'day',
      date,
      dayOf: (d) => ({ date: d }),
      weekOf: () => ({}),
      exists: () => true,
      scales: {},
      media: new Map(),
      categories: ['code'],
      quests: [],
      art: () => undefined,
    };

    function Harness() {
      const [text, setText] = useState(initial);
      const onSetSummary = useCallback((summary: string) => {
        setText((prev) => setSummary(prev, summary));
        return Promise.resolve(undefined);
      }, []);
      const actions = useState<PeriodicActions>(() => ({
        onOpenPeriod: noop,
        onOpenNote: noop,
        onEdit: noop,
        onToggle: noop,
        onSetProperty: () => Promise.resolve(undefined),
        onAddTask: noop,
        onToggleSubtask: noop,
        onAddSubtask: () => Promise.resolve(undefined),
        onEditSubtask: () => Promise.resolve(undefined),
        onDeleteSubtask: () => Promise.resolve(undefined),
        onSetSummary,
        onSetMinutes: noop,
        onEditTask: () => Promise.reject(new Error('unused')),
        onEditBlock: () => Promise.reject(new Error('unused')),
        onDeleteBlock: () => Promise.reject(new Error('unused')),
        onDeleteTask: () => Promise.resolve(),
        onFocus: noop,
        onAddRecord: noop,
        onUpdateRecord: noop,
        onDeleteRecord: noop,
        onQuestToggle: noop,
        onQuestProgress: noop,
        onQuestChange: () => Promise.resolve(undefined),
        onAddQuest: () => Promise.resolve(undefined),
        onSetSection: () => Promise.resolve(undefined),
        onRecoverWeek: noop,
        onSetMonthlySection: () => Promise.resolve(undefined),
        onRecoverMonthlySection: noop,
        onImportExpensePhoto: () => Promise.resolve(''),
        onRecordLanguageActivity: () => Promise.resolve(undefined),
      }))[0];

      return (
        <>
          <Sidebar
              vaultName="Vault"
              tree={tree}
              isFolderOpen={isFolderOpen}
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
              onHabits={noop}
              onStatistics={noop}
            onNoteMenu={noop}
            />
          <DayPage spec={spec} path="day.md" text={text} actions={actions} />
        </>
      );
    }

    render(<Harness />);
    const initialObserve = observeCalls;
    const initialDisconnect = disconnectCalls;
    const initialFolderChecks = isFolderOpen.mock.calls.length;
    expect(initialFolderChecks).toBeGreaterThan(0);

    await user.click(screen.getByTestId('summary'));
    const field = screen.getByTestId('summary-field');
    await user.clear(field);
    await user.type(field, 'Fast calm day.');
    await user.tab();

    await waitFor(() => expect(screen.getByTestId('summary')).toHaveTextContent('Fast calm day.'));
    expect(observeCalls).toBe(initialObserve);
    expect(disconnectCalls).toBe(initialDisconnect);
    expect(isFolderOpen.mock.calls.length).toBe(initialFolderChecks);
  } finally {
    globalThis.ResizeObserver = OriginalRO;
  }
});

it('paints NoteView immediately from known text on tab switch (0ms, no null flash) while reconciling disk edits in background', async () => {
  let resolveDisk!: (value: string) => void;
  vi.mocked(readNote).mockImplementation(() => new Promise<string>((resolve) => { resolveDisk = resolve; }));
  const onSaved = vi.fn();

  render(
    <NoteView
      path="Ideas.md"
      known={'# Instant paint\n\nVisible immediately.'}
      files={[]}
      editing={false}
      onEditingChange={vi.fn()}
      onRename={vi.fn()}
      onSaved={onSaved}
      onUnsaved={vi.fn()}
      linkTargets={[]}
      onOpenLink={vi.fn()}
      onOpenNote={vi.fn()}
      onOpenPeriod={vi.fn()}
      onQuestToggle={vi.fn()}
      onQuestProgress={vi.fn()}
      onQuestChange={vi.fn(() => Promise.resolve(undefined))}
      onStartTimer={vi.fn()}
      onTaskChanged={vi.fn()}
      onDeleteDailyTask={vi.fn()}
    />,
  );

  // Synchronously visible BEFORE readNote resolves!
  expect(screen.getByTestId('note')).toHaveTextContent('Visible immediately.');

  // Background disk read reconciles external edits cleanly.
  await waitFor(() => expect(readNote).toHaveBeenCalledOnce());
  act(() => { resolveDisk('# Instant paint\n\nUpdated externally in Obsidian.'); });
  await waitFor(() => expect(screen.getByTestId('note')).toHaveTextContent('Updated externally in Obsidian.'));
  expect(onSaved).toHaveBeenCalledWith('Ideas.md', '# Instant paint\n\nUpdated externally in Obsidian.');
});

it('mounts at most 32 NoteCard DOM nodes while browsing 10,000 notes in Notebook Navigator', () => {
  const count = 10_000;
  const baseMs = Date.UTC(2026, 11, 26, 12, 0, 0);
  const files: VaultFile[] = [];
  const navMeta = new Map<string, NoteNavMeta>();
  for (let i = 0; i < count; i += 1) {
    const path = `Notes/Note-${i}.md`;
    const ms = baseMs - i * 60_000;
    files.push({ path, kind: 'note', created: ms, modified: ms, size: 80 });
    navMeta.set(path, {
      path,
      modified: ms,
      size: 80,
      excerpt: `Excerpt for note ${i}`,
      tags: ['scale'],
      fmTagCount: 1,
      props: [],
      tasksTotal: 0,
      tasksOpen: 0,
    });
  }
  const noop = () => undefined;

  render(
    <Sidebar
      vaultName="Scale Vault"
      tree={[]}
      isFolderOpen={() => false}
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
        folders: ['Notes'],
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
      }}
    />,
  );

  const mountedCards = screen.getAllByTestId('nav-note-card');
  expect(mountedCards.length).toBeGreaterThan(0);
  expect(mountedCards.length).toBeLessThanOrEqual(32);
});
