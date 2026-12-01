import { useState, type CSSProperties, type FormEvent } from 'react';
import { formatMinutes } from '../lib/day';
import { CUSTOM_MINUTES, POMODORO_PRESETS } from '../lib/timer';
import { customMinutes, panelNow, startCommand, type PanelNow, type PanelTask, type PanelView, type RoundHow, type TrayCommand, type TrayDestination } from '../lib/tray';
import { FocusSound } from './FocusSound';

interface Props {
  /** What the main window last published; nothing before it has. */
  view?: PanelView;
  now: number;
  send: (command: TrayCommand) => void;
  onOpen: (destination?: TrayDestination) => void;
  problem?: string;
  onQuit: () => void;
}

/** The day’s focus, tasks, and shortcuts under the macOS status item. */
export function TrayPanel({ view, now, send, onOpen, onQuit, problem }: Props) {
  const shown = view && panelNow(view, now);
  const [sounds, setSounds] = useState(false);
  const soundEnabled = !!view && view.options?.sound !== false;
  return (
    <div className="tray" data-density={view?.options?.density} data-testid="tray">
      {shown && view && <header className="tray-head">
        <Head shown={shown} />
        {view.options?.timer !== false && <Now view={view} shown={shown} send={send} />}
      </header>}
      <nav className="tray-nav" aria-label="Menu bar shortcuts">
        <button type="button" className="tray-button" disabled={!view?.navigation?.dailyNote} onClick={() => onOpen('daily-note')} data-testid="tray-open-daily">
          <TrayGlyph name="note" /> Daily note
        </button>
        <button type="button" className="tray-button" disabled={!view?.navigation?.calendar} onClick={() => onOpen('calendar')} data-testid="tray-open-calendar">
          <TrayGlyph name="calendar" /> Calendar
        </button>
        {view?.vault && view.options?.timer !== false && !view.session && !view.rest &&
          <RoundButton kind="rest" label="Rest" send={send} />}
        {soundEnabled && <button type="button" className="tray-button" aria-expanded={sounds} aria-controls="tray-sounds" onClick={() => setSounds(!sounds)}>
          <TrayGlyph name="sound" /> Sound
        </button>}
      </nav>
      {soundEnabled && <FocusSound key={view?.scope ?? view?.vault} expanded={sounds} />}
      {(problem || view?.warning) && <p className="tray-warning" role="status">{problem ?? view?.warning}</p>}
      {shown && view ? (
        <div className="tray-scroll">
          {view.options?.tasks !== false && <Tasks key={JSON.stringify([view.scope ?? view.vault, view.day])} view={view} send={send} />}
        </div>
      ) : (
        <p className="tray-empty">Epizen is opening…</p>
      )}
      <footer className="tray-foot">
        <button type="button" className="tray-button tray-reveal" onClick={() => onOpen()} data-testid="tray-open">
          Open Epizen <TrayGlyph name="open" />
        </button>
        <button type="button" className="tray-button" onClick={onQuit} data-testid="tray-quit">
          Quit
        </button>
      </footer>
    </div>
  );
}

const GLYPHS = {
  note: 'M5 2.75h5l3 3v7.5H5z M10 2.75v3h3 M7 8h4 M7 10.5h4',
  calendar: 'M2.75 4.5h10.5v8.75H2.75z M5.5 2.75V6 M10.5 2.75V6 M3 7.5h10',
  sound: 'M2.75 7v2 M5.375 5v6 M8 3v10 M10.625 5v6 M13.25 7v2',
  open: 'M4.25 11.75l7.5-7.5 M5 4.25h6.75V11',
};

function TrayGlyph({ name }: { name: keyof typeof GLYPHS }) {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
      <path d={GLYPHS[name]} />
    </svg>
  );
}

/** "Today", the date, and a thin line from 00 to 24 with a mark at now. */
function Head({ shown }: { shown: PanelNow }) {
  return (
    <>
      <div className="tray-title-row">
        <h1 className="tray-title">Today</h1>
        <p className="tray-date">{shown.date}</p>
      </div>
      <div className="tray-timeline" style={{ '--share': shown.share } as CSSProperties} role="img" aria-label={`${shown.clock}, ${shown.percent}% of the day gone`}>
        <div className="tray-track">
          <span className="tray-fill" />
          <span className="tray-marker" /><span className="tray-clock">{shown.clock}</span>
        </div>
        <div className="tray-hours" aria-hidden="true">
          {['00', '06', '12', '18', '24'].map((hour) => <span key={hour}>{hour}</span>)}
        </div>
      </div>
    </>
  );
}

function Now({ view, shown, send }: { view: PanelView; shown: PanelNow; send: Props['send'] }) {
  const { session } = view;
  const { round, rest } = shown;
  const paused = round?.state === 'paused';
  const state = round ? (paused ? 'paused' : 'running') : rest ? 'rest' : 'idle';
  const progress = round?.progress ?? rest?.progress;
  const description = round ? (paused ? 'Paused' : round.kind) : rest ? 'Rest' : undefined;

  return (
    <section className="tray-now" data-testid="tray-now" data-state={state}>
      <div className="tray-now-summary">
        <div className="tray-now-main">
          <strong className="tray-now-time" data-testid="tray-time">{round?.time ?? rest?.time ?? '00:00'}</strong>
          <span className="tray-caption">{description ?? 'Focus elapsed'}</span>
        </div>
        <div className="tray-total"><strong>{shown.focused}</strong><span className="tray-caption">Focused today</span></div>
        <div className="tray-total"><strong>{shown.percent}%</strong><span className="tray-caption">Day elapsed</span></div>
      </div>
      {(round || rest) && (
        <div className="tray-now-actions">
          {round ? (
            <>
              <RoundButton kind={paused ? 'resume' : 'pause'} label={paused ? 'Resume' : 'Pause'} send={send} />
              <RoundButton kind="stop" label="Stop" send={send} />
            </>
          ) : <RoundButton kind="skip-rest" label="Skip rest" send={send} />}
        </div>
      )}
      {round && !view.tasks.some((task) => task.current && !task.done) && <p className="tray-now-task" title={session?.label}>{session?.label || 'Untitled'}</p>}
      {progress !== undefined && (
        <span className="tray-progress" style={{ '--progress': progress } as CSSProperties} aria-hidden="true" />
      )}
    </section>
  );
}

function RoundButton({ kind, label, send }: { kind: 'resume' | 'pause' | 'stop' | 'skip-rest' | 'rest'; label: string; send: Props['send'] }) {
  return <button type="button" className="tray-button" onClick={() => send({ kind })} data-testid={`tray-${kind}`}>{label}</button>;
}

function Tasks({ view, send }: { view: PanelView; send: Props['send'] }) {
  const open = view.tasks.filter((task) => !task.done);
  const completed = view.tasks.filter((task) => task.done);
  const row = (task: PanelTask) => <TaskRow key={`${task.line}:${task.text}`} task={task} view={view} send={send} />;
  let empty: string | undefined;
  if (!view.vault) empty = 'No vault is open. Open Epizen to choose one.';
  else if (!view.note) empty = 'Today has no note yet.';
  else if (!view.tasks.length) empty = 'No tasks in today’s note yet.';
  return (
    <section className="tray-tasks" aria-label="Today’s tasks">
      <div className="tray-tasks-head">
        <h2>Today’s tasks</h2>
        {view.tasks.length > 0 && (
          <p className="tray-count">
            {open.length} open
          </p>
        )}
      </div>
      {empty ? (
        <p className="tray-none">{empty}</p>
      ) : (
        <>
          {open.length > 0 && <ul className="tray-list">{open.map(row)}</ul>}
          {completed.length > 0 && (
            <details className="tray-completed" onToggle={({ currentTarget }) => {
              // The disclosure can be the last visible row in the fixed-height panel.
              if (currentTarget.open) currentTarget.querySelector('li')?.scrollIntoView?.({ block: 'nearest' });
            }}>
              <summary>Completed <span>{completed.length}</span></summary>
              <ul className="tray-list">{completed.map(row)}</ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}

/** One of today's tasks: its category, words and minutes, and how to start a round on it. */
function TaskRow({ task, view, send }: { task: PanelTask; view: PanelView; send: Props['send'] }) {
  const [custom, setCustom] = useState<string>();
  const start = (how: RoundHow) => {
    setCustom(undefined);
    send(startCommand(view.day, task, how));
  };
  return (
    <li className={task.done ? 'tray-task is-done' : 'tray-task'} data-testid="tray-task">
      <div className="tray-task-meta">
        <span className="tray-category" style={{ '--category-color': task.color ?? 'var(--accent)' } as CSSProperties}>
          {task.category ?? 'Uncategorized'}
        </span>
        <span>{formatMinutes(task.minutes)} logged</span>
      </div>
      <div className="tray-task-top">
        <p className="tray-task-label" title={task.label}>{task.label || 'Untitled'}</p>
        {task.current && <span className="tray-current">Current</span>}
      </div>
      {view.options?.timer !== false && !task.current && !task.done &&
        (custom === undefined ? (
          <div className="tray-starts" role="group" aria-label={`Start a round on ${task.label}`}>
            {POMODORO_PRESETS.map((minutes) => (
              <button key={minutes} type="button" className="tray-button tray-start" onClick={() => start({ mode: 'pomodoro', minutes })} data-testid={`tray-start-${minutes}`}>
                {minutes} min
              </button>
            ))}
            <button type="button" className="tray-button tray-start" onClick={() => setCustom((POMODORO_PRESETS as readonly number[]).includes(view.prefs.minutes) ? '' : String(view.prefs.minutes))} data-testid="tray-start-custom">
              Custom
            </button>
            <button type="button" className="tray-button tray-start" onClick={() => start({ mode: 'stopwatch' })} data-testid="tray-start-live">
              Live
            </button>
          </div>
        ) : (
          <CustomRound value={custom} onChange={setCustom} onStart={(minutes) => start({ mode: 'pomodoro', minutes })} onCancel={() => setCustom(undefined)} />
        ))}
    </li>
  );
}

/** Custom: a round of so many minutes, typed. */
function CustomRound({ value, onChange, onStart, onCancel }: { value: string; onChange: (value: string) => void; onStart: (minutes: number) => void; onCancel: () => void }) {
  const minutes = customMinutes(value);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (minutes !== undefined) onStart(minutes);
  };
  return (
    <form className="tray-custom" onSubmit={submit}>
      <label className="tray-custom-field">
        <input
          value={value}
          inputMode="numeric"
          placeholder="30"
          autoFocus
          aria-label={`Minutes, ${CUSTOM_MINUTES.min} to ${CUSTOM_MINUTES.max}`}
          onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, 3))}
          onKeyDown={(event) => {
            // Escape leaves Custom, not the panel.
            if (event.key === 'Escape') {
              event.stopPropagation();
              onCancel();
            }
          }}
          data-testid="tray-custom-minutes"
        />
        <span>min</span>
      </label>
      <button type="submit" className="tray-button tray-start" disabled={minutes === undefined} data-testid="tray-custom-start">
        Start
      </button>
      <button type="button" className="tray-button" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}
