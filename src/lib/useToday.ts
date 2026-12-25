import { useEffect, useState } from 'react';
import { addDays, sameDay } from './dates';
import { calendarDay, calendarDayStart, systemCalendarZone } from './calendarZone';

const CHECK = 'epizen:check-today';

/**
 * Makes every `useToday` and `useTodayCheckTick` look at the clock again now: for a moment when
 * the day may have turned without the window knowing, like the menu bar's panel opening, macOS
 * waking from sleep, or a system clock / time-zone change.
 */
export function checkToday() {
  window.dispatchEvent(new Event(CHECK));
}

/** The civil date in the selected zone, refreshed at its midnight, visibility return, focus, and wake. */
export function useToday(timeZone?: string): Date {
  const [date, setDate] = useState(() => calendarDay(Date.now(), timeZone ?? systemCalendarZone()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const zone = timeZone ?? systemCalendarZone();
      const current = calendarDay(Date.now(), zone);
      setDate((shown) => sameDay(shown, current) ? shown : current);
      clearTimeout(timer);
      const nextMidnight = calendarDayStart(addDays(current, 1), zone);
      const delay = Math.max(1, nextMidnight - Date.now());
      timer = setTimeout(check, delay);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    check();
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(CHECK, check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(CHECK, check);
    };
  }, [timeZone]);
  return date;
}

/**
 * Increments whenever a wake/focus/visible/`checkToday()` signal arrives, so callers like
 * auto-daily creation can retry transient failures even when React retained the same `Date` object.
 */
export function useTodayCheckTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((value) => value + 1);
    const onVisible = () => {
      if (document.visibilityState === 'visible') bump();
    };
    window.addEventListener('focus', bump);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(CHECK, bump);
    return () => {
      window.removeEventListener('focus', bump);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(CHECK, bump);
    };
  }, []);
  return tick;
}
