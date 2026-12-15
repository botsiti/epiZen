import type { DayTask } from './day';
import { textIdentity } from './text';

export function visibleTasks(tasks: DayTask[], calendarOnly: readonly string[] = []) {
  const hidden = new Set(calendarOnly);
  return tasks.filter(task => !task.category || !hidden.has(textIdentity(task.category.name)));
}
