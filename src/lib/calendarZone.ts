import { addDays, day } from './dates';

const pad2 = (n: number) => String(n).padStart(2, '0');
const pad4 = (n: number) => (n < 0 ? `-${String(-n).padStart(4, '0')}` : String(n).padStart(4, '0'));

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const formatters = new Map<string, Intl.DateTimeFormat>();

function zoneFormatter(zone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(zone, formatter);
  }
  return formatter;
}

interface WallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  offsetMs: number;
}

function partsAt(instant: number, zone: string): WallParts {
  const parts = zoneFormatter(zone).formatToParts(instant);
  let year = 0;
  let month = 1;
  let date = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const part of parts) {
    switch (part.type) {
      case 'year': year = Number(part.value); break;
      case 'month': month = Number(part.value); break;
      case 'day': date = Number(part.value); break;
      case 'hour': hour = Number(part.value); break;
      case 'minute': minute = Number(part.value); break;
      case 'second': second = Number(part.value); break;
    }
  }
  if (hour === 24) hour = 0;
  const wallUtcMs = Date.UTC(year, month - 1, date, hour, minute, second);
  const instantSecMs = Math.floor(instant / 1000) * 1000;
  return { year, month, day: date, hour, minute, second, offsetMs: wallUtcMs - instantSecMs };
}

function formatOffset(offsetMs: number): string {
  const sign = offsetMs < 0 ? '-' : '+';
  const totalSec = Math.round(Math.abs(offsetMs) / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const hm = `${sign}${pad2(h)}:${pad2(m)}`;
  return s ? `${hm}:${pad2(s)}` : hm;
}

function findNextTransition(startMs: number, startOffsetMs: number, zone: string): number | null {
  // Probe short intervals first (covers DST fold lookups within a day in 1-2 calls), then wider steps up to ~14 months.
  let lo = startMs;
  let hi: number | undefined;
  const probes = [6 * HOUR_MS, 12 * HOUR_MS, 25 * HOUR_MS, 3 * DAY_MS];
  for (const delta of probes) {
    const candidate = startMs + delta;
    if (partsAt(candidate, zone).offsetMs !== startOffsetMs) {
      hi = candidate;
      break;
    }
    lo = candidate;
  }
  if (hi === undefined) {
    const step = 15 * DAY_MS;
    const limit = startMs + 420 * DAY_MS;
    for (let cursor = lo + step; cursor <= limit; cursor += step) {
      if (partsAt(cursor, zone).offsetMs !== startOffsetMs) {
        hi = cursor;
        break;
      }
      lo = cursor;
    }
  }
  if (hi === undefined) return null;

  // Binary search to exact 1-second boundary (all IANA transitions occur on whole-second/minute boundaries).
  let loSec = Math.floor(lo / 1000);
  let hiSec = Math.ceil(hi / 1000);
  while (loSec + 1 < hiSec) {
    const mid = Math.floor((loSec + hiSec) / 2);
    if (partsAt(mid * 1000, zone).offsetMs === startOffsetMs) loSec = mid;
    else hiSec = mid;
  }
  return hiSec * 1000;
}

export interface CalendarMoment {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly epochMilliseconds: number;
  readonly offset: string;
  readonly offsetNanoseconds: number;
  toPlainDate(): { toString(): string };
  toPlainDateTime(): { toString(options?: { smallestUnit?: 'minute' | 'second' }): string };
  toPlainTime(): { toString(options?: { smallestUnit?: 'minute' | 'second' }): string };
  getTimeZoneTransition(direction: 'next'): { epochMilliseconds: number } | null;
}

/** An absent preference follows the Mac, including after travel. */
export const systemCalendarZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export function calendarZonePreference(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value || value.length > 100 || !/^[A-Za-z][\w/+.-]*$/.test(value)) return undefined;
  try { return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone; }
  catch { return undefined; }
}

export function calendarMoment(instant: number, zone: string): CalendarMoment {
  const parts = partsAt(instant, zone);
  const offset = formatOffset(parts.offsetMs);
  const dateStr = `${pad4(parts.year)}-${pad2(parts.month)}-${pad2(parts.day)}`;
  const hmStr = `${pad2(parts.hour)}:${pad2(parts.minute)}`;
  const hmsStr = `${hmStr}:${pad2(parts.second)}`;
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second,
    epochMilliseconds: instant,
    offset,
    offsetNanoseconds: parts.offsetMs * 1_000_000,
    toPlainDate: () => ({ toString: () => dateStr }),
    toPlainDateTime: () => ({
      toString: (options) => (options?.smallestUnit === 'minute' ? `${dateStr}T${hmStr}` : `${dateStr}T${hmsStr}`),
    }),
    toPlainTime: () => ({
      toString: (options) => (options?.smallestUnit === 'minute' ? hmStr : hmsStr),
    }),
    getTimeZoneTransition: (direction) => {
      if (direction !== 'next') return null;
      const transition = findNextTransition(instant, parts.offsetMs, zone);
      return transition === null ? null : { epochMilliseconds: transition };
    },
  };
}

/** Date-only key for the existing note and navigation APIs. Never use this key as an event instant. */
export function calendarDay(instant: number, zone: string): Date {
  const { year, month, day: date } = partsAt(instant, zone);
  return day(year, month - 1, date);
}

function matchingInstants(
  year: number,
  month: number,
  date: number,
  hour: number,
  minute: number,
  second: number,
  zone: string,
  preferredOffsetMs?: number,
): { matches: number[]; beforeOffsetMs: number } {
  const targetWallUtc = Date.UTC(year, month - 1, date, hour, minute, second);
  const beforeOffsetMs = partsAt(targetWallUtc - 18 * HOUR_MS, zone).offsetMs;
  const midOffsetMs = partsAt(targetWallUtc, zone).offsetMs;
  const afterOffsetMs = partsAt(targetWallUtc + 18 * HOUR_MS, zone).offsetMs;

  const offsets = new Set<number>([beforeOffsetMs, midOffsetMs, afterOffsetMs]);
  if (preferredOffsetMs !== undefined) offsets.add(preferredOffsetMs);

  const matches: number[] = [];
  for (const offsetMs of offsets) {
    const candidate = targetWallUtc - offsetMs;
    const p = partsAt(candidate, zone);
    if (
      p.year === year &&
      p.month === month &&
      p.day === date &&
      p.hour === hour &&
      p.minute === minute &&
      p.second === second &&
      !matches.includes(candidate)
    ) {
      matches.push(candidate);
    }
  }
  matches.sort((a, b) => a - b);
  return { matches, beforeOffsetMs };
}

export function calendarDayStart(date: Date, zone: string): number {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const dayOfMonth = date.getDate();
  const { matches, beforeOffsetMs } = matchingInstants(year, month, dayOfMonth, 0, 0, 0, zone);
  if (matches.length > 0) return matches[0]!;
  // If midnight itself was skipped by a spring-forward transition, return the first instant of that day.
  return Date.UTC(year, month - 1, dayOfMonth, 0, 0, 0) - beforeOffsetMs;
}

/** EventKit also supplies floating all-day dates using the Mac's day boundaries. Fetch both
 * intervals, then clip timed events in the display zone and all-day events by their original dates. */
export function calendarQueryRange(first: Date, days: number, zone: string, local = systemCalendarZone()) {
  const after = addDays(first, days);
  return {
    from: Math.min(calendarDayStart(first, zone), calendarDayStart(first, local)),
    to: Math.max(calendarDayStart(after, zone), calendarDayStart(after, local)),
  };
}

/** New plans use the first occurrence of a repeated hour. Edits prefer the original offset.
 * Reject missing times before writing either the linked note or the calendar event. */
export function calendarInstant(date: Date, minute: number, zone: string, original?: number): number {
  const wallUtc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 0, minute, 0));
  const year = wallUtc.getUTCFullYear();
  const month = wallUtc.getUTCMonth() + 1;
  const dayOfMonth = wallUtc.getUTCDate();
  const hour = wallUtc.getUTCHours();
  const min = wallUtc.getUTCMinutes();
  const sec = wallUtc.getUTCSeconds();
  const preferredOffsetMs = original === undefined ? undefined : partsAt(original, zone).offsetMs;
  const { matches } = matchingInstants(year, month, dayOfMonth, hour, min, sec, zone, preferredOffsetMs);
  if (matches.length === 0) {
    throw new Error(`That time does not exist in ${zone} because the clocks change. Choose another time.`);
  }
  if (preferredOffsetMs !== undefined) {
    const preferred = wallUtc.getTime() - preferredOffsetMs;
    if (matches.includes(preferred)) return preferred;
  }
  return matches[0]!;
}
