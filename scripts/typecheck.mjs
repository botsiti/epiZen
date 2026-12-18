#!/usr/bin/env node
// Runs app and E2E TypeScript checks in parallel with incremental build info caches
// and deterministic buffered output.

import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const tscBin = fileURLToPath(new URL('../node_modules/.bin/tsc', import.meta.url));
mkdirSync(new URL('../node_modules/.cache/tsc', import.meta.url), { recursive: true });

function runProject(project) {
  return new Promise((resolve) => {
    const child = spawn(tscBin, ['--noEmit', '-p', project], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks = [];
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => chunks.push(chunk));
    child.on('close', (code) => {
      resolve({ project, ok: code === 0, output: Buffer.concat(chunks).toString('utf8') });
    });
  });
}

const results = await Promise.all([
  runProject('tsconfig.json'),
  runProject('e2e/tsconfig.json'),
]);

let failed = 0;
for (const { ok, output } of results) {
  if (output) process.stdout.write(output);
  if (!ok) failed += 1;
}
process.exit(failed ? 1 : 0);
