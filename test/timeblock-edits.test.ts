/* @vitest-environment node */
// The timer's, the calendar's and the task menu's writes, run on every daily note of a copy of
// the demo vault: each changes the lines it means to (a block and the task's minutes, a new task
// and its block, a task's line, a task with its blocks, or a planned task's focus-id), in the one
// note it was given, and nothing else in the vault.
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parseDay } from '../src/lib/day';
import { addBlock, addSubtask, addTaskWithBlock, addTaskWithFocusId, deleteSubtask, deleteTask, editSubtask, editTask, withFocusId, type LineRef } from '../src/lib/timeblocks';

const original = fileURLToPath(new URL('../demo-vault', import.meta.url));
const DAYS = 'Calendar/2026/days 2026';
let copy: string;
const dirty = new Set<string>();

const snapshot = (root: string) =>
  new Map(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => {
        const full = join(entry.parentPath, entry.name);
        return [relative(root, full).split(sep).join('/'), readFileSync(full)] as const;
      }),
  );

const originalSnapshot = snapshot(original);
const originalKeys = [...originalSnapshot.keys()].sort();
const cachedDays = readdirSync(join(original, DAYS)).filter((name) => name.endsWith('.md'));

beforeAll(() => {
  copy = join(mkdtempSync(join(tmpdir(), 'epizen-blocks-')), 'demo-vault');
  cpSync(original, copy, { recursive: true });
});

afterEach(() => {
  for (const path of dirty) restore(path);
});

afterAll(() => rmSync(join(copy, '..'), { recursive: true, force: true }));

/** Applies the change to one note of the copy, then compares the whole vault with the original. */
function run(path: string, change: (text: string) => string) {
  const file = join(copy, path);
  dirty.add(path);
  writeFileSync(file, change(readFileSync(file, 'utf8')));
  const after = snapshot(copy);
  expect([...after.keys()].sort()).toEqual(originalKeys);
  const differ = [...after].filter(([key, bytes]) => !bytes.equals(originalSnapshot.get(key) ?? Buffer.alloc(0))).map(([key]) => key);
  return { differ, old: (originalSnapshot.get(path) ?? Buffer.alloc(0)).toString('utf8').split('\n'), now: (after.get(path) ?? Buffer.alloc(0)).toString('utf8').split('\n') };
}

const days = () => cachedDays;
const read = (path: string) => (originalSnapshot.get(path) ?? Buffer.alloc(0)).toString('utf8');
const ref = (text: string, line: number): LineRef => ({ line, text: text.split('\n')[line] ?? '' });
const restore = (path: string) => {
  const bytes = originalSnapshot.get(path);
  if (bytes) writeFileSync(join(copy, path), bytes);
  dirty.delete(path);
};

/** Each daily note's first task that has a time block and a minutes field. */
const cachedTrackedTasks = cachedDays.flatMap((name) => {
  const path = `${DAYS}/${name}`;
  const text = read(path);
  const task = parseDay(text).tasks.find((t) => t.blocks.length && t.minutes);
  return task ? [{ path, text, task }] : [];
});
const trackedTasks = () => cachedTrackedTasks;

describe('time block writes on a copy of the demo vault', () => {
  it('has daily notes with time blocks to run on', () => {
    expect(trackedTasks().length).toBeGreaterThan(40);
  });

  it('adding a block changes the task’s minutes and adds one line, in that one note', () => {
    for (const { path, text, task } of trackedTasks()) {
      const last = task.blocks.at(-1);
      if (!last) continue;
      const { differ, old, now } = run(path, (t) => addBlock(t, ref(text, task.line), 23 * 60, 23 * 60 + 30));
      expect(differ).toEqual([path]);
      expect(now[last.line + 1]).toBe('    - 23:00–23:30');
      expect(now[task.line]).toBe((old[task.line] ?? '').replace(/\[minutes::\d+\]/, `[minutes::${(task.minutes ?? 0) + 30}]`));
      expect(now.filter((_, i) => i !== last.line + 1 && i !== task.line)).toEqual(old.filter((_, i) => i !== task.line));
      restore(path);
    }
  });

  it('editing a task rewrites its line and reconciles its blocks without touching other lines', () => {
    for (const { path, text, task } of trackedTasks()) {
      const { differ, old, now } = run(path, (t) => editTask(t, ref(text, task.line), { words: 'renamed', category: 'study', minutes: 5 }));
      expect(differ).toEqual([path]);
      const box = (old[task.line] ?? '').slice(0, 6);
      expect(now[task.line]).toBe(`${box}#daily/study — renamed [minutes::5]`);
      const editedTask = parseDay(now.join('\n')).tasks.find((item) => item.line === task.line)!;
      expect(editedTask.blocks.reduce((sum, block) => sum + block.end - block.start, 0)).toBe(5);
      // Every line outside the task and its original blocks stays byte-for-byte identical.
      const blockLines = new Set(task.blocks.map((block) => block.line));
      const newBlockLines = new Set(editedTask.blocks.map((block) => block.line));
      expect(now.filter((_, i) => i !== task.line && !newBlockLines.has(i))).toEqual(old.filter((_, i) => i !== task.line && !blockLines.has(i)));
      restore(path);
    }
  });

  it('completes and reopens a scheduled task without changing its metadata or other vault files', () => {
    const path = `${DAYS}/12.08.2026.md`;
    const original = read(path);
    const task = parseDay(original).tasks.find((item) => !item.done)!;
    const source = ref(original, task.line);
    const { differ } = run(path, (text) => editTask(text, source, undefined, true));
    expect(differ).toEqual([path]);
    const completed = readFileSync(join(copy, path), 'utf8');
    expect(completed).toBe(original.replace(source.text, source.text.replace('[ ]', '[x]')).replace('done: 83', 'done: 100'));
    expect(() => editTask(completed, source, undefined, false)).toThrow(/changed/);
    expect(run(path, (text) => editTask(text, ref(completed, task.line), undefined, false)).differ).toEqual([]);
  });

  it('deleting a task removes its line and its blocks only', () => {
    for (const { path, text, task } of trackedTasks()) {
      const { differ, old, now } = run(path, (t) => deleteTask(t, ref(text, task.line)));
      expect(differ).toEqual([path]);
      const gone = new Set([task.line, ...task.blocks.map((block) => block.line)]);
      expect(now).toEqual(old.filter((_, i) => !gone.has(i)));
      restore(path);
    }
  });

  it('a new task with a block adds those two lines to that one note', () => {
    for (const name of days()) {
      const path = `${DAYS}/${name}`;
      const { differ, old, now } = run(path, (t) => addTaskWithBlock(t, 'sport', 'evening run', 19 * 60, 19 * 60 + 45));
      expect(differ).toEqual([path]);
      const at = now.indexOf('- [ ] #daily/sport — evening run [minutes::45]');
      expect(at).toBeGreaterThan(0);
      expect(now[at + 1]).toBe('    - 19:00–19:45');
      expect(now.filter((_, i) => i !== at && i !== at + 1)).toEqual(old);
      restore(path);
    }
  });

  it('planning a task gives its line a focus-id, and changes nothing else', () => {
    for (const { path, text, task } of trackedTasks()) {
      const day = new Date(2026, 7, 14);
      const { differ, old, now } = run(path, (t) => withFocusId(t, ref(text, task.line), day).text);
      expect(differ).toEqual([path]);
      expect(now.flatMap((line, i) => (line === old[i] ? [] : [[i, line]]))).toEqual([[task.line, `${old[task.line] ?? ''} <!-- focus-id: 20260814-01 -->`]]);
      restore(path);
    }
  });

  it('planning a new task adds its one line, with a focus-id and no minutes', () => {
    for (const name of days()) {
      const path = `${DAYS}/${name}`;
      const { differ, old, now } = run(path, (t) => addTaskWithFocusId(t, 'sport', 'evening run', new Date(2026, 7, 14)).text);
      expect(differ).toEqual([path]);
      const at = now.indexOf('- [ ] #daily/sport — evening run <!-- focus-id: 20260814-01 -->');
      expect(at).toBeGreaterThan(0);
      expect(now.filter((_, i) => i !== at)).toEqual(old);
      restore(path);
    }
  });

  it('adding, editing and deleting a subtask changes only that one note and preserves every other line', () => {
    const first = trackedTasks()[0]!;
    const { path, text, task } = first;
    const afterAdd = run(path, (t) => addSubtask(t, ref(text, task.line), 'Verify checklist'));
    expect(afterAdd.differ).toEqual([path]);
    const addedLine = afterAdd.now.indexOf('    - [ ] Verify checklist');
    expect(addedLine).toBe((task.blocks.at(-1)?.line ?? task.line) + 1);
    expect(afterAdd.now.filter((_, i) => i !== addedLine)).toEqual(afterAdd.old);

    const addedText = afterAdd.now.join('\n');
    const afterEdit = run(path, () => editSubtask(addedText, ref(addedText, addedLine), 'Verify release checklist'));
    expect(afterEdit.differ).toEqual([path]);
    expect(afterEdit.now[addedLine]).toBe('    - [ ] Verify release checklist');

    const editedText = afterEdit.now.join('\n');
    const afterDelete = run(path, () => deleteSubtask(editedText, ref(editedText, addedLine)));
    expect(afterDelete.differ).toEqual([]);
  });
});
