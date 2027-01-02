import { EditorView } from '@codemirror/view';
import { emit } from '@tauri-apps/api/event';
import { startCommand, type PanelView, type TrayCommand } from './lib/tray';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from './App';
import type { CalendarAccess, CalendarEvent, NoteEdit, Settings } from './lib/api';
import { builtInPeriodicText, DEFAULT_PERIODIC } from './lib/periodic';
import { newHabit } from './lib/habits';
import { flushBeforeClose } from './lib/saving';
import { encodeSnapshotFrame } from './lib/snapshotFrame';

const root = '/fixture/calendar';
const previous = '2026-11-25.md';
const target = 'Calendar/2026/days 2026/26.11.2026.md';
const command = (key: string, shiftKey = false) => fireEvent.keyDown(window, { key, metaKey: true, shiftKey });

interface CalendarMock {
  events: () => CalendarEvent[];
  access?: () => CalendarAccess;
  requestAccess?: () => CalendarAccess;
  openSettings?: (accounts?: boolean) => void;
  dailyCalendarImport?: { calendars: { id: string; name: string; category: string | null; recurringOnly?: boolean }[]; excluded: string[] };
}

function workspace(extraNotes: [string, string][] = [], focus = false, calendar?: CalendarMock, calendarTimeZone?: string, language = false, autoCreateDaily?: boolean) {
  const notes = new Map([
    [previous, builtInPeriodicText('day', new Date(2026, 10, 25)) + 'Searchable journal passage.\n'],
    ['Notes/Projects/Idea.md', 'A distinct line from the notebook.'],
    ...extraNotes,
  ]);
  for (const [name, id] of [['Walk', 'walking-habit'], ['Meditate', 'meditation-habit']]) {
    const habit = newHabit(name!, '2026-01-01', id!);
    notes.set(habit.path, habit.text);
  }
  const settings: Settings = { calendarTimeZone, leftSidebarOpen: false, vaults: { [root]: { complete: true, periodic: DEFAULT_PERIODIC, ...(autoCreateDaily !== undefined ? { autoCreateDaily } : {}), ...(calendar?.dailyCalendarImport ? { dailyCalendarImport: calendar.dailyCalendarImport } : {}), recognition: { preferred: { 'day:2026-11-25': previous } }, plugins: { language, periodic: true, habits: true, cbt: true, timer: focus || !!calendarTimeZone, calendar: !!calendar } } } };
  if (focus) {
    const now = Date.now();
    settings.timer = { prefs: { mode: 'stopwatch', minutes: 25, rest: 367 }, pending: [], session: {
      id: 'focus', startedAt: now, heartbeat: now, stretchStartedAt: now, segmentStartedAt: now, accumulated: 0, mode: 'stopwatch',
      task: { path: previous, vault: root, day: '2026-11-25', line: 0, label: 'Plan' },
    } };
  }
  let panel: PanelView | undefined;
  let snapshotReads = 0;
  const closeNow = vi.fn();
  const updateSettings = vi.fn<(patch: Settings) => Settings | Promise<Settings>>((patch) => structuredClone(Object.assign(settings, patch)));
  mockIPC((command, args) => {
    const { path, text, expected, patch } = args as { path: string; text: string; expected: string; patch: Settings };
    switch (command) {
      case 'project_catalog': return { revision: 0, projects: [] };
      case 'tray_publish': panel = (args as { status: { panel?: PanelView } }).status.panel; return;
      case 'vault_status': return { state: 'open', root, name: 'Test', dailyNaming: { folder: 'Calendar', format: 'YYYY/[days ]YYYY/DD.MM.YYYY' } };
      case 'read_vault_snapshot': snapshotReads += 1; return { files: [...notes.keys()].map((path) => ({ path, kind: 'note' })), folders: ['Notes', 'Notes/Projects'], notes: [...notes].map(([path, text]) => ({ path, text })) };
      case 'read_notes_batch': {
        const { paths = [], needles = [], alwaysInclude = [] } = args as { paths?: string[]; needles?: string[]; alwaysInclude?: string[] };
        const lowered = needles.filter(Boolean).map((n) => n.toLowerCase());
        const always = new Set(alwaysInclude);
        const candidates = lowered.length && !paths.length
          ? [...new Set([...notes.keys(), ...alwaysInclude])]
          : [...new Set([...paths, ...alwaysInclude])];
        return candidates.flatMap((notePath) => {
          const content = notes.get(notePath);
          if (content === undefined) return [];
          if (lowered.length && !always.has(notePath) && !lowered.some((needle) => content.toLowerCase().includes(needle))) return [];
          return [{ path: notePath, text: content }];
        });
      }
      case 'list_files': return [...notes.keys()].map((path) => ({ path, kind: 'note' }));
      case 'read_all_notes': return [...notes].map(([path, text]) => ({ path, text }));
      case 'list_folders': return ['Notes', 'Notes/Projects'];
      case 'calendar_access': return calendar?.access ? calendar.access() : 'allowed';
      case 'calendar_request_access': return calendar?.requestAccess ? calendar.requestAccess() : 'allowed';
      case 'calendar_open_settings': calendar?.openSettings?.((args as { accounts?: boolean }).accounts); return;
      case 'calendar_list': return [{ id: 'sport', source: 'Apple', title: 'Sport', writable: false, color: '#66aa77', default: false }];
      case 'calendar_import_events': {
        expect((args as { calendarIds: string[] }).calendarIds).toEqual(['sport']);
        return calendar!.events();
      }
      case 'list_wallpapers': return [];
      case 'get_settings': return structuredClone(settings);
      case 'update_settings': return updateSettings(patch);
      case 'close_now': return closeNow();
      case 'read_note': return notes.get(path);
      case 'rename_note': {
        const { destination, edits } = args as { destination: string; edits: NoteEdit[] };
        if (notes.has(destination) || notes.get(path) !== expected) throw new Error('Move conflict');
        for (const edit of edits) if (notes.get(edit.path) !== edit.expected) throw new Error('Backlink conflict');
        for (const edit of edits) notes.set(edit.path, edit.text);
        notes.set(destination, notes.get(path)!); notes.delete(path);
        return;
      }
      case 'create_note':
        if (notes.has(path)) throw new Error('already exists');
        notes.set(path, text); return;
      case 'write_note_scoped':
      case 'write_note':
        if (expected !== notes.get(path)) throw new Error('changed on disk');
        notes.set(path, text); return;
    }
  }, { shouldMockEvents: true });
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn();
  const user = userEvent.setup();
  render(<App />);
  return { notes, settings, user, updateSettings, closeNow, panel: () => panel, snapshotReads: () => snapshotReads };
}

afterEach(async () => {
  await act(async () => { cleanup(); await Promise.resolve(); });
  clearMocks();
});

it('keeps the daily task and break prompt in sync with a menu bar Pomodoro', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const now = Date.parse('2026-11-25T21:15:00Z');
    vi.setSystemTime(now);
    const text = '- [ ] #daily/code — Plan [minutes::0]';
    const daily = builtInPeriodicText('day', new Date(2026, 10, 26)).replace('### Tasks', '### Tasks\n' + text);
    const { notes, user, panel } = workspace([[target, daily]], false, undefined, 'Europe/Moscow');
    const before = new Map(notes);
    await screen.findByTestId('markdown-home');
    const tray = async (payload: TrayCommand) => act(async () => {
      await emit('epizen://tray-command', { ...payload, scope: root });
    });
    await waitFor(() => expect(panel()?.tasks[0]?.label).toBe('Plan'));
    const view = panel()!;
    await tray(startCommand(view.day, view.tasks[0]!, { mode: 'pomodoro', minutes: 25 }));
    await waitFor(() => expect(panel()?.tasks[0]?.current).toBe(true));
    await tray({ kind: 'open', destination: 'daily-note' });
    await user.click(await screen.findByRole('tab', { name: 'Tasks' }));
    expect(await screen.findByTestId('task-focus-time')).toHaveTextContent('25:00');
    expect(screen.queryByTestId('task-quick-focus')).toBeNull();
    vi.setSystemTime(now + 60_000);
    await tray({ kind: 'pause' });
    expect(screen.getByTestId('task-focus-time')).toHaveTextContent('Paused 24:00');
    await tray({ kind: 'resume' });
    expect(notes).toEqual(before);
    vi.setSystemTime(now + 25 * 60_000);
    await act(async () => { await emit('epizen://timer-due'); });
    expect(await screen.findByTestId('break-toast')).toHaveTextContent('Pomodoro complete');
    await waitFor(() => expect(notes.get(target)).toContain('Plan [minutes::25]'));
    before.set(target, notes.get(target)!);
    await tray({ kind: 'skip-break' });
    expect(await screen.findByTestId('task-focus-time')).toHaveTextContent('25:00');
    expect(screen.queryByTestId('break-toast')).toBeNull();
    await tray({ kind: 'stop' });
    expect(screen.getByTestId('task-quick-focus')).toBeInTheDocument();
    expect(notes).toEqual(before);
    await user.click(screen.getByRole('tab', { name: 'Overview' }));
  } finally { vi.useRealTimers(); }
});

it('pauses, resumes and finishes the running round from the Daily Note task row, in step with the menu bar', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const now = Date.parse('2026-11-25T21:15:00Z');
    vi.setSystemTime(now);
    const text = '- [ ] #daily/code — Plan [minutes::0]';
    const daily = builtInPeriodicText('day', new Date(2026, 10, 26)).replace('### Tasks', '### Tasks\n' + text);
    const { notes, user, panel } = workspace([[target, daily]], false, undefined, 'Europe/Moscow');
    await screen.findByTestId('markdown-home');
    const tray = async (payload: TrayCommand) => act(async () => {
      await emit('epizen://tray-command', { ...payload, scope: root });
    });
    await waitFor(() => expect(panel()?.tasks[0]?.label).toBe('Plan'));
    const view = panel()!;
    await tray(startCommand(view.day, view.tasks[0]!, { mode: 'stopwatch' }));
    await waitFor(() => expect(panel()?.tasks[0]?.current).toBe(true));
    await tray({ kind: 'open', destination: 'daily-note' });
    await user.click(await screen.findByRole('tab', { name: 'Tasks' }));

    vi.setSystemTime(now + 10 * 60_000);
    await user.click(await screen.findByRole('button', { name: 'Pause focus on Plan' }));
    await waitFor(() => expect(panel()?.session?.pausedAt).toBe(now + 10 * 60_000));
    expect(screen.getByTestId('task-focus-time')).toHaveTextContent('Paused 10:00');
    // The menu bar resumes it, and the row follows.
    await tray({ kind: 'resume' });
    expect(await screen.findByRole('button', { name: 'Pause focus on Plan' })).toBeInTheDocument();
    await tray({ kind: 'pause' });
    await user.click(await screen.findByRole('button', { name: 'Resume focus on Plan' }));
    await waitFor(() => expect(panel()?.session?.pausedAt).toBeUndefined());

    vi.setSystemTime(now + 20 * 60_000);
    await user.click(screen.getByRole('tab', { name: 'Overview' }));
    await user.click(await screen.findByRole('button', { name: 'Finish focus on Plan and log the time' }));
    await waitFor(() => expect(notes.get(target)).toContain('Plan [minutes::20]\n    - 00:15–00:35'));
    await waitFor(() => expect(panel()?.session).toBeUndefined());
    expect(screen.queryByTestId('task-focus')).toBeNull();
    expect(screen.getByTestId('dash-task')).not.toBeChecked();
  } finally { vi.useRealTimers(); }
});

it('starts and logs focus against the calendar day when its date differs from the Mac', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const start = Date.parse('2026-11-25T21:15:00Z');
    vi.setSystemTime(start);
    const daily = (day: number) => builtInPeriodicText('day', new Date(2026, 10, day))
      .replace('### Tasks', '### Tasks\n- [ ] #daily/code — Plan [minutes::0]');
    const { notes, settings, user } = workspace([[previous, daily(25)], [target, daily(26)]], false, undefined, 'Europe/Moscow');
    const before = new Map(notes);
    await screen.findByTestId('markdown-home');
    command(',');
    await user.click(await screen.findByTestId('settings-nav-timer'));
    await user.click(await screen.findByTestId('timer-start'));
    await user.click(await screen.findByTestId('pick-task'));
    await user.click(screen.getByTestId('timer-mode-stopwatch'));
    await user.click(screen.getByTestId('timer-go'));
    await waitFor(() => expect(settings.timer).toMatchObject({ session: { task: { path: target, day: '2026-11-26' } } }));
    vi.setSystemTime(start + 5 * 60_000);
    await user.click(screen.getByTestId('timer-stop'));
    await waitFor(() => expect(notes.get(target)).toContain('Plan [minutes::5]\n    - 00:15–00:20'));
    before.set(target, notes.get(target)!);
    expect(notes).toEqual(before);
  } finally { vi.useRealTimers(); }
});

it('opens an old ISO note by content, creates its next day in Calendar, and keeps CBT intact after a habit click', async () => {
  const { notes, user } = workspace([], false, undefined, undefined, false, false);
  const before = new Map(notes);
  await screen.findByTestId('markdown-home');
  command('f', true);
  const search = await screen.findByRole('searchbox', { name: 'Search in all files' });
  expect(search).toHaveFocus();
  await user.type(search, 'content:"Searchable journal passage"{Enter}');
  await waitFor(() => expect(screen.getByTestId('periodic')).toHaveAttribute('data-path', previous));
  await user.click(screen.getByTestId('nav-next'));
  await waitFor(() => expect(screen.getByTestId('periodic')).toHaveAttribute('data-path', target));
  await user.click(screen.getByRole('tab', { name: 'Habits' }));
  const labels = () => screen.getAllByTestId('habit-pill').map((button) => button.dataset.habitId);
  const order = labels();
  const last = screen.getAllByTestId('habit-pill').at(-1)!;
  await user.click(last);
  await waitFor(() => expect(last).toHaveAttribute('aria-pressed', 'true'));
  expect(labels()).toEqual(order);
  await user.click(screen.getByRole('tab', { name: 'CBT' }));
  expect(screen.queryByText(/\[habit::/)).not.toBeInTheDocument();
  expect(notes.get(target)!.indexOf('[!habits]')).toBeLessThan(notes.get(target)!.indexOf('### stream of consc'));
  expect([...notes].filter(([path]) => path !== target)).toEqual([...before]);
});

it('reveals a nested search result and assigns, executes and removes a recent-files shortcut', async () => {
  const { settings, user } = workspace();
  await screen.findByTestId('markdown-home');
  command('f', true);
  await user.type(await screen.findByRole('searchbox'), 'content:"distinct line"{Enter}');
  await screen.findByTestId('note-title');
  expect(screen.queryByRole('tree')).toBeNull();
  command('r', true);
  expect(await screen.findByRole('button', { name: 'Idea' })).toHaveFocus();
  command(',');
  await user.click(await screen.findByTestId('settings-nav-hotkeys'));
  const add = screen.getByRole('button', { name: 'Add shortcut for Open recent files' });
  await user.click(add);
  fireEvent.keyDown(add, { key: 'f', shiftKey: true, metaKey: true });
  expect(screen.getByRole('alert')).toHaveTextContent('assigned to Search in all files');
  fireEvent.keyDown(add, { key: 'o', metaKey: true });
  const remove = await screen.findByRole('button', { name: 'Remove ⌘O from Open recent files' });
  expect(settings.fileKeys).toMatchObject({ recentFiles: ['⌘O'] });
  command('o');
  const dialog = await screen.findByRole('dialog', { name: 'Open recent files' });
  expect(within(dialog).getByRole('button', { name: 'Notes/Projects/Idea.md' })).toBeVisible();
  await user.keyboard('{Escape}');
  await user.click(remove);
  await waitFor(() => expect(settings.fileKeys).toMatchObject({ recentFiles: [] }));
  command('o');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('checks habits in the open copy of a duplicated day and refuses a replaced legacy checkbox', async () => {
  const copy = 'Calendar/2026/days 2026/25.11.2026.md';
  const original = builtInPeriodicText('day', new Date(2026, 10, 25)).replace('done:', 'done: 82')
    + '\n> [!habits]- Habits\n> - [ ] Stretch\n';
  const { notes, user } = workspace([[copy, original]]);
  const preferred = notes.get(previous);
  const home = within(await screen.findByTestId('markdown-home'));
  await user.click(home.getByRole('button', { name: /25\.11\.2026/ }));
  await user.click(await screen.findByRole('tab', { name: 'Habits' }));
  await user.click(screen.getByRole('button', { name: 'Stretch' }));
  await waitFor(() => expect(notes.get(copy)).toBe(original.replace('[ ] Stretch', '[x] Stretch')));
  await user.click(screen.getByRole('button', { name: 'Walk' }));
  await waitFor(() => expect(notes.get(copy)).toContain('[x] Walk'));
  expect(notes.get(previous)).toBe(preferred);
  const outside = notes.get(copy)!.replace('[x] Stretch', '[x] Different habit');
  notes.set(copy, outside);
  await user.click(screen.getByRole('button', { name: 'Stretch' }));
  await screen.findByText(/That checkbox changed/);
  expect(notes.get(copy)).toBe(outside);
});

it('moves a focused note from the folder picker and opens manual creation in its new folder', async () => {
  const { user, notes, settings } = workspace([['Index.md', '[today](2026-11-25.md)']], true);
  // This day is both the preferred daily note and a pinned Navigator item.
  Object.assign((settings.vaults as Record<string, object>)[root]!, {
    navigator: { pinnedNotes: [previous], shortcuts: [{ kind: 'note', path: previous }] },
  });
  await screen.findByTestId('markdown-home');
  command('f', true);
  await user.type(await screen.findByRole('searchbox'), 'content:"Searchable journal passage"{Enter}');
  await screen.findByTestId('periodic');
  command('r', true);
  const row = await screen.findByRole('button', { name: '2026-11-25' });
  fireEvent.contextMenu(row);
  await user.click(await screen.findByRole('menuitem', { name: 'Move to folder…' }));
  const picker = within(await screen.findByRole('dialog'));
  await user.type(picker.getByRole('searchbox'), 'projects{Enter}');
  const moved = 'Notes/Projects/' + previous;
  await waitFor(() => expect(notes.has(moved)).toBe(true));
  await waitFor(() => expect(settings.timer).toMatchObject({ session: { id: 'focus', task: { path: moved } } }));
  expect(notes.has(previous)).toBe(false);
  expect(notes.get('Index.md')).toBe('[today](Notes/Projects/2026-11-25.md)');
  await waitFor(() => expect(settings.vaults).toMatchObject({ [root]: {
    recognition: { preferred: { 'day:2026-11-25': moved } },
    navigator: { pinnedNotes: [moved], shortcuts: [{ kind: 'note', path: moved }] },
  } }));
  command('n');
  await waitFor(() => expect(screen.getByTestId('new-note-folder')).toHaveValue('Notes/Projects'));
});

it('saves calendar import choices in plugin settings and retries a failed read into the new note once', async () => {
  const start = +new Date(2026, 10, 26, 10);
  const events = vi.fn<() => CalendarEvent[]>().mockImplementationOnce(() => { throw new Error('Calendar offline'); }).mockReturnValue([
    { id: 'weekly', calendar: 'sport', title: 'sport', notes: 'Morning swim', start, end: start + 3600000, recurring: true, allDay: false, writable: false },
    { id: 'skip', calendar: 'sport', title: 'routine', start, end: start + 600000, recurring: true, allDay: false, writable: false },
  ]);
  const { notes, user, settings } = workspace([], false, { events }, undefined, false, false);
  const original = new Map(notes);
  await screen.findByTestId('markdown-home');
  command(',');
  await user.click(await screen.findByTestId('settings-nav-calendar'));
  await user.click(await screen.findByRole('checkbox', { name: 'Import from Apple · Sport' }));
  await user.click(screen.getByRole('checkbox', { name: 'Repeating events only in Apple · Sport' }));
  await user.click(screen.getByText('Exclude categories'));
  await user.click(screen.getByRole('checkbox', { name: 'Exclude routine' }));
  await waitFor(() => expect(settings.vaults).toMatchObject({ [root]: { dailyCalendarImport: { calendars: [{ id: 'sport', category: 'sport' }], excluded: ['routine'] } } }));
  command('f', true);
  await user.type(await screen.findByRole('searchbox', { name: 'Search in all files' }), 'content:"Searchable journal passage"{Enter}');
  await waitFor(() => expect(screen.getByTestId('periodic')).toHaveAttribute('data-path', previous));
  expect(events).not.toHaveBeenCalled();
  await user.click(screen.getByTestId('nav-next'));
  await waitFor(() => expect(screen.getByTestId('periodic')).toHaveAttribute('data-path', target));
  expect(events).toHaveBeenCalledOnce();
  expect(notes.get(target)).not.toContain('Morning swim');
  await user.click(screen.getByRole('button', { name: 'Retry import' }));
  await waitFor(() => expect(notes.get(target)).toContain('- [ ] #daily/sport — Morning swim'));
  await user.click(screen.getByTestId('nav-prev'));
  await waitFor(() => expect(screen.getByTestId('periodic')).toHaveAttribute('data-path', previous));
  await user.click(screen.getByTestId('nav-next'));
  await waitFor(() => expect(screen.getByTestId('periodic')).toHaveAttribute('data-path', target));
  expect(events).toHaveBeenCalledTimes(2);
  expect(notes.get(target)!.split('Morning swim')).toHaveLength(2);
  expect(notes.get(target)).not.toContain('#daily/routine');
  expect([...notes].filter(([path]) => path !== target)).toEqual([...original]);
  const tomorrow = +new Date(2026, 10, 27, 10);
  events.mockReturnValueOnce([{ id: 'weekly', calendar: 'sport', title: 'sport', notes: 'Morning swim',
    start: tomorrow, end: tomorrow + 3600000, recurring: true, allDay: false, writable: false }]);
  await user.click(screen.getByTestId('nav-next'));
  const nextPath = target.replace('26.11.', '27.11.');
  await waitFor(() => expect(screen.getByTestId('periodic')).toHaveAttribute('data-path', nextPath));
  expect(notes.get(nextPath)).toContain('- [ ] #daily/sport — Morning swim');
  expect(events).toHaveBeenCalledTimes(3);

});

it('opens ordinary notes in the chosen view and uses the saved editor mode behind the pencil/book toggle', async () => {
  const path = 'Notes/Projects/Idea.md';
  const { user, settings, notes } = workspace([[path, '<u>A distinct line</u>']]);
  await screen.findByTestId('markdown-home');
  command(',');
  await user.click(await screen.findByTestId('settings-nav-editor'));
  const mode = screen.getByRole('combobox', { name: 'Default editing mode' });
  expect(mode).toHaveAttribute('data-value', 'live');
  await user.click(mode);
  await user.click(screen.getByRole('option', { name: 'Source mode' }));
  await user.click(screen.getByRole('combobox', { name: 'Default view for notes' }));
  await user.click(screen.getByRole('option', { name: 'Reading view' }));
  await waitFor(() => expect(settings.editor).toEqual({ defaultView: 'reading', editingMode: 'source' }));
  command('f', true);
  await user.type(await screen.findByRole('searchbox', { name: 'Search in all files' }), 'content:"distinct line"{Enter}');
  await user.click(await screen.findByRole('button', { name: 'Edit note' }));
  expect(await screen.findByTestId('note-editor')).toHaveAttribute('data-editing-mode', 'source');
  expect(screen.getByTestId('editor')).toHaveTextContent('<u>A distinct line</u>');
  expect(screen.queryByRole('combobox', { name: 'Editing mode' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Switch to reading mode' }));
  expect((await screen.findByTestId('note')).querySelector('u')).toHaveTextContent('A distinct line');
  expect(notes.get(path)).toBe('<u>A distinct line</u>');
});

it('opens a language study note as a rule card and still allows explicit Markdown editing', async () => {
  const path = 'English/Study Notes/Make vs Do.md';
  const text = '---\ntype: language-study-note\nlanguage: en\nconcept: Make vs Do\n---\n# Make vs Do\n';
  const { notes, user } = workspace([[path, text]], false, undefined, undefined, true);
  await screen.findByTestId('markdown-home');
  command('f', true);
  const search = await screen.findByRole('searchbox', { name: 'Search in all files' });
  await user.type(search, 'file:"Make vs Do.md"{Enter}');
  expect(await screen.findByTestId('study-note-page')).toBeVisible();
  command('e');
  expect(await screen.findByTestId('note-editor')).toBeVisible();
  expect(notes.get(path)).toBe(text);
});

it('shares reversible daily Routine visibility with Calendar without changing source import rules or Markdown', async () => {
  const { settings, user, notes } = workspace([], false, { events: () => [] }, undefined, false, false);
  const before = new Map(notes);
  await screen.findByTestId('markdown-home');
  command(',');
  await user.click(await screen.findByTestId('settings-nav-calendar'));
  await user.click(await screen.findByLabelText('Import from Apple · Sport'));
  await user.click(screen.getByTestId('settings-nav-periodic'));
  await user.click(await screen.findByLabelText('Hide routine from daily tasks'));
  const saved = (hidden: string[]) => expect(settings.vaults).toMatchObject({
    [root]: { dailyCalendarImport: { calendars: [{ id: 'sport', category: 'sport' }], calendarOnlyCategories: hidden } },
  });
  await waitFor(() => saved(['routine']));
  await user.click(screen.getByTestId('settings-nav-calendar'));
  await user.click(screen.getByText('Calendar-only categories'));
  expect(screen.getByLabelText('Calendar only for category routine')).toBeChecked();
  await user.click(screen.getByLabelText('Calendar only for category routine'));
  await waitFor(() => saved([]));
  await user.click(screen.getByTestId('settings-nav-periodic'));
  expect(screen.getByLabelText('Hide routine from daily tasks')).not.toBeChecked();
  expect(notes).toEqual(before);
});

it('preserves the live note and suspends Life shortcuts in Business with either sidebar state', async () => {
  const { user, notes } = workspace([], false, undefined, undefined, false, false);
  const previous = new Map(notes);
  await screen.findByTestId('markdown-home');
  await user.click(screen.getByTestId('workspace-business'));
  await screen.findByTestId('project-empty');
  command(',');
  expect(screen.queryByTestId('settings')).not.toBeInTheDocument();
  await user.click(screen.getByTestId('workspace-life'));
  command('f', true);
  await user.type(await screen.findByRole('searchbox', { name: 'Search in all files' }), 'content:"distinct line"{Enter}');
  const editor = await screen.findByTestId('note-editor');
  await user.click(screen.getByTestId('workspace-business'));
  await screen.findByTestId('project-empty');
  expect(editor.closest('.app')).toHaveAttribute('inert');
  command('w');
  await user.click(screen.getByTestId('workspace-life'));
  expect(screen.getByTestId('note-editor')).toBe(editor);
  expect(editor.closest('.app')).not.toHaveAttribute('inert');
  expect(notes).toEqual(previous);
});

it('includes enabled Language and Search in Commands with the explorer closed', async () => {
  const { user } = workspace([], false, undefined, undefined, true);
  await screen.findByTestId('markdown-home');
  command('p', true);
  const picker = await screen.findByRole('dialog', { name: 'Commands' });
  expect(within(picker).getByRole('textbox', { name: 'Find a command' })).toHaveFocus();
  expect(within(picker).getByRole('button', { name: 'Language' })).toBeVisible();
  await user.click(within(picker).getByRole('button', { name: 'Search' }));
  expect(await screen.findByRole('searchbox', { name: 'Search in all files' })).toHaveFocus();
});

it('opens toolbar and highlighter preferences directly from Commands', async () => {
  const { user } = workspace();
  await screen.findByTestId('markdown-home');
  command('p', true);
  const picker = await screen.findByRole('dialog', { name: 'Commands' });
  await user.click(within(picker).getByRole('button', { name: 'Editing toolbar' }));
  const settings = await screen.findByTestId('settings');
  expect(await within(settings).findByRole('button', { name: 'Always visible' })).toBeVisible();
  expect(within(settings).getByRole('button', { name: 'Color hotkeys →' })).toBeVisible();
});

it('applies incremental deltas for periodic note creation without triggering full read_vault_snapshot reloads', async () => {
  const { user, notes, snapshotReads } = workspace();
  await screen.findByTestId('markdown-home');
  expect(snapshotReads()).toBe(1);
  command('p', true);
  const picker = await screen.findByRole('dialog', { name: 'Commands' });
  expect(within(picker).getByRole('textbox', { name: 'Find a command' })).toHaveFocus();
  await user.click(within(picker).getByRole('button', { name: 'Periodic notes' }));
  await screen.findByTestId('periodic');
  expect(notes.size).toBeGreaterThan(4);
  expect(snapshotReads()).toBe(1);
});

it('paints immediately from two-phase bootstrap_workspace and hydrates remaining notes in the background', async () => {
  const notes = new Map([
    [previous, builtInPeriodicText('day', new Date(2026, 10, 25)) + 'Phase A active note.\n'],
    ['Notes/Deferred.md', 'Hydrated in phase B background pass.'],
  ]);
  const files = [...notes.keys()].map((path) => ({ path, kind: 'note' as const }));
  const settings: Settings = {
    leftSidebarOpen: false,
    workspaceByVault: { [root]: { vault: root, active: 0, tabs: [{ view: { kind: 'note', path: previous }, pinned: false }] } },
    vaults: { [root]: { complete: true, periodic: DEFAULT_PERIODIC, recognition: { preferred: { 'day:2026-11-25': previous } }, plugins: { periodic: true } } },
  };
  let resolveHydration!: (value: ArrayBuffer) => void;
  const hydrationPending = new Promise<ArrayBuffer>((resolve) => { resolveHydration = resolve; });

  mockIPC((cmd, args) => {
    switch (cmd) {
      case 'bootstrap_workspace':
        return encodeSnapshotFrame(
          { status: { state: 'open', root, name: 'Test' }, settings, files, folders: ['Notes'], hydrated: false },
          [{ path: previous, text: notes.get(previous)! }],
        );
      case 'read_vault_notes_binary':
        expect((args as { exclude: string[] }).exclude).toEqual([previous]);
        return hydrationPending;
      case 'read_note':
        return notes.get((args as { path: string }).path);
      case 'list_wallpapers': return [];
      case 'get_settings': return structuredClone(settings);
      case 'update_settings': return structuredClone(Object.assign(settings, (args as { patch: Settings }).patch));
      case 'tray_publish': return;
    }
  }, { shouldMockEvents: true });

  const user = userEvent.setup();
  render(<App />);

  // Phase A renders the active tab note immediately BEFORE Phase B finishes!
  expect(await screen.findByTestId('periodic')).toHaveAttribute('data-path', previous);

  // Now complete Phase B binary hydration and verify Deferred.md becomes searchable.
  await act(async () => {
    resolveHydration(encodeSnapshotFrame({}, [{ path: 'Notes/Deferred.md', text: notes.get('Notes/Deferred.md')! }]));
    await Promise.resolve();
  });

  command('f', true);
  await user.type(await screen.findByRole('searchbox', { name: 'Search in all files' }), 'content:"Hydrated in phase B"{Enter}');
  expect(await screen.findByTestId('note-editor')).toBeVisible();
});

it('auto-creates today-only daily note at launch without stealing tab/focus, respects deletion and toggle', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date(2026, 10, 26, 9, 30)); // 2026-11-26 local
    const { notes, user, settings } = workspace();
    // Active screen stays Home — auto-daily must NOT navigate away!
    await screen.findByTestId('markdown-home');
    await waitFor(() => expect(notes.has(target)).toBe(true));
    expect(screen.getByTestId('markdown-home')).toBeInTheDocument();
    // Zero past or future days created:
    expect(notes.has('Calendar/2026/days 2026/27.11.2026.md')).toBe(false);
    expect(notes.has('Calendar/2026/days 2026/24.11.2026.md')).toBe(false);

    // Deliberate deletion during the same open session is respected (no immediate recreation on focus/wake).
    notes.delete(target);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await emit('epizen://system-wake');
    });
    await Promise.resolve();
    expect(notes.has(target)).toBe(false);

    // Toggle setting OFF in Settings -> Periodic notes -> Daily
    command(',');
    await user.click(await screen.findByTestId('settings-nav-periodic'));
    const toggle = await screen.findByTestId('settings-auto-daily');
    expect(toggle).toBeChecked();
    await user.click(toggle);
    expect(toggle).not.toBeChecked();
    await waitFor(() => expect(settings.vaults).toMatchObject({ [root]: { autoCreateDaily: false } }));
  } finally {
    vi.useRealTimers();
  }
});

it('waits for late Phase B hydration before auto-creating so a YAML-recognized daily note is never duplicated', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date(2026, 10, 26, 10, 0)); // 2026-11-26 local
    const yamlPath = 'Calendar/2026/days 2026/Special Journal Entry.md';
    const yamlText = '---\ndate: 2026-11-26\n---\nAlready written today.\n';
    const created: string[] = [];
    let resolvePhaseB!: (value: ArrayBuffer) => void;
    const phaseB = new Promise<ArrayBuffer>((resolve) => { resolvePhaseB = resolve; });

    const files = [
      { path: 'Welcome.md', kind: 'note' },
      { path: yamlPath, kind: 'note' },
    ];
    const settings: Settings = {
      leftSidebarOpen: false,
      vaults: {
        [root]: {
          complete: true,
          periodic: DEFAULT_PERIODIC,
          plugins: { periodic: true },
        },
      },
    };
    mockIPC((cmd, args) => {
      const payload = args as { path?: string; text?: string };
      switch (cmd) {
        case 'bootstrap_workspace':
          return encodeSnapshotFrame(
            {
              status: { state: 'open', root, name: 'Test', dailyNaming: { folder: 'Calendar', format: 'YYYY/[days ]YYYY/DD.MM.YYYY' } },
              settings,
              files,
              folders: ['Calendar', 'Calendar/2026', 'Calendar/2026/days 2026'],
              hydrated: false,
            },
            [{ path: 'Welcome.md', text: '# Welcome\n' }],
          );
        case 'read_vault_notes_binary':
          return phaseB;
        case 'get_settings':
          return structuredClone(settings);
        case 'list_wallpapers':
          return [];
        case 'create_note':
          created.push(payload.path!);
          return;
      }
    }, { shouldMockEvents: true });
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.scrollTo = vi.fn();

    render(<App />);
    await screen.findByTestId('markdown-home');
    // Before Phase B resolves, auto-daily must NOT create a duplicate daily note!
    await new Promise((r) => setTimeout(r, 25));
    expect(created).toEqual([]);

    // Now Phase B delivers the YAML-recognized daily note.
    await act(async () => {
      resolvePhaseB(encodeSnapshotFrame({}, [{ path: yamlPath, text: yamlText }]));
      await Promise.resolve();
    });
    await new Promise((r) => setTimeout(r, 25));
    expect(created).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it('creates only the new current day after multi-day sleep on wake and retries transient failures on next signal', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date(2026, 10, 25, 22, 0)); // 2026-11-25 local (previous already exists!)
    let failNextCreate = true;
    const createdPaths: string[] = [];
    const notes = new Map([
      [previous, builtInPeriodicText('day', new Date(2026, 10, 25))],
    ]);
    const settings: Settings = {
      leftSidebarOpen: false,
      vaults: {
        [root]: {
          complete: true,
          periodic: DEFAULT_PERIODIC,
          recognition: { preferred: { 'day:2026-11-25': previous } },
          plugins: { periodic: true },
        },
      },
    };
    mockIPC((cmd, args) => {
      const { path, text } = args as { path: string; text: string };
      switch (cmd) {
        case 'vault_status':
          return { state: 'open', root, name: 'Test', dailyNaming: { folder: 'Calendar', format: 'YYYY/[days ]YYYY/DD.MM.YYYY' } };
        case 'read_vault_snapshot':
          return { files: [...notes.keys()].map((p) => ({ path: p, kind: 'note' })), folders: [], notes: [...notes].map(([p, t]) => ({ path: p, text: t })) };
        case 'list_wallpapers':
          return [];
        case 'get_settings':
          return structuredClone(settings);
        case 'create_note':
          if (failNextCreate) {
            failNextCreate = false;
            throw new Error('Temporary disk error');
          }
          createdPaths.push(path);
          notes.set(path, text);
          return;
      }
    }, { shouldMockEvents: true });
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.scrollTo = vi.fn();

    render(<App />);
    await screen.findByTestId('markdown-home');
    expect(createdPaths).toEqual([]);

    // Sleep 3 days forward (skipping Nov 26 & Nov 27 -> wake on Nov 28).
    vi.setSystemTime(new Date(2026, 10, 28, 8, 15));
    await act(async () => {
      await emit('epizen://system-wake');
    });
    // First attempt hits transient disk error — nothing created yet.
    await new Promise((r) => setTimeout(r, 20));
    expect(createdPaths).toEqual([]);

    // Next signal on the SAME date retries and succeeds, creating ONLY Nov 28 (never Nov 26/27/29).
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => expect(createdPaths).toEqual(['Calendar/2026/days 2026/28.11.2026.md']));
    expect(notes.has('Calendar/2026/days 2026/26.11.2026.md')).toBe(false);
    expect(notes.has('Calendar/2026/days 2026/27.11.2026.md')).toBe(false);
    expect(notes.has('Calendar/2026/days 2026/29.11.2026.md')).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});


it('shows one-click Allow calendars when access is unknown, imports today tasks on grant, and clears the banner', async () => {
  const start = +new Date(2026, 10, 26, 10);
  let status: CalendarAccess = 'unknown';
  const requestAccess = vi.fn<() => CalendarAccess>(() => {
    status = 'allowed';
    return status;
  });
  const openSettings = vi.fn();
  const events = vi.fn<() => CalendarEvent[]>(() => {
    if (status !== 'allowed') throw new Error('Allow calendar access in macOS or change the daily-note calendar selection.');
    return [{ id: 'weekly', calendar: 'sport', title: 'sport', notes: 'Morning swim', start, end: start + 3600000, recurring: true, allDay: false, writable: false }];
  });
  const { notes, user } = workspace([], false, {
    events,
    access: () => status,
    requestAccess,
    openSettings,
    dailyCalendarImport: { calendars: [{ id: 'sport', name: 'Apple · Sport', category: 'sport' }], excluded: [] },
  }, undefined, false, false);
  await screen.findByTestId('markdown-home');
  command('f', true);
  await user.type(await screen.findByRole('searchbox', { name: 'Search in all files' }), 'content:"Searchable journal passage"{Enter}');
  await waitFor(() => expect(screen.getByTestId('periodic')).toHaveAttribute('data-path', previous));
  await user.click(screen.getByTestId('nav-next'));
  await waitFor(() => expect(screen.getByTestId('periodic')).toHaveAttribute('data-path', target));

  const banner = await screen.findByTestId('calendar-import-banner');
  expect(banner).toHaveTextContent('Allow calendar access to show your calendars and import today’s tasks.');
  expect(banner).not.toHaveTextContent('daily-note calendar selection');
  expect(screen.queryByRole('button', { name: 'Retry import' })).not.toBeInTheDocument();

  await user.click(within(banner).getByRole('button', { name: 'Allow calendars' }));
  expect(requestAccess).toHaveBeenCalledOnce();
  expect(openSettings).not.toHaveBeenCalled();
  await waitFor(() => expect(notes.get(target)).toContain('- [ ] #daily/sport — Morning swim'));
  await waitFor(() => expect(screen.queryByTestId('calendar-import-banner')).not.toBeInTheDocument());
});

it('opens Calendar Settings when denied, auto-imports on window focus, and persists permission dismissal across days', async () => {
  const start = +new Date(2026, 10, 26, 10);
  let status: CalendarAccess = 'denied';
  const requestAccess = vi.fn<() => CalendarAccess>(() => status);
  const openSettings = vi.fn();
  const events = vi.fn<() => CalendarEvent[]>(() => {
    if (status !== 'allowed') throw new Error('Allow calendar access in macOS or change the daily-note calendar selection.');
    return [{ id: 'weekly', calendar: 'sport', title: 'sport', notes: 'Evening run', start, end: start + 3600000, recurring: true, allDay: false, writable: false }];
  });
  const { notes, settings, user } = workspace([], false, {
    events,
    access: () => status,
    requestAccess,
    openSettings,
    dailyCalendarImport: { calendars: [{ id: 'sport', name: 'Apple · Sport', category: 'sport' }], excluded: [] },
  }, undefined, false, false);
  await screen.findByTestId('markdown-home');
  command('f', true);
  await user.type(await screen.findByRole('searchbox', { name: 'Search in all files' }), 'content:"Searchable journal passage"{Enter}');
  await waitFor(() => expect(screen.getByTestId('periodic')).toHaveAttribute('data-path', previous));
  await user.click(screen.getByTestId('nav-next'));
  await waitFor(() => expect(screen.getByTestId('periodic')).toHaveAttribute('data-path', target));

  const banner = await screen.findByTestId('calendar-import-banner');
  expect(banner).toHaveTextContent('Calendar access is off in macOS.');
  await user.click(within(banner).getByRole('button', { name: 'Open Calendar Settings' }));
  expect(openSettings).toHaveBeenCalledWith(false);
  expect(requestAccess).not.toHaveBeenCalled();

  // Dismiss persists across subsequent daily notes.
  await user.click(within(banner).getByRole('button', { name: 'Dismiss' }));
  await waitFor(() => expect(screen.queryByTestId('calendar-import-banner')).not.toBeInTheDocument());
  await waitFor(() => expect(settings.calendarPermissionDismissed).toBe(true));

  await user.click(screen.getByTestId('nav-next'));
  const nextPath = target.replace('26.11.', '27.11.');
  await waitFor(() => expect(screen.getByTestId('periodic')).toHaveAttribute('data-path', nextPath));
  expect(screen.queryByTestId('calendar-import-banner')).not.toBeInTheDocument();

  // Once macOS access flips to allowed and the user refocuses, dismissal clears and tasks auto-import.
  const nextStart = +new Date(2026, 10, 27, 10);
  events.mockImplementation(() => {
    if (status !== 'allowed') throw new Error('Allow calendar access in macOS or change the daily-note calendar selection.');
    return [{ id: 'weekly-next', calendar: 'sport', title: 'sport', notes: 'Evening run', start: nextStart, end: nextStart + 3600000, recurring: true, allDay: false, writable: false }];
  });
  status = 'allowed';
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
  await waitFor(() => expect(notes.get(nextPath)).toContain('- [ ] #daily/sport — Evening run'));
  await waitFor(() => expect(settings.calendarPermissionDismissed).toBe(false));
  expect(screen.queryByTestId('calendar-import-banner')).not.toBeInTheDocument();
});

it.each(['single', 'dual'])('collapses every folder with Control 3 in %s without losing the open note, filters or tag tree', async (mode) => {
  vi.stubGlobal('innerWidth', 1600);
  try {
    const path = 'Notes/Projects/2026/Outline.md';
    const { notes, user, settings } = workspace([[path, 'Outline for next year. #topics/design']], false, undefined, undefined, false, false);
    const before = new Map(notes);
    await screen.findByTestId('markdown-home');
    command('7');
    await user.click(await screen.findByTestId('sidebar-mode-' + mode));
    expect(screen.getByTestId('notebook-navigator')).toHaveAttribute('data-navigator-mode', mode);
    const showTree = async () => {
      if (mode === 'single') await user.click(screen.getByTestId('nav-back-to-tree'));
    };
    const row = (name: string) => within(screen.getByTestId('nav-navigation-pane')).getByRole('treeitem', { name });
    const expand = async (name: string) => {
      const target = row(name);
      await user.click(target.querySelector('.nav-row-chevron')!);
      expect(target).toHaveAttribute('aria-expanded', 'true');
    };
    await showTree();
    await expand('#topics');
    await expand('Notes');
    await expand('Projects');
    await user.click(row('2026'));
    await user.click(await screen.findByTestId('nav-note-card'));
    const noteTab = await screen.findByRole('tab', { name: /Outline/, selected: true });
    expect(noteTab).toHaveAttribute('title', path);
    await user.click(screen.getByTestId('nav-toggle-filter'));
    const filter = screen.getByTestId('nav-filter-input');
    await user.type(filter, 'outline');
    fireEvent.keyDown(filter, { key: '3', ctrlKey: true });
    expect(filter).toHaveValue('outline');
    expect(filter).toHaveFocus();
    expect(screen.getByTestId('nav-scope-title')).toHaveTextContent('2026');
    expect(screen.getByTestId('nav-note-card')).toHaveAttribute('data-path', path);
    await showTree();
    expect(row('Notes')).toHaveAttribute('aria-expanded', 'false');
    await expand('Notes');
    const child = row('Projects');
    expect(child).toHaveAttribute('aria-expanded', 'false');
    act(() => child.focus());
    fireEvent.keyDown(child, { key: '3', ctrlKey: true });
    expect(row('Notes')).toHaveFocus();
    expect(row('#topics')).toHaveAttribute('aria-expanded', 'true');
    await expand('Notes');
    await user.click(screen.getByRole('button', { name: 'Collapse all folders' }));
    expect(row('Notes')).toHaveAttribute('aria-expanded', 'false');
    await expand('Notes');
    command('7');
    await act(async () => { await emit('epizen://menu', 'collapse-folders'); });
    command('7');
    await showTree();
    expect(row('Notes')).toHaveAttribute('aria-expanded', 'false');
    expect(settings.vaults).toMatchObject({ [root]: { navigator: { mode, expandedFolders: [], expandedTags: ['topics'] } } });
    expect(noteTab).toHaveAttribute('aria-selected', 'true');
    expect(noteTab).toHaveAttribute('title', path);
    expect(await screen.findByTestId('note-title')).toBeVisible();
    expect(notes).toEqual(before);
  } finally { vi.unstubAllGlobals(); }
});

it('retains a failed sidebar collapse locally, retries it and ignores superseded failures', async () => {
  const { settings, user, updateSettings } = workspace([], false, undefined, undefined, false, false);
  await screen.findByTestId('markdown-home');
  command('7');
  await user.click(await screen.findByTestId('sidebar-mode-single'));
  await user.click(screen.getByTestId('nav-back-to-tree'));
  const folder = screen.getByRole('treeitem', { name: 'Notes' });
  const disclosure = folder.querySelector('.nav-row-chevron')!;
  await user.click(disclosure);
  updateSettings.mockRejectedValueOnce(new Error('Preferences unavailable'));
  fireEvent.keyDown(window, { key: '3', ctrlKey: true });
  const retry = await screen.findByRole('button', { name: 'Retry saving sidebar settings' });
  expect(folder).toHaveAttribute('aria-expanded', 'false');
  expect(settings.vaults).toMatchObject({ [root]: { navigator: { expandedFolders: ['Notes'] } } });
  expect(screen.getByTestId('markdown-home')).toBeVisible();
  await user.click(retry);
  expect(settings.vaults).toMatchObject({ [root]: { navigator: { expandedFolders: [] } } });
  expect(retry).not.toBeInTheDocument();

  let rejectOld!: () => void;
  updateSettings.mockReturnValueOnce(new Promise<Settings>((_, reject) => {
    rejectOld = () => reject(new Error('Older save failed'));
  }));
  await user.click(disclosure);
  fireEvent.keyDown(window, { key: '3', ctrlKey: true });
  await act(async () => { rejectOld(); await Promise.resolve(); });
  expect(folder).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('button', { name: 'Retry saving sidebar settings' })).toBeNull();
  expect(settings.vaults).toMatchObject({ [root]: { navigator: { expandedFolders: [] } } });
});

it('carries tags and a keyword beyond the Navigator preview into full text and returns to the filter', async () => {
  const keyword = 'woodwind';
  const farDown = 'Introductory paragraph. '.repeat(30) + '\nA ' + keyword + ' appears here.';
  const tags = '<span style="background: #ADCCFFA6">Tags:</span> #music #instruments';
  const { notes, user } = workspace([
    ['Notes/Reed.md', tags + '\n' + farDown],
    ['Notes/One tag.md', '#music\n' + farDown],
    ['Notes/No keyword.md', tags + '\nA short article.'],
  ], false, undefined, undefined, false, false);
  const initial = new Map(notes);
  await screen.findByTestId('markdown-home');
  command('7');
  await user.click(await screen.findByTestId('sidebar-mode-single'));
  await user.click(await screen.findByTestId('nav-toggle-filter'));
  fireEvent.change(screen.getByTestId('nav-filter-input'), { target: { value: '#music #instruments ' + keyword } });
  await user.click(screen.getByRole('button', { name: 'Search vault' }));
  const search = await screen.findByRole('searchbox', { name: 'Search in all files' });
  expect(search).toHaveValue('tag:#music tag:#instruments ' + keyword);
  expect(await screen.findByRole('button', { name: 'Notes/Reed.md' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Notes/One tag.md' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Notes/No keyword.md' })).toBeNull();
  expect(document.querySelector('.vault-search-scroll')).not.toHaveTextContent('background:');
  await user.click(screen.getByRole('button', { name: 'Search options' }));
  const contents = screen.getByRole('checkbox', { name: 'Include file contents' });
  expect(contents).toBeChecked();
  await user.click(contents);
  expect(screen.queryByRole('button', { name: 'Notes/Reed.md' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Show files' }));
  expect(screen.getByTestId('nav-filter-input')).toHaveValue('#music #instruments ' + keyword);
  expect(notes).toEqual(initial);
});

it('keeps the workspace usable and releases the close guard after a save rejects', async () => {
  const { closeNow, notes } = workspace([], false, undefined, undefined, false, false);
  await screen.findByTestId('markdown-home');
  const before = new Map(notes);
  const stop = flushBeforeClose(() => Promise.reject(new Error('Unavailable storage')));
  try {
    await act(async () => { await emit('epizen://close-requested'); });
    expect(await screen.findByRole('alert')).toHaveTextContent('Your workspace is still open');
    expect(closeNow).not.toHaveBeenCalled();
    expect(screen.getByTestId('markdown-home')).toBeVisible();
  } finally { stop(); }
  await act(async () => { await emit('epizen://close-requested'); });
  await waitFor(() => expect(closeNow).toHaveBeenCalledOnce());
  expect(notes).toEqual(before);
});

it('holds repeated quit requests on a conflicted note and its recovery tab without overwriting outside changes', async () => {
  const { user, closeNow, notes } = workspace([], false, undefined, undefined, false, false);
  const home = within(await screen.findByTestId('markdown-home'));
  await user.click(home.getByRole('button', { name: /Idea/ }));
  const host = await screen.findByTestId('editor');
  const view = EditorView.findFromDOM(host.querySelector<HTMLElement>('.cm-editor')!)!;
  notes.set('Notes/Projects/Idea.md', 'Someone else edited this.');
  const before = new Map(notes);
  act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: ' My last line.' } }));
  const quit = () => act(async () => { await emit('epizen://close-requested'); });
  await quit();
  await screen.findByTestId('save-error');
  await user.click(within(screen.getByTestId('save-error')).getByRole('button', { name: 'Retry' }));
  await screen.findByTestId('save-error');
  await quit();
  expect(closeNow).not.toHaveBeenCalled();
  expect(view.state.doc.toString()).toContain('My last line.');
  command('w');
  expect(await screen.findByTestId('unsaved')).toHaveTextContent('My last line.');
  await quit();
  expect(closeNow).not.toHaveBeenCalled();
  expect(notes).toEqual(before);
  command('w');
  await waitFor(() => expect(screen.queryByTestId('unsaved')).toBeNull());
  await quit();
  await waitFor(() => expect(closeNow).toHaveBeenCalledOnce());
});

it('keeps the window open if typing resumes while a slower quit handler is finishing', async () => {
  const { user, closeNow, notes } = workspace([], false, undefined, undefined, false, false);
  const home = within(await screen.findByTestId('markdown-home'));
  await user.click(home.getByRole('button', { name: /Idea/ }));
  const host = await screen.findByTestId('editor');
  const view = EditorView.findFromDOM(host.querySelector<HTMLElement>('.cm-editor')!)!;
  let release!: () => void;
  const stop = flushBeforeClose(() => new Promise(resolve => { release = () => resolve(undefined); }), 'preferences');
  try {
    await act(async () => { await emit('epizen://close-requested'); });
    act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: ' Late typing.' } }));
    await act(async () => { release(); await Promise.resolve(); });
    expect(closeNow).not.toHaveBeenCalled();
  } finally { stop(); }
  await act(async () => { await emit('epizen://close-requested'); });
  await waitFor(() => expect(closeNow).toHaveBeenCalledOnce());
  expect(notes.get('Notes/Projects/Idea.md')).toContain('Late typing.');
});

it('renames directly in the title and keeps the failed draft across a collision refresh', async () => {
  const idea = 'Notes/Projects/Idea.md';
  const taken = 'Notes/Projects/Taken.md';
  const { notes, user } = workspace([[taken, 'Keep this file.'], ['Index.md', 'See [[Idea|the draft]].']], false, undefined, undefined, false, false);
  const before = new Map(notes);
  const home = within(await screen.findByTestId('markdown-home'));
  await user.click(home.getByRole('button', { name: /Idea/ }));
  const title = await screen.findByRole('textbox', { name: 'Rename Idea' });
  await user.click(title);
  expect(screen.queryByRole('dialog')).toBeNull();
  title.textContent = 'Taken';
  fireEvent.input(title);
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('alert')).toHaveTextContent('Move conflict');
  expect(notes).toEqual(before);
  const retry = await screen.findByRole('textbox', { name: 'Rename Idea' });
  expect(retry).toHaveTextContent('Taken');
  expect(retry).toHaveFocus();
  retry.textContent = 'Revised';
  fireEvent.input(retry);
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('textbox', { name: 'Rename Revised' })).toHaveTextContent('Revised');
  before.set('Notes/Projects/Revised.md', before.get(idea)!);
  before.delete(idea);
  before.set('Index.md', 'See [[Revised|the draft]].');
  expect(notes).toEqual(before);
});

it('assigns a highlighter key without taking file shortcuts, then applies and clears it only in the note editor', async () => {
  const { settings, user } = workspace();
  await screen.findByTestId('markdown-home');
  command(',');
  await user.click(await screen.findByTestId('settings-nav-hotkeys'));
  const add = screen.getByRole('button', { name: 'Add shortcut for Highlighter · Purple' });
  await user.click(add);
  fireEvent.keyDown(add, { key: 'f', shiftKey: true, metaKey: true });
  expect(screen.getByRole('alert')).toHaveTextContent('assigned to Search in all files');
  fireEvent.keyDown(add, { key: '3', altKey: true });
  expect(screen.getByRole('alert')).toHaveTextContent('assigned to Highlighter · Blue');
  fireEvent.keyDown(add, { key: '4', altKey: true });
  await screen.findByRole('button', { name: 'Remove ⌥4 from Highlighter · Purple' });
  expect(settings.highlightKeys).toMatchObject({ Purple: ['⌥4'] });
  command('f', true);
  await user.type(await screen.findByRole('searchbox', { name: 'Search in all files' }), 'content:"distinct line"{Enter}');
  const host = await screen.findByTestId('editor');
  const view = EditorView.findFromDOM(host.querySelector<HTMLElement>('.cm-editor')!)!;
  act(() => view.dispatch({ selection: { anchor: 2, head: 10 } }));
  fireEvent.keyDown(view.contentDOM, { key: '4', altKey: true });
  expect(view.state.doc.toString()).toBe('A <span style="background:#dbc1ff">distinct</span> line from the notebook.');
  fireEvent.keyDown(view.contentDOM, { key: '0', altKey: true });
  expect(view.state.doc.toString()).toBe('A distinct line from the notebook.');
});
