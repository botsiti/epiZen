import { useTaskColor } from '../CategoryColors';
import { usePluginDisplay } from '../workspace/PluginDisplay';
import { useMemo, useState } from 'react';
import { sphereXp } from '../../lib/home';
import type { RewardSettings } from '../../lib/rewardRules';
import { habitColor } from '../../lib/categories';
import { formatMinutes } from '../../lib/day';
import { addDays, addMonths, day, formatDate, startOfMonth, startOfWeek } from '../../lib/dates';
import { earned, penalty, questsIn, questXp, type Quest, type QuestChange, type QuestEntry } from '../../lib/quests';
import { rollup, type DayEntry } from '../../lib/rollup';
import type { PomodoroRecord } from '../../lib/timer';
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
  const monthDays = days?.filter(({ date }) => date >= month && date < addMonths(month, 1));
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
  pomodoroHistory,
  vault,
}: {
  showQuestXp?: boolean;
  rewards?: RewardSettings;
  days: DayEntry[];
  dayOf: (date: Date) => DayEntry;
  today: Date;
  showHabits: boolean;
  pomodoroHistory?: readonly PomodoroRecord[];
  vault?: string;
}) {
  const display = usePluginDisplay('statistics');
  const taskColor = useTaskColor();
  const [focusView, setFocusView] = useState<'Focus time' | 'Pomodoro'>('Focus time');
  const [period, setPeriod] = useState(today);
  const [range, setRange] = useState<Range>(display.defaultView as Range);
  const start = range === 'Weekly' ? startOfWeek(period) : range === 'Monthly' ? startOfMonth(period) : day(period.getFullYear(), 0, 1);
  const end = range === 'Weekly' ? addDays(start, 7) : range === 'Monthly' ? addMonths(start, 1) : day(start.getFullYear() + 1, 0, 1);
  const summary = rollup(days.filter(({ date }) => date >= start && date < end));
  const months = Array.from({ length: 12 }, (_, i) => addMonths(startOfMonth(today), i - 11));
  const habitNames = [...new Set(days.filter(({ date }) => date >= months[0]! && date <= today).flatMap(({ day: value }) => value?.habits.map((habit) => habit.label) ?? []))];
  const changePeriod = (step: number) => setPeriod(range === 'Weekly' ? addDays(period, step * 7) : addMonths(period, step * (range === 'Monthly' ? 1 : 12)));
  const periodLabel = range === 'Weekly' ? `${formatDate(start, 'MMM D')} – ${formatDate(addDays(end, -1), 'MMM D, YYYY')}` : formatDate(start, range === 'Monthly' ? 'MMMM YYYY' : 'YYYY');
  return <div className="periodic-frame insights" data-testid="statistics-page">
    <header className="insights-header"><h1>Statistics</h1></header>
    {display.sections.activity && <FocusActivity dayOf={dayOf} today={today} />}
    <section className="card glass insight-card"><div className="insight-card-head"><h2>Focus time by category</h2>
      <div className="insight-range" role="group" aria-label="Statistics view">
        {(['Focus time', 'Pomodoro'] as const).map((view) => <button key={view} className={focusView === view ? 'chip-filter is-on' : 'chip-filter'} aria-pressed={focusView === view} onClick={() => setFocusView(view)}>{view}</button>)}
      </div>
    </div>
    {focusView === 'Pomodoro' ? <PomodoroStats embedded days={days} history={pomodoroHistory} today={today} vault={vault} /> : <>
      <div className="insight-controls">
      <div className="insight-range" role="group" aria-label="Focus period">{(['Weekly', 'Monthly', 'Yearly'] as const).map((item) => <button key={item} className={range === item ? 'chip-filter is-on' : 'chip-filter'} aria-pressed={range === item} onClick={() => setRange(item)}>{item}</button>)}</div>
      <div className="insight-period"><button className="shelf-all" onClick={() => changePeriod(-1)} aria-label="Previous focus period">←</button><strong>{periodLabel}</strong><button className="shelf-all" onClick={() => changePeriod(1)} aria-label="Next focus period">→</button></div>
      </div>
      <div className="focus-analysis"><Donut parts={summary.byCategory.map(([meta, value]) => ({ color: taskColor(meta.name), value, label: `${meta.name}: ${formatMinutes(value)}` }))} center={<><strong>{formatMinutes(summary.totals.logged)}</strong><span>Focus time</span></>} /><div className="focus-breakdown">{summary.byCategory.length === 0 ? <p className="empty-line">No time logged in this period.</p> : summary.byCategory.map(([meta, value]) => <div className="focus-category" key={meta.name}><span style={{ color: taskColor(meta.name) }}>{meta.name}</span><span className="focus-track"><i style={{ width: `${summary.totals.logged ? value / summary.totals.logged * 100 : 0}%`, background: taskColor(meta.name) }} /></span><small>{Math.round(value / summary.totals.logged * 100)}% · {formatMinutes(value)}</small></div>)}</div></div>
      <div className="insight-totals"><div><span>Hours</span><strong>{(summary.totals.logged / 60).toFixed(1)}</strong></div><div><span>Tasks</span><strong>{summary.totals.tasks}</strong></div><div><span>Top category</span><strong>{summary.byCategory[0]?.[0].name ?? '—'}</strong></div></div>
      {showQuestXp && <TaskSphereCredits days={summary.days} rewards={rewards} />}
    </>}
    </section>
    {showHabits && display.sections.habits && <section className="card glass insight-card"><h2>Habits</h2><p className="insight-subtitle">Completed days out of days elapsed · last 12 months</p>{habitNames.length === 0 ? <p className="empty-line">No habits recorded yet.</p> : <div className="habits-scroll"><div className="habit-months"><span />{months.map((month) => <span key={month.getTime()} title={formatDate(month, 'MMMM YYYY')}>{formatDate(month, 'MMM')}</span>)}{habitNames.map((name, i) => <HabitRow key={name} name={name} color={habitColor(i)} months={months} days={days} today={today} />)}</div></div>}</section>}
  </div>;
}

function HabitRow({ name, color, months, days, today }: { name: string; color: string; months: Date[]; days: DayEntry[]; today: Date }) {
  return <><span className="habit-name">{name}</span>{months.map((month) => {
    const end = addMonths(month, 1);
    const total = end > today ? today.getDate() : addDays(end, -1).getDate();
    const count = days.filter(({ date, day: value }) => date >= month && date < end && date <= today && value?.habits.some((habit) => habit.label === name && habit.done)).length;
    const percent = count / total * 100;
    const label = `${name} · ${formatDate(month, 'MMMM YYYY')}: ${count}/${total} days (${Math.round(percent)}%)`;
    return <span key={month.getTime()} className="habit-fill" role="img" aria-label={label} title={label}><i style={{ width: `${percent}%`, background: color }} /></span>;
  })}</>;
}
