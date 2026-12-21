import { calendarMoment, systemCalendarZone } from '../calendarZone';
import { cycleCountForDay, restLeft, sessionAttributionDay, shownSeconds, type TimerState } from '../timer';

export type Fields = Record<string, unknown>;
export function clockView(state: TimerState, now: number) {
  const { session, rest, pendingBreak, prefs } = state;
  const displayDay = session
    ? sessionAttributionDay(session)
    : calendarMoment(now, systemCalendarZone()).toPlainDate().toString();
  const cycleCount = cycleCountForDay(state, displayDay);
  const phase = session ? session.pausedAt !== undefined ? 'paused' : session.mode
    : rest ? 'rest' : pendingBreak ? 'ready' : 'idle';
  const seconds = session ? shownSeconds(session, now) : rest ? restLeft(rest, now) : pendingBreak?.seconds ?? prefs.minutes * 60;
  const generation = [session?.id, session?.segmentStartedAt, session?.pausedAt, rest?.startedAt, rest?.seconds,
    pendingBreak?.completedAt, cycleCount, prefs.minutes].join('/');
  return { phase, mode: session?.mode, seconds, generation, cycle: cycleCount, minutes: prefs.minutes };
}

// An expired press cannot become fresh while waiting for another operation.
export function fresh(args: Fields, now: number) {
  return typeof args.id === 'string' && /^[a-f0-9-]{36}$/i.test(args.id) &&
    typeof args.at === 'number' && now >= args.at && now - args.at < 5000;
}

export function timerCommand(args: Fields, phase: string) {
  switch (args.action) {
    case 'clock':
      if (phase === 'paused') return 'resume';
      if (phase === 'stopwatch' || phase === 'pomodoro') return 'pause';
      break;
    case 'stop': if (['paused', 'stopwatch', 'pomodoro'].includes(phase)) return 'stop'; break;
    case 'break': if (phase === 'ready') return 'startRest'; break;
    case 'skip':
      if (phase === 'ready') return 'skipBreakToFocus';
      if (phase === 'rest') return 'endRest';
      break;
    case 'reset': if (typeof args.held === 'number' && args.held >= 2000) return 'resetCycle';
  }
  return undefined;
}
