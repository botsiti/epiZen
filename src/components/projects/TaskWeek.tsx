import { useState } from 'react';
import { addDays, formatDate } from '../../lib/dates';
import { dayValue, readDay } from '../../lib/datePicker';
import { taskWeek, type TaskEntry, type TaskFilter } from '../../lib/projectTasks';
import { Tool } from './ProjectUI';

/** This is a view of private dates. It never writes to the vault or to a calendar. */
export function TaskWeek({ entries, today, view, change, dragging, drop }: {
  entries: TaskEntry[];
  today: Date;
  view: TaskFilter;
  change: (filter: Partial<TaskFilter>) => void;
  dragging?: TaskEntry;
  drop: (entry: TaskEntry, date: string) => void;
}) {
  const { first, label, days } = taskWeek(entries, today, view);
  const [hover, setHover] = useState('');
  const now = dayValue(today);
  const step = (delta: number) => {
    const active = readDay(view.selected);
    change({ week: dayValue(addDays(first, delta)), selected: active && dayValue(addDays(active, delta)) });
  };
  return <section className="biz-week" aria-label="Task calendar">
    <div className="biz-week-heading">
      <h2>{label}</h2>
      <button className="biz-week-all" type="button" aria-pressed={!view.selected} onClick={() => change({ selected: undefined })}>All dates</button>
      <Tool name="back" label="Previous week" onClick={() => step(-7)} disabled={first.getFullYear() < 1000}/>
      <button className="biz-week-today" type="button" onClick={() => change({ selected: now, week: undefined })}>Today</button>
      <Tool name="forward" label="Next week" onClick={() => step(7)} disabled={days[6]!.date.getFullYear() >= 9999}/>
    </div>
    <div className="biz-week-days">
      {days.map(({ date, iso, count }) => {
        const description = count + (count === 1 ? ' task' : ' tasks') + (view.completed ? ' completed' : ' due');
        const selected = view.selected === iso;
        return <button key={iso} type="button" data-day={iso} aria-pressed={selected}
          data-drop={dragging && hover === iso} aria-current={iso === now ? 'date' : undefined}
          disabled={date.getFullYear() < 1000 || date.getFullYear() > 9999}
          aria-label={formatDate(date, 'dddd D MMMM YYYY') + ', ' + description}
          onClick={() => change({ selected: selected ? undefined : iso, week: dayValue(first) })}
          onDragOver={event => {
            if (!dragging) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            if (hover !== iso) setHover(iso);
          }}
          onDragLeave={() => setHover('')}
          onDrop={event => {
            if (!dragging) return;
            event.preventDefault(); setHover('');
            drop(dragging, iso);
          }}>
          <span>{formatDate(date, 'ddd')}</span>
          <strong>{date.getDate()}</strong>
          <small>{count ? count + (view.completed ? ' done' : ' due') : '—'}</small>
        </button>;
      })}
    </div>
  </section>;
}
