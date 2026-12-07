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
  const [soundPlaying, setSoundPlaying] = useState(false);
  const soundEnabled = !!view && view.options?.sound !== false;
  const activeSoundDot = soundEnabled && soundPlaying && !sounds;

  return (
    <div className="tray" data-density={view?.options?.density} data-testid="tray">
      {shown && view && (
        <header className="tray-head">
          <Head shown={shown} />
          {view.options?.timer !== false && <Now view={view} shown={shown} send={send} />}
        </header>
      )}
      <nav className="tray-nav" aria-label="Menu bar shortcuts">
        <div className="tray-nav-group">
          <button type="button" className="tray-button tray-nav-item" disabled={!view?.navigation?.dailyNote} onClick={() => onOpen('daily-note')} data-testid="tray-open-daily">
            <TrayGlyph name="note" /> Daily note
          </button>
          <span className="tray-nav-divider" aria-hidden="true" />
          <button type="button" className="tray-button tray-nav-item" disabled={!view?.navigation?.calendar} onClick={() => onOpen('calendar')} data-testid="tray-open-calendar">
            <TrayGlyph name="calendar" /> Calendar
          </button>
        </div>
        {soundEnabled && (
          <button type="button" className="tray-button tray-sound-toggle" aria-expanded={sounds} aria-controls="tray-sounds" data-playing={soundPlaying ? 'true' : undefined} onClick={() => setSounds(!sounds)}>
            <TrayGlyph name="sound" /> Sound{activeSoundDot && <span className="tray-sound-dot" aria-hidden="true" />}
          </button>
        )}
      </nav>
      {soundEnabled && <FocusSound key={view?.scope ?? view?.vault} expanded={sounds} onPlaybackChange={setSoundPlaying} />}
      {(problem || view?.warning) && <p className="tray-warning" role="status">{problem ?? view?.warning}</p>}
      <span className="tray-divider" aria-hidden="true" />
      {shown && view ? (
        <div className="tray-scroll">
          {view.options?.tasks !== false && <Tasks key={JSON.stringify([view.scope ?? view.vault, view.day])} view={view} send={send} />}
        </div>
      ) : (
        <div className="tray-loading">
          <span className="tray-loading-mark" aria-hidden="true"><TrayGlyph name="clock" size={20} /></span>
          <p className="tray-empty">Epizen is opening…</p>
        </div>
      )}
      <footer className="tray-foot">
        <button type="button" className="tray-button tray-reveal" onClick={() => onOpen()} data-testid="tray-open">
          Open Epizen <TrayGlyph name="open" size={13} />
        </button>
        <button type="button" className="tray-button tray-quit" onClick={onQuit} data-testid="tray-quit">
          Quit
        </button>
      </footer>
    </div>
  );
}

const STROKE_GLYPHS = {
  note: 'M4.25 2.5h5.25l2.75 2.75v8.25a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1z M9.25 2.5v3h3 M6 8.5h4 M6 11h2.75',
  calendar: 'M2.75 4.75a1.25 1.25 0 0 1 1.25-1.25h8a1.25 1.25 0 0 1 1.25 1.25v7.5a1.25 1.25 0 0 1-1.25 1.25h-8a1.25 1.25 0 0 1-1.25-1.25z M5.5 2.25v2.25 M10.5 2.25v2.25 M2.75 7.25h10.5',
  sound: 'M2.5 7v2 M5.25 4.75v6.5 M8 2.75v10.5 M10.75 4.75v6.5 M13.5 7v2',
  open: 'M4.5 11.5l7-7 M6 4.5h5.5V10',
  rest: 'M11.85 9.95A4.65 4.65 0 0 1 6.05 4.15a4.85 4.85 0 1 0 5.8 5.8z',
  clock: 'M8 2.25a5.75 5.75 0 1 0 0 11.5a5.75 5.75 0 1 0 0-11.5z M8 4.75v3.25l2.35 1.45',
} as const;

const FILL_GLYPHS = {
  play: 'M5.1 3.7a.85.85 0 0 1 1.29-.73l6.15 4.31a.85.85 0 0 1 0 1.44l-6.15 4.31a.85.85 0 0 1-1.29-.73z',
  pause: 'M4.25 3.85a.85.85 0 0 1 .85-.85h.9a.85.85 0 0 1 .85.85v8.3a.85.85 0 0 1-.85.85h-.9a.85.85 0 0 1-.85-.85z M9.15 3.85a.85.85 0 0 1 .85-.85h.9a.85.85 0 0 1 .85.85v8.3a.85.85 0 0 1-.85.85h-.9a.85.85 0 0 1-.85-.85z',
  stop: 'M3.75 5.35a1.6 1.6 0 0 1 1.6-1.6h5.3a1.6 1.6 0 0 1 1.6 1.6v5.3a1.6 1.6 0 0 1-1.6 1.6h-5.3a1.6 1.6 0 0 1-1.6-1.6z',
} as const;

type GlyphName = keyof typeof STROKE_GLYPHS | keyof typeof FILL_GLYPHS;
const isFillGlyph = (name: GlyphName): name is keyof typeof FILL_GLYPHS => name in FILL_GLYPHS;

function TrayGlyph({ name, size = 14 }: { name: GlyphName; size?: number }) {
  if (isFillGlyph(name)) {
    return (
      <svg aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" fill="currentColor">
        <path d={FILL_GLYPHS[name]} />
      </svg>
    );
  }
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d={STROKE_GLYPHS[name]} />
    </svg>
  );
}

/** "Today", the date, and a fine glass line from 00 to 24 with a mark at now. */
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
          <span className="tray-marker" />
          <span className="tray-clock">{shown.clock}</span>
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
  const currentTask = view.tasks.find((task) => task.current);
  const tone = rest ? 'var(--rest)' : (currentTask?.color ?? 'var(--accent)');
  const unlistedCurrent = Boolean(round && !view.tasks.some((task) => task.current && !task.done));

  return (
    <section className="tray-now" data-testid="tray-now" data-state={state} style={{ '--session-tone': tone } as CSSProperties}>
      {round || rest ? (
        <div className="tray-now-row">
          <div className="tray-now-main">
            <strong className="tray-now-time" data-testid="tray-time">{round?.time ?? rest?.time}</strong>
            <span className="tray-caption tray-now-meta">
              <span className="tray-live-dot" aria-hidden="true" />
              <span className="tray-now-kind">{description}</span>
              <span className="tray-meta-sep" aria-hidden="true">·</span>
              <span className="tray-now-logged">{shown.focused}</span>
            </span>
          </div>
          <div className="tray-now-actions">
            {round ? (
              <>
                <RoundButton kind={paused ? 'resume' : 'pause'} label={paused ? 'Resume' : 'Pause'} icon={paused ? 'play' : 'pause'} primary send={send} />
                <RoundButton kind="stop" label="Stop" icon="stop" send={send} />
              </>
            ) : (
              <RoundButton kind="skip-rest" label="Skip rest" primary send={send} />
            )}
          </div>
        </div>
      ) : (
        <div className="tray-now-row">
          <div className="tray-now-main">
            <strong className="tray-now-figure">{shown.focused}</strong>
            <span className="tray-caption">Focused today</span>
          </div>
          <div className="tray-now-side">
            <div className="tray-day-stat">
              <strong>{shown.percent}%</strong>
              <span className="tray-caption">Day</span>
            </div>
            {view.vault && (
              <>
                <span className="tray-side-divider" aria-hidden="true" />
                <RoundButton kind="rest" label="Rest" icon="rest" send={send} />
              </>
            )}
          </div>
        </div>
      )}
      {unlistedCurrent && <p className="tray-now-task" title={session?.label}>{session?.label || 'Untitled'}</p>}
      {progress !== undefined && <span className="tray-progress" style={{ '--progress': progress } as CSSProperties} aria-hidden="true" />}
    </section>
  );
}

function RoundButton({ kind, label, icon, primary, send }: { kind: 'resume' | 'pause' | 'stop' | 'skip-rest' | 'rest'; label: string; icon?: GlyphName; primary?: boolean; send: Props['send'] }) {
  return (
    <button type="button" className={primary ? 'tray-button tray-round is-primary' : 'tray-button tray-round'} onClick={() => send({ kind })} data-testid={`tray-${kind}`}>
      {icon && <TrayGlyph name={icon} size={kind === 'rest' ? 13 : 11} />}
      {label}
    </button>
  );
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
        {view.tasks.length > 0 && <p className="tray-count">{open.length} open</p>}
      </div>
      {empty ? (
        <div className="tray-empty-card"><p className="tray-none">{empty}</p></div>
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

/** One of today's tasks: its category, words and minutes, and a quiet segmented start bar. */
function TaskRow({ task, view, send }: { task: PanelTask; view: PanelView; send: Props['send'] }) {
  const [custom, setCustom] = useState<string>();
  const start = (how: RoundHow) => {
    setCustom(undefined);
    send(startCommand(view.day, task, how));
  };
  const color = task.color ?? 'var(--accent)';
  const rowClass = ['tray-task', task.done ? 'is-done' : '', task.current ? 'is-current' : ''].filter(Boolean).join(' ');

  return (
    <li className={rowClass} style={{ '--category-color': color } as CSSProperties} data-testid="tray-task">
      <div className="tray-task-meta">
        <span className="tray-category" style={{ '--category-color': color } as CSSProperties}>
          {task.category ?? 'Uncategorized'}
        </span>
        <span className={task.minutes > 0 ? 'tray-logged' : 'tray-logged is-zero'}>{formatMinutes(task.minutes)} logged</span>
      </div>
      <div className="tray-task-top">
        <p className="tray-task-label" title={task.label}>{task.label || 'Untitled'}</p>
        {task.current && <span className="tray-current"><span className="tray-current-dot" aria-hidden="true" />Current</span>}
      </div>
      {view.options?.timer !== false && !task.current && !task.done && (
        custom === undefined ? (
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
        )
      )}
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
      <button type="submit" className="tray-button tray-custom-go" disabled={minutes === undefined} data-testid="tray-custom-start">
        Start
      </button>
      <button type="button" className="tray-button tray-custom-cancel" onClick={onCancel}>
        Cancel
      </button>
    </form>
  );
}
