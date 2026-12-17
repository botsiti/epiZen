import { afterEach, expect, it, vi } from 'vitest';
import { initialTimer, pause, start, startRest } from '../../lib/timer';
import { timerNotify } from '../../lib/api';
import { applyBreakResponse, buildBreakAlert, deliverSystemNotification, isCurrentBreakAlert, testBreakAlert } from './notifications';

vi.mock('../../lib/api', () => ({ timerNotify: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true }));
afterEach(() => vi.clearAllMocks());

it('sends the toast copy and preview flag to Epizen and surfaces denied delivery', async () => {
  const preview = testBreakAlert(1, 360);
  await deliverSystemNotification(preview);
  expect(timerNotify).toHaveBeenCalledWith(preview.kicker, preview.title, preview.body, undefined, true);
  vi.mocked(timerNotify).mockRejectedValueOnce(new Error('Notifications disabled'));
  await expect(deliverSystemNotification(preview)).rejects.toThrow('Notifications disabled');
});

it('sends real focus completions to Notification Center with actions only for the waiting round', async () => {
  const alert = buildBreakAlert({ kind: 'focus', breakKind: 'short', breakSeconds: 300, autoStarted: false,
    task: { day: '2026-12-11', line: 3, path: 'day.md', label: 'Review' }, minutes: 25, cycleCompleted: 1, cycleTarget: 4 }, 1);
  await deliverSystemNotification(alert, 1234);
  expect(timerNotify).toHaveBeenCalledWith('Short break ready · 5 min', expect.stringContaining('Pomodoro complete'),
    expect.stringContaining('Review'), 1234, undefined);
  const rest = buildBreakAlert({ kind: 'rest', breakKind: 'short', autoStartedFocus: false, nextMinutes: 25 }, 2);
  await deliverSystemNotification(rest);
  expect(timerNotify).toHaveBeenLastCalledWith('Break complete', rest.title, rest.body, undefined, undefined);
});

it('retires each break action as soon as another timer surface handles it', () => {
  const idle = initialTimer();
  const task = { day: '2026-12-11', line: 3, path: 'day.md', label: 'Review' };
  const rest = startRest(idle, 1000);
  const next = start(idle, 2000, { id: 'new', task, minutes: 25, mode: 'pomodoro' });
  const ready = buildBreakAlert({ kind: 'rest', breakKind: 'short', autoStartedFocus: false, task, nextMinutes: 25 }, 1);
  expect(isCurrentBreakAlert(ready, idle)).toBe(true);
  expect(isCurrentBreakAlert(ready, next)).toBe(false);
  const active = buildBreakAlert({ kind: 'rest', breakKind: 'short', autoStartedFocus: true, task, nextMinutes: 25 }, 2);
  expect(isCurrentBreakAlert(active, next)).toBe(true);
  expect(isCurrentBreakAlert(active, pause(next, 3000))).toBe(false);
  const relaxing = buildBreakAlert({ kind: 'focus', breakKind: 'short', breakSeconds: 300, autoStarted: true,
    task, minutes: 25, cycleCompleted: 1, cycleTarget: 4 }, 3);
  expect(isCurrentBreakAlert(relaxing, rest)).toBe(true);
  expect(isCurrentBreakAlert(relaxing, idle)).toBe(false);
  expect(isCurrentBreakAlert(testBreakAlert(4, 300), next)).toBe(true);
});

it('limits native Start break and Skip actions to the current pending round and vault, while allowing post-midnight responses', () => {
  const state = initialTimer();
  const day = '2026-12-11', vault = '/copy';
  state.pendingBreak = { kind: 'short', seconds: 360, completedAt: 123, task: { day, vault, line: 1, path: 'day.md', label: 'Review' },
    minutes: 25, cycleCompleted: 1, cycleTarget: 4 };
  const timer = { state, startRest: vi.fn(), skipBreakToFocus: vi.fn() };
  const start = { action: 'start-break' as const, round: 123 };
  expect(applyBreakResponse({ ...start, round: 122 }, timer, vault, day)).toBe(false);
  expect(applyBreakResponse(start, timer, '/other', day)).toBe(false);
  // Two days later is stale and ignored.
  expect(applyBreakResponse(start, timer, vault, '2026-12-13')).toBe(false);
  expect(timer.startRest).not.toHaveBeenCalled();
  // Same day and immediate next civil day (past midnight) both work.
  expect(applyBreakResponse(start, timer, vault, '2026-12-12')).toBe(true);
  expect(timer.startRest).toHaveBeenCalledWith(360, 'short');
  expect(applyBreakResponse({ ...start, action: 'skip-break' }, timer, vault, '2026-12-12')).toBe(true);
  expect(timer.skipBreakToFocus).toHaveBeenCalledOnce();
  expect(applyBreakResponse(start, timer, vault, day)).toBe(true);
  state.pendingBreak = undefined;
  expect(applyBreakResponse(start, timer, vault, day)).toBe(false);
});
