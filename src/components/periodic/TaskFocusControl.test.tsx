import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { parseDay } from '../../lib/day';
import { initialTimer, pause, resume, start, stop, type TimerMode, type TimerState } from '../../lib/timer';
import type { DayEntry } from '../../lib/rollup';
import { PeriodicPage } from './PeriodicPage';
import type { PeriodicActions, PeriodicSpec } from './types';

vi.mock('../../lib/api', () => ({ readImage: vi.fn(() => Promise.resolve(new ArrayBuffer(0))) }));

beforeAll(() => {
  document.documentElement.dataset.motion = 'off';
});

const DAY = `---
done: 0
---

## Saturday, December 19th, 2026

### Tasks
- [ ] #daily/code — ship the release notes [minutes::56]
- [ ] #daily/health — morning walk [minutes::85]
`;

const DATE = new Date(2026, 11, 19);
const LABEL = 'ship the release notes';
const TASK = { path: 'd.md', day: '2026-12-19', line: 7, category: 'code', label: LABEL, timeZone: 'UTC' };
const dayOf = (date: Date): DayEntry => ({ date, path: 'd.md', day: parseDay(DAY) });
const spec = (state: TimerState): PeriodicSpec => ({
  period: 'day',
  date: DATE,
  focusToday: DATE,
  focusSession: state.session,
  dayOf,
  weekOf: () => ({}),
  exists: () => false,
  scales: {},
  media: new Map(),
  categories: ['code', 'health'],
  quests: [],
  art: () => undefined,
});

const actions = (extra: Partial<PeriodicActions> = {}): PeriodicActions => ({
  onOpenPeriod: vi.fn(),
  onOpenNote: vi.fn(),
  onEdit: vi.fn(),
  onToggle: vi.fn(),
  onSetProperty: vi.fn(),
  onAddTask: vi.fn(),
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
  ...extra,
});

const running = (mode: TimerMode, at: number) => start(initialTimer(), at, { id: 'focus', task: TASK, mode, minutes: 25 });

/** The page wired to the real timer steps, the way App wires it to the one shared timer. */
function Harness({ initial, base, onState }: { initial: TimerState; base: PeriodicActions; onState?: (state: TimerState) => void }) {
  const [state, setState] = useState(initial);
  const apply = (step: (state: TimerState, now: number) => TimerState) => setState((current) => {
    const next = step(current, Date.now());
    onState?.(next);
    return next;
  });
  return <PeriodicPage spec={spec(state)} path="d.md" text={DAY} actions={{
    ...base,
    onPauseFocus: () => apply(pause),
    onResumeFocus: () => apply(resume),
    onFinishFocus: () => apply(stop),
  }} />;
}

describe('focus controls on Daily Note task rows', () => {
  it.for(['Overview', 'Tasks'] as const)('pauses, resumes and finishes a pomodoro from the %s task row without ticking or navigating', async (tab, { onTestFinished }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => { vi.useRealTimers(); });
    const at = Date.parse('2026-12-19T03:00:00Z');
    vi.setSystemTime(at);
    const user = userEvent.setup(), base = actions();
    const states: TimerState[] = [];
    render(<Harness initial={running('pomodoro', at)} base={base} onState={(state) => states.push(state)} />);
    await user.click(screen.getByRole('tab', { name: tab }));
    const row = within(screen.getByText(LABEL).closest('li')!);
    const pill = row.getByTestId('task-focus');
    expect(pill).toHaveAttribute('data-state', 'running');
    expect(pill).toHaveAttribute('data-mode', 'pomodoro');
    expect(row.getByRole('timer', { name: 'Pomodoro remaining' })).toHaveTextContent('25:00');
    // Only the focused task carries the controls.
    expect(within(screen.getByText('morning walk').closest('li')!).queryByTestId('task-focus')).toBeNull();

    vi.setSystemTime(at + 4 * 60_000);
    await user.click(row.getByRole('button', { name: `Pause focus on ${LABEL}` }));
    expect(states.at(-1)?.session?.pausedAt).toBe(at + 4 * 60_000);
    expect(row.getByTestId('task-focus')).toHaveAttribute('data-state', 'paused');
    expect(row.getByRole('timer', { name: 'Focus paused' })).toHaveTextContent('Paused 21:00');
    expect(row.getByRole('button', { name: `Resume focus on ${LABEL}` })).toHaveAttribute('aria-pressed', 'true');

    vi.setSystemTime(at + 4 * 60_000 + 20_000);
    await user.click(row.getByRole('button', { name: `Resume focus on ${LABEL}` }));
    expect(states.at(-1)?.session?.pausedAt).toBeUndefined();
    expect(row.getByTestId('task-focus')).toHaveAttribute('data-state', 'running');

    vi.setSystemTime(at + 10 * 60_000 + 20_000);
    await user.click(row.getByRole('button', { name: `Finish focus on ${LABEL} and log the time` }));
    const finished = states.at(-1)!;
    expect(finished.session).toBeUndefined();
    // A pause under a minute keeps one stretch: the whole round is owed to the note as one block.
    expect(finished.pending).toEqual([expect.objectContaining({ day: '2026-12-19', task: TASK })]);
    expect(finished.pending[0]!.end - finished.pending[0]!.start).toBe(10);
    expect(row.queryByTestId('task-focus')).toBeNull();

    expect(base.onToggle).not.toHaveBeenCalled();
    expect(base.onOpenNote).not.toHaveBeenCalled();
    expect(base.onOpenPeriod).not.toHaveBeenCalled();
    expect(base.onFocus).not.toHaveBeenCalled();
    expect(screen.queryByTestId('focus-menu')).toBeNull();
  });

  it('pauses and resumes a stopwatch the same way, counting up', async ({ onTestFinished }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => { vi.useRealTimers(); });
    const at = Date.parse('2026-12-19T03:00:00Z');
    vi.setSystemTime(at + 90_000);
    const user = userEvent.setup(), base = actions();
    render(<Harness initial={running('stopwatch', at)} base={base} />);
    await user.click(screen.getByRole('tab', { name: 'Tasks' }));
    const row = within(screen.getByText(LABEL).closest('li')!);
    expect(row.getByTestId('task-focus')).toHaveAttribute('data-mode', 'stopwatch');
    expect(row.getByRole('timer', { name: 'Focus elapsed' })).toHaveTextContent('1:30');
    await user.click(row.getByTestId('task-focus-pause'));
    vi.setSystemTime(at + 10 * 60_000);
    expect(row.getByRole('timer')).toHaveTextContent('Paused 1:30');
    await user.click(row.getByTestId('task-focus-resume'));
    expect(row.getByRole('timer', { name: 'Focus elapsed' })).toHaveTextContent('1:30');
    expect(base.onToggle).not.toHaveBeenCalled();
  });

  it('asks before logging a stopwatch left running for hours, like the focus timer card', async ({ onTestFinished }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    onTestFinished(() => { vi.useRealTimers(); });
    const at = Date.parse('2026-12-19T01:00:00Z');
    vi.setSystemTime(at + (3 * 60 + 5) * 60_000);
    const user = userEvent.setup();
    const onFinishFocus = vi.fn();
    render(<PeriodicPage spec={spec(running('stopwatch', at))} path="d.md" text={DAY}
      actions={actions({ onPauseFocus: vi.fn(), onResumeFocus: vi.fn(), onFinishFocus })} />);
    await user.click(screen.getByTestId('task-focus-finish'));
    expect(onFinishFocus).not.toHaveBeenCalled();
    expect(screen.getByTestId('task-focus-confirm')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Keep going' }));
    expect(screen.queryByTestId('task-focus-confirm')).toBeNull();
    await user.click(screen.getByTestId('task-focus-finish'));
    await user.click(screen.getByRole('button', { name: 'Log 3h 5m' }));
    expect(onFinishFocus).toHaveBeenCalledTimes(1);
  });

  it('shows only the live time when the page has no timer to drive', async () => {
    const user = userEvent.setup();
    render(<PeriodicPage spec={spec(running('pomodoro', Date.now()))} path="d.md" text={DAY} actions={actions()} />);
    for (const tab of ['Overview', 'Tasks']) {
      await user.click(screen.getByRole('tab', { name: tab }));
      const row = within(screen.getByText(LABEL).closest('li')!);
      expect(row.getByRole('timer')).toBeVisible();
      expect(row.queryByTestId('task-focus-pause')).toBeNull();
      expect(row.queryByTestId('task-focus-finish')).toBeNull();
    }
  });
});
