/* @vitest-environment node */
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

function snapshot(root: string) {
  const files = new Map<string, string>();
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files.set(relative(root, path), readFileSync(path).toString('base64'));
  }
  return files;
}

let temp: string;
let vault: string;
const install = () => spawnSync('python3', ['scripts/install-english-skill.py', vault], { encoding: 'utf8' });
beforeEach(() => {
  temp = mkdtempSync(join(tmpdir(), 'epizen-english-'));
  vault = join(temp, 'vault copy');
  cpSync('demo-vault', vault, { recursive: true });
});
afterEach(() => rmSync(temp, { recursive: true, force: true }));

it('installs a self-contained skill and command once, preserving the rest of the vault', () => {
  const before = snapshot(vault);
  expect(install().status).toBe(0);
  const installed = snapshot(vault);
  const skill = '.agents/skills/english';
  const source = snapshot(skill);
  const command = '.claude/commands/english.md';
  const expected = new Map(before);
  for (const [path, bytes] of source) expected.set(skill + '/' + path, bytes);
  expected.set(command, readFileSync(join(vault, command)).toString('base64'));
  expect(installed).toEqual(expected);
  expect(readFileSync(join(vault, command), 'utf8')).toContain(skill + '/SKILL.md');
  expect(install().status).toBe(0);
  expect(snapshot(vault)).toEqual(installed);
});

it('preserves a custom command and rejects a linked skill directory', () => {
  mkdirSync(join(vault, '.claude/commands'), { recursive: true });
  const command = join(vault, '.claude/commands/english.md');
  writeFileSync(command, 'Run my custom exercise');
  const before = snapshot(vault);
  expect(install().status).toBe(1);
  expect(snapshot(vault)).toEqual(before);
  rmSync(command);
  const outside = join(temp, 'outside');
  mkdirSync(outside);
  symlinkSync(outside, join(vault, '.agents'));
  expect(install().status).toBe(1);
  expect(snapshot(outside).size).toBe(0);
});
