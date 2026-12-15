import { expect, it } from 'vitest';
import { taskGesture } from './commands';

it('uses the two-second boundary to choose a timer or convert a stopwatch', () => {
  expect(taskGesture(false, undefined, 'idle', 1999)).toBe('stopwatch');
  expect(taskGesture(true, 'stopwatch', 'stopwatch', 0)).toBe('stop');
  expect(taskGesture(true, 'stopwatch', 'stopwatch', 2000)).toBe('pomodoro');
});

it('toggles a Pomodoro and saves it in either state', () => {
  expect(taskGesture(true, 'pomodoro', 'pomodoro', 0)).toBe('pause');
  expect(taskGesture(true, 'pomodoro', 'paused', 0)).toBe('resume');
  for (const phase of ['pomodoro', 'paused']) {
    expect(taskGesture(true, 'pomodoro', phase, 2000)).toBe('stop');
  }
});

it('starts the selected mode when switching tasks or leaving a break', () => {
  for (const phase of ['ready', 'rest', 'paused', 'pomodoro', 'stopwatch']) {
    const mode = ['ready', 'rest'].includes(phase) ? undefined : phase === 'stopwatch' ? phase : 'pomodoro';
    expect(taskGesture(false, mode, phase, 0)).toBe('stopwatch');
    expect(taskGesture(false, mode, phase, 2000)).toBe('pomodoro');
  }
});
