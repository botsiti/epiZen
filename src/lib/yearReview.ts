import { addDays, day } from './dates';
import { SPHERES } from './categories';
import { streak } from './home';
import { isDate, type MediaEntry, type MediaKind } from './library';
import { readMonthlySection, readSphere, readSpending } from './monthlyReview';
import type { QuestEntry } from './quests';
import { rollup, type DayEntry } from './rollup';

export type MonthLookup = (date: Date) => { path?: string; text?: string; ambiguous?: boolean };

/** Both year views read the same twelve calendar months, including notes with no daily records. */
export function reviewMonths(year: number, days: DayEntry[], monthOf: MonthLookup) {
  const buckets = Array.from({ length: 12 }, (): DayEntry[] => []);
  for (const entry of days) {
    if (entry.date.getFullYear() === year && entry.day && !entry.scheduledOnly) buckets[entry.date.getMonth()]!.push(entry);
  }
  return buckets.map((entries, index) => {
    const month = day(year, index, 1);
    const note = monthOf(month);
    const section = (key: 'summary' | 'decisions' | 'spending') =>
      note.text === undefined ? undefined : readMonthlySection(note.text, key);
    return { month, total: rollup(entries), note, summary: section('summary'), decisions: section('decisions'), spending: section('spending') };
  });
}
export type ReviewMonth = ReturnType<typeof reviewMonths>[number];

/** Preserve every month, including gaps. A recorded zero is distinct from an absent rating. */
export function wheelHistory(months: ReviewMonth[]) {
  return months.map(({ month, note }) => {
    const areas = SPHERES.map(({ name }) => {
      const section = note.text === undefined || note.ambiguous ? undefined : readMonthlySection(note.text, `sphere:${name}`);
      const { rating, notes } = readSphere(section?.value ?? '');
      return { rating, notes: notes.trim(), problem: section?.problem };
    });
    const recorded = areas.some(area => area.rating !== '' || area.notes !== '');
    const problem = note.ambiguous ? 'Choose the month note in Monthly summaries to see its comments.'
      : note.path && note.text === undefined ? 'This month’s note could not be read.'
        : areas.every(item => item.problem === areas[0]?.problem) ? areas[0]?.problem : undefined;
    return { month, note, areas, recorded, problem };
  });
}

/** Average each area over its own rated months. Reflections alone do not contribute a score. */
export function yearlyWheelAverage(history: ReturnType<typeof wheelHistory>) {
  const scores = SPHERES.map(() => ({ sum: 0, count: 0 }));
  let months = 0;
  for (const { areas, problem } of history) {
    if (problem) continue;
    let rated = false;
    scores.forEach((score, index) => {
      const area = areas[index];
      if (!area || area.problem || !/^(?:10|[0-9])$/.test(area.rating)) return;
      score.sum += Number(area.rating);
      score.count++;
      rated = true;
    });
    if (rated) months++;
  }
  return {
    ratings: scores.map(({ sum, count }) => count ? (sum / count).toFixed(1) : ''),
    counts: scores.map(({ count }) => count),
    months,
  };
}

export function yearReview(year: number, months: ReviewMonth[]) {
  const days = months.flatMap(({ total }) => total.days);
  const end = day(year + 1, 0, 1);
  const total = rollup(days);
  const best = streak(days, addDays(end, -1)).best;
  // Sum minor units within a currency only. Unlabelled amounts stay separate.
  const spending = new Map<string, number>();
  let invalidSpending = 0;
  for (const row of months) {
    if (row.spending?.problem) { invalidSpending++; continue; }
    if (!row.spending?.value.trim()) continue;
    try {
      const { amount, currency } = readSpending(row.spending.value);
      spending.set(currency, (spending.get(currency) ?? 0) + Math.round(Number(amount) * 100));
    } catch { invalidSpending++; }
  }
  const byDate = new Map(days.map(entry => [entry.date.getTime(), entry]));
  return {
    total, best, invalidSpending,
    expenses: [...spending].map(([currency, cents]) => ({ currency, amount: cents / 100 })),
    dayOf: (date: Date): DayEntry => byDate.get(date.getTime()) ?? { date },
  };
}

/** Use when the item was experienced, independent of its release year and Library filters. */
export function yearLibrary(year: number, library: ReadonlyMap<MediaKind, MediaEntry[]>) {
  return [...library.values()].flat().filter(({ date }) => date?.startsWith(`${year}-`) && isDate(date));
}

/** A completion date wins. Only fall back to a dated quest period wholly inside this year. */
export function yearCompletions(year: number, quests: QuestEntry[]) {
  const start = day(year, 0, 1), end = day(year + 1, 0, 1);
  return quests.filter(({ quest, period }) => {
    if (!quest.done) return false;
    if (quest.doneOn) return quest.doneOn.startsWith(`${year}-`) && isDate(quest.doneOn);
    return !!period && period.from >= start && period.to <= end;
  });
}
