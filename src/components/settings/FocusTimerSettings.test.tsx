import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { day } from '../../lib/dates';
import { parseDay } from '../../lib/day';
import type { DayEntry } from '../../lib/rollup';
import { initialTimer, setPrefs, type TimerState } from '../../lib/timer';
import type { TimerApi } from '../calendar/useTimer';
import { FocusTimerSettings } from './FocusTimerSettings';
import { useState } from 'react';

beforeAll(() => {
  document.documentElement.dataset.motion = 'off';
});

const TODAY = day(2026, 11, 8);
const DAYS: DayEntry[] = [
  {
    date: TODAY,
    path: 'days/08.12.2026.md',
    day: parseDay('### Tasks\n- [ ] #daily/code — Ship release [minutes::40]\n    - 09:00–09:20\n    - 10:00–10:20\n'),
  },
  {
    date: day(2026, 11, 7),
    path: 'days/07.12.2026.md',
    day: parseDay('### Tasks\n- [x] #daily/sport — Run [minutes::25]\n    - 18:00–18:25\n'),
  },
];

function Harness({ initial = initialTimer(), onTestNotification }: { initial?: TimerState; onTestNotification?: () => void }) {
  const [state, setState] = useState(initial);
  const api: TimerApi = {
    state,
    failures: new Map(),
    start: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    stop: vi.fn(),
    stopTrimmed: vi.fn(),
    cancel: vi.fn(),
    startRest: vi.fn(),
    endRest: vi.fn(),
    dismissPendingBreak: vi.fn(),
    skipBreakToFocus: vi.fn(),
    resetCycle: () => setState((prev) => ({ ...prev, cycleCount: 0 })),
    setRest: vi.fn(),
    setPrefs: (patch) => setState((prev) => setPrefs(prev, patch)),
    holdWrites: vi.fn(),
    moveNote: vi.fn(),
    retry: vi.fn(),
    retryAll: vi.fn(),
    discard: vi.fn(),
    retask: vi.fn(),
    clearTask: vi.fn(),
    tick: vi.fn(),
  };
  return (
    <FocusTimerSettings
      timer={api}
      tasks={[]}
      categories={['code', 'sport']}
      onStart={vi.fn()}
      days={DAYS}
      today={TODAY}
      onTestNotification={onTestNotification}
    />
  );
}

describe('FocusTimerSettings', () => {
  it('configures durations, cycle interval, auto-start toggles, melody and test notification', async () => {
    const user = userEvent.setup();
    const onTest = vi.fn();
    render(<Harness onTestNotification={onTest} />);

    // Apply 20 / 5 quick preset (20m pomo, 5m short, 20m long, 3 per long break).
    await user.click(screen.getByRole('button', { name: '20 / 5' }));
    expect(screen.getByTestId('pomo-duration-input')).toHaveValue('20');
    expect(screen.getByTestId('pomo-short-break-input')).toHaveValue('5');
    expect(screen.getByTestId('pomo-long-break-input')).toHaveValue('20');
    expect(screen.getByTestId('pomo-interval-input')).toHaveValue('3');
    expect(screen.getByTestId('pomo-cycle-card')).toHaveTextContent('0 of 3 Pomodoros before long break');
    expect(screen.getByTestId('pomo-cycle-card')).toHaveTextContent('20m long');

    // Toggle auto-start switches (auto-start break defaults off so the user decides whether to relax).
    const autoBreak = screen.getByTestId('pomo-autostart-break');
    const autoPomo = screen.getByTestId('pomo-autostart-pomo');
    expect(autoBreak).not.toBeChecked();
    expect(autoPomo).not.toBeChecked();
    await user.click(autoBreak);
    await user.click(autoPomo);
    expect(autoBreak).toBeChecked();
    expect(autoPomo).toBeChecked();

    // Select melody and trigger test notification.
    await user.click(screen.getByTestId('pomo-melody-marimba'));
    expect(screen.getByTestId('pomo-melody-marimba')).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByTestId('pomo-test-notification'));
    expect(onTest).toHaveBeenCalledTimes(1);
  });

  it('displays Today, Week, Month and Year Pomodoro statistics with category switching', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const stats = screen.getByTestId('pomodoro-stats');
    expect(within(stats).getByTestId('pomo-period-today')).toHaveTextContent('2');
    expect(within(stats).getByTestId('pomo-period-week')).toHaveTextContent('3');
    expect(within(stats).getByTestId('pomo-period-month')).toHaveTextContent('3');
    expect(within(stats).getByTestId('pomo-period-year')).toHaveTextContent('3');

    await user.click(within(stats).getByTestId('pomo-period-week'));
    expect(within(stats).getByTestId('pomo-hero-metric')).toHaveTextContent('3pomodoros');
    expect(within(stats).getByTestId('pomo-cat-code')).toHaveTextContent('2 pomos');
    expect(within(stats).getByTestId('pomo-cat-sport')).toHaveTextContent('1 pomo');
  });
});
