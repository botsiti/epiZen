import { useTaskColor } from '../CategoryColors';
import { openClicks } from '../workspace/clicks';
import { usePluginDisplay } from '../workspace/PluginDisplay';
import { useMemo, useState } from 'react';
import { sphereXp } from '../../lib/home';
import type { RewardSettings } from '../../lib/rewardRules';
import { habitColor } from '../../lib/categories';
import { formatMinutes } from '../../lib/day';
import { addDays, addMonths, day, formatDate, startOfMonth, startOfWeek } from '../../lib/dates';
import { earned, penalty, questsIn, questXp, type Quest, type QuestChange, type QuestEntry } from '../../lib/quests';
import { rollup, type DayEntry } from '../../lib/rollup';
import { Donut } from '../periodic/charts';
import { QuestBoard } from '../periodic/Quests';
import { Character } from './Character';
import { FocusActivity } from './FocusActivity';
import { PomodoroStats } from './PomodoroStats';
import '../periodic/periodic.css';
import './insights.css';

interface QuestProps {
  days?: DayEntry[];
  rewards?: RewardSettings;
  quests: QuestEntry[];
  art: (quest: Quest) => string | undefined;
  today: Date;
  onToggle: (quest: Quest) => void;
  onProgress: (quest: Quest, value: number) => void;
  onChange: (quest: Quest, change: QuestChange) => Promise<string | undefined>;
}

export function QuestPage({ days, rewards, quests, art, today, onToggle, onProgress, onChange }: QuestProps) {
  const display = usePluginDisplay('quests');
  const [month, setMonth] = useState(() => startOfMonth(today));
  const entries = useMemo(() => questsIn(quests, month, addMonths(month, 1)), [quests, month]);
  const monthDays = useMemo(() => {
    const next = addMonths(month, 1);
    return days?.filter(({ date }) => date >= month && date < next);
  }, [days, month]);
  const done = entries.filter(({ quest }) => quest.done).length;
  const xp = entries.reduce((sum, { quest }) => sum + earned(quest), 0);
  const iso = formatDate(today, 'YYYY-MM-DD');
  const overdue = entries.map((entry) => ({ ...entry, lost: penalty(entry.quest, iso, entry.period) })).filter((entry) => entry.lost > 0).sort((a, b) => b.lost - a.lost || a.quest.title.localeCompare(b.quest.title));
  const lost = overdue.reduce((sum, entry) => sum + entry.lost, 0);
  return <div className="periodic-frame insights" data-testid="quests-page">
    <header className="insights-header quest-page-head"><h1>Quests</h1>
      {display.sections.progress && <button type="button" className="nav-chip" onClick={() => document.getElementById('quest-log')?.scrollIntoView({ block: 'start' })}>Quest log ↓</button>}
    </header>
    {display.sections.progress && <Character days={days} rewards={rewards} quests={quests} today={today} />}
    <div id="quest-log" className="quest-log-head">
      <h2 className="quest-log-heading">Quest log</h2>
      <MonthNavigation month={month} onChange={setMonth} today={today} />
    </div>
    {display.sections.progress && <section className="quest-xp-summary glass" aria-labelledby="quest-xp-heading" data-testid="quest-xp-summary">
      <div className="quest-xp-heading"><div><h2 id="quest-xp-heading">Quest XP</h2></div><span>{done} of {entries.length} complete</span></div>
      <div className="quest-xp-totals"><div><span>Earned</span><strong>{xp ? '+' : ''}{xp.toLocaleString('en-US')} <small>XP</small></strong></div><div><span>Overdue penalty</span><strong>{lost ? '−' : ''}{lost.toLocaleString('en-US')} <small>XP</small></strong></div><div><span>Net</span><strong>{(xp - lost).toLocaleString('en-US')} <small>XP</small></strong></div><div><span>Lifetime net</span><strong>{questXp(quests, iso).toLocaleString('en-US')} <small>XP</small></strong></div></div>
      {monthDays && <TaskSphereCredits days={monthDays} rewards={rewards} />}
      {overdue.length > 0 && <div className="quest-xp-overdue"><h3>Overdue <span>{overdue.length}</span></h3><ul>{overdue.map(({ quest, lost: amount }) => <li key={`${quest.path}:${quest.line}`}><span>{quest.title}</span><strong>−{amount.toLocaleString('en-US')} XP</strong></li>)}</ul></div>}
    </section>}
    <QuestBoard presets={rewards?.questRewards.presets} key={formatDate(month, 'YYYY-MM')} quests={entries} art={art} today={today} onToggle={onToggle} onProgress={onProgress} onChange={onChange} pageSize={8} groups={{ weekly: 'Weekly quests', monthly: 'Monthly quests' }} />
  </div>;
}

function TaskSphereCredits({ days, rewards }: { days: DayEntry[]; rewards?: RewardSettings }) {
  const rows = sphereXp(days, undefined, rewards).filter((row) => row.xp > 0);
  return <details className="quest-xp-overdue" data-testid="task-sphere-credits"><summary>Sphere XP from daily notes</summary>
    {rows.length ? <ul>{rows.map((row) => <li key={row.name}><span>{row.name}</span><strong>{row.xp.toLocaleString(undefined, { maximumFractionDigits: 2 })} XP</strong></li>)}</ul> : <p className="empty-line">Log time on a task to earn sphere XP.</p>}
  </details>;
}

function MonthNavigation({ month, onChange, today }: { month: Date; onChange: (date: Date) => void; today: Date }) {
  return <div className="insight-navigation"><button className="shelf-all" onClick={() => onChange(addMonths(month, -1))} aria-label="Previous month">←</button><strong>{formatDate(month, 'MMMM YYYY')}</strong><button className="shelf-all" onClick={() => onChange(addMonths(month, 1))} aria-label="Next month">→</button><button className="shelf-all" onClick={() => onChange(startOfMonth(today))}>Today</button></div>;
}

type Range = 'Weekly' | 'Monthly' | 'Yearly';
export function StatisticsPage({
  days,
  dayOf,
  today,
  showHabits,
  showQuestXp,
  rewards,
  onSeeYear,
}: {
  onSeeYear?: (year: number, newTab: boolean) => void;
  showQuestXp?: boolean;
  rewards?: RewardSettings;
  days: DayEntry[];
  dayOf: (date: Date) => DayEntry;
  today: Date;
  showHabits: boolean;
}) {
  const display = usePluginDisplay('statistics');
  const taskColor = useTaskColor();
  const [focusView, setFocusView] = useState<'Focus time' | 'Pomodoro'>('Focus time');
  const [period, setPeriod] = useState(today);
  const [range, setRange] = useState<Range>(display.defaultView as Range);
  const start = useMemo(
    () => (range === 'Weekly' ? startOfWeek(period) : range === 'Monthly' ? startOfMonth(period) : day(period.getFullYear(), 0, 1)),
    [range, period],
  );
  const end = useMemo(
    () => (range === 'Weekly' ? addDays(start, 7) : range === 'Monthly' ? addMonths(start, 1) : day(start.getFullYear() + 1, 0, 1)),
    [range, start],
  );
  const summary = useMemo(() => rollup(days.filter(({ date }) => date >= start && date < end)), [days, start, end]);
  const todayYear = today.getFullYear();
  const todayMonth = today.getMonth();
  const todayDay = today.getDate();
  const months = useMemo(
    () => Array.from({ length: 12 }, (_, i) => addMonths(startOfMonth(new Date(todayYear, todayMonth, 1)), i - 11)),
    [todayYear, todayMonth],
  );
  const { habitNames, habitCounts } = useMemo(
    () => aggregateMonthlyHabits(days, months, new Date(todayYear, todayMonth, todayDay)),
    [days, months, todayYear, todayMonth, todayDay],
  );
  const donutParts = useMemo(
    () => summary.byCategory.map(([meta, value]) => ({ color: taskColor(meta.name), value, label: `${meta.name}: ${formatMinutes(value)}` })),
    [summary.byCategory, taskColor],
  );
  const changePeriod = (step: number) => setPeriod(range === 'Weekly' ? addDays(period, step * 7) : addMonths(period, step * (range === 'Monthly' ? 1 : 12)));
  const periodLabel = range === 'Weekly' ? `${formatDate(start, 'MMM D')} – ${formatDate(addDays(end, -1), 'MMM D, YYYY')}` : formatDate(start, range === 'Monthly' ? 'MMMM YYYY' : 'YYYY');
  return <div className="periodic-frame insights" data-testid="statistics-page">
    <header className="insights-header home-fallback-head">
      <h1>Statistics</h1>
      {onSeeYear && <button type="button" className="shelf-all" {...openClicks(newTab => onSeeYear(start.getFullYear(), newTab))}>
        {start.getFullYear()} in review →
      </button>}
    </header>
    {display.sections.activity && <FocusActivity dayOf={dayOf} today={today} />}
    <section className="card glass insight-card"><div className="insight-card-head"><h2>Focus time by category</h2>
      <div className="insight-range" role="group" aria-label="Statistics view">
        {(['Focus time', 'Pomodoro'] as const).map((view) => <button key={view} className={focusView === view ? 'chip-filter is-on' : 'chip-filter'} aria-pressed={focusView === view} onClick={() => setFocusView(view)}>{view}</button>)}
      </div>
    </div>
    {focusView === 'Pomodoro' ? <PomodoroStats embedded days={days} today={today} /> : <>
      <div className="insight-controls">
      <div className="insight-range" role="group" aria-label="Focus period">{(['Weekly', 'Monthly', 'Yearly'] as const).map((item) => <button key={item} className={range === item ? 'chip-filter is-on' : 'chip-filter'} aria-pressed={range === item} onClick={() => setRange(item)}>{item}</button>)}</div>
      <div className="insight-period"><button className="shelf-all" onClick={() => changePeriod(-1)} aria-label="Previous focus period">←</button><strong>{periodLabel}</strong><button className="shelf-all" onClick={() => changePeriod(1)} aria-label="Next focus period">→</button></div>
      </div>
      <div className="focus-analysis"><Donut parts={donutParts} center={<><strong>{formatMinutes(summary.totals.logged)}</strong><span>Focus time</span></>} /><div className="focus-breakdown">{summary.byCategory.length === 0 ? <p className="empty-line">No time logged in this period.</p> : summary.byCategory.map(([meta, value]) => <div className="focus-category" key={meta.name}><span style={{ color: taskColor(meta.name) }}>{meta.name}</span><span className="focus-track"><i style={{ width: `${summary.totals.logged ? value / summary.totals.logged * 100 : 0}%`, background: taskColor(meta.name) }} /></span><small>{Math.round(value / summary.totals.logged * 100)}% · {formatMinutes(value)}</small></div>)}</div></div>
      <div className="insight-totals"><div><span>Hours</span><strong>{(summary.totals.logged / 60).toFixed(1)}</strong></div><div><span>Tasks</span><strong>{summary.totals.tasks}</strong></div><div><span>Top category</span><strong>{summary.byCategory[0]?.[0].name ?? '—'}</strong></div></div>
      {showQuestXp && <TaskSphereCredits days={summary.days} rewards={rewards} />}
    </>}
    </section>
    {showHabits && display.sections.habits && <section className="card glass insight-card"><h2>Habits</h2><p className="insight-subtitle">Completed days out of days elapsed · last 12 months</p>{habitNames.length === 0 ? <p className="empty-line">No habits recorded yet.</p> : <HabitGrid months={months} habitNames={habitNames} counts={habitCounts} today={today} />}</section>}
  </div>;
}

/** Single O(D * H_day) pass pre-aggregating completed habit counts per (habit, YYYY-MM) bucket. */
// eslint-disable-next-line react-refresh/only-export-components
export function aggregateMonthlyHabits(days: readonly DayEntry[], months: readonly Date[], today: Date): { habitNames: string[]; habitCounts: Map<string, number> } {
  const habitSet = new Set<string>();
  const habitCounts = new Map<string, number>();
  const firstMonth = months[0];
  if (!firstMonth) return { habitNames: [], habitCounts };
  const todayTime = today.getTime();
  const startTime = firstMonth.getTime();
  for (const { date, day: value } of days) {
    const time = date.getTime();
    if (time < startTime || time > todayTime || !value?.habits.length) continue;
    const ym = `${date.getFullYear()}-${date.getMonth()}`;
    let doneToday: Set<string> | undefined;
    for (const habit of value.habits) {
      habitSet.add(habit.label);
      if (habit.done) {
        if (!doneToday) doneToday = new Set();
        if (!doneToday.has(habit.label)) {
          doneToday.add(habit.label);
          const key = `${habit.label}\0${ym}`;
          habitCounts.set(key, (habitCounts.get(key) ?? 0) + 1);
        }
      }
    }
  }
  return { habitNames: [...habitSet], habitCounts };
}

export function HabitGrid({ months, habitNames, counts, today }: {
  months: Date[]; habitNames: string[]; counts: ReadonlyMap<string, number>; today: Date;
}) {
  return <div className="habits-scroll"><div className="habit-months"><span />{months.map((month) => <span key={month.getTime()} title={formatDate(month, 'MMMM YYYY')}>{formatDate(month, 'MMM')}</span>)}{habitNames.map((name, i) => <HabitRow key={name} name={name} color={habitColor(i)} months={months} counts={counts} today={today} />)}</div></div>;
}

function HabitRow({ name, color, months, counts, today }: { name: string; color: string; months: Date[]; counts: ReadonlyMap<string, number>; today: Date }) {
  return <><span className="habit-name">{name}</span>{months.map((month) => {
    const end = addMonths(month, 1);
    const total = end > today ? today.getDate() : addDays(end, -1).getDate();
    const count = counts.get(`${name}\0${month.getFullYear()}-${month.getMonth()}`) ?? 0;
    const percent = count / total * 100;
    const label = `${name} · ${formatDate(month, 'MMMM YYYY')}: ${count}/${total} days (${Math.round(percent)}%)`;
    return <span key={month.getTime()} className="habit-fill" role="img" aria-label={label} title={label}><i style={{ width: `${percent}%`, background: color }} /></span>;
  })}</>;
}
