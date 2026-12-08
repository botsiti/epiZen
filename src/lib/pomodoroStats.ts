import { addDays, addMonths, day as makeDay, formatDate, startOfMonth, startOfWeek } from './dates';
import type { DayEntry } from './rollup';
import type { PomodoroRecord } from './timer';

export type PomodoroPeriod = 'today' | 'week' | 'month' | 'year';

export interface PomodoroSession {
  id: string;
  /** Calendar day `YYYY-MM-DD`. */
  day: string;
  /** Wall-clock start in minutes since midnight. */
  start: number;
  /** Wall-clock end in minutes since midnight. */
  end: number;
  minutes: number;
  category: string;
  taskLabel: string;
  source: 'pomodoro' | 'block';
}

export interface CategoryStat {
  name: string;
  count: number;
  minutes: number;
  /** Share of total sessions in the period (`0..1`). */
  share: number;
}

export interface BucketSegment {
  category: string;
  count: number;
  minutes: number;
}

export interface PomodoroBucket {
  key: string;
  label: string;
  fullLabel: string;
  tick?: string;
  isCurrent: boolean;
  count: number;
  minutes: number;
  segments: BucketSegment[];
}

export interface PeriodPomodoroStats {
  period: PomodoroPeriod;
  sessions: number;
  minutes: number;
  activeDays: number;
  averagePerDay: number;
  windowLabel: string;
  bucketCaption: string;
  byCategory: CategoryStat[];
  buckets: PomodoroBucket[];
  maxBucketCount: number;
}

export interface PomodoroDashboardStats {
  totalAllTime: number;
  periods: Record<PomodoroPeriod, PeriodPomodoroStats>;
}

const isoOf = (date: Date) => formatDate(date, 'YYYY-MM-DD');

/**
 * Combines completed Pomodoro records from settings with logged focus time blocks from daily
 * notes, deduplicating exact `(day, start, end)` intervals so nothing is ever counted twice.
 */
export function collectPomodoroSessions(
  days: readonly DayEntry[],
  history: readonly PomodoroRecord[] = [],
  vault?: string,
): PomodoroSession[] {
  const seen = new Set<string>();
  const sessions: PomodoroSession[] = [];

  for (const record of history) {
    if (vault && record.vault && record.vault !== vault) continue;
    const key = `${record.day}@${record.start}-${record.end}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sessions.push({
      id: record.id,
      day: record.day,
      start: record.start,
      end: record.end,
      minutes: Math.max(1, Math.round(record.minutes)),
      category: (record.category?.trim() || 'other').toLowerCase(),
      taskLabel: record.taskLabel,
      source: 'pomodoro',
    });
  }

  for (const entry of days) {
    if (!entry.day) continue;
    const dayIso = isoOf(entry.date);
    for (const task of entry.day.tasks) {
      const cat = (task.category?.name.trim() || 'other').toLowerCase();
      for (const block of task.blocks) {
        const duration = Math.max(1, block.end - block.start);
        const key = `${dayIso}@${block.start}-${block.end}`;
        if (seen.has(key)) continue;
        seen.add(key);
        sessions.push({
          id: `${dayIso}:${task.line}:${block.line}`,
          day: dayIso,
          start: block.start,
          end: block.end,
          minutes: duration,
          category: cat,
          taskLabel: task.label,
          source: 'block',
        });
      }
    }
  }

  sessions.sort((a, b) => a.day.localeCompare(b.day) || a.start - b.start || a.id.localeCompare(b.id));
  return sessions;
}

function rankCategories(sessions: readonly PomodoroSession[]): CategoryStat[] {
  const map = new Map<string, { count: number; minutes: number }>();
  for (const session of sessions) {
    const prev = map.get(session.category) ?? { count: 0, minutes: 0 };
    map.set(session.category, { count: prev.count + 1, minutes: prev.minutes + session.minutes });
  }
  const total = sessions.length;
  return [...map.entries()]
    .map(([name, stat]) => ({ name, count: stat.count, minutes: stat.minutes, share: total ? stat.count / total : 0 }))
    .sort((a, b) => b.count - a.count || b.minutes - a.minutes || a.name.localeCompare(b.name));
}

function toSegments(sessions: readonly PomodoroSession[]): BucketSegment[] {
  const map = new Map<string, { count: number; minutes: number }>();
  for (const session of sessions) {
    const prev = map.get(session.category) ?? { count: 0, minutes: 0 };
    map.set(session.category, { count: prev.count + 1, minutes: prev.minutes + session.minutes });
  }
  return [...map.entries()]
    .map(([category, stat]) => ({ category, count: stat.count, minutes: stat.minutes }))
    .sort((a, b) => b.count - a.count || b.minutes - a.minutes || a.category.localeCompare(b.category));
}

function summarizePeriod(
  period: PomodoroPeriod,
  sessions: readonly PomodoroSession[],
  buckets: PomodoroBucket[],
  elapsedDays: number,
  windowLabel: string,
  bucketCaption: string,
): PeriodPomodoroStats {
  const minutes = sessions.reduce((sum, item) => sum + item.minutes, 0);
  const activeDays = new Set(sessions.map((item) => item.day)).size;
  const denom = Math.max(1, elapsedDays);
  const maxBucketCount = Math.max(1, ...buckets.map((bucket) => bucket.count));
  return {
    period,
    sessions: sessions.length,
    minutes,
    activeDays,
    averagePerDay: Math.round((sessions.length / denom) * 10) / 10,
    windowLabel,
    bucketCaption,
    byCategory: rankCategories(sessions),
    buckets,
    maxBucketCount,
  };
}

/** Computes Today, This week, This month and This year Pomodoro counts, buckets and categories. */
export function buildPomodoroStats(
  days: readonly DayEntry[],
  history: readonly PomodoroRecord[] = [],
  today: Date = new Date(),
  vault?: string,
  currentHour?: number,
): PomodoroDashboardStats {
  const all = collectPomodoroSessions(days, history, vault);
  const todayIso = isoOf(today);

  // 1. Today (hourly buckets, at least 07..22, expanding if sessions exist earlier/later).
  const todaySessions = all.filter((item) => item.day === todayIso);
  const sessionHours = todaySessions.map((item) => Math.max(0, Math.min(23, Math.floor(item.start / 60))));
  const minHour = Math.min(7, ...sessionHours);
  const maxHour = Math.max(22, ...sessionHours);
  const nowHour = currentHour ?? today.getHours();
  const todayBuckets: PomodoroBucket[] = [];
  for (let hour = minHour; hour <= maxHour; hour += 1) {
    const list = todaySessions.filter((item) => Math.max(0, Math.min(23, Math.floor(item.start / 60))) === hour);
    const hh = String(hour).padStart(2, '0');
    const nextHh = String((hour + 1) % 24).padStart(2, '0');
    const showTick = hour === minHour || hour === maxHour || (hour - minHour) % 3 === 0;
    todayBuckets.push({
      key: `h-${hh}`,
      label: hh,
      fullLabel: `${hh}:00–${nextHh}:00`,
      tick: showTick ? hh : undefined,
      isCurrent: hour === nowHour,
      count: list.length,
      minutes: list.reduce((sum, item) => sum + item.minutes, 0),
      segments: toSegments(list),
    });
  }
  const todayStats = summarizePeriod(
    'today',
    todaySessions,
    todayBuckets,
    1,
    `Today · ${formatDate(today, 'ddd, D MMM')}`,
    'By hour',
  );

  // 2. This week (Monday..Sunday).
  const weekStart = startOfWeek(today);
  const weekEnd = addDays(weekStart, 7);
  const weekStartIso = isoOf(weekStart);
  const weekEndIso = isoOf(weekEnd);
  const weekSessions = all.filter((item) => item.day >= weekStartIso && item.day < weekEndIso);
  const weekBuckets: PomodoroBucket[] = Array.from({ length: 7 }, (_, idx) => {
    const d = addDays(weekStart, idx);
    const iso = isoOf(d);
    const list = weekSessions.filter((item) => item.day === iso);
    return {
      key: iso,
      label: formatDate(d, 'ddd'),
      fullLabel: formatDate(d, 'ddd, D MMM'),
      tick: formatDate(d, 'ddd'),
      isCurrent: iso === todayIso,
      count: list.length,
      minutes: list.reduce((sum, item) => sum + item.minutes, 0),
      segments: toSegments(list),
    };
  });
  const dayOfWeekElapsed = ((today.getDay() + 6) % 7) + 1;
  const weekLabel = `${formatDate(weekStart, 'D MMM')} – ${formatDate(addDays(weekEnd, -1), 'D MMM')}`;
  const weekStats = summarizePeriod('week', weekSessions, weekBuckets, dayOfWeekElapsed, `This week · ${weekLabel}`, 'Mon–Sun');

  // 3. This month (calendar days 1..daysInMonth).
  const monthStart = startOfMonth(today);
  const monthEnd = addMonths(monthStart, 1);
  const monthStartIso = isoOf(monthStart);
  const monthEndIso = isoOf(monthEnd);
  const monthSessions = all.filter((item) => item.day >= monthStartIso && item.day < monthEndIso);
  const daysInMonth = Math.round((Date.UTC(monthEnd.getFullYear(), monthEnd.getMonth(), 1) - Date.UTC(monthStart.getFullYear(), monthStart.getMonth(), 1)) / 86_400_000);
  const monthBuckets: PomodoroBucket[] = Array.from({ length: daysInMonth }, (_, idx) => {
    const d = addDays(monthStart, idx);
    const iso = isoOf(d);
    const num = idx + 1;
    const list = monthSessions.filter((item) => item.day === iso);
    const showTick = num === 1 || num % 5 === 0 || num === daysInMonth;
    return {
      key: iso,
      label: String(num),
      fullLabel: formatDate(d, 'D MMM YYYY'),
      tick: showTick ? String(num) : undefined,
      isCurrent: iso === todayIso,
      count: list.length,
      minutes: list.reduce((sum, item) => sum + item.minutes, 0),
      segments: toSegments(list),
    };
  });
  const monthStats = summarizePeriod(
    'month',
    monthSessions,
    monthBuckets,
    today.getDate(),
    formatDate(monthStart, 'MMMM YYYY'),
    'Daily',
  );

  // 4. This year (Jan..Dec).
  const yearStart = makeDay(today.getFullYear(), 0, 1);
  const yearEnd = makeDay(today.getFullYear() + 1, 0, 1);
  const yearStartIso = isoOf(yearStart);
  const yearEndIso = isoOf(yearEnd);
  const yearSessions = all.filter((item) => item.day >= yearStartIso && item.day < yearEndIso);
  const yearBuckets: PomodoroBucket[] = Array.from({ length: 12 }, (_, m) => {
    const mStart = makeDay(today.getFullYear(), m, 1);
    const prefix = `${today.getFullYear()}-${String(m + 1).padStart(2, '0')}-`;
    const list = yearSessions.filter((item) => item.day.startsWith(prefix));
    return {
      key: prefix,
      label: formatDate(mStart, 'MMM'),
      fullLabel: formatDate(mStart, 'MMMM YYYY'),
      tick: formatDate(mStart, 'MMM'),
      isCurrent: m === today.getMonth(),
      count: list.length,
      minutes: list.reduce((sum, item) => sum + item.minutes, 0),
      segments: toSegments(list),
    };
  });
  const dayOfYearElapsed = Math.max(
    1,
    Math.floor((Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) - Date.UTC(today.getFullYear(), 0, 1)) / 86_400_000) + 1,
  );
  const yearStats = summarizePeriod('year', yearSessions, yearBuckets, dayOfYearElapsed, String(today.getFullYear()), 'By month');

  return {
    totalAllTime: all.length,
    periods: {
      today: todayStats,
      week: weekStats,
      month: monthStats,
      year: yearStats,
    },
  };
}
