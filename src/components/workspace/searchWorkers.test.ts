import { expect, it, vi } from 'vitest';
import { scheduleSearch } from './searchWorkers';
it('limits concurrent searches, prioritizes the dialog and cancels queued embedded jobs', () => {
  const seen: string[] = [];
  const first = scheduleSearch(() => seen.push('a'), false);
  const second = scheduleSearch(() => seen.push('b'), false);
  const cancelled = scheduleSearch(vi.fn(() => seen.push('cancelled')), false);
  const embedded = scheduleSearch(() => seen.push('embedded'), false);
  const foreground = scheduleSearch(() => seen.push('dialog'), true);
  expect(seen).toEqual(['a', 'b']);
  cancelled(); first();
  expect(seen).toEqual(['a', 'b', 'dialog']);
  second(); foreground(); embedded();
  expect(seen).toEqual(['a', 'b', 'dialog', 'embedded']);
});
