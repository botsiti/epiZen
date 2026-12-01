import { CalendarGlyph } from './CalendarGlyph';
import { usePluginDisplay } from '../workspace/PluginDisplay';
import { useState, type CSSProperties } from 'react';
import { useTaskColor } from '../CategoryColors';
import { clock } from '../../lib/day';
import { CUSTOM_MINUTES, formatSeconds, POMODORO_PRESETS, REST_PRESETS, restLeft, shownSeconds } from '../../lib/timer';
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

/** The session readout is shared by Calendar and Focus timer preferences. */
export function TimerCard({ timer, tasks, categories, onStart, timeZone }: CardProps) {
  const toneOf = useTaskColor();
  const display = usePluginDisplay('timer');
  const { state } = timer;
  const { session, rest, prefs } = state;
  const counting = Boolean(rest ?? (session && session.pausedAt === undefined));
  const now = useNow(counting, 250);
  const [picking, setPicking] = useState(false);
  const phase = session ? (session.pausedAt === undefined ? 'running' : 'paused') : rest ? 'rest' : 'idle';

  const start = (choice: TaskChoice) => {
    primeChime();
    onStart(choice);
    setPicking(false);
  };

  const mode = session?.mode ?? prefs.mode;
  const duration = session?.planned ?? (rest ? rest.seconds : mode === 'pomodoro' ? prefs.minutes * 60 : undefined);
  const seconds = session ? shownSeconds(session, now) : rest ? restLeft(rest, now) : duration ?? 0;
  const tone = session ? toneOf(session.task.category) : rest ? REST_TONE : 'var(--accent)';
  const kind = rest ? 'Rest' : mode === 'pomodoro' ? 'Pomodoro' : 'Stopwatch';
  const status = phase === 'paused' ? 'Paused' : phase === 'running' ? 'Focusing' : undefined;
  const since = session && new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(session.stretchStartedAt);
  const progress = duration ? Math.max(0, Math.min(100, (1 - seconds / duration) * 100)) : undefined;

  return (
    <section className={`timer-card is-${phase}`} style={{ '--tone': tone } as CSSProperties}
      aria-label="Focus timer" data-testid="timer" data-density={display.density} data-state={phase}>
      <div className="timer-heading">
        <span className="timer-kind"><CalendarGlyph name="timer" />{kind}{!rest && duration && <small>· {duration / 60} min</small>}</span>
        {status && <span className="timer-state" title={since ? `Session since ${since}` : undefined}>{status}</span>}
      </div>
      <div className="timer-readout">
        <span className="timer-time" role="timer" aria-label={duration ? 'Time remaining' : 'Time elapsed'} data-testid="timer-time">{formatSeconds(seconds)}</span>
        <div className="timer-actions">
          {session ? <>
            <button type="button" className="timer-control is-primary" onClick={phase === 'paused' ? timer.resume : timer.pause} data-testid={phase === 'paused' ? 'timer-resume' : 'timer-pause'}>
              <CalendarGlyph name={phase === 'paused' ? 'play' : 'pause'} />{phase === 'paused' ? 'Resume' : 'Pause'}
            </button>
            <button type="button" className="timer-control is-icon" aria-label="Stop" title="Stop focus session" onClick={timer.stop} data-testid="timer-stop"><CalendarGlyph name="stop" /></button>
          </> : rest ? <button type="button" className="timer-control" onClick={timer.endRest} data-testid="timer-skip-rest">Skip rest</button> : <>
            <button type="button" className="timer-control is-primary" onClick={() => setPicking((open) => !open)} aria-expanded={picking} data-testid="timer-start"><CalendarGlyph name="play" />Start focus…</button>
            <button type="button" className="timer-control" onClick={() => timer.startRest()} title={`Rest for ${formatSeconds(prefs.rest)}`} data-testid="timer-rest">Rest</button>
          </>}
        </div>
      </div>
      {session && <p className="timer-task" title={`${session.task.label} · since ${since}`}>
        {session.task.category && <span className="timer-category">{session.task.category}</span>}
        <span className="timer-task-label">{session.task.label}</span>
      </p>}
      {!session && !rest && <p className="timer-description">{mode === 'pomodoro' ? `${formatSeconds(prefs.rest)} rest after focus` : 'Counts up until you stop'}</p>}
      {rest && <div className="timer-presets" role="radiogroup" aria-label="Rest">
        {REST_PRESETS.map((value) => <button key={value} type="button" role="radio" aria-checked={rest.seconds === value}
          className={rest.seconds === value ? 'preset is-chosen' : 'preset'} onClick={() => timer.setRest(value)}>{formatSeconds(value)}</button>)}
      </div>}
      {(session || rest) && progress !== undefined && <div className="timer-progress" role="progressbar" aria-label={rest ? 'Rest elapsed' : 'Round elapsed'}
        aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${progress}%` }} /></div>}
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
          <button key={mode} type="button" role="radio" aria-checked={prefs.mode === mode} className={prefs.mode === mode ? 'switch-option is-chosen' : 'switch-option'} onClick={() => timer.setPrefs({ mode })} data-testid={`timer-mode-${mode}`}>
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
  const { session, rest } = timer.state;
  const counting = Boolean(rest ?? (session && session.pausedAt === undefined));
  const now = useNow(counting, 250);
  const unwritten = timer.state.pending.some((block) => timer.failures.has(block.id));
  if (!session && !rest && !unwritten) return null;
  const tone = session ? toneOf(session.task.category) : rest ? REST_TONE : 'var(--text-muted)';
  const label = session ? session.task.label : rest ? 'Rest' : 'Time not written';
  const time = session ? formatSeconds(shownSeconds(session, now)) : rest ? formatSeconds(restLeft(rest, now)) : '!';
  const paused = session?.pausedAt !== undefined;
  return (
    <button type="button" className={paused ? 'timer-pill is-paused' : 'timer-pill'} style={{ '--tone': tone } as CSSProperties} onClick={onOpen} title="Open focus timer" data-testid="timer-pill" data-density={display.density}>
      <span className="timer-pill-dot" aria-hidden="true" />
      <span className="timer-pill-label">{paused ? `Paused · ${label}` : label}</span>
      <span className="timer-pill-time">{time}</span>
    </button>
  );
}
