import { useEffect, useState } from 'react';
import { addDays, sameDay } from './dates';
import { calendarDay, calendarDayStart, systemCalendarZone } from './calendarZone';

const CHECK = 'epizen:check-today';

/**
 * Makes every `useToday` and `useTodayCheck` look at the clock again now: for a moment when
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
 * Refresh the Mac zone with the wake/focus tick. A flight can change which day a
 * note belongs to even if today itself hasn't changed. Avoid resolving the Mac
 * zone on each editor render.
 */
export function useTodayCheck() {
  const [check, setCheck] = useState(() => ({ tick: 0, zone: systemCalendarZone() }));
  useEffect(() => {
    const bump = () => {
      const zone = systemCalendarZone();
      setCheck(value => ({ tick: value.tick + 1, zone }));
    };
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
  return check;
}
