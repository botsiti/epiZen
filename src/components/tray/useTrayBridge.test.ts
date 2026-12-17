import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { onTrayCommand, onTimerDue, onTrayShown, publishTray } from '../../lib/api';
import { today } from '../../lib/dates';
import { dayKey, initialTimer, start, type TimerState } from '../../lib/timer';
import { panelView, type TrayCommand } from '../../lib/tray';
import type { TimerApi } from '../calendar/useTimer';
import { runCommand, useTrayBridge } from './useTrayBridge';

const bus = vi.hoisted(() => ({
  command: undefined as ((value: unknown) => void) | undefined,
  due: undefined as (() => void) | undefined,
  shown: undefined as (() => void) | undefined,
}));
vi.mock('../../lib/api', () => ({
  publishTray: vi.fn(() => Promise.resolve()),
  onTrayCommand: vi.fn((handler: (value: unknown) => void) => {
    bus.command = handler;
    return Promise.resolve(() => undefined);
  }),
  onTimerDue: vi.fn((handler: () => void) => {
    bus.due = handler;
    return Promise.resolve(() => undefined);
  }),
  onTrayShown: vi.fn((handler: () => void) => {
    bus.shown = handler;
    return Promise.resolve(() => undefined);
  }),
}));

it('clears the panel and releases its listeners when both plugins are disabled', () => {
  vi.clearAllMocks();
  const api = timer(), view = panelView({ vault: 'Demo', today: DAY, timer: api.state, unwritten: 0 });
  const { rerender } = renderHook(({ enabled }) => useTrayBridge(api, view, actions(), enabled), { initialProps: { enabled: false } });
  expect(publishTray).toHaveBeenCalledWith({ visible: false, clock: { kind: 'idle' }, tooltip: 'Epizen', panel: null });
  expect(onTrayCommand).not.toHaveBeenCalled();
  expect(onTimerDue).not.toHaveBeenCalled();
  expect(onTrayShown).not.toHaveBeenCalled();
  rerender({ enabled: true });
  expect(publishTray).toHaveBeenLastCalledWith(expect.objectContaining({ visible: true, panel: view }));
  expect(onTrayCommand).toHaveBeenCalledTimes(1);
});

const actions = () => ({ onStart: vi.fn(), onStale: vi.fn(), onOpen: vi.fn() });

const timer = (state: TimerState = initialTimer()): TimerApi => ({
  state,
  failures: new Map(),
  start: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  stop: vi.fn(),
    stopTrimmed: vi.fn(),
    cancel: vi.fn(),
  startRest: vi.fn(),
  endRest: vi.fn(),
  dismissPendingBreak: vi.fn(),
  skipBreakToFocus: vi.fn(),
  resetCycle: vi.fn(),
  setRest: vi.fn(),
  setPrefs: vi.fn(),
  retry: vi.fn(),
  retryAll: vi.fn(),
  discard: vi.fn(),
  retask: vi.fn(),
    clearTask: vi.fn(), holdWrites: vi.fn(), moveNote: vi.fn(),
  tick: vi.fn(),
});

/** 1 September 2026, the day the start's task was listed on. */
const DAY = new Date(2026, 8, 1);
const START: TrayCommand = {
  kind: 'start',
  day: '2026-09-01',
  task: { line: 7, text: '- [ ] #daily/kaizen — draft the weekly review [minutes::33]', label: 'draft the weekly review', category: 'kaizen' },
  mode: 'pomodoro',
  minutes: 42,
};

describe('the panel’s commands in the main window', () => {
  it('start a round as the calendar’s right-click does, with the same task and the same round', () => {
    const onStart = vi.fn();
    runCommand(START, { timer: timer(), ...actions(), onStart }, DAY);
    expect(onStart).toHaveBeenCalledWith(
      { kind: 'task', ref: { line: 7, text: '- [ ] #daily/kaizen — draft the weekly review [minutes::33]' }, label: 'draft the weekly review', category: 'kaizen' },
      { mode: 'pomodoro', minutes: 42 },
    );
    runCommand({ ...START, mode: 'stopwatch', minutes: undefined }, { timer: timer(), ...actions(), onStart }, DAY);
    expect(onStart).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'task' }), { mode: 'stopwatch' });
  });

  it('refuse a start on a list from a day that has gone, as every other start does', () => {
    const onStart = vi.fn();
    const onStale = vi.fn();
    runCommand(START, { timer: timer(), ...actions(), onStart, onStale }, new Date(2026, 8, 2));
    expect(onStart).not.toHaveBeenCalled();
    expect(onStale).toHaveBeenCalledTimes(1);
  });

  it('pause, resume, stop, rest, skip the rest and handle Pomodoro break prompts on the one timer', () => {
    const api = timer();
    for (const kind of ['pause', 'resume', 'stop', 'rest', 'skip-rest', 'start-break', 'skip-break', 'dismiss-break'] as const) {
      runCommand({ kind }, { timer: api, ...actions() });
    }
    expect(api.pause).toHaveBeenCalledTimes(1);
    expect(api.resume).toHaveBeenCalledTimes(1);
    expect(api.stop).toHaveBeenCalledTimes(1);
    expect(api.startRest).toHaveBeenCalledTimes(2);
    expect(api.endRest).toHaveBeenCalledTimes(1);
    expect(api.skipBreakToFocus).toHaveBeenCalledTimes(1);
    expect(api.dismissPendingBreak).toHaveBeenCalledTimes(1);
  });
});

describe('the main window’s side of the menu bar', () => {
  beforeEach(() => vi.mocked(publishTray).mockClear());

  const TASK = { path: 'day.md', day: '2026-09-01', line: 1, label: 'review', category: 'code' };
  const view = (state: TimerState) => panelView({ vault: 'demo', today: new Date(2026, 8, 1), timer: state, unwritten: 0 });

  it('publishes what changed, and nothing when only the heartbeat did', () => {
    const first = start(initialTimer(), 1000, { id: 's', task: TASK, mode: 'stopwatch' });
    const { rerender } = renderHook(({ state }) => useTrayBridge(timer(state), view(state), actions()), { initialProps: { state: first } });
    expect(publishTray).toHaveBeenCalledTimes(1);
    expect(vi.mocked(publishTray).mock.calls[0]?.[0]).toMatchObject({ clock: { kind: 'focus', since: 1000 }, tooltip: 'Stopwatch · review' });
    const beat = { ...first, session: first.session && { ...first.session, heartbeat: 31_000 } };
    rerender({ state: beat });
    expect(publishTray).toHaveBeenCalledTimes(1);
    rerender({ state: initialTimer() });
    expect(publishTray).toHaveBeenCalledTimes(2);
    expect(vi.mocked(publishTray).mock.calls[1]?.[0]).toMatchObject({ clock: { kind: 'idle' }, tooltip: 'Epizen' });
  });

  it('publishes Calendar zone changes and removes the override when following the Mac', () => {
    const api = timer();
    const initialProps: { zone?: string } = { zone: 'UTC' };
    const { rerender } = renderHook(({ zone }) => useTrayBridge(api, panelView({
      today: DAY, timer: api.state, unwritten: 0, calendarTimeZone: zone,
    }), actions()), { initialProps });
    rerender({ zone: 'Asia/Tokyo' });
    expect(vi.mocked(publishTray).mock.lastCall?.[0].panel).toHaveProperty('calendarTimeZone', 'Asia/Tokyo');
    rerender({ zone: undefined });
    expect(vi.mocked(publishTray).mock.lastCall?.[0].panel).not.toHaveProperty('calendarTimeZone');
    expect(publishTray).toHaveBeenCalledTimes(3);
  });

  it('accepts today’s calendar-zone task and rejects the same menu after midnight', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.parse('2026-09-01T20:59:00Z'));
      const api = timer(), handlers = actions();
      renderHook(() => useTrayBridge(api, panelView({
        today: DAY, timer: api.state, unwritten: 0, calendarTimeZone: 'Europe/Moscow',
      }), handlers));
      bus.command?.(START);
      vi.setSystemTime(Date.parse('2026-09-01T21:00:00Z'));
      bus.command?.(START);
      expect(handlers.onStart).toHaveBeenCalledOnce();
      expect(handlers.onStale).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });

  it('applies the panel’s commands once checked, and ticks when the item says time is up', () => {
    const api = timer();
    const onStart = vi.fn();
    renderHook(() => useTrayBridge(api, view(api.state), { ...actions(), onStart }));
    bus.command?.({ kind: 'pause' });
    bus.command?.({ kind: 'format-the-disk' });
    bus.command?.(JSON.parse(JSON.stringify({ ...START, day: dayKey(today()) })));
    expect(api.pause).toHaveBeenCalledTimes(1);
    expect(onStart).toHaveBeenCalledTimes(1);
    bus.due?.();
    expect(api.tick).toHaveBeenCalledTimes(1);
  });

  it('routes only the two supported destinations to workspace navigation', () => {
    const api = timer();
    const navigation = actions();
    renderHook(() => useTrayBridge(api, view(api.state), navigation));
    bus.command?.({ kind: 'open', destination: 'daily-note' });
    bus.command?.({ kind: 'open', destination: 'calendar' });
    bus.command?.({ kind: 'open', destination: 'settings' });
    expect(navigation.onOpen.mock.calls).toEqual([['daily-note'], ['calendar']]);
    expect(api.stop).not.toHaveBeenCalled();
  });

  it('has the date looked at again when the panel opens', () => {
    const looked = vi.fn();
    window.addEventListener('epizen:check-today', looked);
    renderHook(() => useTrayBridge(timer(), view(initialTimer()), actions()));
    bus.shown?.();
    window.removeEventListener('epizen:check-today', looked);
    expect(looked).toHaveBeenCalledTimes(1);
  });
});

it('keeps deadlines running with the menu closed and rejects commands after either plugin is disabled', () => {
  const api = timer(), handlers = actions();
  const state = start(initialTimer(), 1000, { id: 'round', task: { path: 'day.md', day: '2026-09-01', line: 1, label: 'Read' }, mode: 'pomodoro', minutes: 25 });
  api.state = state;
  const { rerender } = renderHook(({ menu, focus }) => useTrayBridge(api, panelView({
    vault: 'demo', today: DAY, timer: state, unwritten: 0,
    options: { timer: focus, tasks: true, sound: true, density: 'comfortable' },
  }), handlers, menu), { initialProps: { menu: true, focus: true } });
  const oldCommand = bus.command, oldDue = bus.due;
  rerender({ menu: false, focus: true });
  expect(vi.mocked(publishTray).mock.lastCall?.[0]).toMatchObject({ visible: false, panel: null, clock: { kind: 'focus' } });
  oldCommand?.({ kind: 'stop' });
  oldDue?.();
  expect(api.stop).not.toHaveBeenCalled();
  expect(api.tick).toHaveBeenCalledOnce();

  rerender({ menu: true, focus: false });
  bus.command?.({ kind: 'rest' });
  bus.command?.({ kind: 'open', destination: 'daily-note' });
  oldDue?.();
  expect(api.startRest).not.toHaveBeenCalled();
  expect(api.tick).toHaveBeenCalledOnce();
  expect(handlers.onOpen).toHaveBeenCalledWith('daily-note');
  expect(publishTray).toHaveBeenLastCalledWith(expect.objectContaining({ visible: true, clock: { kind: 'idle' } }));
});

it('reports a failed menu-bar publication and retries without restarting the timer', async () => {
  const api = timer(), view = panelView({ today: DAY, timer: api.state, unwritten: 0 });
  vi.mocked(publishTray).mockRejectedValueOnce(new Error('Status item unavailable'));
  const { result } = renderHook(() => useTrayBridge(api, view, actions()));
  await waitFor(() => expect(result.current.problem).toContain('Status item unavailable'));
  act(() => result.current.retry());
  await waitFor(() => expect(result.current.problem).toBeUndefined());
  expect(publishTray).toHaveBeenLastCalledWith(expect.objectContaining({ visible: true, panel: view }));
  expect(api.stop).not.toHaveBeenCalled();
});

it('ignores old panel commands when two vaults share the same display name', () => {
  const api = timer(), handlers = actions();
  const { rerender } = renderHook(({ scope }) => useTrayBridge(api, panelView({
    scope, vault: 'Notes', today: DAY, timer: api.state, unwritten: 0,
  }), handlers), { initialProps: { scope: '/first/Notes' } });
  rerender({ scope: '/second/Notes' });
  bus.command?.({ kind: 'rest', scope: '/first/Notes' });
  bus.command?.({ kind: 'open', destination: 'daily-note', scope: '/first/Notes' });
  expect(api.startRest).not.toHaveBeenCalled(); expect(handlers.onOpen).not.toHaveBeenCalled();
  bus.command?.({ kind: 'rest', scope: '/second/Notes' });
  expect(api.startRest).toHaveBeenCalledOnce();
});
