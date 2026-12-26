import type { CalendarEvent, CalendarInfo } from './api';
import { addDays } from './dates';
import { calendarDayStart } from './calendarZone';
import { parseDay, taskLabel } from './day';
import { addTask, syncPlanDone } from './edits';
import { parseTaskUrl } from './plans';
import { validCategoryTag } from './rewardRules';
import { findTask, focusIdOf, withFocusId } from './timeblocks';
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

/** A reversible, Markdown-safe ID for one occurrence, including repeated events with the same title. */
export function occurrenceFocusId(event: Pick<CalendarEvent, 'calendar' | 'id' | 'start' | 'origin'>) {
  const calendar = event.origin?.calendar ?? event.calendar;
  const { id, start } = event.origin ?? event;
  const bytes = new TextEncoder().encode(JSON.stringify([calendar, id, start]));
  return 'cal-' + btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join('')).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function occurrenceTask(event: CalendarEvent, category: string) {
  const title = textIdentity(event.title).replace(/^#daily\//, '');
  const description = title === textIdentity(category) && event.notes?.trim().split(/[\r\n]/, 1)[0];
  return { category, label: (description && words(description)) || words(event.title) || category, focusId: occurrenceFocusId(event) };
}

type ImportedTask = ReturnType<typeof occurrenceTask>;

/** Explicitly tracking an older import can bind a single matching, unlinked daily task. */
export function trackOccurrence(text: string, task: ImportedTask, date: Date, reuseLegacy: boolean) {
  const tasks = parseDay(text).tasks;
  if (tasks.some(item => focusIdOf(item.text) === task.focusId)) {
    findTask(text, task); // Reject duplicate IDs before offering an editable target.
    return text;
  }
  const matches = reuseLegacy ? tasks.filter(item => !focusIdOf(item.text) && item.category?.name === task.category && item.label === task.label) : [];
  if (matches.length === 1) {
    const ref = { line: matches[0]!.line, text: text.split(/\r?\n/)[matches[0]!.line]! };
    return withFocusId(text, ref, date, task.focusId).text;
  }
  return syncPlanDone(addTask(text, task.category, `${task.label} <!-- focus-id: ${task.focusId} -->`));
}

export function dailyCalendarTasks(events: readonly CalendarEvent[], date: Date, zone: string, rules: DailyCalendarImport, categories: readonly string[]) {
  const from = calendarDayStart(date, zone), to = calendarDayStart(addDays(date, 1), zone);
  const localFrom = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const localTo = addDays(new Date(localFrom), 1).getTime();
  const sources = new Map(importSources(rules).map((item) => [item.id, item]));
  const known = new Set(categories.map(textIdentity)), excluded = new Set([...rules.excluded, ...(rules.calendarOnlyCategories ?? [])]);
  const seen = new Set<string>();
  const tasks: ImportedTask[] = [];
  for (const event of [...events].sort((a, b) => a.start - b.start || a.title.localeCompare(b.title) || a.id.localeCompare(b.id))) {
    const source = sources.get(event.calendar);
    if (!source || (source.recurringOnly && !event.recurring) || parseTaskUrl(event.url)) continue;
    if (event.start < (event.allDay ? localFrom : from) || event.start >= (event.allDay ? localTo : to)) continue;
    const key = occurrenceFocusId(event);
    if (seen.has(key)) continue;
    seen.add(key);
    const title = textIdentity(event.title).replace(/^#daily\//, '');
    const matched = known.has(title);
    const category = matched ? title : source.category;
    if (!category || !known.has(category) || excluded.has(title) || excluded.has(category) || !validCategoryTag(category)) continue;
    tasks.push(occurrenceTask(event, category));
  }
  return tasks;
}

/** Preserve task multiplicity. A retry recognises tasks already present, including completed ones. */
export function addCalendarTasks(text: string, tasks: ReturnType<typeof dailyCalendarTasks>) {
  if (!tasks.length) return text;
  const ids = new Set<string>();
  const existing = new Map<string, number>();
  const key = (category: string, label: string) => JSON.stringify([textIdentity(category), label]);
  for (const task of parseDay(text).tasks) {
    const focusId = focusIdOf(task.text);
    if (focusId?.startsWith('cal-')) { ids.add(focusId); continue; }
    if (!task.category) continue;
    const id = key(task.category.name, task.label);
    existing.set(id, (existing.get(id) ?? 0) + 1);
  }
  let next = text;
  for (const task of tasks) {
    if (ids.has(task.focusId)) continue;
    ids.add(task.focusId);
    const id = key(task.category, task.label), count = existing.get(id) ?? 0;
    if (count) existing.set(id, count - 1);
    else next = addTask(next, task.category, `${task.label} <!-- focus-id: ${task.focusId} -->`);
  }
  return next === text ? text : syncPlanDone(next);
}
