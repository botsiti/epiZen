import { calendarMoment, systemCalendarZone } from './calendarZone';
import { day, formatDate } from './dates';
import { clock, formatMinutes, type Day } from './day';
import { focusIdOf } from './timeblocks';
import { CUSTOM_MINUTES, cycleCountForDay, dayKey, elapsed, formatSeconds, restLeft, sessionAttributionDay, sessionTaskLine, shownSeconds, type PendingBreak, type Rest, type SessionTime, type TimerMode, type TimerPrefs, type TimerState } from './timer';

// The menu bar item and its panel (src-tauri/src/tray.rs), as the main window shapes them. The
// timer is the main window's: it publishes what the item and the panel show, and the panel's
// buttons come back to it as commands. Nothing here runs a timer or writes a note.

/** What the item's title is made from: `Clock` in src-tauri/src/tray.rs, which ticks it. */
export type TrayClock =
  | { kind: 'idle' }
  /** Focus counted is `accumulated`, plus the time since `since` unless paused; a pomodoro counts down from `planned` seconds. */
  | { kind: 'focus'; accumulated: number; since: number; paused: boolean; planned?: number; category?: string }
  | { kind: 'rest'; endsAt: number }
  /** A Pomodoro finished and is waiting for the user to start or skip its break. */
  | { kind: 'ready'; seconds: number };

export function trayClock({ session, rest, pendingBreak }: TimerState): TrayClock {
  if (session) {
    const { accumulated, segmentStartedAt: since, planned } = session;
    const category = session.task.category?.trim();
    return { kind: 'focus', accumulated, since, paused: session.pausedAt !== undefined, ...(planned ? { planned } : {}), ...(category ? { category } : {}) };
  }
  if (rest) return { kind: 'rest', endsAt: rest.startedAt + rest.seconds * 1000 };
  if (pendingBreak) return { kind: 'ready', seconds: pendingBreak.seconds };
  return { kind: 'idle' };
}

/** What the item says when pointed at. It doesn't tick, so it holds no time. */
export function trayTooltip({ session, rest, pendingBreak }: TimerState): string {
  if (session) {
    const kind = session.planned ? `Pomodoro · ${Math.round(session.planned / 60)} min` : 'Stopwatch';
    return `${kind}${session.pausedAt === undefined ? '' : ', paused'} · ${session.task.label || 'untitled'}`;
  }
  if (rest) return rest.kind === 'long' ? 'Long break' : 'Resting';
  if (pendingBreak) return pendingBreak.kind === 'long' ? 'Cycle complete · Time for a long break' : 'Pomodoro complete · Time to relax';
  return 'Epizen';
}

/** One of today's tasks, as the panel lists it. `line` and `text` are its line as the main window read it. */
export interface PanelTask {
  color?: string;
  line: number;
  text: string;
  label: string;
  category?: string;
  minutes: number;
  done: boolean;
  /** The round under way, running or paused, is on this task. */
  current: boolean;
}

/** The round under way: its time, and the task it is on as it started. */
export interface PanelSession extends SessionTime {
  timeZone?: string;
  label: string;
  category?: string;
}

/** Everything the panel shows, published by the main window whenever it changes. */
export type TrayDestination = 'daily-note' | 'calendar';

interface TrayNavigation {
  dailyNote: boolean;
  calendar: boolean;
}

interface PanelOptions {
  timer: boolean;
  tasks: boolean;
  sound: boolean;
  density: 'comfortable' | 'compact';
}
export interface PanelView {
  scope?: string;
  options?: PanelOptions;
  navigation?: TrayNavigation;
  /** The open vault's name. Without one there is nothing to start. */
  vault?: string;
  /** The daily note's date in the calendar time zone, `YYYY-MM-DD`. */
  day: string;
  /** The timeline's display zone. An absent preference follows the Mac. */
  calendarTimeZone?: string;
  /** Today has its note. */
  note: boolean;
  tasks: PanelTask[];
  /** Minutes today's note logs. */
  logged: number;
  session?: PanelSession;
  rest?: Rest;
  pendingBreak?: PendingBreak;
  cycle?: { completed: number; target: number };
  prefs: TimerPrefs;
  /** Something to say: why the timer didn't start, or time that isn't in its note. */
  warning?: string;
}

export interface PanelInput {
  taskColor?: (tag?: string) => string;
  planColors?: Map<string, string>;
  scope?: string;
  options?: PanelOptions;
  navigation?: TrayNavigation;
  vault?: string;
  today: Date;
  calendarTimeZone?: string;
  /** Today's note, its text and what it holds, when it has one. */
  path?: string;
  text?: string;
  day?: Day;
  timer: TimerState;
  /** Stretches of focus that couldn't be written into their notes. */
  unwritten: number;
  /** Why the timer couldn't save itself, or start, the last time it couldn't. */
  problem?: string;
}

export function panelView({ planColors, taskColor, scope, options, navigation, vault, today, calendarTimeZone, path, text, day, timer, unwritten, problem }: PanelInput): PanelView {
  const lines = text?.split('\n').map((line) => line.replace(/\r$/, '')) ?? [];
  const { session, rest, pendingBreak, prefs } = timer;
  const todayIso = dayKey(today);
  const cycleCompleted = cycleCountForDay(timer, session ? sessionAttributionDay(session) : todayIso);
  const currentLine = session && day && path !== undefined && options?.timer !== false
    ? sessionTaskLine(session.task, day.tasks, path, today, scope)
    : undefined;
  const tasks = day && path !== undefined && vault
    ? day.tasks.map((task): PanelTask => {
        const line = lines[task.line] ?? '';
        const category = task.category?.name;
        return {
          color: planColors?.get(focusIdOf(line) ?? '') ?? taskColor?.(category) ?? task.category?.color,
          line: task.line,
          text: line,
          label: task.label,
          ...(category ? { category } : {}),
          minutes: task.minutes ?? 0,
          done: task.done,
          current: currentLine === task.line,
        };
      })
    : [];
  const stray = unwritten ? `${unwritten === 1 ? 'A stretch of focus isn’t' : `${unwritten} stretches of focus aren’t`} in the note yet. Open Epizen to see why.` : undefined;
  const warning = problem ?? stray;
  return {
    ...(scope ? { scope } : {}),
    ...(options ? { options } : {}),
    ...(navigation ? { navigation } : {}),
    ...(vault ? { vault } : {}),
    day: dayKey(today),
    ...(calendarTimeZone ? { calendarTimeZone } : {}),
    note: path !== undefined,
    tasks,
    logged: vault ? (day?.totals.logged ?? 0) : 0,
    ...(session ? {
      session: {
        label: session.task.label,
        ...(session.task.category ? { category: session.task.category } : {}),
        timeZone: session.task.timeZone,
        mode: session.mode,
        ...(session.planned ? { planned: session.planned } : {}),
        accumulated: session.accumulated,
        segmentStartedAt: session.segmentStartedAt,
        ...(session.pausedAt === undefined ? {} : { pausedAt: session.pausedAt }),
        ...(session.sleepGap ? { sleepGap: session.sleepGap } : {}),
        stretchStartedAt: session.stretchStartedAt,
      },
    } : {}),
    ...(rest ? { rest } : {}),
    ...(pendingBreak ? { pendingBreak } : {}),
    cycle: { completed: cycleCompleted, target: prefs.longBreakInterval },
    prefs,
    ...(warning ? { warning } : {}),
  };
}

/** What the panel shows at `now`, from what was published: the parts that move with the clock. */
export interface PanelNow {
  /** `Wed, 28 Oct`. */
  date: string;
  /** `14:05`. */
  clock: string;
  /** How much of the day has passed, 0 to 1, and as a whole percentage. */
  share: number;
  percent: number;
  /** Minutes focused today, `2h 5m`: what the note logs and the stretch under way. */
  focused: string;
  round?: {
    /** Time left in a pomodoro, so far on the stopwatch. */
    time: string;
    state: 'left' | 'focused' | 'paused';
    /** `Pomodoro · 25 min`, or `Stopwatch`. */
    kind: string;
    /** How far through its round a pomodoro is, 0 to 1. */
    progress?: number;
  };
  rest?: { time: string; progress: number };
}

export function panelNow(view: PanelView, now: number): PanelNow {
  const at = calendarMoment(now, view.calendarTimeZone ?? systemCalendarZone());
  const minutes = at.hour * 60 + at.minute;
  const share = (minutes * 60 + at.second) / 86_400;
  const { session, rest } = view;
  // The stretch under way isn't in the note until it ends; it counts today if it began today.
  const open = session && calendarMoment(session.stretchStartedAt, session.timeZone ?? systemCalendarZone()).toPlainDate().toString() === view.day ? Math.max(0, Math.floor(((session.pausedAt ?? now) - session.stretchStartedAt) / 60_000)) : 0;
  const round = session && {
    time: formatSeconds(shownSeconds(session, now)),
    state: session.pausedAt !== undefined ? ('paused' as const) : session.planned ? ('left' as const) : ('focused' as const),
    kind: session.planned ? `Pomodoro · ${Math.round(session.planned / 60)} min` : 'Stopwatch',
    ...(session.planned ? { progress: Math.min(1, elapsed(session, now) / 1000 / session.planned) } : {}),
  };
  return {
    date: formatDate(day(at.year, at.month - 1, at.day), 'ddd, D MMM'),
    clock: clock(minutes),
    share,
    percent: Math.floor(share * 100),
    focused: formatMinutes(view.logged + open),
    ...(round ? { round } : {}),
    ...(!session && rest ? { rest: { time: formatSeconds(restLeft(rest, now)), progress: Math.min(1, 1 - restLeft(rest, now) / rest.seconds) } } : {}),
  };
}

/**
 * A command from one of the panel's buttons, for the main window's timer to apply. A start says
 * which day's list its task was on (`YYYY-MM-DD`), so a panel left showing yesterday can't start
 * on yesterday's task as if it were today's.
 */
export type TrayCommand =
  | { kind: 'start'; day: string; task: { line: number; text: string; label: string; category?: string }; mode: TimerMode; minutes?: number }
  | { kind: 'stop-trimmed'; minutes: number }
  | { kind: 'pause' | 'resume' | 'stop' | 'cancel' | 'rest' | 'skip-rest' | 'start-break' | 'skip-break' | 'dismiss-break' }
  | { kind: 'open'; destination: TrayDestination };

/** How a round runs: 25 or 42 minutes, Custom, or Live (the stopwatch). */
export type RoundHow = { mode: 'pomodoro'; minutes: number } | { mode: 'stopwatch' };

export const startCommand = (day: string, task: PanelTask, how: RoundHow): TrayCommand => ({
  kind: 'start',
  day,
  task: { line: task.line, text: task.text, label: task.label, ...(task.category ? { category: task.category } : {}) },
  ...how,
});

/** Custom's minutes as typed, or nothing when they aren't a round the timer takes. */
export function customMinutes(text: string): number | undefined {
  if (!/^\s*\d+\s*$/.test(text)) return undefined;
  const minutes = Number(text);
  return minutes >= CUSTOM_MINUTES.min && minutes <= CUSTOM_MINUTES.max ? minutes : undefined;
}

const SIMPLE = new Set(['pause', 'resume', 'stop', 'cancel', 'rest', 'skip-rest', 'start-break', 'skip-break', 'dismiss-break']);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A command as it arrives from the panel, checked; anything else is left alone. */
export function readCommand(value: unknown): TrayCommand | undefined {
  if (!isRecord(value) || typeof value.kind !== 'string') return undefined;
  if (value.kind === 'open') {
    const { destination } = value;
    return destination === 'daily-note' || destination === 'calendar' ? { kind: 'open', destination } : undefined;
  }
  if (SIMPLE.has(value.kind)) return { kind: value.kind as 'pause' | 'resume' | 'stop' | 'cancel' | 'rest' | 'skip-rest' | 'start-break' | 'skip-break' | 'dismiss-break' };
  if (value.kind === 'stop-trimmed') {
    const minutes = typeof value.minutes === 'number' && Number.isFinite(value.minutes) ? Math.round(value.minutes) : undefined;
    return minutes !== undefined && minutes >= 1 && minutes < 24 * 60 ? { kind: 'stop-trimmed', minutes } : undefined;
  }
  if (value.kind !== 'start' || !isRecord(value.task) || typeof value.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.day)) return undefined;
  const { day } = value;
  const { line, text, label, category } = value.task;
  const mode = value.mode === 'pomodoro' || value.mode === 'stopwatch' ? value.mode : undefined;
  if (typeof line !== 'number' || !Number.isInteger(line) || line < 0 || typeof text !== 'string' || typeof label !== 'string' || !mode) return undefined;
  if (category !== undefined && typeof category !== 'string') return undefined;
  const minutes = typeof value.minutes === 'number' && Number.isFinite(value.minutes) ? value.minutes : undefined;
  if (mode === 'pomodoro' && minutes === undefined) return undefined;
  return { kind: 'start', day, task: { line, text, label, ...(category ? { category } : {}) }, mode, ...(mode === 'pomodoro' ? { minutes } : {}) };
}
