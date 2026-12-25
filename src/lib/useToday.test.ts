import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { day } from './dates';
import { checkToday, useToday, useTodayCheckTick } from './useToday';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('useToday', () => {
  it('moves on at midnight', () => {
    vi.setSystemTime(new Date(2026, 9, 25, 23, 58));
    const { result } = renderHook(() => useToday());
    expect(result.current).toEqual(day(2026, 9, 25));
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current).toEqual(day(2026, 9, 25));
    act(() => {
      vi.advanceTimersByTime(2 * 60_000);
    });
    expect(result.current).toEqual(day(2026, 9, 26));
    // And again the night after.
    act(() => {
      vi.advanceTimersByTime(24 * 60 * 60_000);
    });
    expect(result.current).toEqual(day(2026, 9, 27));
  });

  it('rolls over at midnight across DST spring-forward (23h), fall-back (25h), and year boundary', () => {
    // America/New_York spring forward: 2026-03-08 has 23 hours (02:00 jumps to 03:00 EDT).
    vi.setSystemTime(Date.parse('2026-03-08T05:00:00Z')); // 00:00 EST
    const { result, unmount } = renderHook(() => useToday('America/New_York'));
    expect(result.current).toEqual(day(2026, 2, 8));
    // 22h59m later is 23:59 EDT (still March 8).
    act(() => { vi.advanceTimersByTime((23 * 60 - 1) * 60_000); });
    expect(result.current).toEqual(day(2026, 2, 8));
    // 1 minute later is 00:00 EDT March 9 (exact 23-hour civil day, not 24h!).
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(result.current).toEqual(day(2026, 2, 9));
    unmount();

    // America/New_York fall back: 2026-11-01 has 25 hours.
    vi.setSystemTime(Date.parse('2026-11-01T04:00:00Z')); // 00:00 EDT
    const fall = renderHook(() => useToday('America/New_York'));
    expect(fall.result.current).toEqual(day(2026, 10, 1));
    // 24 hours later is only 23:00 EST — still Nov 1!
    act(() => { vi.advanceTimersByTime(24 * 60 * 60_000); });
    expect(fall.result.current).toEqual(day(2026, 10, 1));
    // 1 hour later is 00:00 EST Nov 2 (exact 25-hour civil day).
    act(() => { vi.advanceTimersByTime(60 * 60_000); });
    expect(fall.result.current).toEqual(day(2026, 10, 2));
    fall.unmount();

    // Year change: 2026-12-31 23:59 -> 2027-01-01 00:00.
    vi.setSystemTime(Date.parse('2026-12-31T23:59:00Z'));
    const year = renderHook(() => useToday('UTC'));
    expect(year.result.current).toEqual(day(2026, 11, 31));
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(year.result.current).toEqual(day(2027, 0, 1));
    year.unmount();
  });

  it('rolls over at midnight in the chosen zone and updates when the zone changes', () => {
    vi.setSystemTime(Date.parse('2026-12-02T20:59:00Z'));
    const { result, rerender } = renderHook(({ zone }) => useToday(zone), { initialProps: { zone: 'Europe/Moscow' } });
    expect(result.current).toEqual(day(2026, 11, 2));
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(result.current).toEqual(day(2026, 11, 3));
    rerender({ zone: 'America/Los_Angeles' });
    expect(result.current).toEqual(day(2026, 11, 2));
  });

  it('looks again when the window gets focus or becomes visible after multi-day sleep', () => {
    vi.setSystemTime(new Date(2026, 9, 25, 22, 0));
    const { result } = renderHook(() => useToday());
    // The clock moves on 4 days without the timers firing, as it does while the Mac sleeps.
    vi.setSystemTime(new Date(2026, 9, 29, 8, 0));
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(result.current).toEqual(day(2026, 9, 25));

    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(result.current).toEqual(day(2026, 9, 29));
  });

  it('looks again when asked and bumps retry tick on duplicate wake/focus/visibility signals', () => {
    vi.setSystemTime(new Date(2026, 9, 25, 9, 0));
    const { result: dateHook } = renderHook(() => useToday());
    const { result: tickHook } = renderHook(() => useTodayCheckTick());
    const first = dateHook.current;
    const initialTick = tickHook.current;

    act(() => {
      window.dispatchEvent(new Event('focus'));
      checkToday();
    });
    expect(dateHook.current).toBe(first);
    expect(tickHook.current).toBe(initialTick + 2);

    vi.setSystemTime(new Date(2026, 9, 26, 7, 0));
    act(() => checkToday());
    expect(dateHook.current).toEqual(day(2026, 9, 26));
  });
});
