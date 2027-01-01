import { useMemo, useState } from 'react';
import { formatDate } from '../../lib/dates';
import { formatMinutes } from '../../lib/day';
import { averages, sphereXp } from '../../lib/home';
import { metricMean } from '../../lib/metricStatus';
import type { QuestEntry } from '../../lib/quests';
import type { RewardSettings } from '../../lib/rewardRules';
import type { DayEntry, Rollup } from '../../lib/rollup';
import type { ReviewMonth } from '../../lib/yearReview';
import { useTaskColor } from '../CategoryColors';
import { Donut } from '../periodic/charts';
import { openClicks } from '../workspace/clicks';

const number = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const measures = [
  { label: 'Focus time', value: (data: Rollup) => data.totals.logged, format: formatMinutes },
  { label: 'Tasks done', value: (data: Rollup) => data.totals.tasksDone, format: number },
  { label: 'Daily XP', value: (data: Rollup) => data.totals.xp, format: number },
  { label: 'Days written', value: (data: Rollup) => data.noted, format: number },
];

export function AnnualChart({ total, months, best, onMonth }: {
  total: Rollup; months: ReviewMonth[]; best: number; onMonth: (row: ReviewMonth, newTab: boolean) => void;
}) {
  const [index, setIndex] = useState(0);
  const [pointed, setPointed] = useState<number>();
  const measure = measures[index]!;
  const values = months.map(row => measure.value(row.total));
  const high = Math.max(...values);
  const inspected = pointed ?? values.indexOf(high);
  const row = months[inspected]!;
  return <section className="year-chart glass" aria-label="Monthly trends">
    <div className="year-totals" role="group" aria-label="Chart measure">
      {measures.map((item, i) => <button type="button" key={item.label} aria-pressed={i === index} onClick={() => setIndex(i)}>
        <span>{item.label}</span><strong>{item.format(item.value(total))}</strong>
      </button>)}
    </div>
    <div className="year-bars" role="group" aria-label={`${measure.label} by month`}
      onMouseLeave={() => setPointed(undefined)} onBlur={() => setPointed(undefined)}>
      {months.map((row, i) => {
        const value = values[i]!;
        const label = `${formatDate(row.month, 'MMMM')} · ${row.total.noted ? measure.format(value) : 'No daily notes'}`;
        return <button type="button" key={i} aria-label={`${label} · Go to summary`}
          onMouseEnter={() => setPointed(i)} onFocus={() => setPointed(i)}
          className={value && value === high ? 'year-peak' : undefined} {...openClicks(newTab => onMonth(row, newTab))}>
          <span className="year-bar-track">
            {value > 0 && <i style={{ height: `${100 * value / high}%` }} />}
          </span>
          <span>{formatDate(row.month, 'MMM')}</span>
        </button>;
      })}
    </div>
    <div className="year-chart-foot">
      <span>{pointed !== undefined || high > 0 ? <>
        {pointed === undefined ? 'Peak month' : measure.label}
        <b>{formatDate(row.month, 'MMMM')} · {row.total.noted ? measure.format(values[inspected]!) : 'No daily notes'}</b>
      </> : `No ${measure.label.toLowerCase()} recorded`}</span>
      <span>Longest active streak <b>{best} {best === 1 ? 'day' : 'days'}</b></span>
    </div>
  </section>;
}

export function AnnualBreakdown({ total, months, scales }: { total: Rollup; months: ReviewMonth[]; scales: Record<string, number> }) {
  const taskColor = useTaskColor();
  const metrics = averages(total.days, scales).filter(item => item.count);
  const categories = total.byCategory.filter(([, value]) => value > 0);
  return <div id="year-statistics" className="year-split" tabIndex={-1}>
    <section className="year-panel glass">
      <div className="year-panel-head"><h2>Time by category</h2></div>
      {!categories.length ? <p className="year-muted">No focus time logged.</p> : <div className="year-mix">
        <Donut size={144} width={14} parts={categories.map(([meta, value]) => ({
          color: taskColor(meta.name), value, label: `${meta.name}: ${formatMinutes(value)}`,
        }))} center={<><strong>{total.totals.logged < 60 ? formatMinutes(total.totals.logged) : `${Math.round(total.totals.logged / 60).toLocaleString('en-US')}h`}</strong><small>focused</small></>} />
        <ul className="year-list" aria-label="Time by category" tabIndex={0}>
          {categories.map(([meta, value]) => <li key={meta.name}>
            <i style={{ background: taskColor(meta.name) }} /><span title={meta.name}>{meta.name}</span>
            <b>{formatMinutes(value)}</b>
          </li>)}
        </ul>
      </div>}
    </section>
    <section className="year-panel glass">
      <div className="year-panel-head"><h2>Daily averages</h2><span>Jan – Dec</span></div>
      {!metrics.length ? <p className="year-muted">No check-ins recorded.</p> : <div className="year-means">
        {metrics.map(metric => <div key={metric.key} className="year-mean" data-average={metric.key}>
          <span>{metric.label}</span>
          <b style={{ color: metric.color }} title={`${metric.count} daily entries`}>{number(metric.value!)}{metric.unit}</b>
          <div className="year-strips">{months.map(row => {
            const value = metricMean(row.total.days, metric.key);
            const label = `${formatDate(row.month, 'MMM')} · ${value === undefined ? 'No data' : number(value) + metric.unit}`;
            return <span key={row.month.getTime()} title={label} role="img" aria-label={label}>
              {value !== undefined && <i style={{ height: `${Math.min(100, 100 * value / metric.scale)}%` }} />}
            </span>;
          })}</div>
        </div>)}
      </div>}
    </section>
  </div>;
}

export function AnnualProgress({ days, completed, rewards, onOpen }: {
  days: DayEntry[]; completed: QuestEntry[]; rewards?: RewardSettings; onOpen: (path: string, newTab: boolean) => void;
}) {
  const areas = useMemo(() => sphereXp(days, undefined, rewards).filter(area => area.xp > 0).sort((a, b) => b.xp - a.xp), [days, rewards]);
  if (!areas.length && !completed.length) return null;
  return <div className="year-split">
    {areas.length > 0 && <section className="year-panel glass">
      <div className="year-panel-head"><h2>Life areas</h2><span>Daily XP</span></div>
      <ul className="year-areas">{areas.map(area => <li key={area.name}>
        <span title={area.name}>{area.name}</span>
        <span><i style={{ width: `${area.xp / areas[0]!.xp * 100}%`, background: area.color }} /></span>
        <b>{number(area.xp)}</b>
      </li>)}</ul>
    </section>}
    {completed.length > 0 && <section className="year-panel glass">
      <div className="year-panel-head"><h2>Completed quests</h2><span>{completed.length}</span></div>
      <ul className="year-quests">{completed.map(({ quest, period }) => <li key={`${quest.path}:${quest.line}`}>
        <button type="button" {...openClicks(newTab => onOpen(quest.path, newTab))}>
          <span>{quest.title}</span><small>{quest.doneOn ?? (period && formatDate(period.from, 'MMMM'))}</small>
        </button>
      </li>)}</ul>
    </section>}
  </div>;
}
