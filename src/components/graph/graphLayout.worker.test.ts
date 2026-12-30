import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_GRAPH_OPTIONS } from '../../lib/graphOptions';
import type { LayoutFrame, LayoutRequest } from './graphLayout';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function worker() {
  vi.useFakeTimers();
  const frames: LayoutFrame[] = [];
  const scope = {
    onmessage: undefined as ((e: { data: LayoutRequest }) => void) | undefined,
    postMessage: (frame: LayoutFrame) => frames.push(frame),
  };
  vi.stubGlobal('self', scope);
  await import('./graphLayout.worker');
  const send = (data: LayoutRequest) => scope.onmessage!({ data });
  const start = () => send({ type: 'start', local: false, options: DEFAULT_GRAPH_OPTIONS,
    nodes: [{ radius: 3 }, { radius: 5 }, { radius: 2 }],
    edges: [{ source: 0, target: 1 }, { source: 1, target: 2 }] });
  start();
  return { frames, send, start };
}

it('delivers just the final projection for reduced motion and keeps the same layout', async () => {
  const { frames, send } = await worker();
  for (let i = 0; i < 120 && !frames.at(-1)?.settled; i++) send({ type: 'step', revision: 1 });
  expect(frames.length).toBeGreaterThan(1);
  const end = frames.at(-1)!;
  expect(end.settled).toBe(true);
  vi.resetModules();
  const reduced = await worker();
  reduced.send({ type: 'step', revision: 2, settleOnly: true });
  vi.advanceTimersByTime(2000);
  expect(reduced.frames).toEqual([{ ...end, revision: 2 }]);
});

it('yields to dragging before the solver settles and does not publish an old timer after a restart', async () => {
  const { frames, send, start } = await worker();
  send({ type: 'step', revision: 3, settleOnly: true });
  expect(frames).toHaveLength(0);
  send({ type: 'move', index: 1, x: 60, y: 30, release: false });
  expect(frames[0]).toMatchObject({ revision: 3, settled: false });
  send({ type: 'step', revision: 4 });
  expect(frames[1]!.positions.slice(2, 4)).toEqual(new Float32Array([60, 30]));
  send({ type: 'move', index: 1, x: 60, y: 30, release: true });
  send({ type: 'step', revision: 5, settleOnly: true });
  start();
  send({ type: 'step', revision: 6, settleOnly: true });
  vi.advanceTimersByTime(2000);
  expect(frames.map(f => f.revision)).toEqual([3, 4, 6]);
  expect(frames.at(-1)?.settled).toBe(true);
});
