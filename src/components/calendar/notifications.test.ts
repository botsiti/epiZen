import { afterEach, expect, it, vi } from 'vitest';
import { initialTimer } from '../../lib/timer';
import { timerNotify } from '../../lib/api';
import { applyBreakResponse, deliverSystemNotification, testBreakAlert } from './notifications';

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

it('limits native Start break and Skip actions to the current pending round, vault and day', () => {
  const state = initialTimer();
  const day = '2026-12-11', vault = '/copy';
  state.pendingBreak = { kind: 'short', seconds: 360, completedAt: 123, task: { day, vault, line: 1, path: 'day.md', label: 'Review' },
    minutes: 25, cycleCompleted: 1, cycleTarget: 4 };
  const timer = { state, startRest: vi.fn(), skipBreakToFocus: vi.fn() };
  const start = { action: 'start-break' as const, round: 123 };
  expect(applyBreakResponse({ ...start, round: 122 }, timer, vault, day)).toBe(false);
  expect(applyBreakResponse(start, timer, '/other', day)).toBe(false);
  expect(applyBreakResponse(start, timer, vault, '2026-12-12')).toBe(false);
  expect(timer.startRest).not.toHaveBeenCalled();
  expect(applyBreakResponse(start, timer, vault, day)).toBe(true);
  expect(timer.startRest).toHaveBeenCalledWith(360, 'short');
  expect(applyBreakResponse({ ...start, action: 'skip-break' }, timer, vault, day)).toBe(true);
  expect(timer.skipBreakToFocus).toHaveBeenCalledOnce();
  state.pendingBreak = undefined;
  expect(applyBreakResponse(start, timer, vault, day)).toBe(false);
});
