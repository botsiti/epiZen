import { flushAll } from '../../lib/saving';
import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarAccess, CalendarEvent, CalendarInfo, NewCalendarEvent, Occurrence } from '../../lib/api';
import { addDays, sameDay, startOfWeek, today } from '../../lib/dates';
import { calendarDay, calendarInstant } from '../../lib/calendarZone';
import { parseDay } from '../../lib/day';
import { createDayCreationsIndex } from '../../lib/dayCreations';
import { at, taskUrl } from '../../lib/plans';
import type { DayEntry } from '../../lib/rollup';
import { DEFAULT_HOURS, type Hours } from '../../lib/schedule';
import { dayKey, initialTimer, pause, start } from '../../lib/timer';
import { TimerCard } from './Timer';
import { NO_CALENDAR_IMPORT, type DailyCalendarImport } from '../../lib/dailyCalendarImport';
import { CalendarView } from './CalendarView';
import type { CalendarBusiness } from './calendarBusiness';
import type { Project } from '../../lib/projects';
import { useTaskPlans } from './useTaskPlans';
import type { NoteChange } from './useNoteWriter';
import type { TimerApi } from './useTimer';

// Apple Calendar, in memory: two calendars and the events made in the test.
const disconnected = new Set<string>();
const calendar = vi.hoisted(() => {
  const state: {
    offline: boolean;
    reads: number;
    access: CalendarAccess;
    calendars: CalendarInfo[];
    events: CalendarEvent[];
    requestAccess: ReturnType<typeof vi.fn<() => Promise<CalendarAccess>>>;
    openSettings: ReturnType<typeof vi.fn<(accounts?: boolean) => Promise<void>>>;
    failUpdate?: string;
    crossSourceNewId?: boolean;
  } = {
    offline: false,
    reads: 0,
    access: 'allowed',
    calendars: [
      { id: 'home', title: 'Home', color: '#5b8def', writable: true, default: true },
      { id: 'sport', title: 'Sport', color: '#86d8ac', writable: true, default: false },
      { id: 'r1', title: 'Routine', source: 'iCloud', color: '#09cf55', writable: true, default: false },
      { id: 'holidays', title: 'Holidays', color: '#e0707f', writable: false, default: false },
    ],
    events: [],
    requestAccess: vi.fn<() => Promise<CalendarAccess>>(),
    openSettings: vi.fn<(accounts?: boolean) => Promise<void>>(),
  };
  return state;
});

vi.mock(import('../../lib/api'), async (original) => ({
  ...(await original()),
  calendarAccess: () => Promise.resolve(calendar.access),
  onCalendarChanged: (listen: () => void) => {
    window.addEventListener('test:calendar-sync', listen);
    return Promise.resolve(() => window.removeEventListener('test:calendar-sync', listen));
  },
  connectCalendar: (id, enabled) => {
    if (enabled) disconnected.delete(id);
    else disconnected.add(id);
    return Promise.resolve();
  },
  requestCalendarAccess: () => calendar.requestAccess(),
  openCalendarSettings: (accounts?: boolean) => calendar.openSettings(accounts),
  listCalendars: (localOnly = false) => Promise.resolve(localOnly ? [{ id: 'epizen:personal', title: 'Personal', source: 'Epizen', color: '#8fbcaa', writable: true, default: false }] : calendar.calendars.filter((c) => !disconnected.has(c.id))),
  calendarCatalog: () => Promise.resolve(calendar.calendars),
  calendarEvents: (from: number, to: number, localOnly = false) => {
    calendar.reads += 1;
    return calendar.offline && !localOnly
      ? Promise.reject(new Error('Account unavailable'))
      : Promise.resolve(calendar.events.filter((event) => event.start < to && event.end > from && !disconnected.has(event.calendar) && (!localOnly || event.calendar === 'epizen:personal')));
  },
  createEvent: (event: NewCalendarEvent) => {
    const made = { ...event, id: `e${calendar.events.length + 1}`, allDay: false, writable: true };
    calendar.events.push(made);
    return Promise.resolve(made);
  },
  updateEvent: (occurrence: Occurrence, change: Partial<CalendarEvent>) => {
    if (calendar.failUpdate) return Promise.reject(new Error(calendar.failUpdate));
    const event = calendar.events.find((e) => e.id === occurrence.id && e.calendar === occurrence.calendar && e.start === occurrence.start);
    if (!event) return Promise.reject(new Error('gone'));
    const movedCalendar = Boolean(change.calendar && change.calendar !== event.calendar);
    Object.assign(event, JSON.parse(JSON.stringify(change)));
    if (movedCalendar && calendar.crossSourceNewId) {
      event.id = `${event.id}-moved`;
    }
    return Promise.resolve({ ...event });
  },
  deleteEvent: (occurrence: Occurrence) => {
    calendar.events = calendar.events.filter((e) => e.id !== occurrence.id || e.calendar !== occurrence.calendar || e.start !== occurrence.start);
    return Promise.resolve();
  },
}));

beforeAll(() => {
  document.documentElement.dataset.motion = 'off';
});

beforeEach(() => {
  disconnected.clear();
  calendar.access = 'allowed';
  calendar.offline = false;
  calendar.reads = 0;
  calendar.failUpdate = undefined;
  calendar.crossSourceNewId = false;
  calendar.events = [];
  calendar.requestAccess.mockReset().mockImplementation(() => Promise.resolve((calendar.access = 'allowed')));
  calendar.openSettings.mockReset().mockResolvedValue(undefined);
});

// A day of last week, so it is never today.
const DAY = addDays(startOfWeek(today()), -5);
const TEXT = `### Tasks
- [ ] #daily/code — refactor the settings screen [minutes::58]
    - 09:26–10:24
- [x] #daily/sport — gym [minutes::30]
    - 12:30–13:00
`;
const dayOf = (date: Date): DayEntry => (sameDay(date, DAY) ? { date, path: 'day.md', day: parseDay(TEXT) } : { date });
const textOf = (path: string) => (path === 'day.md' ? TEXT : undefined);
const timer = (): TimerApi => ({
  state: initialTimer(),
  failures: new Map(),
  start: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  stop: vi.fn(),
    stopTrimmed: vi.fn(),
    cancel: vi.fn(),
  startRest: vi.fn(),
  endRest: vi.fn(),
  dismissPendingBreak: vi.fn(),
  skipBreakToFocus: vi.fn(),
  resetCycle: vi.fn(),
  setRest: vi.fn(),
  setPrefs: vi.fn(),
  retry: vi.fn(),
  retryAll: vi.fn(),
  discard: vi.fn(),
  retask: vi.fn(),
    clearTask: vi.fn(), holdWrites: vi.fn(), moveNote: vi.fn(),
  tick: vi.fn(),
});

// jsdom lays nothing out: the grid's top is at 0, so a time's place is its minutes past 07:00.
const HOUR = 64;
const y = (h: number, m = 0) => ((h * 60 + m - 7 * 60) / 60) * HOUR;
/** The day column's header button, found by its date rather than its text, which other buttons can share. */
const dayHead = (date: Date) => {
  const head = screen.getAllByRole('button').find((button) => button.dataset.testid === 'cal-day-head' && button.dataset.date === dayKey(date));
  if (!head) throw new Error(`no header button for ${dayKey(date)}`);
  return head;
};

function setup(source = TEXT, calendarImport: DailyCalendarImport = NO_CALENDAR_IMPORT) {
  // Runs the edit on the day's text, as the app's writer does, and answers with the note's path.
  const onWrite = vi.fn<(date: Date, edit: (text: string) => string, failed: string) => Promise<string | undefined>>((_, edit) => {
    edit(TEXT);
    return Promise.resolve('day.md');
  });
  const onStartTimer = vi.fn();
  const onOpenDay = vi.fn();
  const onChooseCalendar = vi.fn();
  const onTaskChanged = vi.fn();
  const onWriteTask = vi.fn<NoteChange>();
  function View() {
    const { remove } = useTaskPlans(onWriteTask, '/demo-vault', 'demo-vault');
    return <CalendarView
      calendarImport={calendarImport}
      dayOf={(date) => sameDay(date, DAY) ? { date, path: 'day.md', day: parseDay(source) } : { date }}
      textOf={(path) => path === 'day.md' ? source : undefined}
      categories={['code', 'sport', 'book']}
      timer={timer()}
      onStartTimer={onStartTimer}
      onOpenDay={onOpenDay}
      onWrite={onWrite}
      onWriteTask={onWriteTask}
      onTaskChanged={onTaskChanged}
      onDeleteDailyTask={remove}
      vault="demo-vault"
      planCalendars={{}}
      onChooseCalendar={onChooseCalendar}
    />;
  }
  const { rerender } = render(<View />);
  onWriteTask.mockImplementation((_, edit) =>
    Promise.resolve().then(() => {
      source = edit(source) ?? source;
      rerender(<View />);
      return source;
    }),
  );
  // The calendar remembers where it was; start from this week and go back one.
  const back = screen.queryByTestId('cal-today');
  if (back) fireEvent.click(back);
  fireEvent.click(screen.getByTestId('cal-prev'));
  const column = document.querySelector<HTMLElement>(`[data-testid="cal-col"][data-date="${dayKey(DAY)}"]`);
  if (!column) throw new Error('no column for the day');
  /** The edit the last write asked for, run on the day's text. */
  const written = () => {
    const call = onWrite.mock.calls.at(-1);
    expect(call?.[0]).toEqual(DAY);
    return call?.[1](TEXT);
  };
  return { onWrite, onWriteTask, onTaskChanged, onStartTimer, onOpenDay, onChooseCalendar, column, written, source: () => source };
}

/** Draws from one time to another on the day's column, as a mouse would. */
function draw(column: HTMLElement, from: number, to: number, hourHeight = HOUR) {
  fireEvent.pointerDown(column, { button: 0, clientY: y(Math.floor(from / 60), from % 60) * hourHeight / HOUR });
  if (to !== from) fireEvent.pointerMove(window, { clientY: y(Math.floor(to / 60), to % 60) * hourHeight / HOUR });
  fireEvent.pointerUp(window, { clientY: y(Math.floor(to / 60), to % 60) * hourHeight / HOUR });
}

describe('the calendar', () => {
  it('shows Calendar’s events as Senioro does, and none of the note’s blocks', async () => {
    calendar.events = [
      { id: 'code', calendar: 'sport', title: 'code', notes: 'epiGym release\nmore words', start: at(DAY, 17 * 60 + 30), end: at(DAY, 19 * 60), allDay: false, writable: true },
      // Two days away: on both days' columns, one event all the same.
      { id: 'away', calendar: 'holidays', title: 'Away', start: at(DAY, 0), end: at(addDays(DAY, 2), 0), allDay: true, writable: false },
    ];
    const { column } = setup();
    expect(screen.getAllByTestId('cal-day-head')).toHaveLength(7);
    const [event] = await within(column).findAllByTestId('cal-plan');
    // The title and time on one line, the notes' first line under them, in the calendar's colour.
    expect(event).toHaveTextContent('code17:30–19:00epiGym release');
    expect(event).not.toHaveTextContent('more words');
    expect(event?.style.getPropertyValue('--tone')).toBe('#86d8ac');
    expect(within(screen.getByTestId('cal-allday')).getAllByText('Away')).toHaveLength(2);
    // A read-only calendar's event can't be deleted from here.
    expect(within(column).getAllByTestId('cal-plan-delete')).toHaveLength(1);
    // The time logged is the tasks' minutes; the blocks under them aren't drawn.
    expect(within(column).queryByText('refactor the settings screen')).not.toBeInTheDocument();
    const activity = screen.getByTestId('cal-activity');
    expect(activity).toHaveTextContent('1h 28m logged');
    expect(screen.queryByTestId('cal-planned')).toBeNull();
    await userEvent.click(activity);
    expect(screen.getByTestId('cal-planned')).toHaveTextContent('2 events in Calendar');
  });

  it('keeps adjacent short events labelled and reachable at the evening fold', async () => {
    calendar.events = ['Review', 'Call'].map((title, index) => ({
      id: title, calendar: 'home', title, start: at(DAY, 21 * 60 + 50 + index * 5),
      end: at(DAY, 21 * 60 + 55 + index * 5), allDay: false, writable: true,
    }));
    const { column } = setup();
    const [review, call] = await within(column).findAllByTestId('cal-plan');
    expect(review).toHaveTextContent('Review21:50–21:55');
    expect(call).toHaveTextContent('Call21:55–22:00');
    expect(review?.style.getPropertyValue('--lane')).not.toBe(call?.style.getPropertyValue('--lane'));
    await userEvent.dblClick(within(column).getByRole('button', { name: 'Call' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('21:55');
  });

  it('switches scale without losing a draft, changing the date or saving anything', async () => {
    calendar.events = [{ id: 'check', calendar: 'home', title: 'Review', start: at(DAY, 600), end: at(DAY, 660), allDay: false, writable: true }];
    const { column, onWrite } = setup();
    const block = await within(column).findByTestId('cal-plan');
    const largeHeight = Number.parseFloat(block.style.height);
    expect(largeHeight).toBeGreaterThanOrEqual(60);
    draw(column, 12 * 60, 13 * 60);
    const draft = screen.getByTestId('block-popover');
    fireEvent.change(within(draft).getByRole('textbox'), { target: { value: 'Meet the team' } });
    const zoom = screen.getByRole('button', { name: 'Fit week' });
    fireEvent.click(zoom);
    expect(zoom).toHaveAttribute('aria-pressed', 'true');
    expect(Number.parseFloat(block.style.height)).toBeLessThan(largeHeight);
    expect(screen.getByTestId('block-popover')).toBe(draft);
    expect(draft).toHaveTextContent('12:00–13:00');
    expect(within(draft).getByRole('textbox')).toHaveValue('Meet the team');
    fireEvent.click(zoom);
    expect(Number.parseFloat(block.style.height)).toBe(largeHeight);
    expect(onWrite).not.toHaveBeenCalled();
    expect(calendar.events).toHaveLength(1);
  });

  it('switches between a week and its days immediately, with one native read and normal sync refresh', async () => {
    const eventOn = (date: Date, title: string) => ({
      id: title, calendar: 'home', title, start: at(date, 600), end: at(date, 660), allDay: false, writable: true,
    });
    calendar.events = [eventOn(DAY, 'Review'), eventOn(addDays(DAY, 1), 'Workshop'), eventOn(addDays(DAY, 7), 'Next review')];
    const { column } = setup();
    await within(column).findByText('Review');
    const initialReads = calendar.reads;
    const week = screen.getByTestId('cal-mode-week');
    const day = screen.getByTestId('cal-mode-day');
    fireEvent.click(dayHead(DAY));
    expect(screen.getByTestId('cal-plan')).toHaveTextContent('Review');
    fireEvent.keyDown(day, { key: 'ArrowLeft' });
    expect(week).toHaveFocus();
    expect(screen.getAllByTestId('cal-plan')).toHaveLength(2);
    fireEvent.keyDown(week, { key: 'ArrowRight' });
    expect(day).toHaveFocus();
    expect(screen.getByTestId('cal-view')).toHaveAttribute('data-start', dayKey(DAY));
    fireEvent.keyDown(screen.getByTestId('cal-next'), { key: 'ArrowRight' });
    expect(screen.getByTestId('cal-plan')).toHaveTextContent('Workshop');
    expect(calendar.reads).toBe(initialReads);

    calendar.events[1] = eventOn(addDays(DAY, 1), 'Moved workshop');
    fireEvent(window, new Event('test:calendar-sync'));
    await screen.findByText('Moved workshop');
    expect(calendar.reads).toBe(initialReads + 1);
    fireEvent.click(screen.getByTestId('cal-prev'));
    fireEvent.click(week);
    fireEvent.click(screen.getByTestId('cal-next'));
    expect(screen.queryByText('Moved workshop')).not.toBeInTheDocument();
    await screen.findByText('Next review');
    expect(calendar.reads).toBe(initialReads + 2);
    fireEvent.click(day);
    expect(screen.getByTestId('cal-view')).toHaveAttribute('data-start', dayKey(addDays(DAY, 7)));
    fireEvent.click(week);
    fireEvent.keyDown(screen.getByTestId('cal-prev'), { key: 'Home' });
    expect(screen.getByTestId('cal-today')).toHaveAttribute('aria-current', 'date');
  });

  it('pins a preview from a day heading with Shift-click or Space without navigating', async () => {
    const files = [{ path: 'Notes/Field notes.md', kind: 'note' as const, created: at(DAY, 720) }];
    const creations = createDayCreationsIndex()({ files, texts: new Map([[files[0]!.path, 'Field notes']]) });
    const open = vi.fn();
    const browse = vi.fn();
    render(<CalendarView dayCreations={creations} onOpenLinkedNote={open} onBrowseNotes={browse} dayOf={dayOf} textOf={textOf}
      categories={['code']} timer={timer()} onStartTimer={vi.fn()} onOpenDay={vi.fn()} onWrite={vi.fn()}
      onWriteTask={vi.fn()} onTaskChanged={vi.fn()} onDeleteDailyTask={vi.fn()} vault="demo-vault"
      planCalendars={{}} onChooseCalendar={vi.fn()} />);
    fireEvent.click(screen.getByTestId('cal-mode-week'));
    fireEvent.click(screen.getByTestId('cal-today'));
    fireEvent.click(screen.getByTestId('cal-prev'));
    const heading = dayHead(DAY);
    fireEvent.click(heading, { shiftKey: true });
    expect(screen.getByTestId('calendar-day-popover')).toHaveAttribute('data-pinned', 'true');
    expect(screen.getByTestId('cal-view')).toHaveAttribute('data-mode', 'week');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('calendar-day-popover')).toBeNull();
    fireEvent.keyDown(heading, { key: ' ' });
    expect(screen.getByTestId('calendar-day-popover')).toHaveAttribute('data-pinned', 'true');
    fireEvent.click(screen.getByTestId('calendar-popover-row'));
    expect(open).toHaveBeenCalledWith(files[0]!.path, false);
    fireEvent.click(heading, { shiftKey: true });
    fireEvent.click(screen.getByTestId('calendar-filter-day'));
    expect(browse).toHaveBeenCalledWith(dayKey(DAY));
    expect(screen.queryByTestId('calendar-day-popover')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('cal-grid')).toHaveAttribute('aria-busy', 'false'));
  });

  it('cancels a drag on window blur and never moves the event on a later release', async () => {
    const event = { id: 'review', calendar: 'home', title: 'Review', start: at(DAY, 600), end: at(DAY, 660), allDay: false, writable: true };
    calendar.events = [{ ...event }];
    const { column } = setup();
    const plan = await within(column).findByTestId('cal-plan');
    fireEvent.pointerDown(plan, { button: 0, clientY: y(10, 15) });
    fireEvent.pointerMove(window, { clientY: y(11, 15) });
    expect(plan).toHaveAttribute('data-start', '660');
    fireEvent.blur(window);
    fireEvent.pointerUp(window, { clientY: y(11, 15) });
    expect(plan).toHaveAttribute('data-start', '600');
    expect(calendar.events).toEqual([event]);
  });

  it('plans a task of the day in Calendar: its line gets a focus-id and no minutes, Calendar gets the event', async () => {
    const { column, written } = setup();
    await screen.findByTestId('cal-grid');
    draw(column, 19 * 60 + 5, 20 * 60);
    const popover = screen.getByTestId('block-popover');
    expect(popover).toHaveTextContent('19:00–20:00');
    await userEvent.click(within(popover).getAllByTestId('pick-task')[0]!);
    // A code task: no calendar called code, so the system's default.
    expect(within(popover).getByTestId('plan-calendar')).toHaveAttribute('data-value', 'home');
    await userEvent.click(within(popover).getByTestId('block-save'));
    const id = `${dayKey(DAY).replaceAll('-', '')}-01`;
    expect(written()).toBe(TEXT.replace('screen [minutes::58]', `screen [minutes::58] <!-- focus-id: ${id} -->`));
    await waitFor(() => expect(calendar.events).toHaveLength(1));
    // Named as Senioro names it: the category, with the task's words in the notes.
    expect(calendar.events[0]).toMatchObject({
      calendar: 'home',
      title: 'code',
      notes: 'refactor the settings screen',
      start: at(DAY, 19 * 60),
      end: at(DAY, 20 * 60),
      url: taskUrl({ vault: 'demo-vault', note: 'day.md', id }),
    });
    expect(await within(column).findByTestId('cal-plan')).toHaveTextContent('code19:00–20:00refactor the settings screen');
    await userEvent.click(screen.getByTestId('cal-activity'));
    expect(screen.getByTestId('cal-planned')).toHaveTextContent('1 event in Calendar');
  });

  it('plans half an hour of a new task on a click, in the calendar named for its category', async () => {
    const { column, written, onChooseCalendar } = setup();
    await screen.findByTestId('cal-grid');
    draw(column, 18 * 60 + 10, 18 * 60 + 10);
    const popover = screen.getByTestId('block-popover');
    expect(popover).toHaveTextContent('18:00–18:30');
    await userEvent.type(within(popover).getByTestId('pick-new'), 'evening ');
    await userEvent.click(within(popover).getByRole('radio', { name: 'sport' }));
    expect(within(popover).getByTestId('pick-new')).toHaveFocus();
    await userEvent.keyboard('run');
    await waitFor(() => expect(within(popover).getByTestId('plan-calendar')).toHaveAttribute('data-value', 'sport'));
    await userEvent.click(within(popover).getByTestId('block-save'));
    const id = `${dayKey(DAY).replaceAll('-', '')}-01`;
    expect(written()).toBe(`${TEXT}- [ ] #daily/sport — evening run <!-- focus-id: ${id} -->\n`);
    await waitFor(() => expect(calendar.events).toHaveLength(1));
    expect(calendar.events[0]).toMatchObject({ calendar: 'sport', title: 'sport', notes: 'evening run', start: at(DAY, 18 * 60), end: at(DAY, 18 * 60 + 30) });
    expect(onChooseCalendar).toHaveBeenCalledWith('sport', 'sport');
  });

  it.each([
    { target: 'r1', rules: NO_CALENDAR_IMPORT },
    { target: 'sport', rules: { ...NO_CALENDAR_IMPORT, calendarOnlyCategories: ['code'] } },
    { target: 'sport', rules: { ...NO_CALENDAR_IMPORT, calendarOnly: { sport: true } } },
  ])('keeps a scheduled task in Calendar only for $target under $rules', async ({ target, rules }) => {
    const { column, onWrite, onChooseCalendar } = setup(TEXT, rules);
    draw(column, 18 * 60, 18 * 60);
    const form = within(screen.getByTestId('block-popover'));
    await userEvent.type(form.getByTestId('pick-new'), 'evening walk');
    await userEvent.click(form.getByTestId('plan-calendar'));
    const targetOption = screen.getAllByRole('option').find((opt) => opt.getAttribute('data-value') === target);
    expect(targetOption).toBeDefined();
    await userEvent.click(targetOption!);
    expect(form.getByText('Saves in Calendar only.')).toBeVisible();
    await userEvent.click(form.getByTestId('block-save'));
    expect(await within(column).findByTestId('cal-plan')).toHaveAttribute('title', expect.stringContaining('evening walk'));
    expect(calendar.events).toHaveLength(1);
    expect(calendar.events[0]).toMatchObject({ title: 'code', notes: 'evening walk', calendar: target });
    expect(calendar.events[0]?.url).toBeUndefined();
    expect(onWrite).not.toHaveBeenCalled();
    expect(onChooseCalendar).toHaveBeenCalledWith('code', target);
  });

  it('moves a plan in Calendar by dragging it, and deletes it after asking', async () => {
    calendar.events = [{ id: 'dentist', calendar: 'home', title: 'Dentist', start: at(DAY, 15 * 60), end: at(DAY, 15 * 60 + 45), allDay: false, writable: true }];
    const { column, onWrite } = setup();
    const plan = await within(column).findByTestId('cal-plan');
    expect(plan).toHaveTextContent('Dentist');
    expect(plan.style.getPropertyValue('--tone')).toBe('#5b8def');
    fireEvent.pointerDown(plan, { button: 0, clientY: y(15, 10) });
    fireEvent.pointerMove(window, { clientY: y(16, 10) });
    await act(async () => {
      fireEvent.pointerUp(window, { clientY: y(16, 10) });
      await Promise.resolve();
    });
    await waitFor(() => expect(calendar.events[0]).toMatchObject({ start: at(DAY, 16 * 60), end: at(DAY, 16 * 60 + 45) }));
    await userEvent.click(within(column).getByTestId('cal-plan-delete'));
    expect(screen.getByTestId('plan-delete-popover')).toHaveTextContent('Delete 16:00–16:45 “Dentist” from Calendar?');
    await userEvent.click(screen.getByTestId('plan-delete-confirm'));
    await waitFor(() => expect(calendar.events).toEqual([]));
    // Plans never touch the note.
    expect(onWrite).not.toHaveBeenCalled();
  });

  it('plans locally without asking for an account and offers connection separately', async () => {
    calendar.access = 'unknown';
    const { column } = setup();
    draw(column, 9 * 60, 9 * 60);
    const popover = screen.getByTestId('block-popover');
    await waitFor(() => expect(within(popover).getByTestId('plan-calendar')).toHaveAttribute('data-value', 'epizen:personal'));
    await userEvent.click(within(popover).getAllByTestId('pick-task')[0]!);
    await userEvent.click(within(popover).getByTestId('block-save'));
    await waitFor(() => expect(calendar.events[0]?.calendar).toBe('epizen:personal'));
    expect(calendar.access).toBe('unknown');
    await userEvent.click(screen.getByTestId('cal-sources'));
    await userEvent.click(await within(screen.getByRole('dialog', { name: 'Calendars' })).findByRole('button', { name: 'Allow calendars' }));
    await waitFor(() => expect(calendar.access).toBe('allowed'));
  });

  it('shows a quiet inline permission bar when calendar access is off and supports dismiss and denied settings flow', async () => {
    calendar.access = 'unknown';
    const { column } = setup();
    const bar = await screen.findByTestId('cal-permission-bar');
    expect(bar).toHaveTextContent('Calendar access is off.');
    expect(within(bar).getByRole('button', { name: 'Allow calendars' })).toBeInTheDocument();
    await userEvent.click(within(bar).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByTestId('cal-permission-bar')).not.toBeInTheDocument();

    // Denied state opens System Settings directly (never calling requestCalendarAccess) and auto-refreshes on focus.
    calendar.access = 'denied';
    calendar.events = [{ id: 'synced', calendar: 'home', title: 'Team review', start: at(DAY, 10 * 60), end: at(DAY, 11 * 60), allDay: false, writable: true }];
    await userEvent.click(screen.getByTestId('cal-sources'));
    const sourcesDialog = screen.getByRole('dialog', { name: 'Calendars' });
    await userEvent.click(await within(sourcesDialog).findByRole('button', { name: 'Open Calendar Settings' }));
    expect(calendar.openSettings).toHaveBeenCalledWith(false);
    expect(calendar.requestAccess).not.toHaveBeenCalled();

    calendar.access = 'allowed';
    fireEvent.focus(window);
    expect(await within(column).findByTestId('cal-plan')).toHaveTextContent('Team review');
    expect(screen.queryByTestId('cal-permission-bar')).not.toBeInTheDocument();
  });

  it('shows events that finish syncing after connecting, and removes them on disconnect', async () => {
    disconnected.add('home');
    const { column } = setup();
    await userEvent.click(screen.getByTestId('cal-sources'));
    const source = await screen.findByRole('checkbox', { name: 'Home' });
    await userEvent.click(source);
    await waitFor(() => expect(source).toBeChecked());
    expect(within(column).queryByTestId('cal-plan')).toBeNull();

    calendar.events.push({ id: 'synced', calendar: 'home', title: 'Language class', start: at(DAY, 600),
      end: at(DAY, 660), allDay: false, recurring: false, writable: false });
    fireEvent(window, new Event('test:calendar-sync'));
    expect(await within(column).findByTestId('cal-plan')).toHaveTextContent('Language class');
    await userEvent.click(source);
    await waitFor(() => expect(within(column).queryByTestId('cal-plan')).toBeNull());
  });

  it('keeps the Personal calendar usable when an account fails to read', async () => {
    calendar.offline = true;
    const { column } = setup();
    expect(await screen.findByTestId('cal-warning')).toHaveTextContent('Account unavailable');
    draw(column, 9 * 60, 10 * 60);
    expect(screen.getByTestId('plan-calendar')).toHaveAttribute('data-value', 'epizen:personal');
    await userEvent.click(screen.getAllByTestId('pick-task')[0]!);
    await userEvent.click(screen.getByTestId('block-save'));
    expect(await within(column).findByTestId('cal-plan')).toHaveTextContent('refactor the settings screen');
    calendar.offline = false;
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByTestId('cal-warning')).not.toBeInTheDocument());
  });

  it('returns to the unsaved plan after managing calendars', async () => {
    const { column } = setup();
    draw(column, 9 * 60, 10 * 60);
    const popover = screen.getByTestId('block-popover');
    await userEvent.type(within(popover).getByRole('textbox'), 'Cooking');
    const manage = within(popover).getByRole('button', { name: 'Manage calendars' });
    await userEvent.click(manage);
    const sources = screen.getByRole('dialog', { name: 'Calendars' });
    expect(await within(sources).findByRole('checkbox', { name: 'Holidays' })).toBeChecked();
    await userEvent.click(within(sources).getByRole('button', { name: 'Close calendars' }));
    expect(manage).toHaveFocus();
    expect(within(popover).getByRole('textbox')).toHaveValue('Cooking');
  });

  it('starts the timer on a new task for today', async () => {
    const { onStartTimer } = setup();
    await userEvent.click(screen.getByTestId('timer-start'));
    const setup_ = screen.getByTestId('timer-setup');
    await userEvent.type(within(setup_).getByTestId('pick-new'), 'deep work');
    await userEvent.click(within(setup_).getByRole('radio', { name: 'book' }));
    await userEvent.click(within(setup_).getByTestId('timer-go'));
    expect(onStartTimer).toHaveBeenCalledWith(today(), { kind: 'new', category: 'book', words: 'deep work' });
  });

  it('shows a day with its tasks beside it', async () => {
    setup();
    await userEvent.click(dayHead(DAY));
    expect(screen.getByTestId('cal-view')).toHaveAttribute('data-mode', 'day');
    const side = screen.getByTestId('cal-day-tasks');
    expect(within(side).getAllByTestId('cal-day-task').map((row) => row.textContent)).toEqual([expect.stringContaining('58m'), expect.stringContaining('30m')]);
    await userEvent.click(screen.getByTestId('cal-mode-week'));
  });

  it('offers event editing and deletion on a right-click without task actions', async () => {
    calendar.events = [{ id: 'dentist', calendar: 'home', title: 'Dentist', notes: 'check-up', start: at(DAY, 15 * 60), end: at(DAY, 16 * 60), allDay: false, writable: true }];
    const user = userEvent.setup();
    const { column, onStartTimer } = setup();
    const event = await within(column).findByTestId('cal-plan');
    fireEvent.contextMenu(event, { clientX: 200, clientY: 300 });
    const menu = screen.getByTestId('focus-menu');
    expect(menu).toHaveTextContent('An event from Calendar, not one of your tasks.');
    expect(within(menu).queryByTestId('focus-start')).not.toBeInTheDocument();
    expect(within(menu).getByTestId('focus-menu-edit')).toHaveTextContent('Edit event');
    await user.click(within(menu).getByTestId('focus-menu-delete'));
    expect(screen.getByTestId('plan-delete-popover')).toHaveTextContent('Delete 15:00–16:00 “Dentist”, check-up, from Calendar?');
    expect(onStartTimer).not.toHaveBeenCalled();
  });

  it('tracks a single read-only recurring occurrence, edits its note and leaves the series intact', async () => {
    const first = { id: 'series', calendar: 'sport', title: 'sport', notes: 'Swim', start: at(DAY, 600), end: at(DAY, 660), allDay: false, recurring: true, writable: false };
    const later = { ...first, start: at(DAY, 900), end: at(DAY, 960) };
    calendar.events = [{ ...first }, { ...later }];
    const original = TEXT + '- [ ] #daily/sport — Swim [minutes::10]\n';
    const { column, onWrite, onWriteTask, source } = setup(original, { calendars: [{ id: 'sport', category: 'sport' }], excluded: [] });
    onWrite.mockImplementation(async (date, edit) => {
      expect(date).toEqual(DAY);
      await onWriteTask('day.md', edit);
      return 'day.md';
    });
    const blocks = await within(column).findAllByTestId('cal-plan');
    await userEvent.dblClick(blocks[0]!);
    expect(screen.getByLabelText('Title')).toHaveAttribute('readonly');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Completed' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save tracking' }));
    const editor = await screen.findByRole('dialog', { name: 'Edit task' });
    expect(within(editor).getByRole('checkbox', { name: 'Completed' })).toBeChecked();
    await userEvent.click(within(editor).getByRole('button', { name: '+15' }));
    await userEvent.click(within(editor).getByTestId('edit-task-close'));
    await waitFor(() => expect(source()).toContain('- [x] #daily/sport — Swim [minutes::25]'));
    expect(parseDay(source()).tasks.filter(task => task.label === 'Swim')).toHaveLength(1);
    expect(blocks[0]).toHaveTextContent('✓');
    expect(blocks[1]).not.toHaveTextContent('✓');
    await userEvent.dblClick(blocks[0]!);
    expect(screen.getByRole('checkbox', { name: 'Completed' })).toBeChecked();
    await userEvent.click(screen.getByTestId('edit-task-delete'));
    await userEvent.click(screen.getByTestId('edit-task-delete-confirm'));
    await waitFor(() => expect(parseDay(source()).tasks.some(task => task.label === 'Swim')).toBe(false));
    expect(calendar.events).toEqual([first, later]);
  });

  it('edits a writable recurrence and deletes only that occurrence by default after sync', async () => {
    const event = { id: 'meeting', calendar: 'sport', title: 'Swim', notes: 'Pool', start: at(DAY, 600), end: at(DAY, 660),
      originalStart: at(DAY, 600), allDay: false, recurring: true, canEditFuture: true, writable: true };
    const sibling = { ...event, start: at(DAY, 900), originalStart: at(DAY, 900), end: at(DAY, 960) };
    const other = { ...event, calendar: 'home' };
    calendar.events = [{ ...event }, { ...sibling }, { ...other }];
    const { onWrite, onWriteTask } = setup();
    await userEvent.dblClick((await screen.findAllByTestId('cal-plan'))[0]!);
    expect(screen.getByLabelText('Apply title and description to')).toHaveAttribute('data-value', 'one');
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'New title' } });
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'New notes' } });
    await userEvent.click(screen.getByTestId('edit-event-close'));
    await waitFor(() => expect(calendar.events[0]).toEqual({ ...event, title: 'New title', notes: 'New notes' }));
    fireEvent(window, new Event('test:calendar-sync'));
    await userEvent.dblClick(await screen.findByText('New title'));
    await userEvent.click(screen.getByTestId('edit-event-delete'));
    expect(screen.getByLabelText('Include future occurrences')).not.toBeChecked();
    await userEvent.click(screen.getByTestId('edit-event-delete-confirm'));
    await waitFor(() => expect(calendar.events).toEqual([sibling, other]));
    expect(onWrite).not.toHaveBeenCalled();
    expect(onWriteTask).not.toHaveBeenCalled();
  });

  it('offers opt-in tracking on a repeating all-day calendar-only event without a write on open', async () => {
    const event = { id: 'series', calendar: 'r1', title: 'routine', start: at(DAY, 0), end: at(addDays(DAY, 1), 0),
      allDay: true, recurring: true, writable: true };
    calendar.events = [{ ...event }];
    const { onWrite } = setup(TEXT, { ...NO_CALENDAR_IMPORT, calendarOnly: { r1: true } });
    await userEvent.click(await screen.findByRole('button', { name: 'routine' }));
    expect(screen.getByRole('checkbox', { name: 'Completed' })).toBeVisible();
    expect(screen.getByLabelText('Title')).not.toHaveAttribute('readonly');
    expect(screen.getByTestId('edit-event-delete')).toBeVisible();
    expect(onWrite).not.toHaveBeenCalled();
    expect(calendar.events).toEqual([event]);
  });

  it('removes only the scheduled block when Delete from Calendar is chosen for a linked task', async () => {
    calendar.events = [{
      id: 'linked', calendar: 'home', title: 'code', start: at(DAY, 780), end: at(DAY, 840),
      allDay: false, writable: true, url: taskUrl({ vault: 'demo-vault', note: 'day.md', id: 'work' }),
    }];
    const original = TEXT.replace('[minutes::58]', '[minutes::58] <!-- focus-id: work -->');
    const { source, onWriteTask } = setup(original);
    fireEvent.contextMenu(await screen.findByTestId('cal-plan'));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete from Calendar…' }));
    expect(screen.getByTestId('plan-delete-popover')).toHaveTextContent('The task stays in its note');
    await userEvent.click(screen.getByTestId('plan-delete-confirm'));
    await waitFor(() => expect(calendar.events).toHaveLength(0));
    expect(onWriteTask).not.toHaveBeenCalled();
    expect(source()).toBe(original);
  });

  it('deletes the linked task from its original note after confirming on a rescheduled block', async () => {
    const moved = addDays(DAY, 1);
    calendar.events = [{
      id: 'linked', calendar: 'home', title: 'code', start: at(moved, 13 * 60), end: at(moved, 14 * 60),
      allDay: false, writable: true, url: taskUrl({ vault: 'demo-vault', note: 'day.md', id: 'work' }),
    }];
    const user = userEvent.setup();
    const original = TEXT.replace('[minutes::58]', '[minutes::58] <!-- focus-id: work -->');
    const { source, onWriteTask } = setup(original);
    const block = await screen.findByTestId('cal-plan');
    fireEvent.contextMenu(block);
    await user.click(screen.getByRole('menuitem', { name: 'Delete task…' }));
    const confirmation = screen.getByRole('alertdialog', { name: 'Delete the task' });
    expect(confirmation).toHaveTextContent('with its 58m and 1 time block');
    expect(confirmation).toHaveTextContent('Linked events are also removed');
    await user.click(within(confirmation).getByRole('button', { name: 'Keep' }));
    expect(onWriteTask).not.toHaveBeenCalled();

    await user.click(within(block).getByTestId('cal-plan-delete'));
    onWriteTask.mockRejectedValueOnce(new Error('The note changed on disk'));
    await user.click(screen.getByTestId('delete-task-confirm'));
    expect(await screen.findByRole('alert')).toHaveTextContent('The note changed on disk');
    expect(calendar.events).toHaveLength(1);
    expect(source()).toBe(original);

    await user.click(screen.getByTestId('delete-task-confirm'));
    await waitFor(() => expect(screen.queryByTestId('cal-plan')).not.toBeInTheDocument());
    expect(calendar.events).toEqual([]);
    expect(source()).toBe(TEXT.split('\n').filter((_, i) => i !== 1 && i !== 2).join('\n'));
  });

  it('deletes a linked event when its task is deleted from the Calendar day’s task list', async () => {
    calendar.events = [{
      id: 'linked', calendar: 'home', title: 'code', start: at(DAY, 13 * 60), end: at(DAY, 14 * 60),
      allDay: false, writable: true, url: taskUrl({ vault: 'demo-vault', note: 'day.md', id: 'work' }),
    }];
    const user = userEvent.setup();
    setup(TEXT.replace('[minutes::58]', '[minutes::58] <!-- focus-id: work -->'));
    await user.click(dayHead(DAY));
    await screen.findByTestId('cal-plan');
    const side = within(screen.getByTestId('cal-day-tasks'));
    fireEvent.contextMenu(side.getByText('refactor the settings screen'));
    await user.click(screen.getByTestId('focus-menu-delete-task'));
    await user.click(screen.getByTestId('delete-task-confirm'));
    await waitFor(() => expect(screen.queryByTestId('cal-plan')).not.toBeInTheDocument());
    expect(side.queryByText('refactor the settings screen')).not.toBeInTheDocument();
    expect(side.getByText('gym')).toBeInTheDocument();
    expect(calendar.events).toEqual([]);
    await user.click(screen.getByTestId('cal-mode-week'));
  });

  it('opens the current task from a moved plan, autosaves edits on close/retry without a Save button, and updates the grid', async () => {
    const moved = addDays(DAY, 1);
    const event = {
      id: 'code', calendar: 'home', title: 'business', notes: 'An old task name',
      start: at(moved, 13 * 60), end: at(moved, 14 * 60), allDay: false, writable: true,
      url: taskUrl({ vault: 'demo-vault', note: 'day.md', id: 'work' }),
    };
    calendar.events = [event];
    const text = TEXT.replace('[minutes::58]', '[minutes::58] <!-- focus-id: work -->');
    const { onWrite, onWriteTask, onTaskChanged, onOpenDay, source } = setup(text);
    const block = await screen.findByTestId('cal-plan');
    expect(block.closest('[data-date]')).toHaveAttribute('data-date', dayKey(moved));
    expect(block).toHaveTextContent('code13:00–14:00refactor the settings screen');
    expect(block).not.toHaveTextContent('An old task name');
    const user = userEvent.setup();
    await user.dblClick(within(block).getByRole('button', { name: 'code' }));
    expect(onOpenDay).not.toHaveBeenCalled();
    const editor = screen.getByRole('dialog', { name: 'Edit task' });
    expect(within(editor).queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(within(editor).queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    expect(within(editor).getByTestId('edit-task-delete')).toBeInTheDocument();
    expect(within(editor).getByTestId('edit-task-close')).toBeInTheDocument();
    expect(editor).toHaveTextContent(/13:00\s*[–-]\s*14:00/);
    expect(editor).toHaveTextContent('day.md');
    expect(within(editor).getByLabelText('Minutes spent')).toHaveValue('58');
    const description = within(editor).getByLabelText('Description');
    onWriteTask.mockRejectedValueOnce(new Error('The note changed on disk'));
    await user.clear(description);
    await user.type(description, 'review the calendar');
    await user.click(within(editor).getByTestId('edit-task-close'));
    expect(await within(editor).findByRole('alert')).toHaveTextContent('The note changed on disk');
    expect(editor).toBeInTheDocument();
    expect(description).toHaveValue('review the calendar');
    expect(onTaskChanged).not.toHaveBeenCalled();
    await user.click(within(editor).getByTestId('edit-task-retry'));
    await waitFor(() => expect(within(editor).getByTestId('edit-task-status')).toHaveTextContent('Saved'));
    await user.click(within(editor).getByTestId('edit-task-close'));
    await waitFor(() => expect(editor).not.toBeInTheDocument());
    expect(onWriteTask).toHaveBeenLastCalledWith('day.md', expect.any(Function));
    expect(onWrite).not.toHaveBeenCalled();
    expect(source()).toBe(text.replace('refactor the settings screen', 'review the calendar'));
    expect(onTaskChanged).toHaveBeenCalledWith(expect.objectContaining({ path: 'day.md', date: moved, focusId: 'work' }));
    expect(screen.getByTestId('cal-plan')).toHaveTextContent('review the calendar');
    expect(screen.getByTestId('cal-plan').closest('[data-date]')).toHaveAttribute('data-date', dayKey(moved));
  });

  it('keeps Logged sessions collapsed by default and reflects live block edits and deletes on a linked plan', async () => {
    const moved = addDays(DAY, 1);
    calendar.events = [{
      id: 'code-blocks', calendar: 'home', title: 'code', notes: 'refactor the settings screen',
      start: at(moved, 13 * 60), end: at(moved, 14 * 60), allDay: false, writable: true,
      url: taskUrl({ vault: 'demo-vault', note: 'day.md', id: 'work' }),
    }];
    const text = TEXT.replace(
      '- [ ] #daily/code — refactor the settings screen [minutes::58]',
      '- [ ] #daily/code — refactor the settings screen [minutes::58] <!-- focus-id: work -->\n    - 09:00–09:30\n    - 10:00–10:28',
    );
    const { source } = setup(text);
    const block = await screen.findByTestId('cal-plan');
    const user = userEvent.setup();
    await user.dblClick(within(block).getByRole('button', { name: 'code' }));
    const editor = screen.getByRole('dialog', { name: 'Edit task' });
    const toggle = within(editor).getByTestId('edit-task-blocks-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveTextContent('3 blocks · 1h 56m');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await user.click(within(editor).getAllByTestId('edit-block-btn')[0]!);
    fireEvent.change(within(editor).getByTestId('edit-block-end'), { target: { value: '09:45' } });
    await user.click(within(editor).getByTestId('edit-block-save'));
    await waitFor(() => expect(toggle).toHaveTextContent('3 blocks · 2h 11m'));
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(source()).toContain('09:00–09:45');

    await user.click(within(editor).getAllByTestId('delete-block-btn')[1]!);
    await waitFor(() => expect(toggle).toHaveTextContent('2 blocks · 1h 43m'));
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });

  it('finishes and reopens a moved read-only task in real time without rewriting formatting or its scheduled event', async () => {
    const moved = addDays(DAY, 1);
    const event = { id: 'plan', calendar: 'home', title: 'code', notes: 'planned',
      start: at(moved, 13 * 60), end: at(moved, 14 * 60), allDay: false, writable: false,
      url: taskUrl({ vault: 'demo-vault', note: 'day.md', id: 'work' }) };
    calendar.events = [event];
    const original = '---\ndone: 50\n---\n' + TEXT.replace('[minutes::58]', '[due::today]  [minutes::58] <!-- focus-id: work -->');
    const { source, onWrite, onWriteTask, onTaskChanged } = setup(original);
    const user = userEvent.setup();
    await user.dblClick(await screen.findByTestId('cal-plan'));
    const editor = screen.getByRole('dialog', { name: 'Edit task' });
    expect(within(editor).queryByTestId('edit-task-delete')).not.toBeInTheDocument();
    const check = within(editor).getByRole('checkbox', { name: 'Completed' });
    expect(check).not.toBeChecked();

    onWriteTask.mockRejectedValueOnce(new Error('The note changed on disk'));
    await user.click(check);
    expect(await within(editor).findByRole('alert')).toHaveTextContent('The note changed on disk');
    expect(source()).toBe(original);
    expect(check).toBeChecked();

    await user.click(within(editor).getByTestId('edit-task-retry'));
    expect(await screen.findByRole('img', { name: 'Completed' })).toBeInTheDocument();
    expect(source()).toBe(original.replace('done: 50', 'done: 100').replace('- [ ]', '- [x]'));

    await user.click(check);
    await waitFor(() => expect(source()).toBe(original));
    expect(screen.queryByRole('img', { name: 'Completed' })).not.toBeInTheDocument();
    await user.click(within(editor).getByTestId('edit-task-close'));
    await waitFor(() => expect(editor).not.toBeInTheDocument());
    expect(onWrite).not.toHaveBeenCalled();
    expect(onTaskChanged).not.toHaveBeenCalled();
    expect(calendar.events).toEqual([event]);
  });

  it('edits an unlinked event in real time, supports inline delete confirmation, and preserves untouched multiline notes', async () => {
    const event = { id: 'legacy', calendar: 'home', title: 'code', notes: 'plan\nExtra details', start: at(DAY, 13 * 60), end: at(DAY, 15 * 60), allDay: false, writable: true };
    calendar.events = [{ ...event }];
    const { onWrite, onWriteTask } = setup();
    const user = userEvent.setup();
    await user.dblClick(await screen.findByTestId('cal-plan'));
    const editor = screen.getByRole('dialog', { name: 'Edit event' });
    expect(within(editor).queryByRole('button', { name: 'Save' })).not.toBeInTheDocument();
    expect(within(editor).getByRole('checkbox', { name: 'Completed' })).not.toBeChecked();
    expect(within(editor).getByLabelText('Description')).toHaveValue(event.notes);
    const title = within(editor).getByLabelText('Title');
    await user.clear(title);
    expect(title).toHaveAttribute('aria-invalid', 'true');
    await user.click(within(editor).getByTestId('edit-event-close'));
    expect(within(editor).getByTestId('edit-event-close-confirm')).toBeInTheDocument();
    await user.click(within(editor).getByRole('button', { name: 'Keep editing' }));
    await user.type(title, 'planning');
    await user.click(within(editor).getByTestId('edit-event-close'));
    await waitFor(() => expect(editor).not.toBeInTheDocument());
    expect(screen.getByTestId('cal-plan')).toHaveTextContent('planning');
    expect(calendar.events).toEqual([{ ...event, title: 'planning' }]);
    expect(onWrite).not.toHaveBeenCalled();
    expect(onWriteTask).not.toHaveBeenCalled();

    const next = addDays(DAY, 1);
    calendar.events = [{ ...event, title: 'planning', start: at(next, 11 * 60), end: at(next, 13 * 60) }];
    fireEvent(window, new Event('focus'));
    await waitFor(() => {
      const moved = screen.getByTestId('cal-plan');
      expect(moved.closest('[data-date]')).toHaveAttribute('data-date', dayKey(next));
      expect(moved).toHaveTextContent('11:00–13:00');
    });

    await user.dblClick(screen.getByTestId('cal-plan'));
    const reopen = screen.getByRole('dialog', { name: 'Edit event' });
    await user.click(within(reopen).getByTestId('edit-event-delete'));
    await user.click(within(reopen).getByRole('button', { name: 'Keep' }));
    expect(calendar.events).toHaveLength(1);
    await user.click(within(reopen).getByTestId('edit-event-delete'));
    await user.click(within(reopen).getByTestId('edit-event-delete-confirm'));
    await waitFor(() => expect(reopen).not.toBeInTheDocument());
    expect(calendar.events).toEqual([]);
  });

  it('saves consecutive edits inside an open task dialog and guards closing on invalid minutes', async () => {
    calendar.events = [{
      id: 'linked', calendar: 'home', title: 'code', start: at(DAY, 13 * 60), end: at(DAY, 14 * 60),
      allDay: false, writable: true, url: taskUrl({ vault: 'demo-vault', note: 'day.md', id: 'work' }),
    }];
    const text = TEXT.replace('[minutes::58]', '[minutes::58] <!-- focus-id: work -->');
    const { source } = setup(text);
    const user = userEvent.setup();
    await user.dblClick(await screen.findByTestId('cal-plan'));
    const editor = screen.getByRole('dialog', { name: 'Edit task' });
    await user.click(within(editor).getByRole('radio', { name: 'sport' }));
    await waitFor(() => expect(source()).toContain('#daily/sport — refactor the settings screen [minutes::58]'));
    await user.click(within(editor).getByRole('button', { name: '+15' }));
    await waitFor(() => expect(source()).toContain('#daily/sport — refactor the settings screen [minutes::73]'));

    const minutes = within(editor).getByTestId('edit-task-minutes');
    await user.clear(minutes);
    await user.type(minutes, '1.5');
    expect(minutes).toHaveAttribute('aria-invalid', 'true');
    await user.click(within(editor).getByTestId('edit-task-close'));
    expect(within(editor).getByTestId('edit-task-close-confirm')).toBeInTheDocument();
    await user.click(within(editor).getByTestId('edit-task-discard'));
    await waitFor(() => expect(editor).not.toBeInTheDocument());
    expect(source()).toContain('[minutes::73]');
  });

  it('offers unlink vs delete inside a linked task editor without losing the note on Remove from Calendar', async () => {
    calendar.events = [{
      id: 'linked', calendar: 'home', title: 'code', start: at(DAY, 13 * 60), end: at(DAY, 14 * 60),
      allDay: false, writable: true, url: taskUrl({ vault: 'demo-vault', note: 'day.md', id: 'work' }),
    }];
    const text = TEXT.replace('[minutes::58]', '[minutes::58] <!-- focus-id: work -->');
    const { source } = setup(text);
    const user = userEvent.setup();
    await user.dblClick(await screen.findByTestId('cal-plan'));
    const editor = screen.getByRole('dialog', { name: 'Edit task' });
    await user.click(within(editor).getByTestId('edit-task-delete'));
    await user.click(within(editor).getByTestId('edit-task-remove-plan'));
    await waitFor(() => expect(editor).not.toBeInTheDocument());
    expect(calendar.events).toEqual([]);
    expect(source()).toBe(text);
  });

  it('keeps < Today > mounted in constant order before the title and preserves grid node and scrollTop across weeks', () => {
    const { column } = setup();
    const prev = screen.getByTestId('cal-prev');
    const todayBtn = screen.getByTestId('cal-today');
    const next = screen.getByTestId('cal-next');
    const heading = screen.getByTestId('cal-title');
    expect(Boolean(prev.compareDocumentPosition(todayBtn) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(todayBtn.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(next.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(todayBtn).toBeEnabled();
    expect(todayBtn).not.toHaveAttribute('aria-current');

    draw(column, 10 * 60, 11 * 60);
    expect(screen.getByTestId('block-popover')).toBeInTheDocument();
    const grid = screen.getByTestId('cal-grid');
    grid.scrollTop = 240;
    fireEvent.click(next);
    expect(screen.getByTestId('cal-grid')).toBe(grid);
    expect(grid.scrollTop).toBe(240);
    expect(screen.queryByTestId('block-popover')).not.toBeInTheDocument();
    expect(screen.getByTestId('cal-today')).toHaveAttribute('aria-current', 'date');
    expect(screen.getByTestId('cal-today')).toBeEnabled();
  });

  it('adds a task to a day of the week, with no time yet', async () => {
    const user = userEvent.setup();
    const { onWrite } = setup();
    await user.click(screen.getByTestId('cal-new-task'));
    expect(screen.getByTestId('new-task-text')).toHaveFocus();
    await user.click(document.querySelector(`[data-testid="new-task-day"][data-date="${dayKey(DAY)}"]`) as HTMLElement);
    expect(screen.getByTestId('new-task-text')).toHaveFocus();
    await user.click(screen.getByRole('radio', { name: 'book' }));
    expect(screen.getByTestId('new-task-text')).toHaveFocus();
    await user.keyboard('read 30 pages');
    await user.click(screen.getByTestId('new-task-add'));
    const call = onWrite.mock.calls.at(-1);
    expect(call?.[0]).toEqual(DAY);
    expect(call?.[1](TEXT)).toBe(TEXT.replace('    - 12:30–13:00\n', '    - 12:30–13:00\n- [ ] #daily/book — read 30 pages\n'));
  });
});

it('reveals an assistant block date once without taking over later calendar navigation', async () => {
  const onFocusDate = vi.fn();
  const props = { dayOf, textOf, categories: ['code'], timer: timer(), onStartTimer: vi.fn(), onOpenDay: vi.fn(), onWrite: vi.fn().mockResolvedValue(undefined), onWriteTask: vi.fn(), onTaskChanged: vi.fn(), onDeleteDailyTask: vi.fn(), vault: 'copy', planCalendars: {}, onChooseCalendar: vi.fn(), onFocusDate };
  const view = render(<CalendarView {...props} focusDate={{ time: new Date(2026, 11, 1, 9).getTime(), token: 1 }} />);
  expect(screen.getByTestId('cal-view')).toHaveAttribute('data-mode', 'day');
  expect(screen.getByTestId('cal-view')).toHaveAttribute('data-start', '2026-12-01');
  await waitFor(() => expect(onFocusDate).toHaveBeenCalledOnce());
  view.rerender(<CalendarView {...props} />);
  fireEvent.click(screen.getByTestId('cal-next'));
  expect(screen.getByTestId('cal-view')).toHaveAttribute('data-start', '2026-12-02');
  view.rerender(<CalendarView {...props} />);
  expect(screen.getByTestId('cal-view')).toHaveAttribute('data-start', '2026-12-02');
});

it('changes the calendar zone, places an event in its new day, and saves a newly drawn plan at that wall time', async () => {
  const anchor = Date.parse('2026-11-17T20:00:00Z');
  calendar.events = [{ id: 'one', title: 'Design review', calendar: 'work', start: Date.parse('2026-11-18T02:00:00Z'), end: Date.parse('2026-11-18T03:00:00Z'), allDay: false, writable: true }];
  const save = vi.fn<(zone?: string) => Promise<void>>().mockRejectedValueOnce(new Error('Settings busy')).mockResolvedValue(undefined);
  const write = vi.fn((_date: Date, edit: (text: string) => string) => { edit(TEXT); return Promise.resolve('november.md'); });
  function Display() {
    const [zone, setZone] = useState<string | undefined>('America/Los_Angeles');
    return <CalendarView timeZone={zone} onSaveTimeZone={async (next) => { await save(next); setZone(next); }}
      focusDate={{ time: anchor, token: 1 }} dayOf={dayOf} textOf={textOf} categories={['code']} timer={timer()} onStartTimer={vi.fn()} onOpenDay={vi.fn()}
      onWrite={write} onWriteTask={vi.fn()} onTaskChanged={vi.fn()} onDeleteDailyTask={vi.fn()} vault="copy" planCalendars={{}} onChooseCalendar={vi.fn()} />;
  }
  render(<Display />);
  expect(await screen.findByTestId('cal-plan')).toHaveTextContent('18:00–19:00');
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', {name:'Calendar time zone'}));
  await user.type(screen.getByRole('searchbox', {name:'Search time zones'}), 'Tokyo');
  const choice = screen.getByRole('button', {name: 'Asia/Tokyo'});
  await user.click(choice);
  expect(screen.getByRole('alert')).toHaveTextContent('Settings busy');
  expect(screen.getByTestId('cal-time-zone')).toHaveTextContent('Los Angeles');
  await user.click(choice);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByTestId('cal-plan')).toBeNull();
  await user.click(screen.getByTestId('cal-next'));
  expect(await screen.findByTestId('cal-plan')).toHaveTextContent('11:00–12:00');
  draw(screen.getByTestId('cal-col'), 13 * 60, 14 * 60);
  await user.type(screen.getByTestId('pick-new'), 'Schedule in Tokyo');
  await user.click(screen.getByTestId('block-save'));
  await waitFor(() => expect(calendar.events).toHaveLength(2));
  expect(calendar.events[1]).toMatchObject({ timeZone: 'Asia/Tokyo', start: Date.parse('2026-11-18T04:00:00Z'), end: Date.parse('2026-11-18T05:00:00Z') });
  expect(dayKey(write.mock.calls[0]![0])).toBe('2026-11-18');
  await user.click(screen.getByTestId('cal-time-zone'));
  await user.click(screen.getByRole('button', { name: /Follow Mac time zone/ }));
  expect(save).toHaveBeenLastCalledWith(undefined);
});

it('offers focus on the highlighted calendar day when the Mac is on another date', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const instant = Date.parse('2026-11-17T21:00:00Z');
    vi.setSystemTime(instant);
    const local = today();
    const zone = sameDay(local, calendarDay(instant, 'Asia/Tokyo')) ? 'America/Los_Angeles' : 'Asia/Tokyo';
    const viewed = calendarDay(instant, zone);
    const onStart = vi.fn();
    calendar.events = [{
      id: 'plan', calendar: 'home', title: 'code', start: calendarInstant(viewed, 600, zone), end: calendarInstant(viewed, 630, zone),
      allDay: false, writable: true, url: taskUrl({ vault: 'copy', note: dayKey(viewed), id: 'work' }),
    }];
    const note = (date: Date) => `### Tasks
- [ ] #daily/code — ${dayKey(date)} task <!-- focus-id: work -->
`;
    const data = (date: Date) => ({ date, path: dayKey(date), day: parseDay(note(date)) });
    const text = (path: string) => path === dayKey(local) ? note(local) : note(viewed);
    render(<CalendarView timeZone={zone} focusDate={{ time: instant, token: 1 }} dayOf={data} textOf={text} categories={['code']}
      timer={timer()} onStartTimer={onStart} onOpenDay={vi.fn()} onWrite={vi.fn()} onWriteTask={vi.fn()} onTaskChanged={vi.fn()} onDeleteDailyTask={vi.fn()} vault="copy" planCalendars={{}} onChooseCalendar={vi.fn()} />);
    expect(screen.getByTestId('cal-view')).toHaveAttribute('data-start', dayKey(viewed));
    expect(screen.getByTestId('cal-day-head')).toHaveClass('is-today');
    expect(screen.getByTestId('cal-day-task')).toHaveTextContent(dayKey(viewed));
    expect(screen.getByRole('button', { name: /^Focus on/ })).toBeEnabled();
    fireEvent.contextMenu(await screen.findByTestId('cal-plan'));
    fireEvent.click(screen.getByTestId('focus-start'));
    expect(onStart).toHaveBeenCalledWith(viewed, expect.objectContaining({ label: dayKey(viewed) + ' task' }), { mode: 'stopwatch' });
    fireEvent.click(screen.getByText('Start focus…'));
    expect(await screen.findByTestId('pick-task')).toHaveTextContent(dayKey(viewed));
  } finally { vi.useRealTimers(); }
});

it('rejects a plan in a skipped hour before creating its task or event', async () => {
  const write = vi.fn(), zone = 'America/Los_Angeles';
  render(<CalendarView timeZone={zone} focusDate={{ time: Date.parse('2026-03-08T18:00:00Z'), token: 1 }}
    dayOf={dayOf} textOf={textOf} categories={['code']} timer={timer()} onStartTimer={vi.fn()} onOpenDay={vi.fn()}
    onWrite={write} onWriteTask={vi.fn()} onTaskChanged={vi.fn()} onDeleteDailyTask={vi.fn()} vault="copy" planCalendars={{}} onChooseCalendar={vi.fn()} />);
  fireEvent.click(screen.getByTestId('cal-activity'));
  expect(await screen.findByTestId('cal-planned')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Close daily activity' }));
  fireEvent.click(screen.getByTestId('cal-fold-early'));
  fireEvent.pointerDown(screen.getByTestId('cal-col'), { button: 0, clientY: 2.5 * HOUR });
  fireEvent.pointerUp(window, { clientY: 2.5 * HOUR });
  const user = userEvent.setup();
  await user.type(screen.getByTestId('pick-new'), 'Skipped time');
  await user.click(screen.getByTestId('block-save'));
  expect(screen.getByTestId('cal-warning')).toHaveTextContent('does not exist');
  expect(write).not.toHaveBeenCalled();
  expect(calendar.events).toHaveLength(0);
});

it('shows the logged total in the header and opens a complete weekly breakdown on demand', async () => {
  const week = 'Calendar/Week.md';
  const open = vi.fn();
  render(<CalendarView
    timeZone="UTC" focusDate={{ time: DAY.getTime(), token: 2 }}
    dayOf={dayOf} textOf={textOf} categories={['code', 'sport']} timer={timer()} timerEnabled={false}
    onStartTimer={vi.fn()} onOpenDay={vi.fn()} onOpenLinkedNote={open} weekNote={() => week}
    onWrite={vi.fn()} onWriteTask={vi.fn()} onTaskChanged={vi.fn()} onDeleteDailyTask={vi.fn()} vault="copy" planCalendars={{}} onChooseCalendar={vi.fn()} />);
  const user = userEvent.setup();
  if (screen.getByTestId('cal-view').dataset.mode === 'day') await user.click(screen.getByTestId('cal-mode-week'));
  const trigger = screen.getByRole('button', { name: 'Show weekly activity' });
  expect(trigger).toHaveTextContent('1h 28m logged');
  expect(screen.queryByText('Productive')).toBeNull();
  await user.click(trigger);
  const summary = within(screen.getByRole('dialog', { name: 'Weekly activity' }));
  expect(summary.getByText('code').parentElement).toHaveTextContent('code58m');
  expect(summary.getByText('sport')).toBeVisible();
  expect(summary.getByText('1 of 2 tasks done')).toBeVisible();
  await user.click(summary.getByRole('button', { name: 'Close weekly activity' }));
  expect(trigger).toHaveFocus();
  await user.click(trigger);
  await user.click(screen.getByRole('button', { name: 'Open weekly note' }));
  expect(open).toHaveBeenCalledWith(week);
});

it('sets both day boundaries, preserves a failed draft, and temporarily unfolds the saved range', async () => {
  const save = vi.fn<(value: Hours) => Promise<void>>().mockRejectedValueOnce(new Error('Settings busy')).mockResolvedValue(undefined);
  function Display() {
    const [hours, setHours] = useState(DEFAULT_HOURS);
    return <CalendarView dayHours={hours} onSaveDayHours={async (next) => { await save(next); setHours(next); }}
      dayOf={dayOf} textOf={textOf} categories={['code']} timer={timer()} timerEnabled={false}
      onStartTimer={vi.fn()} onOpenDay={vi.fn()} onWrite={vi.fn()} onWriteTask={vi.fn()}
      onTaskChanged={vi.fn()} onDeleteDailyTask={vi.fn()} vault="copy" planCalendars={{}} onChooseCalendar={vi.fn()} />;
  }
  render(<Display />);
  const user = userEvent.setup();
  const early = screen.getByTestId('cal-fold-early');
  const late = screen.getByTestId('cal-fold-late');
  fireEvent.contextMenu(late);
  const pickHour = async (trigger: HTMLElement, value: string) => {
    await user.click(trigger);
    const dialog = screen.getByRole('dialog');
    const listbox = within(dialog).getByRole('listbox');
    const option = within(listbox).getAllByRole('option').find((opt) => opt.getAttribute('data-value') === value);
    expect(option).toBeDefined();
    await user.click(option!);
  };
  const end = screen.getByLabelText('Day ends');
  expect(end).toHaveFocus();
  await pickHour(screen.getByLabelText('Day starts'), '480');
  await pickHour(end, '1380');
  await act(async () => { await flushAll(); });
  expect(screen.getByRole('alert')).toHaveTextContent('Settings busy');
  expect(end).toHaveAttribute('data-value', '1380');
  expect(early).toHaveAttribute('title', 'Show 00:00–07:00');
  await user.click(screen.getByRole('button', {name: 'Retry'}));
  await act(async () => { await flushAll(); });
  expect(save).toHaveBeenLastCalledWith({ first: 480, last: 1380 });
  await user.click(screen.getByLabelText('Close day hours'));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(early).toHaveAttribute('title', 'Show 00:00–08:00');
  expect(late).toHaveAttribute('title', 'Show 23:00–24:00');
  await user.click(early);
  expect(early).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText('00:00')).toBeVisible();
  await user.click(early);
  expect(screen.queryByText('00:00')).toBeNull();
  await user.click(screen.getByTestId('cal-day-hours'));
  await pickHour(screen.getByLabelText('Day starts'), '0');
  await pickHour(screen.getByLabelText('Day ends'), '1440');
  await act(async () => { await flushAll(); });
  expect(screen.queryByTestId('cal-fold-early')).toBeNull();
  expect(screen.queryByTestId('cal-fold-late')).toBeNull();
  expect(screen.getByTestId('cal-day-hours')).toHaveAttribute('aria-label', 'Day hours, 00:00 to 24:00');
});

it('keeps a paused countdown and an elapsed stopwatch distinct in the timer readout', async () => {
  const api = timer();
  const task = { path: 'day.md', day: '2026-12-01', line: 1, label: 'Review the schedule', category: 'code' };
  const since = Date.now() - 2_123_000;
  const props = { timer: api, tasks: [], categories: ['code'], onStart: vi.fn() };
  api.state = pause(start(initialTimer(), since, { id: 'round', task, mode: 'pomodoro', minutes: 42 }), since + 2_123_000);
  const { rerender } = render(<TimerCard {...props} />);
  expect(screen.getByRole('timer', { name: 'Time remaining' })).toHaveTextContent('6:37');
  expect(screen.getByRole('progressbar', { name: 'Round elapsed' })).toHaveAttribute('aria-valuenow', '84');
  expect(screen.getByText('Paused')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Resume' }));
  expect(api.resume).toHaveBeenCalledOnce();
  api.state = pause(start(initialTimer(), since, { id: 'watch', task, mode: 'stopwatch' }), since + 2_123_000);
  rerender(<TimerCard {...props} />);
  expect(screen.getByRole('timer', { name: 'Time elapsed' })).toHaveTextContent('35:23');
  expect(screen.queryByRole('progressbar')).toBeNull();
});

it('creates and edits calendar events with Periodic notes off, leaving even existing linked tasks untouched', async () => {
  const readDay = vi.fn(dayOf), readText = vi.fn(textOf), write = vi.fn(), open = vi.fn();
  const linked = { id: 'existing', calendar: 'home', title: 'Linked event', start: at(DAY, 600), end: at(DAY, 630), allDay: false, writable: true,
    url: taskUrl({ vault: 'copy', note: 'day.md', id: 'work' }) };
  calendar.events = [linked];
  render(<CalendarView periodicEnabled={false} focusDate={{ time: DAY.getTime(), token: 1 }} dayOf={readDay} textOf={readText}
    categories={['code']} timer={timer()} onStartTimer={vi.fn()} onOpenDay={open} onWrite={write} onWriteTask={write}
    onTaskChanged={vi.fn()} onDeleteDailyTask={vi.fn()} vault="copy" planCalendars={{}} onChooseCalendar={vi.fn()} />);
  const user = userEvent.setup();
  for (const id of ['cal-open-day', 'cal-new-task', 'cal-day-tasks', 'cal-activity', 'timer-start']) expect(screen.queryByTestId(id)).toBeNull();
  await user.dblClick(await screen.findByTestId('cal-plan'));
  const editor = screen.getByRole('dialog', { name: 'Edit event' });
  expect(editor).toBeVisible();
  await user.keyboard('{Escape}');
  draw(screen.getByTestId('cal-col'), 13 * 60, 14 * 60);
  await user.type(screen.getByRole('textbox', { name: 'Event name' }), 'Library visit');
  await user.click(screen.getByTestId('block-save'));
  await waitFor(() => expect(calendar.events).toHaveLength(2));
  expect(calendar.events[1]).toMatchObject({ title: 'Library visit', calendar: 'home' });
  expect(calendar.events[1]?.url).toBeFalsy();
  await user.click(screen.getByTestId('cal-day-head'));
  expect(screen.getByTestId('cal-view')).toHaveAttribute('data-mode', 'week');
  expect(open).not.toHaveBeenCalled();
  expect(readDay).not.toHaveBeenCalled();
  expect(readText).not.toHaveBeenCalled();
  expect(write).not.toHaveBeenCalled();
});

it('moves a task across calendars in EditTask without remounting or losing unsaved typing, and rolls back on failure', async () => {
  const user = userEvent.setup();
  calendar.crossSourceNewId = true;
  calendar.events = [{
    id: 'linked-1',
    calendar: 'home',
    title: 'code',
    notes: 'refactor the settings screen',
    start: at(DAY, 780),
    end: at(DAY, 840),
    allDay: false,
    writable: true,
    url: taskUrl({ vault: 'demo-vault', note: 'day.md', id: 'work' }),
  }];
  const original = TEXT.replace('[minutes::58]', '[minutes::58] <!-- focus-id: work -->');
  setup(original);
  await user.dblClick(await screen.findByTestId('cal-plan'));

  // Type an unsaved edit before moving calendars across sources (ID changes).
  const desc = screen.getByTestId('edit-task-text');
  fireEvent.change(desc, { target: { value: 'refactor the settings screen now' } });
  const calTrigger = screen.getByTestId('edit-event-calendar');
  expect(calTrigger).toHaveAttribute('data-value', 'home');

  await user.click(calTrigger);
  await user.click(screen.getByRole('option', { name: 'Sport' }));
  await waitFor(() => expect(calendar.events[0]?.calendar).toBe('sport'));
  expect(calendar.events[0]?.id).toBe('linked-1-moved');
  // EditTask stayed mounted and preserved the live description input.
  expect(screen.getByTestId('edit-task-text')).toHaveValue('refactor the settings screen now');
  expect(screen.getByTestId('edit-event-calendar')).toHaveAttribute('data-value', 'sport');

  // Failed move keeps the previous calendar and announces the error.
  calendar.failUpdate = 'Calendar offline';
  await user.click(screen.getByTestId('edit-event-calendar'));
  await user.click(screen.getByRole('option', { name: 'Home' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Calendar offline');
  expect(screen.getByTestId('edit-event-calendar')).toHaveAttribute('data-value', 'sport');
});

it('previews category calendar immediately before typing in QuickPlan and keeps manual calendar overrides locked', async () => {
  const user = userEvent.setup();
  const { column } = setup('### Tasks\n');
  await screen.findByTestId('cal-grid');
  draw(column, 18 * 60, 19 * 60);
  const popover = screen.getByTestId('block-popover');

  // Empty day shows category chips right away; clicking 'sport' previews Sport calendar before typing.
  expect(within(popover).getByTestId('plan-calendar')).toHaveAttribute('data-value', 'home');
  await user.click(within(popover).getByRole('radio', { name: 'sport' }));
  expect(within(popover).getByTestId('plan-calendar')).toHaveAttribute('data-value', 'sport');
  expect(within(popover).getByTestId('block-save')).toBeDisabled();

  // Manually picking Home locks the calendar even if category changes again.
  await user.click(within(popover).getByTestId('plan-calendar'));
  await user.click(screen.getByRole('option', { name: 'Home' }));
  expect(within(popover).getByTestId('plan-calendar')).toHaveAttribute('data-value', 'home');

  await user.click(within(popover).getByRole('radio', { name: 'code' }));
  await user.click(within(popover).getByRole('radio', { name: 'sport' }));
  expect(within(popover).getByTestId('plan-calendar')).toHaveAttribute('data-value', 'home');
});

describe('private project tasks on Calendar', () => {
  const task = { id: 'print', title: 'Print postcards', due: '2026-12-31', done: false };
  const project: Project = {
    id: 'guide', details: { name: 'Field guide', business: '', phase: 'active', category: 'general', pinned: false, brief: '', next: '' },
    shared: true, sources: [], documents: {}, tasks: [task, { id: 'later', title: 'Undated', done: false }],
  };
  const archived: Project = { ...project, id: 'old', details: { ...project.details, name: 'Old', phase: 'archived' } };
  function renderProjects(periodicEnabled: boolean) {
    const write = vi.fn(), openProject = vi.fn();
    const catalog = { revision: 2, projects: [project, archived] };
    const change = vi.fn<CalendarBusiness['change']>().mockResolvedValue(catalog);
    const reload = vi.fn<CalendarBusiness['reload']>().mockResolvedValue(catalog);
    const view = (projects: Project[]) => <CalendarView business={{ projects, busy: false, loading: false, error: '', change, reload, openProject }}
      periodicEnabled={periodicEnabled} timeZone="America/Los_Angeles" focusDate={{ time: Date.parse('2027-01-01T04:30:00Z'), token: 1 }}
      dayOf={dayOf} textOf={textOf} categories={['book']} timer={timer()} onStartTimer={vi.fn()} onOpenDay={vi.fn()}
      onWrite={write} onWriteTask={write} onTaskChanged={vi.fn()} onDeleteDailyTask={vi.fn()} vault="demo" planCalendars={{}} onChooseCalendar={vi.fn()} />;
    const { rerender } = render(view(catalog.projects));
    return { user: userEvent.setup(), write, change, reload, openProject, show: (projects: Project[]) => rerender(view(projects)) };
  }

  it('keeps dates on the same Day and Week without Periodic notes or Apple access, including edits and reopening', async () => {
    calendar.access = 'denied';
    const { user, change, write, openProject, show } = renderProjects(false);
    const button = (name: string) => screen.getByRole('button', { name });
    expect(screen.getByTestId('cal-view')).toHaveAttribute('data-start', task.due);
    expect(screen.queryByText('Undated')).toBeNull();
    await user.click(button('Open Field guide in Business'));
    expect(openProject).toHaveBeenCalledWith(project.id, false);
    await user.click(button('Complete Print postcards'));
    expect(change).toHaveBeenCalledWith({ type: 'task', project: project.id, task: task.id, title: task.title, due: task.due, done: true });
    show([{ ...project, tasks: [{ ...task, done: true }] }]);
    await user.click(screen.getByTestId('cal-mode-week'));
    expect(screen.getByText(task.title).closest('[data-date]')).toHaveAttribute('data-date', task.due);
    await user.click(button('Open Field guide in Business'));
    expect(openProject).toHaveBeenLastCalledWith(project.id, true);
    await user.click(button('Reopen Print postcards'));
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ task: task.id, done: false }));
    show([project]);
    await user.click(button('Edit Print postcards'));
    const sheet = within(await screen.findByRole('dialog', { name: 'Edit task' }));
    fireEvent.change(sheet.getByLabelText('Due date'), { target: { value: '2027-01-02' } });
    await user.click(sheet.getByRole('button', { name: 'Save changes' }));
    expect(change).toHaveBeenLastCalledWith(expect.objectContaining({ task: task.id, due: '2027-01-02' }));
    expect(write).not.toHaveBeenCalled();
    expect(calendar.events).toEqual([]);
  });

  it('retains the selected project, day and title on failure and never falls back to a note or event', async () => {
    const { user, change, write, reload, show } = renderProjects(true);
    await user.click(screen.getByTestId('cal-mode-week'));
    await user.click(screen.getByTestId('cal-new-task'));
    const projectPicker = screen.getByRole('combobox', { name: 'Project' });
    expect(projectPicker).toHaveTextContent('Daily note');
    await user.click(projectPicker);
    expect(screen.queryByRole('option', { name: 'Old' })).toBeNull();
    await user.click(screen.getByRole('option', { name: 'Field guide' }));
    expect(screen.queryByRole('radiogroup', { name: 'Category' })).toBeNull();
    await user.click(screen.getAllByTestId('new-task-day').find(el => el.dataset.date === '2027-01-01')!);
    await user.type(screen.getByTestId('new-task-text'), 'Proofread');
    await act(async () => { await expect(flushAll()).rejects.toThrow('A save failed'); });
    expect(screen.getByRole('alert')).toHaveTextContent('Save your project edits');
    change.mockRejectedValueOnce(new Error('Disk full'));
    await user.click(screen.getByTestId('new-task-add'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Disk full');
    expect(screen.getByTestId('new-task-text')).toHaveValue('Proofread');
    await user.click(screen.getByRole('button', { name: 'Refresh projects' }));
    expect(reload).toHaveBeenCalledOnce();
    show([]);
    expect(screen.getByTestId('new-task-add')).toBeDisabled();
    show([project]);
    await user.click(screen.getByTestId('new-task-add'));
    expect(change).toHaveBeenCalledTimes(2);
    expect(change).toHaveBeenLastCalledWith({ type: 'task', project: project.id, title: 'Proofread', done: false, due: '2027-01-01' });
    expect(screen.queryByTestId('new-task')).toBeNull();
    expect(write).not.toHaveBeenCalled();
    expect(calendar.events).toEqual([]);
  });
});
