import { expect, it } from 'vitest';
import { day } from './dates';
import { parseDay } from './day';
import type { MediaEntry } from './library';
import { parseQuests } from './quests';
import { reviewMonths, wheelHistory, yearCompletions, yearLibrary, yearlyWheelAverage, yearReview } from './yearReview';

it('counts local calendar days, including leap day, without carrying in tasks or scheduled-only days', () => {
  const logged = parseDay('### Tasks\n- [x] #daily/code — Draft [minutes::45]');
  const days = [day(2023, 11, 31), day(2024, 0, 1), day(2024, 1, 29), day(2024, 2, 1),
    day(2024, 11, 31), day(2025, 0, 1)].map(date => ({ date, day: logged }));
  const months = reviewMonths(2024, [...days, { date: day(2024, 0, 2), day: logged, scheduledOnly: true }], () => ({}));
  const review = yearReview(2024, months);
  expect(months).toHaveLength(12);
  expect(months[1]!.total.totals.logged).toBe(45);
  expect(review.total.noted).toBe(4);
  expect(review.total.totals).toMatchObject({ logged: 180, tasksDone: 4 });
  expect(review.best).toBe(2);
  expect(review.dayOf(day(2025, 0, 1)).day).toBeUndefined();
});

it('keeps currencies separate, adds fractional spending, and flags an unreadable total', () => {
  const spending = ['0.1 USD', '0.2 USD', '200 EUR', '150', 'unknown'];
  const months = reviewMonths(2024, [], date => {
    const value = spending[date.getMonth()];
    if (!value) return {};
    const [amount, code] = value.split(' ');
    return { text: '## Monthly spending\n**Amount:** ' + amount + (code ? '\n**Currency:** ' + code : '') };
  });
  const result = yearReview(2024, months);
  expect(result.expenses).toEqual([{ currency: 'USD', amount: 0.3 }, { currency: 'EUR', amount: 200 }, { currency: '', amount: 150 }]);
  expect(result.invalidSpending).toBe(1);
});

it('uses the date watched or finished and excludes undated or invalid entries even with matching release years', () => {
  const film = (date?: string, year = '2024'): MediaEntry => ({ path: 'Movie.md', title: 'Movie', kind: 'film', date, year, genres: [], tracks: [] });
  const older = film('2024-02-29', '1986');
  expect(yearLibrary(2024, new Map([['film', [film(), film('2023-12-31'), older, film('2024-04-31'), film('2025-01-01')]]]))).toEqual([older]);
});

it('attributes a completed quest to its finish date and avoids counting undated quests twice across New Year', () => {
  const quest = parseQuests('Week.md', '- [x] #quest/weekly - Send a draft [xp::100]')[0]!;
  const week = { from: day(2024, 11, 30), to: day(2025, 0, 6) };
  const finished = { quest: { ...quest, doneOn: '2025-01-01' }, period: week };
  const legacy = { quest, period: { from: day(2024, 11, 1), to: day(2025, 0, 1) } };
  const entries = [finished, legacy, { quest, period: week }, { quest }, { quest: { ...quest, done: false, doneOn: '2024-06-03' } }];
  expect(yearCompletions(2024, entries)).toEqual([legacy]);
  expect(yearCompletions(2025, entries)).toEqual([finished]);
});

it('keeps months aligned and reports a malformed wheel entry without hiding its neighbors', () => {
  const months = reviewMonths(2026, [], date => date.getMonth() === 11
    ? { path: 'December.md', text: '### Spheres of Life\n- Career/Work: not a rating\n- Health/Fitness: 9 — Back in training.\n' }
    : { ambiguous: true });
  const wheel = wheelHistory(months);
  expect(wheel).toHaveLength(12);
  expect(wheel[0]!.recorded).toBe(false);
  expect(wheel[11]!.areas[0]!.problem).toContain('unfamiliar format');
  expect(wheel[11]!.areas[1]).toMatchObject({ rating: '9', notes: 'Back in training.' });
});

it('averages each area over valid months, preserving zero and skipping missing, conflicting and notes-only scores', () => {
  const notes = [
    { text: '### Spheres of Life\n- Career/Work: 10\n- Health/Fitness: 9\n- Social: 0' },
    { text: '### Spheres of Life\n- Career/Work: 0\n- Health/Fitness: 2\n- Health/Fitness: 5' },
    { text: '## Life area: Career/Work\n**Rating:** 7 / 10' },
    { text: '## Life area: Finance\nKept a spending journal.' },
    { text: '### Spheres of Life\n- Social: 10', ambiguous: true },
    { text: '### Spheres of Life\n- Finance: 11' },
  ];
  const history = wheelHistory(reviewMonths(2026, [], date => notes[date.getMonth()] ?? {}));
  expect(yearlyWheelAverage(history)).toEqual({
    ratings: ['5.7', '9.0', '', '', '', '', '', '0.0'],
    counts: [3, 1, 0, 0, 0, 0, 0, 1],
    months: 3,
  });
  expect(yearlyWheelAverage(history.slice(3)).months).toBe(0);
});
