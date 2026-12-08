import { describe, expect, it } from 'vitest';
import { day } from './dates';
import { parseDay } from './day';
import { buildPomodoroStats, collectPomodoroSessions } from './pomodoroStats';
import type { DayEntry } from './rollup';
import type { PomodoroRecord } from './timer';

const TODAY = day(2026, 11, 8); // Tuesday, Dec 8, 2026 (Week 50: Mon Dec 7 – Sun Dec 13)

const DAYS: DayEntry[] = [
  {
    date: day(2026, 11, 8),
    path: 'days/08.12.2026.md',
    day: parseDay(
      '### Tasks\n- [ ] #daily/code — Ship release [minutes::45]\n    - 09:00–09:20\n    - 10:00–10:25\n- [x] #daily/sport — Run [minutes::30]\n    - 17:00–17:30\n',
    ),
  },
  {
    date: day(2026, 11, 7),
    path: 'days/07.12.2026.md',
    day: parseDay('### Tasks\n- [x] #daily/study — Read paper [minutes::25]\n    - 11:00–11:25\n'),
  },
  {
    date: day(2026, 11, 2),
    path: 'days/02.12.2026.md',
    day: parseDay('### Tasks\n- [x] #daily/code — Refactor [minutes::20]\n    - 14:00–14:20\n'),
  },
  {
    date: day(2026, 4, 15),
    path: 'days/15.05.2026.md',
    day: parseDay('### Tasks\n- [x] #daily/book — Reading [minutes::40]\n    - 20:00–20:40\n'),
  },
];

describe('pomodoroStats', () => {
  it('deduplicates completed Pomodoro history against identical daily-note time blocks and scopes by vault', () => {
    const history: PomodoroRecord[] = [
      // Duplicates 09:00–09:20 on Dec 8 in note: counted once.
      { id: 'h1', day: '2026-12-08', start: 9 * 60, end: 9 * 60 + 20, minutes: 20, completedAt: 1, category: 'code', taskLabel: 'Ship release', vault: '/v1' },
      // Fresh Pomodoro not yet flushed to note: counted.
      { id: 'h2', day: '2026-12-08', start: 11 * 60, end: 11 * 60 + 20, minutes: 20, completedAt: 2, category: 'english', taskLabel: 'Practice', vault: '/v1' },
      // Belongs to another vault: ignored when scoped to /v1.
      { id: 'h3', day: '2026-12-08', start: 12 * 60, end: 12 * 60 + 25, minutes: 25, completedAt: 3, category: 'code', taskLabel: 'Other vault', vault: '/v2' },
    ];
    const sessions = collectPomodoroSessions(DAYS, history, '/v1');
    expect(sessions.filter((item) => item.day === '2026-12-08')).toHaveLength(4);
    expect(sessions.some((item) => item.taskLabel === 'Other vault')).toBe(false);
  });

  it('aggregates Today, This week, This month and This year counts, categories and buckets', () => {
    const stats = buildPomodoroStats(DAYS, [], TODAY, undefined, 10);
    expect(stats.totalAllTime).toBe(6);
    expect(stats.periods.today.sessions).toBe(3);
    expect(stats.periods.today.minutes).toBe(75);
    expect(stats.periods.today.byCategory.map((cat) => [cat.name, cat.count, cat.minutes])).toEqual([
      ['code', 2, 45],
      ['sport', 1, 30],
    ]);

    expect(stats.periods.week.sessions).toBe(4);
    expect(stats.periods.week.minutes).toBe(100);
    expect(stats.periods.week.activeDays).toBe(2);
    expect(stats.periods.week.buckets).toHaveLength(7);

    expect(stats.periods.month.sessions).toBe(5);
    expect(stats.periods.month.minutes).toBe(120);
    expect(stats.periods.month.buckets).toHaveLength(31);

    expect(stats.periods.year.sessions).toBe(6);
    expect(stats.periods.year.minutes).toBe(160);
    expect(stats.periods.year.buckets).toHaveLength(12);
    expect(stats.periods.year.buckets[4]?.count).toBe(1); // May
    expect(stats.periods.year.buckets[11]?.count).toBe(5); // December
    expect(stats.periods.year.byCategory[0]).toMatchObject({ name: 'code', count: 3, minutes: 65 });
  });

  it('handles empty vaults gracefully without NaN or zero-division errors', () => {
    const stats = buildPomodoroStats([], [], TODAY);
    expect(stats.totalAllTime).toBe(0);
    for (const key of ['today', 'week', 'month', 'year'] as const) {
      expect(stats.periods[key].sessions).toBe(0);
      expect(stats.periods[key].minutes).toBe(0);
      expect(stats.periods[key].byCategory).toEqual([]);
      expect(stats.periods[key].maxBucketCount).toBe(1);
    }
  });
});
