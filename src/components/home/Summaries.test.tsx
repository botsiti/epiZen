import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { day, sameDay } from '../../lib/dates';
import { parseDay } from '../../lib/day';
import { Summaries, type SummariesProps } from './Summaries';

function SummaryPage(props: Omit<SummariesProps, 'selection' | 'onSelectionChange' | 'onSeeYear'> & { onSeeYear?: SummariesProps['onSeeYear'] }) {
  const [selection, setSelection] = useState<SummariesProps['selection']>();
  return <Summaries onSeeYear={vi.fn()} {...props} selection={selection} onSelectionChange={setSelection} />;
}

it('opens the displayed year in its own dashboard tab with Command-click', async () => {
  const user = userEvent.setup();
  const onSeeYear = vi.fn();
  render(<SummaryPage today={day(2026, 8, 30)} days={[]} monthOf={() => ({})} onOpenPeriod={vi.fn()} onSeeYear={onSeeYear} />);
  await user.click(screen.getByLabelText('Previous summary year'));
  await user.keyboard('{Meta>}');
  await user.click(screen.getByRole('button', { name: /Year in review/ }));
  await user.keyboard('{/Meta}');
  expect(onSeeYear).toHaveBeenCalledWith(2025, true);
});

it('averages three recorded focus days and omits focus entirely in an unrecorded month', () => {
  const days = [2, 4, 5].map((focus, index) => ({ date: day(2026, 10, index + 1), day: parseDay(`---\nfocus: ${focus}\n---\n`) }));
  days.push({ date: day(2026, 10, 20), day: parseDay('---\nmood: 4\n---\n') });
  render(<SummaryPage today={day(2026, 10, 30)} days={days} monthOf={() => ({})} onOpenPeriod={vi.fn()} />);
  const november = document.querySelector('[data-month="2026-11"]')!, december = document.querySelector('[data-month="2026-12"]')!;
  expect(november.querySelector('[data-metric="focus"]')).toHaveTextContent('Focus3.67');
  expect(november.querySelector('[data-metric="energy"]')).toBeNull();
  expect(december.querySelector('[data-metric="focus"]')).toBeNull();
});

it('shows monthly averages and reflections, handles missing data, and opens a chosen month', async () => {
  const user = userEvent.setup();
  const onOpenPeriod = vi.fn();
  const days = [
    { date: day(2026, 8, 1), day: parseDay('---\nmood: 3\nsleep: 6\nenergy: 4\n---\n- [x] #daily/code — Work [minutes::60]') },
    { date: day(2026, 8, 2), day: parseDay('---\nmood: 5\nsleep: 8\nenergy: 0\n---\n- [x] #daily/code — Work [minutes::30]') },
  ];
  render(<SummaryPage today={day(2026, 8, 30)} days={days} monthOf={(date) => sameDay(date, day(2026, 8, 1)) ? { path: 'September.md', text: '## Monthly reflection\nA good month.\n\n## Decisions\nMove to a quieter place.\n\n## Monthly spending\n**Amount:** 150000\n**Currency:** RUB\n' } : {}} onOpenPeriod={onOpenPeriod} />);
  const september = document.querySelector<HTMLElement>('[data-month="2026-09"]')!;
  const toggle = within(september).getByRole('button', { name: /September reflection & decisions/i });
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(september).not.toHaveTextContent('A good month.');
  expect(september).not.toHaveTextContent('Move to a quieter place.');
  expect(september).toHaveTextContent('150,000 RUB');
  expect(september).toHaveTextContent('1h 30m');
  expect(september).toHaveTextContent('Mood4');
  expect(september).toHaveTextContent('Sleep7h');
  expect(september).toHaveTextContent('Energy4');
  expect(september.querySelector('[data-metric=focus]')).toBeNull();
  await user.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(september).toHaveTextContent('A good month.');
  expect(september).toHaveTextContent('Move to a quieter place.');
  await user.keyboard('{Enter}');
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(september).not.toHaveTextContent('A good month.');
  expect(onOpenPeriod).not.toHaveBeenCalled();
  const openMonth = within(september).getByRole('button', { name: 'Open month' });
  await user.click(openMonth);
  await user.keyboard('{Meta>}');
  await user.click(openMonth);
  await user.click(toggle);
  await user.keyboard('{/Meta}');
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(onOpenPeriod.mock.calls).toEqual([
    ['month', day(2026, 8, 1), false],
    ['month', day(2026, 8, 1), true],
    ['month', day(2026, 8, 1), true],
  ]);
  await user.click(screen.getByRole('button', { name: 'Previous summary year' }));
  expect(screen.getByRole('heading', { name: '2025' })).toBeInTheDocument();
  expect(screen.getAllByText('No monthly note yet.')).toHaveLength(12);
});

it('offers to choose between duplicate monthly notes instead of creating another', async () => {
  const user = userEvent.setup();
  const onOpenPeriod = vi.fn();
  render(<SummaryPage today={day(2026, 8, 30)} days={[]} monthOf={(date) => sameDay(date, day(2026, 8, 1)) ? { ambiguous: true } : {}} onOpenPeriod={onOpenPeriod} />);
  const september = document.querySelector<HTMLElement>('[data-month="2026-09"]')!;
  expect(september).toHaveTextContent('Multiple monthly notes');
  expect(within(september).getByTitle(/Choose which note represents this month/)).toBeVisible();
  expect(within(september).getAllByRole('button')).toHaveLength(1);
  await user.click(within(september).getByRole('button', { name: 'Choose month note' }));
  expect(onOpenPeriod).toHaveBeenCalledWith('month', day(2026, 8, 1), false);
});

it('uses the selected lifetime and shows the lived percentage once', () => {
  render(<SummaryPage today={day(2020, 0, 1)} birthDate={day(1980, 0, 1)} lifetimeYears={100} days={[]} monthOf={() => ({})} onOpenPeriod={vi.fn()} />);
  const cards = screen.getByLabelText('Time in perspective');
  expect(cards.children).toHaveLength(3);
  expect(cards.lastElementChild).toHaveTextContent('Lifetime40.0%100-year lifetime');
});

it('folds months independently and does not expand the same month in a different year', async () => {
  const user = userEvent.setup();
  const onOpenPeriod = vi.fn();
  const monthOf = (date: Date) => {
    if (date.getMonth() === 0) return { path: 'January.md', text: '## Monthly reflection\nFirst paragraph.\n\nLast paragraph.' };
    if (date.getMonth() === 1) return { path: 'February.md', text: '## Decisions\nTake the train.' };
    return {};
  };
  render(<SummaryPage today={day(2026, 0, 1)} days={[]} monthOf={monthOf} onOpenPeriod={onOpenPeriod} />);
  const january = screen.getByRole('button', { name: /January reflection/i });
  const february = screen.getByRole('button', { name: /February decisions/i });
  await user.click(january);
  expect(screen.getByText(/Last paragraph/)).toBeVisible();
  expect(february).toHaveAttribute('aria-expanded', 'false');
  await user.click(february);
  expect(screen.getByText('Take the train.')).toBeVisible();
  expect(january).toHaveAttribute('aria-expanded', 'true');
  await user.click(january);
  expect(screen.queryByText(/Last paragraph/)).toBeNull();
  expect(february).toHaveAttribute('aria-expanded', 'true');
  await user.click(screen.getByRole('button', { name: 'Previous summary year' }));
  expect(screen.getByRole('button', { name: /February decisions/i })).toHaveAttribute('aria-expanded', 'false');
  expect(onOpenPeriod).not.toHaveBeenCalled();
});

it('opens an existing note from the row on Command-click and never creates a missing note that way', async () => {
  const user = userEvent.setup();
  const onOpenPeriod = vi.fn();
  const monthOf = (date: Date) => date.getMonth() === 0 ? { path: 'January.md', text: '' } : {};
  render(<SummaryPage today={day(2026, 0, 1)} days={[]} monthOf={monthOf} onOpenPeriod={onOpenPeriod} />);
  await user.keyboard('{Meta>}');
  await user.click(screen.getByRole('heading', { name: 'January' }));
  await user.click(screen.getByRole('heading', { name: 'February' }));
  await user.keyboard('{/Meta}');
  expect(onOpenPeriod.mock.calls).toEqual([['month', day(2026, 0, 1), true]]);
  await user.click(screen.getAllByRole('button', { name: 'Create month' })[0]!);
  expect(onOpenPeriod).toHaveBeenLastCalledWith('month', day(2026, 1, 1), false);
});

it('keeps empty months folded and exposes section errors without opening the note', async () => {
  const user = userEvent.setup();
  const onOpenPeriod = vi.fn();
  const monthOf = (date: Date) => date.getMonth() === 0
    ? { path: 'January.md', text: '## Monthly reflection\nFirst\n## Monthly reflection\nSecond' }
    : { path: 'Blank.md', text: '## Monthly reflection\n   ' };
  render(<SummaryPage today={day(2026, 0, 1)} days={[]} monthOf={monthOf} onOpenPeriod={onOpenPeriod} />);
  expect(screen.getAllByText('No reflection written yet.')).toHaveLength(11);
  await user.click(screen.getByRole('button', { name: /January check month note/i }));
  expect(screen.getByText(/more than one Monthly reflection section/)).toBeVisible();
  expect(onOpenPeriod).not.toHaveBeenCalled();
});
