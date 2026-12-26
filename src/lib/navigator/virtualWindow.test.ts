/* @vitest-environment node */
import { describe, expect, it } from 'vitest';
import {
  buildPrefixSums,
  computeVirtualRange,
  findStartIndex,
  scrollIndexSafely,
  ScrollIntentQueue,
} from './virtualWindow';

describe('navigator Int32Array prefix-sum virtualizer and scroll intent queue', () => {
  it('computes exact ranges for heterogeneous heights and satisfies < 1ms tick on 10,000 rows', () => {
    const heights = Array.from({ length: 10_000 }, (_, i) => (i % 25 === 0 ? 28 : i % 3 === 0 ? 62 : 94));
    const buildStart = performance.now();
    const layout = buildPrefixSums(heights);
    const buildMs = performance.now() - buildStart;

    expect(layout.count).toBe(10_000);
    expect(layout.offsets.length).toBe(10_001);
    expect(layout.totalHeight).toBe(heights.reduce((a, b) => a + b, 0));
    expect(buildMs).toBeLessThan(process.env.CI ? 10 : 5);

    // Binary search correctness
    expect(findStartIndex(layout, 0)).toBe(0);
    expect(findStartIndex(layout, layout.offsets[5000]!)).toBe(5000);
    expect(findStartIndex(layout, layout.offsets[5000]! + 10)).toBe(5000);
    expect(findStartIndex(layout, layout.totalHeight + 100)).toBe(9999);

    // Measure 100 scroll ticks across 10k rows
    const tickStart = performance.now();
    let maxRendered = 0;
    for (let step = 0; step < 100; step += 1) {
      const top = Math.floor((layout.totalHeight / 100) * step);
      const range = computeVirtualRange(layout, top, 720, 6);
      maxRendered = Math.max(maxRendered, range.end - range.start);
      expect(range.topSpacer + range.bottomSpacer).toBeLessThanOrEqual(layout.totalHeight);
    }
    const perTickMs = (performance.now() - tickStart) / 100;
    expect(perTickMs).toBeLessThan(1);
    expect(maxRendered).toBeLessThanOrEqual(26);
  });

  it('offsets scrollTop by 28px sticky header height so keyboard focus is never obscured (WCAG 2.2)', () => {
    const heights = [28, 94, 94, 94, 94, 94, 94, 94, 94, 94];
    const layout = buildPrefixSums(heights);
    // Suppose row 3 (top = 28 + 94*2 = 216) sits partially tucked behind a 28px sticky header at scrollTop = 200.
    const nextTop = scrollIndexSafely(layout, 3, 200, 400, 28, 'nearest');
    expect(nextTop).toBe(216 - 28);
    // Scrolling down to bring row 8 (bottom = 28 + 94*8 = 780) into 400px viewport
    const downTop = scrollIndexSafely(layout, 8, 0, 400, 28, 'nearest');
    expect(downTop).toBe(780 - 400);
    // Align start always clears sticky header
    expect(scrollIndexSafely(layout, 4, 0, 400, 28, 'start')).toBe(layout.offsets[4]! - 28);
  });

  it('gates scroll intents by indexVersion and priority (top < structure-change < folder-nav < reveal)', () => {
    const queue = new ScrollIntentQueue();
    queue.enqueue({ reason: 'top', indexVersion: 2, align: 'start' });
    queue.enqueue({ reason: 'reveal', indexVersion: 2, targetKey: 'note:A.md', align: 'nearest' });
    // Lower priority at same version must not overwrite reveal
    queue.enqueue({ reason: 'structure-change', indexVersion: 2, targetIndex: 0, align: 'start' });

    // Version 1 is stale — must wait
    expect(queue.consume(1, () => 5)).toBeUndefined();
    expect(queue.peek()?.reason).toBe('reveal');

    // Version 2 satisfies intent and resolves key
    const consumed = queue.consume(2, (key) => (key === 'note:A.md' ? 42 : -1));
    expect(consumed).toEqual({ index: 42, align: 'nearest', reason: 'reveal' });
    expect(queue.peek()).toBeUndefined();
  });
});
