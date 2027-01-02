import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { day } from '../../lib/dates';
import { parseDay } from '../../lib/day';
import type { MediaEntry, MediaKind } from '../../lib/library';
import type { SummarySelection } from '../../lib/tabs';
import { YearDashboard } from './YearDashboard';

const dates = [day(2024, 0, 1), day(2024, 1, 28), day(2024, 1, 29), day(2025, 0, 1)];
const days = dates.map((date, i) => ({
  date, path: 'Note ' + i + '.md',
  day: parseDay(`---\nmood: ${i ? 2 : 5}\n---\n### Tasks\n- [x] #daily/code — Draft ${i} [minutes::60]\n\n> [!habits]\n> - [x] Walk\n`),
}));
const entry = (title: string, kind: MediaKind, date: string, rating: number): MediaEntry =>
  ({ title, kind, date, rating, year: '1984', path: title + '.md', genres: [], tracks: [] });
const library = new Map<MediaKind, MediaEntry[]>([
  ['film', [entry('Seven', 'film', '2024-01-03', 88), entry('Newer film', 'film', '2025-01-02', 100)]],
  ['book', [entry('Paper', 'book', '2024-12-31', 73)]],
]);

function setup() {
  const onOpenNote = vi.fn(), onOpenPeriod = vi.fn(), onSeeYear = vi.fn();
  function Page() {
    const [selection, set] = useState<SummarySelection>({ year: 2024, expandedMonths: [] });
    return <YearDashboard selection={selection} onSelectionChange={set} today={day(2025, 5, 1)}
      monthOf={date => date.getFullYear() === 2024 && date.getMonth() === 1 ? { path: 'February.md', text: '## Monthly reflection\nWriting daily.' } : {}}
      days={days} library={library} showHabits onOpenNote={onOpenNote} onOpenPeriod={onOpenPeriod} onSeeYear={onSeeYear} />;
  }
  render(<Page />);
  return { onOpenNote, onOpenPeriod, onSeeYear };
}

it('keeps charts, check-ins, activity, habits and folded summaries on the selected calendar year', async () => {
  const user = userEvent.setup();
  const { onOpenPeriod, onOpenNote, onSeeYear } = setup();
  const page = screen.getByTestId('year-dashboard');
  const chart = within(screen.getByRole('group', { name: 'Chart measure' }));
  expect(chart.getByRole('button', { name: /Focus time/ })).toHaveTextContent('3h 0m');
  expect(page.querySelector('[data-average="mood"] b')).toHaveTextContent('3');
  expect(page.querySelectorAll('.activity-dot')).toHaveLength(366);
  expect(page.querySelector('[data-date="2024-01-01"]')).toBeInTheDocument();
  expect(page.querySelector('[data-date="2024-12-31"]')).toBeInTheDocument();
  expect(page.querySelector('[data-date="2025-01-01"]')).toBeNull();
  expect(page.querySelector('[aria-label*="Walk · February 2024"]')).toHaveAttribute('title', expect.stringContaining('2/29 days'));
  expect(screen.getByTestId('activity-detail')).toHaveTextContent('Draft 2');
  fireEvent.click(screen.getByText('Open day →'), { metaKey: true });
  expect(onOpenNote).toHaveBeenCalledWith('Note 2.md', true);
  await user.click(chart.getByRole('button', { name: /Tasks done/ }));
  const bars = within(screen.getByRole('group', { name: 'Tasks done by month' }));
  fireEvent.click(bars.getByRole('button', { name: /February · 2/ }), { metaKey: true });
  expect(onOpenPeriod).toHaveBeenCalledWith('month', day(2024, 1, 1), true);
  expect(screen.queryByText('Writing daily.')).toBeNull();
  await user.click(screen.getByLabelText('February reflection'));
  expect(screen.getByText('Writing daily.')).toBeVisible();
  fireEvent.click(screen.getByLabelText('Previous review year'), { metaKey: true });
  expect(onSeeYear).toHaveBeenCalledWith(2023, true);
  await user.click(screen.getByText('This year'));
  expect(page.querySelector('h1')).toHaveTextContent('2025');
  expect(page.querySelectorAll('.activity-dot')).toHaveLength(365);
  expect(page).not.toHaveTextContent('Writing daily.');
  expect(page).toHaveTextContent('Newer film');
  expect(page).not.toHaveTextContent('Seven');
  await user.click(screen.getByLabelText('Next review year'));
  expect(page).toHaveTextContent('No daily notes recorded in 2026.');
  expect(page).toHaveTextContent('No library entries dated 2026.');
  expect(page.querySelectorAll('.activity-dot')).toHaveLength(0);
  expect(screen.getAllByTestId('summary-month')).toHaveLength(12);
});

it('sorts and filters the yearly shelf locally and opens an item in a new tab', async () => {
  const user = userEvent.setup();
  const { onOpenNote } = setup();
  const shelf = within(screen.getByRole('region', { name: 'Library in 2024' }));
  expect(shelf.getAllByTestId('cover-card').map(item => item.dataset.path)).toEqual(['Seven.md', 'Paper.md']);
  await user.selectOptions(shelf.getByLabelText('Sort yearly library'), 'recent');
  expect(shelf.getAllByTestId('cover-card')[0]).toHaveTextContent('Paper');
  await user.click(shelf.getByRole('button', { name: /Films/ }));
  fireEvent.click(shelf.getByTestId('cover-card'), { metaKey: true });
  expect(onOpenNote).toHaveBeenCalledWith('Seven.md', true);
});

it('compares monthly wheel ratings and reads comments by month or by sphere without opening or creating a note', async () => {
  const user = userEvent.setup();
  const onOpenNote = vi.fn(), onOpenPeriod = vi.fn();
  const monthOf = (date: Date) => {
    if (date.getFullYear() !== 2024) return {};
    if (date.getMonth() === 0) return { path: 'January.md', text: '### Spheres of Life\n- Career/Work: 0 — Starting over.\n- Finance: 8 — Saved for a trip.\n' };
    if (date.getMonth() === 2) return { path: 'March.md', text: '## Life area: Career/Work\n**Rating:** 7 / 10\n\nLaunched the studio.\n\nMore time outdoors.\n\n## Life area: Social\nFamily dinner.\n' };
    if (date.getMonth() === 3) return { path: 'April.md', text: '' };
    return {};
  };
  function Page() {
    const [selection, set] = useState<SummarySelection>({ year: 2024, expandedMonths: [] });
    return <YearDashboard selection={selection} onSelectionChange={set} today={day(2025, 0, 1)}
      monthOf={monthOf} days={[]} showHabits={false} onOpenNote={onOpenNote} onOpenPeriod={onOpenPeriod} onSeeYear={vi.fn()} />;
  }
  render(<Page />);
  const wheel = within(screen.getByRole('region', { name: 'Wheel of Life' }));
  expect(wheel.getByRole('button', { name: 'Year average' })).toHaveAttribute('aria-pressed', 'true');
  expect(wheel.getByText('2024 · 2 of 12 months rated')).toBeVisible();
  expect(wheel.getByLabelText('Select Career/Work, 3.5 out of 10')).toBeVisible();
  expect(wheel.getByLabelText('Year average · Finance · 8.0 out of 10 across 1 rated month')).toHaveTextContent('8.0');
  expect(wheel.getByLabelText('Year average · Social · Not rated')).toHaveTextContent('—');
  expect(wheel.getByText('March 2024')).toBeVisible();
  expect(wheel.getByLabelText('January · Career/Work · 0 out of 10 · Comment')).toHaveTextContent('0');
  expect(wheel.getByLabelText('February · Career/Work · Not rated')).toHaveTextContent('—');
  expect(wheel.queryByText('Starting over.')).toBeNull();
  await user.click(wheel.getByLabelText('Show January comments'));
  expect(wheel.getByRole('group', { name: 'Wheel of Life: monthly ratings' })).toBeVisible();
  expect(wheel.getByText('Starting over.')).toBeVisible();
  expect(wheel.getByText('Saved for a trip.')).toBeVisible();
  expect(wheel.queryByText('Family dinner.')).toBeNull();
  await user.click(wheel.getByLabelText('Select Career/Work, 0 out of 10'));
  expect(wheel.getByText('Starting over.')).toBeVisible();
  expect(wheel.getByText(/Launched the studio/)).toHaveTextContent('More time outdoors.');
  expect(wheel.queryByText('Saved for a trip.')).toBeNull();
  fireEvent.click(wheel.getByTitle('Open March note'), { metaKey: true });
  expect(onOpenNote.mock.calls).toEqual([['March.md', true]]);
  await user.click(wheel.getByLabelText('Show March comments'));
  expect(wheel.getByText('Family dinner.')).toBeVisible();
  const march = wheel.getByLabelText('March · Career/Work · 7 out of 10 · Comment');
  await user.click(march);
  await user.keyboard('{ArrowLeft}');
  expect(wheel.getByLabelText('February · Career/Work · Not rated')).toHaveFocus();
  expect(wheel.getByText('No monthly note for February.')).toBeVisible();
  expect(wheel.queryByText(/Open February note/)).toBeNull();
  await user.click(wheel.getByRole('button', { name: 'Year average' }));
  const mean = wheel.getByLabelText('Year average · Career/Work · 3.5 out of 10 across 2 rated months');
  expect(mean).toHaveAttribute('aria-pressed', 'true');
  await user.click(mean);
  expect(wheel.getByText('Starting over.')).toBeVisible();
  await user.keyboard('{ArrowRight}');
  expect(wheel.getByLabelText('January · Career/Work · 0 out of 10 · Comment')).toHaveFocus();
  await user.click(screen.getByLabelText('Next review year'));
  expect(screen.getByText(/No Wheel of Life ratings or comments recorded in 2025/)).toBeVisible();
  expect(onOpenPeriod).not.toHaveBeenCalled();
});

it('ranks every category by duration and uses the whole selected year for percentages', async () => {
  const user = userEvent.setup();
  const tasks = ['code', 'leisure', 'book', 'sport', 'study', 'math']
    .map((category, i) => `- [x] #daily/${category} — Task [minutes::${i === 0 ? 75 : 15}]`);
  const entries = [
    { date: day(2024, 0, 1), day: parseDay('### Tasks\n' + tasks.join('\n')) },
    { date: day(2025, 0, 1), day: parseDay('### Tasks\n- [x] #daily/code — Other year [minutes::150]') },
  ];
  render(<YearDashboard selection={{ year: 2024, expandedMonths: [] }} onSelectionChange={vi.fn()} today={day(2025, 1, 1)}
    monthOf={() => ({})} days={entries} showHabits={false} onOpenNote={vi.fn()} onOpenPeriod={vi.fn()} onSeeYear={vi.fn()} />);
  const button = screen.getByRole('button', { name: 'View more' });
  await user.click(button);
  const dialog = within(screen.getByRole('dialog', { name: 'Focus ranking' }));
  expect(dialog.getByText('2024 · 2h 30m focused · 6 categories')).toBeVisible();
  const rows = dialog.getAllByRole('listitem');
  expect(rows).toHaveLength(6);
  expect(rows[0]).toHaveTextContent('code');
  expect(rows[0]).toHaveTextContent('1h 15m');
  expect(rows[0]).toHaveTextContent('50.00%');
  expect(dialog.getAllByText('10.00%')).toHaveLength(5);
  await user.click(dialog.getByRole('button', { name: 'Close focus ranking' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(button).toHaveFocus();
  await user.click(button);
  fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('shows monthly values in the daily bands, with a weighted year average and gaps instead of zeros', () => {
  const entries = ['sleep: 6.5\nfocus: 4\nenergy: 3\nmood: 2\nsoc: 7', 'sleep: 7\nfocus: 0', 'sleep: 8\nfocus: 2']
    .map((fields, i) => ({ date: day(2024, i === 0 ? 0 : 1, i + 1), day: parseDay(`---\n${fields}\n---\n`) }));
  render(<YearDashboard selection={{ year: 2024, expandedMonths: [] }} onSelectionChange={vi.fn()} today={day(2024, 1, 1)}
    monthOf={() => ({})} days={entries} scales={{ soc: 10 }} showHabits={false} onOpenNote={vi.fn()} onOpenPeriod={vi.fn()} onSeeYear={vi.fn()} />);
  const table = within(screen.getByRole('table'));
  expect(table.getByLabelText('January · Sleep · 6.5h · Okay')).toHaveAttribute('data-status', 'yellow');
  expect(table.getByLabelText('February · Sleep · 7.5h · Good')).toHaveTextContent('7.5');
  expect(table.getByLabelText('Year average · Sleep · 7.17h · Good')).toHaveTextContent('7.17h');
  expect(table.getByLabelText('January · Focus · 4 / 5 · Good')).toHaveAttribute('data-status', 'green');
  expect(table.getByLabelText('January · Energy · 3 / 5 · Okay')).toHaveAttribute('data-status', 'yellow');
  expect(table.getByLabelText('January · Mood · 2 / 5 · Poor')).toHaveAttribute('data-status', 'red');
  expect(table.getByLabelText('January · Social · 7 / 10 · Good')).toHaveAttribute('data-status', 'green');
  expect(table.getByLabelText('February · Focus · 2 / 5 · Poor')).toHaveTextContent('2.0');
  expect(table.getByLabelText('March · Sleep · No data')).toHaveTextContent('—');
  expect(screen.queryByRole('button', { name: 'View more' })).toBeNull();
});
