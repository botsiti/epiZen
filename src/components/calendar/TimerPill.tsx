import type { CSSProperties } from 'react';
import { formatSeconds, restLeft, shownSeconds } from '../../lib/timer';
import { useTaskColor } from '../CategoryColors';
import { usePluginDisplay } from '../workspace/PluginDisplay';
import { useNow } from './useNow';
import type { TimerApi } from './useTimer';
import './timerPill.css';

/** The running timer at the top of the sidebar: its task, its time, and a way back to the calendar. */
export function TimerPill({ timer, onOpen }: { timer: TimerApi; onOpen: () => void }) {
  const toneOf = useTaskColor();
  const display = usePluginDisplay('timer');
  const { session, rest, pendingBreak } = timer.state;
  const counting = Boolean(rest ?? (session && session.pausedAt === undefined));
  const now = useNow(counting, 1000);
  const unwritten = timer.state.pending.some((block) => timer.failures.has(block.id));
  if (!session && !rest && !pendingBreak && !unwritten) return null;
  const tone = session ? toneOf(session.task.category) : rest || pendingBreak ? 'var(--rest)' : 'var(--text-muted)';
  const label = session
    ? session.task.label
    : rest
      ? rest.kind === 'long'
        ? 'Long break'
        : 'Short break'
      : pendingBreak
        ? pendingBreak.kind === 'long'
          ? 'Long break ready'
          : 'Break ready'
        : 'Time not written';
  const time = session
    ? formatSeconds(shownSeconds(session, now))
    : rest
      ? formatSeconds(restLeft(rest, now))
      : pendingBreak
        ? formatSeconds(pendingBreak.seconds)
        : '!';
  const paused = session?.pausedAt !== undefined;
  return (
    <button
      type="button"
      className={paused ? 'timer-pill is-paused' : 'timer-pill'}
      style={{ '--tone': tone } as CSSProperties}
      onClick={onOpen}
      title="Open focus timer"
      data-testid="timer-pill"
      data-density={display.density}
    >
      <span className="timer-pill-dot" aria-hidden="true" />
      <span className="timer-pill-label">{paused ? `Paused · ${label}` : label}</span>
      <span className="timer-pill-time">{time}</span>
    </button>
  );
}
