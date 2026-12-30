import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { heartbeat, initialTimer, start, tick, type TimerState } from '../../lib/timer';
import { TimerCard } from './Timer';
import { TimerPill } from './TimerPill';
import type { TimerApi } from './useTimer';

const TASK = { path: 'day.md', day: '2026-12-17', line: 1, label: 'Deep work', category: 'code' };

function apiFor(state: TimerState): TimerApi {
  return {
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
    holdWrites: vi.fn(),
    moveNote: vi.fn(),
    retry: vi.fn(),
    retryAll: vi.fn(),
    discard: vi.fn(),
    retask: vi.fn(),
    clearTask: vi.fn(),
    tick: vi.fn(),
  };
}

it('keeps the sidebar timer usable before opening Calendar or Settings', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(2026, 11, 17, 10));
    const onOpen = vi.fn();
    const view = render(<TimerPill timer={apiFor(initialTimer())} onOpen={onOpen} />);
    expect(screen.queryByTestId('timer-pill')).toBeNull();
    const started = start(initialTimer(), Date.now(), { id: 'sw-short', task: TASK, mode: 'stopwatch' });
    view.rerender(<TimerPill timer={apiFor(started)} onOpen={onOpen} />);
    const pill = screen.getByRole('button', { name: /Deep work/ });
    act(() => { vi.advanceTimersByTime(3_000); });
    expect(pill).toHaveTextContent('0:03');
    fireEvent.click(pill);
    expect(onOpen).toHaveBeenCalledOnce();
    view.unmount();
  } finally { vi.useRealTimers(); }
});

describe('TimerCard Stopwatch safety UX', () => {
  it('supports one-click Discard and prompts to log, trim, or discard when stopping a >=3h Stopwatch', () => {
    const now = Date.now();
    const started = start(initialTimer(), now - 5 * 60 * 60_000, { id: 'sw-5h', task: TASK, mode: 'stopwatch' });
    const api = apiFor(started);
    render(<TimerCard timer={api} tasks={[]} categories={['code']} onStart={vi.fn()} />);

    // Clicking Stop on a 5h Stopwatch opens confirmation instead of silently logging 5h.
    fireEvent.click(screen.getByTestId('timer-stop'));
    expect(api.stop).not.toHaveBeenCalled();
    expect(screen.getByTestId('timer-runaway-confirm')).toBeVisible();

    // Trim to 45m calls stopTrimmed(45).
    fireEvent.change(screen.getByTestId('timer-runaway-trim-input'), { target: { value: '45' } });
    fireEvent.click(screen.getByTestId('timer-runaway-trim'));
    expect(api.stopTrimmed).toHaveBeenCalledWith(45);

    // One-click Discard calls cancel().
    fireEvent.click(screen.getByTestId('timer-discard'));
    expect(api.cancel).toHaveBeenCalledOnce();
  });

  it('shows sleep-gap recovery actions when a Stopwatch auto-pauses after Mac sleep', () => {
    const now = Date.now();
    const started = start(initialTimer(), now - 6 * 60 * 60_000, { id: 'sw-sleep', task: TASK, mode: 'stopwatch' });
    const slept = tick(heartbeat(started, now - 5 * 60 * 60_000 - 15 * 60_000), now).state;
    const api = apiFor(slept);
    render(<TimerCard timer={api} tasks={[]} categories={['code']} onStart={vi.fn()} />);

    expect(screen.getByTestId('timer-sleep-gap')).toHaveTextContent('Paused before Mac slept (45m focused).');
    fireEvent.click(screen.getByTestId('timer-sleep-keep'));
    expect(api.stop).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByTestId('timer-sleep-resume'));
    expect(api.resume).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByTestId('timer-sleep-discard'));
    expect(api.cancel).toHaveBeenCalledOnce();
  });
});
