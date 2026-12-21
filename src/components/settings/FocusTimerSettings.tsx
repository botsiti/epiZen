import { useEffect, useRef, useState } from 'react';
import { formatMinutes } from '../../lib/day';
import type { DayEntry } from '../../lib/rollup';
import {
  CHIME_MELODIES,
  CUSTOM_MINUTES,
  cycleCountForDay,
  dayKey,
  LONG_BREAK_INTERVAL_LIMITS,
  LONG_BREAK_LIMITS,
  sessionAttributionDay,
  SHORT_BREAK_LIMITS,
  type ChimeMelody,
} from '../../lib/timer';
import { previewMelody } from '../calendar/chime';
import { TimerCard } from '../calendar/Timer';
import type { DayTaskRef, TaskChoice } from '../calendar/types';
import type { TimerApi } from '../calendar/useTimer';
import { PomodoroStats } from '../insights/PomodoroStats';
import './focusTimerSettings.css';

const QUICK_PRESETS = [
  { label: '25 / 5', minutes: 25, short: 5, long: 15, interval: 4 },
  { label: '20 / 5', minutes: 20, short: 5, long: 20, interval: 3 },
  { label: '50 / 10', minutes: 50, short: 10, long: 25, interval: 3 },
] as const;

interface Props {
  timer: TimerApi;
  tasks: DayTaskRef[];
  categories: string[];
  timeZone?: string;
  onStart: (choice: TaskChoice) => void;
  startProblem?: string;
  days: readonly DayEntry[];
  today: Date;
  onTestNotification?: () => void;
  onOpenStatistics?: () => void;
}

/** Focused numeric stepper row matching Epizen's tactile Liquid Glass inputs. */
function StepperRow({
  dot,
  label,
  hint,
  value,
  min,
  max,
  step = 1,
  unit,
  testId,
  onChange,
}: {
  dot: 'focus' | 'short' | 'long' | 'cycle';
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit: string;
  testId: string;
  onChange: (next: number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const shown = draft ?? String(value);
  const clamp = (n: number) => Math.min(max, Math.max(min, Math.round(n)));

  const commit = (raw: string) => {
    setDraft(undefined);
    const parsed = Number(raw.trim());
    if (raw.trim() !== '' && Number.isFinite(parsed)) onChange(clamp(parsed));
  };

  return (
    <div className="pomo-option-row">
      <div className="pomo-option-copy">
        <span className="pomo-option-title">
          <i className={`pomo-option-dot is-${dot}`} aria-hidden="true" />
          <strong>{label}</strong>
        </span>
        <small>{hint}</small>
      </div>
      <div className="pomo-stepper">
        <button
          type="button"
          className="pomo-step-btn"
          aria-label={`Decrease ${label.toLowerCase()}`}
          disabled={value <= min}
          onClick={() => {
            setDraft(undefined);
            onChange(clamp(value - step));
          }}
        >
          −
        </button>
        <label className="pomo-step-field">
          <input
            type="text"
            inputMode="numeric"
            aria-label={label}
            value={shown}
            onChange={(event) => {
              const cleaned = event.target.value.replace(/\D/g, '').slice(0, 3);
              setDraft(cleaned);
              const parsed = Number(cleaned);
              if (cleaned !== '' && parsed >= min && parsed <= max) onChange(parsed);
            }}
            onBlur={() => {
              if (draft !== undefined) commit(draft);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
              if (event.key === 'Escape') setDraft(undefined);
              if (event.key === 'ArrowUp') {
                event.preventDefault();
                onChange(clamp(value + step));
              }
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                onChange(clamp(value - step));
              }
            }}
            data-testid={testId}
          />
          <span>{unit}</span>
        </label>
        <button
          type="button"
          className="pomo-step-btn"
          aria-label={`Increase ${label.toLowerCase()}`}
          disabled={value >= max}
          onClick={() => {
            setDraft(undefined);
            onChange(clamp(value + step));
          }}
        >
          +
        </button>
      </div>
    </div>
  );
}

/** Settings → Focus timer: live timer, cycle preview, Pomodoro options, melodies, alerts and visual stats. */
export function FocusTimerSettings({
  timer,
  tasks,
  categories,
  timeZone,
  onStart,
  startProblem,
  days,
  today,
  onTestNotification,
  onOpenStatistics,
}: Props) {
  const { prefs, session, rest, pendingBreak } = timer.state;
  const displayDay = session ? sessionAttributionDay(session) : dayKey(today);
  const cycleCount = cycleCountForDay(timer.state, displayDay);
  const shortMinutes = Math.max(1, Math.round(prefs.rest / 60));
  const longMinutes = Math.max(1, Math.round(prefs.longBreak / 60));
  const interval = prefs.longBreakInterval;
  const [playingMelody, setPlayingMelody] = useState<ChimeMelody>();
  const playTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(playTimeout.current), []);

  const audition = (melody: ChimeMelody, cue: 'focus' | 'long-break' = 'focus') => {
    if (melody === 'silent') return;
    previewMelody(melody, cue);
    setPlayingMelody(melody);
    clearTimeout(playTimeout.current);
    playTimeout.current = setTimeout(() => setPlayingMelody(undefined), 1400);
  };

  const totalCycleMinutes = prefs.minutes * interval + shortMinutes * Math.max(0, interval - 1) + longMinutes;
  const remainingToLong = Math.max(0, interval - cycleCount);
  const inLongBreak = rest?.kind === 'long' || pendingBreak?.kind === 'long';
  const inShortBreak = (rest && rest.kind !== 'long') || pendingBreak?.kind === 'short';

  return (
    <div className="settings-focus-timer" data-testid="focus-timer-settings">
      {/* Band 1: Live Timer + Cycle Rhythm */}
      <div className="pomo-stage">
        <div className="pomo-stage-timer">
          <TimerCard timer={timer} tasks={tasks} categories={categories} timeZone={timeZone} onStart={onStart} />
          {startProblem && (
            <p className="preferences-error" role="alert">
              {startProblem}
            </p>
          )}
        </div>

        <section className="pomo-cycle-card" aria-label="Pomodoro cycle preview" data-testid="pomo-cycle-card">
          <div className="pomo-cycle-head">
            <span className="kicker">Pomodoro cycle</span>
            <span className="pomo-cycle-total">{formatMinutes(totalCycleMinutes)} / cycle</span>
          </div>

          <div className="pomo-cycle-track" aria-hidden="true">
            {interval <= 5 ? (
              Array.from({ length: interval }, (_, index) => {
                const done = inLongBreak || index < cycleCount;
                const active = !inLongBreak && Boolean(session && session.mode === 'pomodoro') && index === cycleCount;
                return (
                  <span key={index} className="pomo-cycle-step">
                    <span className={`pomo-cycle-node${done ? ' is-done' : ''}${active ? ' is-active' : ''}`}>{prefs.minutes}m</span>
                    {index < interval - 1 && (
                      <span className={`pomo-cycle-sep${inShortBreak && index === cycleCount - 1 ? ' is-active' : ''}`}>
                        {shortMinutes}m
                      </span>
                    )}
                  </span>
                );
              })
            ) : (
              <span className="pomo-cycle-step">
                <span className={`pomo-cycle-node${cycleCount > 0 ? ' is-done' : ''}`}>
                  {prefs.minutes}m × {interval}
                </span>
                <span className="pomo-cycle-sep">{shortMinutes}m between</span>
              </span>
            )}
            <span className={`pomo-cycle-long-node${inLongBreak ? ' is-active' : ''}`}>{longMinutes}m long</span>
          </div>

          <div className="pomo-cycle-foot">
            <span>
              {inLongBreak
                ? 'Cycle complete · enjoying long break'
                : remainingToLong === 1
                  ? 'Next completed Pomodoro triggers a long break'
                  : `${cycleCount} of ${interval} Pomodoros before long break`}
            </span>
            {cycleCount > 0 && (
              <button type="button" className="pomo-cycle-reset" onClick={timer.resetCycle} data-testid="pomo-reset-cycle">
                Reset cycle
              </button>
            )}
          </div>
        </section>
      </div>

      {/* Band 2: Durations + Flow, Notifications & Break Melody */}
      <div className="pomo-settings-grid">
        <section className="pomo-panel" aria-label="Timer options">
          <div className="pomo-panel-head">
            <h3>Timer options</h3>
            <div className="pomo-preset-pills" role="group" aria-label="Quick Pomodoro presets">
              {QUICK_PRESETS.map((preset) => {
                const active =
                  prefs.minutes === preset.minutes &&
                  shortMinutes === preset.short &&
                  longMinutes === preset.long &&
                  interval === preset.interval;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    aria-pressed={active}
                    className={active ? 'pomo-preset-pill is-active' : 'pomo-preset-pill'}
                    onClick={() =>
                      timer.setPrefs({
                        minutes: preset.minutes,
                        rest: preset.short * 60,
                        longBreak: preset.long * 60,
                        longBreakInterval: preset.interval,
                      })
                    }
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pomo-option-list">
            <StepperRow
              dot="focus"
              label="Pomodoro duration"
              hint="Length of one focus round"
              value={prefs.minutes}
              min={CUSTOM_MINUTES.min}
              max={CUSTOM_MINUTES.max}
              step={5}
              unit="min"
              testId="pomo-duration-input"
              onChange={(minutes) => timer.setPrefs({ minutes })}
            />
            <StepperRow
              dot="short"
              label="Short break duration"
              hint="Pause between focus rounds"
              value={shortMinutes}
              min={SHORT_BREAK_LIMITS.min}
              max={SHORT_BREAK_LIMITS.max}
              step={1}
              unit="min"
              testId="pomo-short-break-input"
              onChange={(minutes) => timer.setPrefs({ rest: minutes * 60 })}
            />
            <StepperRow
              dot="long"
              label="Long break duration"
              hint="Extended rest after a full cycle"
              value={longMinutes}
              min={LONG_BREAK_LIMITS.min}
              max={LONG_BREAK_LIMITS.max}
              step={5}
              unit="min"
              testId="pomo-long-break-input"
              onChange={(minutes) => timer.setPrefs({ longBreak: minutes * 60 })}
            />
            <StepperRow
              dot="cycle"
              label="Pomodoros per long break"
              hint="Rounds completed before a long break"
              value={interval}
              min={LONG_BREAK_INTERVAL_LIMITS.min}
              max={LONG_BREAK_INTERVAL_LIMITS.max}
              step={1}
              unit={interval === 1 ? 'pomo' : 'pomos'}
              testId="pomo-interval-input"
              onChange={(longBreakInterval) => timer.setPrefs({ longBreakInterval })}
            />
          </div>
        </section>

        <section className="pomo-panel" aria-label="Flow and notifications">
          <div className="pomo-panel-head">
            <h3>Flow &amp; alerts</h3>
          </div>

          <div className="pomo-toggle-list">
            <label className="pomo-toggle-row">
              <span className="pomo-toggle-copy">
                <strong>Auto-start break</strong>
                <small>Begin short or long break when a Pomodoro ends</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="preference-switch"
                checked={prefs.autoStartBreak}
                onChange={(event) => timer.setPrefs({ autoStartBreak: event.target.checked })}
                data-testid="pomo-autostart-break"
              />
            </label>

            <label className="pomo-toggle-row">
              <span className="pomo-toggle-copy">
                <strong>Auto-start next Pomodoro</strong>
                <small>Continue the same task automatically after a break</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="preference-switch"
                checked={prefs.autoStartPomodoro}
                onChange={(event) => timer.setPrefs({ autoStartPomodoro: event.target.checked })}
                data-testid="pomo-autostart-pomo"
              />
            </label>

            <div className="pomo-toggle-row">
              <label className="pomo-toggle-copy" htmlFor="pomo-break-notifications">
                <strong>Break notifications</strong>
                <small>Show Pomodoro and break alerts in Epizen and macOS Notification Center.</small>
              </label>
              <div className="pomo-toggle-end">
                {prefs.breakNotifications && onTestNotification && (
                  <button
                    type="button"
                    className="quiet-button pomo-test-btn"
                    onClick={() => {
                      audition(prefs.melody, 'focus');
                      onTestNotification();
                    }}
                    data-testid="pomo-test-notification"
                  >
                    Test
                  </button>
                )}
                <input
                  id="pomo-break-notifications"
                  type="checkbox"
                  role="switch"
                  className="preference-switch"
                  checked={prefs.breakNotifications}
                  onChange={(event) => timer.setPrefs({ breakNotifications: event.target.checked })}
                  data-testid="pomo-break-notifications"
                />
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Band 2b: Full-width Break Melody Strip */}
      <section className="pomo-panel pomo-melody-panel" aria-label="Break melody">
        <div className="pomo-melody-head">
          <div className="pomo-melody-title">
            <h3>Break melody</h3>
            <small>Gentle chime played when a Pomodoro or break finishes</small>
          </div>
          <button
            type="button"
            className="quiet-button pomo-preview-btn"
            disabled={prefs.melody === 'silent'}
            onClick={() => audition(prefs.melody, 'focus')}
            data-testid="pomo-preview-melody"
          >
            <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
              <path d="M5 3.6a.8.8 0 0 1 1.24-.67l6.2 4.4a.8.8 0 0 1 0 1.34l-6.2 4.4A.8.8 0 0 1 5 12.4z" />
            </svg>
            Preview
          </button>
        </div>
        <div className="pomo-melody-grid" role="radiogroup" aria-label="Break melody">
          {CHIME_MELODIES.map((item) => {
            const chosen = prefs.melody === item.id;
            const playing = playingMelody === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={chosen}
                data-playing={playing ? 'true' : undefined}
                className={chosen ? 'pomo-melody-chip is-chosen' : 'pomo-melody-chip'}
                onClick={() => {
                  timer.setPrefs({ melody: item.id });
                  audition(item.id, 'focus');
                }}
                data-testid={`pomo-melody-${item.id}`}
              >
                <span className="pomo-melody-name">{item.name}</span>
                <small className="pomo-melody-tag">{item.tag}</small>
              </button>
            );
          })}
        </div>
      </section>

      {/* Band 3: Visual Pomodoro Statistics */}
      <PomodoroStats days={days} today={today} onOpenStatistics={onOpenStatistics} />
    </div>
  );
}
