/**
 * Zero-dependency deterministic `Int32Array` prefix-sum binary-search virtualizer,
 * WCAG 2.2 Focus Not Obscured sticky-header offset helper, and version-gated scroll intent queue.
 */

export interface PrefixLayout {
  /** Length `count + 1`; `offsets[i]` is the top px of row `i`, `offsets[count]` is total height. */
  readonly offsets: Int32Array;
  readonly totalHeight: number;
  readonly count: number;
}

export interface VirtualRange {
  readonly start: number;
  readonly end: number;
  readonly topSpacer: number;
  readonly bottomSpacer: number;
  readonly totalHeight: number;
}

export function buildPrefixSums(heights: readonly number[]): PrefixLayout {
  const count = heights.length;
  const offsets = new Int32Array(count + 1);
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    offsets[i] = sum;
    sum += Math.max(0, Math.round(heights[i]!));
  }
  offsets[count] = sum;
  return { offsets, totalHeight: sum, count };
}

/** Binary search for the first row whose bottom edge exceeds `scrollTop` (O(log N)). */
export function findStartIndex(layout: PrefixLayout, scrollTop: number): number {
  const { offsets, count } = layout;
  if (count === 0 || scrollTop <= 0) return 0;
  if (scrollTop >= layout.totalHeight) return count - 1;
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid + 1]! <= scrollTop) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function computeVirtualRange(
  layout: PrefixLayout,
  scrollTop: number,
  viewportHeight: number,
  overscan = 6,
): VirtualRange {
  const { offsets, totalHeight, count } = layout;
  if (count === 0) {
    return { start: 0, end: 0, topSpacer: 0, bottomSpacer: 0, totalHeight: 0 };
  }
  const clampedTop = Math.max(0, scrollTop);
  const viewH = viewportHeight > 0 ? viewportHeight : 640;
  const firstVisible = findStartIndex(layout, clampedTop);
  const lastVisible = findStartIndex(layout, clampedTop + viewH);
  const start = Math.max(0, firstVisible - overscan);
  const end = Math.min(count, lastVisible + 1 + overscan);
  const topSpacer = offsets[start]!;
  const bottomSpacer = Math.max(0, totalHeight - offsets[end]!);
  return { start, end, topSpacer, bottomSpacer, totalHeight };
}

export type ScrollAlign = 'nearest' | 'start' | 'center';

/**
 * Computes the target `scrollTop` that brings row `index` cleanly into view while keeping it
 * at least `stickyHeaderPx` (default `28px`) below the top edge so sticky group headers never
 * obscure keyboard-focused cards (WCAG 2.2 AA Focus Not Obscured).
 */
export function scrollIndexSafely(
  layout: PrefixLayout,
  index: number,
  scrollTop: number,
  viewportHeight: number,
  stickyHeaderPx = 28,
  align: ScrollAlign = 'nearest',
): number {
  if (layout.count === 0 || index < 0 || index >= layout.count) return Math.max(0, scrollTop);
  const rowTop = layout.offsets[index]!;
  const rowBottom = layout.offsets[index + 1]!;
  const viewH = viewportHeight > 0 ? viewportHeight : 640;
  const maxScroll = Math.max(0, layout.totalHeight - viewH);
  const clearance = Math.max(0, Math.min(stickyHeaderPx, Math.floor(viewH / 3)));

  let target = scrollTop;
  if (align === 'start') {
    target = rowTop - clearance;
  } else if (align === 'center') {
    const rowMid = (rowTop + rowBottom) / 2;
    target = rowMid - (viewH + clearance) / 2;
  } else {
    const visibleTop = scrollTop + clearance;
    const visibleBottom = scrollTop + viewH;
    if (rowTop < visibleTop) {
      target = rowTop - clearance;
    } else if (rowBottom > visibleBottom) {
      target = rowBottom - viewH;
    }
  }
  return Math.max(0, Math.min(maxScroll, Math.round(target)));
}

export type ScrollIntentReason = 'top' | 'structure-change' | 'folder-nav' | 'reveal';

const INTENT_PRIORITY: Record<ScrollIntentReason, number> = {
  top: 1,
  'structure-change': 2,
  'folder-nav': 3,
  reveal: 4,
};

export interface ScrollIntent {
  readonly reason: ScrollIntentReason;
  readonly indexVersion: number;
  readonly targetIndex?: number;
  readonly targetKey?: string;
  readonly align: ScrollAlign;
}

/**
 * Version-gated priority queue for virtual list scroll requests (`top < structure-change < folder-nav < reveal`).
 * Prevents race conditions when toggling descendants, changing filters, or revealing the active note.
 */
export class ScrollIntentQueue {
  private pending: ScrollIntent | undefined;

  enqueue(intent: ScrollIntent): void {
    if (!this.pending) {
      this.pending = intent;
      return;
    }
    const nextPrio = INTENT_PRIORITY[intent.reason];
    const curPrio = INTENT_PRIORITY[this.pending.reason];
    if (nextPrio >= curPrio || intent.indexVersion > this.pending.indexVersion) {
      this.pending = intent;
    }
  }

  peek(): ScrollIntent | undefined {
    return this.pending;
  }

  clear(): void {
    this.pending = undefined;
  }

  /**
   * Consumes the pending intent once `currentVersion >= intent.indexVersion`, returning the
   * resolved row index (or `0` for `'top'`) and alignment, or `undefined` if still waiting.
   */
  consume(
    currentVersion: number,
    resolveKeyIndex?: (key: string) => number,
  ): { index: number; align: ScrollAlign; reason: ScrollIntentReason } | undefined {
    const intent = this.pending;
    if (!intent || currentVersion < intent.indexVersion) return undefined;
    this.pending = undefined;
    if (intent.reason === 'top') {
      return { index: 0, align: 'start', reason: intent.reason };
    }
    if (intent.targetIndex !== undefined && intent.targetIndex >= 0) {
      return { index: intent.targetIndex, align: intent.align, reason: intent.reason };
    }
    if (intent.targetKey !== undefined && resolveKeyIndex) {
      const idx = resolveKeyIndex(intent.targetKey);
      if (idx >= 0) return { index: idx, align: intent.align, reason: intent.reason };
    }
    return undefined;
  }
}
