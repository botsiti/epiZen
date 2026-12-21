import { expect, it, vi } from 'vitest';
import { readNote, writeNoteScoped } from '../../lib/api';
import { dayKey, heartbeat, initialTimer, pause, resume, start, stop, tick, type TimerMode, type TimerTask } from '../../lib/timer';
import { createControl, type ControlHost } from './ports';

vi.mock('../../lib/api', () => ({ readNote: vi.fn(), writeNoteScoped: vi.fn() }));
const path = 'today.md';
const source = '- [ ] Draft\n- [ ] Review <!-- focus-id: 20261027-02 -->';
function setup(complete = false) {
  vi.mocked(readNote).mockResolvedValue(source);
  const state = start(initialTimer(), Date.now(), { id: 's', task: { vault: 'demo', day: dayKey(new Date()), path, line: 0, label: 'Draft' }, mode: 'pomodoro', minutes: 42 });
  const timer = {
    state, failures: new Map(),
    start: vi.fn((task: TimerTask, mode: TimerMode, minutes: number) => {
      timer.state = start(timer.state, Date.now(), { id: crypto.randomUUID(), task, mode, minutes });
    }),
    stop: vi.fn(() => { timer.state = stop(timer.state, Date.now()); }),
    pause: () => { timer.state = pause(timer.state, Date.now()); },
    resume: () => { timer.state = resume(timer.state, Date.now()); },
  };
  const host = { timer, root: 'demo', enabled: true, notes: {
    hidden: [], path: () => path, known: new Map([[path, source]]), color: () => '#ffffff', saved: vi.fn(), validate: vi.fn(),
  } } as unknown as ControlHost;
  const run = createControl(() => host, { control: true, complete });
  const snapshot = async () => await run('snapshot', { version: 1, tasks: true }) as { rows: { token: string }[]; clock: { generation: string } };
  const press = (view: Awaited<ReturnType<typeof snapshot>>, slot: number, held = 0, action = 'task') => run('press', {
    version: 1, id: crypto.randomUUID(), action, held, token: view.rows[slot]?.token, generation: view.clock.generation, at: Date.now(),
  });
  return { timer, host, snapshot, press };
}

it('pauses and resumes the active Pomodoro, and saves on hold in either state', async () => {
  const { snapshot, timer, press } = setup();
  await press(await snapshot(), 0, 1999);
  expect(timer.state.session?.pausedAt).toBeDefined();
  await press(await snapshot(), 0);
  expect(timer.state.session?.pausedAt).toBeUndefined();
  expect(timer.state.session?.id).toBe('s');
  await press(await snapshot(), 0, 2000);
  expect(timer.state.session).toBeUndefined();
  await press(await snapshot(), 0, 2000);
  expect(timer.state.session?.planned).toBe(42 * 60);
  await press(await snapshot(), 0);
  await press(await snapshot(), 0, 2000);
  expect(timer.stop).toHaveBeenCalledTimes(2);
  expect(timer.state.session).toBeUndefined();
});

it('switches rows, stops a stopwatch on tap and converts it on hold', async () => {
  const { snapshot, timer, press } = setup();
  await press(await snapshot(), 1, 1999);
  expect(timer.start).toHaveBeenCalledWith(expect.objectContaining({ label: 'Review', focusId: '20261027-02' }), 'stopwatch', 42);
  await press(await snapshot(), 1);
  expect(timer.state.session).toBeUndefined();
  await press(await snapshot(), 0);
  expect(timer.state.session?.mode).toBe('stopwatch');
  await press(await snapshot(), 0, 2000);
  expect(timer.state.session?.mode).toBe('pomodoro');
  await press(await snapshot(), 1, 2000);
  expect(timer.start).toHaveBeenLastCalledWith(expect.objectContaining({ label: 'Review' }), 'pomodoro', 42);
});

it.each([true, false])('starts either timer through a break (automatic rest %s)', async autoStartBreak => {
  for (const held of [0, 2000]) {
    const { snapshot, timer, press } = setup();
    timer.state.prefs.autoStartBreak = autoStartBreak;
    const doneAt = Date.now() + 42 * 60_000;
    timer.state = tick(heartbeat(timer.state, doneAt - 1000), doneAt).state;
    expect(autoStartBreak ? timer.state.rest : timer.state.pendingBreak).toBeDefined();
    timer.state.pending = []; // Prior block persisted.
    expect(await press(await snapshot(), 1, held)).toEqual({ ok: true });
    expect(timer.state.session?.mode).toBe(held ? 'pomodoro' : 'stopwatch');
    expect(timer.state.rest ?? timer.state.pendingBreak).toBeUndefined();
  }
});
it('rejects a row moved after the initial snapshot and blocks switching with a failed save', async () => {
  const { snapshot, timer, press, host } = setup();
  const view = await snapshot();
  vi.mocked(readNote).mockResolvedValueOnce('- [ ] Different\n' + source);
  expect(await press(view, 1)).toHaveProperty('error');
  host.timer.saveError = 'failed';
  expect(await press(await snapshot(), 0)).toHaveProperty('error');
  expect(timer.start).not.toHaveBeenCalled();
  expect(timer.stop).not.toHaveBeenCalled();
});
it('requires a separate grant and a hold, refuses the running task and writes only over the exact source', async () => {
  const locked = setup();
  await locked.press(await locked.snapshot(), 1, 2000, 'complete');
  const { press, snapshot, host } = setup(true);
  const view = await snapshot();
  await press(view, 0, 2000, 'complete');
  await press(view, 1, 1999, 'complete');
  expect(writeNoteScoped).not.toHaveBeenCalled();
  expect(await press(view, 1, 2000, 'complete')).toEqual({ ok: true });
  const changed = source.replace('[ ] Review', '[x] Review');
  expect(writeNoteScoped).toHaveBeenCalledWith('demo', path, changed, source);
  expect(host.notes?.saved).toHaveBeenCalledWith(path, changed);
});
