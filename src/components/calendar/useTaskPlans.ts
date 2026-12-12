import { useCallback, useLayoutEffect, useRef } from 'react';
import { calendarAccess, calendarEvents, deleteEvent, updateEvent, type CalendarEvent } from '../../lib/api';
import { syncPlanDone } from '../../lib/edits';
import { parseTaskUrl, planText, planWindow, sameLink } from '../../lib/plans';
import { deleteTask, findTask, focusIdOf } from '../../lib/timeblocks';
import type { TaskChange, TaskDeletion } from './types';
import { reason, type NoteChange } from './useNoteWriter';

/** Keeps note tasks and their Calendar events in step using the task URL and focus ID. */
export function useTaskPlans(writeNote: NoteChange, root?: string, vaultName?: string, resolveTaskPath?: (path: string, focusId: string) => string) {
  const subscription = useRef<{ root: string; signal: AbortSignal }>(undefined);
  useLayoutEffect(() => {
    if (!root) return;
    const controller = new AbortController();
    subscription.current = { root, signal: controller.signal };
    return () => { controller.abort(); subscription.current = undefined; };
  }, [root]);

  const lookup = useCallback(async (path: string, date: Date, focusId?: string, selected?: CalendarEvent) => {
    const current = subscription.current;
    if (root && current?.root !== root) throw new Error('The open vault changed. Try again from the current vault.');
    if (!current || !vaultName || !focusId) return;
    const { signal } = current;
    const access = await calendarAccess();
    if (signal.aborted) return { signal, events: [] };
    const { from, to } = planWindow(date);
    let found = await calendarEvents(from, to, access !== 'allowed');
    if (selected && (selected.start >= to || selected.end <= from) && !signal.aborted) {
      found = [...found, ...await calendarEvents(selected.start, selected.start + 1, access !== 'allowed')];
    }
    const link = { vault: vaultName, note: path, id: focusId };
    const events = found.filter((event) => {
      // A repeated URL was copied to every sibling by Calendar. Only an
      // explicitly selected occurrence may be changed through that URL.
      if (event.recurring && (!selected || event.calendar !== selected.calendar || event.id !== selected.id
        || event.start !== selected.start || event.originalStart !== selected.originalStart)) return false;
      const target = parseTaskUrl(event.url);
      return target && target.vault === vaultName &&
        sameLink({ ...target, note: resolveTaskPath?.(target.note, target.id) ?? target.note }, link);
    });
    return { signal, events };
  }, [root, vaultName, resolveTaskPath]);

  const edit = useCallback(async (change: TaskChange) => {
    if (root && subscription.current?.root !== root) return;
    const linked = await lookup(change.path, change.date, change.focusId, change.occurrence);
    if (!linked) return;
    const text = planText(change.after.category, change.after.label);
    for (const event of linked.events) {
      if (linked.signal.aborted) return;
      if (event.title !== text.title || event.notes !== text.notes) await updateEvent(event, text);
    }
  }, [lookup, root]);

  const remove = useCallback(async ({ path, date, ref, event }: TaskDeletion) => {
    const focusId = focusIdOf(ref.text);
    const linked = await lookup(path, date, focusId, event);
    if (linked?.signal.aborted) throw new Error('The open vault changed. Try again from the current vault.');
    const events = linked?.events ?? [];
    if (event) {
      const at = events.findIndex((candidate) => candidate.calendar === event.calendar && candidate.id === event.id && candidate.start === event.start && candidate.originalStart === event.originalStart);
      if (at < 0) throw new Error('This event changed in Calendar. Reopen it and try again.');
      // Delete the selected event last so the same entry point remains available for a retry.
      events.push(events.splice(at, 1)[0]!);
    }
    if (events.some((candidate) => !candidate.writable)) throw new Error('A linked event is on a read-only calendar.');

    let before: string | undefined;
    const after = await writeNote(path, (text) => {
      if (linked?.signal.aborted) throw new Error('The open vault changed. Try again from the current vault.');
      if (focusId) findTask(text, { label: '', focusId }); // Require a unique ID even if the source line still matches.
      before = text;
      return syncPlanDone(deleteTask(text, ref));
    });
    try {
      for (const candidate of events) {
        if (linked?.signal.aborted) throw new Error('The open vault changed.');
        await deleteEvent(candidate);
      }
    } catch (error) {
      // Restore the task only if the note still contains exactly what this deletion wrote.
      try {
        await writeNote(path, (current) => {
          if (current !== after) throw new Error('The note changed after the task was removed.');
          return before;
        });
      } catch (restoreError) {
        throw new Error(`The task was removed from its note. Calendar deletion failed: ${reason(error)}. ${reason(restoreError)}`, { cause: restoreError });
      }
      throw new Error(`Calendar deletion failed: ${reason(error)}. The task was restored in its note. Try again to remove the remaining events.`, { cause: error });
    }
  }, [lookup, writeNote]);

  return { edit, remove };
}
