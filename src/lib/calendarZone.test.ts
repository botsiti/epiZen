/* @vitest-environment node */
import { expect, it } from 'vitest';
import { calendarDay, calendarDayStart, calendarInstant, calendarMoment, calendarQueryRange, calendarZonePreference, isoDayInZone, offsetMsInZone } from './calendarZone';
import { day, formatDate } from './dates';
import { allDayOn, at, plansOn, planTimes } from './plans';
import type { CalendarEvent } from './api';

const zone = 'America/Los_Angeles';
function event(start: string, end: string): CalendarEvent {
  return { id: 'one', calendar: 'work', title: 'Study', allDay: false, writable: true, start: Date.parse(start), end: Date.parse(end) };
}

it('validates persisted zone preferences and supports fractional offsets and seasonal shifts', () => {
  for (const value of [null, '', 42, 'Mars/Olympus', '+15:00']) expect(calendarZonePreference(value)).toBeUndefined();
  expect(calendarZonePreference(zone)).toBe(zone);
  expect(calendarInstant(day(2026, 10, 18), 9 * 60, 'Asia/Kathmandu')).toBe(Date.parse('2026-11-18T03:15:00Z'));
  expect(calendarInstant(day(2026, 6, 1), 9 * 60, zone)).toBe(Date.parse('2026-07-01T16:00:00Z'));
  expect(calendarInstant(day(2026, 0, 1), 9 * 60, zone)).toBe(Date.parse('2026-01-01T17:00:00Z'));
});

it('fetches and clips events across the week boundary in the display zone while preserving all-day dates', () => {
  const monday = day(2026, 7, 17), sunday = day(2026, 7, 16), tokyo = 'Asia/Tokyo';
  const night = event('2026-08-16T14:30:00Z', '2026-08-16T16:15:00Z');
  expect(formatDate(calendarDay(night.end, tokyo), 'YYYY-MM-DD')).toBe('2026-08-17');
  expect(plansOn([night], sunday, tokyo)[0]).toMatchObject({ start: 1410, end: 1440, cut: true });
  expect(plansOn([night], monday, tokyo)[0]).toMatchObject({ start: 0, end: 75, cut: true });
  expect(plansOn([night], monday, zone)).toHaveLength(0);
  expect(plansOn([night], sunday, zone)[0]).toMatchObject({ start: 450, end: 555, cut: false });
  const fetch = calendarQueryRange(monday, 7, tokyo);
  expect(fetch.from).toBeLessThanOrEqual(Date.parse('2026-08-16T15:00:00Z'));
  expect(fetch.to).toBeGreaterThanOrEqual(Date.parse('2026-08-23T15:00:00Z'));
  const holiday = { ...night, allDay: true, start: at(monday, 0), end: at(monday, 1440) };
  expect(fetch.from).toBeLessThanOrEqual(holiday.start);
  expect(allDayOn([holiday], monday)).toEqual([holiday]);
  expect(allDayOn([holiday], sunday)).toEqual([]);
});

it('uses real DST day lengths, rejects skipped times, and preserves elapsed time when moving a block', () => {
  const spring = day(2026, 2, 8), fall = day(2026, 10, 1);
  expect(calendarDayStart(day(2026, 2, 9), zone) - calendarDayStart(spring, zone)).toBe(23 * 3600000);
  expect(calendarDayStart(day(2026, 10, 2), zone) - calendarDayStart(fall, zone)).toBe(25 * 3600000);
  expect(() => planTimes(spring, 150, 195, zone)).toThrow('does not exist');
  const crosses = event('2026-03-08T09:30:00Z', '2026-03-08T10:30:00Z');
  const moved = planTimes(spring, 240, 360, zone, { event: crosses, edge: 'move' });
  expect(moved).toEqual({ start: Date.parse('2026-03-08T11:00:00Z'), end: Date.parse('2026-03-08T12:00:00Z') });
});

it('shows both pieces across a repeated hour and retains the occurrence offset when resizing', () => {
  const fall = day(2026, 10, 1);
  const repeated = event('2026-11-01T08:45:00Z', '2026-11-01T09:15:00Z');
  const blocks = plansOn([repeated], fall, zone);
  expect(blocks.map((part) => [part.start, part.end])).toEqual([[60, 75], [105, 120]]);
  expect(new Set(blocks.map((part) => part.key)).size).toBe(2);
  const second = event('2026-11-01T09:15:00Z', '2026-11-01T09:30:00Z');
  expect(planTimes(fall, 75, 105, zone, { event: second, edge: 'bottom' })).toEqual({ start: second.start, end: Date.parse('2026-11-01T09:45:00Z') });
  expect(planTimes(fall, 75, 90, zone).start).toBe(Date.parse('2026-11-01T08:15:00Z'));
});

it('formats offsets and plain views across UTC, Europe/Moscow, and America/New_York DST boundaries', () => {
  const utc = calendarMoment(Date.parse('2026-06-15T14:05:09Z'), 'UTC');
  expect(utc.offset).toBe('+00:00');
  expect(utc.toPlainDate().toString()).toBe('2026-06-15');
  expect(utc.toPlainDateTime().toString({ smallestUnit: 'minute' })).toBe('2026-06-15T14:05');
  expect(utc.toPlainTime().toString({ smallestUnit: 'minute' })).toBe('14:05');

  const moscow = calendarMoment(Date.parse('2026-01-10T21:30:00Z'), 'Europe/Moscow');
  expect(moscow.offset).toBe('+03:00');
  expect(moscow.toPlainDate().toString()).toBe('2026-01-11');
  expect(moscow.toPlainTime().toString({ smallestUnit: 'minute' })).toBe('00:30');

  const ny = 'America/New_York';
  expect(() => calendarInstant(day(2026, 2, 8), 2 * 60 + 30, ny)).toThrow('does not exist');
  const firstFallback = calendarInstant(day(2026, 10, 1), 1 * 60 + 30, ny);
  expect(firstFallback).toBe(Date.parse('2026-11-01T05:30:00Z'));
  const secondFallback = calendarInstant(day(2026, 10, 1), 1 * 60 + 30, ny, Date.parse('2026-11-01T06:45:00Z'));
  expect(secondFallback).toBe(Date.parse('2026-11-01T06:30:00Z'));
});

it('keeps the correct civil day across zones, pre-epoch instants and reused day slots', () => {
  const instant = Date.parse('2024-02-29T23:59:59.999Z');
  const original = calendarMoment(instant, 'UTC');
  expect(isoDayInZone(instant, 'Asia/Kathmandu')).toBe('2024-03-01');
  expect(isoDayInZone(instant, 'America/Los_Angeles')).toBe('2024-02-29');
  for (const time of [instant + 512 * 86_400_000, -86_400_001, -1, -0.5, 0, 999.5, instant - 512 * 86_400_000]) {
    const expected = new Date(time).toISOString();
    expect(calendarMoment(time, 'UTC').toPlainDateTime().toString()).toBe(expected.slice(0, 19));
    expect(isoDayInZone(time, 'UTC')).toBe(expected.slice(0, 10));
  }
  expect(original.toPlainDateTime().toString()).toBe('2024-02-29T23:59:59');
  expect(calendarDay(instant, 'UTC')).toEqual(day(2024, 1, 29));
});

it('matches raw Intl.DateTimeFormat bit-for-bit across DST spring/fall boundaries and runs 20k NY lookups in < 3ms', () => {
  const zones = ['America/New_York', 'Europe/Berlin', 'Australia/Sydney', 'Asia/Kathmandu', 'Asia/Tokyo', 'UTC'];
  const boundaries = [
    Date.parse('2026-03-08T07:00:00Z'), // NY spring forward
    Date.parse('2026-11-01T06:00:00Z'), // NY fall back
    Date.parse('2026-03-29T01:00:00Z'), // Berlin spring forward
    Date.parse('2026-10-25T01:00:00Z'), // Berlin fall back
    Date.parse('2026-04-04T16:00:00Z'), // Sydney fall back
    Date.parse('2026-10-03T16:00:00Z'), // Sydney spring forward
  ];
  const deltas = [-3_600_000, -1_000, -1, 0, 1, 1_000, 3_600_000];

  for (const z of zones) {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: z,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    const samples: number[] = [];
    for (const b of boundaries) {
      for (const d of deltas) samples.push(b + d);
    }
    // Also check every 12 days across 2026.
    const start2026 = Date.UTC(2026, 0, 1, 0, 30, 0);
    for (let dayIdx = 0; dayIdx < 366; dayIdx += 12) {
      samples.push(start2026 + dayIdx * 86_400_000);
    }

    for (const ts of samples) {
      const m = calendarMoment(ts, z);
      const raw = Object.fromEntries(fmt.formatToParts(ts).map((p) => [p.type, p.value]));
      const expectedHour = Number(raw.hour) === 24 ? 0 : Number(raw.hour);
      expect(m.year, `${z}@${ts}`).toBe(Number(raw.year));
      expect(m.month, `${z}@${ts}`).toBe(Number(raw.month));
      expect(m.day, `${z}@${ts}`).toBe(Number(raw.day));
      expect(m.hour, `${z}@${ts}`).toBe(expectedHour);
      expect(m.minute, `${z}@${ts}`).toBe(Number(raw.minute));
      expect(m.second, `${z}@${ts}`).toBe(Number(raw.second));
      expect(isoDayInZone(ts, z), `${z}@${ts}`).toBe(`${raw.year}-${raw.month}-${raw.day}`);
      expect(offsetMsInZone(ts, z) * 1_000_000).toBe(m.offsetNanoseconds);
    }
  }

  // 20,000 lookups in America/New_York across the full year must complete in < 3ms (pure integer math).
  const ny = 'America/New_York';
  const base = Date.UTC(2026, 0, 1);
  const N = 20_000;
  // Warm up 2026 intervals + JIT.
  for (let i = 0; i < 200; i += 1) {
    isoDayInZone(base + i * 2 * 86_400_000, ny);
    calendarMoment(base + i * 2 * 86_400_000, ny);
  }
  let bestMs = Number.POSITIVE_INFINITY;
  for (let run = 0; run < 3; run += 1) {
    let checksum = 0;
    const t0 = performance.now();
    for (let i = 0; i < N; i += 1) {
      const ts = base + ((i * 1_576_800) % (365 * 86_400_000));
      checksum += calendarMoment(ts, ny).day;
    }
    const elapsed = performance.now() - t0;
    expect(checksum).toBeGreaterThan(0);
    bestMs = Math.min(bestMs, elapsed);
  }
  expect(bestMs).toBeLessThan(process.env.CI ? 15 : 3);
});
