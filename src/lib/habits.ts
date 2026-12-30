import { addHabitRewardDay, readHabitReward, type HabitReward, type HabitRewardDay } from './habitRewards';
import { parseDocument, isMap, isSeq, isScalar, stringify } from 'yaml';
import { habitValueField, readHabitTracking, type HabitTracking } from './habitMeasurements';
import { readHabitStyle, type HabitStyle } from './habitStyle';
export type { HabitStyle } from './habitStyle';
export type { HabitTracking } from './habitMeasurements';
import { parseNote, splitBom } from './frontmatter';
import { addDays, formatDate, parseDate } from './dates';
import { parseDay, type Day, type DayTask } from './day';
import { toggleTask } from './dashboard';
import { dailySections } from './dailySections';
import { lineEnding } from './text';
import type { DayEntry } from './rollup';

export interface HabitPeriod { from: string; until?: string; reset?: boolean }
export interface Habit extends HabitStyle {
  id: string;
  name: string;
  aliases: string[];
  tracking?: HabitTracking;
  reward?: HabitReward;
  periods: HabitPeriod[];
  path?: string;
  source?: string;
}
export interface HabitProblem { path: string; message: string; source?: string }
export const habitNameKey = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-US');
const iso = (date: Date) => formatDate(date, 'YYYY-MM-DD');
const validDate = (value: unknown): value is string => typeof value === 'string' && Boolean(parseDate(value, 'YYYY-MM-DD')) && value >= '1900-01-01' && value <= '2200-12-31';
const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export function readHabit(path: string, source: string): Habit | undefined {
  const note = parseNote(source);
  if (note.error && /^type:\s*habit\s*$/m.test(source)) throw new Error(note.error);
  if (note.properties.type !== 'habit') return undefined;
  const p = note.properties;
  if (typeof p.habit_id !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(p.habit_id)) throw new Error('The habit needs a unique habit_id.');
  if (typeof p.name !== 'string' || !p.name.trim() || /[\r\n[\]<>]/.test(p.name)) throw new Error('The habit needs a plain name on one line.');
  if (!Array.isArray(p.aliases) || !p.aliases.every((alias) => typeof alias === 'string' && alias.trim())) throw new Error('Habit aliases must be a list of names.');
  if (!Array.isArray(p.periods) || !p.periods.length || p.periods.length > 100) throw new Error('The habit needs its tracking periods.');
  const periods: HabitPeriod[] = p.periods.map((period: unknown) => {
    if (!object(period) || !validDate(period.from) || (period.until !== undefined && (!validDate(period.until) || period.until < period.from)) || (period.reset !== undefined && typeof period.reset !== 'boolean')) throw new Error('A tracking period needs valid start and end dates.');
    if (Object.keys(period).some((key) => !['from', 'until', 'reset'].includes(key))) throw new Error('This tracking period has unfamiliar properties. Edit it in the note.');
    return { from: period.from, ...(period.until ? { until: period.until } : {}), ...(period.reset ? { reset: true } : {}) };
  });
  for (let i = 1; i < periods.length; i++) if (!periods[i - 1]!.until || periods[i]!.from < periods[i - 1]!.until!) throw new Error('Tracking periods overlap or are out of order.');
  return { id: p.habit_id, name: p.name.trim(), aliases: p.aliases as string[], periods, path, source, ...readHabitStyle({ color: p.color, icon: p.icon }), tracking: readHabitTracking(p.tracking), reward: readHabitReward(p.reward) };
}

export function collectHabits(notes: ReadonlyMap<string, string>): { habits: Habit[]; problems: HabitProblem[] } {
  const habits: Habit[] = []; const problems: HabitProblem[] = [];
  for (const [path, source] of notes) {
    if (!/^type:\s*['"]?habit['"]?\s*(?:#.*)?$/m.test(source)) continue;
    try { const habit = readHabit(path, source); if (habit) habits.push(habit); }
    catch (err) { problems.push({ path, source, message: (err as Error).message }); }
  }
  const invalid = new Set<string>();
  for (let i = 0; i < habits.length; i++) for (let j = i + 1; j < habits.length; j++) {
    const a = habits[i]!; const b = habits[j]!;
    if (a.id === b.id || [a.name, ...a.aliases].some((name) => [b.name, ...b.aliases].some((other) => habitNameKey(name) === habitNameKey(other)))) {
      for (const h of [a, b]) { invalid.add(h.id); problems.push({ path: h.path!, source: h.source, message: 'This habit shares an identity or historical name with another definition. Resolve the duplicate in the notes.' }); }
    }
  }
  return { habits: habits.filter((h) => !invalid.has(h.id)), problems };
}

export function habitActive(habit: Habit, date: Date | string): boolean {
  const key = typeof date === 'string' ? date : iso(date);
  return habit.periods.some((p) => p.from <= key && (!p.until || key < p.until));
}
const habitKeyCache = new WeakMap<Habit, Set<string>>();
function habitKeys(habit: Habit): Set<string> {
  let keys = habitKeyCache.get(habit);
  if (!keys) {
    keys = new Set([habitNameKey(habit.name), ...habit.aliases.map(habitNameKey)]);
    habitKeyCache.set(habit, keys);
  }
  return keys;
}

interface HabitLookup {
  byId: Map<string, Habit>;
  byKey: Map<string, Habit>;
  order: Map<string, number>;
}
const habitLookupCache = new WeakMap<readonly Habit[], HabitLookup>();
function habitLookup(habits: readonly Habit[]): HabitLookup {
  let cached = habitLookupCache.get(habits);
  if (!cached) {
    const byId = new Map<string, Habit>();
    const byKey = new Map<string, Habit>();
    const order = new Map<string, number>();
    for (let i = 0; i < habits.length; i += 1) {
      const habit = habits[i]!;
      byId.set(habit.id, habit);
      order.set(habit.id, i);
      for (const key of habitKeys(habit)) if (!byKey.has(key)) byKey.set(key, habit);
    }
    cached = { byId, byKey, order };
    habitLookupCache.set(habits, cached);
  }
  return cached;
}

export const habitMatches = (habit: Habit, record: Pick<DayTask, 'habitId' | 'label'>) =>
  record.habitId ? record.habitId === habit.id : habitKeys(habit).has(habitNameKey(record.label));

/** A legacy checklist repeats the same handful of labels across many days.
 * Normalize each spelling once per pass without retaining vault text. */
function historyNames() {
  const keys = new Map<string, string>();
  return (label: string) => {
    let key = keys.get(label);
    if (key === undefined) {
      key = habitNameKey(label);
      keys.set(label, key);
    }
    return key;
  };
}

/** Read legacy checkboxes as history without changing a single daily note. */
export function discoveredHabits(days: DayEntry[], managed: Habit[]): Habit[] {
  const { byKey } = habitLookup(managed);
  const nameKey = historyNames();
  const found = new Map<string, { name: string; first: string; last: string }>();
  for (const entry of days) for (const record of entry.day?.habits ?? []) {
    if (record.habitId) continue;
    const key = nameKey(record.label);
    if (byKey.has(key)) continue;
    const date = iso(entry.date);
    const value = found.get(key);
    if (!value) found.set(key, { name: record.label, first: date, last: date });
    else if (date < value.first) value.first = date;
    else if (date > value.last) value.last = date;
  }
  return [...found].map(([key, { name, first, last }]) => {
    const end = addDays(parseDate(last, 'YYYY-MM-DD')!, 1);
    return { id: `legacy:${key}`, name, aliases: [], periods: [{ from: first, until: iso(end) }] };
  });
}

export function newHabit(name: string, from: string, id: string, history?: Habit, tracking?: HabitTracking, style?: HabitStyle): { path: string; text: string } {
  name = name.trim();
  if (!name || name.length > 100 || /[\r\n[\]<>]/.test(name)) throw new Error('Choose a name of up to 100 characters, without brackets or line breaks.');
  if (!validDate(from)) throw new Error('Choose a valid start date.');
  let periods: HabitPeriod[];
  if (history) {
    const past = history.periods[0]!;
    periods = past.until && past.until < from ? [{ ...past }, { from }] : [{ from: past.from < from ? past.from : from }];
  } else periods = [{ from }];
  const data = { ...readHabitStyle(style ?? {}), type: 'habit', habit_id: id, name, aliases: history && history.name !== name ? [history.name] : [], periods, ...(tracking ? { tracking: readHabitTracking(tracking) } : {}) };
  const text = `---\n${stringify(data, { lineWidth: 0 })}---\n\n# ${name}\n\nA daily habit. Tracking periods keep its history when it is archived and resumed.\n`;
  const safe = name.replace(/[\\/:*?"|#%]/g, '-').replace(/^\.+|\.+$/g, '').trim() || 'Habit';
  const path = `Habits/${safe}-${id.slice(0, 8)}.md`;
  readHabit(path, text);
  return { path, text };
}

export type HabitLifecycle = { kind: 'archive'; date: string } | { kind: 'resume'; date: string; restart: boolean };
export function changeHabit(source: string, shown: Habit, change: HabitLifecycle): string {
  if (source !== shown.source) throw new Error('This habit changed outside Epizen. Reopen it before changing its schedule.');
  const current = readHabit(shown.path!, source);
  if (!current) throw new Error('This is no longer a habit note.');
  if (!validDate(change.date)) throw new Error('Choose a valid date.');
  const periods = current.periods.map((p) => ({ ...p })); const last = periods.at(-1)!;
  if (change.kind === 'archive') {
    if (last.until) throw new Error('This habit is already archived.');
    if (change.date < last.from) throw new Error('Archive on or after the start date.');
    last.until = change.date;
  } else {
    if (!last.until) throw new Error('This habit is already active.');
    if (change.date < last.until) throw new Error('Resume on or after the archive date.');
    periods.push({ from: change.date, ...(change.restart ? { reset: true } : {}) });
  }
  const { bom, body } = splitBom(source);
  const eol = lineEnding(body); const header = /^---\r?\n([\s\S]*?)\r?\n---/.exec(body);
  if (!eol || !header) throw new Error('The habit note needs consistent Markdown frontmatter.');
  const doc = parseDocument(header[1]!);
  if (doc.errors.length || !isMap(doc.contents)) throw new Error('The habit properties cannot be read.');
  const pairs = doc.contents.items.filter((p) => isScalar(p.key) && p.key.value === 'periods');
  const value = pairs[0]?.value;
  if (pairs.length !== 1 || !isSeq(value) || !value.range) throw new Error('Resolve the habit tracking periods in the note editor.');
  const [from, to] = value.range; const offset = 3 + eol.length; const old = header[1]!.slice(from, to);
  const next = bom + body.slice(0, offset + from) + JSON.stringify(periods) + (old.endsWith(eol) ? eol : '') + body.slice(offset + to);
  readHabit(shown.path!, next);
  return next;
}

export function changeHabitReward(habit: Habit, reward: HabitReward): string {
  if (!habit.path || habit.source === undefined) throw new Error('Continue this habit before editing its XP.');
  const { bom, body } = splitBom(habit.source);
  const eol = lineEnding(body);
  const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(body);
  if (!eol || !header) throw new Error('The habit note needs consistent Markdown frontmatter.');
  const yaml = header[1]!;
  const doc = parseDocument(yaml);
  if (doc.errors.length || !isMap(doc.contents)) throw new Error('The habit properties cannot be read.');
  const value = JSON.stringify(readHabitReward(reward));
  const pair = doc.contents.items.find((item) => isScalar(item.key) && item.key.value === 'reward');
  const node = pair?.value;
  const offset = 3 + eol.length;
  let next: string;
  if (pair) {
    const keyEnd = isScalar(pair.key) ? pair.key.range?.[1] : undefined;
    if (keyEnd === undefined || yaml[keyEnd] !== ':' || !isMap(node) || !node.range) {
      throw new Error('Open the habit note to edit its reward property.');
    }
    const [start, end] = node.range;
    const newline = yaml.slice(start, end).endsWith(eol) ? eol : '';
    const keyComment = node.flow ? '' : yaml.slice(keyEnd + 1, start).split(eol)[0]?.trim();
    next = bom + body.slice(0, offset + keyEnd + 1) + ' ' + value + (keyComment ? ' ' + keyComment : '') + newline + body.slice(offset + end);
  } else {
    next = bom + body.slice(0, offset + yaml.length) + eol + 'reward: ' + value + body.slice(offset + yaml.length);
  }
  if (!readHabit(habit.path, next)?.reward) throw new Error('The habit reward could not be saved.');
  return next;
}

/** Overlay scheduled habits without writing a note just by opening it. */
export function withHabits(day: Day, habits: Habit[], date: Date, today: Date): Day {
  const { byId, byKey, order } = habitLookup(habits);
  const dateIso = iso(date);
  const isPast = dateIso < iso(today);
  const records: DayTask[] = [];
  const presentIds = new Set<string>();
  for (const record of day.habits) {
    const owner = record.habitId ? byId.get(record.habitId) : byKey.get(habitNameKey(record.label));
    if (owner && !isPast && !habitActive(owner, dateIso)) continue;
    if (owner) {
      presentIds.add(owner.id);
      records.push({ ...record, habitId: owner.id, label: owner.name });
    } else {
      records.push(record);
    }
  }
  for (const habit of habits) {
    if (habitActive(habit, dateIso) && !presentIds.has(habit.id)) {
      records.push({ line: -1, offset: -1, text: habit.name, label: habit.name, done: false, habit: true, habitId: habit.id, blocks: [], subtasks: [] });
    }
  }
  // A scheduled habit keeps its place when its first check-in materializes in Markdown.
  // Unmanaged checkboxes retain their relative order from the note.
  records.sort((a, b) => (order.get(a.habitId ?? '') ?? -1) - (order.get(b.habitId ?? '') ?? -1));
  return { ...day, habits: records, totals: { ...day.totals, habits: records.length, habitsDone: records.filter((r) => r.done).length } };
}

export function setHabitCompletion(text: string, habit: Habit, expectedDone: boolean, done: boolean): string {
  if (habit.tracking) throw new Error('Log a value for this habit.');
  const records = parseDay(text).habits.filter((r) => habitMatches(habit, r));
  if (records.length > 1) throw new Error('This note has duplicate records for this habit. Resolve them in the note editor.');
  const record = records[0];
  if ((record?.done ?? false) !== expectedDone) throw new Error('This habit completion changed outside Epizen. Refresh before trying again.');
  if (record) {
    if (record.done === done) return text;
    return toggleTask(text, record);
  }
  if (!done) return text;
  return appendHabitRecord(text, `> - [x] ${habit.name} [habit::${habit.id}]`);
}

export function setHabitValue(text: string, habit: Habit, expected: number | undefined, value: number): string {
  const tracking = habit.tracking;
  if (!tracking || !Number.isFinite(value) || (tracking.kind === 'goal' && value < 0)) throw new Error('Enter a valid value for this habit.');
  const records = parseDay(text).habits.filter((record) => habitMatches(habit, record));
  if (records.length > 1) throw new Error('Resolve the duplicate habit records before logging a value.');
  const record = records[0];
  const field = record && habitValueField(record.text);
  if (field?.invalid) throw new Error('Resolve the unreadable habit value in the daily note before logging.');
  if (field?.value !== expected) throw new Error('This habit value changed outside Epizen. Reopen the entry before logging.');
  const done = tracking.kind === 'measure' || value >= tracking.target;
  if (!record) return appendHabitRecord(text, `> - [${done ? 'x' : ' '}] ${habit.name} [habit::${habit.id}] [habit_value::${value}]`);
  if (field?.value === value && record.done === done) return text;
  // The task parser retains the body verbatim and gives the checkbox's exact offset.
  const newline = text.indexOf('\n', record.offset);
  const end = newline < 0 ? text.length : newline;
  const lineEnd = text[end - 1] === '\r' ? end - 1 : end;
  const bodyStart = lineEnd - record.text.length;
  const changed = field
    ? text.slice(0, bodyStart + field.start) + value + text.slice(bodyStart + field.end)
    : text.slice(0, bodyStart) + `[habit_value::${value}] ` + text.slice(bodyStart);
  return record.done === done ? changed : toggleTask(changed, record);
}

function appendHabitRecord(text: string, line: string): string {
  const eol = lineEnding(text);
  if (!eol) throw new Error('The daily note has mixed line endings.');
  if (parseNote(text).error) throw new Error('The daily note has unreadable frontmatter.');
  const lines = text.split(eol);
  const sections = dailySections(lines);
  if (sections.frontmatter) throw new Error('Close the note’s frontmatter before adding a habit.');
  if (sections.unfinished) throw new Error('Close the note’s code fence or comment before adding a habit.');
  const existing = sections.habits[0];
  if (existing) {
    lines.splice(existing.end, 0, line);
    return lines.join(eol);
  }
  if (sections.stream >= 0) {
    const separator = lines[sections.stream - 1]?.trim() ? [''] : [];
    lines.splice(sections.stream, 0, ...separator, '> [!habits]- Habits', line, '');
    return lines.join(eol);
  }
  return `${text}${text.endsWith(eol + eol) ? '' : text.endsWith(eol) ? eol : eol + eol}> [!habits]- Habits${eol}${line}${eol}`;
}

export interface HabitMark { date: Date; done: boolean; due: boolean; reset: boolean; value?: number }
export function habitHistory(habit: Habit, days: DayEntry[], today: Date): HabitMark[] {
  const keys = habitKeys(habit);
  const nameKey = historyNames();
  const records = new Map<string, { done: boolean; value?: number }>();
  let first = habit.periods[0]?.from;
  for (const period of habit.periods) if (!first || period.from < first) first = period.from;
  for (const entry of days) {
    const habits = entry.day?.habits;
    if (!habits?.length) continue;
    let matched = 0;
    let done = false;
    let value: number | undefined;
    for (const r of habits) {
      if (r.habitId ? r.habitId !== habit.id : !keys.has(nameKey(r.label))) continue;
      matched++;
      done ||= r.done;
      value = r.habitValue;
    }
    if (matched) {
      const date = iso(entry.date);
      if (!first || date < first) first = date;
      // Duplicates still count as completed if any box is ticked, but don't
      // guess which of two measurements to show.
      records.set(date, { done, value: habit.tracking && matched === 1 ? value : undefined });
    }
  }
  const start = first && parseDate(first, 'YYYY-MM-DD');
  if (!start || start > today) return [];
  const marks: HabitMark[] = [];
  for (let cursor = start; cursor <= today; cursor = addDays(cursor, 1)) {
    const key = iso(cursor);
    const recorded = records.get(key);
    const done = recorded?.done ?? false;
    marks.push({ date: cursor, value: recorded?.value, done, due: done || habitActive(habit, key), reset: habit.periods.some((p) => p.from === key && Boolean(p.reset)) });
  }
  return marks;
}
export function habitStats(marks: HabitMark[], today: Date, onCompletion?: (mark: HabitMark, streak: number) => void) {
  const todayKey = iso(today);
  let run = 0; let best = 0; let completed = 0; let due = 0;
  for (const mark of marks) {
    if (mark.date > today) break;
    if (mark.reset) run = 0;
    if (!mark.due) continue;
    if (mark.done) { run++; completed++; best = Math.max(best, run); due++; onCompletion?.(mark, run); }
    else if (iso(mark.date) !== todayKey) { run = 0; due++; }
  }
  return { current: run, best, completed, due, rate: due ? Math.round(completed * 100 / due) : undefined };
}


export function scoreHabitHistory(habits: Habit[], days: DayEntry[], today: Date) {
  const awards = new Map<string, HabitRewardDay>();
  for (const habit of habits) {
    const reward = habit.reward;
    if (!reward?.base) continue;
    habitStats(habitHistory(habit, days, today), today, (mark, streak) => addHabitRewardDay(awards, mark.date, reward, streak));
  }
  return awards;
}
