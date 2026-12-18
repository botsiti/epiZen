/* @vitest-environment node */
// The day page's writes, run on every daily note of a copy of the demo vault: each changes the
// one line it means to (or adds one), in the one note it was given, and nothing else in the vault.
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { addTask, setProperty } from '../src/lib/edits';
import { sleepParts, sleepValue } from '../src/lib/sleep';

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
const restore = (path: string) => {
  const bytes = originalSnapshot.get(path);
  if (bytes) writeFileSync(join(copy, path), bytes);
  dirty.delete(path);
};

beforeAll(() => {
  copy = join(mkdtempSync(join(tmpdir(), 'epizen-edits-')), 'demo-vault');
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

const days = () => readdirSync(join(original, DAYS)).filter((name) => name.endsWith('.md'));

describe('periodic page writes on a copy of the demo vault', () => {
  it('writes hours and minutes into only the existing sleep property', () => {
    const path = `${DAYS}/14.08.2026.md`;
    const value = sleepValue('11', '1');
    const { differ, old, now } = run(path, (text) => setProperty(text, 'sleep', value));
    expect(differ).toEqual([path]);
    expect(now).toHaveLength(old.length);
    expect(now.flatMap((line, i) => line === old[i] ? [] : [line])).toEqual([`sleep: ${value}`]);
    expect(sleepParts(Number(value))).toEqual({ hours: '11', minutes: '1' });
  });

  it('setting mood rewrites that one line of that one note', () => {
    for (const name of days()) {
      const path = `${DAYS}/${name}`;
      const { differ, old, now } = run(path, (text) => setProperty(text, 'mood', '1'));
      expect(differ).toEqual([path]);
      expect(now).toHaveLength(old.length);
      const lines = now.flatMap((line, i) => (line === old[i] ? [] : [line]));
      // The demo's moods run 2 to 5, so 1 is always a change.
      expect(lines).toEqual(['mood: 1']);
      restore(path);
    }
  });

  it('adding a task adds that one line to that one note', () => {
    for (const name of days()) {
      const path = `${DAYS}/${name}`;
      const { differ, old, now } = run(path, (text) => addTask(text, 'sport', 'evening run', 30));
      expect(differ).toEqual([path]);
      const at = now.indexOf('- [ ] #daily/sport — evening run [minutes::30]');
      expect(at).toBeGreaterThan(0);
      expect(now.filter((_, i) => i !== at)).toEqual(old);
      // It lands right after the Tasks section's last task or time block.
      expect(old[at - 1]).toMatch(/^(- \[[ x]\] #daily\/| {4}- \d\d:\d\d–)/);
      restore(path);
    }
  });
});
