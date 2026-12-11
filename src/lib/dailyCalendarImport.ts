import type { CalendarEvent, CalendarInfo } from './api';
import { addDays } from './dates';
import { calendarDayStart } from './calendarZone';
import { parseDay, taskLabel } from './day';
import { addTask, syncPlanDone } from './edits';
import { parseTaskUrl } from './plans';
import { validCategoryTag } from './rewardRules';
import { textIdentity } from './text';

export interface ImportCalendar { id: string; category: string | null; name?: string; recurringOnly?: boolean }
export interface DailyCalendarImport {
  calendars: ImportCalendar[];
  /** Categories excluded specifically from automatic imports. */
  excluded: string[];
  /** Explicit overrides by EventKit calendar ID, including an opt-in to tasks for Routine. */
  calendarOnly?: Record<string, boolean>;
  calendarOnlyCategories?: string[];
}
export const NO_CALENDAR_IMPORT: DailyCalendarImport = { calendars: [], excluded: [] };

export function dailyCalendarImport(raw: unknown): DailyCalendarImport {
  if (!raw || typeof raw !== 'object' || !('calendars' in raw) || !Array.isArray(raw.calendars)) return NO_CALENDAR_IMPORT;
  const calendars = new Map<string, ImportCalendar>();
  for (const item of raw.calendars as unknown[]) {
    if (item && typeof item === 'object' && 'id' in item && typeof item.id === 'string' && item.id &&
      'category' in item && (item.category === null || validCategoryTag(item.category))) {
      calendars.set(item.id, { id: item.id, category: item.category && textIdentity(item.category), ...('name' in item && typeof item.name === 'string' ? { name: item.name } : {}),
        ...('recurringOnly' in item && item.recurringOnly === true ? { recurringOnly: true } : {}) });
    }
  }
  const excluded = 'excluded' in raw && Array.isArray(raw.excluded) ? raw.excluded.filter(validCategoryTag).map(textIdentity) : [];
  const overrides = 'calendarOnly' in raw ? raw.calendarOnly : undefined;
  const calendarOnly = overrides && typeof overrides === 'object' && !Array.isArray(overrides)
    ? Object.fromEntries(Object.entries(overrides).filter(([id, value]) => id && typeof value === 'boolean')) as Record<string, boolean>
    : {};
  const calendarOnlyCategories = 'calendarOnlyCategories' in raw && Array.isArray(raw.calendarOnlyCategories)
    ? [...new Set(raw.calendarOnlyCategories.filter(validCategoryTag).map(textIdentity))] : [];
  return { calendars: [...calendars.values()], excluded: [...new Set(excluded)], calendarOnly, calendarOnlyCategories };
}

/** A previous explicit import choice takes precedence over the Routine calendar default. */
export function calendarOnlySource(rules: DailyCalendarImport, calendar: Pick<CalendarInfo, 'id' | 'title'>) {
  const override = rules.calendarOnly?.[calendar.id];
  if (typeof override === 'boolean') return override;
  return textIdentity(calendar.title) === 'routine' && !rules.calendars.some((rule) => rule.id === calendar.id);
}

export function importSources(rules: DailyCalendarImport) {
  return rules.calendars.filter((rule) => rules.calendarOnly?.[rule.id] !== true);
}

/** Calendar text becomes one line of prose. A source cannot add a task field, time block, or focus ID. */
function words(value: string) {
  return taskLabel('— ' + value.replace(/[\r\n]+/g, ' ')).replace(/<!--/g, '‹!--').trim();
}

export function dailyCalendarTasks(events: readonly CalendarEvent[], date: Date, zone: string, rules: DailyCalendarImport, categories: readonly string[]) {
  const from = calendarDayStart(date, zone), to = calendarDayStart(addDays(date, 1), zone);
  const localFrom = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const localTo = addDays(new Date(localFrom), 1).getTime();
  const sources = new Map(importSources(rules).map((item) => [item.id, item]));
  const known = new Set(categories.map(textIdentity)), excluded = new Set([...rules.excluded, ...(rules.calendarOnlyCategories ?? [])]);
  const seen = new Set<string>();
  const tasks: { category: string; label: string }[] = [];
  for (const event of [...events].sort((a, b) => a.start - b.start || a.title.localeCompare(b.title) || a.id.localeCompare(b.id))) {
    const source = sources.get(event.calendar);
    if (!source || (source.recurringOnly && !event.recurring) || parseTaskUrl(event.url)) continue;
    if (event.start < (event.allDay ? localFrom : from) || event.start >= (event.allDay ? localTo : to)) continue;
    const key = JSON.stringify([event.calendar, event.id, event.start]);
    if (seen.has(key)) continue;
    seen.add(key);
    const title = textIdentity(event.title).replace(/^#daily\//, '');
    const matched = known.has(title);
    const category = matched ? title : source.category;
    if (!category || !known.has(category) || excluded.has(title) || excluded.has(category) || !validCategoryTag(category)) continue;
    // Epizen-style events use the category as title and the first description line for the task.
    const description = matched && event.notes?.trim().split(/[\r\n]/, 1)[0];
    const label = (description && words(description)) || words(event.title) || category;
    tasks.push({ category, label });
  }
  return tasks;
}

/** Preserve task multiplicity. A retry recognises tasks already present, including completed ones. */
export function addCalendarTasks(text: string, tasks: ReturnType<typeof dailyCalendarTasks>) {
  if (!tasks.length) return text;
  const existing = new Map<string, number>();
  const key = (category: string, label: string) => JSON.stringify([textIdentity(category), label]);
  for (const task of parseDay(text).tasks) {
    if (!task.category) continue;
    const id = key(task.category.name, task.label);
    existing.set(id, (existing.get(id) ?? 0) + 1);
  }
  let next = text;
  for (const task of tasks) {
    const id = key(task.category, task.label), count = existing.get(id) ?? 0;
    if (count) existing.set(id, count - 1);
    else next = addTask(next, task.category, task.label);
  }
  return next === text ? text : syncPlanDone(next);
}
