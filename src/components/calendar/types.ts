import type { DayTask } from '../../lib/day';
import type { LineRef } from '../../lib/timeblocks';
import type { CalendarEvent } from '../../lib/api';

/** A task of a day as the calendar shows it, with the line it was read from. */
export interface DayTaskRef {
  task: DayTask;
  ref: LineRef;
}

/** A task picked for a new block or for the timer: one the day has, or a new one to add. */
export type TaskChoice =
  | { kind: 'task'; ref: LineRef; label: string; category?: string }
  | { kind: 'new'; category: string; words: string };

/** A saved task edit, which the timer and Calendar can follow. */
export interface TaskChange {
  path: string;
  date: Date;
  focusId?: string;
  occurrence?: CalendarEvent;
  before: { label: string; category?: string };
  after: { label: string; category?: string };
}

export interface TaskDeletion {
  path: string;
  date: Date;
  ref: LineRef;
  /** The occurrence clicked in Calendar, which may have moved away from the task's date. */
  event?: CalendarEvent;
}

export type DeleteDailyTask = (request: TaskDeletion) => Promise<void>;
