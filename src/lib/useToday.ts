import { useEffect, useState } from 'react';
import { addDays, sameDay } from './dates';
import { calendarDay, calendarDayStart, systemCalendarZone } from './calendarZone';

const CHECK = 'epizen:check-today';

/**
 * Makes every `useToday` look at the clock again now: for a moment when the day may have turned
 * without the window knowing, like the menu bar's panel opening on a window that slept hidden.
 */
export function checkToday() {
  window.dispatchEvent(new Event(CHECK));
}

/** The civil date in the selected zone, refreshed at its midnight and after the Mac wakes. */
export function useToday(timeZone?: string): Date {
  const [date, setDate] = useState(() => calendarDay(Date.now(), timeZone ?? systemCalendarZone()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const zone = timeZone ?? systemCalendarZone();
      const current = calendarDay(Date.now(), zone);
      setDate((shown) => sameDay(shown, current) ? shown : current);
      clearTimeout(timer);
      timer = setTimeout(check, Math.max(1, calendarDayStart(addDays(current, 1), zone) - Date.now()));
    };
    check();
    window.addEventListener('focus', check);
    window.addEventListener(CHECK, check);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', check);
      window.removeEventListener(CHECK, check);
    };
  }, [timeZone]);
  return date;
}
