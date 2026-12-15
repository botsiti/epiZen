import { expect, it, vi } from 'vitest';
import { readNote, writeNoteScoped } from '../../lib/api';
import { dayKey, initialTimer, start } from '../../lib/timer';
import { createControl, type ControlHost } from './ports';

vi.mock('../../lib/api', () => ({ readNote: vi.fn(), writeNoteScoped: vi.fn() }));
const path = 'today.md';
const source = '- [ ] Draft\n- [ ] Review <!-- focus-id: 20261027-02 -->';
function setup(complete = false) {
  vi.mocked(readNote).mockResolvedValue(source);
  const state = start(initialTimer(), Date.now(), { id: 's', task: { vault: 'demo', day: dayKey(new Date()), path, line: 0, label: 'Draft' }, mode: 'pomodoro', minutes: 42 });
  const timer = { state, failures: new Map(), start: vi.fn(), stop: vi.fn() };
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

it('stops the same task and uses configured duration on hold', async () => {
  const { snapshot, timer, press } = setup();
  const view = await snapshot();
  await press(view, 0);
  expect(timer.stop).toHaveBeenCalledOnce();
  await press(view, 1, 1999);
  expect(timer.start).toHaveBeenCalledWith(expect.objectContaining({ label: 'Review', focusId: '20261027-02' }), 'stopwatch', 42);
  await press(view, 1, 2000);
  expect(timer.start).toHaveBeenLastCalledWith(expect.objectContaining({ label: 'Review' }), 'pomodoro', 42);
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
