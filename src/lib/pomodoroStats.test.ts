import { describe, expect, it } from 'vitest';
import { DEFAULT_ASSISTANT } from './assistant/types';
import { day } from './dates';
import { parseDay } from './day';
import { buildPomodoroStats, collectPomodoroSessions } from './pomodoroStats';
import { rollup, type DayEntry } from './rollup';
import { scoreDailyHistory } from './dailyRewards';
import { newRewardSettings } from './rewardRules';
import { lifeXp, sphereXp } from './home';
import { panelView } from './tray';
import { initialTimer, readTimer } from './timer';
import { deleteBlock, deleteTask, editBlock, editTask, setMinutes } from './timeblocks';
import { localQuery, VaultIndex, weekSummary, type Workspace } from './connector/queries';
import { DEFAULT_PERIODIC } from './periodic';
import { ALL_PLUGINS } from './plugins';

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
  it('derives sessions solely from Markdown time blocks bounded by effectiveTaskMinutes', () => {
    const days: DayEntry[] = [
      {
        date: TODAY,
        path: 'days/08.12.2026.md',
        day: parseDay(
          '### Tasks\n' +
          '- [ ] #daily/code — Zeroed task [minutes::0]\n    - 14:00–19:00\n' +
          '- [ ] #daily/code — Trimmed task [minutes::45]\n    - 14:00–19:00\n' +
          '- [ ] #daily/code — Cross midnight [minutes::60]\n    - 23:39–00:39\n',
        ),
      },
    ];
    const sessions = collectPomodoroSessions(days);
    expect(sessions).toHaveLength(2);
    expect(sessions[0]).toMatchObject({ taskLabel: 'Trimmed task', start: 14 * 60, end: 14 * 60 + 45, minutes: 45 });
    expect(sessions[1]).toMatchObject({ taskLabel: 'Cross midnight', start: 23 * 60 + 39, end: 24 * 60 + 39, minutes: 60 });
  });

  it('keeps distinct tasks sharing identical wall-clock intervals instead of deduplicating across tasks', () => {
    const days: DayEntry[] = [
      {
        date: TODAY,
        path: 'days/08.12.2026.md',
        day: parseDay(
          '### Tasks\n' +
          '- [x] #daily/code — First task [minutes::25]\n    - 14:00–14:25\n' +
          '- [x] #daily/study — Second task [minutes::25]\n    - 14:00–14:25\n',
        ),
      },
    ];
    const sessions = collectPomodoroSessions(days);
    expect(sessions).toHaveLength(2);
    expect(sessions.map((s) => s.taskLabel)).toEqual(['First task', 'Second task']);
  });

  it('aggregates Today, This week, This month and This year counts, categories and buckets', () => {
    const stats = buildPomodoroStats(DAYS, TODAY, 10);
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
    const stats = buildPomodoroStats([], TODAY);
    expect(stats.totalAllTime).toBe(0);
    for (const key of ['today', 'week', 'month', 'year'] as const) {
      expect(stats.periods[key].sessions).toBe(0);
      expect(stats.periods[key].minutes).toBe(0);
      expect(stats.periods[key].byCategory).toEqual([]);
      expect(stats.periods[key].maxBucketCount).toBe(1);
    }
  });
});

describe('phantom-5h edit and delete integrity across every consumer', () => {
  const PHANTOM = '### Tasks\n- [x] #daily/code — build feature [minutes::300]\n    - 14:00–19:00\n';
  const TASK_REF = { line: 1, text: '- [x] #daily/code — build feature [minutes::300]' };
  const REWARDS = newRewardSettings('test-vault', '2026-12-01');

  function verifyEveryConsumer(markdown: string, expectedMinutes: number, expectedSessions: number) {
    // Simulate a restart with legacy settings.json still holding the old 5h Pomodoro history entry.
    const reloadedTimer = readTimer({
      ...initialTimer(),
      history: [
        { id: 'legacy-5h', day: '2026-12-08', start: 14 * 60, end: 19 * 60, minutes: 300, completedAt: 1, category: 'code', taskLabel: 'build feature', vault: '/v' },
      ],
    });
    const parsed = parseDay(markdown);
    const entry: DayEntry = { date: TODAY, path: 'days/08.12.2026.md', day: parsed };
    const entries = [entry];

    // 1. parseDay & rollup
    expect(parsed.totals.logged).toBe(expectedMinutes);
    expect(rollup(entries).totals.logged).toBe(expectedMinutes);

    // 2. scoreDailyHistory
    const scored = scoreDailyHistory([{ path: entry.path!, date: '2026-12-08', tasks: parsed.tasks }], REWARDS).get(entry.path!);
    expect(scored?.logged ?? 0).toBe(expectedMinutes);

    // 3. lifeXp & sphereXp
    const scoredEntry: DayEntry = {
      ...entry,
      day: scored
        ? { ...parsed, exactReward: scored.xp, areaCredits: scored.areas, totals: { ...parsed.totals, logged: scored.logged, main: scored.main, recovery: scored.recovery } }
        : parsed,
    };
    const life = lifeXp([scoredEntry]);
    const spheres = sphereXp([scoredEntry], new Map(), REWARDS);
    if (expectedMinutes === 0) {
      expect(life).toBe(0);
      expect(spheres.reduce((sum, s) => sum + s.xp, 0)).toBe(0);
    } else {
      expect(life).toBeGreaterThan(0);
      expect(life).toBeLessThan(300);
    }

    // 4. buildPomodoroStats
    const pomo = buildPomodoroStats(entries, TODAY, 20);
    expect(pomo.periods.today.minutes).toBe(expectedMinutes);
    expect(pomo.periods.today.sessions).toBe(expectedSessions);
    expect(pomo.totalAllTime).toBe(expectedSessions);

    // 5. panelView (Tray)
    const tray = panelView({ vault: 'Demo', scope: '/v', today: TODAY, path: entry.path, text: markdown, day: parsed, timer: reloadedTimer, unwritten: 0 });
    expect(tray.logged).toBe(expectedMinutes);

    // 6. MCP day & week queries
    const dayOf = (date: Date) => (date.getTime() === TODAY.getTime() ? entry : { date });
    const work: Workspace = {
      context: {
        root: '/v', now: TODAY, files: [{ kind: 'note', path: entry.path! }],
        texts: new Map([[entry.path!, markdown]]), periodic: DEFAULT_PERIODIC,
        settings: DEFAULT_ASSISTANT,
      },
      plugins: { ...ALL_PLUGINS },
      dayOf,
      links: { graphReferences: new Map(), outgoing: new Map(), backlinks: new Map() },
      library: new Map(), habits: [], quests: [], categories: ['code'], metrics: [], scales: {}, timer: reloadedTimer,
    };
    const dayRes = localQuery(work, 'day', { date: '2026-12-08' }, new VaultIndex()) as { tasks: { results: { minutes?: number }[] } };
    const taskMinutesSum = dayRes.tasks.results.reduce((sum, t) => sum + (t.minutes ?? 0), 0);
    expect(taskMinutesSum).toBe(expectedMinutes);
    expect(weekSummary(work, TODAY).minutes).toBe(expectedMinutes);
  }

  it('eliminates phantom hours when edited from 5h to 45m via setMinutes, editTask, editBlock, or external Markdown edit', () => {
    verifyEveryConsumer(setMinutes(PHANTOM, TASK_REF, 45), 45, 1);
    verifyEveryConsumer(editTask(PHANTOM, TASK_REF, { words: 'build feature', category: 'code', minutes: 45 }), 45, 1);
    verifyEveryConsumer(editBlock(PHANTOM, TASK_REF, 2, 14 * 60, 14 * 60 + 45), 45, 1);
    // External Markdown edit rewriting only [minutes::45] (leaving stale 5h block line) still yields 45m, 1 session.
    verifyEveryConsumer(PHANTOM.replace('[minutes::300]', '[minutes::45]'), 45, 1);
    // External Markdown edit rewriting block to 14:00–14:45 and minutes to 45 reports 45m (1 session), never 5h 45m.
    verifyEveryConsumer(PHANTOM.replace('[minutes::300]', '[minutes::45]').replace('14:00–19:00', '14:00–14:45'), 45, 1);
  });

  it('eliminates phantom hours completely when deleted via setMinutes(0), deleteBlock, deleteTask, or external Markdown edit', () => {
    verifyEveryConsumer(setMinutes(PHANTOM, TASK_REF, 0), 0, 0);
    verifyEveryConsumer(deleteBlock(PHANTOM, TASK_REF, 2), 0, 0);
    verifyEveryConsumer(deleteTask(PHANTOM, TASK_REF), 0, 0);
    verifyEveryConsumer(PHANTOM.replace('[minutes::300]', '[minutes::0]'), 0, 0);
    verifyEveryConsumer('### Tasks\n', 0, 0);
  });
});
