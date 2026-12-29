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
// Opt in on a busy Mac when parallel compilers distort wall-clock benchmarks.
// This changes scheduling only. The commands, fixtures and budgets stay identical.
const serial = process.argv.includes('--serial');

const cpus = availableParallelism();
// typecheck runs two tsc processes. Leave another core for the host, then
// divide the rest among the three worker pools instead of budgeting each
// independently. Cargo's build job limit does not constrain the test harness.
const rustJobs = serial ? 1 : Math.max(1, Math.floor(cpus * 0.35));
const eslintWorkers = serial ? 1 : Math.max(1, Math.floor(cpus * 0.25));
const vitestWorkers = serial ? 1 : Math.max(1, cpus - 3 - rustJobs - eslintWorkers);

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
  const rustEnv = {
    CARGO_BUILD_JOBS: String(rustJobs),
    RUST_TEST_THREADS: process.env.RUST_TEST_THREADS ?? String(rustJobs),
  };
  const testResult = await runBuffered('cargo test', 'test:rust', [], rustEnv);
  const clippyResult = await runBuffered('cargo clippy -D warnings', 'lint:rust', [], rustEnv);
  return [testResult, clippyResult];
};

const lanes = [
  rustLane,
  () => runBuffered('eslint', 'lint', ['--concurrency', String(eslintWorkers)]),
  () => runBuffered('tsc', 'typecheck'),
  () => runBuffered('vitest', 'test', [`--maxWorkers=${vitestWorkers}`]),
];

const completed = [];
if (serial) {
  for (const run of lanes) completed.push(await run());
} else {
  completed.push(...await Promise.all(lanes.map((run) => run())));
}
const buffered = completed.flat();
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
