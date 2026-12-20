import { useState, type CSSProperties, type FormEvent } from 'react';
import { formatMinutes } from '../lib/day';
import { CUSTOM_MINUTES, elapsed, formatSeconds, POMODORO_PRESETS, RUNAWAY_STOPWATCH_SECONDS, type PendingBreak } from '../lib/timer';
import { customMinutes, panelNow, startCommand, type PanelNow, type PanelTask, type PanelView, type RoundHow, type TrayCommand, type TrayDestination } from '../lib/tray';
import { FocusSound } from './FocusSound';

interface Props {
  /** What the main window last published; nothing before it has. */
  view?: PanelView;
  now: number;
  send: (command: TrayCommand) => void;
  onOpen: (destination?: TrayDestination) => void;
  problem?: string;
  onQuickEntry?: () => void;
  onQuit: () => void;
}

/** The day’s focus, tasks, and shortcuts under the macOS status item. */
export function TrayPanel({ view, now, send, onOpen, onQuickEntry, onQuit, problem }: Props) {
  const shown = view && panelNow(view, now);
  const [sounds, setSounds] = useState(false);
  const [soundPlaying, setSoundPlaying] = useState(false);
  const [soundLabel, setSoundLabel] = useState('Brown noise');
  const [dismissedNotice, setDismissedNotice] = useState<string>();
  const soundEnabled = !!view && view.options?.sound !== false;
  const activeSoundDot = soundEnabled && soundPlaying && !sounds;
  const soundControlLabel = soundPlaying ? `Focus sound: ${soundLabel}` : 'Focus sound';

  const notice = problem ?? view?.warning;
  if (dismissedNotice && dismissedNotice !== notice) setDismissedNotice(undefined);
  const showNotice = Boolean(notice && notice !== dismissedNotice);

  const pendingBreak = view?.options?.timer !== false && !view?.session && !view?.rest ? view?.pendingBreak : undefined;

  const soundPhase = view?.options?.timer === false ? 'idle'
    : pendingBreak || view?.rest ? 'break'
    : view?.session?.mode === 'pomodoro' ? 'pomodoro' : 'idle';

  return (
    <div className="tray" data-density={view?.options?.density} data-testid="tray">
      {pendingBreak && view ? (
        <BreakPrompt pending={pendingBreak} nextMinutes={view.prefs.minutes} send={send} />
      ) : (
        <>
          {shown && view && (
            <header className="tray-head">
              <Head shown={shown} />
              {view.options?.timer !== false && <Now view={view} shown={shown} now={now} send={send} />}
            </header>
          )}
          <nav className="tray-nav" aria-label="Menu bar shortcuts">
            <div className="tray-nav-group">
              <button type="button" className="tray-button tray-nav-item" disabled={!view?.navigation?.dailyNote} onClick={() => onOpen('daily-note')} data-testid="tray-open-daily">
                <TrayGlyph name="note" size={13} /> Daily note
              </button>
              <span className="tray-nav-divider" aria-hidden="true" />
              <button type="button" className="tray-button tray-nav-item" disabled={!view?.navigation?.calendar} onClick={() => onOpen('calendar')} data-testid="tray-open-calendar">
                <TrayGlyph name="calendar" size={13} /> Calendar
              </button>
              {onQuickEntry && (
                <>
                  <span className="tray-nav-divider" aria-hidden="true" />
                  <button type="button" className="tray-button tray-nav-item" onClick={onQuickEntry} data-testid="tray-quick-entry">
                    <TrayGlyph name="plus" size={12} /> Quick Entry
                  </button>
                </>
              )}
            </div>
            {soundEnabled && (
              <button
                type="button"
                className="tray-button tray-sound-toggle"
                aria-label={soundControlLabel}
                title={soundControlLabel}
                aria-expanded={sounds}
                aria-controls="tray-sounds"
                data-playing={soundPlaying ? 'true' : undefined}
                data-testid="tray-sound-toggle"
                onClick={() => setSounds(!sounds)}
              >
                <TrayGlyph name="sound" size={15} />
                {activeSoundDot && <span className="tray-sound-dot" aria-hidden="true" />}
              </button>
            )}
          </nav>
        </>
      )}
      {soundEnabled && (
        <FocusSound
          key={view?.scope ?? view?.vault}
          expanded={sounds && !pendingBreak}
          phase={soundPhase}
          onPlaybackChange={setSoundPlaying}
          onSelectedChange={setSoundLabel}
        />
      )}
      {!pendingBreak && (
        <>
          {showNotice && notice && (
            <div className="tray-warning" role="status" data-testid="tray-warning">
              <span className="tray-warning-icon" aria-hidden="true"><TrayGlyph name="notice" size={13} /></span>
              <p className="tray-warning-text">{notice}</p>
              <button
                type="button"
                className="tray-warning-dismiss"
                aria-label="Dismiss notice"
                title="Dismiss"
                onClick={() => setDismissedNotice(notice)}
              >
                <TrayGlyph name="close" size={10} />
              </button>
            </div>
          )}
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
        </>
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

/** Intuitive Pomodoro completion screen inside the menu bar panel: Relax, Skip break, or Exit. */
function BreakPrompt({ pending, nextMinutes, send }: { pending: PendingBreak; nextMinutes: number; send: Props['send'] }) {
  const isLong = pending.kind === 'long';
  const breakLabel = formatSeconds(pending.seconds);
  const breakMinutes = Math.max(1, Math.round(pending.seconds / 60));
  const ticks = Array.from({ length: 19 }, (_, index) => -90 + index * 10);

  return (
    <section className="tray-break-prompt" aria-label="Pomodoro complete" data-testid="tray-break-prompt">
      <div className="tray-break-top">
        <span className="tray-break-kicker">{isLong ? 'Long break' : 'Pomodoro'}</span>
        <span
          className="tray-break-cycle"
          aria-label={`${pending.cycleCompleted} of ${pending.cycleTarget} Pomodoros in cycle`}
        >
          {pending.cycleTarget <= 6 ? (
            <>
              {Array.from({ length: pending.cycleTarget }, (_, index) => (
                <i key={index} className={index < pending.cycleCompleted ? 'tray-cycle-dot is-done' : 'tray-cycle-dot'} aria-hidden="true" />
              ))}
              <i className={isLong ? 'tray-cycle-long is-active' : 'tray-cycle-long'} aria-hidden="true" />
            </>
          ) : (
            <span className="tray-cycle-count">
              {pending.cycleCompleted}/{pending.cycleTarget}
            </span>
          )}
        </span>
      </div>

      <div className="tray-break-center">
        <div className="tray-break-emblem" aria-hidden="true">
          <svg width="152" height="140" viewBox="0 0 152 140" fill="none">
            <defs>
              <linearGradient id="trayPomoBody" x1="42" y1="36" x2="108" y2="112" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#f6b38b" />
                <stop offset="55%" stopColor="#ee9680" />
                <stop offset="100%" stopColor="#e48082" />
              </linearGradient>
              <linearGradient id="trayPomoStem" x1="76" y1="29" x2="76" y2="48" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#68c99d" />
                <stop offset="100%" stopColor="#86d8ac" stopOpacity="0.65" />
              </linearGradient>
            </defs>
            {ticks.map((deg) => {
              const rad = (deg * Math.PI) / 180;
              const x1 = 76 + Math.cos(rad) * 48;
              const y1 = 74 + Math.sin(rad) * 48;
              const x2 = 76 + Math.cos(rad) * 56;
              const y2 = 74 + Math.sin(rad) * 56;
              return <line key={deg} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#d8b85c" strokeOpacity="0.68" strokeWidth="1.5" strokeLinecap="round" />;
            })}
            <path d="M35 39l2.4 5.6 5.6 2.4-5.6 2.4L35 55l-2.4-5.6L27 47l5.6-2.4z" fill="#ddb85c" fillOpacity="0.88" />
            <ellipse cx="76" cy="76" rx="37" ry="33" fill="url(#trayPomoBody)" />
            <path d="M76 32c1.2 4.5 4.2 6.8 10 6.5-3.6 3.5-4.8 7-3.4 10.5-3.8-2.4-6.6-2.6-6.6-2.6s-2.8.2-6.6 2.6c1.4-3.5.2-7-3.4-10.5 5.8.3 8.8-2 10-6.5z" fill="url(#trayPomoStem)" />
          </svg>
        </div>

        <h2 className="tray-break-title">{isLong ? 'Cycle complete.' : 'You’ve got a Pomo.'}</h2>
        <p className="tray-break-sub">
          {isLong ? `Time for a ${breakMinutes} min long break.` : `Time to relax · ${breakMinutes} min break.`}
        </p>
        {pending.task.label && (
          <p className="tray-break-task" title={pending.task.label}>
            {pending.minutes}m logged · {pending.task.label}
          </p>
        )}

        <div className="tray-break-actions">
          <button
            type="button"
            className="tray-break-btn is-primary"
            onClick={() => send({ kind: 'start-break' })}
            data-testid="tray-break-relax"
          >
            <span>Relax</span>
            <small>{breakLabel}</small>
          </button>
          <button
            type="button"
            className="tray-break-btn is-outline"
            onClick={() => send({ kind: 'skip-break' })}
            title={`Skip break and start a ${nextMinutes} min Pomodoro`}
            data-testid="tray-break-skip"
          >
            Skip
          </button>
          <button
            type="button"
            className="tray-break-btn is-quiet"
            onClick={() => send({ kind: 'dismiss-break' })}
            data-testid="tray-break-exit"
          >
            Exit
          </button>
        </div>
      </div>
    </section>
  );
}

const STROKE_GLYPHS = {
  note: 'M4.25 2.5h5.25l2.75 2.75v8.25a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1z M9.25 2.5v3h3 M6 8.5h4 M6 11h2.75',
  calendar: 'M2.75 4.75a1.25 1.25 0 0 1 1.25-1.25h8a1.25 1.25 0 0 1 1.25 1.25v7.5a1.25 1.25 0 0 1-1.25 1.25h-8a1.25 1.25 0 0 1-1.25-1.25z M5.5 2.25v2.25 M10.5 2.25v2.25 M2.75 7.25h10.5',
  plus: 'M8 3.25v9.5 M3.25 8h9.5',
  sound: 'M2.5 7v2 M5.25 4.75v6.5 M8 2.75v10.5 M10.75 4.75v6.5 M13.5 7v2',
  notice: 'M8 2.25a5.75 5.75 0 1 0 0 11.5a5.75 5.75 0 1 0 0-11.5z M8 7.4v3.35 M8 5.25h.01',
  close: 'M4.25 4.25l7.5 7.5 M11.75 4.25l-7.5 7.5',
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

function Now({ view, shown, now, send }: { view: PanelView; shown: PanelNow; now: number; send: Props['send'] }) {
  const { session } = view;
  const { round, rest } = shown;
  const [confirmingRunaway, setConfirmingRunaway] = useState(false);
  const [trimInput, setTrimInput] = useState('45');
  const paused = round?.state === 'paused';
  const elapsedSeconds = session ? Math.floor(elapsed(session, now) / 1000) : 0;
  const elapsedMinutes = Math.max(1, Math.floor(elapsedSeconds / 60));
  const isRunawayStopwatch = Boolean(session && session.mode === 'stopwatch' && !session.sleepGap && elapsedSeconds >= RUNAWAY_STOPWATCH_SECONDS);
  if (confirmingRunaway && (!session || !isRunawayStopwatch)) setConfirmingRunaway(false);
  const trimMinutes = (() => {
    const parsed = Number(trimInput.trim());
    return Number.isInteger(parsed) && parsed >= 1 && parsed < 24 * 60 && parsed < elapsedMinutes ? parsed : undefined;
  })();
  const state = round ? (paused ? 'paused' : 'running') : rest ? 'rest' : 'idle';
  const progress = round?.progress ?? rest?.progress;
  const description = round ? (paused ? 'Paused' : round.kind) : rest ? (view.rest?.kind === 'long' ? 'Long break' : 'Rest') : undefined;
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
                <button
                  type="button"
                  className="tray-button tray-round"
                  onClick={() => {
                    if (isRunawayStopwatch) setConfirmingRunaway(true);
                    else send({ kind: 'stop' });
                  }}
                  data-testid="tray-stop"
                >
                  <TrayGlyph name="stop" size={11} />
                  Stop
                </button>
                {session?.mode === 'stopwatch' && (
                  <button
                    type="button"
                    className="tray-button tray-round"
                    onClick={() => {
                      setConfirmingRunaway(false);
                      send({ kind: 'cancel' });
                    }}
                    data-testid="tray-discard"
                  >
                    Discard
                  </button>
                )}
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
      {session?.sleepGap && (
        <div className="tray-recovery" role="status" data-testid="tray-sleep-gap">
          <p className="tray-caption">Paused before Mac slept ({formatMinutes(Math.floor(elapsed(session, now) / 60_000))} focused).</p>
          <div className="tray-recovery-actions">
            <button type="button" className="tray-button tray-round is-primary" onClick={() => send({ kind: 'stop' })} data-testid="tray-sleep-keep">
              Keep {formatMinutes(Math.floor(elapsed(session, now) / 60_000))}
            </button>
            <button type="button" className="tray-button tray-round" onClick={() => send({ kind: 'resume' })} data-testid="tray-sleep-resume">
              Resume
            </button>
            <button type="button" className="tray-button tray-round" onClick={() => send({ kind: 'cancel' })} data-testid="tray-sleep-discard">
              Discard
            </button>
          </div>
        </div>
      )}
      {confirmingRunaway && session && (
        <div className="tray-recovery" role="dialog" aria-label="Confirm long stopwatch session" data-testid="tray-runaway-confirm">
          <p className="tray-caption">Ran for {formatMinutes(elapsedMinutes)}. Log all, trim, or discard?</p>
          <div className="tray-recovery-trim">
            <input
              type="text"
              inputMode="numeric"
              value={trimInput}
              onChange={(event) => setTrimInput(event.target.value)}
              aria-label="Trim stopwatch to minutes"
              data-testid="tray-runaway-trim-input"
            />
            <span className="tray-caption">min</span>
            <button
              type="button"
              className="tray-button tray-round is-primary"
              disabled={trimMinutes === undefined}
              onClick={() => {
                if (trimMinutes === undefined) return;
                setConfirmingRunaway(false);
                send({ kind: 'stop-trimmed', minutes: trimMinutes });
              }}
              data-testid="tray-runaway-trim"
            >
              Trim
            </button>
          </div>
          <div className="tray-recovery-actions">
            <button type="button" className="tray-button tray-round" onClick={() => { setConfirmingRunaway(false); send({ kind: 'stop' }); }} data-testid="tray-runaway-log-full">
              Log {formatMinutes(elapsedMinutes)}
            </button>
            <button type="button" className="tray-button tray-round" onClick={() => { setConfirmingRunaway(false); send({ kind: 'cancel' }); }} data-testid="tray-runaway-discard">
              Discard
            </button>
            <button type="button" className="tray-button tray-round" onClick={() => setConfirmingRunaway(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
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
