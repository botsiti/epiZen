import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { addDays, sameDay, today } from '../../lib/dates';
import { parseDay } from '../../lib/day';
import { initialTimer, pause, start, type TimerState } from '../../lib/timer';
import { parseQuests } from '../../lib/quests';
import type { DayEntry } from '../../lib/rollup';
import { PeriodicPage } from './PeriodicPage';
import type { PeriodicActions, PeriodicSpec } from './types';

vi.mock('../../lib/api', () => ({ readImage: vi.fn(() => Promise.resolve(new ArrayBuffer(0))) }));

// Numbers show their value at once, as in the e2e run.
beforeAll(() => {
  document.documentElement.dataset.motion = 'off';
});

// demo-vault/Calendar/2026/days 2026/14.08.2026.md, shortened.
const DAY = `---
done: 60
sleep: 6.1
focus: 9
energy: 7
mood: 9
soc: 5
---

> [!tldr]+ **Summary of the day:**
> Busy but calm.

>[!habits]- Habits
> - [ ] no sweet
> - [x] no news

## Friday, August 14th, 2026

### Tasks
- [ ] #daily/code — refactor the settings screen [minutes::58]
    - 09:26–10:24
- [x] #daily/sport — gym: upper body [minutes::61]
    - 12:35–13:06
    - 13:43–14:13

**Gratitude practice:** a good book
`;

const DATE = new Date(2026, 7, 14);
const dayOf = (date: Date): DayEntry => (sameDay(date, DATE) ? { date, path: 'd.md', day: parseDay(DAY) } : { date });
const spec = (period: PeriodicSpec['period'], date = DATE): PeriodicSpec => ({
  period,
  date,
  dayOf,
  weekOf: () => ({}),
  exists: () => false,
  scales: { mood: 10, energy: 10, focus: 10, soc: 10, done: 100, sleep: 10 },
  media: new Map(),
  categories: ['code', 'sport'],
  quests: [],
  art: () => undefined,
});
const actions = (): PeriodicActions => ({
  onOpenPeriod: vi.fn(),
  onOpenNote: vi.fn(),
  onEdit: vi.fn(),
  onToggle: vi.fn(),
  onSetProperty: vi.fn(),
  onAddTask: vi.fn(),
  onToggleSubtask: vi.fn(),
  onAddSubtask: vi.fn(() => Promise.resolve(undefined)),
  onEditSubtask: vi.fn(() => Promise.resolve(undefined)),
  onDeleteSubtask: vi.fn(() => Promise.resolve(undefined)),
  onSetSummary: vi.fn().mockResolvedValue(undefined),
  onSetMinutes: vi.fn(),
  onEditTask: vi.fn<PeriodicActions['onEditTask']>((task) => Promise.resolve(task)),
  onDeleteTask: vi.fn(),
  onFocus: vi.fn(),
  onAddRecord: vi.fn(),
  onUpdateRecord: vi.fn(),
  onDeleteRecord: vi.fn(),
  onQuestToggle: vi.fn(),
  onQuestProgress: vi.fn(),
  onQuestChange: vi.fn(() => Promise.resolve(undefined)),
  onAddQuest: vi.fn(() => Promise.resolve(undefined)),
  onSetSection: vi.fn(() => Promise.resolve(undefined)),
  onSetMonthlySection: vi.fn(() => Promise.resolve(undefined)),
  onRecoverMonthlySection: vi.fn(),
  onImportExpensePhoto: vi.fn(() => Promise.resolve('image.png')),
});

describe('the day page', () => {
  it("shows the day's totals and words", () => {
    render(<PeriodicPage spec={spec('day')} path="Calendar/14.08.2026.md" text={DAY} actions={actions()} />);
    expect(screen.getByTestId('hero-title')).toHaveTextContent('14 August');
    expect(screen.getByTestId('note-title')).toHaveTextContent('14.08.2026');
    // One of the two tasks is ticked: plan done is worked out, not typed.
    expect(screen.getByTestId('tile-plan')).toHaveTextContent('50%');
    expect(screen.getByTestId('tile-plan')).toHaveTextContent('1 of 2 tasks');
    expect(screen.getByTestId('tile-time')).toHaveTextContent('1h 59m');
    expect(screen.getByTestId('tile-habits')).toHaveTextContent('1 / 2');
    expect(screen.getByTestId('hero')).toHaveTextContent('Busy but calm.');
  });

  it('associates each daily habit with its own streaks without changing its check-in action', async () => {
    const user = userEvent.setup(), act = actions();
    render(<PeriodicPage spec={{ ...spec('day'), habitStats: { 'no sweet': { current: 4, best: 12 } } }}
      path="d.md" text={DAY} actions={act} />);
    await user.click(screen.getByRole('tab', { name: 'Habits' }));
    const habit = screen.getByRole('button', { name: 'no sweet' });
    expect(habit).toHaveAccessibleDescription(/Current streak 4d.*Record streak 12d/);
    expect(screen.getByRole('button', { name: 'no news' })).toHaveAccessibleDescription(/Current streak 1d.*Record streak 1d/);
    await user.click(habit);
    expect(act.onToggle).toHaveBeenCalledWith(expect.objectContaining({ label: 'no sweet' }));
    await user.click(screen.getByRole('tab', { name: 'Overview' }));
  });

  it('tracks a running or paused round in both task lists without offering to restart it', async ({ onTestFinished }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => { vi.useRealTimers(); });
    const user = userEvent.setup(), act = actions();
    const text = DAY.replace('[x] #daily/sport', '[ ] #daily/sport');
    const task = { path: 'd.md', day: '2026-08-14', line: 18, category: 'code', label: 'refactor the settings screen' };
    const at = Date.now();
    const timer = start(initialTimer(), at, { id: 'tray', task, mode: 'pomodoro', minutes: 25 });
    const page = (state: TimerState) => <PeriodicPage spec={{ ...spec('day'), focusToday: DATE, focusSession: state.session }}
      path="d.md" text={text} actions={act} />;
    const { rerender } = render(page(timer));
    expect(screen.getByRole('timer', { name: 'Pomodoro remaining' })).toBeVisible();
    await user.click(screen.getByRole('tab', { name: 'Tasks' }));
    const row = within(screen.getByText(task.label).closest('li')!);
    expect(row.queryByTestId('task-quick-focus')).toBeNull();
    expect(row.getByRole('timer')).toHaveTextContent('25:00');
    expect(screen.getByRole('button', { name: /Focus on gym/ })).toBeInTheDocument();
    rerender(page(pause(timer, at + 65_000)));
    expect(row.getByRole('timer')).toHaveTextContent('Paused 23:55');
    await user.click(row.getByTestId('task-more'));
    expect(screen.getByText('Focus paused')).toBeVisible();
    expect(screen.queryByTestId('focus-pomodoro')).toBeNull();
    await user.keyboard('{Escape}');
    rerender(page(initialTimer()));
    expect(row.queryByRole('timer')).toBeNull();
    expect(row.getByTestId('task-quick-focus')).toBeInTheDocument();
    expect(act.onFocus).not.toHaveBeenCalled();
    await user.click(screen.getByRole('tab', { name: 'Overview' }));
  });

  it('hides calendar-only categories on both daily task lists and restores the original tasks when unchecked', async () => {
    const user = userEvent.setup(), act = actions(), base = spec('day');
    const page = (hidden: string[]) => <PeriodicPage spec={{ ...base, calendarOnlyCategories: hidden }}
      path="d.md" text={DAY} actions={act} />;
    const view = render(page(['sport']));
    await user.click(screen.getByRole('tab', { name: 'Overview' }));
    expect(screen.queryByText('gym: upper body')).toBeNull();
    expect(screen.getByText('refactor the settings screen')).toBeVisible();
    await user.click(screen.getByRole('tab', { name: 'Tasks' }));
    expect(screen.queryByText('gym: upper body')).toBeNull();
    view.rerender(page([]));
    expect(screen.getByText('gym: upper body')).toBeVisible();
    expect(act.onEditTask).not.toHaveBeenCalled();
    expect(act.onDeleteTask).not.toHaveBeenCalled();
    await user.click(screen.getByRole('tab', { name: 'Overview' }));
  });

  it('sets a number from a tap, a typed number, and refuses one out of range', async () => {
    const user = userEvent.setup();
    const act = actions();
    render(<PeriodicPage spec={spec('day')} path="d.md" text={DAY} actions={act} />);
    const checkIn = screen.getByTestId('check-in');
    await user.click(within(checkIn).getByRole('radio', { name: 'Mood 3' }));
    expect(act.onSetProperty).toHaveBeenCalledWith('mood', '3');

    const sleep = within(checkIn).getByLabelText('Sleep hours');
    const minutes = within(checkIn).getByLabelText('Sleep minutes');
    expect(sleep).toHaveValue('6');
    expect(minutes).toHaveValue('6');
    await user.clear(sleep);
    await user.type(sleep, '7');
    await user.clear(minutes);
    await user.type(minutes, '30{Enter}');
    expect(act.onSetProperty).toHaveBeenLastCalledWith('sleep', '7.5');

    await user.clear(sleep);
    await user.type(sleep, '30{Enter}');
    expect(act.onSetProperty).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('alert')).toHaveTextContent('Sleep hours must be a whole number from 0 to 24.');
    expect(within(checkIn).queryByLabelText('Plan done')).not.toBeInTheDocument();
  });

  it('writes the summary in place: a click opens it, leaving the field saves it', async () => {
    const user = userEvent.setup();
    const act = actions();
    render(<PeriodicPage spec={spec('day')} path="d.md" text={DAY} actions={act} />);
    expect(screen.getByTestId('summary')).toBeInTheDocument();
    expect(screen.queryByTestId('summary-field')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('summary'));
    const field = screen.getByTestId('summary-field');
    expect(screen.queryByTestId('summary')).not.toBeInTheDocument();
    expect(field).toHaveValue('Busy but calm.');

    await user.clear(field);
    await user.type(field, 'Shipped the page.');
    await user.tab();
    await waitFor(() => expect(act.onSetSummary).toHaveBeenCalledWith('Shipped the page.', 'Busy but calm.'));
    await waitFor(() => {
      expect(screen.getByTestId('summary')).toBeInTheDocument();
      expect(screen.queryByTestId('summary-field')).not.toBeInTheDocument();
    });

    // Re-opening and closing with Escape or Cmd+Enter never leaves both elements mounted.
    await user.click(screen.getByTestId('summary'));
    expect(screen.getByTestId('summary-field')).toBeInTheDocument();
    expect(screen.queryByTestId('summary')).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.getByTestId('summary')).toBeInTheDocument();
      expect(screen.queryByTestId('summary-field')).not.toBeInTheDocument();
    });

    await user.click(screen.getByTestId('summary'));
    expect(screen.getByTestId('summary-field')).toBeInTheDocument();
    expect(screen.queryByTestId('summary')).not.toBeInTheDocument();
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    await waitFor(() => {
      expect(screen.getByTestId('summary')).toBeInTheDocument();
      expect(screen.queryByTestId('summary-field')).not.toBeInTheDocument();
    });
  });

  it('recovers from a Summary disk conflict via explicit overwrite using the refreshed disk text', async () => {
    const user = userEvent.setup();
    const act = actions();
    vi.mocked(act.onSetSummary)
      .mockResolvedValueOnce('The daily summary changed on disk.')
      .mockResolvedValueOnce(undefined);
    const { rerender } = render(<PeriodicPage spec={spec('day')} path="d.md" text={DAY} actions={act} />);

    await user.click(screen.getByTestId('summary'));
    const field = screen.getByTestId('summary-field');
    await user.clear(field);
    await user.type(field, 'My draft summary.');
    await user.tab();
    await waitFor(() => expect(screen.getByTestId('summary-error')).toBeInTheDocument());

    // External disk edit reloads text prop with a different summary.
    const externalDay = DAY.replace('> Busy but calm.', '> External edit.');
    rerender(<PeriodicPage spec={spec('day')} path="d.md" text={externalDay} actions={act} />);
    expect(screen.getByTestId('summary-error')).toHaveTextContent('External edit.');

    await user.click(screen.getByTestId('summary-overwrite'));
    await waitFor(() =>
      expect(act.onSetSummary).toHaveBeenLastCalledWith('My draft summary.', 'External edit.'),
    );
  });

  it('ticks a task, and adds one in the chosen category', async () => {
    const user = userEvent.setup();
    const act = actions();
    render(<PeriodicPage spec={spec('day')} path="d.md" text={DAY} actions={act} />);
    await user.click(screen.getAllByTestId('dash-task')[0] as HTMLElement);
    expect(act.onToggle).toHaveBeenCalledWith(expect.objectContaining({ line: 19, done: false }));

    await user.click(screen.getByRole('tab', { name: 'Tasks' }));
    expect(screen.getByTestId('composer-text')).toHaveFocus();
    await user.click(screen.getByTestId('composer-category-trigger'));
    await user.click(screen.getByRole('radio', { name: 'sport' }));
    expect(screen.getByTestId('composer-text')).toHaveFocus();
    await user.keyboard('evening run');
    // A new task has no minutes yet: they go on tasks already on the list.
    expect(screen.queryByTestId('composer-minutes')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('composer-add'));
    expect(act.onAddTask).toHaveBeenCalledWith('sport', 'evening run');
    expect(screen.getByTestId('composer-text')).toHaveFocus();
    await user.keyboard('morning run{Enter}');
    expect(act.onAddTask).toHaveBeenLastCalledWith('sport', 'morning run');

    const [first] = screen.getAllByTestId('task-minutes');
    await user.click(first as HTMLElement);
    const field = screen.getByTestId('task-minutes-field');
    await user.clear(field);
    await user.type(field, '75{Enter}');
    expect(act.onSetMinutes).toHaveBeenCalledWith(expect.objectContaining({ line: 19 }), 75);
  });

  it('offers every category in a compact popover and supports keyboard selection when adding a task', async () => {
    const user = userEvent.setup();
    const act = actions();
    const categories = ['code', 'business', 'sport', 'kaizen', 'meditation', 'leisure', 'book', 'english', 'biology', 'cinema', 'extra'];
    render(<PeriodicPage spec={{ ...spec('day'), categories }} path="d.md" text={DAY} actions={act} />);
    await user.click(screen.getByRole('tab', { name: 'Tasks' }));
    // Compact on arrival: category grid stays collapsed behind its pill until opened.
    expect(screen.queryByTestId('composer-category-menu')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('composer-category-trigger'));
    const last = screen.getByRole('radio', { name: 'extra' });
    await user.click(last);
    expect(screen.queryByTestId('composer-category-menu')).not.toBeInTheDocument();
    expect(screen.getByTestId('composer-category-trigger')).toHaveTextContent('extra');
    expect(screen.getByTestId('composer-text')).toHaveFocus();
    // Tab reaches the category pill; ArrowRight / ArrowLeft cycle categories cleanly.
    await user.tab();
    expect(screen.getByTestId('composer-category-trigger')).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByTestId('composer-category-trigger')).toHaveTextContent('code');
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByTestId('composer-category-trigger')).toHaveTextContent('extra');
    await user.type(screen.getByTestId('composer-text'), 'A new task{Enter}');
    expect(act.onAddTask).toHaveBeenCalledWith('extra', 'A new task');
    expect(screen.getByTestId('composer-text')).toHaveValue('');
  });

  it('creates tasks with draft steps and supports adding, ticking, editing and deleting subtasks inline', async () => {
    const user = userEvent.setup();
    const act = actions();
    const DAY_WITH_STEPS = DAY.replace(
      '    - 09:26–10:24\n',
      '    - 09:26–10:24\n    - [x] Draft release notes\n    - [ ] Run test suite\n',
    );
    render(<PeriodicPage spec={spec('day')} path="d.md" text={DAY_WITH_STEPS} actions={act} />);
    await user.click(screen.getByRole('tab', { name: 'Tasks' }));

    // Existing subtasks render inside the parent task card with progress indicator.
    const firstCard = screen.getAllByTestId('task-card')[0]!;
    expect(within(firstCard).getByTestId('task-subtasks-toggle')).toHaveTextContent('1/2');
    const stepTicks = within(firstCard).getAllByTestId('subtask-tick');
    expect(stepTicks).toHaveLength(2);
    await user.click(stepTicks[1]!);
    expect(act.onToggleSubtask).toHaveBeenCalledWith(expect.objectContaining({ label: 'Run test suite', done: false }));

    // Inline add step on an existing task.
    await user.click(within(firstCard).getByTestId('task-add-subtask'));
    await user.type(within(firstCard).getByTestId('subtask-add-input'), 'Tag release{Enter}');
    expect(act.onAddSubtask).toHaveBeenCalledWith(expect.objectContaining({ label: 'refactor the settings screen' }), 'Tag release');

    // Inline edit & delete subtask.
    await user.click(within(firstCard).getByRole('button', { name: 'Run test suite' }));
    const editStep = within(firstCard).getByTestId('subtask-edit-input');
    await user.clear(editStep);
    await user.type(editStep, 'Run full check{Enter}');
    expect(act.onEditSubtask).toHaveBeenCalledWith(expect.objectContaining({ label: 'Run test suite' }), 'Run full check');
    await user.click(within(firstCard).getByRole('button', { name: 'Delete step Draft release notes' }));
    expect(act.onDeleteSubtask).toHaveBeenCalledWith(expect.objectContaining({ label: 'Draft release notes' }));

    // Create a brand new task with multiple draft steps from the composer.
    await user.type(screen.getByTestId('composer-text'), 'Ship v0.26');
    await user.click(screen.getByTestId('composer-steps-toggle'));
    await user.type(screen.getByTestId('composer-step-input'), 'Write changelog{Enter}');
    await user.type(screen.getByTestId('composer-step-input'), 'Smoke test app{Enter}');
    await user.click(screen.getByTestId('composer-add'));
    expect(act.onAddTask).toHaveBeenCalledWith('code', 'Ship v0.26', undefined, ['Write changelog', 'Smoke test app']);
  });

  it('shows a task card’s minutes, not its time blocks', async () => {
    const user = userEvent.setup();
    render(<PeriodicPage spec={spec('day')} path="d.md" text={DAY} actions={actions()} />);
    await user.click(screen.getByRole('tab', { name: 'Tasks' }));
    const card = screen.getAllByTestId('task-card')[1] as HTMLElement;
    expect(within(card).getByTestId('task-minutes')).toHaveTextContent('1h 1m');
    expect(card).not.toHaveTextContent('12:35');
  });

  it('keeps focus and the full edit when renaming one of two identical draft steps', async () => {
    const user = userEvent.setup();
    const act = actions();
    render(<PeriodicPage spec={spec('day')} path="d.md" text={DAY} actions={act} />);
    await user.click(screen.getByRole('tab', { name: 'Tasks' }));
    await user.type(screen.getByTestId('composer-text'), 'Prepare meeting');
    await user.click(screen.getByTestId('composer-steps-toggle'));
    await user.type(screen.getByTestId('composer-step-input'), 'Draft{Enter}Draft{Enter}');
    const first = screen.getByLabelText('Step 1');
    await user.type(first, ' agenda');
    expect(first).toHaveFocus();
    await user.click(screen.getByTestId('composer-add'));
    expect(act.onAddTask).toHaveBeenCalledWith('code', 'Prepare meeting', undefined, ['Draft agenda', 'Draft']);
  });

  it('edits and deletes a task from a right-click, on any day', async () => {
    const user = userEvent.setup();
    const act = actions();
    render(<PeriodicPage spec={spec('day')} path="d.md" text={DAY} actions={act} />);
    await user.click(screen.getByRole('tab', { name: 'Tasks' }));
    fireEvent.contextMenu(screen.getAllByTestId('task-card')[0] as HTMLElement);
    // Not today: focus isn't on offer, editing is.
    expect(screen.queryByTestId('focus-start')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('focus-menu-edit'));
    const words = screen.getByTestId('edit-task-text');
    expect(words).toHaveValue('refactor the settings screen');
    await user.clear(words);
    await user.type(words, 'refactor settings');
    await user.click(within(screen.getByTestId('edit-task')).getByRole('radio', { name: 'sport' }));
    const minutes = screen.getByTestId('edit-task-minutes');
    await user.clear(minutes);
    await user.type(minutes, '1.5');
    expect(screen.queryByTestId('edit-task-save')).not.toBeInTheDocument();
    expect(minutes).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByTestId('edit-task')).toHaveTextContent('whole number from 0 to 1440');
    await user.clear(minutes);
    await user.type(minutes, '40');
    await user.click(screen.getByRole('button', { name: '+15' }));
    await user.click(screen.getByTestId('edit-task-close'));
    expect(act.onEditTask).toHaveBeenLastCalledWith(expect.objectContaining({ line: 19 }), { words: 'refactor settings', category: 'sport', minutes: 55 });
    await waitFor(() => expect(screen.queryByTestId('edit-task')).not.toBeInTheDocument());

    fireEvent.contextMenu(screen.getAllByTestId('task-card')[1] as HTMLElement);
    await user.click(screen.getByTestId('focus-menu-delete-task'));
    expect(screen.getByTestId('delete-task')).toHaveTextContent('with its 1h 1m and 2 time blocks');
    await user.click(screen.getByRole('button', { name: 'Keep' }));
    expect(act.onDeleteTask).not.toHaveBeenCalled();
    fireEvent.contextMenu(screen.getAllByTestId('task-card')[1] as HTMLElement);
    await user.click(screen.getByTestId('focus-menu-delete-task'));
    await user.click(screen.getByTestId('delete-task-confirm'));
    expect(act.onDeleteTask).toHaveBeenCalledWith(expect.objectContaining({ line: 21 }));
  });
});

describe('the thought-record wizard', () => {
  it('walks the five steps, needs what the vault needs, and saves the record', async () => {
    const user = userEvent.setup();
    const act = actions();
    render(<PeriodicPage spec={spec('day')} path="d.md" text={DAY} actions={act} />);
    await user.click(screen.getByTestId('hero-record'));
    const next = () => user.click(screen.getByTestId('wizard-continue'));
    expect(screen.getByTestId('wizard-continue')).toBeDisabled();
    await user.type(screen.getByTestId('wizard-situation'), 'Reviewed the day | felt behind');
    await next();
    // Sad is open first; a shade must be picked before going on.
    expect(screen.getByTestId('wizard-continue')).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Disappointed' }));
    await user.click(screen.getByRole('button', { name: 'Fear' }));
    await user.click(screen.getByRole('button', { name: 'Anxious' }));
    await next();
    await user.click(screen.getByRole('checkbox', { name: 'All-or-nothing' }));
    expect(screen.getByText('“If it\'s not perfect, it\'s worthless.”')).toBeInTheDocument();
    await next();
    await user.type(screen.getByTestId('wizard-balanced'), 'Partial still counts.');
    await next();
    await user.click(screen.getByRole('button', { name: 'Calm' }));
    await next();
    expect(screen.getByText('Nicely done.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Save to my diary' }));
    expect(act.onAddRecord).toHaveBeenCalledWith({
      situation: 'Reviewed the day | felt behind',
      before: ['Disappointed', 'Anxious'],
      distortions: ['All-or-nothing'],
      balanced: 'Partial still counts.',
      after: ['Calm'],
    });
    expect(screen.queryByTestId('thought-wizard')).not.toBeInTheDocument();
  });

  it('asks before throwing away what was typed', async () => {
    const user = userEvent.setup();
    render(<PeriodicPage spec={spec('day')} path="d.md" text={DAY} actions={actions()} />);
    await user.click(screen.getByTestId('hero-record'));
    await user.type(screen.getByTestId('wizard-situation'), 'something');
    await user.keyboard('{Escape}');
    expect(screen.getByRole('alertdialog', { name: 'Discard this entry?' })).toBeInTheDocument();
    await user.click(screen.getByTestId('wizard-discard'));
    expect(screen.queryByTestId('thought-wizard')).not.toBeInTheDocument();
  });
});

describe('the week and month pages', () => {
  it('lets the keyboard explore tabs without opening an editor or changing the note', async () => {
    const user = userEvent.setup();
    const act = actions();
    render(<PeriodicPage spec={spec('month', new Date(2026, 7, 1))} path="m.md" text="" actions={act} />);
    const overview = screen.getByRole('tab', { name: 'Overview' });
    await user.click(overview);
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tab', { name: 'Stats' })).toHaveFocus();
    await user.keyboard('{Home}{ArrowRight}');
    const reflection = screen.getByRole('tab', { name: 'Reflection' });
    expect(reflection).toHaveFocus();
    expect(overview).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByLabelText('The month in your own words')).toBeNull();
    await user.keyboard('{Enter}');
    expect(screen.getByLabelText('The month in your own words')).toBeVisible();
    expect(reflection).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{End}{ArrowRight}{Enter}');
    expect(overview).toHaveAttribute('aria-selected', 'true');
    expect(act.onSetMonthlySection).not.toHaveBeenCalled();
  });

  it('lay out the days of a week, and open a day from its card', async () => {
    const user = userEvent.setup();
    const act = actions();
    const monday = addDays(DATE, -4);
    render(<PeriodicPage spec={spec('week', monday)} path="w.md" text={'#### Plus\n- Shipped\n'} actions={act} />);
    expect(screen.getAllByTestId('day-card')).toHaveLength(7);
    expect(screen.getAllByTestId('reflection-field').map((field) => (field as HTMLTextAreaElement).value)).toEqual(['- Shipped', '', '']);
    expect(screen.getByTestId('tile-productive')).toHaveTextContent('1h 59m');
    await user.click(screen.getAllByTestId('day-card')[4] as HTMLElement);
    expect(act.onOpenPeriod).toHaveBeenCalledWith('day', DATE);
  });

  it('light a month day by day', () => {
    render(<PeriodicPage spec={spec('month', new Date(2026, 7, 1))} path="m.md" text="" actions={actions()} />);
    expect(screen.getAllByTestId('heatmap-day')).toHaveLength(31);
    expect(screen.getByTestId('hero-title')).toHaveTextContent('August 2026');
  });
});

// demo-vault/Calendar/2026/weeks/2026-W40 - 28.09.26.md, from its Quest XP heading: the week still
// running, as the vault's weekly template leaves one.
const WEEK = `### Quest XP
- [ ] #quest/weekly - Three deep-work mornings [xp::300] [spheres::Career/Work] [tier::rare] [target::3] [current::1]
    - 29.09.2026 :: Two hours before the phone.
    - 29.09.2026 :: Two hours before the phone.
- [ ] #quest/weekly - Two long runs [xp::300] [spheres::Health/Fitness] [tier::rare] [target::2] [current::0]
Add real weekly quests with the **+ New quest** button in the Quests tab.

#### Plus
Goals

#### Plus
-

#### Minus
-

#### Next
-


#### Statistics
`;
const W40 = 'Calendar/2026/weeks/2026-W40 - 28.09.26.md';
const MONDAY = new Date(2026, 8, 28);
const weekSpec = (): PeriodicSpec => ({
  ...spec('week', MONDAY),
  quests: parseQuests(W40, WEEK).map((quest) => ({ quest, period: { from: MONDAY, to: addDays(MONDAY, 7) } })),
});

describe('the week page writes', () => {
  it('has no Timeline tab', () => {
    render(<PeriodicPage spec={weekSpec()} path={W40} text={WEEK} actions={actions()} />);
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Overview', 'Days', 'Quests', 'Habits', 'Stats']);
  });

  it('saves Plus, Minus and Next from their cards, and only once something is typed', async () => {
    const user = userEvent.setup();
    const act = actions();
    render(<PeriodicPage spec={weekSpec()} path={W40} text={WEEK} actions={act} />);
    const [plus] = screen.getAllByTestId('reflection');
    if (!plus) throw new Error('no Plus card');
    // The template's "Goals" and lone "-" aren't words.
    expect(within(plus).getByTestId('reflection-field')).toHaveValue('');
    expect(act.onSetSection).not.toHaveBeenCalled();
    await user.type(within(plus).getByTestId('reflection-field'), 'Two deep mornings');
    await within(plus).findByText('Saved');
    expect(act.onSetSection).toHaveBeenCalledWith('Plus', 'Two deep mornings', '');
    expect(await within(plus).findByText('Saved')).toBeInTheDocument();
  });

  it('adds a quest from the composer: spheres, tier, XP and target, as one line', async () => {
    const user = userEvent.setup();
    const act = actions();
    render(<PeriodicPage spec={weekSpec()} path={W40} text={WEEK} actions={act} />);
    await user.click(screen.getByRole('tab', { name: 'Quests' }));
    await user.click(screen.getByTestId('quest-new'));
    await user.click(screen.getByTestId('quest-add'));
    expect(screen.getByTestId('quest-status')).toHaveTextContent('Add a title');
    await user.type(screen.getByTestId('quest-title'), 'Read 100 pages');
    await user.click(screen.getByTestId('quest-add'));
    expect(screen.getByTestId('quest-status')).toHaveTextContent('Pick a life sphere');
    expect(act.onAddQuest).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /^Personal Growth/ }));
    await user.click(screen.getByRole('button', { name: /^Spiritual/ }));
    await user.click(screen.getByTestId('quest-weight-up'));
    await user.click(screen.getByRole('radio', { name: /epic/i }));
    expect(screen.getByTestId('quest-xp')).toHaveValue(1000);
    expect(screen.getByTestId('quest-total')).toHaveTextContent('Personal Growth 1000 · bonus +400 · 1400 XP in all once done');
    await user.clear(screen.getByTestId('quest-target'));
    await user.type(screen.getByTestId('quest-target'), '100{Enter}');
    expect(act.onAddQuest).toHaveBeenCalledWith(
      '- [ ] #quest/weekly - Read 100 pages [xp::1000] [spheres::Personal Growth, Spiritual:40] [tier::epic] [target::100] [current::0]',
    );
    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(screen.getByTestId('quest-title')).toHaveValue('');
    expect(screen.getByTestId('quest-target')).toHaveValue(0);
    expect(screen.getByTestId('quest-xp')).toHaveValue(500);
    expect(screen.getByRole('radio', { name: /rare/i, checked: true })).toBeVisible();
    expect(screen.getAllByTestId('quest-sphere').every(b => b.getAttribute('aria-pressed') === 'false')).toBe(true);
    expect(screen.queryByTestId('quest-total')).toBeNull();
    await user.click(screen.getByRole('button', { name: /^Spiritual/ }));
    expect(screen.getByTestId('quest-total')).toHaveTextContent('Spiritual 500');
  });

  it('keeps the draft after a failed save, then resets to the vault defaults on retry', async () => {
    const user = userEvent.setup();
    const act = actions();
    vi.mocked(act.onAddQuest).mockRejectedValueOnce(new Error('Conflict'));
    const questPresets = { common: 125, rare: 450, epic: 1100, legendary: 2700 };
    render(<PeriodicPage spec={{ ...weekSpec(), questPresets }} path={W40} text={WEEK} actions={act} />);
    await user.click(screen.getByRole('tab', { name: 'Quests' }));
    await user.click(screen.getByTestId('quest-new'));
    await user.type(screen.getByTestId('quest-title'), 'Practice daily');
    await user.click(screen.getByRole('button', { name: /^Spiritual/ }));
    await user.hover(screen.getByRole('radio', { name: /legendary/i }));
    expect(screen.getByText(/rare turning point/)).toBeVisible();
    expect(screen.getByTestId('quest-xp')).toHaveValue(450);
    await user.click(screen.getByRole('radio', { name: /rare/i }));
    await user.keyboard('{ArrowRight}');
    expect(screen.getByText(/within reach/)).toBeVisible();
    await user.click(screen.getByTestId('quest-add'));
    expect(await screen.findByText('Conflict')).toBeInTheDocument();
    expect(screen.getByTestId('quest-title')).toHaveValue('Practice daily');
    expect(screen.getByTestId('quest-total')).toHaveTextContent('Spiritual 1100');
    await user.click(screen.getByTestId('quest-add'));
    await screen.findByText('Saved');
    expect(screen.getByTestId('quest-xp')).toHaveValue(450);
  });

  it('lights the tier a typed XP falls in, and keeps a monthly quest monthly', async () => {
    const user = userEvent.setup();
    const act = actions();
    render(<PeriodicPage spec={spec('month', new Date(2026, 8, 1))} path="Calendar/2026/months 2026/09.26 RPG.md" text="" actions={act} />);
    await user.click(screen.getByRole('tab', { name: 'Quests' }));
    await user.click(screen.getByTestId('quest-new'));
    expect(screen.getByTestId('quest-xp')).toHaveValue(500);
    await user.type(screen.getByTestId('quest-title'), 'Launch the beta');
    await user.click(screen.getByRole('button', { name: /^Career\/Work/ }));
    await user.clear(screen.getByTestId('quest-xp'));
    await user.type(screen.getByTestId('quest-xp'), '1600');
    expect(screen.getByRole('radio', { name: /legendary/i })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByTestId('quest-add'));
    expect(act.onAddQuest).toHaveBeenCalledWith('- [ ] #quest/monthly - Launch the beta [xp::1600] [spheres::Career/Work] [tier::legendary]');
  });

  it("opens a quest's detail from its art: a chapter added with ⌘ + Enter, one deleted after asking once", async () => {
    const user = userEvent.setup();
    const act = actions();
    render(<PeriodicPage spec={weekSpec()} path={W40} text={WEEK} actions={act} />);
    await user.click(screen.getByRole('tab', { name: 'Quests' }));
    await user.click(screen.getByRole('button', { name: 'Details of Three deep-work mornings' }));
    const detail = screen.getByRole('dialog', { name: 'Three deep-work mornings' });
    expect(within(detail).getByTestId('quest-detail-meta')).toHaveTextContent('Sunday, 4 Oct (end of its week)');
    expect(within(detail).getAllByTestId('chapter')).toHaveLength(2);
    await user.type(within(detail).getByTestId('chapter-field'), 'Third morning.');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    const [quest] = weekSpec().quests;
    expect(act.onQuestChange).toHaveBeenCalledWith(expect.objectContaining({ line: 1, title: 'Three deep-work mornings' }), { kind: 'add-chapter', words: 'Third morning.' });
    expect(within(detail).getByTestId('chapter-field')).toHaveValue('');

    // The second of the two chapters alike, by its own line.
    const second = within(detail).getAllByTestId('chapter-delete')[1] as HTMLElement;
    await user.click(second);
    expect(act.onQuestChange).toHaveBeenCalledTimes(1);
    expect(second).toHaveTextContent('Delete?');
    await user.click(second);
    expect(act.onQuestChange).toHaveBeenLastCalledWith(expect.objectContaining({ line: 1 }), { kind: 'delete-chapter', entry: quest?.quest.log[1] });

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('sets a deadline from the detail, and shows why a change was refused', async () => {
    const user = userEvent.setup();
    const act = actions();
    act.onQuestChange = vi.fn(() => Promise.resolve('That quest has changed in its note.'));
    render(<PeriodicPage spec={weekSpec()} path={W40} text={WEEK} actions={act} />);
    await user.click(screen.getByRole('tab', { name: 'Quests' }));
    await user.click(screen.getByRole('button', { name: 'Details of Two long runs' }));
    await user.click(screen.getByTestId('quest-deadline-edit'));
    fireEvent.change(screen.getByTestId('quest-deadline-field'), { target: { value: '2026-10-02' } });
    expect(act.onQuestChange).toHaveBeenCalledWith(expect.objectContaining({ title: 'Two long runs' }), { kind: 'deadline', date: '2026-10-02' });
    expect(await screen.findByTestId('quest-detail-problem')).toHaveTextContent('That quest has changed in its note.');
  });
});

it('hides optional features on periodic pages without changing the note', async () => {
  const user = userEvent.setup();
  const act = actions();
  const hidden = { habits: false, thoughtRecords: false };
  const view = render(<PeriodicPage spec={{ ...spec('day'), features: hidden }} path="d.md" text={DAY} actions={act} />);
  expect(screen.queryByRole('tab', { name: 'Habits' })).not.toBeInTheDocument();
  expect(screen.queryByTestId('tile-habits')).not.toBeInTheDocument();
  expect(screen.queryByTestId('hero-record')).not.toBeInTheDocument();
  expect(screen.queryByRole('tab', { name: 'Stream' })).not.toBeInTheDocument();
  expect(screen.queryByRole('tab', { name: 'CBT' })).not.toBeInTheDocument();
  expect(screen.queryByTestId('records')).not.toBeInTheDocument();
  expect(act.onToggle).not.toHaveBeenCalled();
  view.rerender(<PeriodicPage spec={{ ...spec('week'), features: hidden }} path="w.md" text="" actions={act} />);
  expect(screen.queryByRole('tab', { name: 'Habits' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('tab', { name: 'Overview' }));
  expect(within(screen.getByTestId('totals')).queryByText('Habits')).not.toBeInTheDocument();
});

it('removes the active CBT tab when disabled and restores it without editing the note', async () => {
  const user = userEvent.setup(), act = actions();
  const view = render(<PeriodicPage spec={{ ...spec('day'), features: { habits: true, thoughtRecords: true } }} path="d.md" text={DAY} actions={act} />);
  await user.click(screen.getByRole('tab', { name: 'CBT' }));
  expect(screen.queryByRole('tab', { name: 'Stream' })).toBeNull();
  view.rerender(<PeriodicPage spec={{ ...spec('day'), features: { habits: false, thoughtRecords: false } }} path="d.md" text={DAY} actions={act} />);
  expect(screen.queryByRole('tab', { name: 'CBT' })).toBeNull();
  expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.queryByTestId('records')).toBeNull();
  expect(act.onAddRecord).not.toHaveBeenCalled();
  expect(act.onSetProperty).not.toHaveBeenCalled();
});

it('shows only selected check-ins and can hide the entire block without changing data', async () => {
  const user = userEvent.setup(), act = actions();
  const base = { ...spec('day'), features: { habits: true, thoughtRecords: false, checkIns: { enabled: true, metrics: ['mood', 'sleep'] as ('mood' | 'sleep')[] } } };
  const view = render(<PeriodicPage spec={base} path="d.md" text={DAY} actions={act} />);
  await user.click(screen.getByRole('tab', { name: 'Overview' }));
  const checkIn = within(screen.getByTestId('check-in'));
  expect(checkIn.getByText('Mood')).toBeVisible(); expect(checkIn.getByText('Sleep')).toBeVisible();
  expect(checkIn.queryByText('Energy')).toBeNull(); expect(checkIn.queryByText('Focus')).toBeNull(); expect(checkIn.queryByText('Social')).toBeNull();
  view.rerender(<PeriodicPage spec={{ ...base, features: { ...base.features, checkIns: { enabled: false, metrics: ['mood'] } } }} path="d.md" text={DAY} actions={act} />);
  expect(screen.queryByTestId('check-in')).toBeNull();
  expect(act.onSetProperty).not.toHaveBeenCalled();
});

it('omits hidden habits from yesterday’s reminders but keeps other missing fields', () => {
  const date = today();
  const yesterday = addDays(date, -1);
  const text = '---\nmood: 5\nenergy:\nfocus: 5\nsoc: 5\nsleep: 8\n---\n\n> [!habits] Habits\n> - [ ] no news\n';
  const dayOf = (value: Date): DayEntry => sameDay(value, yesterday) ? { date: value, path: 'yesterday.md', day: parseDay(text) } : { date: value };
  const hidden = { ...spec('day', date), dayOf, features: { habits: false, thoughtRecords: true } };
  const view = render(<PeriodicPage spec={hidden} path="today.md" text="" actions={actions()} />);
  expect(screen.getByTestId('yesterday-gaps')).toHaveTextContent('Yesterday is missing energy.');
  view.rerender(<PeriodicPage spec={{ ...hidden, features: { habits: true, thoughtRecords: true } }} path="today.md" text="" actions={actions()} />);
  expect(screen.getByTestId('yesterday-gaps')).toHaveTextContent('Yesterday is missing energy, habits.');
  const onlyHabits = (value: Date): DayEntry => sameDay(value, yesterday) ? { date: value, path: 'yesterday.md', day: parseDay(text.replace('energy:', 'energy: 5')) } : { date: value };
  view.rerender(<PeriodicPage spec={{ ...hidden, dayOf: onlyHabits }} path="today.md" text="" actions={actions()} />);
  expect(screen.queryByTestId('yesterday-gaps')).not.toBeInTheDocument();
});

it('shows full-week time, mood, sleep and plain-text reflections in the monthly weeks view', async () => {
  const user = userEvent.setup();
  const monday = new Date(2026, 7, 31);
  const august = parseDay('---\nmood: 2\nsleep: 6\n---\n- [x] #daily/code — End of August [minutes::60]');
  const september = parseDay('---\nmood: 4\nsleep: 8\n---\n- [x] #daily/code — Start of September [minutes::30]');
  const monthSpec = { ...spec('month', new Date(2026, 8, 1)),
    dayOf: (date: Date): DayEntry => sameDay(date, monday) ? { date, day: august } : sameDay(date, new Date(2026, 8, 1)) ? { date, day: september } : { date },
    weekOf: (date: Date) => sameDay(date, monday) ? { path: 'week.md', text: '#### Plus\nShipped a feature.\n\n#### Minus\nToo little sleep.\n\n#### Next\nTake a break.\n' } : {},
  };
  render(<PeriodicPage spec={monthSpec} path="month.md" text="" actions={actions()} />);
  await user.click(screen.getByRole('tab', { name: 'Weeks' }));
  const card = screen.getAllByTestId('week-card')[0]!;
  const statistics = within(card).getByLabelText('Weekly statistics');
  expect([...statistics.querySelectorAll('dt')].map(label => label.textContent)).toEqual(['Focus time', 'XP', 'Avg. mood', 'Avg. sleep']);
  expect([...statistics.querySelectorAll('dd')].map(value => value.textContent)).toEqual(['1h 30m', '90', '3', '7h 0m']);
  expect(card).not.toHaveTextContent(/\d+ days/);
  expect(card).toHaveTextContent('31 Aug – 6 Sep');
  const empty = screen.getAllByTestId('week-card')[1]!;
  expect(within(empty).getByLabelText('Weekly statistics').querySelectorAll('dd')).toHaveLength(4);
  expect([...empty.querySelectorAll('dd')].every(value => value.textContent === '—')).toBe(true);
  expect(card).toHaveTextContent('PlusShipped a feature.');
  expect(card).toHaveTextContent('MinusToo little sleep.');
  expect(card).toHaveTextContent('NextTake a break.');
});

it('opens the CBT form on an assistant start request, retaining an unfinished form on a repeated request', () => {
  const act = actions();
  const base = { ...spec('day'), focusThoughtRecord: 1, startThoughtRecord: 1 };
  const view = render(<PeriodicPage spec={base} path="d.md" text={DAY} actions={act} />);
  expect(screen.getByRole('dialog', { name: 'Thought record' })).toBeVisible();
  fireEvent.change(screen.getByTestId('wizard-situation'), { target: { value: 'My unfinished thought' } });
  view.rerender(<PeriodicPage spec={{ ...base, focusThoughtRecord: 2, startThoughtRecord: 2 }} path="d.md" text={DAY} actions={act} />);
  expect(screen.getByTestId('wizard-situation')).toHaveValue('My unfinished thought');
  expect(act.onAddRecord).not.toHaveBeenCalled();
});
it('reveals saved CBT without opening an empty form and respects a disabled CBT plugin', () => {
  const base = { ...spec('day'), focusThoughtRecord: 10 };
  const view = render(<PeriodicPage spec={base} path="d.md" text={DAY} actions={actions()} />);
  expect(screen.queryByTestId('thought-wizard')).not.toBeInTheDocument();
  view.rerender(<PeriodicPage spec={{ ...base, startThoughtRecord: 11, features: { habits: true, thoughtRecords: false } }} path="d.md" text={DAY} actions={actions()} />);
  expect(screen.queryByTestId('thought-wizard')).not.toBeInTheDocument();
});

it.each(['week', 'month'] as const)('shows sleep in hours and minutes in %s averages and day rows', async (period) => {
  const user = userEvent.setup();
  const values = ['8.583333', '8.6'];
  const range = { ...spec(period), dayOf: (date: Date): DayEntry => {
    const hours = values[date.getDate() - 13];
    return { date, day: hours ? parseDay(`---\nsleep: ${hours}\n---`) : undefined };
  } };
  render(<PeriodicPage spec={range} path="range.md" text="" actions={actions()} />);
  await user.click(screen.getByRole('tab', { name: 'Overview' }));
  expect(screen.getByTestId('averages')).toHaveTextContent('8h 36m avg');
  await user.click(screen.getByRole('tab', { name: 'Days' }));
  expect(screen.getByTestId('day-rows')).toHaveTextContent('8h 35m');
  expect(screen.getByTestId('day-rows')).toHaveTextContent('8h 36m');
  expect(screen.getByTestId('day-rows')).not.toHaveTextContent('8.583333');
});

it('describes the longest run of each habit only inside the displayed month, including the last day', async () => {
  const user = userEvent.setup();
  const dayOf = (date: Date) => {
    const n = date.getDate();
    if (date.getMonth() === 1 && n === 3) return { date };
    const walked = n <= 5 || n >= 27;
    const text = `> [!habits] Habits\n> - [${walked ? 'x' : ' '}] Walk\n> - [${n === 7 ? 'x' : ' '}] Read\n> - [ ] Swim\n`;
    return { date, day: parseDay(text) };
  };
  render(<PeriodicPage spec={{ ...spec('month', new Date(2024, 1, 1)), dayOf }} path="2024-02.md" text="" actions={actions()} />);
  await user.click(screen.getByRole('tab', { name: 'Habits' }));
  const grid = within(screen.getByTestId('habit-grid'));
  const walk = grid.getByRole('group', { name: /Walk · Longest streak · 3 days · Feb 27–29/ });
  expect(walk.querySelectorAll('[data-longest]')).toHaveLength(3);
  expect(grid.getByRole('group', { name: /Read · Longest streak · 1 day · Feb 7/ })).toBeInTheDocument();
  expect(grid.getByRole('group', { name: /Swim · Longest streak · 0 days/ })).toBeInTheDocument();
  expect(grid.getByTitle('Walk, 3: no note')).toBeInTheDocument();
  await user.click(screen.getByRole('tab', { name: 'Overview' }));
});
