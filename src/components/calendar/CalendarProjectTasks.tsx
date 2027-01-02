import { useMemo } from 'react';
import { projectTasks, updateTask, type TaskEntry } from '../../lib/projectTasks';
import { projectInk } from '../projects/projectInk';
import { Symbol } from '../projects/Symbol';
import type { CalendarBusiness } from './calendarBusiness';

export function CalendarProjectStatus({ business }: { business: CalendarBusiness }) {
  if (business.error) return <p className="note-warning cal-project-status" role="alert">
    {business.error}
    <button type="button" className="quiet-chip" disabled={business.busy || business.loading} onClick={() => void business.reload()}>Refresh projects</button>
  </p>;
  return business.loading && !business.projects.length ? <p className="note-warning cal-project-status" role="status">Loading projects…</p> : null;
}

/** Project dates are already civil days. Keep them out of the timed plans and all-day event counts. */
export function CalendarProjectTasks({ business, columns, onEdit }: {
  business: CalendarBusiness;
  columns: readonly { key: string }[];
  onEdit: (entry: TaskEntry) => void;
}) {
  const byDay = useMemo(() => {
    const days = new Map<string, TaskEntry[]>();
    for (const entry of projectTasks(business.projects)) {
      const { due } = entry.task;
      if (!due) continue;
      const list = days.get(due) ?? [];
      list.push(entry);
      days.set(due, list);
    }
    return days;
  }, [business.projects]);
  if (!columns.some(col => byDay.has(col.key))) return null;
  const disabled = business.busy || business.loading;
  return <section className="cal-allday cal-projects" aria-label="Private project tasks">
    <span className="cal-allday-label" title="Private project tasks">Projects</span>
    <div className="cal-allday-events">{columns.map(({ key }) =>
      <div key={key} className="cal-project-day" data-date={key}>
        {byDay.get(key)?.map(entry => {
          const { project, task } = entry;
          const name = project.details.name;
          return <div key={project.id + '/' + task.id} className="cal-project-task" data-completed={task.done} style={{ color: projectInk(project.id) }}>
            <button type="button" className="cal-project-check" disabled={disabled}
              aria-label={(task.done ? 'Reopen ' : 'Complete ') + task.title}
              onClick={() => void business.change(updateTask(entry, { done: !task.done }))}>
              <span>{task.done && <Symbol name="check" size={12}/>}</span>
            </button>
            <button type="button" className="cal-project-title" disabled={disabled}
              aria-label={'Edit ' + task.title} title={task.title} onClick={() => onEdit(entry)}>{task.title}</button>
            <button type="button" className="cal-project-name" disabled={disabled}
              aria-label={'Open ' + name + ' in Business'} title={'Open ' + name + ' in Business'}
              onClick={() => business.openProject(project.id, task.done)}>{name}</button>
          </div>;
        })}
      </div>
    )}</div>
  </section>;
}
