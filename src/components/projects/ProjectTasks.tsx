import { useId, useMemo, useState } from 'react';
import { addDays, formatDate } from '../../lib/dates';
import { dayValue, readDay } from '../../lib/datePicker';
import type { Project, ProjectTask } from '../../lib/projects';
import { dueLabel, groupTasks, projectTasks, updateTask, type TaskEntry, type TaskFilter } from '../../lib/projectTasks';
import { DateField } from '../DateField';
import { Select } from '../Select';
import { DraftReview, Search, Sheet } from './ProjectUI';
import type { Mutate } from './ProjectSheets';
import { useProjectForm, type RefreshCatalog } from './useProjectForm';
import { Symbol } from './Symbol';
import { TaskWeek } from './TaskWeek';
import './projectTasks.css';

export type TaskDialog = { type: 'task'; project?: Project; task?: ProjectTask; initialDay?: string; initialTitle?: string };
export interface TaskFilters {
  filter: TaskFilter;
  updateFilter: (filter: Partial<TaskFilter>) => void;
}
export interface TaskActions {
  today: Date;
  busy: boolean;
  save: Mutate;
  editTask: (dialog: TaskDialog) => void;
}

export function TaskSheet({ projects, project, task, initialDay, initialTitle, today, busy, error, close, save, refresh }: {
  projects: Project[]; project?: Project; task?: ProjectTask; initialDay?: string; initialTitle?: string;
  close: () => void; error?: string; refresh: RefreshCatalog;
} & Omit<TaskActions, 'editTask'>) {
  const [owner, setOwner] = useState(project?.id ?? projects[0]?.id ?? '');
  const initial = { name: task?.title ?? initialTitle ?? '', due: task?.due ?? initialDay ?? '', done: task?.done ?? false };
  const form = useProjectForm({ initial, error, refresh, labels: { name: 'Task', due: 'Due date', done: 'Completed' },
    read: catalog => {
      const live = catalog.projects.find(p => p.id === owner);
      if (!live) return undefined;
      if (!task) return initial;
      const existing = live.tasks?.find(t => t.id === task.id);
      return existing && { name: existing.title, due: existing.due ?? '', done: existing.done };
    } });
  const { name, due, done } = form.values;
  const setDue = (value: string) => form.patch({ due: value });
  const [deleting, confirmDelete] = useState(false);
  const title = name.trim();
  const day = due.trim();
  const invalidDate = !!day && (!readDay(day) || day.startsWith('0'));
  const ready = !!title && !!owner && !invalidDate && !busy && !form.blocked;
  const dateId = useId();
  const submit = () => {
    if (ready) void save({ type: 'task', project: owner, task: task?.id, title, due: day || undefined, done }, task ? 'Task updated.' : 'Task added.');
  };
  if (task && deleting && !form.blocked) {
    return <Sheet title="Delete task?" busy={busy} onClose={() => confirmDelete(false)} error={error}
      footer={<>
        <button type="button" className="biz-btn" disabled={busy} onClick={() => confirmDelete(false)}>Keep task</button>
        <button type="button" className="biz-btn is-primary" disabled={busy}
          onClick={() => void save({ type: 'deleteTask', project: owner, task: task.id }, 'Task deleted.').then(ok => { if (!ok) confirmDelete(false); })}>Delete task</button>
      </>}>
      <p className="biz-task-confirm">{task.title}</p>
    </Sheet>;
  }
  return <Sheet title={task ? 'Edit task' : 'New task'} onClose={close} busy={busy}
    error={(form.message || form.conflict || form.review) && <DraftReview {...form} busy={busy}/>}
    footer={<>
      {task && <button type="button" className="biz-link" disabled={busy || form.blocked} onClick={() => confirmDelete(true)}>Delete…</button>}
      <button type="button" className="biz-btn" onClick={close} disabled={busy}>Cancel</button>
      <button type="button" className="biz-btn is-primary" onClick={submit} disabled={!ready}>
        {busy ? 'Saving…' : task ? 'Save changes' : 'Add task'}
      </button>
    </>}>
    <form className="biz-fields" inert={busy} onSubmit={event => { event.preventDefault(); submit(); }}>
      <label>Task<input data-initial-focus="" value={name} onChange={event => form.patch({ name: event.target.value })} type="text"
        maxLength={500} required placeholder="What needs doing?"/></label>
      {project ? <div className="biz-task-owner"><Symbol name={project.details.category}/>{project.details.name}</div>
        : <div className="biz-owner-choice">Project
          <Select aria-label="Project" options={projects.map(p => ({ value: p.id, label: p.details.name }))} value={owner} onChange={setOwner}/>
        </div>}
      <div className="biz-task-day">
        <label htmlFor={dateId}>Due date</label>
        <DateField value={due} onChange={setDue} label="Due date" testId="business-task-date" today={today} adjacentDay="tomorrow"
          inputProps={{ id: dateId, placeholder: 'No date', 'aria-invalid': invalidDate, 'aria-describedby': invalidDate ? dateId + '-error' : undefined }}/>
        <div className="biz-day-options">
          {([['Today', dayValue(today)], ['Tomorrow', dayValue(addDays(today, 1))], ['No date', '']] as const).map(([label, value]) =>
            <button type="button" className="biz-btn" key={label} aria-pressed={day === value} onClick={() => setDue(value)}>{label}</button>)}
        </div>
        {invalidDate && <span id={dateId + '-error'} className="biz-date-error">Use a valid YYYY-MM-DD date or choose No date.</span>}
      </div>
      <p className="biz-caption">Private to this vault. Tasks stay out of shared briefs and AI requests.</p>
    </form>
  </Sheet>;
}

function Rows({ entries, today, busy, editTask, save, openProject, showDay = true, onDrag }: {
  entries: TaskEntry[];
  onDrag?: (entry?: TaskEntry) => void;
  openProject?: (project: Project) => void;
  showDay?: boolean;
} & TaskActions) {
  const [limit, setLimit] = useState(60);
  return <div className="biz-task-list">{entries.slice(0, limit).map(entry => {
    const { task, project } = entry;
    const when = task.due && dueLabel(task.due, today);
    return <div className="biz-task-row" key={project.id + '/' + task.id} data-completed={task.done} data-testid="business-task">
      <button className="biz-check-task" type="button" aria-label={(task.done ? 'Reopen ' : 'Complete ') + task.title}
        disabled={busy} onClick={() => void save(updateTask(entry, { done: !task.done }), task.done ? 'Task reopened.' : 'Task completed.', updateTask(entry))}>
        <span><Symbol name="check" size={14}/></span>
      </button>
      <button className="biz-task-text" type="button" disabled={busy} aria-label={'Edit ' + task.title}
        draggable={!!onDrag && !busy} title={onDrag ? 'Edit task or drag it to a day' : 'Edit task'}
        onDragStart={event => {
          if (!onDrag || busy) { event.preventDefault(); return; }
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('application/x-epizen-task', 'move');
          onDrag(entry);
        }} onDragEnd={() => onDrag?.()}
        onClick={() => editTask({ type: 'task', project, task })}>
        <span>{task.title}</span>
        {when && showDay && <time dateTime={task.due} title={task.due} data-due={!task.done && task.due! <= dayValue(today)}>{when}</time>}
      </button>
      {openProject && <button type="button" className="biz-task-project" title={project.details.name} onClick={() => openProject(project)}>
        <span className="biz-line">{project.details.name}</span><Symbol name="forward" size={13}/>
      </button>}
    </div>;
  })}
    {entries.length > limit && <button className="biz-link biz-more-tasks" type="button" onClick={() => setLimit(n => n + 60)}>
      Show more tasks ({entries.length - limit} remaining)
    </button>}
  </div>;
}

/** A short, actionable list beside the project's reference material. */
export function TaskPreview({ project, onAll, ...actions }: { project: Project; onAll: () => void } & TaskActions) {
  const entries = projectTasks([project]);
  const open = groupTasks(entries.filter(e => !e.task.done), actions.today).flatMap(group => group.rows);
  return <section className="biz-task-preview" aria-label="Task preview">
    <div className="biz-heading">
      <button type="button" className="biz-task-jump" onClick={onAll}><strong>Tasks</strong>
        {!!entries.length && <span>{entries.length - open.length}/{entries.length} done</span>}<Symbol name="forward" size={14}/>
      </button>
      <button type="button" disabled={actions.busy} className="biz-btn" onClick={() => actions.editTask({ type: 'task', project })}>
        <Symbol name="plus" size={15}/>Add task</button>
    </div>
    {open.length ? <Rows entries={open.slice(0, 3)} {...actions}/> :
      <p className="biz-caption">{entries.length ? 'All tasks completed.' : 'Add private tasks and due dates for this project.'}</p>}
    {open.length > 3 && <button type="button" className="biz-link" onClick={onAll}>View all {open.length} open tasks</button>}
  </section>;
}

export function TaskPanel({ projects, project, openProject, create, filter, updateFilter, ...actions }: {
  projects: Project[];
  project?: Project;
  openProject?: (project: Project) => void;
  create?: () => void;
} & TaskActions & TaskFilters) {
  const { completed, query, selected } = filter;
  const [dragging, drag] = useState<TaskEntry>();
  const entries = useMemo(() => projectTasks(projects), [projects]);
  const pending = entries.filter(entry => !entry.task.done).length;
  const matches = groupTasks(entries.filter(e => e.task.done === completed), actions.today, query);
  const groups = selected ? matches.map(group => ({ ...group, rows: group.rows.filter(e => e.task.due === selected) }))
    .filter(group => group.rows.length) : matches;
  const drop = (entry: TaskEntry, due: string) => {
    drag(undefined);
    if (actions.busy || entry.task.due === due || !projects.includes(entry.project)) return;
    void actions.save(updateTask(entry, { due }), 'Task moved to ' + dueLabel(due, actions.today) + '.', updateTask(entry));
  };
  return <section className={project ? 'biz-task-panel' : 'biz-page biz-task-panel'} aria-label="Project tasks">
    <div className="biz-title">
      {project ? <h2>Tasks</h2> : <h1>My tasks</h1>}
      {projects.length ? <button className="biz-btn is-primary" type="button" disabled={actions.busy} data-testid="business-add-task"
        onClick={() => actions.editTask({ type: 'task', project, initialDay: selected })}><Symbol name="plus" size={16}/>Add task</button> :
        <button type="button" className="biz-btn is-primary" onClick={create}><Symbol name="plus" size={16}/>New project</button>}
    </div>
    <p className="biz-task-intro"><Symbol name="lock" size={14}/>Private to this vault{!project && ' · ' + formatDate(actions.today, 'dddd D MMMM')}</p>
    {projects.length > 0 && <div className="biz-task-filter">
      <div className="biz-layout" role="group" aria-label="Task status">
        <button type="button" aria-pressed={!completed} onClick={() => updateFilter({ completed: false })}>Open <span>{pending}</span></button>
        <button type="button" aria-pressed={completed} onClick={() => updateFilter({ completed: true })}>Completed <span>{entries.length - pending}</span></button>
      </div>
      <Search value={query} onChange={value => updateFilter({ query: value })} label="Search tasks"/>
    </div>}
    {!project && projects.length > 0 && <TaskWeek entries={matches.flatMap(group => group.rows)} view={filter}
      change={updateFilter} today={actions.today} dragging={dragging} drop={drop}/>}
    {!groups.length && <div className="biz-nothing">
      <p>{!projects.length ? 'Create a project to start a task list.' : query ? 'No matching tasks.' : selected ?
        'No ' + (completed ? 'completed ' : '') + 'tasks due on ' + formatDate(readDay(selected)!, 'D MMMM') + '.' : completed ? 'No completed tasks.' :
        pending === 0 && entries.length ? 'All tasks completed.' : project ? 'No tasks for this project yet.' : 'Tasks from your projects will appear here.'}</p>
      {query && <button className="biz-link" type="button" onClick={() => updateFilter({ query: '' })}>Clear search</button>}
    </div>}
    {groups.map(({ label, rows }) =>
      <section key={label} className="biz-task-group">
        <h3>{selected ? formatDate(readDay(selected)!, 'dddd D MMMM') : label} <span>{rows.length}</span></h3>
        <Rows {...actions} entries={rows} openProject={openProject} onDrag={project || completed ? undefined : drag}
          showDay={!selected && label !== 'Today' && label !== 'Tomorrow'}/>
      </section>
    )}
  </section>;
}
