import { useState, type MouseEvent } from 'react';
import { formatMinutes } from '../../lib/day';
import { elapsed, formatSeconds, RUNAWAY_STOPWATCH_SECONDS, shownSeconds, type SessionTime } from '../../lib/timer';
import { useNow } from '../calendar/useNow';
import type { PeriodicActions } from './types';

/** The running (or paused) session's time on its task row: a countdown for a pomodoro, elapsed time for the stopwatch. */
export function TaskFocusTime({ session }: { session: SessionTime }) {
  const paused = session.pausedAt !== undefined;
  const now = useNow(!paused, 1000);
  const label = paused ? 'Focus paused' : session.planned ? 'Pomodoro remaining' : 'Focus elapsed';
  return <span className="task-focus-time" role="timer" aria-label={label} title={label} data-testid="task-focus-time">
    {paused && 'Paused '}{formatSeconds(shownSeconds(session, now))}
  </span>;
}

type FocusControls = Pick<PeriodicActions, 'onPauseFocus' | 'onResumeFocus' | 'onFinishFocus'>;

/** Clicks inside the pill belong to the pill: never the row's checkbox, label, menu or navigation. */
const contain = (event: MouseEvent) => event.stopPropagation();

/**
 * The active focus session on its Daily Note task row: the live time, and beside it Pause/Resume
 * and Finish. Each button drives the one app timer (the same steps as the Calendar card, the menu
 * bar and the sidebar pill), so Finish writes the session's block into the note exactly as a stop
 * from anywhere else would. Without the timer's actions (a page drawn on its own), only the time shows.
 */
export function TaskFocusControl({ session, label, actions }: { session: SessionTime; label: string; actions: FocusControls }) {
  const paused = session.pausedAt !== undefined;
  const [confirming, setConfirming] = useState<number>();
  const { onPauseFocus, onResumeFocus, onFinishFocus } = actions;
  const controls = Boolean(onPauseFocus && onResumeFocus && onFinishFocus);
  const task = label || 'task';
  const mode = session.mode === 'pomodoro' ? 'Pomodoro' : 'Stopwatch';

  const toggle = (event: MouseEvent) => {
    event.stopPropagation();
    setConfirming(undefined);
    if (paused) onResumeFocus?.();
    else onPauseFocus?.();
  };

  const finish = (event: MouseEvent) => {
    event.stopPropagation();
    // A stopwatch left running for hours is confirmed first, as on the focus timer card.
    const seconds = Math.floor(elapsed(session, Date.now()) / 1000);
    if (session.mode === 'stopwatch' && !session.sleepGap && seconds >= RUNAWAY_STOPWATCH_SECONDS && confirming === undefined) {
      setConfirming(Math.max(1, Math.floor(seconds / 60)));
      return;
    }
    setConfirming(undefined);
    onFinishFocus?.();
  };

  return (
    <span
      className={paused ? 'task-focus is-paused' : 'task-focus is-running'}
      data-state={paused ? 'paused' : 'running'}
      data-mode={session.mode}
      data-testid="task-focus"
      role="group"
      aria-label={`${mode} focus on ${task}${paused ? ', paused' : ''}`}
      onClick={contain}
    >
      <span className="task-focus-dot" aria-hidden="true" />
      <TaskFocusTime session={session} />
      {controls && confirming === undefined && (
        <>
          <button
            type="button"
            className="task-focus-btn"
            aria-label={paused ? `Resume focus on ${task}` : `Pause focus on ${task}`}
            title={paused ? 'Resume focus' : 'Pause focus'}
            aria-pressed={paused}
            onClick={toggle}
            data-testid={paused ? 'task-focus-resume' : 'task-focus-pause'}
          >
            {paused ? (
              <svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <path d="M4.8 3.4a.85.85 0 0 1 1.32-.71l6.4 4.6a.85.85 0 0 1 0 1.42l-6.4 4.6a.85.85 0 0 1-1.32-.71z" />
              </svg>
            ) : (
              <svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <rect x="3.6" y="2.8" width="3" height="10.4" rx="1" />
                <rect x="9.4" y="2.8" width="3" height="10.4" rx="1" />
              </svg>
            )}
          </button>
          <button
            type="button"
            className="task-focus-btn is-finish"
            aria-label={`Finish focus on ${task} and log the time`}
            title="Finish and log the time"
            onClick={finish}
            data-testid="task-focus-finish"
          >
            <svg width="10" height="10" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <rect x="3.5" y="3.5" width="9" height="9" rx="2" />
            </svg>
          </button>
        </>
      )}
      {controls && confirming !== undefined && (
        <span className="task-focus-confirm" role="group" aria-label="Confirm long stopwatch session" data-testid="task-focus-confirm">
          <button type="button" className="task-focus-chip is-primary" onClick={finish} title="Log the whole stopwatch session. Trim or discard it from the focus timer instead." data-testid="task-focus-log-all">
            Log {formatMinutes(confirming)}
          </button>
          <button type="button" className="task-focus-chip" onClick={(event) => { event.stopPropagation(); setConfirming(undefined); }} data-testid="task-focus-keep">
            Keep going
          </button>
        </span>
      )}
    </span>
  );
}
