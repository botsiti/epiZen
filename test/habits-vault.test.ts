/* @vitest-environment node */
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { expect, it } from 'vitest';
import { addRecord } from '../src/lib/cbt';
import { parseDay } from '../src/lib/day';
import { changeHabit, newHabit, readHabit, setHabitValue, setHabitCompletion } from '../src/lib/habits';
const snapshot = (root: string) => new Map(readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => { const path = join(e.parentPath, e.name);return [relative(root, path), readFileSync(path).toString('base64')]; }));
it('keeps every other file byte-identical during creation, completion and archive/reactivation', () => {
  const root = mkdtempSync(join(tmpdir(), 'epizen-habits-'));
  try {
    cpSync(new URL('../demo-vault', import.meta.url), root, { recursive: true });
    const before = snapshot(root);const created = newHabit('No sweets', '2026-08-14', 'habit-sweets-001');
    mkdirSync(dirname(join(root, created.path)), { recursive: true });writeFileSync(join(root, created.path), created.text);
    const dayPath = 'Calendar/2026/days 2026/14.08.2026.md';const original = readFileSync(join(root, dayPath), 'utf8');
    const habit = readHabit(created.path, created.text)!;const completed = setHabitCompletion(original, habit, false, true);writeFileSync(join(root, dayPath), completed);
    const archivedText = changeHabit(created.text, habit, { kind: 'archive', date: '2026-09-01' });const archived = readHabit(created.path, archivedText)!;
    writeFileSync(join(root, created.path), changeHabit(archivedText, archived, { kind: 'resume', date: '2026-10-01', restart: false }));
    expect(readFileSync(join(root, dayPath), 'utf8')).toBe(completed);
    const after = snapshot(root);expect([...before].filter(([path, data]) => after.get(path) !== data).map(([path]) => path)).toEqual([dayPath]);
    expect([...after.keys()].filter((path) => !before.has(path))).toEqual([created.path]);
    expect(setHabitCompletion(completed, habit, true, true)).toBe(completed);
    expect(() => changeHabit(archivedText + '\nOutside edit.', archived, { kind: 'resume', date: '2026-10-01', restart: false })).toThrow('changed outside');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it('logs a partial daily goal on a copy and preserves every other file byte-for-byte', () => {
  const root = mkdtempSync(join(tmpdir(), 'epizen-measure-'));
  try {
    cpSync(new URL('../demo-vault', import.meta.url), root, { recursive: true });
    const before = snapshot(root);
    const note = newHabit('Water', '2026-08-01', 'habit-water-001', undefined, { kind: 'goal', target: 8, unit: 'glasses' });
    const habit = readHabit(note.path, note.text)!;
    const path = 'Calendar/2026/days 2026/14.08.2026.md';
    const original = readFileSync(join(root, path), 'utf8');
    const partial = setHabitValue(original, habit, undefined, 3.5);
    expect(partial).toContain('> - [ ] Water [habit::habit-water-001] [habit_value::3.5]');
    expect(partial.replace(/^> - \[ \] Water.*\r?\n/m, '')).toBe(original);
    writeFileSync(join(root, path), partial);
    const after = snapshot(root);
    expect([...after.keys()]).toEqual([...before.keys()]);
    expect([...after].filter(([key, bytes]) => before.get(key) !== bytes).map(([key]) => key)).toEqual([path]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it.each(['\n', '\r\n'])('adds a first habit outside the stream and preserves CBT prose and records through later edits (%j)', (eol) => {
  const root = mkdtempSync(join(tmpdir(), 'epizen-habit-cbt-'));
  try {
    cpSync(new URL('../demo-vault', import.meta.url), root, { recursive: true });
    const path = 'Calendar/2026/days 2026/25.11.2026.md';
    const note = join(root, path);
    const input = { situation: 'A test reflection', before: ['Worried'], distortions: [], balanced: 'One step.', after: [] };
    const original = addRecord(['### Tasks', '', '### stream of consc', '> Keep this quote.', ''].join(eol), input, '12:05');
    writeFileSync(note, original, { flag: 'wx' });
    const before = snapshot(root);
    const habit = { id: 'habit-walk-01', name: 'Walk', aliases: [], periods: [] };
    const marked = setHabitCompletion(original, habit, false, true);
    const block = ['> [!habits]- Habits', '> - [x] Walk [habit::habit-walk-01]', '', ''].join(eol);
    expect(marked).toBe(original.replace('### stream of consc', block + '### stream of consc'));
    writeFileSync(note, marked);
    expect(parseDay(marked).stream).toEqual(['> Keep this quote.']);
    expect(parseDay(marked).records.map((r) => r.raw)).toEqual(parseDay(original).records.map((r) => r.raw));
    const second = addRecord(marked, input, '12:15');
    const unchecked = setHabitCompletion(second, habit, true, false);
    expect(unchecked).toBe(second.replace('[x] Walk', '[ ] Walk'));
    expect(parseDay(unchecked).records.map((r) => r.time)).toEqual(['12:05', '12:15']);
    writeFileSync(note, unchecked);
    expect([...snapshot(root)].filter(([key, bytes]) => bytes !== before.get(key)).map(([key]) => key)).toEqual([path]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
