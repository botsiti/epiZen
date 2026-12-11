import { expect, it } from 'vitest';
import { createDailyNoteReader } from './dailyNoteIndex';
import { DEFAULT_PERIODIC, periodicCatalog } from './periodic';

const first = '2026-03-01.md', second = '2026-03-02.md';
const texts = new Map([
  [first, '---\nmood: 5\n---\n### Tasks\n- [ ] #daily/code — Draft\n'],
  [second, '---\nmood: 9\n---\n### Tasks\n- [x] #daily/walk — Park\n'],
  ['Index.md', 'General notes'],
]);
const catalog = (names: readonly string[], notes = texts) =>
  periodicCatalog(names.map((path) => ({ path, kind: 'note' })), DEFAULT_PERIODIC, notes);

it('reuses unchanged daily tasks and aggregate facts, and updates only the changed day', () => {
  const read = createDailyNoteReader();
  const original = read('Work', catalog([...texts.keys()]), texts);
  expect(original.categories).toEqual(['code', 'walk']);
  expect(original.scales.mood).toBe(10);
  const updated = new Map(texts).set('Index.md', 'Edited outside daily notes');
  expect(read('Work', catalog([...updated.keys()], updated), updated)).toBe(original);
  updated.set(second, '---\nmood: 2\n---\n### Tasks\n- [ ] #daily/code — Review\n');
  const next = read('Work', catalog([...updated.keys()], updated), updated);
  expect(next.byPath.get(first)?.day).toBe(original.byPath.get(first)?.day);
  expect(next.byPath.get(second)?.day?.tasks[0]?.label).toBe('Review');
  expect(next.scales.mood).toBe(5);
  expect(next.categories).toEqual(['code']);
});

it('forgets removed days, including after the same path and text reappear', () => {
  const read = createDailyNoteReader(), all = catalog([first, second]);
  const original = read('Work', all, texts);
  const removed = read('Work', catalog([second]), texts);
  expect([...removed.byPath.keys()]).toEqual([second]);
  expect(removed.recordedDays.map((note) => note.path)).toEqual([second]);
  expect(removed.categories).toEqual(['walk']);
  const restored = read('Work', all, texts);
  expect(restored.byPath.get(first)?.day).not.toBe(original.byPath.get(first)?.day);
  expect(restored.byPath.get(second)?.day).toBe(original.byPath.get(second)?.day);
});

it('clears parsed content on vault switch and while Periodic is disabled', () => {
  const read = createDailyNoteReader(), all = catalog([first, second]);
  const original = read('Work', all, texts);
  const other = read('Home', catalog([first]), texts);
  expect(other.categories).toEqual(['code']);
  expect(other.byPath.get(first)?.day).not.toBe(original.byPath.get(first)?.day);
  const disabled = read(undefined, all, texts);
  expect(disabled.recordedDays).toEqual([]);
  expect(disabled.byPath.size).toBe(0);
  expect(disabled.categories).toEqual([]);
  const enabled = read('Home', catalog([first]), texts);
  expect(enabled.byPath.get(first)?.day).not.toBe(other.byPath.get(first)?.day);
});
