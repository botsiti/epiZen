/* @vitest-environment node */
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';
import { builtInPeriodicText } from '../src/lib/periodic';
import { addCalendarTasks } from '../src/lib/dailyCalendarImport';

it('creates just the new daily note on a vault copy and preserves it on a concurrent creation', () => {
  const root = mkdtempSync(join(tmpdir(), 'epizen-calendar-import-'));
  const snapshot = () => new Map(readdirSync(root, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((entry) => {
    const path = join(entry.parentPath, entry.name);
    return [relative(root, path), readFileSync(path).toString('base64')];
  }));
  try {
    cpSync(new URL('../demo-vault', import.meta.url), root, { recursive: true });
    const before = snapshot();
    const path = 'Calendar/2026/days 2026/13.12.2026.md';
    const text = addCalendarTasks(builtInPeriodicText('day', new Date(2026, 11, 13)), [{ category: 'sport', label: 'Weekly swim', focusId: 'cal-swim' }]);
    writeFileSync(join(root, path), text, { flag: 'wx' });
    expect(() => writeFileSync(join(root, path), 'stale', { flag: 'wx' })).toThrow();
    const after = snapshot();
    expect(after.get(path)).toBe(Buffer.from(text).toString('base64'));
    after.delete(path); expect(after).toEqual(before);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
