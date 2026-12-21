import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { parseDay } from '../lib/day';
import { heartbeat, initialTimer, pause, start, startRest, tick, type TimerState } from '../lib/timer';
import { panelView } from '../lib/tray';
import { TrayPanel } from './TrayPanel';

// Two tasks of demo-vault/Calendar/2026/days 2026/01.09.2026.md, as they are.
const TEXT = `### Tasks
- [x] #daily/code — refactor the settings screen [minutes::30]
    - 12:12–12:42
- [ ] #daily/kaizen — draft the weekly review [minutes::33]
    - 13:02–13:35
`;
const PATH = 'Calendar/2026/days 2026/01.09.2026.md';
const AT = new Date(2026, 8, 1, 14, 30).getTime();
const REVIEW = { path: PATH, day: '2026-09-01', line: 3, label: 'draft the weekly review', category: 'kaizen' };

function dayView(text = TEXT, timer: TimerState = initialTimer()) {
  return panelView({ vault: 'demo', navigation: { dailyNote: true, calendar: true }, today: new Date(2026, 8, 1), path: PATH, text, day: parseDay(text), timer, unwritten: 0 });
}

function setup(timer: TimerState = initialTimer(), now = AT, extra?: { onQuickEntry?: () => void; problem?: string }) {
  const view = dayView(TEXT, timer);
  const send = vi.fn();
  const onOpen = vi.fn();
  const onQuit = vi.fn();
  render(<TrayPanel view={view} now={now} send={send} onOpen={onOpen} onQuit={onQuit} onQuickEntry={extra?.onQuickEntry} problem={extra?.problem} />);
  return { send, onOpen, onQuit, user: userEvent.setup() };
}

const reviewRow = () => within(screen.getByText('draft the weekly review').closest('li')!);

describe('the menu bar’s panel', () => {
  it('shows today, the day gone, the day’s focus and today’s tasks', () => {
    setup();
    expect(screen.getByRole('heading', { name: 'Today' })).toBeInTheDocument();
    expect(screen.getByText(/Tue, 1 Sep/)).toHaveTextContent('Tue, 1 Sep');
    expect(screen.getByRole('img', { name: '14:30, 60% of the day gone' })).toBeInTheDocument();
    expect(screen.getByText('1h 3m')).toBeInTheDocument();
    expect(screen.getByTestId('tray-now')).toHaveAttribute('data-state', 'idle');
    expect(reviewRow().getByText('kaizen')).toHaveStyle('--category-color: #e06681');
    expect(screen.getByText('1 open')).toBeVisible();
    expect(screen.getByText('draft the weekly review')).toBeVisible();
    expect(screen.getByText('refactor the settings screen')).not.toBeVisible();
  });

  it('opens completed tasks, keeps the choice on updates, and starts closed for another day', async () => {
    const user = userEvent.setup();
    const props = { now: AT, send: vi.fn(), onOpen: vi.fn(), onQuit: vi.fn() };
    const view = dayView();
    const { rerender } = render(<TrayPanel {...props} view={view} />);
    const summary = screen.getByText('Completed');
    expect(summary).toHaveTextContent('Completed 1');
    summary.focus();
    await user.click(summary);
    const finished = screen.getByText('refactor the settings screen');
    expect(finished).toBeVisible();
    expect(within(finished.closest('li')!).queryByRole('button')).toBeNull();
    rerender(<TrayPanel {...props} view={{ ...view }} now={AT + 1000} />);
    expect(finished).toBeVisible();
    expect(summary).toHaveFocus();
    rerender(<TrayPanel {...props} view={{ ...view, day: '2026-09-02' }} />);
    expect(screen.getByText('refactor the settings screen')).not.toBeVisible();
    expect(props.send).not.toHaveBeenCalled();
  });

  it('moves newly finished tasks into the disclosure and restores reopened tasks to the active list', () => {
    const props = { now: AT, send: vi.fn(), onOpen: vi.fn(), onQuit: vi.fn() };
    const { rerender } = render(<TrayPanel {...props} view={dayView(TEXT.replace('[x]', '[ ]'))} />);
    expect(screen.queryByText('Completed')).toBeNull();
    const update = (text: string) => rerender(<TrayPanel {...props} view={dayView(text)} />);
    update(TEXT.replace('[ ]', '[x]'));
    expect(screen.getByText('0 open')).toBeVisible();
    expect(screen.getByText('Completed')).toHaveTextContent('Completed 2');
    expect(screen.queryByTestId('tray-start-25')).toBeNull();
    update(TEXT);
    expect(screen.getByText('Completed')).toHaveTextContent('Completed 1');
    expect(reviewRow().getByTestId('tray-start-25')).toBeVisible();
    update('### Tasks');
    expect(screen.getByText('No tasks in today’s note yet.')).toBeVisible();
    expect(screen.queryByText('Completed')).toBeNull();
  });

  it('starts 25 or 42 minutes, Custom or Live on a task, as commands to the main window', async () => {
    const { send, user } = setup();
    const review = reviewRow();
    const task = { line: 3, text: '- [ ] #daily/kaizen — draft the weekly review [minutes::33]', label: 'draft the weekly review', category: 'kaizen' };
    await user.click(review.getByTestId('tray-start-25'));
    expect(send).toHaveBeenLastCalledWith({ kind: 'start', day: '2026-09-01', task, mode: 'pomodoro', minutes: 25 });
    await user.click(review.getByTestId('tray-start-42'));
    expect(send).toHaveBeenLastCalledWith({ kind: 'start', day: '2026-09-01', task, mode: 'pomodoro', minutes: 42 });
    await user.click(review.getByTestId('tray-start-live'));
    expect(send).toHaveBeenLastCalledWith({ kind: 'start', day: '2026-09-01', task, mode: 'stopwatch' });
    await user.click(review.getByTestId('tray-start-custom'));
    expect(review.getByTestId('tray-custom-start')).toBeDisabled();
    await user.type(review.getByTestId('tray-custom-minutes'), '50{Enter}');
    expect(send).toHaveBeenLastCalledWith({ kind: 'start', day: '2026-09-01', task, mode: 'pomodoro', minutes: 50 });
    expect(send).toHaveBeenCalledTimes(4);
  });

  it('marks the current task and shows pause and stop in the timer', async () => {
    const timer = start(initialTimer(), AT, { id: 's', task: REVIEW, mode: 'pomodoro', minutes: 25 });
    const { send, user } = setup(timer, AT + 65_000);
    expect(screen.getByTestId('tray-now')).toHaveAttribute('data-state', 'running');
    expect(screen.getByTestId('tray-time')).toHaveTextContent('23:55');
    expect(reviewRow().getByText('Current')).toBeVisible();
    await user.click(screen.getByTestId('tray-pause'));
    expect(send).toHaveBeenLastCalledWith({ kind: 'pause' });
    await user.click(screen.getByTestId('tray-stop'));
    expect(send).toHaveBeenLastCalledWith({ kind: 'stop' });
    expect(screen.getAllByTestId('tray-pause')).toHaveLength(1);
  });

  it('holds a paused round still, and resumes it', async () => {
    const paused = pause(start(initialTimer(), AT, { id: 's', task: REVIEW, mode: 'stopwatch' }), AT + 5000);
    const { send, user } = setup(paused, AT + 60_000);
    expect(screen.getByTestId('tray-now')).toHaveAttribute('data-state', 'paused');
    expect(screen.getByTestId('tray-time')).toHaveTextContent('0:05');
    await user.click(screen.getByTestId('tray-resume'));
    expect(send).toHaveBeenLastCalledWith({ kind: 'resume' });
  });

  it('counts a rest down, and skips it', async () => {
    const rest = setup(startRest(initialTimer(), AT, 367), AT + 7000);
    expect(screen.getByTestId('tray-time')).toHaveTextContent('6:00');
    await rest.user.click(screen.getByTestId('tray-skip-rest'));
    expect(rest.send).toHaveBeenLastCalledWith({ kind: 'skip-rest' });
  });

  it('starts a rest when nothing runs', async () => {
    const { send, user } = setup();
    await user.click(screen.getByTestId('tray-rest'));
    expect(send).toHaveBeenLastCalledWith({ kind: 'rest' });
  });

  it('asks whether to Relax, Skip or Exit in the menu bar when a Pomodoro finishes', async () => {
    const running = heartbeat(start(initialTimer(), AT, { id: 'pomo-done', task: REVIEW, mode: 'pomodoro', minutes: 20 }), AT + 19 * 60_000 + 30_000);
    const finished = tick(running, AT + 20 * 60_000).state;
    const { send, user } = setup(finished, AT + 20 * 60_000);
    expect(screen.getByTestId('tray-break-prompt')).toHaveTextContent('You’ve got a Pomo.');
    expect(screen.getByTestId('tray-break-prompt')).toHaveTextContent('Time to relax · 5 min break.');

    await user.click(screen.getByTestId('tray-break-relax'));
    expect(send).toHaveBeenLastCalledWith({ kind: 'start-break' });
    await user.click(screen.getByTestId('tray-break-skip'));
    expect(send).toHaveBeenLastCalledWith({ kind: 'skip-break' });
    await user.click(screen.getByTestId('tray-break-exit'));
    expect(send).toHaveBeenLastCalledWith({ kind: 'dismiss-break' });
  });

  it('opens today’s note, calendar, Quick Entry and Epizen, and quits', async () => {
    const onQuickEntry = vi.fn();
    const { onOpen, onQuit, user } = setup(initialTimer(), AT, { onQuickEntry });
    await user.click(screen.getByRole('button', { name: 'Daily note' }));
    await user.click(screen.getByRole('button', { name: 'Calendar' }));
    await user.click(screen.getByRole('button', { name: 'Quick Entry' }));
    await user.click(screen.getByTestId('tray-open'));
    await user.click(screen.getByTestId('tray-quit'));
    expect(onOpen.mock.calls).toEqual([['daily-note'], ['calendar'], []]);
    expect(onQuickEntry).toHaveBeenCalledTimes(1);
    expect(onQuit).toHaveBeenCalledTimes(1);
  });

  it('waits for the main window before it shows anything', () => {
    render(<TrayPanel now={AT} send={vi.fn()} onOpen={vi.fn()} onQuit={vi.fn()} />);
    expect(screen.getByText('Epizen is opening…')).toBeInTheDocument();
    expect(screen.getByTestId('tray-open')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Daily note' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Calendar' })).toBeDisabled();
  });

  it('places Rest inside the idle focus capsule and keeps shortcut buttons steady with an icon-only Sound toggle', () => {
    const props = { now: AT, send: vi.fn(), onOpen: vi.fn(), onQuickEntry: vi.fn(), onQuit: vi.fn() };
    const { rerender } = render(<TrayPanel {...props} view={dayView()} />);
    const nav = screen.getByRole('navigation', { name: 'Menu bar shortcuts' });
    expect(screen.queryByTestId('tray-time')).toBeNull();
    expect(within(screen.getByTestId('tray-now')).getByTestId('tray-rest')).toBeVisible();
    expect(within(nav).queryByTestId('tray-rest')).toBeNull();
    const soundToggle = within(nav).getByRole('button', { name: 'Focus sound' });
    expect(soundToggle.textContent?.trim()).toBe('');
    expect(soundToggle).toHaveAttribute('title', 'Focus sound');
    expect(within(nav).getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent?.trim())).toEqual([
      'Daily note',
      'Calendar',
      'Quick Entry',
      'Focus sound',
    ]);
    const running = start(initialTimer(), AT, { id: 's', task: REVIEW, mode: 'pomodoro', minutes: 25 });
    rerender(<TrayPanel {...props} view={dayView(TEXT, running)} />);
    expect(screen.queryByTestId('tray-rest')).toBeNull();
    expect(within(nav).getAllByRole('button').map((button) => button.getAttribute('aria-label') ?? button.textContent?.trim())).toEqual([
      'Daily note',
      'Calendar',
      'Quick Entry',
      'Focus sound',
    ]);
  });

  it('renders an icon-only Focus sound toggle with active tooltip and collapsed playing dot', async () => {
    const gain = { gain: { value: 0, setTargetAtTime: vi.fn() }, connect: vi.fn() };
    const source = { buffer: undefined as unknown, loop: false, connect: vi.fn(), start: vi.fn() };
    class FakeAudioContext {
      sampleRate = 1000;
      currentTime = 0;
      destination = {};
      createGain = () => gain;
      createBufferSource = () => source;
      createBuffer = (channels: number, length: number) => ({ getChannelData: () => new Float32Array(channels * length) });
      resume = vi.fn(() => Promise.resolve());
      suspend = vi.fn(() => Promise.resolve());
      close = vi.fn(() => Promise.resolve());
    }
    vi.stubGlobal('AudioContext', FakeAudioContext);
    try {
      const { user } = setup();
      const toggle = screen.getByRole('button', { name: 'Focus sound' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(toggle).toHaveAttribute('title', 'Focus sound');
      expect(toggle.textContent?.trim()).toBe('');
      expect(toggle).not.toHaveAttribute('data-playing');

      await user.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await user.click(screen.getByRole('button', { name: 'Play Brown noise' }));
      expect(await screen.findByRole('button', { name: 'Pause Brown noise' })).toBeVisible();
      expect(toggle).toHaveAttribute('data-playing', 'true');
      expect(toggle).toHaveAttribute('aria-label', 'Focus sound: Brown noise');
      expect(toggle).toHaveAttribute('title', 'Focus sound: Brown noise');
      expect(toggle.querySelector('.tray-sound-dot')).toBeNull();

      await user.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByRole('button', { name: 'Focus sound: Brown noise' })).toHaveAttribute('data-playing', 'true');
      expect(toggle.querySelector('.tray-sound-dot')).not.toBeNull();
      expect(toggle.textContent?.trim()).toBe('');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows a compact inline notice banner that can be dismissed and reappears for a new warning', async () => {
    const user = userEvent.setup();
    const props = { now: AT, send: vi.fn(), onOpen: vi.fn(), onQuit: vi.fn() };
    const view = dayView();
    const { rerender } = render(
      <TrayPanel {...props} view={{ ...view, warning: 'Turn on Allow notifications for Epizen in System Settings → Notifications.' }} />,
    );
    const notice = screen.getByTestId('tray-warning');
    expect(notice).toHaveAttribute('role', 'status');
    expect(notice).toHaveTextContent('Turn on Allow notifications for Epizen in System Settings → Notifications.');
    await user.click(within(notice).getByRole('button', { name: 'Dismiss notice' }));
    expect(screen.queryByTestId('tray-warning')).toBeNull();

    rerender(<TrayPanel {...props} view={{ ...view, warning: 'The timer didn’t respond. Try again.' }} />);
    expect(screen.getByTestId('tray-warning')).toHaveTextContent('The timer didn’t respond. Try again.');
  });
});

it('shows only the available shortcuts and activities with an independent menu bar', () => {
  const options = { timer: false, tasks: true, sound: true, density: 'compact' as const };
  const view = panelView({ options, vault: 'demo', today: new Date(AT), path: PATH, day: parseDay(TEXT), text: TEXT, timer: initialTimer(), unwritten: 0, navigation: { dailyNote: true, calendar: false } });
  const common = { now: AT, send: vi.fn(), onOpen: vi.fn(), onQuit: vi.fn() };
  const { rerender } = render(<TrayPanel {...common} view={view} />);
  expect(screen.getByTestId('tray-open-calendar')).toBeDisabled();
  expect(screen.getByTestId('tray-open-daily')).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Focus sound' })).toBeEnabled();
  expect(screen.getByText('draft the weekly review')).toBeVisible();
  expect(screen.getByText('Completed')).toHaveTextContent('Completed 1');
  expect(screen.queryByTestId('tray-now')).toBeNull();
  expect(screen.queryByTestId('tray-start-25')).toBeNull();
  expect(screen.getByTestId('tray')).toHaveAttribute('data-density', 'compact');
  rerender(<TrayPanel {...common} view={{ ...view, options: { ...options, sound: false, tasks: false } }} />);
  expect(screen.queryByRole('button', { name: 'Focus sound' })).toBeNull();
  expect(screen.queryByText('Today’s tasks')).toBeNull();
});

it('offers Stopwatch discard, sleep-gap recovery prompt, and runaway-stop trim confirmation in TrayPanel', () => {
  const send = vi.fn();
  const task = { path: PATH, day: '2026-09-01', line: 1, label: 'draft the weekly review', category: 'code' };
  const started = start(initialTimer(), AT, { id: 'sw-1', task, mode: 'stopwatch' });

  // 1. Runaway (>= 3h) stop opens trim/log/discard confirmation.
  const fiveHoursLater = AT + 5 * 60 * 60_000;
  const runawayView = panelView({ vault: 'demo', today: new Date(AT), path: PATH, day: parseDay(TEXT), text: TEXT, timer: started, unwritten: 0 });
  const view = render(<TrayPanel view={runawayView} now={fiveHoursLater} send={send} onOpen={vi.fn()} onQuit={vi.fn()} />);
  fireEvent.click(screen.getByTestId('tray-stop'));
  expect(send).not.toHaveBeenCalled();
  expect(screen.getByTestId('tray-runaway-confirm')).toBeVisible();
  fireEvent.change(screen.getByTestId('tray-runaway-trim-input'), { target: { value: '35' } });
  fireEvent.click(screen.getByTestId('tray-runaway-trim'));
  expect(send).toHaveBeenCalledWith({ kind: 'stop-trimmed', minutes: 35 });

  // One-click Discard on active Stopwatch sends cancel.
  fireEvent.click(screen.getByTestId('tray-discard'));
  expect(send).toHaveBeenLastCalledWith({ kind: 'cancel' });

  // 2. Sleep-gap recovery prompt offers Keep / Resume / Discard.
  const slept = tick(heartbeat(started, AT + 45 * 60_000), AT + 5 * 60 * 60_000).state;
  const sleepView = panelView({ vault: 'demo', today: new Date(AT), path: PATH, day: parseDay(TEXT), text: TEXT, timer: slept, unwritten: 0 });
  view.rerender(<TrayPanel view={sleepView} now={AT + 5 * 60 * 60_000} send={send} onOpen={vi.fn()} onQuit={vi.fn()} />);
  expect(screen.getByTestId('tray-sleep-gap')).toHaveTextContent('Paused before Mac slept (45m focused).');
  fireEvent.click(screen.getByTestId('tray-sleep-keep'));
  expect(send).toHaveBeenLastCalledWith({ kind: 'stop' });
  fireEvent.click(screen.getByTestId('tray-sleep-discard'));
  expect(send).toHaveBeenLastCalledWith({ kind: 'cancel' });
});
