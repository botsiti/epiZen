import { expect, it } from 'vitest';
import type { CalendarEvent } from './api';
import { builtInPeriodicText } from './periodic';
import { parseDay } from './day';
import { dailyCalendarImport, dailyCalendarTasks, addCalendarTasks, calendarOnlySource, importSources, occurrenceFocusId } from './dailyCalendarImport';
import { taskUrl } from './plans';

const day = new Date(2026, 2, 8);
const start = Date.parse('2026-03-08T16:00:00Z');
const sport = { calendar: 'sport', title: 'Sport', id: 'series', start, end: start + 3600000, notes: 'Training [minutes::99]\nPrivate details', allDay: false, writable: false };
const rules = dailyCalendarImport({ calendars: [{ id: 'sport', category: 'sport' }, { id: 'mixed', category: null }], excluded: ['routine'] });
const pick = (events: CalendarEvent[]) => dailyCalendarTasks(events, day, 'America/Los_Angeles', rules, ['sport', 'code', 'routine']);

it('imports selected occurrences, skips excluded and linked tasks, and keeps distinct occurrences of the same series', () => {
  const events = [sport, sport, { ...sport, start: start + 7200000, end: start + 10800000 },
    { ...sport, id: 'a', title: 'Swimming', notes: 'Pool access details' }, { ...sport, id: 'b', title: 'Routine' },
    { ...sport, calendar: 'other' }, { ...sport, calendar: 'mixed', title: 'Lunch' },
    { ...sport, calendar: 'mixed', title: 'code', notes: 'Ship app' },
    { ...sport, id: 'bound', url: taskUrl({ vault: 'test', note: 'Daily.md', id: 'a' }) }];
  const tasks = pick(events);
  expect(tasks.map((task) => [task.category, task.label])).toEqual([
    ['code', 'Ship app'], ['sport', 'Training'], ['sport', 'Swimming'], ['sport', 'Training']]);
  const text = addCalendarTasks(builtInPeriodicText('day', day), tasks);
  expect(parseDay(text).totals.logged).toBe(0);
  expect(parseDay(text).tasks.filter((t) => !t.done)).toHaveLength(4);
  expect(addCalendarTasks(text.replace('[ ]', '[x]'), tasks)).toBe(text.replace('[ ]', '[x]'));
});

it('recognizes a renamed, completed occurrence on import retry without merging another occurrence', () => {
  const tasks = pick([sport, { ...sport, start: start + 3600000, end: start + 7200000 }]);
  const imported = addCalendarTasks(builtInPeriodicText('day', day), tasks);
  const edited = imported.replace('- [ ] #daily/sport — Training', '- [x] #daily/sport — Swam laps [minutes::30]');
  expect(tasks[0]!.focusId).not.toBe(tasks[1]!.focusId);
  expect(addCalendarTasks(edited, tasks)).toBe(edited);
  expect(parseDay(edited).totals.logged).toBe(30);
});

it('uses the start date in the chosen zone across DST, and the Mac civil date for all-day events', () => {
  const times = ['2026-03-08T07:59:00Z', '2026-03-08T08:00:00Z', '2026-03-09T06:59:00Z', '2026-03-09T07:00:00Z'];
  const events = times.map((time, i) => ({ ...sport, start: Date.parse(time), end: Date.parse(time) + 3600000, notes: String(i) }));
  events.push({ ...sport, id: 'all', start: +day, end: +new Date(2026, 2, 11), allDay: true, notes: 'Meet' });
  expect(pick(events).map((x) => x.label).sort()).toEqual(['1', '2', 'Meet']);
});

it('ignores malformed saved rules and preserves a blank template when imports are off', () => {
  expect(dailyCalendarImport({ calendars: [{ id: 'c' }, { id: 2, category: 'sport' }, { id: 'c', category: '#invalid' }] }).calendars).toEqual([]);
  const template = builtInPeriodicText('day', day);
  expect(addCalendarTasks(template, [])).toBe(template);
});

it('can copy only repeating events from one source while including single events from another', () => {
  const select = dailyCalendarImport({ calendars: [{ id: 'sport', category: 'sport', recurringOnly: true }, { id: 'other', category: 'sport' }] });
  const tasks = dailyCalendarTasks([sport, { ...sport, id: 'weekly', recurring: true, notes: 'Weekly swim' }, { ...sport, calendar: 'other', notes: 'Climb', start: start + 3600000, end: start + 7200000 }],
    day, 'America/Los_Angeles', select, ['sport']);
  expect(tasks.map((t) => t.label)).toEqual(['Weekly swim', 'Climb']);
});

it('restores per-calendar overrides and skips calendar-only sources and categories on import', () => {
  const rules = dailyCalendarImport({ calendars: [
    { id: 'r1', category: 'sport' }, { id: 'r2', category: 'sport' }, { id: 'other', category: 'routine' },
  ], calendarOnly: { r1: true, r2: false, malformed: 'true' }, calendarOnlyCategories: ['ROUTINE', 'routine', '#bad'] });
  expect(rules.calendarOnlyCategories).toEqual(['routine']);
  expect(rules.calendarOnly).toEqual({ r1: true, r2: false });
  expect(importSources(rules).map((source) => source.id)).toEqual(['r2', 'other']);
  for (const [id, only] of [['r1', true], ['r2', false], ['new', true]] as const) {
    expect(calendarOnlySource(rules, { id, title: 'Routine' })).toBe(only);
  }
  expect(calendarOnlySource(rules, { id: 'other', title: 'Routine' })).toBe(false);
  expect(dailyCalendarTasks([
    { ...sport, calendar: 'r1', title: 'Morning swim' },
    { ...sport, calendar: 'r2', title: 'Lunch' },
    { ...sport, calendar: 'other', title: 'Morning walk' },
    { ...sport, calendar: 'r2', id: 'e2', title: 'routine' },
  ], day, 'America/Los_Angeles', rules, ['routine', 'sport'])).toMatchObject([{ category: 'sport', label: 'Lunch' }]);
});

it('keeps the Markdown ID after a move and provider detachment even when a sibling shares the new time', () => {
  const [original] = pick([sport]);
  const moved = { ...sport, start: sport.start + 3600000, end: sport.end + 3600000 };
  const occurrences = pick([moved, { ...moved, id: 'detached', origin: { id: sport.id, start: sport.start } }]);
  expect(occurrences).toHaveLength(2);
  expect(occurrences.filter(item => item.focusId === original!.focusId)).toHaveLength(1);
});

it('keeps occurrenceFocusId stable across calendar moves when origin.calendar is recorded, and remains compatible without it', () => {
  const originalId = occurrenceFocusId(sport);
  const movedCalendar = {
    ...sport,
    calendar: 'epizen:personal',
    id: 'epizen:plan:7',
    start: sport.start + 3600000,
    origin: { calendar: sport.calendar, id: sport.id, start: sport.start },
  };
  expect(occurrenceFocusId(movedCalendar)).toBe(originalId);

  const legacyOrigin = {
    ...sport,
    id: 'detached',
    start: sport.start + 3600000,
    origin: { id: sport.id, start: sport.start },
  };
  expect(occurrenceFocusId(legacyOrigin)).toBe(originalId);
});

it('preserves distinct meditation and sport categories when both share the iCloud sport calendar', () => {
  const sharedRules = dailyCalendarImport({ calendars: [{ id: 'icloud-sport', category: 'sport' }] });
  const events: CalendarEvent[] = [
    { ...sport, calendar: 'icloud-sport', id: 'm1', title: 'meditation', notes: 'Breathwork' },
    { ...sport, calendar: 'icloud-sport', id: 's1', title: 'sport', notes: '5k run', start: start + 3600000, end: start + 7200000 },
    { ...sport, calendar: 'icloud-sport', id: 'linked-m', title: 'meditation', notes: 'Already linked', url: taskUrl({ vault: 'test', note: 'Daily.md', id: 'm-linked' }) },
  ];
  const tasks = dailyCalendarTasks(events, day, 'America/Los_Angeles', sharedRules, ['meditation', 'sport']);
  expect(tasks.map((task) => [task.category, task.label])).toEqual([
    ['meditation', 'Breathwork'],
    ['sport', '5k run'],
  ]);
});
