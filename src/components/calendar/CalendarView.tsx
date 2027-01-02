import { CalendarGlyph } from './CalendarGlyph';
import { CalendarProjectStatus, CalendarProjectTasks } from './CalendarProjectTasks';
import { useCalendarBusiness, type CalendarBusiness } from './calendarBusiness';
import type { TaskEntry } from '../../lib/projectTasks';
import { loadScreen } from '../workspace/loadScreen';
import { useTaskColor } from '../CategoryColors';
import { usePluginDisplay } from '../workspace/PluginDisplay';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { addDays, formatDate, isoWeek, parseDate, sameDay, startOfWeek } from '../../lib/dates';
import { parseTasks, toggleTask } from '../../lib/dashboard';
import { calendarOnlySource, occurrenceFocusId, occurrenceTask, dailyCalendarTasks, trackOccurrence, NO_CALENDAR_IMPORT, type DailyCalendarImport } from '../../lib/dailyCalendarImport';
import { textIdentity } from '../../lib/text';
import { formatMinutes, parseDay, type DaySubtask, type TimeBlock } from '../../lib/day';
import type { CalendarEvent, CalendarEventChange } from '../../lib/api';
import type { DayCreationsSnapshot } from '../../lib/dayCreations';
import { allDayOn, calendarFor, parseTaskUrl, planText, planTimes, plansOn, taskUrl, type PlanBlock, type TaskLink } from '../../lib/plans';
import { rollup, type DayEntry } from '../../lib/rollup';
import { calendarDay, calendarDayStart, calendarQueryRange, systemCalendarZone } from '../../lib/calendarZone';
import { allowMacCalendars, calendarAccessActionLabel, isBlockedCalendarAccess } from '../../lib/calendarPermission';
import { CalendarSources } from './CalendarSources';
import { reason } from './useNoteWriter';
import { CalendarZonePicker } from './CalendarZonePicker';
import { useNow } from './useNow';
import { DEFAULT_HOURS, shownHours, type Hours } from '../../lib/schedule';
import { CalendarActivity, CalendarDayHours } from './CalendarDetails';
import { addTask, syncPlanDone } from '../../lib/edits';
import { addSubtask, addTaskWithFocusId, confirmedStepLine, deleteBlock, deleteSubtask, editBlock, editSubtask, editTask, findTask, focusIdOf, newTaskLabel, withFocusId, type TaskEdit } from '../../lib/timeblocks';
import { dayKey } from '../../lib/timer';
import { CountUp } from '../periodic/motion';
import { primeChime } from './chime';
import { TimeGrid, type Column, type GridPlan } from './TimeGrid';
import { FocusMenu, type FocusHow } from './FocusMenu';
import { NewTask } from './NewTask';
import { EventCalendarField, EventTimingFields, FirstCheckInFields, type FirstCheckIn } from './EventFields';
import { DeleteTask, EditEvent, EditTask } from './TaskDialogs';
import { calendarTaskLookup, taskRefs } from './taskRefs';
import { TimerCard } from './Timer';
import type { DayTaskRef, DeleteDailyTask, TaskChange, TaskChoice, TaskDeletion } from './types';
import { usePlans } from './usePlans';
import type { TimerApi } from './useTimer';
import '../periodic/periodic.css';
import './calendar.css';

const ProjectTaskSheet = loadScreen(async () => {
  await import('../projects/business.css');
  return (await import('../projects/ProjectTasks')).TaskSheet;
});

interface Props {
  business?: CalendarBusiness;
  calendarImport?: DailyCalendarImport;
  occurrenceNotes?: ReadonlyMap<string, string>;
  /** A newly saved assistant block reveals its date once; ordinary navigation remains local. */
  focusDate?: { time: number; token: number };
  onFocusDate?: () => void;
  timerEnabled?: boolean;
  periodicEnabled?: boolean;
  onManageCategories?: () => void;
  timeZone?: string;
  dayHours?: Hours;
  onSaveDayHours?: (hours: Hours) => Promise<void>;
  weekNote?: (date: Date) => string | undefined;
  onSaveTimeZone?: (zone: string | undefined) => Promise<void>;
  /** The day behind a date: its note, if it has one, and what the note holds. */
  dayOf: (date: Date) => DayEntry;
  /** A note's text as the app last read or wrote it. */
  textOf: (path: string) => string | undefined;
  resolveTaskPath?: (path: string, focusId: string) => string;
  /** The task categories the vault uses, most used first. */
  categories: string[];
  timer: TimerApi;
  /** Starts the timer on a task: as the timer card is set, or as a right-click asked. */
  onStartTimer: (date: Date, choice: TaskChoice, how?: FocusHow) => void;
  /** Opens a day's page. */
  onOpenDay: (date: Date, newTab?: boolean) => void;
  onOpenLinkedNote?: (path: string, newTab?: boolean) => void;
  /** Shared incremental day creations index for day header cues and hover preview card. */
  dayCreations?: DayCreationsSnapshot;
  onBrowseNotes?: (dateIso: string) => void;
  /** Opens the Day Creations visual showcase for a civil date (`⌘⇧Click`, `⌥Click`, or popover action). */
  onOpenCreations?: (dateIso: string, newTab?: boolean) => void;
  /** Changes a day's note, creating it with built-in starting text first. The note's path once the change is in it. */
  onWrite: (date: Date, edit: (text: string) => string, failed: string) => Promise<string | undefined>;
  onWriteTask: (path: string, edit: (text: string) => string) => Promise<unknown>;
  /** A task edited here, once its note holds the change. */
  onTaskChanged: (change: TaskChange) => void | Promise<void>;
  onDeleteDailyTask: DeleteDailyTask;
  /** The open vault's name, which a plan's link in Calendar carries. */
  vault: string;
  /** Explicit per-vault category-to-calendar mappings configured in Settings -> Calendar. */
  categoryCalendars?: Record<string, string>;
  /** The Apple Calendar last chosen for each category's plans, by calendar id. */
  planCalendars: Record<string, string>;
  onChooseCalendar: (category: string, calendar: string) => void;
  /** Why the last change didn't reach its note, if it didn't. */
  warning?: string;
  permissionDismissed?: boolean;
  hidePermissionBanner?: boolean;
  onDismissPermission?: () => void;
  onClearPermissionDismissed?: () => void;
}

type Mode = 'week' | 'day';
// Where the calendar was, so coming back to it shows the same week or day. Kept for the session.
let remembered: { mode: Mode; date?: string } = { mode: 'week' };

function column(entry: DayEntry, textOf: Props['textOf'], events: CalendarEvent[], zone: string, resolve: (plan: PlanBlock, entry: DayEntry) => GridPlan): Column {
  const { date } = entry;
  const text = entry.path === undefined ? undefined : textOf(entry.path);
  return {
    date, path: entry.path, key: dayKey(date),
    allDay: allDayOn(events, date).map(event => resolve({
      event, key: JSON.stringify([event.calendar, event.id, event.originalStart, event.start]), start: 0, end: 1440, cut: true, link: parseTaskUrl(event.url),
    }, entry)),
    plans: plansOn(events, date, zone).map(plan => resolve(plan, entry)),
    tasks: taskRefs(entry, text),
    total: entry.day?.totals.logged ?? 0,
  };
}

function occurrenceDay(event: CalendarEvent, zone: string) {
  return event.allDay ? addDays(new Date(event.start), 0) : calendarDay(event.start, zone);
}

/**
 * The calendar: a week or a day of Apple Calendar, as Calendar and Senioro show it, with the
 * focus timer and the minutes the daily notes log. Drawing on it plans a task: an event in
 * Calendar, never minutes in the note. The note's time blocks aren't drawn: they are the timer's
 * record, and the minutes are what counts.
 */
export function CalendarView({ business: catalog, occurrenceNotes, calendarImport = NO_CALENDAR_IMPORT, onManageCategories, dayHours = DEFAULT_HOURS, onSaveDayHours, weekNote, timeZone, onSaveTimeZone, focusDate, onFocusDate, dayOf, textOf, resolveTaskPath, categories, timer, timerEnabled: configuredTimer = true, periodicEnabled = true, onStartTimer, onOpenDay, onOpenLinkedNote, dayCreations, onBrowseNotes, onOpenCreations, onWrite, onWriteTask, onTaskChanged, onDeleteDailyTask, vault, categoryCalendars, planCalendars, onChooseCalendar, warning, permissionDismissed, hidePermissionBanner = false, onDismissPermission, onClearPermissionDismissed }: Props) {
  const business = useCalendarBusiness(catalog);
  const timerEnabled = periodicEnabled && configuredTimer;
  const toneOf = useTaskColor();
  const display = usePluginDisplay('calendar');
  const [mode, setMode] = useState<Mode>(display.defaultView === 'Week' ? 'week' : display.defaultView === 'Day' ? 'day' : remembered.mode);
  const [fitHours, setFitHours] = useState(display.density === 'compact');
  const clock = useNow(true, 30_000);
  const { local, zone, now } = useMemo(() => {
    const local = systemCalendarZone(), zone = timeZone ?? local;
    return { local, zone, now: calendarDay(clock, zone) };
  }, [clock, timeZone]);
  const [selectedDate, setDate] = useState(remembered.date);
  const date = (selectedDate && parseDate(selectedDate, 'YYYY-MM-DD')) || now;
  useEffect(() => { remembered = { mode, date: selectedDate }; }, [mode, selectedDate]);
  const [timeError, setTimeError] = useState<string>();
  const [seenFocus, setSeenFocus] = useState<number>();
  if (focusDate && focusDate.token !== seenFocus && Number.isFinite(focusDate.time)) {
    const date = calendarDay(focusDate.time, zone);
    setSeenFocus(focusDate.token); setDate(dayKey(date)); setMode('day');
  }
  useEffect(() => { if (focusDate?.token === seenFocus && focusDate !== undefined) onFocusDate?.(); }, [focusDate, seenFocus, onFocusDate]);
  const [sources, setSources] = useState<HTMLElement>();
  const [localPermissionDismissed, setLocalPermissionDismissed] = useState(false);
  const [requestingAccess, setRequestingAccess] = useState(false);
  const [details, setDetails] = useState<{ panel: 'activity' | 'start' | 'end'; trigger: HTMLElement }>();
  const [early, setEarly] = useState(false);
  const [late, setLate] = useState(false);
  const [highlight, setHighlight] = useState<number>();
  const [menu, setMenu] = useState<{ x: number; y: number; date: Date; path: string; item: DayTaskRef }>();
  const [adding, setAdding] = useState(false);
  const [scrollNowToken, setScrollNowToken] = useState(0);
  const activeTaskRef = useRef<DayTaskRef | undefined>(undefined);
  const dialogSession = useRef(0);
  const eventSession = useRef<{ event: CalendarEvent; pending: Promise<void> }>(undefined);
  const [dialog, setDialog] = useState<
    | { kind: 'project'; entry: TaskEntry }
    | { kind: 'edit'; date: Date; path?: string; item: DayTaskRef }
    | { kind: 'delete'; task: DayTaskRef['task']; request: TaskDeletion }
    | { kind: 'plan'; plan: GridPlan; sessionId: number; source?: boolean; suggestedCategory?: string }
  >();
  const closeDialog = () => { activeTaskRef.current = undefined; setDialog(undefined); };
  const show = (nextMode: Mode, nextDate: Date) => {
    if (mode !== nextMode && sameDay(nextDate, now)) setScrollNowToken((token) => token + 1);
    setMode(nextMode);
    setDate(sameDay(nextDate, now) ? undefined : dayKey(nextDate));
    setHighlight(undefined);
  };
  const jumpToday = () => { show(mode, now); setScrollNowToken((token) => token + 1); };

  const monday = startOfWeek(date);
  const time = date.getTime();
  const first = mode === 'week' ? monday : date;
  const range = useMemo(() => calendarQueryRange(mode === 'week' ? startOfWeek(new Date(time)) : new Date(time), mode === 'week' ? 7 : 1, zone, local), [time, mode, zone, local]);
  const plans = usePlans(range.from, range.to);
  const planEvents = plans.events;
  const entries = useMemo(() => {
    const day = new Date(time);
    const days = mode === 'week' ? Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(day), i)) : [day];
    return periodicEnabled ? days.map(dayOf) : days.map((date): DayEntry => ({ date }));
  }, [mode, time, dayOf, periodicEnabled]);
  const columns = useMemo(() => {
    const taskOf = calendarTaskLookup(periodicEnabled ? vault : undefined, textOf);
    const follow = (link: TaskLink) => periodicEnabled && resolveTaskPath && link.vault === vault ? { ...link, note: resolveTaskPath(link.note, link.id) } : link;
    const resolve = (plan: PlanBlock, entry: DayEntry): GridPlan => {
      const { event } = plan;
      // Calendar-only rules govern automatic imports and newly drawn blocks.
      // Tracking an existing occurrence is an explicit, per-occurrence choice.
      const canTrack = periodicEnabled && (!plan.link || event.recurring === true);
      let link = plan.link && follow(plan.link);
      if (canTrack) {
        const ownerDate = occurrenceDay(event, zone);
        const owner = sameDay(entry.date, ownerDate) ? entry : dayOf(ownerDate);
        const id = occurrenceFocusId(event);
        const note = occurrenceNotes?.get(id) ?? owner.path;
        link = note ? { vault, note, id } : undefined;
      }
      const task = taskOf(link);
      return { ...plan, link, task, canTrack, here: Boolean(task && link?.note === entry.path) };
    };
    return entries.map(entry => column(entry, textOf, planEvents, zone, resolve));
  }, [entries, textOf, planEvents, zone, resolveTaskPath, vault, periodicEnabled, dayOf, occurrenceNotes]);
  const todayKey = now.getTime();
  const todayTasks = useMemo(() => {
    if (!timerEnabled) return [];
    const entry = dayOf(new Date(todayKey));
    return taskRefs(entry, entry.path === undefined ? undefined : textOf(entry.path));
  }, [dayOf, textOf, todayKey, timerEnabled]);
  const summary = useMemo(() => rollup(entries), [entries]);
  const total = summary.totals.logged;
  // Each event once, though one that spans days is on each of them.
  const events = useMemo(() => new Set(columns.flatMap((col) => [...col.plans, ...col.allDay].map(plan => plan.key))).size, [columns]);
  const hours = shownHours(early, late, dayHours);
  const shown = columns.some((col) => sameDay(col.date, now));

  const end = addDays(monday, 6);
  const kicker = mode === 'week' ? `Week ${isoWeek(monday).week} · ${isoWeek(monday).year}` : `${formatDate(date, 'dddd')} · Week ${isoWeek(date).week} · ${formatDate(date, 'YYYY')}`;
  const title =
    mode === 'day'
      ? formatDate(date, 'D MMMM')
      : monday.getMonth() === end.getMonth()
        ? `${monday.getDate()} – ${end.getDate()} ${formatDate(end, 'MMMM')}`
        : `${formatDate(monday, 'D MMM')} – ${formatDate(end, 'D MMM')}`;
  const weekPath = periodicEnabled && mode === 'week' ? weekNote?.(monday) : undefined;
  // Keep the selected weekday when changing scale or paging by a week.
  const step = (by: number) => show(mode, addDays(date, by * (mode === 'week' ? 7 : 1)));

  const dailyCategories = categories.filter((category) => !calendarImport.calendarOnlyCategories?.includes(textIdentity(category)));
  const canAddDailyTask = periodicEnabled && (dailyCategories.length > 0 || !calendarImport.calendarOnlyCategories?.length);
  const calendarOnly = (category: string | undefined, calendar: string) => {
    const source = plans.calendars.find((item) => item.id === calendar);
    return !periodicEnabled || Boolean(source && calendarOnlySource(calendarImport, source))
      || Boolean(category && calendarImport.calendarOnlyCategories?.includes(textIdentity(category)));
  };

  // A plan: the task, given a focus-id (and added, when new), then its event in Calendar,
  // linked to it. The note gets no time: minutes come from the timer or the task's card.
  const plan = async (day: Date, start: number, finish: number, choice: TaskChoice, calendar: string) => {
    setTimeError(undefined);
    let times;
    try { times = planTimes(day, start, finish, zone); }
    catch (error) { setTimeError(error instanceof Error ? error.message : String(error)); return; }
    const label = choice.kind === 'task' ? choice.label : choice.words.trim();
    if (calendarOnly(choice.category, calendar)) {
      const fields = choice.category ? planText(choice.category, label) : { title: label };
      const saved = await plans.create({ calendar, ...fields, ...times, timeZone });
      if (saved && choice.category) onChooseCalendar(choice.category.toLowerCase(), calendar);
      return;
    }
    const made: { focusId?: string } = {};
    const path = await onWrite(
      day,
      (text) => {
        const next = choice.kind === 'task' ? withFocusId(text, choice.ref, day) : addTaskWithFocusId(text, choice.category, choice.words, day);
        made.focusId = next.focusId;
        return choice.kind === 'task' ? next.text : syncPlanDone(next.text);
      },
      'The task wasn’t planned',
    );
    if (!path || !made.focusId) return;
    const fields = planText(choice.category, choice.kind === 'new' ? newTaskLabel(label) : label);
    const saved = await plans.create({ calendar, ...fields, ...times, timeZone, url: taskUrl({ vault, note: path, id: made.focusId }) });
    if (saved && choice.category) onChooseCalendar(choice.category.toLowerCase(), calendar);
  };
  const focus = (date: Date, ref: DayTaskRef['ref'], task: DayTaskRef['task'], how: FocusHow) =>
    onStartTimer(date, { kind: 'task', ref, label: task.label, category: task.category?.name }, how);
  // A new task on a day, with no time yet: time comes from blocks or the timer.
  const addTo = (day: Date, category: string, words: string) =>
    onWrite(day, (text) => syncPlanDone(addTask(text, category, words)), 'The task wasn’t added');
  // An edited task takes the timer and its plans with it.
  const editOn = async (day: Date, initial: DayTaskRef, edit: TaskEdit, done?: boolean, link?: TaskLink, occurrence?: CalendarEvent) => {
    const { task, ref } = activeTaskRef.current ?? initial;
    const renamed = edit.words !== task.label || edit.category !== task.category?.name;
    const fieldsChanged = renamed || edit.minutes !== (task.minutes ?? 0);
    let writtenText: string | undefined;
    let targetLine = ref.line;
    const apply = (text: string) => {
      const oldLines = text.split('\n').map((line) => line.replace(/\r$/, ''));
      if (oldLines[ref.line] !== ref.text) {
        const moved = oldLines.findIndex((line) => line === ref.text);
        if (moved >= 0) targetLine = moved;
      }
      const next = editTask(text, ref, fieldsChanged ? edit : undefined, done);
      writtenText = next;
      return next;
    };
    let path = link?.note;
    if (path) await onWriteTask(path, apply);
    else path = await onWrite(day, apply, 'The task wasn’t changed');
    if (!path) throw new Error('The task couldn’t be saved. Close this editor to see the note’s error.');
    if (writtenText !== undefined) {
      const lines = writtenText.split('\n').map((line) => line.replace(/\r$/, ''));
      const id = focusIdOf(ref.text);
      const parsed = parseDay(writtenText).tasks;
      const updated = (id ? parsed.find((item) => focusIdOf(lines[item.line] ?? '') === id) : undefined)
        ?? parsed.find((item) => item.line === targetLine);
      if (updated) activeTaskRef.current = { task: updated, ref: { line: updated.line, text: lines[updated.line] ?? '' } };
    }
    if (!renamed) return;
    const after = { label: newTaskLabel(edit.words), category: edit.category?.toLowerCase() };
    try {
      await onTaskChanged({ path, date: day, occurrence, focusId: focusIdOf(ref.text), before: { label: task.label, category: task.category?.name }, after });
    } finally {
      plans.refresh();
    }
  };
  const deleteTaskNow = async (request: TaskDeletion) => {
    try { await onDeleteDailyTask(request); } finally { plans.refresh(); }
  };
  // Date and text controls may save together. Use the provider's latest returned
  // identity for every queued write, even when EventKit detaches a recurrence.
  const writeEvent = <T,>(action: (current: CalendarEvent) => Promise<T>) => {
    const session = eventSession.current;
    if (!session) return Promise.reject<T>(new Error('Reopen the event and try again.'));
    const work = session.pending.then(() => action(session.event));
    session.pending = work.then(() => undefined, () => undefined);
    return work;
  };
  const removeEventNow = (future?: boolean) => writeEvent(async (current) => {
    if (!await plans.remove(current, future)) throw new Error('The plan wasn’t deleted from Calendar.');
  });
  const editEventNow = (fields: CalendarEventChange, future?: boolean) => {
    const session = eventSession.current;
    return writeEvent(async (current) => {
      const saved = await plans.edit(current, fields, future);
      const nextKey = JSON.stringify([saved.calendar, saved.id, saved.originalStart, saved.start]);
      if (session) session.event = saved;
      if (eventSession.current === session) setDialog(state => state?.kind === 'plan'
        ? {
            ...state,
            plan: { ...state.plan, key: nextKey, event: saved },
            suggestedCategory: fields.calendar ? undefined : state.suggestedCategory,
          }
        : state);
      return saved;
    });
  };
  const single = mode === 'day' ? columns[0] : undefined;
  const editPath = dialog?.kind === 'edit' ? dialog.path : undefined;
  const selectedPlan = dialog?.kind === 'plan' ? dialog.plan : undefined;
  const editingPlan = selectedPlan && (columns.flatMap(col => [...col.plans, ...col.allDay]).find(plan => plan.key === selectedPlan.key && plan.event.calendar === selectedPlan.event.calendar) ?? selectedPlan);
  const linkedTask = editingPlan?.task;
  const taskLink = editingPlan?.link;
  const timing = editingPlan?.event.writable && <EventTimingFields event={editingPlan.event} zone={zone} onSave={editEventNow} />;
  const suggestedCategory = dialog?.kind === 'plan' ? dialog.suggestedCategory : undefined;
  const suggestedCalendar = suggestedCategory ? calendarFor(suggestedCategory, plans.calendars, planCalendars, categoryCalendars) : undefined;
  const calendarField = editingPlan && (
    <EventCalendarField
      event={editingPlan.event}
      calendars={plans.calendars}
      onMove={(calendar) => editEventNow({ calendar })}
      suggestedCategory={suggestedCategory}
      suggestedCalendar={suggestedCalendar}
    />
  );
  const trackPlan = async (plan: GridPlan, check: FirstCheckIn) => {
    const event = eventSession.current?.event ?? plan.event;
    const date = occurrenceDay(event, zone);
    const [imported] = dailyCalendarTasks([event], date, zone, calendarImport, categories);
    const matched = categories.find(category => textIdentity(category) === textIdentity(event.title).replace(/^#daily\//, ''));
    const configured = calendarImport.calendars.find(rule => rule.id === event.calendar)?.category;
    const task = imported ?? occurrenceTask(event, matched ?? configured ?? 'other');
    let saved: DayTaskRef | undefined;
    if (occurrenceNotes?.get(task.focusId) === '') throw new Error('This occurrence has duplicate tracking IDs in daily notes.');
    const path = await onWrite(date, text => {
      let next = trackOccurrence(text, task, date, Boolean(imported || matched || configured));
      const initial = findTask(next, task);
      next = editTask(next, initial, check.minutes === undefined ? undefined : { words: task.label, category: task.category, minutes: check.minutes }, check.done);
      if (check.step) next = addSubtask(next, findTask(next, task), check.step);
      const ref = findTask(next, task);
      saved = { ref, task: parseDay(next).tasks.find(item => item.line === ref.line)! };
      return next;
    }, 'The occurrence couldn’t be tracked');
    if (!path || !saved) throw new Error('Couldn’t save this occurrence to its daily note.');
    const item = saved;
    if (eventSession.current?.event !== event) return;
    activeTaskRef.current = item;
    setDialog(current => current?.kind === 'plan' && current.plan.key === selectedPlan?.key
      ? { ...current, plan: { ...plan, link: { vault, note: path, id: task.focusId }, task: item } } : current);
  };
  const liveEditTask = useMemo(() => {
    if (dialog?.kind !== 'edit') return undefined;
    if (!dialog.path) return dialog.item.task;
    const text = textOf(dialog.path);
    if (!text) return dialog.item.task;
    const id = focusIdOf(dialog.item.ref.text);
    const lines = text.split('\n').map((line) => line.replace(/\r$/, ''));
    const tasks = parseDay(text).tasks;
    return (id ? tasks.find((item) => focusIdOf(lines[item.line] ?? '') === id) : undefined)
      ?? tasks.find((item) => item.line === dialog.item.task.line)
      ?? dialog.item.task;
  }, [dialog, textOf]);
  const writeStep = async (path: string, edit: (text: string) => string): Promise<string | undefined> => {
    try {
      await onWriteTask(path, edit);
      return undefined;
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  };
  const addStepTo = (path: string, initial: DayTaskRef, words: string) => {
    const parent = (activeTaskRef.current ?? initial).ref;
    return writeStep(path, (text) => addSubtask(text, parent, words));
  };
  const subtaskHandlers = (path?: string) => {
    if (!path) return {};
    return {
      onToggleSubtask: (step: DaySubtask) => {
        void writeStep(path, (text) => {
          const target = parseTasks(text).find((t) => !t.habit && t.line === step.line && t.done === step.done && t.text === step.text);
          if (!target) throw new Error('That step changed in the note.');
          return toggleTask(text, target);
        });
      },
      onEditSubtask: (step: DaySubtask, words: string) => writeStep(path, (text) => editSubtask(text, confirmedStepLine(text, step), words)),
      onDeleteSubtask: (step: DaySubtask) => writeStep(path, (text) => deleteSubtask(text, confirmedStepLine(text, step))),
    };
  };
  const mutateBlockOn = (path: string, initial: DayTaskRef, mutate: (text: string, ref: DayTaskRef['ref']) => string) =>
    writeStep(path, (text) => {
      const current = activeTaskRef.current ?? initial;
      const next = mutate(text, current.ref);
      const nextLines = next.split('\n').map((line) => line.replace(/\r$/, ''));
      const id = focusIdOf(current.ref.text);
      const parsed = parseDay(next).tasks;
      const updated = (id ? parsed.find((item) => focusIdOf(nextLines[item.line] ?? '') === id) : undefined)
        ?? parsed.find((item) => item.line === current.ref.line);
      if (updated) activeTaskRef.current = { task: updated, ref: { line: updated.line, text: nextLines[updated.line] ?? '' } };
      return next;
    });
  const editBlockOn = (path: string, initial: DayTaskRef, block: TimeBlock, start: number, end: number) =>
    mutateBlockOn(path, initial, (text, ref) => editBlock(text, ref, block.line, start, end));
  const deleteBlockOn = (path: string, initial: DayTaskRef, block: TimeBlock) =>
    mutateBlockOn(path, initial, (text, ref) => deleteBlock(text, ref, block.line));
  const planRange = editingPlan?.event.allDay ? `${formatDate(occurrenceDay(editingPlan.event, zone), 'D MMM YYYY')} · All day` : editingPlan && new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatRange(editingPlan.event.start, editingPlan.event.end);
  return (
    <div className="periodic-frame cal-frame" data-testid="cal-view" data-mode={mode} data-start={columns[0]?.key}>
      {(warning || plans.error || timeError) && (
        <p className="note-warning" data-testid="cal-warning">
          {[warning, plans.error, timeError].filter(Boolean).join(' ')}
        </p>
      )}
      <div className="cal-top">
        <header className="cal-hero" data-testid="hero">
          <div className="cal-heading-row">
            <div className="cal-date-nav" role="group" aria-label="Date navigation" onKeyDown={(event) => {
              if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
              if (event.key === 'Home') jumpToday();
              else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') step(event.key === 'ArrowLeft' ? -1 : 1);
              else return;
              event.preventDefault();
            }}>
              <button type="button" className="cal-nav-btn cal-step" aria-label={`Previous ${mode}`} onClick={() => step(-1)} title={mode === 'week' ? 'The week before' : 'The day before'} data-testid="cal-prev">
                <CalendarGlyph name="previous" />
              </button>
              <button type="button" className="cal-nav-btn cal-today-btn" aria-current={shown ? 'date' : undefined} data-current={shown ? 'true' : undefined} onClick={jumpToday} title={shown ? 'Center on now' : 'Jump to today'} data-testid="cal-today">
                Today
              </button>
              <button type="button" className="cal-nav-btn cal-step" aria-label={`Next ${mode}`} onClick={() => step(1)} title={mode === 'week' ? 'The week after' : 'The day after'} data-testid="cal-next">
                <CalendarGlyph name="next" />
              </button>
            </div>
            <div className="switch" role="radiogroup" aria-label="Show" onKeyDown={(event) => {
              if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
              if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
              event.preventDefault();
              const next = event.key === 'Home' ? 'week' : event.key === 'End' ? 'day' : mode === 'week' ? 'day' : 'week';
              show(next, date);
              event.currentTarget.querySelectorAll('button')[next === 'week' ? 0 : 1]?.focus({ preventScroll: true });
            }}>
              {(['week', 'day'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={mode === option}
                  tabIndex={mode === option ? 0 : -1}
                  className={mode === option ? 'switch-option is-chosen' : 'switch-option'}
                  onClick={() => show(option, date)}
                  data-testid={`cal-mode-${option}`}
                >
                  {option === 'week' ? 'Week' : 'Day'}
                </button>
              ))}
            </div>
            <div className="cal-date-heading" aria-live="polite" aria-atomic="true">
              <h1 className="cal-title" data-testid="cal-title">{title}</h1>
              <span className="cal-period-label">{kicker}</span>
            </div>
          </div>
          <div className="cal-controls-row">
            <nav className="cal-toolbar" aria-label="Calendar controls">
              <button type="button" className="nav-chip cal-sources-trigger" aria-label="Calendars" title="Calendars" aria-haspopup="dialog" data-testid="cal-sources"
                onClick={(event) => setSources(event.currentTarget)}><CalendarGlyph name="calendars" /><span>Calendars</span></button>
              <button type="button" className="nav-chip cal-zoom" aria-label={`Fit ${mode}`} aria-pressed={fitHours}
                title={fitHours ? 'Return to larger time blocks' : `Fit the ${mode} in the window`}
                onClick={() => setFitHours(!fitHours)} data-testid="cal-zoom">
                <CalendarGlyph name="fit" /><span>Fit {mode}</span>
              </button>
              {(canAddDailyTask || !!business?.projects.length) && <button type="button" className="nav-chip cal-add-task" onClick={() => setAdding(true)} data-testid="cal-new-task">
                <CalendarGlyph name="plus" /> New task
              </button>}
              {periodicEnabled && single && (
                <button type="button" className="nav-chip cal-open-day is-action" aria-label="Open daily note" title="Open daily note" onClick={() => onOpenDay(single.date)} data-testid="cal-open-day">
                  <CalendarGlyph name="note" /><span>Open daily note</span>
                </button>
              )}
            </nav>
            <div className="cal-heading-meta">
              {periodicEnabled && <button type="button" className="cal-activity-trigger" aria-haspopup="dialog" aria-label={`Show ${mode === 'week' ? 'weekly' : 'daily'} activity`}
                onClick={(event) => setDetails({ panel: 'activity', trigger: event.currentTarget })} data-testid="cal-activity">
                <span>{total ? <><strong>{formatMinutes(total)}</strong> logged</> : 'No time logged'}</span>
                <span className="cal-activity-chevron" aria-hidden="true">›</span>
              </button>}
              {onSaveTimeZone && <CalendarZonePicker value={timeZone} instant={shown ? clock : calendarDayStart(first, zone)} onSave={async (next) => {
                await onSaveTimeZone(next); setTimeError(undefined); setHighlight(undefined);
              }} />}
            </div>
          </div>
        </header>
        {timerEnabled && <TimerCard timeZone={zone} timer={timer} tasks={todayTasks} categories={categories} key={todayKey} onStart={(choice) => onStartTimer(now, choice)} />}
      </div>

      {sources && <CalendarSources trigger={sources} onClose={() => setSources(undefined)} onChange={plans.refresh} onManageCategories={sources.closest('form') ? undefined : onManageCategories} onClearPermissionDismissed={() => { setLocalPermissionDismissed(false); onClearPermissionDismissed?.(); }} />}
      {details?.panel === 'activity' && <CalendarActivity mode={mode} title={title} totals={summary} events={plans.access ? events : undefined}
        returnFocus={details.trigger} onClose={() => setDetails(undefined)} onOpenWeek={weekPath && onOpenLinkedNote ? () => onOpenLinkedNote(weekPath) : undefined} />}
      {details && details.panel !== 'activity' && onSaveDayHours && <CalendarDayHours value={dayHours} focus={details.panel}
        returnFocus={details.trigger} onClose={() => setDetails(undefined)} onSave={async (next) => {
          await onSaveDayHours(next);
          setEarly(false); setLate(false);
        }} />}

      {isBlockedCalendarAccess(plans.access) && !(permissionDismissed ?? localPermissionDismissed) && !hidePermissionBanner && (
        <div className="cal-permission-bar" role="status" data-testid="cal-permission-bar">
          <span>Calendar access is off.</span>
          <button
            type="button"
            className="nav-chip is-action"
            disabled={requestingAccess}
            onClick={() => void (async () => {
              if (requestingAccess) return;
              setRequestingAccess(true);
              setLocalPermissionDismissed(false);
              onClearPermissionDismissed?.();
              try {
                await allowMacCalendars(plans.access);
                plans.refresh();
              } catch (err) {
                setTimeError(reason(err));
              } finally {
                setRequestingAccess(false);
              }
            })()}
          >
            {calendarAccessActionLabel(plans.access)}
          </button>
          <button
            type="button"
            className="quiet-chip"
            disabled={requestingAccess}
            onClick={() => {
              if (onDismissPermission) onDismissPermission();
              else setLocalPermissionDismissed(true);
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {business && !adding && dialog?.kind !== 'project' && <CalendarProjectStatus business={business} />}
      <div className={periodicEnabled && single ? 'cal-main is-day' : 'cal-main'}>
        <TimeGrid
          projectTasks={business && <CalendarProjectTasks business={business} columns={columns} onEdit={entry => setDialog({ kind: 'project', entry })} />}
          fitHours={fitHours}
          selectedDay={dayKey(date)}
          periodicEnabled={periodicEnabled}
          focusEnabled={timerEnabled}
          rangeKey={`${mode}-${columns[0]?.key ?? ''}-${zone}`}
          scrollNowToken={scrollNowToken}
          zone={zone}
          now={clock}
          columns={columns}
          hours={hours}
          dayHours={dayHours}
          onDayHours={onSaveDayHours ? (panel, trigger) => setDetails({ panel, trigger }) : undefined}
          early={early}
          late={late}
          onFold={(edge) => (edge === 'early' ? setEarly((open) => !open) : setLate((open) => !open))}
          categories={categories}
          session={timer.state.session}
          wide={Boolean(single)}
          highlight={highlight}
          plans={plans}
          onManageCalendars={setSources}
          calendarFor={(category) => calendarFor(category, plans.calendars, planCalendars, categoryCalendars)}
          calendarOnly={calendarOnly}
          onPlan={plan}
          onMovePlan={async (day, item, start, finish, edge) => {
            setTimeError(undefined);
            try {
              const times = planTimes(day, start, finish, zone, { event: item.event, edge });
              await plans.move(item.event, times.start, times.end);
            } catch (error) { setTimeError(error instanceof Error ? error.message : String(error)); }
          }}
          onDeletePlan={(item) => void plans.remove(item.event)}
          onDeleteTask={(item) => {
            if (item.task && item.link) {
              setDialog({
                kind: 'delete',
                task: item.task.task,
                request: { path: item.link.note, date: calendarDay(item.event.start, zone), ref: item.task.ref, event: item.event },
              });
            }
          }}
          onFocus={(day, item, how) => focus(day, item.ref, item.task, how)}
          onEditPlan={(plan) => { dialogSession.current += 1; eventSession.current = { event: plan.event, pending: Promise.resolve() }; activeTaskRef.current = plan.task; setDialog({ kind: 'plan', plan, sessionId: dialogSession.current }); }}
          onOpenDay={onOpenDay}
          onOpenLinkedNote={onOpenLinkedNote}
          dayCreations={dayCreations}
          onBrowseNotes={onBrowseNotes}
          onOpenCreations={onOpenCreations}
          onHead={(day) => {
            if (!single) show('day', day);
            else if (periodicEnabled) onOpenDay(day);
            else show('week', day);
          }}
        />
        {periodicEnabled && single && (
          <aside className="cal-side" data-testid="cal-day-tasks">
            <p className="tile-label">Daily note tasks</p>
            <p className="cal-side-total">
              <CountUp value={single.total} format={formatMinutes} />
              <span className="of"> logged</span>
            </p>
            {single.tasks.length ? (
              <ul className="cal-side-list">
                {single.tasks.map(({ task, ref }) => (
                  <li
                    key={ref.line}
                    className={task.done ? 'is-done' : undefined}
                    style={{ '--tone': toneOf(task.category?.name) } as CSSProperties}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      if (single.path) setMenu({ x: event.clientX, y: event.clientY, date: single.date, path: single.path, item: { task, ref } });
                    }}
                    onPointerEnter={() => setHighlight(task.line)}
                    onPointerLeave={() => setHighlight(undefined)}
                    onDoubleClick={(event) => {
                      if (!(event.target as Element).closest('button')) {
                        const item = { task, ref };
                        activeTaskRef.current = item;
                        setDialog({ kind: 'edit', date: single.date, path: single.path, item });
                      }
                    }}
                    data-testid="cal-day-task"
                  >
                    <span className="chip-dot" />
                    <span className="cal-side-label" title={task.label}>
                      {task.label || <span className="faint">untitled</span>}
                    </span>
                    <span className="cal-side-minutes">{task.minutes ? formatMinutes(task.minutes) : '—'}</span>
                    {timerEnabled && sameDay(single.date, now) && !timer.state.session && (
                      <button
                        type="button"
                        className="cal-side-start"
                        title="Focus on this task"
                        aria-label={`Focus on ${task.label}`}
                        onClick={() => {
                          primeChime();
                          onStartTimer(single.date, { kind: 'task', ref, label: task.label, category: task.category?.name });
                        }}
                      />
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="empty-line">No daily note tasks yet.</p>
            )}
          </aside>
        )}
      </div>
      {menu && (
        <FocusMenu
          focusEnabled={timerEnabled}
          at={menu}
          label={menu.item.task.label}
          noFocus={sameDay(menu.date, now) ? undefined : 'Focus runs on today’s tasks: the timer logs into today’s note.'}
          running={Boolean(timer.state.session)}
          onFocus={(how) => focus(menu.date, menu.item.ref, menu.item.task, how)}
          onOpenDay={() => onOpenDay(menu.date)}
          onEdit={() => { activeTaskRef.current = menu.item; setDialog({ kind: 'edit', date: menu.date, path: menu.path, item: menu.item }); }}
          onDeleteTask={() => setDialog({ kind: 'delete', task: menu.item.task, request: { path: menu.path, date: menu.date, ref: menu.item.ref } })}
          onClose={() => setMenu(undefined)}
        />
      )}
      {dialog?.kind === 'edit' && (
        <EditTask
          key={`edit-${editPath ?? dayKey(dialog.date)}-${dialog.item.ref.line}`}
          showCompletion
          task={liveEditTask ?? dialog.item.task}
          categories={categories}
          onCancel={closeDialog}
          onSave={(edit, done) => editOn(dialog.date, dialog.item, edit, done)}
          {...subtaskHandlers(editPath)}
          onEditBlock={editPath ? (block, start, end) => editBlockOn(editPath, dialog.item, block, start, end) : undefined}
          onDeleteBlock={editPath ? (block) => deleteBlockOn(editPath, dialog.item, block) : undefined}
          onAddSubtask={editPath ? (words) => addStepTo(editPath, dialog.item, words) : undefined}
          onDeleteTask={editPath ? () => deleteTaskNow({ path: editPath, date: dialog.date, ref: (activeTaskRef.current ?? dialog.item).ref }) : undefined}
        />
      )}
      {editingPlan && planRange && dialog?.kind === 'plan' && (linkedTask && taskLink && !dialog.source ? (
        <EditTask
          key={`plan-${dialog.sessionId}`}
          showCompletion
          task={linkedTask.task}
          timing={timing}
          calendarField={calendarField}
          onCategoryChange={(category) => setDialog((state) => state?.kind === 'plan' ? { ...state, suggestedCategory: category } : state)}
          onEditSource={editingPlan.canTrack && editingPlan.event.writable ? () => setDialog((state) => state?.kind === 'plan' ? { ...state, plan: editingPlan, source: true } : state) : undefined}
          categories={categories}
          when={planRange}
          note={taskLink.note}
          onCancel={closeDialog}
          onSave={(edit, done) => {
            const liveEvent = eventSession.current?.event ?? editingPlan.event;
            return editOn(occurrenceDay(liveEvent, zone), linkedTask, edit, done, taskLink, liveEvent);
          }}
          {...subtaskHandlers(taskLink.note)}
          onEditBlock={(block, start, end) => editBlockOn(taskLink.note, linkedTask, block, start, end)}
          onDeleteBlock={(block) => deleteBlockOn(taskLink.note, linkedTask, block)}
          onAddSubtask={(words) => addStepTo(taskLink.note, linkedTask, words)}
          onRemoveFromCalendar={editingPlan.event.writable ? () => removeEventNow() : undefined}
          onDeleteTask={editingPlan.canTrack || editingPlan.event.writable ? () => {
            const liveEvent = eventSession.current?.event ?? editingPlan.event;
            return deleteTaskNow({
              path: taskLink.note, date: occurrenceDay(liveEvent, zone), ref: (activeTaskRef.current ?? linkedTask).ref,
              event: editingPlan.canTrack ? undefined : liveEvent,
            });
          } : undefined}
        />
      ) : (
        <EditEvent
          key={`event-${dialog.sessionId}`}
          event={editingPlan.event}
          when={planRange}
          onCancel={closeDialog}
          timing={timing}
          calendarField={calendarField}
          tracking={editingPlan.canTrack && !linkedTask ? <FirstCheckInFields onSave={(check) => trackPlan(editingPlan, check)} /> : undefined}
          onSave={editEventNow}
          onDelete={editingPlan.event.writable ? (future) => removeEventNow(future) : undefined}
        />
      ))}
      {dialog?.kind === 'delete' && (
        <DeleteTask
          task={dialog.task}
          onCancel={closeDialog}
          onConfirm={() => deleteTaskNow(dialog.request)}
        />
      )}
      {business && dialog?.kind === 'project' && (
        <ProjectTaskSheet {...dialog.entry} projects={business.projects} today={now} close={closeDialog}
          busy={business.busy || business.loading} error={business.error} refresh={business.reload}
          save={async edit => {
            if (!await business.change(edit)) return false;
            closeDialog();
            return true;
          }} />
      )}
      {adding && (
        <NewTask
          business={business}
          daily={canAddDailyTask}
          days={columns.map((col) => col.date)}
          initial={columns.find((col) => sameDay(col.date, now))?.date ?? columns[0]?.date ?? now}
          categories={dailyCategories}
          onCancel={() => setAdding(false)}
          onSave={(day, category, words) => {
            setAdding(false);
            void addTo(day, category, words).catch(() => undefined);
          }}
        />
      )}
    </div>
  );
}
