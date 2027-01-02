import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { formatDate } from '../../lib/dates';
import { formatMinutes } from '../../lib/day';
import { averages, sphereXp, type Average } from '../../lib/home';
import { metricMean, metricStatus } from '../../lib/metricStatus';
import type { QuestEntry } from '../../lib/quests';
import type { RewardSettings } from '../../lib/rewardRules';
import type { DayEntry, Rollup } from '../../lib/rollup';
import type { ReviewMonth } from '../../lib/yearReview';
import { useTaskColor } from '../CategoryColors';
import { Layer } from '../Layer';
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

const share = new Intl.NumberFormat('en-US', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 });

function YearFocus({ total, year }: { total: Rollup; year: number }) {
  const taskColor = useTaskColor();
  const [expanded, setExpanded] = useState(false);
  const [pointed, setPointed] = useState<number>();
  const more = useRef<HTMLButtonElement>(null);
  const minutes = total.totals.logged;
  const categories = total.byCategory.filter(([, value]) => value > 0).map(([meta, value]) => ({
    name: meta.name, color: taskColor(meta.name), value, duration: formatMinutes(value),
    percent: share.format(value / minutes),
  }));
  const active = pointed === undefined ? undefined : categories[pointed];
  return <section className="year-panel year-focus glass">
    <div className="year-panel-head"><h2>Time by category</h2>
      {categories.length > 0 && <button type="button" ref={more} className="shelf-all year-more-focus"
        aria-haspopup="dialog" onClick={() => setExpanded(true)}>View more <span aria-hidden="true">→</span></button>}
    </div>
    {!categories.length ? <p className="year-muted">No focus time logged.</p> : <div className="year-mix">
      <Donut size={146} width={14} parts={categories.map(({ color, value, name, duration, percent }) => ({
        color, value, label: `${name} ${duration} · ${percent}`,
      }))} center={<>
        <strong>{active ? active.percent : formatMinutes(minutes)}</strong>
        <small>{active?.name ?? 'focused'}</small>
      </>} />
      <ol className="year-list" aria-label="Top focus categories" onMouseLeave={() => setPointed(undefined)}>
        {categories.slice(0, 5).map(({ name, color, value, duration, percent }, index) =>
          <li key={name} onMouseEnter={() => setPointed(index)} title={`${name} · ${duration} · ${percent}`}>
            <span>{name}</span><b>{duration}</b>
            <span className="year-track" aria-hidden="true"><i style={{ background: color, width: `${100 * value / categories[0]!.value}%` }} /></span>
          </li>)}
      </ol>
    </div>}
    {expanded && categories.length > 0 && <FocusRanking year={year} minutes={minutes} categories={categories}
      onClose={() => { setExpanded(false); more.current?.focus({ preventScroll: true }); }} />}
  </section>;
}

function FocusRanking({ categories, year, minutes, onClose }: {
  categories: { name: string; color: string; value: number; duration: string; percent: string }[];
  year: number; minutes: number; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  useEffect(() => {
    const node = dialog.current;
    if (node?.showModal) node.showModal();
    else node?.setAttribute('open', '');
    return () => node?.close?.();
  }, []);
  const close = () => { dialog.current?.close?.(); onClose(); };
  return <Layer><dialog ref={dialog} className="year-ranking" aria-modal="true" aria-labelledby={title}
    onCancel={event => { event.preventDefault(); close(); }}
    onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="year-ranking-body">
      <header>
        <div><h2 id={title}>Focus ranking</h2><p>{year} · {formatMinutes(minutes)} focused · {categories.length} {categories.length === 1 ? 'category' : 'categories'}</p></div>
        <button type="button" aria-label="Close focus ranking" onClick={close}>×</button>
      </header>
      <ol className="year-ranking-list" aria-label="All focus categories" tabIndex={0}>
        {categories.map(({ name, color, value, duration, percent }) =>
          <li key={name}>
            <span>{name}</span><b>{duration}</b><span className="year-share">{percent}</span>
            <span className="year-track" aria-hidden="true"><i style={{ background: color, width: `${100 * value / categories[0]!.value}%` }} /></span>
          </li>)}
      </ol>
    </div>
  </dialog></Layer>;
}

const bands = { red: 'Poor', yellow: 'Okay', green: 'Good', empty: 'No data' };
function AverageCell({ metric, value, period, annual = false }: {
  metric: Average; value?: number; period: string; annual?: boolean;
}) {
  const status = metricStatus(metric.key, value, metric.scale);
  const missing = value === undefined || status === 'empty';
  const unit = metric.unit || ` / ${metric.scale}`;
  const label = `${period} · ${metric.label} · ${missing ? bands.empty : number(value) + unit + ' · ' + bands[status]}`;
  const text = missing ? '—' : annual ? number(value) + metric.unit : value.toFixed(1);
  return <td data-status={missing ? undefined : status} title={annual ? `${label} · ${metric.count} daily entries` : label} aria-label={label}
    style={{ '--band': `var(--metric-${status})` } as CSSProperties}>
    {annual ? <b>{text}</b> : text}
  </td>;
}

export function AnnualBreakdown({ total, months, scales }: { total: Rollup; months: ReviewMonth[]; scales: Record<string, number> }) {
  const metrics = averages(total.days, scales);
  return <div id="year-statistics" className="year-split year-statistics" tabIndex={-1}>
    <YearFocus total={total} year={months[0]!.month.getFullYear()} />
    <section className="year-panel glass">
      <div className="year-panel-head"><h2>Daily averages</h2>
        <div className="year-key">{(['red', 'yellow', 'green'] as const).map(status =>
          <span key={status}><i style={{ background: `var(--metric-${status})` }} />{bands[status]}</span>)}</div>
      </div>
      {!metrics.some(metric => metric.count) ? <p className="year-muted">No check-ins recorded.</p> :
        <div className="year-averages" tabIndex={0} role="region" aria-label="Daily averages by month">
          <table>
            <thead><tr><th scope="col" aria-label="Measure" /><th scope="col">Avg</th>
              {months.map(({ month }) => <th key={month.getTime()} scope="col">{formatDate(month, 'MMM')}</th>)}
            </tr></thead>
            <tbody>{metrics.map(metric => <tr key={metric.key} data-average={metric.key}>
              <th scope="row">{metric.label}</th>
              <AverageCell metric={metric} value={metric.value} period="Year average" annual />
              {months.map(({ month, total }) => <AverageCell key={month.getTime()} metric={metric}
                value={metricMean(total.days, metric.key)} period={formatDate(month, 'MMMM')} />)}
            </tr>)}</tbody>
          </table>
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
