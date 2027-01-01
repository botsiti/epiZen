import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { addDays, day, formatDate } from '../../lib/dates';
import { formatMinutes } from '../../lib/day';
import type { DayEntry } from '../../lib/rollup';
import { openClicks } from '../workspace/clicks';
import { useTaskColor } from '../CategoryColors';

const LEVELS = [
  { minimum: 0, label: '0m' }, { minimum: 1, label: '<1h' }, { minimum: 60, label: '1–3h' },
  { minimum: 180, label: '3–5h' }, { minimum: 300, label: '5h+' },
] as const;

type OpenNote = (path: string, newTab: boolean) => void;

function DayDetail({ entry, onOpenNote }: { entry: DayEntry; onOpenNote?: OpenNote }) {
  const taskColor = useTaskColor();
  const { date, day, scheduledOnly, path } = entry;
  const tasks = day?.tasks ?? [];
  const categories = day?.byCategory ?? [];
  return <div className="activity-detail" data-testid="activity-detail">
    <div className="activity-summary">
      <div className="activity-day">
        <span>{formatDate(date, 'dddd · YYYY')}</span>
        <h3>{formatDate(date, 'MMMM D')}</h3>
      </div>
      <div className="activity-amount"><strong>{formatMinutes(day?.totals.logged ?? 0)}</strong><span>focused</span></div>
      {categories.length > 0 && <div className="activity-mix" aria-label="Focus time by category" role="group" tabIndex={0}>
        <div className="activity-stack" aria-hidden="true">{categories.map(([meta, minutes]) =>
          <i key={meta.name} style={{ flexGrow: minutes, background: taskColor(meta.name) }} />)}</div>
        <div className="activity-categories">{categories.map(([meta, minutes]) =>
          <span key={meta.name}><i style={{ background: taskColor(meta.name) }} />{meta.name} <b>{formatMinutes(minutes)}</b></span>)}</div>
      </div>}
    </div>
    <div className="activity-records">
      <div className="activity-records-heading">
        <strong>{tasks.length} {tasks.length === 1 ? 'task' : 'tasks'}</strong>
        {path && onOpenNote
          ? <button type="button" className="year-day-link" {...openClicks(newTab => onOpenNote(path, newTab))}>Open day →</button>
          : tasks.length > 0 && <span>Logged</span>}
      </div>
      <div key={date.getTime()} className="activity-detail-scroll" role="region" aria-label="Selected day details" tabIndex={0}>
        {tasks.length ? <ul>{tasks.map((task) => <li key={task.line}>
          <span className="activity-task-category" style={{ '--task-color': taskColor(task.category?.name) } as CSSProperties}>{task.category?.name ?? 'Other'}</span>
          <span className="activity-task-label">{task.label || 'Untitled task'}</span>
          <small>{formatMinutes(task.minutes ?? 0)}</small>
        </li>)}</ul> : <p className="activity-empty">{day && !scheduledOnly ? 'No tasks recorded for this day.' : 'No daily note for this day.'}</p>}
      </div>
    </div>
  </div>;
}

/** Compare the same seven-day window with the one immediately before it.
 * A missing daily note adds no recorded time. */
function RecentFocus({ days, onSelect, active }: {
  days: DayEntry[]; onSelect: (day: number) => void; active: number;
}) {
  const recent = days.slice(-7);
  const minutes = (entry: DayEntry) => entry.day?.totals.logged ?? 0;
  const total = (week: DayEntry[]) => week.reduce((n, entry) => n + minutes(entry), 0);
  const now = total(recent);
  const previous = total(days.slice(-14, -7));
  const delta = Math.abs(now - previous);
  const peak = Math.max(1, ...recent.map(minutes));
  return <div className="recent-focus">
    <div>
      <span>Last 7 days</span>
      <strong>{formatMinutes(now)} <small>focused</small></strong>
      <span>{!now && !previous ? 'No time logged in the last 14 days' : !delta ? 'Same as the previous 7 days'
        : formatMinutes(delta) + (now > previous ? ' more' : ' less') + ' than the previous 7 days'}</span>
    </div>
    <div className="recent-bars" role="group" aria-label="Last 7 days of focus">
      {recent.map(entry => {
        const key = entry.date.getTime();
        const label = formatDate(entry.date, 'MMM D') + ' · ' + formatMinutes(minutes(entry));
        return <button type="button" key={key} title={label} aria-label={label} aria-pressed={active === key}
          onClick={() => onSelect(key)} onFocus={() => onSelect(key)} onMouseEnter={() => onSelect(key)}>
          <span><i style={{ height: minutes(entry) / peak * 100 + '%' }} /></span>
          {formatDate(entry.date, 'ddd')}
        </button>;
      })}
    </div>
  </div>;
}

interface ActivityDay {
  key: number;
  iso: string;
  index: number;
  entry: DayEntry;
  column: number;
  row: number;
  level: number;
  label: string;
  month?: string;
}

// Keep the 52-week grid mounted while the selected day changes. Only the
// previously active and newly active week need new buttons and handlers.
const ActivityWeek = memo(function ActivityWeek({ days, selected, onSelect, navigate }: {
  days: ActivityDay[];
  selected?: number;
  onSelect: (date: number) => void;
  navigate: (event: KeyboardEvent<HTMLButtonElement>, index: number) => void;
}) {
  return days.map(day => <button type="button" key={day.key} className="activity-dot"
    style={{ gridColumn: day.column, gridRow: day.row }} data-date={day.iso} data-level={day.level}
    aria-label={day.label} aria-pressed={day.key === selected} tabIndex={day.key === selected ? 0 : -1}
    onMouseEnter={() => onSelect(day.key)} onFocus={() => onSelect(day.key)} onClick={() => onSelect(day.key)}
    onKeyDown={(event) => navigate(event, day.index)}><span aria-hidden="true" /></button>);
});

/** Keep the grid and other statistics stationary while inspecting a day. */
export function FocusActivity({ dayOf, today, year, onOpenNote }: {
  dayOf: (date: Date) => DayEntry;
  today: Date;
  year?: number;
  onOpenNote?: OpenNote;
}) {
  const [selected, setSelected] = useState<number>();
  const grid = useRef<HTMLDivElement>(null);
  const { days, weeks, labels } = useMemo(() => {
    const first = year === undefined ? addDays(today, -363) : day(year, 0, 1);
    const length = year === undefined ? 364 : day(year, 1, 29).getMonth() === 1 ? 366 : 365;
    const offset = (first.getDay() + 6) % 7; // Monday occupies the first row.
    const columns = Math.ceil((length + offset) / 7);
    const days = Array.from({ length }, (_, index) => {
      const date = addDays(first, index);
      const entry = dayOf(date);
      const minutes = entry.day?.totals.logged ?? 0;
      const column = Math.floor((offset + index) / 7) + 1;
      // A partial edge month only gets a label when there is space for all three letters.
      const startsMonth = date.getDate() === 1 || (index === 0 && date.getDate() < 20);
      return {
        index, entry, key: date.getTime(), iso: formatDate(date, 'YYYY-MM-DD'),
        label: `${formatDate(date, 'MMM D, YYYY')}: ${formatMinutes(minutes)}`,
        level: LEVELS.findLastIndex(({ minimum }) => minutes >= minimum),
        column, row: (offset + index) % 7 + 2,
        month: startsMonth && column < columns ? formatDate(date, 'MMM') : undefined,
      };
    });
    const weeks = Array.from({ length: columns }, (): ActivityDay[] => []);
    for (const day of days) weeks[day.column - 1]!.push(day);
    return { days, weeks, labels: days.filter(day => day.month) };
  }, [dayOf, today, year]);

  const latest = year === undefined ? undefined : days.findLast(({ entry }) => entry.day && !entry.scheduledOnly);
  const active = days.find(({ key }) => key === selected) ?? latest ?? days[days.length - 1]!;
  useLayoutEffect(() => {
    if (grid.current) grid.current.scrollLeft = year === undefined ? grid.current.scrollWidth : 0;
  }, [year]);

  const navigate = useCallback((event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next: number;
    switch (event.key) {
      case 'ArrowUp': next = index - 1; break;
      case 'ArrowDown': next = index + 1; break;
      case 'ArrowLeft': next = index - 7; break;
      case 'ArrowRight': next = index + 7; break;
      case 'Home': next = 0; break;
      case 'End': next = days.length - 1; break;
      default: return;
    }
    event.preventDefault();
    const day = days[Math.max(0, Math.min(days.length - 1, next))]!;
    grid.current?.querySelector<HTMLButtonElement>(`[data-date="${day.iso}"]`)?.focus();
  }, [days]);

  return <section className="card glass insight-card focus-activity" id={year ? 'year-activity' : undefined} tabIndex={year ? -1 : undefined} aria-labelledby="focus-activity-title">
    {year === undefined && <RecentFocus days={days.slice(-14).map(d => d.entry)} onSelect={setSelected} active={active.key} />}
    <header className="activity-heading"><h2 id="focus-activity-title">Focus activity</h2><span>{year ?? 'Last 52 weeks'}</span></header>
    <div className="activity-chart">
      <div className="activity-weekdays" aria-hidden="true"><span>Mon</span><span>Wed</span><span>Fri</span><span>Sun</span></div>
      <div ref={grid} className="activity-grid" role="group" aria-label={year === undefined ? 'Focus activity over the last 52 weeks' : `Focus activity in ${year}`}>
        <div className="activity-days" style={{ '--weeks': weeks.length } as CSSProperties}>
          {labels.map((day) =>
            <span key={day.key} className="activity-month" aria-hidden="true" style={{ gridColumn: `${day.column} / span 2` }}>{day.month}</span>)}
          {weeks.map((week, i) => <ActivityWeek key={week[0]!.key} days={week}
            selected={active.column === i + 1 ? active.key : undefined} onSelect={setSelected} navigate={navigate} />)}
        </div>
      </div>
    </div>
    <div className="activity-legend" role="group" aria-label="Daily focus hours">
      {LEVELS.map(({ label }, level) => <span key={label}><i aria-hidden="true" data-level={level} />{label}</span>)}
    </div>
    <DayDetail entry={active.entry} onOpenNote={onOpenNote} />
  </section>;
}
