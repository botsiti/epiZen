import { dayValue, readDay } from './datePicker';
import { addDays, formatDate, startOfWeek } from './dates';
import type { Project, ProjectChange, ProjectTask } from './projects';

export interface TaskEntry { project: Project; task: ProjectTask }
export interface TaskFilter { completed: boolean; query: string; selected?: string; week?: string }
export const openTasks: TaskFilter = { completed: false, query: '' };
export type TaskBucket = 'Overdue' | 'Today' | 'Tomorrow' | 'Upcoming' | 'No date' | 'Completed';
const buckets: TaskBucket[] = ['Overdue', 'Today', 'Tomorrow', 'Upcoming', 'No date', 'Completed'];

export function projectTasks(projects: readonly Project[]): TaskEntry[] {
  return projects.flatMap(project => (project.tasks ?? []).map(task => ({ project, task })));
}

export function groupTasks(entries: readonly TaskEntry[], today: Date, query = '') {
  const now = dayValue(today);
  const tomorrow = dayValue(addDays(today, 1));
  const words = query.normalize('NFC').trim().toLowerCase().split(/\s+/);
  const groups = new Map<TaskBucket, TaskEntry[]>(buckets.map(label => [label, []]));
  for (const entry of entries) {
    const { task, project } = entry;
    const label = task.done ? 'Completed' : !task.due ? 'No date' : task.due < now ? 'Overdue'
      : task.due === now ? 'Today' : task.due === tomorrow ? 'Tomorrow' : 'Upcoming';
    const text = [task.title, task.due, project.details.name, project.details.business, label].join(' ').normalize('NFC').toLowerCase();
    if (words.every(word => text.includes(word))) groups.get(label)!.push(entry);
  }
  // Keep the portfolio order (pins, names, then entry order) for date ties.
  return [...groups].filter(([, rows]) => rows.length > 0).map(([label, rows]) => ({
    label,
    rows: rows.sort((a, b) => (a.task.due ?? '~').localeCompare(b.task.due ?? '~')),
  }));
}

export function dueLabel(due: string, today: Date) {
  if (due === dayValue(today)) return 'Today';
  if (due === dayValue(addDays(today, 1))) return 'Tomorrow';
  const date = readDay(due);
  return date ? formatDate(date, date.getFullYear() === today.getFullYear() ? 'D MMM' : 'D MMM YYYY') : due;
}

export function updateTask({ project, task }: TaskEntry, patch: Partial<Pick<ProjectTask, 'due' | 'done'>> = {}): ProjectChange {
  return { type: 'task', project: project.id, task: task.id, title: task.title, due: task.due, done: task.done, ...patch };
}

export function taskWeek(entries: readonly TaskEntry[], today: Date, filter: TaskFilter) {
  const first = startOfWeek(readDay(filter.selected ?? filter.week) ?? today);
  const last = addDays(first, 6);
  const year = first.getFullYear() !== last.getFullYear() || today.getFullYear() !== first.getFullYear();
  const label = formatDate(first, year ? 'D MMM YYYY' : first.getMonth() === last.getMonth() ? 'D' : 'D MMM')
    + ' – ' + formatDate(last, year ? 'D MMM YYYY' : 'D MMM');
  const counts = new Map<string, number>();
  for (const { task } of entries) {
    if (task.due) counts.set(task.due, (counts.get(task.due) ?? 0) + 1);
  }
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = addDays(first, index);
    const iso = dayValue(date);
    return { date, iso, count: counts.get(iso) ?? 0 };
  });
  return { label, days, first };
}
