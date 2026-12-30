import { addDays, day } from './dates';

const pad2 = (n: number) => (n < 10 ? `0${n}` : `${n}`);
const pad4 = (n: number) => (n >= 1000 && n <= 9999 ? `${n}` : n < 0 ? `-${String(-n).padStart(4, '0')}` : String(n).padStart(4, '0'));

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const MAX_CACHED_ZONES = 64;
const MAX_INTERVALS_PER_ZONE = 256;

const formatters = new Map<string, Intl.DateTimeFormat>();
const formattedOffsets = new Map<number, string>();

interface OffsetInterval {
  readonly startMs: number;
  readonly endMs: number;
  readonly offsetMs: number;
  readonly endIsTransition: boolean;
}

interface ZoneIntervalCache {
  intervals: OffsetInterval[];
  lastIdx: number;
}

const zoneIntervalCaches = new Map<string, ZoneIntervalCache>();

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

function rawPartsAt(instant: number, zone: string): WallParts {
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
  const cached = formattedOffsets.get(offsetMs);
  if (cached !== undefined) return cached;
  const sign = offsetMs < 0 ? '-' : '+';
  const totalSec = Math.round(Math.abs(offsetMs) / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const hm = `${sign}${pad2(h)}:${pad2(m)}`;
  const formatted = s ? `${hm}:${pad2(s)}` : hm;
  formattedOffsets.set(offsetMs, formatted);
  return formatted;
}

function findNextTransitionRaw(startMs: number, startOffsetMs: number, zone: string): number | null {
  // Probe short intervals first (covers DST fold lookups within a day in 1-2 calls), then wider steps up to ~14 months.
  let lo = startMs;
  let hi: number | undefined;
  const probes = [6 * HOUR_MS, 12 * HOUR_MS, 25 * HOUR_MS, 3 * DAY_MS];
  for (const delta of probes) {
    const candidate = startMs + delta;
    if (rawPartsAt(candidate, zone).offsetMs !== startOffsetMs) {
      hi = candidate;
      break;
    }
    lo = candidate;
  }
  if (hi === undefined) {
    const step = 15 * DAY_MS;
    const limit = startMs + 420 * DAY_MS;
    for (let cursor = lo + step; cursor <= limit; cursor += step) {
      if (rawPartsAt(cursor, zone).offsetMs !== startOffsetMs) {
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
    if (rawPartsAt(mid * 1000, zone).offsetMs === startOffsetMs) loSec = mid;
    else hiSec = mid;
  }
  return hiSec * 1000;
}

function findPrevTransitionRaw(endMs: number, endOffsetMs: number, zone: string): number | null {
  let hi = Math.floor(endMs / 1000) * 1000;
  let lo: number | undefined;
  const probes = [6 * HOUR_MS, 12 * HOUR_MS, 25 * HOUR_MS, 3 * DAY_MS];
  for (const delta of probes) {
    const candidate = hi - delta;
    if (rawPartsAt(candidate, zone).offsetMs !== endOffsetMs) {
      lo = candidate;
      break;
    }
    hi = candidate;
  }
  if (lo === undefined) {
    const step = 15 * DAY_MS;
    const limit = hi - 210 * DAY_MS;
    for (let cursor = hi - step; cursor >= limit; cursor -= step) {
      if (rawPartsAt(cursor, zone).offsetMs !== endOffsetMs) {
        lo = cursor;
        break;
      }
      hi = cursor;
    }
  }
  if (lo === undefined) return null;

  let loSec = Math.floor(lo / 1000);
  let hiSec = Math.floor(hi / 1000);
  while (loSec + 1 < hiSec) {
    const mid = Math.floor((loSec + hiSec) / 2);
    if (rawPartsAt(mid * 1000, zone).offsetMs === endOffsetMs) hiSec = mid;
    else loSec = mid;
  }
  return hiSec * 1000;
}

function getZoneCache(zone: string): ZoneIntervalCache {
  let cache = zoneIntervalCaches.get(zone);
  if (!cache) {
    if (zoneIntervalCaches.size >= MAX_CACHED_ZONES) {
      const oldest = zoneIntervalCaches.keys().next().value;
      if (oldest !== undefined) zoneIntervalCaches.delete(oldest);
    }
    cache = { intervals: [], lastIdx: 0 };
    zoneIntervalCaches.set(zone, cache);
  }
  return cache;
}

function lookupInterval(cache: ZoneIntervalCache, instant: number): OffsetInterval | undefined {
  const { intervals, lastIdx } = cache;
  const n = intervals.length;
  if (n === 0) return undefined;
  if (lastIdx < n) {
    const hit = intervals[lastIdx]!;
    if (instant >= hit.startMs && instant < hit.endMs) return hit;
  }
  let lo = 0;
  let hi = n - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const iv = intervals[mid]!;
    if (instant < iv.startMs) hi = mid - 1;
    else if (instant >= iv.endMs) lo = mid + 1;
    else {
      cache.lastIdx = mid;
      return iv;
    }
  }
  return undefined;
}

function insertInterval(cache: ZoneIntervalCache, interval: OffsetInterval): void {
  const { intervals } = cache;
  if (intervals.length >= MAX_INTERVALS_PER_ZONE) {
    intervals.shift();
    if (cache.lastIdx > 0) cache.lastIdx -= 1;
  }
  let lo = 0;
  let hi = intervals.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (intervals[mid]!.startMs < interval.startMs) lo = mid + 1;
    else hi = mid;
  }
  // Remove any intervals fully covered or overlapping with the freshly resolved exact span.
  let removeStart = lo;
  while (removeStart > 0 && intervals[removeStart - 1]!.endMs > interval.startMs) removeStart -= 1;
  let removeEnd = lo;
  while (removeEnd < intervals.length && intervals[removeEnd]!.startMs < interval.endMs) removeEnd += 1;
  intervals.splice(removeStart, removeEnd - removeStart, interval);
  cache.lastIdx = removeStart;
}

function resolveInterval(instant: number, zone: string): OffsetInterval {
  const cache = getZoneCache(zone);
  const cached = lookupInterval(cache, instant);
  if (cached) return cached;

  const baseSecMs = Math.floor(instant / 1000) * 1000;
  const offsetMs = rawPartsAt(baseSecMs, zone).offsetMs;
  const nextTr = findNextTransitionRaw(baseSecMs, offsetMs, zone);
  const prevTr = findPrevTransitionRaw(baseSecMs, offsetMs, zone);
  const startMs = prevTr !== null ? prevTr : baseSecMs - 210 * DAY_MS;
  const endMs = nextTr !== null ? nextTr : baseSecMs + 365 * DAY_MS;
  const interval: OffsetInterval = {
    startMs,
    endMs,
    offsetMs,
    endIsTransition: nextTr !== null,
  };
  if (instant >= startMs && instant < endMs) {
    insertInterval(cache, interval);
  }
  return interval;
}

/**
 * Resolves the exact UTC offset in milliseconds for `instant` in IANA `zone` using cached
 * transition-free DST intervals. Pure O(1)/O(log k) integer math on cache hits while staying
 * bit-exact across every IANA DST transition.
 */
export function offsetMsInZone(instant: number, zone: string): number {
  if (zone === 'UTC' || zone === 'Etc/UTC') return 0;
  if (!Number.isFinite(instant)) return rawPartsAt(instant, zone).offsetMs;
  return resolveInterval(instant, zone).offsetMs;
}

interface CivilDate {
  start: number;
  year: number;
  month: number;
  day: number;
  iso: string;
}

// Week grids and date grouping ask about many instants on the same few days.
// The offset is resolved for each instant first, so different zones and the two
// sides of a clock change can safely share a civil date. A fixed-size ring keeps
// this independent of vault size. The full day key disambiguates reused slots.
const CIVIL_DAY_SLOTS = 512; // Power of two for signed day numbers.
const DATE_LIMIT = 100_000_000 * DAY_MS;
const civilDays = new Array<CivilDate | undefined>(CIVIL_DAY_SLOTS);

function civilDate(wallMs: number): CivilDate {
  // Match Date's TimeClip for sub-millisecond and out-of-range timestamps.
  const index = Math.abs(wallMs) <= DATE_LIMIT ? Math.floor(Math.trunc(wallMs) / DAY_MS) : NaN;
  const slot = index & (CIVIL_DAY_SLOTS - 1);
  const start = index * DAY_MS;
  const cached = civilDays[slot];
  if (cached?.start === start) return cached;
  const date = new Date(wallMs);
  const year = date.getUTCFullYear(), month = date.getUTCMonth() + 1, day = date.getUTCDate();
  const result = { start, year, month, day, iso: `${pad4(year)}-${pad2(month)}-${pad2(day)}` };
  civilDays[slot] = result;
  return result;
}

/** Fast civil `YYYY-MM-DD` formatting for `instant` in IANA `zone` via cached DST offsets. */
export function isoDayInZone(instant: number, zone: string): string {
  return civilDate(instant + offsetMsInZone(instant, zone)).iso;
}

function partsAt(instant: number, zone: string): WallParts {
  const offsetMs = offsetMsInZone(instant, zone);
  const shifted = new Date(instant + offsetMs);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
    offsetMs,
  };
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

class ZonedMoment implements CalendarMoment {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly epochMilliseconds: number;
  readonly offset: string;
  readonly offsetNanoseconds: number;
  private readonly zone: string;
  private readonly offsetMs: number;
  private readonly dateStr: string;
  private hmStr: string | undefined;
  private hmsStr: string | undefined;

  constructor(instant: number, zone: string, offsetMs: number) {
    const wallMs = instant + offsetMs;
    const date = civilDate(wallMs);
    this.year = date.year;
    this.month = date.month;
    this.day = date.day;
    this.dateStr = date.iso;
    const seconds = Math.floor((Math.trunc(wallMs) - date.start) / 1000);
    this.hour = Math.floor(seconds / 3600);
    this.minute = Math.floor(seconds / 60) % 60;
    this.second = seconds % 60;
    this.epochMilliseconds = instant;
    this.offset = formatOffset(offsetMs);
    this.offsetNanoseconds = offsetMs * 1_000_000;
    this.zone = zone;
    this.offsetMs = offsetMs;
  }

  private getHmStr(): string {
    return (this.hmStr ??= `${pad2(this.hour)}:${pad2(this.minute)}`);
  }

  private getHmsStr(): string {
    return (this.hmsStr ??= `${this.getHmStr()}:${pad2(this.second)}`);
  }

  toPlainDate(): { toString(): string } {
    const value = this.dateStr;
    return { toString: () => value };
  }

  toPlainDateTime(): { toString(options?: { smallestUnit?: 'minute' | 'second' }): string } {
    return {
      toString: (options) => (options?.smallestUnit === 'minute' ? `${this.dateStr}T${this.getHmStr()}` : `${this.dateStr}T${this.getHmsStr()}`),
    };
  }

  toPlainTime(): { toString(options?: { smallestUnit?: 'minute' | 'second' }): string } {
    return {
      toString: (options) => (options?.smallestUnit === 'minute' ? this.getHmStr() : this.getHmsStr()),
    };
  }

  getTimeZoneTransition(direction: 'next'): { epochMilliseconds: number } | null {
    if (direction !== 'next') return null;
    if (this.zone === 'UTC' || this.zone === 'Etc/UTC') return null;
    const iv = resolveInterval(this.epochMilliseconds, this.zone);
    if (iv.endIsTransition) return { epochMilliseconds: iv.endMs };
    const transition = findNextTransitionRaw(this.epochMilliseconds, this.offsetMs, this.zone);
    return transition === null ? null : { epochMilliseconds: transition };
  }
}

export function calendarMoment(instant: number, zone: string): CalendarMoment {
  return new ZonedMoment(instant, zone, offsetMsInZone(instant, zone));
}

/** Date-only key for the existing note and navigation APIs. Never use this key as an event instant. */
export function calendarDay(instant: number, zone: string): Date {
  const date = civilDate(instant + offsetMsInZone(instant, zone));
  return day(date.year, date.month - 1, date.day);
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
  const beforeOffsetMs = offsetMsInZone(targetWallUtc - 18 * HOUR_MS, zone);
  const midOffsetMs = offsetMsInZone(targetWallUtc, zone);
  const afterOffsetMs = offsetMsInZone(targetWallUtc + 18 * HOUR_MS, zone);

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
  const preferredOffsetMs = original === undefined ? undefined : offsetMsInZone(original, zone);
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
