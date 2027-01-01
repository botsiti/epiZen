import { addDays, day, formatDate, monthGrid, startOfMonth, startOfWeek } from './dates';

// The calendar a date field opens: which month it shows, the days it draws, and where the keys
// move. Dates are local calendar days, written YYYY-MM-DD as the vault writes them.

/** A day as a date field writes it: YYYY-MM-DD. */
export const dayValue = (date: Date) => formatDate(date, 'YYYY-MM-DD');

/** A field's text as a day, when it is a real one written YYYY-MM-DD; `undefined` while it isn't. */
export function readDay(value: string | undefined): Date | undefined {
  const match = /^\s*(\d{4})-(\d{2})-(\d{2})\s*$/.exec(value ?? '');
  if (!match) return undefined;
  const [year, month, date] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const read = day(year, month, date);
  return read.getFullYear() === year && read.getMonth() === month && read.getDate() === date ? read : undefined;
}

/** The month the calendar opens on: the chosen day's, or else today's. */
export const openingMonth = (chosen: Date | undefined, today: Date) => startOfMonth(chosen ?? today);

/** Six weeks, Monday first, so the calendar keeps its height from month to month. */
export const pickerWeeks = (month: Date): Date[][] => monthGrid(month);

/** The same day of the month some months on, or the month's last day when it is shorter (31 March, back one: 28 February). */
export function shiftMonths(date: Date, months: number): Date {
  const first = day(date.getFullYear(), date.getMonth() + months, 1);
  const last = day(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return day(first.getFullYear(), first.getMonth(), Math.min(date.getDate(), last));
}

/**
 * Where the keyboard moves from a day: the arrows by a day or a week, Page Up and Down by a month
 * (with Shift, a year), Home and End to Monday and Sunday. `undefined` for any other key.
 */
export function moveDay(from: Date, key: string, shift = false): Date | undefined {
  switch (key) {
    case 'ArrowLeft':
      return addDays(from, -1);
    case 'ArrowRight':
      return addDays(from, 1);
    case 'ArrowUp':
      return addDays(from, -7);
    case 'ArrowDown':
      return addDays(from, 7);
    case 'PageUp':
      return shiftMonths(from, shift ? -12 : -1);
    case 'PageDown':
      return shiftMonths(from, shift ? 12 : 1);
    case 'Home':
      return startOfWeek(from);
    case 'End':
      return addDays(startOfWeek(from), 6);
    default:
      return undefined;
  }
}

/** Prefer the field's leading edge. Use a side on short windows so a typed date stays visible. */
export function pickerPlacement(field: { top: number; bottom: number; left: number; right: number },
  panel: { width: number; height: number }, viewport: { width: number; height: number }) {
  const gap = 8;
  const maxLeft = viewport.width - panel.width - gap;
  const maxTop = viewport.height - panel.height - gap;
  const left = Math.max(gap, Math.min(field.left, maxLeft));
  const below = field.bottom + gap;
  if (below <= maxTop) return { left, top: below, side: 'below' };
  const above = field.top - panel.height - gap;
  if (above >= gap) return { left, top: above, side: 'above' };
  const top = Math.max(gap, Math.min((field.top + field.bottom - panel.height) / 2, maxTop));
  if (field.right + gap <= maxLeft) return { left: field.right + gap, top, side: 'right' };
  if (field.left >= panel.width + gap * 2) return { left: field.left - panel.width - gap, top, side: 'left' };
  // If the popover must overlap the field, keep the typed date legible on a wide input.
  const inside = field.right - field.left >= panel.width + 120
    ? Math.max(gap, Math.min(field.right - panel.width, maxLeft)) : left;
  return { left: inside, top: field.top > viewport.height - field.bottom ? gap : Math.max(gap, maxTop), side: 'inside' };
}
