import { waitFor } from '@testing-library/react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { useState } from 'react';
import { day } from '../../lib/dates';
import { parseDay } from '../../lib/day';
import { changeHabit, newHabit, readHabit, type Habit } from '../../lib/habits';
import { HabitsPage, type HabitsPageProps } from './HabitsPage';

const TODAY = day(2026, 10, 2);
const create = () => { const n = newHabit('No sweets', '2026-11-01', 'habit-sweets-001'); return readHabit(n.path, n.text)!; };
const entries = [{ date: day(2026, 10, 1), day: parseDay('> [!habits]\n> - [x] No sweets\n') }];
const props = (): HabitsPageProps => ({ habits: [create()], problems: [], days: entries, today: TODAY, onCreate: vi.fn(async () => {}), onLifecycle: vi.fn(async () => {}), onComplete: vi.fn(async () => {}), onMeasure: vi.fn(async () => {}), onOpenDay: vi.fn(), onOpenNote: vi.fn() });

it('creates a habit with a chosen date and retains a failed creation draft', async () => {
  const user = userEvent.setup();const p = props();p.habits = [];p.days = [];
  p.onCreate = vi.fn().mockRejectedValueOnce(new Error('The vault is read-only.')).mockResolvedValue(undefined);
  render(<HabitsPage {...p} />);
  await user.click(screen.getByRole('button', { name: /New habit/ }));
  await user.type(screen.getByLabelText('Habit name'), 'Read a chapter');
  fireEvent.change(screen.getByTestId('habit-effective-date'), { target: { value: '2026-11-03' } });
  await user.click(screen.getByRole('button', { name: 'Save habit' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('read-only');
  expect(screen.getByLabelText('Habit name')).toHaveValue('Read a chapter');
  await user.click(screen.getByRole('button', { name: 'Save habit' }));
  expect(p.onCreate).toHaveBeenLastCalledWith('Read a chapter', '2026-11-03', undefined);
});

it('archives, views history and reactivates the same habit with an explicit streak choice', async () => {
  const user = userEvent.setup();const lifecycle = vi.fn();
  function Page() {
    const [habit, setHabit] = useState<Habit>(create());
    return <HabitsPage {...props()} habits={[habit]} onLifecycle={(shown, change) => { lifecycle(shown.id, change);setHabit(readHabit(shown.path!, changeHabit(shown.source!, shown, change))!);return Promise.resolve(); }} />;
  }
  render(<Page />);
  expect(screen.getByTestId('habit-detail')).toHaveTextContent('Best streak1 day');
  await user.click(screen.getByRole('button', { name: 'Archive' }));
  expect(screen.getByText(/Previous check-ins/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Archive habit' }));
  expect(lifecycle).toHaveBeenLastCalledWith('habit-sweets-001', { kind: 'archive', date: '2026-11-02' });
  expect(screen.getByRole('button', { name: 'Archived1' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByTestId('habit-detail')).toHaveTextContent('Best streak1 day');
  await user.click(screen.getByRole('button', { name: 'Calendar' }));
  expect(screen.getByRole('button', { name: '1 Nov 2026: Completed' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Reactivate' }));
  await user.click(screen.getByRole('radio', { name: /Start fresh/ }));
  await user.click(screen.getByRole('button', { name: 'Save habit' }));
  expect(lifecycle).toHaveBeenLastCalledWith('habit-sweets-001', { kind: 'resume', date: '2026-11-02', restart: true });
  expect(screen.getByRole('button', { name: 'Active1' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByTestId('habit-detail')).toHaveTextContent('Best streak1 day');
});

it('offers older habits for continuation and keeps their history separate from the active list', async () => {
  const user = userEvent.setup();const p = props();p.habits = [];
  render(<HabitsPage {...p} />);
  expect(screen.getByRole('button', { name: 'Continue 1 habit' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'History1' }));
  expect(within(screen.getByTestId('habit-detail')).getByRole('heading', { name: 'No sweets' })).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Continue tracking' }));
  await user.click(screen.getByRole('button', { name: 'Save habit' }));
  expect(p.onCreate).toHaveBeenCalledWith('No sweets', '2026-11-02', expect.objectContaining({ id: 'legacy:no sweets' }));
});

it('prevents duplicate clicks during a completion write and surfaces the rejection', async () => {
  const user = userEvent.setup();const p = props();let finish: (() => void) | undefined;
  p.onComplete = vi.fn(() => new Promise<void>((_resolve, reject) => { finish = () => reject(new Error('This completion changed outside Epizen.')); }));
  render(<HabitsPage {...p} />);
  const button = screen.getByRole('button', { name: /Mark today complete/ });
  await user.click(button);expect(button).toBeDisabled();
  act(() => finish?.());
  expect(await screen.findByRole('alert')).toHaveTextContent('changed outside');
  expect(button).toBeEnabled();
});

it('checks in directly from a habit card without opening its history first', async () => {
  const user = userEvent.setup();const p = props();render(<HabitsPage {...p} />);
  await user.click(screen.getByRole('button', { name: 'Complete today for No sweets' }));
  expect(p.onComplete).toHaveBeenCalledWith(TODAY, expect.objectContaining({ id: 'habit-sweets-001' }), false, true);
});

it('contains the creation dialog focus and cancels without creating a note', async () => {
  const user = userEvent.setup();const p = props();render(<HabitsPage {...p} />);
  const add = screen.getByRole('button', { name: /New habit/ });
  await user.click(add);
  const dialog = screen.getByRole('dialog', { name: 'New habit' });
  expect(within(dialog).getByLabelText('Habit name')).toHaveFocus();
  await user.type(within(dialog).getByLabelText('Habit name'), 'Read a chapter');
  within(dialog).getByRole('button', { name: 'Save habit' }).focus();
  await user.tab();
  expect(within(dialog).getByLabelText('Habit name')).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(add).toHaveFocus();expect(p.onCreate).not.toHaveBeenCalled();
});

it('shows a partial target as recorded progress, accepts a zero measurement, and exposes its monthly total', async () => {
  const user = userEvent.setup();
  const p = props();
  const note = newHabit('Drink water', '2026-11-01', 'water-daily-001', undefined, { kind: 'goal', unit: 'glasses', target: 8 });
  p.habits = [readHabit(note.path, note.text)!];
  p.days = [{ date: TODAY, day: parseDay('> [!habits]\n> - [ ] Drink water [habit::water-daily-001] [habit_value::0]') }];
  render(<HabitsPage {...p} />);
  await user.click(screen.getByRole('button', { name: 'Overview' }));
  expect(screen.getByRole('img', { name: /Daily progress, last 14 days in glasses/ })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Add one to Drink water' }));
  expect(p.onMeasure).toHaveBeenCalledWith(TODAY, p.habits[0], 0, 1);
  await user.click(screen.getByRole('button', { name: 'Calendar' }));
  expect(screen.getByRole('button', { name: '2 Nov 2026: Partial' })).toBeVisible();
  expect(screen.getByText('0 completions this month')).toBeVisible();
});

it('selects a past calendar date and checks in without opening its note', async () => {
  const user = userEvent.setup();
  const p = props();
  p.days = [];
  render(<HabitsPage {...p} />);
  await user.click(screen.getByRole('button', { name: '1 Nov 2026: Not completed' }));
  expect(screen.getByRole('button', { name: '1 Nov 2026, 0 of 1 complete' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: '3 Nov 2026: Future' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Mark 1 Nov complete' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Complete 1 Nov for No sweets' }));
  expect(p.onComplete).toHaveBeenCalledWith(day(2026, 10, 1), p.habits[0], false, true);
  expect(p.onOpenDay).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Open daily note' }));
  expect(p.onOpenDay).toHaveBeenCalledWith(day(2026, 10, 1));
});

it('keeps a chosen life area and custom league after a failed save', async () => {
  const user = userEvent.setup();
  const p = props();
  const save = vi.fn<NonNullable<HabitsPageProps['onSaveReward']>>().mockRejectedValueOnce(new Error('Changed outside Epizen')).mockResolvedValue(undefined);
  render(<HabitsPage {...p} onSaveReward={save} />);
  await user.click(screen.getByRole('button', { name: 'XP settings for No sweets' }));
  const dialog = within(screen.getByRole('dialog'));
  await user.selectOptions(dialog.getByLabelText('Life area'), 'personal-growth');
  await user.clear(dialog.getByLabelText('League 2 streak days'));
  await user.type(dialog.getByLabelText('League 2 streak days'), '21');

  expect(await dialog.findByRole('alert')).toHaveTextContent('Changed outside Epizen');
  expect(dialog.getByLabelText('Life area')).toHaveValue('personal-growth');
  await user.click(dialog.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  const [habit, reward] = save.mock.lastCall!;
  expect(habit).toEqual(p.habits[0]);
  expect(reward).toMatchObject({ base: 10, area: 'personal-growth' });
  expect(reward.leagues).toContainEqual({ days: 21, percent: 200 });
});

it('finds generated icons by keyword and saves a selection through the appearance dialog', async () => {
  const user = userEvent.setup();
  const save = vi.fn<NonNullable<HabitsPageProps['onPersonalize']>>().mockResolvedValue(undefined);
  render(<HabitsPage {...props()} onPersonalize={save} />);
  await user.click(screen.getByRole('button', { name: 'Personalize' }));
  const search = screen.getByRole('searchbox', { name: 'Search icons' });
  await user.type(search, 'unmatched phrase');
  expect(screen.getByText('No matching icons.')).toBeVisible();
  await user.clear(search);
  await user.type(search, 'walk steps');
  expect(screen.queryByRole('button', { name: 'Open book' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Running shoe' }));
  expect(screen.getByRole('button', { name: 'Running shoe' })).toHaveAttribute('aria-pressed', 'true');
  await user.click(screen.getByRole('button', { name: 'Done' }));
  expect(save.mock.lastCall?.[1]).toEqual({ color: undefined, icon: 'running-shoe' });
});

it('confirms a specific habit, preserves it on cancellation and handles conflicts', async () => {
  const user = userEvent.setup();
  const remove = vi.fn<NonNullable<HabitsPageProps['onDelete']>>().mockRejectedValueOnce(new Error('A daily note changed.'));
  const p = props();
  const view = render(<HabitsPage {...p} onDelete={remove} />);
  await user.click(screen.getByRole('button', { name: 'Delete No sweets' }));
  await user.click(within(screen.getByRole('dialog', { name: 'Delete No sweets?' })).getByRole('button', { name: 'Cancel' }));
  expect(remove).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Delete No sweets' }));
  await user.click(screen.getByRole('button', { name: 'Delete habit' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('A daily note changed.');
  expect(remove).toHaveBeenCalledWith(p.habits[0]);
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  const habit = p.habits[0]!;
  const archived = readHabit(habit.path!, changeHabit(habit.source!, habit, { kind: 'archive', date: '2026-11-02' }))!;
  view.rerender(<HabitsPage {...p} habits={[archived]} onDelete={remove} />);
  await user.click(screen.getByRole('button', { name: 'Archived1' }));
  expect(screen.queryByRole('button', { name: 'Delete No sweets' })).toBeNull();
});

it('updates the selected day progress from the week without writing a check-in', async () => {
  const p = props();
  render(<HabitsPage {...p} />);
  const progress = () => screen.getByRole('progressbar', { name: 'Selected day progress' });
  expect(progress()).toHaveAttribute('value', '0');
  await userEvent.click(screen.getByRole('button', { name: '1 Nov 2026, 1 of 1 complete' }));
  expect(progress()).toHaveAttribute('value', '1');
  expect(progress()).toHaveAttribute('max', '1');
  await userEvent.click(within(screen.getByRole('region', { name: 'Habit check-in dates' })).getByRole('button', { name: 'Today' }));
  expect(progress()).toHaveAttribute('value', '0');
  expect(p.onComplete).not.toHaveBeenCalled();
});
