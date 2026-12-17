import { METRICS } from './categories';
import { parseDay, type Day, type DayTask } from './day';
import type { periodicCatalog } from './periodic';
import { metricScale } from './rollup';

export interface DailyNote {
  path: string;
  date: Date;
  text?: string;
  day?: Day;
}

export interface DailyFacts {
  byPath: ReadonlyMap<string, DailyNote>;
  recordedDays: { date: Date; path: string; day: Day }[];
  scales: Record<string, number>;
  categories: string[];
}

function sameNumbers(a: Record<string, number>, b: Record<string, number>): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) if (a[key] !== b[key]) return false;
  return true;
}

function sameTasksForScoring(a: readonly DayTask[], b: readonly DayTask[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    if (
      x.done !== y.done ||
      x.text !== y.text ||
      x.minutes !== y.minutes ||
      x.explicitMinutes !== y.explicitMinutes ||
      x.category?.name !== y.category?.name ||
      x.blocks.length !== y.blocks.length
    ) return false;
    for (let j = 0; j < x.blocks.length; j += 1) {
      if (x.blocks[j]!.start !== y.blocks[j]!.start || x.blocks[j]!.end !== y.blocks[j]!.end) return false;
    }
  }
  return true;
}

function sameHabitsForScoring(a: readonly DayTask[], b: readonly DayTask[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    if (x.habitId !== y.habitId || x.label !== y.label || x.done !== y.done || x.habitValue !== y.habitValue) return false;
  }
  return true;
}

/** True when two parsed days are identical for all scoring, habit, scale, category, and occurrence rollups (only prose/line offsets changed). */
export function sameScoringDay(a: Day | undefined, b: Day | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.keys.length !== b.keys.length) return false;
  for (let i = 0; i < a.keys.length; i += 1) if (a.keys[i] !== b.keys[i]) return false;
  return sameNumbers(a.numbers, b.numbers) && sameTasksForScoring(a.tasks, b.tasks) && sameHabitsForScoring(a.habits, b.habits);
}

/** Overlays fresh prose, media, and exact task line/offset metadata onto a cached scored Day. */
export function overlayDayProse(scored: Day, fresh: Day): Day {
  if (scored === fresh) return scored;
  if (
    scored.summary === fresh.summary &&
    scored.important === fresh.important &&
    scored.gratitude === fresh.gratitude &&
    scored.stream === fresh.stream &&
    scored.records === fresh.records &&
    scored.media === fresh.media &&
    scored.tasks.length === fresh.tasks.length &&
    scored.tasks.every((task, i) => task.line === fresh.tasks[i]!.line && task.offset === fresh.tasks[i]!.offset && task.subtasks === fresh.tasks[i]!.subtasks) &&
    scored.habits === fresh.habits
  ) {
    return scored;
  }
  const tasks = scored.tasks.length === fresh.tasks.length
    ? scored.tasks.map((task, i) => {
      const f = fresh.tasks[i]!;
      return task.line === f.line && task.offset === f.offset && task.subtasks === f.subtasks
        ? task
        : { ...task, line: f.line, offset: f.offset, subtasks: f.subtasks };
    })
    : scored.tasks;
  return {
    ...scored,
    summary: fresh.summary,
    important: fresh.important,
    gratitude: fresh.gratitude,
    stream: fresh.stream,
    records: fresh.records,
    media: fresh.media,
    tasks,
    habits: fresh.habits,
  };
}

function dailySnapshot(byPath: ReadonlyMap<string, DailyNote>): DailyFacts {
  const recordedDays: { date: Date; path: string; day: Day }[] = [];
  const peaks = new Map<string, number>();
  const categories = new Map<string, number>();
  for (const { date, path, day } of byPath.values()) {
    if (!day) continue;
    recordedDays.push({ date, path, day });
    for (const { key } of METRICS) peaks.set(key, Math.max(peaks.get(key) ?? 0, day.numbers[key] ?? 0));
    for (const task of day.tasks) {
      const tag = task.category?.name;
      if (tag) categories.set(tag, (categories.get(tag) ?? 0) + 1);
    }
  }
  const scales: Record<string, number> = {};
  for (const key of ['done', 'sleep', ...METRICS.map((metric) => metric.key)]) scales[key] = metricScale(key, [peaks.get(key) ?? 0]);
  return {
    byPath,
    recordedDays,
    scales,
    categories: [...categories].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag]) => tag),
  };
}

/** One reader belongs to one workspace. Each update retains only recognized days in the current vault. */
export function createDailyNoteReader() {
  let vault: string | undefined;
  let previous: DailyFacts = dailySnapshot(new Map());
  return (activeVault: string | undefined, catalog: ReturnType<typeof periodicCatalog>, texts: ReadonlyMap<string, string>): DailyFacts => {
    if (vault !== activeVault) {
      vault = activeVault;
      previous = dailySnapshot(new Map());
    }
    if (!activeVault) return previous;

    const next = new Map<string, DailyNote>();
    const oldOrder = previous.byPath.values();
    let unchanged = true;
    let scoringChanged = false;
    for (const path of catalog.index.values()) {
      const period = catalog.byPath.get(path);
      if (period?.period !== 'day') continue;
      const text = texts.get(path);
      const prevEntry = previous.byPath.get(path);
      let entry = prevEntry;
      if (!entry || entry.text !== text) {
        const parsedDay = text === undefined ? undefined : parseDay(text);
        entry = { path, date: period.date, text, day: parsedDay };
        if (!prevEntry || prevEntry.date.getTime() !== period.date.getTime() || !sameScoringDay(prevEntry.day, parsedDay)) {
          scoringChanged = true;
        }
      } else if (entry.date.getTime() !== period.date.getTime()) {
        entry = { ...entry, date: period.date };
        scoringChanged = true;
      }
      next.set(path, entry);
      const oldNext = oldOrder.next().value;
      if (oldNext !== entry) {
        unchanged = false;
        if (oldNext?.path !== entry.path) scoringChanged = true;
      }
    }
    if (next.size !== previous.byPath.size) {
      unchanged = false;
      scoringChanged = true;
    }
    if (!unchanged) {
      if (scoringChanged) {
        previous = dailySnapshot(next);
      } else {
        // Only prose / non-scoring fields changed: keep recordedDays, scales, and categories referentially identical!
        previous = {
          byPath: next,
          recordedDays: previous.recordedDays,
          scales: previous.scales,
          categories: previous.categories,
        };
      }
    }
    return previous;
  };
}
