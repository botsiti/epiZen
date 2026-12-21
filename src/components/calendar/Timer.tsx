import { CalendarGlyph } from './CalendarGlyph';
import { usePluginDisplay } from '../workspace/PluginDisplay';
import { useState, type CSSProperties } from 'react';
import { useTaskColor } from '../CategoryColors';
import { calendarMoment, systemCalendarZone } from '../../lib/calendarZone';
import { clock, formatMinutes } from '../../lib/day';
import { CUSTOM_MINUTES, cycleCountForDay, elapsed, formatSeconds, POMODORO_PRESETS, restLeft, RUNAWAY_STOPWATCH_SECONDS, sessionAttributionDay, shownSeconds } from '../../lib/timer';
import { primeChime } from './chime';
import { TaskPicker } from './TaskPicker';
import type { DayTaskRef, TaskChoice } from './types';
import { useEscape } from './useEscape';
import { useNow } from './useNow';
import type { TimerApi } from './useTimer';

const REST_TONE = 'var(--rest)';

interface CardProps {
  timeZone?: string;
  timer: TimerApi;
  /** Today's tasks, to start on. */
  tasks: DayTaskRef[];
  categories: string[];
  onStart: (choice: TaskChoice) => void;
}

/** Cycle progress pips (`● ● ○ ▬`), collapsing to `3/8` when the cycle is longer than 6 rounds. */
function CyclePips({
  completed,
  target,
  running,
  isLongBreak,
}: {
  completed: number;
  target: number;
  running: boolean;
  isLongBreak: boolean;
}) {
  const label = isLongBreak
    ? 'Long break after completing a full cycle'
    : `Cycle progress: ${completed} of ${target} Pomodoros before long break`;
  if (target > 6) {
    return (
      <span className="timer-cycle-badge" aria-label={label} title={label} data-testid="timer-cycle">
        {isLongBreak ? `${target}/${target}` : `${completed}/${target}`}
      </span>
    );
  }
  return (
    <span className="timer-cycle" aria-label={label} title={label} data-testid="timer-cycle">
      {Array.from({ length: target }, (_, index) => {
        const done = isLongBreak || index < completed;
        const active = !isLongBreak && running && index === completed;
        return <span key={index} className={`timer-cycle-pip${done ? ' is-done' : ''}${active ? ' is-active' : ''}`} aria-hidden="true" />;
      })}
      <span className={isLongBreak ? 'timer-cycle-long is-active' : 'timer-cycle-long'} aria-hidden="true" />
    </span>
  );
}

const stretchFormatters = new Map<string, Intl.DateTimeFormat>();
function formatStretchTime(ms: number, timeZone?: string): string {
  const key = timeZone ?? '';
  let fmt = stretchFormatters.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone });
    stretchFormatters.set(key, fmt);
  }
  return fmt.format(ms);
}

/** The session readout is shared by Calendar and Focus timer preferences. */
export function TimerCard({ timer, tasks, categories, onStart, timeZone }: CardProps) {
  const toneOf = useTaskColor();
  const display = usePluginDisplay('timer');
  const { state } = timer;
  const { session, rest, pendingBreak, prefs } = state;
  const counting = Boolean(rest ?? (session && session.pausedAt === undefined));
  const now = useNow(counting, 1000);
  const [picking, setPicking] = useState(false);
  const [confirmingRunaway, setConfirmingRunaway] = useState(false);
  const [trimInput, setTrimInput] = useState('45');
  const elapsedSeconds = session ? Math.floor(elapsed(session, now) / 1000) : 0;
  const elapsedMinutes = Math.max(1, Math.floor(elapsedSeconds / 60));
  const isRunawayStopwatch = Boolean(session && session.mode === 'stopwatch' && !session.sleepGap && elapsedSeconds >= RUNAWAY_STOPWATCH_SECONDS);
  if (confirmingRunaway && (!session || !isRunawayStopwatch)) setConfirmingRunaway(false);
  const trimMinutes = (() => {
    const parsed = Number(trimInput.trim());
    return Number.isInteger(parsed) && parsed >= 1 && parsed < 24 * 60 && parsed < elapsedMinutes ? parsed : undefined;
  })();
  const phase = session
    ? session.pausedAt === undefined
      ? 'running'
      : 'paused'
    : rest
      ? 'rest'
      : pendingBreak
        ? 'break-ready'
        : 'idle';

  const start = (choice: TaskChoice) => {
    primeChime();
    onStart(choice);
    setPicking(false);
  };

  const mode = session?.mode ?? prefs.mode;
  const restKind = rest?.kind ?? pendingBreak?.kind ?? 'short';
  const duration = session?.planned ?? (rest ? rest.seconds : pendingBreak ? pendingBreak.seconds : mode === 'pomodoro' ? prefs.minutes * 60 : undefined);
  const seconds = session ? shownSeconds(session, now) : rest ? restLeft(rest, now) : duration ?? 0;
  const tone = session ? toneOf(session.task.category) : rest || pendingBreak ? REST_TONE : 'var(--accent)';
  const kind = rest
    ? restKind === 'long'
      ? 'Long break'
      : 'Short break'
    : pendingBreak
      ? restKind === 'long'
        ? 'Long break ready'
        : 'Short break ready'
      : mode === 'pomodoro'
        ? 'Pomodoro'
        : 'Stopwatch';
  const status =
    phase === 'paused'
      ? 'Paused'
      : phase === 'running'
        ? 'Focusing'
        : phase === 'rest'
          ? restKind === 'long'
            ? 'Long'
            : 'Rest'
          : undefined;
  const since = session && formatStretchTime(session.stretchStartedAt, timeZone);
  const progress = duration ? Math.max(0, Math.min(100, (1 - seconds / duration) * 100)) : undefined;
  const showCycle = mode === 'pomodoro' || Boolean(rest) || Boolean(pendingBreak);
  const displayDay = session
    ? sessionAttributionDay(session)
    : calendarMoment(now, timeZone ?? systemCalendarZone()).toPlainDate().toString();
  const cycleCompleted = pendingBreak ? pendingBreak.cycleCompleted : cycleCountForDay(state, displayDay);
  const shortMin = Math.max(1, Math.round(prefs.rest / 60));
  const longMin = Math.max(1, Math.round(prefs.longBreak / 60));

  // Quick rest duration switches during an active rest: configured short, configured long, plus +5m.
  const restChoices: { seconds: number; kind: 'short' | 'long'; label: string }[] = [
    { seconds: prefs.rest, kind: 'short', label: `Short · ${formatSeconds(prefs.rest)}` },
    ...(prefs.longBreak !== prefs.rest ? [{ seconds: prefs.longBreak, kind: 'long' as const, label: `Long · ${formatSeconds(prefs.longBreak)}` }] : []),
  ];

  return (
    <section
      className={`timer-card is-${phase}${restKind === 'long' && (rest || pendingBreak) ? ' is-long-break' : ''}`}
      style={{ '--tone': tone } as CSSProperties}
      aria-label="Focus timer"
      data-testid="timer"
      data-density={display.density}
      data-state={phase}
      data-rest-kind={rest || pendingBreak ? restKind : undefined}
    >
      <div className="timer-heading">
        <span className="timer-kind">
          <CalendarGlyph name="timer" />
          {kind}
          {!rest && !pendingBreak && duration && <small>· {Math.round(duration / 60)}m</small>}
        </span>
        <span className="timer-heading-end">
          {showCycle && (
            <CyclePips
              completed={cycleCompleted}
              target={prefs.longBreakInterval}
              running={Boolean(session && session.mode === 'pomodoro')}
              isLongBreak={restKind === 'long' && Boolean(rest || pendingBreak)}
            />
          )}
          {status && (
            <span className="timer-state" title={since ? `Session since ${since}` : undefined}>
              {status}
            </span>
          )}
        </span>
      </div>
      <div className="timer-readout">
        <span className="timer-time" role="timer" aria-label={duration ? 'Time remaining' : 'Time elapsed'} data-testid="timer-time">
          {formatSeconds(seconds)}
        </span>
        <div className="timer-actions">
          {session ? (
            <>
              <button
                type="button"
                className="timer-control is-primary"
                onClick={phase === 'paused' ? timer.resume : timer.pause}
                data-testid={phase === 'paused' ? 'timer-resume' : 'timer-pause'}
              >
                <CalendarGlyph name={phase === 'paused' ? 'play' : 'pause'} />
                {phase === 'paused' ? 'Resume' : 'Pause'}
              </button>
              <button
                type="button"
                className="timer-control is-icon"
                aria-label="Stop"
                title="Stop focus session"
                onClick={() => {
                  if (isRunawayStopwatch) setConfirmingRunaway(true);
                  else timer.stop();
                }}
                data-testid="timer-stop"
              >
                <CalendarGlyph name="stop" />
              </button>
              {session.mode === 'stopwatch' && (
                <button
                  type="button"
                  className="timer-control"
                  title="Discard this stopwatch session without logging"
                  onClick={() => {
                    setConfirmingRunaway(false);
                    timer.cancel();
                  }}
                  data-testid="timer-discard"
                >
                  Discard
                </button>
              )}
            </>
          ) : rest ? (
            <button type="button" className="timer-control" onClick={timer.endRest} data-testid="timer-skip-rest">
              Skip rest
            </button>
          ) : pendingBreak ? (
            <>
              <button
                type="button"
                className="timer-control is-primary"
                onClick={() => {
                  primeChime();
                  timer.startRest(pendingBreak.seconds, pendingBreak.kind);
                }}
                data-testid="timer-start-break"
              >
                <CalendarGlyph name="play" />
                Start break
              </button>
              <button type="button" className="timer-control" onClick={timer.dismissPendingBreak} data-testid="timer-skip-break">
                Skip
              </button>
            </>
          ) : (
            <>
              <button type="button" className="timer-control is-primary" onClick={() => setPicking((open) => !open)} aria-expanded={picking} data-testid="timer-start">
                <CalendarGlyph name="play" />
                Start focus…
              </button>
              <button
                type="button"
                className="timer-control"
                onClick={() => {
                  primeChime();
                  timer.startRest();
                }}
                title={`Rest for ${formatSeconds(prefs.rest)}`}
                data-testid="timer-rest"
              >
                Rest
              </button>
            </>
          )}
        </div>
      </div>
      {session && (
        <p className="timer-task" title={`${session.task.label} · since ${since}`}>
          {session.task.category && <span className="timer-category">{session.task.category}</span>}
          <span className="timer-task-label">{session.task.label}</span>
        </p>
      )}
      {session?.sleepGap && (
        <div className="timer-recovery" role="status" data-testid="timer-sleep-gap">
          <p className="timer-description">
            Paused before Mac slept ({formatMinutes(Math.floor(elapsed(session, now) / 60_000))} focused).
          </p>
          <div className="timer-recovery-actions">
            <button type="button" className="timer-control is-primary" onClick={timer.stop} data-testid="timer-sleep-keep">
              Keep {formatMinutes(Math.floor(elapsed(session, now) / 60_000))}
            </button>
            <button type="button" className="timer-control" onClick={timer.resume} data-testid="timer-sleep-resume">
              Resume
            </button>
            <button type="button" className="timer-control" onClick={timer.cancel} data-testid="timer-sleep-discard">
              Discard
            </button>
          </div>
        </div>
      )}
      {confirmingRunaway && session && (
        <div className="timer-recovery" role="dialog" aria-label="Confirm long stopwatch session" data-testid="timer-runaway-confirm">
          <p className="timer-description">
            This stopwatch ran for {formatMinutes(elapsedMinutes)}. Log all of it, trim to real minutes, or discard?
          </p>
          <div className="timer-recovery-trim">
            <input
              type="text"
              inputMode="numeric"
              value={trimInput}
              onChange={(event) => setTrimInput(event.target.value)}
              aria-label="Trim stopwatch to minutes"
              data-testid="timer-runaway-trim-input"
            />
            <span className="timer-description">min</span>
            <button
              type="button"
              className="timer-control is-primary"
              disabled={trimMinutes === undefined}
              onClick={() => {
                if (trimMinutes === undefined) return;
                setConfirmingRunaway(false);
                timer.stopTrimmed(trimMinutes);
              }}
              data-testid="timer-runaway-trim"
            >
              Trim
            </button>
          </div>
          <div className="timer-recovery-actions">
            <button
              type="button"
              className="timer-control"
              onClick={() => {
                setConfirmingRunaway(false);
                timer.stop();
              }}
              data-testid="timer-runaway-log-full"
            >
              Log {formatMinutes(elapsedMinutes)}
            </button>
            <button
              type="button"
              className="timer-control"
              onClick={() => {
                setConfirmingRunaway(false);
                timer.cancel();
              }}
              data-testid="timer-runaway-discard"
            >
              Discard
            </button>
            <button type="button" className="timer-control" onClick={() => setConfirmingRunaway(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {pendingBreak && !session && !rest && (
        <p className="timer-description">
          {pendingBreak.kind === 'long'
            ? `Logged ${pendingBreak.minutes}m · ${pendingBreak.cycleCompleted}/${pendingBreak.cycleTarget} cycle complete`
            : `Logged ${pendingBreak.minutes}m · ${pendingBreak.cycleCompleted}/${pendingBreak.cycleTarget} rounds done`}
        </p>
      )}
      {!session && !rest && !pendingBreak && (
        <p className="timer-description">
          {mode === 'pomodoro'
            ? `${shortMin}m short · ${longMin}m long after ${prefs.longBreakInterval}`
            : 'Counts up until you stop'}
        </p>
      )}
      {rest && (
        <div className="timer-presets" role="group" aria-label="Break length">
          {restChoices.map((choice) => {
            const chosen = rest.seconds === choice.seconds && restKind === choice.kind;
            return (
              <button
                key={choice.kind}
                type="button"
                aria-pressed={chosen}
                className={chosen ? 'preset is-chosen' : 'preset'}
                onClick={() => timer.setRest(choice.seconds, choice.kind)}
              >
                {choice.label}
              </button>
            );
          })}
          <button type="button" className="preset" onClick={() => timer.setRest(rest.seconds + 5 * 60, restKind)}>
            +5m
          </button>
        </div>
      )}
      {(session || rest) && progress !== undefined && (
        <div className="timer-progress" role="progressbar" aria-label={rest ? 'Rest elapsed' : 'Round elapsed'} aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${progress}%` }} />
        </div>
      )}
      {timer.saveError && <p className="timer-problem">The timer couldn’t save itself: {timer.saveError}</p>}
      {state.pending
        .filter((block) => timer.failures.has(block.id))
        .map((block) => (
          <div key={block.id} className="timer-problem" data-testid="timer-unwritten">
            <span>
              {clock(block.start)}–{clock(block.end)} on “{block.task.label}” isn’t in the note yet: {timer.failures.get(block.id)}.
            </span>
            <span className="timer-problem-actions">
              <button type="button" className="nav-chip" onClick={() => timer.retry(block.id)}>
                Try again
              </button>
              <button type="button" className="nav-chip" onClick={() => timer.discard(block.id)}>
                Let it go
              </button>
            </span>
          </div>
        ))}
      {picking && !session && !rest && <StartFocus timer={timer} tasks={tasks} categories={categories} onCancel={() => setPicking(false)} onStart={start} />}
    </section>
  );
}

/** Pomodoro or stopwatch, the round, and the task to focus on: one of today's, or a new one. */
function StartFocus({ timer, tasks, categories, onCancel, onStart }: { timer: TimerApi; tasks: DayTaskRef[]; categories: string[]; onCancel: () => void; onStart: (choice: TaskChoice) => void }) {
  const { prefs } = timer.state;
  const [choice, setChoice] = useState<TaskChoice>();
  // What is typed in Custom; until then it shows the round chosen last, when that isn't a preset.
  const [typed, setTyped] = useState<string>();
  const preset = (POMODORO_PRESETS as readonly number[]).includes(prefs.minutes);
  const custom = typed ?? (preset ? '' : String(prefs.minutes));
  const customChosen = typed === undefined ? !preset : typed !== '';
  useEscape(onCancel);
  const go = () => choice && onStart(choice);
  return (
    <div className="cal-popover glass timer-setup" role="dialog" aria-label="Start focus" data-testid="timer-setup">
      <p className="kicker">Focus today</p>
      <div className="switch" role="radiogroup" aria-label="Kind of timer">
        {(['pomodoro', 'stopwatch'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={prefs.mode === mode}
            className={prefs.mode === mode ? 'switch-option is-chosen' : 'switch-option'}
            onClick={() => timer.setPrefs({ mode })}
            data-testid={`timer-mode-${mode}`}
          >
            {mode === 'pomodoro' ? 'Pomodoro' : 'Stopwatch'}
          </button>
        ))}
      </div>
      {prefs.mode === 'pomodoro' && (
        <div className="timer-presets" role="radiogroup" aria-label="Round">
          {POMODORO_PRESETS.map((minutes) => (
            <button
              key={minutes}
              type="button"
              role="radio"
              aria-checked={!customChosen && prefs.minutes === minutes}
              className={!customChosen && prefs.minutes === minutes ? 'preset is-chosen' : 'preset'}
              onClick={() => {
                setTyped(undefined);
                timer.setPrefs({ minutes });
              }}
            >
              {minutes} min
            </button>
          ))}
          <label className={customChosen ? 'preset preset-custom is-chosen' : 'preset preset-custom'}>
            <input
              value={custom}
              inputMode="numeric"
              placeholder="Custom"
              title={`${CUSTOM_MINUTES.min} to ${CUSTOM_MINUTES.max} minutes`}
              aria-label={`Custom round, ${CUSTOM_MINUTES.min} to ${CUSTOM_MINUTES.max} minutes`}
              onChange={(event) => {
                const text = event.target.value.replace(/\D/g, '').slice(0, 3);
                setTyped(text);
                if (Number(text) >= CUSTOM_MINUTES.min) timer.setPrefs({ minutes: Math.min(CUSTOM_MINUTES.max, Number(text)) });
              }}
              data-testid="timer-custom"
            />
            {customChosen && <span className="faint"> min</span>}
          </label>
        </div>
      )}
      <TaskPicker tasks={tasks} categories={categories} value={choice} onChange={setChoice} onSubmit={go} autoFocus />
      <div className="popover-actions">
        <button type="button" className="quiet-chip" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="primary-button" disabled={!choice} onClick={go} data-testid="timer-go">
          Start
        </button>
      </div>
    </div>
  );
}

/** The running timer at the top of the sidebar: its task, its time, and a way back to the calendar. */
export function TimerPill({ timer, onOpen }: { timer: TimerApi; onOpen: () => void }) {
  const toneOf = useTaskColor();
  const display = usePluginDisplay('timer');
  const { session, rest, pendingBreak } = timer.state;
  const counting = Boolean(rest ?? (session && session.pausedAt === undefined));
  const now = useNow(counting, 1000);
  const unwritten = timer.state.pending.some((block) => timer.failures.has(block.id));
  if (!session && !rest && !pendingBreak && !unwritten) return null;
  const tone = session ? toneOf(session.task.category) : rest || pendingBreak ? REST_TONE : 'var(--text-muted)';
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
