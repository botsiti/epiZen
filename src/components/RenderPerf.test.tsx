import { Profiler, useCallback, useMemo, useRef, useState } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { readNote } from '../lib/api';
import { day } from '../lib/dates';
import { setSummary } from '../lib/edits';
import { builtInPeriodicText } from '../lib/periodic';
import { NoteMarkdown } from './NoteMarkdown';
import { NoteView } from './NoteView';
import { fireEvent } from '@testing-library/react';
import { linkResolver } from '../lib/links';
import { buildTree, countFolders, countTreeFolders } from '../lib/tree';
import { Calendar } from './Calendar';
import { HoverNoteHost, type HoverNoteHostHandle } from './hover/HoverNoteHost';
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

it('causes 0 wasted NotebookNavigator and NoteView re-renders across hover open/close, Calendar month navigation, and unrelated App state updates', async () => {
  const count = 2_000;
  const baseMs = Date.UTC(2026, 11, 26, 12, 0, 0);
  const files: VaultFile[] = [];
  const navMeta = new Map<string, NoteNavMeta>();
  const texts = new Map<string, string>();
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
    if (i < 5) texts.set(path, `# Note ${i}\n\nBody text ${i}.\n`);
  }
  vi.mocked(readNote).mockImplementation((path) => Promise.resolve(texts.get(path) ?? '# Fallback'));

  let harnessRenders = 0;
  let sidebarCommits = 0;
  let sidebarActualMs = 0;
  let noteViewCommits = 0;
  let noteViewActualMs = 0;
  let hostCommits = 0;
  const noop = () => undefined;
  const noopAsync = () => Promise.resolve(undefined);
  const alwaysClosed = () => false;
  const emptyTree = [] as ReturnType<typeof buildTree>;
  const emptyTargets = [] as never[];
  const readNoteLinks = vi.fn(() => ({ linkTargets: emptyTargets }));
  const recentFiles: readonly string[] = [];
  const folders = ['Notes'];
  const prefs = { ...DEFAULT_NAVIGATOR_PREFERENCES, mode: 'dual' as const, calendarDockedOpen: true };
  const resolveLink = linkResolver(files);
  const calendarHas = () => false;
  const recoveryFor = () => undefined;

  function AppLikeHarness() {
    harnessRenders += 1;
    const [unrelatedTick, setUnrelatedTick] = useState(0);
    const hoverRef = useRef<HoverNoteHostHandle>(null);

    const calendarEl = useMemo(
      () => (
        <Calendar
          has={calendarHas}
          onOpen={noop}
          onOpenCalendar={noop}
        />
      ),
      [],
    );

    const navigatorProps = useMemo(
      () => ({
        files,
        folders,
        navMeta,
        recentFiles,
        todayIso: '2026-12-26',
        timeZone: 'UTC',
        resolveLink,
        prefs,
        effectiveMode: 'dual' as const,
        onChangePrefs: noop,
        onChangeMode: noop,
        onResizeSidebar: noop,
        onResetSidebarWidth: noop,
        onNudgeSidebarWidth: noop,
      }),
      [],
    );

    return (
      <div>
        <button type="button" data-testid="unrelated-bump" onClick={() => setUnrelatedTick((n) => n + 1)}>
          Tick {unrelatedTick}
        </button>
        <button type="button" data-testid="trigger-hover-peek" data-hover-note="Notes/Note-1.md" onClick={() => hoverRef.current?.openFromKeyboard()}>
          Peek Note 1
        </button>
        <button type="button" data-testid="close-hover-peek" onClick={() => void hoverRef.current?.closeAll({ restoreFocus: false })}>
          Close Peek
        </button>
        <Profiler id="sidebar-nav" onRender={(_id, _phase, actualDuration) => { sidebarCommits += 1; sidebarActualMs += actualDuration; }}>
          <Sidebar
            vaultName="Scale Vault"
            tree={emptyTree}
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
            calendar={calendarEl}
            navigator={navigatorProps}
          />
        </Profiler>
        <Profiler id="note-view" onRender={(_id, _phase, actualDuration) => { noteViewCommits += 1; noteViewActualMs += actualDuration; }}>
          <NoteView
            path="Notes/Note-0.md"
            known={texts.get('Notes/Note-0.md')}
            files={files}
            texts={texts}
            editing={false}
            onEditingChange={noop}
            onRename={noop}
            onSaved={noop}
            onUnsaved={noop}
            linkTargets={emptyTargets}
            onOpenLink={noop}
            onOpenNote={noop}
            onOpenPeriod={noop}
            onQuestToggle={noop}
            onQuestProgress={noop}
            onQuestChange={noopAsync}
            onStartTimer={noop}
            onTaskChanged={noop}
            onDeleteDailyTask={noopAsync}
          />
        </Profiler>
        <Profiler id="hover-host" onRender={() => { hostCommits += 1; }}>
          <HoverNoteHost
            ref={hoverRef}
            enabled
            vaultRoot="/vault"
            files={files}
            frontNote="Notes/Note-0.md"
            resolveVaultLink={resolveLink}
            texts={texts}
            readNoteLinks={readNoteLinks}
            recoveryTabIdForPath={recoveryFor}
            onFocusRecoveryTab={noop}
            onSaved={noop}
            onUnsaved={noop}
            onOpenLink={noop}
            onPromote={noop}
            onOpenImage={noop}
          />
        </Profiler>
      </div>
    );
  }

  expect((Sidebar as unknown as { $$typeof?: symbol }).$$typeof).toBe(Symbol.for('react.memo'));
  expect((NoteView as unknown as { $$typeof?: symbol }).$$typeof).toBe(Symbol.for('react.memo'));
  expect((Calendar as unknown as { $$typeof?: symbol }).$$typeof).toBe(Symbol.for('react.memo'));
  expect((HoverNoteHost as unknown as { $$typeof?: symbol }).$$typeof).toBe(Symbol.for('react.memo'));

  render(<AppLikeHarness />);
  await waitFor(() => expect(screen.getByTestId('note')).toHaveTextContent('Body text 0.'));

  // 1. 10 unrelated parent state updates -> 100% React.memo bailout on Sidebar/NotebookNavigator and NoteView!
  const sbMsBefore = sidebarActualMs;
  const nvMsBefore = noteViewActualMs;
  for (let i = 0; i < 10; i += 1) {
    fireEvent.click(screen.getByTestId('unrelated-bump'));
  }
  expect(screen.getByTestId('unrelated-bump')).toHaveTextContent('Tick 10');
  expect(sidebarActualMs - sbMsBefore).toBeLessThan(process.env.CI ? 5 : 1);
  expect(noteViewActualMs - nvMsBefore).toBeLessThan(process.env.CI ? 5 : 1);

  const harnessAfterTicks = harnessRenders;
  const nvBase = noteViewCommits;
  const hostBase = hostCommits;

  // 2. Clicking < / > in Calendar navigates months locally -> updates ONLY docked Calendar, 0 re-renders of parent/NoteView!
  const beforeMonth = screen.getByTestId('calendar-month').textContent;
  fireEvent.click(screen.getByTestId('calendar-prev'));
  fireEvent.click(screen.getByTestId('calendar-prev'));
  fireEvent.click(screen.getByTestId('calendar-next'));
  expect(screen.getByTestId('calendar-month').textContent).not.toBe(beforeMonth);
  expect(harnessRenders).toBe(harnessAfterTicks);
  expect(noteViewCommits).toBe(nvBase);
  const sbAfterCalendar = sidebarCommits;

  // 3. Opening and closing HoverNotePopover via HoverNoteHost -> re-renders ONLY HoverNoteHost, 0 re-renders of parent/Sidebar/NoteView!
  expect(readNoteLinks).not.toHaveBeenCalled();
  const trigger = screen.getByTestId('trigger-hover-peek');
  trigger.focus();
  fireEvent.click(trigger);
  await waitFor(() => expect(document.querySelector('[data-hover-popover-depth]')).toBeTruthy());
  expect(hostCommits).toBeGreaterThan(hostBase);
  expect(readNoteLinks).toHaveBeenCalled();
  expect(harnessRenders).toBe(harnessAfterTicks);
  expect(sidebarCommits).toBe(sbAfterCalendar);
  expect(noteViewCommits).toBe(nvBase);

  fireEvent.click(screen.getByTestId('close-hover-peek'));
  await waitFor(() => expect(document.querySelector('[data-hover-popover-depth]')).toBeNull());
  expect(harnessRenders).toBe(harnessAfterTicks);
  expect(sidebarCommits).toBe(sbAfterCalendar);
  expect(noteViewCommits).toBe(nvBase);

  // 4. countTreeFolders matches countFolders(buildTree(...)) identically so hidden classic buildTree can be skipped safely.
  const folderFiles: VaultFile[] = [
    { path: 'A/B/One.md', kind: 'note' },
    { path: 'A/OnlyImg/pic.png', kind: 'image' },
    { path: 'Root.md', kind: 'note' },
  ];
  const emptyFolders = ['A/B', 'A/OnlyImg', 'Empty/Nested'];
  expect(countTreeFolders(folderFiles, emptyFolders)).toBe(countFolders(buildTree(folderFiles, emptyFolders)));
  expect(countTreeFolders(folderFiles, emptyFolders, 'A/OnlyImg/pic.png')).toBe(
    countFolders(buildTree(folderFiles, emptyFolders, 'A/OnlyImg/pic.png')),
  );
});
