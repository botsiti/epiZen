import { calendarMoment, calendarZonePreference, systemCalendarZone } from './calendarZone';
import { formatDate } from './dates';
import type { DayTask } from './day';
import { MAX_BLOCK_MINUTES, taskLineFor } from './timeblocks';

// The focus timer, as Senioro runs it (AppController's start, pause, resume, commit and rest),
// extended with Pomodoro cycles (short & long breaks, auto-start, melodies, notifications and
// session history) as pure functions over (state, now). Nothing here writes a note: a stretch of
// focus that is over becomes a pending block in the state, which is saved to the app's settings
// before the app writes it to the note and taken out after. A crash in between replays the same
// block on the next start, and writing the same range twice adds nothing (`addBlock` skips it).

export type TimerMode = 'stopwatch' | 'pomodoro';
export type BreakKind = 'short' | 'long';
export type ChimeMelody = 'aurora' | 'marimba' | 'wind-chime' | 'zen-bowl' | 'classic' | 'silent';

export const CHIME_MELODIES: readonly { id: ChimeMelody; name: string; tag: string }[] = [
  { id: 'aurora', name: 'Aurora', tag: 'Celesta' },
  { id: 'marimba', name: 'Marimba', tag: 'Warm wood' },
  { id: 'wind-chime', name: 'Wind Chime', tag: 'Airy' },
  { id: 'zen-bowl', name: 'Zen Bowl', tag: 'Deep' },
  { id: 'classic', name: 'Temple Bell', tag: 'Minimal' },
  { id: 'silent', name: 'Silent', tag: 'Off' },
];

const MELODY_IDS = new Set<string>(CHIME_MELODIES.map((item) => item.id));

/** Focus rounds, in minutes; Custom takes 1 to 240. */
export const POMODORO_PRESETS = [25, 42] as const;
export const CUSTOM_MINUTES = { min: 1, max: 240 } as const;
export const SHORT_BREAK_LIMITS = { min: 1, max: 60 } as const;
export const LONG_BREAK_LIMITS = { min: 1, max: 120 } as const;
export const LONG_BREAK_INTERVAL_LIMITS = { min: 1, max: 12 } as const;

/** Rests, in seconds: 5:00, 10:00, 15:00 and 20:00. */
export const REST_PRESETS = [300, 600, 900, 1200] as const;
export const DEFAULT_REST = 300;
export const DEFAULT_LONG_BREAK = 900;
export const DEFAULT_LONG_BREAK_INTERVAL = 4;
/** A pause shorter than this is a micro-pause: resuming continues the same block. */
export const MICRO_PAUSE_SECONDS = 60;
/** How often a running session is saved, so a crash or a quit loses at most this much. */
export const HEARTBEAT_SECONDS = 30;
/** Wall-clock jump indicating macOS slept while a Stopwatch was running (5 minutes). */
export const SLEEP_GAP_MS = 5 * 60_000;
/** Stopwatch threshold (3 hours) at which stopping asks whether to log, trim, or discard. */
export const RUNAWAY_STOPWATCH_SECONDS = 3 * 3600;

/** The task a session logs time on, as it read when the session started. */
export interface TimerTask {
  /** Zone in which this session records wall-clock times. Older sessions follow the Mac. */
  timeZone?: string;
  /** The daily note's vault path. */
  path: string;
  /** The note's day, `YYYY-MM-DD`. */
  day: string;
  line: number;
  label: string;
  category?: string;
  focusId?: string;
  /** The vault's folder, so a session never writes into another vault opened since. */
  vault?: string;
}

/** An open note and the menu bar must agree even after edits move a task. */
export function sessionTaskLine(task: TimerTask, tasks: readonly DayTask[], path: string, date: Date, vault?: string) {
  if (task.path !== path || task.day !== dayKey(date) || (vault && task.vault && task.vault !== vault)) return undefined;
  return taskLineFor(tasks, task);
}

/** Times are milliseconds since the epoch; lengths are milliseconds unless named otherwise. */
export interface Session {
  id: string;
  task: TimerTask;
  mode: TimerMode;
  /** A pomodoro's length, in seconds. */
  planned?: number;
  startedAt: number;
  /** Where the open stretch of focus began: since the start, or since the last real break. */
  stretchStartedAt: number;
  /** Active focus counted in the current stretch before `segmentStartedAt` (excludes micro-pauses). */
  stretchAccumulated?: number;
  /** When counting last began, at the start or a resume. */
  segmentStartedAt: number;
  /** Focus counted before `segmentStartedAt`. */
  accumulated: number;
  pausedAt?: number;
  /** The last moment the app was known to be running this session. */
  heartbeat: number;
  /** Set when a running Stopwatch auto-paused at its last pre-sleep heartbeat after a Mac sleep gap. */
  sleepGap?: { from: number; to: number };
}

export interface Rest {
  startedAt: number;
  /** In seconds. */
  seconds: number;
  /** Whether this rest is a short or long Pomodoro break. */
  kind?: BreakKind;
}

/** A finished Pomodoro waiting for the user to start or skip its break when auto-start is off. */
export interface PendingBreak {
  kind: BreakKind;
  seconds: number;
  completedAt: number;
  task: TimerTask;
  minutes: number;
  cycleCompleted: number;
  cycleTarget: number;
}

/** A finished stretch of focus that the note doesn't hold yet: minutes since midnight of `day`. */
export interface PendingBlock {
  id: string;
  task: TimerTask;
  /** The stretch's own day, `YYYY-MM-DD`; after midnight it is no longer the task's. */
  day: string;
  start: number;
  end: number;
}

export interface TimerPrefs {
  mode: TimerMode;
  /** The focus round last chosen, in minutes. */
  minutes: number;
  /** Short break after a Pomodoro round, in seconds. */
  rest: number;
  /** Long break after `longBreakInterval` Pomodoro rounds, in seconds. */
  longBreak: number;
  /** Number of completed Pomodoros before triggering a long break. */
  longBreakInterval: number;
  /** Automatically begin a short or long break when a Pomodoro finishes. */
  autoStartBreak: boolean;
  /** Automatically begin the next Pomodoro on the same task when a break finishes. */
  autoStartPomodoro: boolean;
  /** Melody played when a Pomodoro or break finishes. */
  melody: ChimeMelody;
  /** Deliver desktop & in-app notifications when breaks start or end. */
  breakNotifications: boolean;
}

export interface TimerState {
  session?: Session;
  rest?: Rest;
  pendingBreak?: PendingBreak;
  lastTask?: TimerTask;
  /** Completed Pomodoros in the current cycle (`0` to `longBreakInterval - 1`). */
  cycleCount: number;
  /** Civil day (`YYYY-MM-DD`) that `cycleCount` belongs to; previous-day counts never carry over. */
  cycleDay?: string;
  pending: PendingBlock[];
  prefs: TimerPrefs;
}

export type TimerEvent =
  | {
      kind: 'focus';
      breakKind: BreakKind;
      breakSeconds: number;
      autoStarted: boolean;
      task: TimerTask;
      minutes: number;
      cycleCompleted: number;
      cycleTarget: number;
    }
  | {
      kind: 'rest';
      breakKind: BreakKind;
      autoStartedFocus: boolean;
      task?: TimerTask;
      nextMinutes: number;
    };

export const initialTimer = (): TimerState => ({
  cycleCount: 0,
  pending: [],
  prefs: {
    mode: 'pomodoro',
    minutes: 25,
    rest: DEFAULT_REST,
    longBreak: DEFAULT_LONG_BREAK,
    longBreakInterval: DEFAULT_LONG_BREAK_INTERVAL,
    autoStartBreak: false,
    autoStartPomodoro: false,
    melody: 'aurora',
    breakNotifications: true,
  },
});

export const dayKey = (date: Date) => formatDate(date, 'YYYY-MM-DD');
/** `2026-10-27` → that day, at local midnight. */
export function dayOfKey(key: string): Date {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1);
}

/** True when `taskDay` is `today` or the immediately preceding civil day (post-midnight continuation). */
export function isRecentDay(taskDay: string, today: string): boolean {
  if (taskDay === today) return true;
  const date = dayOfKey(today);
  date.setDate(date.getDate() - 1);
  return taskDay === dayKey(date);
}

function isRecentTaskDay(task: TimerTask, now: number): boolean {
  const todayIso = calendarMoment(now, task.timeZone ?? systemCalendarZone()).toPlainDate().toString();
  return isRecentDay(task.day, todayIso);
}

/** The civil day (`YYYY-MM-DD`) that a session's open stretch attributes to. */
export function sessionAttributionDay(session: Pick<Session, 'stretchStartedAt' | 'task'>): string {
  return calendarMoment(session.stretchStartedAt, session.task.timeZone ?? systemCalendarZone()).toPlainDate().toString();
}

/** Returns the completed Pomodoro count in the current cycle strictly for `dayIso` (`YYYY-MM-DD`), or `0` for any other day. */
export function cycleCountForDay(
  state: Pick<TimerState, 'cycleCount' | 'cycleDay' | 'prefs'>,
  dayIso: string,
): number {
  if (!state.cycleCount || state.cycleDay !== dayIso) return 0;
  const target = clampInterval(state.prefs.longBreakInterval);
  const count = Math.floor(state.cycleCount);
  return count > 0 && count < target ? count : 0;
}

/** Returns the active Pomodoro cycle count for the civil day of `now` in `zone`. */
export function cycleCountAt(
  state: Pick<TimerState, 'cycleCount' | 'cycleDay' | 'prefs'>,
  now: number,
  zone = systemCalendarZone(),
): number {
  return cycleCountForDay(state, calendarMoment(now, zone).toPlainDate().toString());
}

/**
 * Resets a carried-over Pomodoro cycle count once the calendar day advances past `cycleDay`,
 * unless an uninterrupted Pomodoro started on `cycleDay` is still actively running across midnight.
 */
export function rolloverCycleDayForDay(state: TimerState, todayIso: string, now?: number): TimerState {
  const activeDay = state.session?.mode === 'pomodoro' ? sessionAttributionDay(state.session) : undefined;
  const staleCycle = Boolean((state.cycleCount > 0 || state.cycleDay !== undefined) && state.cycleDay !== todayIso && activeDay !== state.cycleDay);
  const pendingBreak = state.pendingBreak;
  const staleBreak = Boolean(
    pendingBreak &&
    now !== undefined &&
    calendarMoment(pendingBreak.completedAt, pendingBreak.task.timeZone ?? systemCalendarZone()).toPlainDate().toString() !== todayIso &&
    now - pendingBreak.completedAt > pendingBreak.seconds * 1000,
  );
  if (!staleCycle && !staleBreak) return state;
  return {
    ...state,
    ...(staleCycle ? { cycleCount: 0, cycleDay: undefined } : {}),
    ...(staleBreak ? { pendingBreak: undefined } : {}),
  };
}

/** Resets stale previous-day Pomodoro cycle state for the civil day of `now` in `zone`. */
export function rolloverCycleDay(state: TimerState, now: number, zone = systemCalendarZone()): TimerState {
  return rolloverCycleDayForDay(state, calendarMoment(now, zone).toPlainDate().toString(), now);
}

/**
 * Keeps today's cycle count consistent with today's Markdown time blocks (plus any unwritten pending
 * blocks for today) so deleted sessions never trigger a premature long break.
 */
export function reconcileCycleWithDayBlocks(state: TimerState, dayIso: string, loggedBlockCount: number): TimerState {
  if (state.cycleDay !== dayIso || state.cycleCount <= 0) return state;
  const pendingForDay = state.pending.filter((block) => block.day === dayIso).length;
  const maxAllowed = Math.max(0, Math.floor(loggedBlockCount)) + pendingForDay;
  if (state.cycleCount <= maxAllowed) return state;
  return maxAllowed === 0
    ? { ...state, cycleCount: 0, cycleDay: undefined }
    : { ...state, cycleCount: maxAllowed };
}
const clampMinutes = (minutes: number) => Math.min(CUSTOM_MINUTES.max, Math.max(CUSTOM_MINUTES.min, Math.round(minutes) || CUSTOM_MINUTES.min));
const clampRest = (seconds: number) => Math.min(2 * 60 * 60, Math.max(10, Math.round(seconds) || DEFAULT_REST));
const clampLongBreak = (seconds: number) =>
  Math.min(LONG_BREAK_LIMITS.max * 60, Math.max(LONG_BREAK_LIMITS.min * 60, Math.round(seconds) || DEFAULT_LONG_BREAK));
const clampInterval = (count: number) =>
  Math.min(LONG_BREAK_INTERVAL_LIMITS.max, Math.max(LONG_BREAK_INTERVAL_LIMITS.min, Math.round(count) || DEFAULT_LONG_BREAK_INTERVAL));
const readMelody = (value: unknown): ChimeMelody => (typeof value === 'string' && MELODY_IDS.has(value) ? (value as ChimeMelody) : 'aurora');

/** The part of a session its time is counted from: all the menu bar's panel is sent of it. */
export type SessionTime = Pick<Session, 'mode' | 'planned' | 'accumulated' | 'stretchAccumulated' | 'segmentStartedAt' | 'pausedAt' | 'stretchStartedAt' | 'sleepGap'>;

/** Focus counted so far, in milliseconds: pauses don't count. */
export const elapsed = (session: Pick<SessionTime, 'accumulated' | 'segmentStartedAt' | 'pausedAt'>, now: number) =>
  session.accumulated + (session.pausedAt === undefined ? Math.max(0, now - session.segmentStartedAt) : 0);

/** Active focus milliseconds in the open stretch (excludes micro-pauses < 60s). */
function stretchElapsed(session: Session, end: number): number {
  if (session.stretchAccumulated !== undefined) {
    return session.stretchAccumulated + (session.pausedAt === undefined ? Math.max(0, end - session.segmentStartedAt) : 0);
  }
  return Math.min(elapsed(session, end), Math.max(0, (session.pausedAt ?? end) - session.stretchStartedAt));
}

/** What the dial shows, in whole seconds: time left in a pomodoro, time so far on the stopwatch. */
export function shownSeconds(session: SessionTime, now: number): number {
  const seconds = Math.floor(elapsed(session, now) / 1000);
  return session.planned ? Math.max(0, session.planned - seconds) : seconds;
}

export const restLeft = (rest: Rest, now: number) => Math.max(0, Math.ceil((rest.startedAt + rest.seconds * 1000 - now) / 1000));

/** 125 → "2:05", 3725 → "1:02:05". */
export function formatSeconds(total: number): string {
  const seconds = Math.max(0, Math.floor(total));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = String(seconds % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/**
 * The stretch from `start` to `end` as minutes since midnight of the start's civil day, using
 * elapsed epoch minutes so cross-midnight and DST transitions never truncate or drop focus time.
 * `undefined` when under a minute.
 */
export function blockBetween(start: number, end: number, zone = systemCalendarZone()): { day: string; start: number; end: number } | undefined {
  const duration = Math.min(MAX_BLOCK_MINUTES, Math.floor((end - start) / 60_000));
  if (duration < 1) return undefined;
  const from = calendarMoment(start, zone);
  const first = from.hour * 60 + from.minute;
  const day = from.toPlainDate().toString();
  return { day, start: first, end: first + duration };
}

/**
 * Where a pomodoro's stretch really ended: at the moment its round was reached, when the app
 * only noticed later (the Mac slept, the app was closed). The stopwatch ends where it ends.
 */
function cappedEnd(session: Session, end: number): number {
  if (session.mode !== 'pomodoro' || !session.planned) return end;
  const over = elapsed(session, end) - session.planned * 1000;
  return over > 0 ? end - over : end;
}

/**
 * The open stretch, from its start for its active focus duration (excluding micro-pauses),
 * attributed to the stretch's own civil day so post-midnight resumes never wrap into yesterday's morning.
 */
function seal(state: TimerState, session: Session, end: number, overrideDurationMs?: number): TimerState {
  const effectiveEnd = cappedEnd(session, end);
  const activeMs = overrideDurationMs ?? stretchElapsed(session, effectiveEnd);
  const block = blockBetween(session.stretchStartedAt, session.stretchStartedAt + activeMs, session.task.timeZone);
  if (!block) return state;
  const day = block.day;
  const id = `${session.id}@${day}T${block.start}-${block.end}`;
  if (state.pending.some((pending) => pending.id === id)) return state;
  return { ...state, pending: [...state.pending, { id, task: session.task, day, start: block.start, end: block.end }] };
}

/**
 * A task edited in its note: the session on it and the blocks owed to it take its new words and
 * category, so they still find it there. Tasks are matched as the timer would find them: by
 * their note, words and category.
 */
export function moveTimerNote(state: TimerState, vault: string, from: string, to: string): TimerState {
  const matches = (task: TimerTask) => task.vault === vault && task.path === from;
  const session = state.session;
  const last = state.lastTask;
  const pendingBreak = state.pendingBreak;
  const anyMatch =
    (session && matches(session.task)) ||
    (last && matches(last)) ||
    (pendingBreak && matches(pendingBreak.task)) ||
    state.pending.some((block) => matches(block.task));
  if (!anyMatch) return state;
  return {
    ...state,
    session: session && matches(session.task) ? { ...session, task: { ...session.task, path: to } } : session,
    lastTask: last && matches(last) ? { ...last, path: to } : last,
    pendingBreak: pendingBreak && matches(pendingBreak.task) ? { ...pendingBreak, task: { ...pendingBreak.task, path: to } } : pendingBreak,
    pending: state.pending.map((block) => (matches(block.task) ? { ...block, task: { ...block.task, path: to } } : block)),
  };
}

export function retask(state: TimerState, path: string, before: { label: string; category?: string }, after: { label: string; category?: string }): TimerState {
  const category = (name?: string) => name?.toLowerCase() ?? '';
  const follows = (task: TimerTask) => task.path === path && task.label === before.label && category(task.category) === category(before.category);
  const anyMatch =
    (state.session && follows(state.session.task)) ||
    (state.lastTask && follows(state.lastTask)) ||
    (state.pendingBreak && follows(state.pendingBreak.task)) ||
    state.pending.some((block) => follows(block.task));
  if (!anyMatch) return state;
  const moved = (task: TimerTask): TimerTask => (follows(task) ? { ...task, label: after.label, category: after.category } : task);
  return {
    ...state,
    session: state.session && { ...state.session, task: moved(state.session.task) },
    lastTask: state.lastTask && moved(state.lastTask),
    pendingBreak: state.pendingBreak && { ...state.pendingBreak, task: moved(state.pendingBreak.task) },
    pending: state.pending.map((block) => ({ ...block, task: moved(block.task) })),
  };
}

/**
 * Drops any active session, waiting break, lastTask, and unwritten pending blocks tied to a task
 * that has been deleted from its daily note, without sealing an orphaned block.
 */
export function clearTask(
  state: TimerState,
  path: string,
  target: { label: string; category?: string; focusId?: string },
): TimerState {
  const category = (name?: string) => name?.toLowerCase() ?? '';
  const matches = (task: TimerTask) => {
    if (task.path !== path) return false;
    if (target.focusId && task.focusId) return task.focusId === target.focusId;
    return task.label === target.label && category(task.category) === category(target.category);
  };
  const anyMatch =
    (state.session && matches(state.session.task)) ||
    (state.lastTask && matches(state.lastTask)) ||
    (state.pendingBreak && matches(state.pendingBreak.task)) ||
    state.pending.some((block) => matches(block.task));
  if (!anyMatch) return state;
  return {
    ...state,
    session: state.session && matches(state.session.task) ? undefined : state.session,
    lastTask: state.lastTask && matches(state.lastTask) ? undefined : state.lastTask,
    pendingBreak: state.pendingBreak && matches(state.pendingBreak.task) ? undefined : state.pendingBreak,
    pending: state.pending.filter((block) => !matches(block.task)),
  };
}

/**
 * Starts a session on the task. One session at a time: a session already running is stopped
 * first (its stretch written), and any rest or pending break ends.
 */
export function start(state: TimerState, now: number, next: { id: string; task: TimerTask; mode: TimerMode; minutes?: number }): TimerState {
  const settled = stop(state, now);
  const minutes = clampMinutes(next.minutes ?? settled.prefs.minutes);
  const session: Session = {
    id: next.id,
    task: next.task,
    mode: next.mode,
    planned: next.mode === 'pomodoro' ? minutes * 60 : undefined,
    startedAt: now,
    stretchStartedAt: now,
    stretchAccumulated: 0,
    segmentStartedAt: now,
    accumulated: 0,
    heartbeat: now,
  };
  const prefs = { ...settled.prefs, mode: next.mode, minutes: next.mode === 'pomodoro' ? minutes : settled.prefs.minutes };
  const startDay = sessionAttributionDay(session);
  const sameCycleDay = settled.cycleDay === startDay;
  return {
    ...settled,
    session,
    rest: undefined,
    pendingBreak: undefined,
    lastTask: next.task,
    cycleCount: sameCycleDay ? settled.cycleCount : 0,
    cycleDay: sameCycleDay && settled.cycleCount > 0 ? settled.cycleDay : undefined,
    prefs,
  };
}

export function pause(state: TimerState, now: number): TimerState {
  const session = state.session;
  if (!session || session.pausedAt !== undefined) return state;
  return {
    ...state,
    session: {
      ...session,
      accumulated: elapsed(session, now),
      stretchAccumulated: stretchElapsed(session, now),
      pausedAt: now,
      heartbeat: now,
    },
  };
}

/**
 * Counts again. Within a minute of the pause it is the same stretch, and so the same block;
 * after a real break the stretch up to the pause is written as a block and a new one begins.
 */
export function resume(state: TimerState, now: number): TimerState {
  const session = state.session;
  if (!session || session.pausedAt === undefined) return state;
  const real = now - session.pausedAt >= MICRO_PAUSE_SECONDS * 1000;
  const sealed = real ? seal(state, session, session.pausedAt) : state;
  const resumed: Session = {
    ...session,
    pausedAt: undefined,
    sleepGap: undefined,
    segmentStartedAt: now,
    stretchStartedAt: real ? now : session.stretchStartedAt,
    stretchAccumulated: real ? 0 : (session.stretchAccumulated ?? stretchElapsed(session, session.pausedAt)),
    heartbeat: now,
  };
  return { ...sealed, session: resumed };
}

/** Ends the session and writes its open stretch: up to now, or up to the pause. */
export function stop(state: TimerState, now: number): TimerState {
  const session = state.session;
  if (!session) return state;
  return { ...seal(state, session, session.pausedAt ?? now), session: undefined };
}

/** Ends the session and writes a trimmed stretch of `minutes` (1..MAX_BLOCK_MINUTES) starting at `stretchStartedAt`. */
export function stopTrimmed(state: TimerState, now: number, minutes: number): TimerState {
  const session = state.session;
  if (!session) return state;
  const clamped = Math.min(MAX_BLOCK_MINUTES, Math.max(1, Math.round(minutes)));
  const maxEnd = session.pausedAt ?? now;
  const activeMs = stretchElapsed(session, maxEnd);
  const trimmedMs = Math.min(activeMs, clamped * 60_000);
  return { ...seal(state, session, maxEnd, trimmedMs), session: undefined };
}

/** Discards the active/paused session without sealing or writing any timeblock to Markdown. */
export function cancel(state: TimerState): TimerState {
  if (!state.session) return state;
  return { ...state, session: undefined };
}

/**
 * What time alone changes, checked every second: a pomodoro that reached its round is written,
 * logged to history, advances the cycle and starts or offers a short/long break; a rest that ran
 * out ends (and optionally auto-starts the next Pomodoro on the same day's task); and a running
 * session takes a heartbeat every 30 seconds. Nothing due gives back the same state.
 */
export function tick(state: TimerState, now: number, nextId?: () => string): { state: TimerState; chime?: 'focus' | 'rest'; event?: TimerEvent } {
  let next = state;
  let chime: 'focus' | 'rest' | undefined;
  let event: TimerEvent | undefined;
  if (next.rest && now >= next.rest.startedAt + next.rest.seconds * 1000) {
    const finishedKind: BreakKind = next.rest.kind ?? 'short';
    next = { ...next, rest: undefined };
    chime = 'rest';
    let autoStartedFocus = false;
    const task = next.lastTask;
    if (next.prefs.autoStartPomodoro && task && !next.session && isRecentTaskDay(task, now)) {
      next = start(next, now, { id: nextId ? nextId() : `auto-${now}`, task, mode: 'pomodoro', minutes: next.prefs.minutes });
      autoStartedFocus = true;
    }
    event = { kind: 'rest', breakKind: finishedKind, autoStartedFocus, task, nextMinutes: next.prefs.minutes };
  }
  const session = next.session;
  const pomodoroDueOnTime = Boolean(
    session?.mode === 'pomodoro' &&
    session.planned &&
    session.pausedAt === undefined &&
    elapsed(session, now) >= session.planned * 1000 &&
    elapsed(session, now) - session.planned * 1000 < SLEEP_GAP_MS,
  );
  if (session && session.pausedAt === undefined && !pomodoroDueOnTime && now - session.heartbeat >= SLEEP_GAP_MS) {
    // Mac slept while a Pomodoro or Stopwatch was running (or woke >= SLEEP_GAP_MS past planned end):
    // auto-pause at the last pre-sleep heartbeat so sleep minutes are never logged silently, while
    // still allowing backgrounded/App-Napped Pomodoros finishing on time via `epizen://timer-due`.
    const cutoff = Math.min(now, Math.max(session.heartbeat, session.segmentStartedAt));
    next = {
      ...next,
      session: {
        ...session,
        accumulated: elapsed(session, cutoff),
        stretchAccumulated: stretchElapsed(session, cutoff),
        pausedAt: cutoff,
        sleepGap: { from: cutoff, to: now },
      },
    };
  } else if (session?.mode === 'pomodoro' && session.planned && session.pausedAt === undefined && elapsed(session, now) >= session.planned * 1000) {
    const target = clampInterval(next.prefs.longBreakInterval);
    const sessionDay = sessionAttributionDay(session);
    const completedInCycle = cycleCountForDay(next, sessionDay) + 1;
    const isLong = completedInCycle >= target;
    const breakKind: BreakKind = isLong ? 'long' : 'short';
    const breakSeconds = isLong ? next.prefs.longBreak : next.prefs.rest;
    const nextCycleCount = isLong ? 0 : completedInCycle;
    const nextCycleDay = isLong ? undefined : sessionDay;
    const minutes = Math.max(1, Math.round(session.planned / 60));
    const sealed = seal(next, session, now);
    next = {
      ...sealed,
      session: undefined,
      lastTask: session.task,
      cycleCount: nextCycleCount,
      cycleDay: nextCycleDay,
      rest: next.prefs.autoStartBreak ? { startedAt: now, seconds: breakSeconds, kind: breakKind } : undefined,
      pendingBreak: next.prefs.autoStartBreak
        ? undefined
        : { kind: breakKind, seconds: breakSeconds, completedAt: now, task: session.task, minutes, cycleCompleted: completedInCycle, cycleTarget: target },
    };
    chime = 'focus';
    event = {
      kind: 'focus',
      breakKind,
      breakSeconds,
      autoStarted: next.prefs.autoStartBreak,
      task: session.task,
      minutes,
      cycleCompleted: completedInCycle,
      cycleTarget: target,
    };
  } else if (session && session.pausedAt === undefined && now - session.heartbeat >= HEARTBEAT_SECONDS * 1000) {
    next = heartbeat(next, now);
  }
  if (!event || event.kind !== 'focus') {
    const zone = next.session?.task.timeZone ?? next.lastTask?.timeZone ?? systemCalendarZone();
    next = rolloverCycleDay(next, now, zone);
  }
  return { state: next, chime, event };
}

export function startRest(state: TimerState, now: number, seconds?: number, kind?: BreakKind): TimerState {
  if (state.session) return state;
  const resolvedKind: BreakKind = kind ?? state.pendingBreak?.kind ?? 'short';
  const defaultSeconds = resolvedKind === 'long' ? state.prefs.longBreak : state.prefs.rest;
  const resolvedSeconds = clampRest(seconds ?? state.pendingBreak?.seconds ?? defaultSeconds);
  const nextPrefs =
    seconds !== undefined && resolvedKind === 'short'
      ? { ...state.prefs, rest: resolvedSeconds }
      : seconds !== undefined && resolvedKind === 'long'
        ? { ...state.prefs, longBreak: clampLongBreak(resolvedSeconds) }
        : state.prefs;
  return { ...state, rest: { startedAt: now, seconds: resolvedSeconds, kind: resolvedKind }, pendingBreak: undefined, prefs: nextPrefs };
}

export const endRest = (state: TimerState): TimerState => (state.rest ? { ...state, rest: undefined } : state);

export const dismissPendingBreak = (state: TimerState): TimerState => (state.pendingBreak ? { ...state, pendingBreak: undefined } : state);

/**
 * Skips the waiting (or active) break and jumps straight into the next Pomodoro round on the
 * same task when it still belongs to today; otherwise clears the break prompt cleanly.
 */
export function skipBreakToFocus(state: TimerState, now: number, id: string): TimerState {
  const task = state.pendingBreak?.task ?? state.lastTask;
  const cleared: TimerState = { ...state, rest: undefined, pendingBreak: undefined };
  if (!task || state.session) return cleared;
  if (!isRecentTaskDay(task, now)) return cleared;
  return start(cleared, now, { id, task, mode: 'pomodoro', minutes: cleared.prefs.minutes });
}

export const resetCycle = (state: TimerState): TimerState =>
  state.cycleCount || state.cycleDay || state.pendingBreak
    ? { ...state, cycleCount: 0, cycleDay: undefined, pendingBreak: undefined }
    : state;

/** Chooses the active rest's length; updates short/long break preference accordingly. */
export function setRest(state: TimerState, seconds: number, kind?: BreakKind): TimerState {
  const resolvedKind: BreakKind = kind ?? state.rest?.kind ?? 'short';
  const rest = resolvedKind === 'long' ? clampLongBreak(seconds) : clampRest(seconds);
  return {
    ...state,
    prefs: resolvedKind === 'long' ? { ...state.prefs, longBreak: rest } : { ...state.prefs, rest },
    rest: state.rest ? { ...state.rest, seconds: rest, kind: resolvedKind } : undefined,
  };
}

export function setPrefs(state: TimerState, patch: Partial<TimerPrefs>): TimerState {
  const nextInterval = patch.longBreakInterval !== undefined ? clampInterval(patch.longBreakInterval) : state.prefs.longBreakInterval;
  const nextRest = patch.rest !== undefined ? clampRest(patch.rest) : state.prefs.rest;
  const nextLong = patch.longBreak !== undefined ? clampLongBreak(patch.longBreak) : state.prefs.longBreak;
  const prefs: TimerPrefs = {
    mode: patch.mode === 'stopwatch' || patch.mode === 'pomodoro' ? patch.mode : state.prefs.mode,
    minutes: patch.minutes !== undefined ? clampMinutes(patch.minutes) : state.prefs.minutes,
    rest: nextRest,
    longBreak: nextLong,
    longBreakInterval: nextInterval,
    autoStartBreak: patch.autoStartBreak ?? state.prefs.autoStartBreak,
    autoStartPomodoro: patch.autoStartPomodoro ?? state.prefs.autoStartPomodoro,
    melody: patch.melody !== undefined ? readMelody(patch.melody) : state.prefs.melody,
    breakNotifications: patch.breakNotifications ?? state.prefs.breakNotifications,
  };
  const cycleCount = state.cycleCount >= nextInterval ? 0 : state.cycleCount;
  const cycleDay = cycleCount > 0 ? state.cycleDay : undefined;
  const pendingBreak = state.pendingBreak
    ? { ...state.pendingBreak, seconds: state.pendingBreak.kind === 'long' ? nextLong : nextRest, cycleTarget: nextInterval }
    : undefined;
  return { ...state, prefs, cycleCount, cycleDay, pendingBreak };
}

/** Marks a running session as alive now, for the next save. */
export function heartbeat(state: TimerState, now: number): TimerState {
  const session = state.session;
  return session && session.pausedAt === undefined ? { ...state, session: { ...session, heartbeat: now } } : state;
}

/**
 * The state as the app finds it on its next start. A session that was running when the app
 * went away is paused at its last heartbeat, so the time the app was closed never counts; a
 * rest that ran out is over. Pending blocks and Pomodoro history stay.
 */
export function restore(state: TimerState, now: number, zone?: string): TimerState {
  let next = state;
  const session = next.session;
  if (session && session.pausedAt === undefined) {
    const cutoff = Math.min(now, Math.max(session.heartbeat, session.segmentStartedAt));
    next = {
      ...next,
      session: {
        ...session,
        accumulated: elapsed(session, cutoff),
        stretchAccumulated: stretchElapsed(session, cutoff),
        pausedAt: cutoff,
      },
    };
  }
  if (next.rest && now >= next.rest.startedAt + next.rest.seconds * 1000) next = { ...next, rest: undefined };
  return rolloverCycleDay(next, now, zone ?? next.session?.task.timeZone ?? next.lastTask?.timeZone ?? systemCalendarZone());
}

/** The block is in the note (or the user let it go): it is no longer owed. */
export const settle = (state: TimerState, id: string): TimerState => ({ ...state, pending: state.pending.filter((pending) => pending.id !== id) });

// Reading the state back from settings, which a person could have edited by hand.

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const str = (value: unknown) => (typeof value === 'string' ? value : undefined);
const bool = (value: unknown) => (typeof value === 'boolean' ? value : undefined);
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function readTask(value: unknown): TimerTask | undefined {
  if (!isRecord(value)) return undefined;
  const path = str(value.path);
  const day = str(value.day);
  const line = num(value.line);
  const label = str(value.label);
  if (!path || !day || !DAY.test(day) || line === undefined || label === undefined) return undefined;
  return { path, day, line, label, timeZone: calendarZonePreference(value.timeZone), category: str(value.category), focusId: str(value.focusId), vault: str(value.vault) };
}

function readSession(value: unknown): Session | undefined {
  if (!isRecord(value)) return undefined;
  const task = readTask(value.task);
  const id = str(value.id);
  const mode = value.mode === 'pomodoro' || value.mode === 'stopwatch' ? value.mode : undefined;
  const times = ['startedAt', 'stretchStartedAt', 'segmentStartedAt', 'accumulated', 'heartbeat'].map((key) => num(value[key]));
  const [startedAt, stretchStartedAt, segmentStartedAt, accumulated, beat] = times;
  if (!task || !id || !mode || startedAt === undefined || stretchStartedAt === undefined || segmentStartedAt === undefined || accumulated === undefined || beat === undefined) return undefined;
  const stretchAccumulated = num(value.stretchAccumulated);
  const planned = num(value.planned);
  const rawGap = isRecord(value.sleepGap) ? value.sleepGap : undefined;
  const gapFrom = num(rawGap?.from);
  const gapTo = num(rawGap?.to);
  const sleepGap = gapFrom !== undefined && gapTo !== undefined && gapTo >= gapFrom ? { from: gapFrom, to: gapTo } : undefined;
  return {
    id, task, mode, planned: mode === 'pomodoro' && planned ? planned : undefined,
    startedAt, stretchStartedAt,
    ...(stretchAccumulated !== undefined ? { stretchAccumulated } : {}),
    segmentStartedAt, accumulated, pausedAt: num(value.pausedAt), heartbeat: beat,
    ...(sleepGap ? { sleepGap } : {}),
  };
}

function readPending(value: unknown): PendingBlock[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): PendingBlock[] => {
    if (!isRecord(item)) return [];
    const task = readTask(item.task);
    const id = str(item.id);
    const day = str(item.day);
    const start = num(item.start);
    const end = num(item.end);
    return task && id && day && DAY.test(day) && start !== undefined && end !== undefined ? [{ id, task, day, start, end }] : [];
  });
}

function readPendingBreak(value: unknown, fallbackTarget: number): PendingBreak | undefined {
  if (!isRecord(value)) return undefined;
  const task = readTask(value.task);
  const kind: BreakKind | undefined = value.kind === 'long' ? 'long' : value.kind === 'short' ? 'short' : undefined;
  const seconds = num(value.seconds);
  const completedAt = num(value.completedAt);
  const minutes = num(value.minutes);
  if (!task || !kind || seconds === undefined || completedAt === undefined || minutes === undefined) return undefined;
  return {
    kind,
    seconds: clampRest(seconds),
    completedAt,
    task,
    minutes: clampMinutes(minutes),
    cycleCompleted: Math.max(1, Math.round(num(value.cycleCompleted) ?? 1)),
    cycleTarget: clampInterval(num(value.cycleTarget) ?? fallbackTarget),
  };
}

/** The timer as the settings hold it; legacy `history` and unreadable fields are ignored. */
export function readTimer(value: unknown): TimerState {
  const initial = initialTimer();
  if (!isRecord(value)) return initial;
  const prefs = isRecord(value.prefs) ? value.prefs : {};
  const restValue = isRecord(value.rest) ? value.rest : undefined;
  const restStart = num(restValue?.startedAt);
  const restSeconds = num(restValue?.seconds);
  const restKind: BreakKind | undefined = restValue?.kind === 'long' ? 'long' : restValue?.kind === 'short' ? 'short' : undefined;
  const longBreakInterval = clampInterval(num(prefs.longBreakInterval) ?? initial.prefs.longBreakInterval);
  const rawCycleDay = str(value.cycleDay);
  const validCycleDay = rawCycleDay && DAY.test(rawCycleDay) ? rawCycleDay : undefined;
  const rawCycle = num(value.cycleCount);
  const cycleCount = validCycleDay && rawCycle !== undefined && rawCycle >= 0 ? Math.floor(rawCycle) % longBreakInterval : 0;
  const cycleDay = cycleCount > 0 ? validCycleDay : undefined;
  return {
    session: readSession(value.session),
    rest: restStart !== undefined && restSeconds !== undefined ? { startedAt: restStart, seconds: restSeconds, ...(restKind ? { kind: restKind } : {}) } : undefined,
    pendingBreak: readPendingBreak(value.pendingBreak, longBreakInterval),
    lastTask: readTask(value.lastTask),
    cycleCount,
    ...(cycleDay ? { cycleDay } : {}),
    pending: readPending(value.pending),
    prefs: {
      mode: prefs.mode === 'stopwatch' ? 'stopwatch' : 'pomodoro',
      minutes: clampMinutes(num(prefs.minutes) ?? initial.prefs.minutes),
      rest: clampRest(num(prefs.rest) ?? initial.prefs.rest),
      longBreak: clampLongBreak(num(prefs.longBreak) ?? initial.prefs.longBreak),
      longBreakInterval,
      autoStartBreak: bool(prefs.autoStartBreak) ?? initial.prefs.autoStartBreak,
      autoStartPomodoro: bool(prefs.autoStartPomodoro) ?? initial.prefs.autoStartPomodoro,
      melody: readMelody(prefs.melody),
      breakNotifications: bool(prefs.breakNotifications) ?? initial.prefs.breakNotifications,
    },
  };
}
