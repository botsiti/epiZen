#!/usr/bin/env node
// Build Epizen.app on macOS, optionally applying a code-signing identity from
// EPIZEN_SIGNING_IDENTITY without modifying src-tauri/tauri.conf.json.

import { execFileSync, spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

/**
 * Returns the Tauri `--config` JSON override when `EPIZEN_SIGNING_IDENTITY` is set.
 * @param {Record<string, string | undefined>} [env]
 */
export function signingConfig(env = process.env) {
  const signingIdentity = env.EPIZEN_SIGNING_IDENTITY?.trim();
  if (!signingIdentity) return undefined;
  return { bundle: { macOS: { signingIdentity } } };
}

/**
 * Builds the CLI arguments for `tauri build --bundles app`.
 * @param {string[]} [extraArgs]
 * @param {Record<string, string | undefined>} [env]
 */
export function tauriBuildArgs(extraArgs = [], env = process.env) {
  const args = ['build', '--bundles', 'app', ...extraArgs];
  const config = signingConfig(env);
  if (config) {
    args.push('--config', JSON.stringify(config));
  }
  return args;
}

/**
 * Resolves the built `.app` bundle path for the given `tauri build` arguments.
 * @param {string[]} [extraArgs]
 * @param {string} [baseDir]
 */
export function resolveAppPath(extraArgs = [], baseDir = root) {
  let target;
  for (let i = 0; i < extraArgs.length; i += 1) {
    const arg = extraArgs[i];
    if (arg === '--target' && extraArgs[i + 1]) {
      target = extraArgs[i + 1];
      i += 1;
    } else if (arg?.startsWith('--target=')) {
      target = arg.slice('--target='.length);
    }
  }
  const profile = extraArgs.includes('--debug') ? 'debug' : 'release';
  const parts = ['src-tauri', 'target'];
  if (target) parts.push(target);
  parts.push(profile, 'bundle', 'macos', 'Epizen.app');
  return resolve(baseDir, ...parts);
}

/**
 * Verifies `codesign -dvvv` output confirms a non-ad-hoc signature with a TeamIdentifier.
 * @param {string} details
 */
export function assertSignedAppDetails(details) {
  const signature = /^Signature=(.+)$/m.exec(details)?.[1]?.trim();
  const teamIdentifier = /^TeamIdentifier=(.+)$/m.exec(details)?.[1]?.trim();
  if (!signature || signature.toLowerCase() === 'adhoc') {
    throw new Error(`Expected a signed macOS app, got Signature=${signature ?? 'missing'}.`);
  }
  if (!teamIdentifier || teamIdentifier.toLowerCase() === 'not set') {
    throw new Error(`Expected a non-empty TeamIdentifier, got TeamIdentifier=${teamIdentifier ?? 'missing'}.`);
  }
  return { signature, teamIdentifier };
}

function main() {
  if (process.platform !== 'darwin') {
    throw new Error('scripts/build-macos-app.mjs must be run on macOS.');
  }
  const extraArgs = process.argv.slice(2);
  const tauriBin = resolve(root, 'node_modules/.bin/tauri');
  execFileSync(tauriBin, tauriBuildArgs(extraArgs, process.env), { cwd: root, stdio: 'inherit' });

  if (signingConfig(process.env)) {
    const app = resolveAppPath(extraArgs, root);
    execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
    const inspected = spawnSync('codesign', ['-dvvv', app], { encoding: 'utf8' });
    if (inspected.status !== 0) {
      throw new Error(`codesign -dvvv failed for ${app}: ${inspected.stderr || inspected.stdout}`);
    }
    assertSignedAppDetails(`${inspected.stdout ?? ''}\n${inspected.stderr ?? ''}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
