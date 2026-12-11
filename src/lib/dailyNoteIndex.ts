import { METRICS } from './categories';
import { parseDay, type Day } from './day';
import type { periodicCatalog } from './periodic';
import { metricScale } from './rollup';

interface DailyNote {
  path: string;
  date: Date;
  text?: string;
  day?: Day;
}

function dailySnapshot(byPath: ReadonlyMap<string, DailyNote>) {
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
  return { byPath, recordedDays, scales,
    categories: [...categories].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag]) => tag) };
}

/** One reader belongs to one workspace. Each update retains only recognized days in the current vault. */
export function createDailyNoteReader() {
  let vault: string | undefined;
  let previous = dailySnapshot(new Map());
  return (activeVault: string | undefined, catalog: ReturnType<typeof periodicCatalog>, texts: ReadonlyMap<string, string>) => {
    if (vault !== activeVault) {
      vault = activeVault;
      previous = dailySnapshot(new Map());
    }
    if (!activeVault) return previous;

    const next = new Map<string, DailyNote>();
    const oldOrder = previous.byPath.values();
    let unchanged = true;
    for (const path of catalog.index.values()) {
      const period = catalog.byPath.get(path);
      if (period?.period !== 'day') continue;
      const text = texts.get(path);
      let entry = previous.byPath.get(path);
      if (!entry || entry.text !== text) {
        entry = { path, date: period.date, text, day: text === undefined ? undefined : parseDay(text) };
      } else if (entry.date.getTime() !== period.date.getTime()) {
        entry = { ...entry, date: period.date };
      }
      next.set(path, entry);
      if (oldOrder.next().value !== entry) unchanged = false;
    }
    if (!unchanged || next.size !== previous.byPath.size) previous = dailySnapshot(next);
    return previous;
  };
}
