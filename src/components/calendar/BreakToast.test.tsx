import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { openNotificationSettings, prepareTimerNotifications } from '../../lib/api';
import { initialTimer, start } from '../../lib/timer';
import { BreakToast } from './BreakToast';
import { useNotificationWarning } from './useNotificationWarning';

vi.mock('../../lib/api', () => ({ openNotificationSettings: vi.fn(), prepareTimerNotifications: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true }));
afterEach(() => vi.resetAllMocks());

it('checks permission when a round starts and clears the warning on return from Settings', async () => {
  const task = { path: 'day.md', label: 'Review', line: 1, day: '2026-12-11' };
  const timer = start(initialTimer(), 1000, { id: 'focus', task, minutes: 25, mode: 'pomodoro' });
  vi.mocked(prepareTimerNotifications).mockRejectedValueOnce('Allow notifications').mockResolvedValue(undefined);
  const { result, rerender } = renderHook(({ state, enabled }) => useNotificationWarning(state, enabled),
    { initialProps: { state: timer, enabled: false } });
  rerender({ state: { ...timer, prefs: { ...timer.prefs, breakNotifications: false } }, enabled: true });
  rerender({ state: start(initialTimer(), 1000, { id: 'watch', task, minutes: 25, mode: 'stopwatch' }), enabled: true });
  expect(prepareTimerNotifications).not.toHaveBeenCalled();
  rerender({ state: timer, enabled: true });
  await waitFor(() => expect(result.current).toBe('Allow notifications'));
  fireEvent.focus(window);
  await waitFor(() => expect(result.current).toBeUndefined());
  fireEvent.focus(window);
  rerender({ state: initialTimer(), enabled: true });
  fireEvent.focus(window);
  expect(prepareTimerNotifications).toHaveBeenCalledTimes(2);
});

it('keeps break actions usable after macOS refuses delivery and System Settings cannot open', async () => {
  const user = userEvent.setup(), onStart = vi.fn(), onDismiss = vi.fn();
  vi.mocked(openNotificationSettings).mockRejectedValueOnce(new Error('unavailable'));
  render(<BreakToast alert={{ id: 1, kicker: 'Break ready', tone: 'rest', title: 'Pomodoro complete', body: '25m logged',
    action: 'start-break', actionLabel: 'Relax', breakKind: 'short', breakSeconds: 300, deliveryError: 'Allow notifications' }}
    onStartBreak={onStart} onDismiss={onDismiss} />);
  expect(screen.getByRole('alert')).toHaveTextContent('Allow notifications');
  await user.click(screen.getByRole('button', { name: 'Open notification settings' }));
  expect(screen.getByRole('alert')).toHaveTextContent('System Settings → Notifications → Epizen');
  expect(onDismiss).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Relax' }));
  expect(onStart).toHaveBeenCalledWith(300, 'short');
  expect(onDismiss).toHaveBeenCalledOnce();
});
