import { expect, it } from 'vitest';
import { seriesPath } from './seriesPath';

it('never draws across missing records and keeps extrema inside the observed range', () => {
  const values = [1, 5, 5, 0, undefined, 3, undefined, 2, 4, 3];
  const runs = seriesPath(values, i => 3 * i, value => value);
  expect(runs.map(r => [r.first, r.last])).toEqual([[0, 3], [7, 9]]);
  for (const run of runs) {
    run.path.split(' C').slice(1).forEach((segment, i) => {
      const [a, b] = [values[run.first + i]!, values[run.first + i + 1]!];
      const [, firstY,, lastY,, endY] = segment.split(' ').map(Number);
      expect(endY).toBe(b);
      for (const control of [firstY, lastY]) {
        expect(control).toBeGreaterThanOrEqual(Math.min(a, b));
        expect(control).toBeLessThanOrEqual(Math.max(a, b));
      }
    });
  }
});
