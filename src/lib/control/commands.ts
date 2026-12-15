import type { TimerMode } from '../timer';

/** A paused stopwatch can also come from the desktop. Preserve its stop-on-tap behavior. */
export function taskGesture(active: boolean, mode: TimerMode | undefined, phase: string, held: number) {
  const hold = held >= 2000;
  if (active && mode === 'pomodoro') {
    if (hold) return 'stop';
    return phase === 'paused' ? 'resume' : 'pause';
  }
  if (active && !hold) return 'stop';
  return hold ? 'pomodoro' : 'stopwatch';
}
