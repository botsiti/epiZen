import { expect, it, vi } from 'vitest';
import { clockView, timerCommand } from '../../lib/control/protocol';
import { initialTimer, start } from '../../lib/timer';
import { createControl, type ControlHost } from './ports';

function fixture() {
  const now = Date.now();
  const task = { path: 'today.md', label: 'Draft', line: 0, day: '2026-12-15', vault: '/private' };
  const state = start(initialTimer(), now, { id: 'a', task, mode: 'pomodoro' });
  const timer = { state, failures: new Map(), pause: vi.fn() };
  const host = { root: task.vault, timer, enabled: true } as unknown as ControlHost;
  const press = { version: 1, generation: clockView(state, now).generation, action: 'clock', at: now, id: crypto.randomUUID() };
  return { host, timer, press };
}

it('keeps agent tools and vault paths out of the control protocol', async () => {
  const { host } = fixture();
  const request = createControl(() => host, { control: false });
  expect(await request('hello', { version: 1 })).toEqual({ version: 1, status: 'Connected' });
  expect(await request('epizen_action', { version: 1 })).toHaveProperty('error');
  expect(await request('hello', { version: 2 })).toHaveProperty('error');
});
it('binds one press to the displayed timer and permission', async () => {
  const { host, timer, press } = fixture();
  const request = createControl(() => host, { control: true });
  expect(await createControl(() => host, { control: false })('press', press)).toHaveProperty('error');
  expect(await request('press', { ...press, at: 1 })).toHaveProperty('error');
  expect(await request('press', { ...press, id: crypto.randomUUID(), generation: 'other' })).toHaveProperty('error');
  expect(await request('press', press)).toEqual({ ok: true });
  expect(await request('press', press)).toHaveProperty('error');
  expect(timer.pause).toHaveBeenCalledTimes(1);
});
it('distinguishes rest from offered breaks and requires a deliberate reset', () => {
  expect(timerCommand({ action: 'skip' }, 'ready')).toBe('skipBreakToFocus');
  expect(timerCommand({ action: 'skip' }, 'rest')).toBe('endRest');
  expect(timerCommand({ action: 'reset', held: 1999 }, 'idle')).toBeUndefined();
  expect(timerCommand({ action: 'reset', held: 2000 }, 'idle')).toBe('resetCycle');
});
it('defaults task completion writes to locked unless host.allowComplete is explicitly enabled', async () => {
  const { host } = fixture();
  const locked = createControl(() => host, { control: true });
  expect(await locked('snapshot', { version: 1 })).toMatchObject({ control: true, complete: false });
  const unlocked = createControl(() => ({ ...host, allowComplete: true }), { control: true });
  expect(await unlocked('snapshot', { version: 1 })).toMatchObject({ control: true, complete: true });
});
