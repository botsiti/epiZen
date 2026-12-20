#!/usr/bin/env node
// Initializes Tauri 2 Android scaffolding if needed, applies Epizen Android manifest deep-link
// intent filter (epizen://), edge-to-edge dark theme (#121416), and launcher icons (without
// touching desktop src-tauri/icons), then builds the verified Android debug APK.
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tauriDir = resolve(root, 'src-tauri');
const androidDir = resolve(tauriDir, 'gen/android');
const manifestPath = resolve(androidDir, 'app/src/main/AndroidManifest.xml');
const resDir = resolve(androidDir, 'app/src/main/res');
const valuesDir = resolve(resDir, 'values');

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', ...opts });
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(' ')}`);
  }
}

if (!existsSync(resolve(androidDir, 'build.gradle.kts'))) {
  run('npx', ['tauri', 'android', 'init', '--ci']);
}

// Generate Android adaptive/launcher icons into build-temp dir so desktop src-tauri/icons stays clean
const iconTmp = resolve(tauriDir, 'target/mobile-icons');
rmSync(iconTmp, { recursive: true, force: true });
mkdirSync(iconTmp, { recursive: true });
run('npx', ['tauri', 'icon', 'src-tauri/icons/icon.png', '--output', iconTmp]);
const androidIconsSrc = resolve(iconTmp, 'android');
if (existsSync(androidIconsSrc)) {
  cpSync(androidIconsSrc, resDir, { recursive: true, force: true });
}

// Apply edge-to-edge dark theme & colors
mkdirSync(valuesDir, { recursive: true });
copyFileSync(resolve(tauriDir, 'mobile/android/colors.xml'), resolve(valuesDir, 'colors.xml'));
copyFileSync(resolve(tauriDir, 'mobile/android/themes.xml'), resolve(valuesDir, 'themes.xml'));

// Inject epizen:// deep-link intent filter into MainActivity if not present
if (existsSync(manifestPath)) {
  const manifest = readFileSync(manifestPath, 'utf8');
  if (!manifest.includes('android:scheme="epizen"')) {
    const intentSnippet = readFileSync(resolve(tauriDir, 'mobile/android/deep-link-intent.xml'), 'utf8');
    const updated = manifest.replace('</activity>', `${intentSnippet}        </activity>`);
    writeFileSync(manifestPath, updated);
  }
}

// Build frontend & Android debug APK
run('npm', ['run', 'build']);
run('npx', ['tauri', 'android', 'build', '--apk', '--debug', '--target', 'aarch64']);

const apkPath = resolve(androidDir, 'app/build/outputs/apk/universal/debug/app-universal-debug.apk');
const arm64ApkPath = resolve(androidDir, 'app/build/outputs/apk/arm64/debug/app-arm64-debug.apk');
const built = existsSync(apkPath) ? apkPath : arm64ApkPath;
if (!existsSync(built)) {
  throw new Error(`Expected Android debug APK at ${apkPath} or ${arm64ApkPath}`);
}
console.log(`Built Android debug APK: ${built}`);
