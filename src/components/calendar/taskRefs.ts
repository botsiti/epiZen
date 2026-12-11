import { parseDay } from '../../lib/day';
import type { TaskLink } from '../../lib/plans';
import { focusIdOf } from '../../lib/timeblocks';
import type { DayEntry } from '../../lib/rollup';
import type { DayTaskRef } from './types';

/** Keep the source line beside the task so later edits can check what the person saw. */
export function taskRefs(entry: DayEntry, source?: string): DayTaskRef[] {
  if (!entry.day || source === undefined) return [];
  const lines = source.split(/\r?\n/);
  return entry.day.tasks.map((task) => ({ task, ref: { line: task.line, text: lines[task.line] ?? '' } }));
}

/** Resolve links for one grid snapshot. A moved event can point to a note outside the visible dates. */
export function calendarTaskLookup(vault: string | undefined, textOf: (path: string) => string | undefined) {
  const notes = new Map<string, Map<string, DayTaskRef | undefined>>();
  return (link?: TaskLink): DayTaskRef | undefined => {
    if (!link || link.vault !== vault) return;
    let tasks = notes.get(link.note);
    if (!tasks) {
      tasks = new Map();
      notes.set(link.note, tasks);
      const text = textOf(link.note);
      if (text === undefined) return;
      const lines = text.split(/\r?\n/);
      for (const task of parseDay(text).tasks) {
        const ref = { line: task.line, text: lines[task.line] ?? '' };
        const id = focusIdOf(ref.text);
        // Ambiguous IDs deliberately have no editable target.
        if (id) tasks.set(id, tasks.has(id) ? undefined : { task, ref });
      }
    }
    return tasks.get(link.id);
  };
}
