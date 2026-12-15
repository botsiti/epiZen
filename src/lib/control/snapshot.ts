import { parseDay } from '../day';
import { visibleTasks } from '../dailyVisibility';
import { sessionTaskLine, type TimerTask } from '../timer';

export function taskRows(text: string, hidden: readonly string[], session: TimerTask | undefined,
  path: string, date: Date, root: string) {
  const tasks = parseDay(text).tasks;
  const active = session && sessionTaskLine(session, tasks, path, date, root);
  return visibleTasks(tasks, hidden).filter(task => !task.done).map(task => ({ task, active: task.line === active }));
}
