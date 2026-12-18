#!/usr/bin/env node
// `npm run check`: every check, running fast independent lanes in parallel with deterministic
// buffered output and CPU budgeting so concurrent lanes never oversubscribe the host.
// Runs all of them even when one fails, then prints one line per check and exits non-zero if any failed.
// `npm run check:fast` (`--fast`) leaves out the e2e run: the day's loop, and CI on a pull
// request. The full run, e2e included, is for the evening, when Bat asks for it.

import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { diffSnapshots, snapshotVault } from './vault-snapshot.mjs';

const demoVault = fileURLToPath(new URL('../demo-vault', import.meta.url));
const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const fast = process.argv.includes('--fast');

const cpus = availableParallelism();
const rustJobs = Math.max(2, Math.floor(cpus * 0.35));
const eslintWorkers = Math.max(1, Math.floor(cpus * 0.25));
const vitestWorkers = Math.max(2, Math.floor(cpus * 0.65));

function runBuffered(name, script, extraArgs = [], extraEnv = {}) {
  return new Promise((resolve) => {
    const started = performance.now();
    const args = ['run', '--silent', script, ...(extraArgs.length ? ['--', ...extraArgs] : [])];
    const child = spawn('npm', args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, FORCE_COLOR: process.stdout.isTTY ? '1' : '0', ...extraEnv },
    });
    const chunks = [];
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => chunks.push(chunk));
    child.on('close', (code) => {
      resolve({
        name,
        script,
        ok: code === 0,
        seconds: (performance.now() - started) / 1000,
        output: Buffer.concat(chunks).toString('utf8'),
      });
    });
  });
}

function runStreaming(name, script) {
  console.log(`\n━━━ ${name} ━━━\n$ ${scripts[script]}\n`);
  const started = performance.now();
  const { status } = spawnSync('npm', ['run', '--silent', script], { stdio: 'inherit' });
  return { name, script, ok: status === 0, seconds: (performance.now() - started) / 1000, output: '' };
}

const wallStarted = performance.now();
const before = snapshotVault(demoVault);

// 1. Fast synchronous version check first.
const versionResult = runStreaming('versions', 'version:check');

// 2. Run independent lanes concurrently (Rust test -> clippy sequentially inside Lane 1
//    to avoid Cargo target-dir lock contention).
const rustLane = async () => {
  const rustEnv = { CARGO_BUILD_JOBS: String(rustJobs) };
  const testResult = await runBuffered('cargo test', 'test:rust', [], rustEnv);
  const clippyResult = await runBuffered('cargo clippy -D warnings', 'lint:rust', [], rustEnv);
  return [testResult, clippyResult];
};

const [[rustTest, rustClippy], lintResult, typeResult, testResult] = await Promise.all([
  rustLane(),
  runBuffered('eslint', 'lint', ['--concurrency', String(eslintWorkers)]),
  runBuffered('tsc', 'typecheck'),
  runBuffered('vitest', 'test', [`--maxWorkers=${vitestWorkers}`]),
]);

const buffered = [rustTest, rustClippy, lintResult, typeResult, testResult];
for (const result of buffered) {
  console.log(`\n━━━ ${result.name} ━━━\n$ ${scripts[result.script]}\n`);
  if (result.output) process.stdout.write(result.output);
}

const results = [versionResult, ...buffered];

if (!fast) {
  results.push(runStreaming('e2e (WebdriverIO)', 'test:e2e'));
}

// Tests may only ever touch a copy of the demo vault.
const changes = diffSnapshots(before, snapshotVault(demoVault));
console.log('\n━━━ demo-vault untouched ━━━\n');
console.log(changes.length ? changes.join('\n') : 'No file in demo-vault/ was added, removed or changed.');
results.push({ name: 'demo-vault untouched', ok: changes.length === 0, seconds: 0 });

const wallSeconds = (performance.now() - wallStarted) / 1000;
const failed = results.filter((result) => !result.ok);
console.log('\n━━━ summary ━━━\n');
for (const { name, ok, seconds } of results) {
  console.log(`${ok ? '✔' : '✘'} ${name.padEnd(26)} ${seconds ? `${seconds.toFixed(1)}s` : ''}`);
}
console.log(
  failed.length
    ? `\n${failed.length} of ${results.length} checks failed in ${wallSeconds.toFixed(1)}s.`
    : `\nAll ${results.length} checks passed in ${wallSeconds.toFixed(1)}s.`,
);
process.exit(failed.length ? 1 : 0);
