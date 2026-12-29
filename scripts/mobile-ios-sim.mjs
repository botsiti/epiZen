#!/usr/bin/env node
// Initializes Tauri 2 iOS scaffolding if needed, applies Epizen iOS Info.plist / dark launch
// screen / icons (without touching desktop icons), builds the frontend + Rust staticlib for
// aarch64-apple-ios-sim, and builds the iOS Simulator .app via xcodebuild.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tauriDir = resolve(root, 'src-tauri');
const appleDir = resolve(tauriDir, 'gen/apple');
const projectYmlPath = resolve(appleDir, 'project.yml');
const infoPlistPath = resolve(appleDir, 'epizen_iOS/Info.plist');
const launchScreenDest = resolve(appleDir, 'LaunchScreen.storyboard');
const launchScreenSrc = resolve(tauriDir, 'mobile/ios/LaunchScreen.storyboard');
const overlayPath = resolve(tauriDir, 'mobile/ios/Info.plist.overlay.json');

function run(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', ...opts });
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(' ')}`);
  }
}

if (!existsSync(resolve(appleDir, 'epizen.xcodeproj'))) {
  run('npx', ['tauri', 'ios', 'init', '--ci']);
}

// Generate iOS app icons into a build-temp dir so desktop src-tauri/icons stays untouched
const iconTmp = resolve(tauriDir, 'target/mobile-icons');
rmSync(iconTmp, { recursive: true, force: true });
mkdirSync(iconTmp, { recursive: true });
run('npx', ['tauri', 'icon', 'src-tauri/icons/icon.png', '--ios-color', '#121416', '--output', iconTmp]);
const iosIconsSrc = resolve(iconTmp, 'ios');
const iosIconsDest = resolve(appleDir, 'Assets.xcassets/AppIcon.appiconset');
if (existsSync(iosIconsSrc) && existsSync(iosIconsDest)) {
  for (const name of readdirSync(iosIconsSrc)) {
    if (name.endsWith('.png')) copyFileSync(join(iosIconsSrc, name), join(iosIconsDest, name));
  }
}

// Stage dark LaunchScreen (#121416) and PrivacyInfo.xcprivacy BEFORE xcodegen generate
// so XcodeGen registers PrivacyInfo.xcprivacy in epizen.xcodeproj Copy Bundle Resources on fresh builds.
const privacyManifestSrc = resolve(tauriDir, 'PrivacyInfo.xcprivacy');
const privacyManifestDest = resolve(appleDir, 'epizen_iOS/PrivacyInfo.xcprivacy');
mkdirSync(dirname(privacyManifestDest), { recursive: true });
copyFileSync(launchScreenSrc, launchScreenDest);
copyFileSync(privacyManifestSrc, privacyManifestDest);

// Allow direct simulator xcodebuild when Rust staticlib was already built cleanly by this script
if (existsSync(projectYmlPath)) {
  const yml = readFileSync(projectYmlPath, 'utf8');
  if (!yml.includes('EPIZEN_SKIP_XCODE_RUST')) {
    const patched = yml.replace(
      '          npm run -- tauri ios xcode-script',
      '          if [ -n "${EPIZEN_SKIP_XCODE_RUST:-}" ]; then exit 0; fi\n          npm run -- tauri ios xcode-script',
    );
    writeFileSync(projectYmlPath, patched);
  }
  run('xcodegen', ['generate'], { cwd: appleDir });
  const pbxprojPath = resolve(appleDir, 'epizen.xcodeproj/project.pbxproj');
  const pbxproj = readFileSync(pbxprojPath, 'utf8');
  if (!pbxproj.includes('PrivacyInfo.xcprivacy in Resources')) {
    throw new Error('Generated Xcode project is missing PrivacyInfo.xcprivacy in Copy Bundle Resources.');
  }
}

// Apply Info.plist overlay (Documents in place, File Sharing, iCloud Drive, epizen:// scheme, Dark UI)
const overlay = JSON.parse(readFileSync(overlayPath, 'utf8'));
const plistJson = JSON.parse(
  execFileSync('plutil', ['-convert', 'json', '-o', '-', infoPlistPath], { encoding: 'utf8' }),
);
const merged = { ...plistJson, ...overlay };
const tmpJson = resolve(tauriDir, 'target/Info.merged.json');
writeFileSync(tmpJson, JSON.stringify(merged, null, 2));
run('plutil', ['-convert', 'xml1', '-o', infoPlistPath, tmpJson]);
rmSync(tmpJson, { force: true });

// Build frontend bundle & Rust staticlib for arm64 iOS Simulator
run('npm', ['run', 'build']);
run('cargo', [
  'build',
  '--manifest-path',
  'src-tauri/Cargo.toml',
  '--target',
  'aarch64-apple-ios-sim',
  '--features',
  'tauri/custom-protocol',
  '--lib',
]);

// Copy staticlib into Tauri's Externals/arm64/debug/libapp.a and sync dist assets
const externalsDir = resolve(appleDir, 'Externals/arm64/debug');
mkdirSync(externalsDir, { recursive: true });
copyFileSync(
  resolve(tauriDir, 'target/aarch64-apple-ios-sim/debug/libepizen_lib.a'),
  resolve(externalsDir, 'libapp.a'),
);

const assetsDest = resolve(appleDir, 'assets');
rmSync(assetsDest, { recursive: true, force: true });
run('cp', ['-R', resolve(root, 'dist'), assetsDest]);

// Build iOS Simulator .app (unsigned for simulator)
const derivedData = resolve(tauriDir, 'target/ios-sim-derived');
run(
  'xcodebuild',
  [
    '-project',
    resolve(appleDir, 'epizen.xcodeproj'),
    '-scheme',
    'epizen_iOS',
    '-configuration',
    'debug',
    '-sdk',
    'iphonesimulator',
    '-destination',
    'generic/platform=iOS Simulator',
    '-derivedDataPath',
    derivedData,
    'ARCHS=arm64',
    'CODE_SIGNING_ALLOWED=NO',
    'CODE_SIGNING_REQUIRED=NO',
    'ENABLE_USER_SCRIPT_SANDBOXING=NO',
    'ENABLE_DEBUG_DYLIB=NO',
    'build',
  ],
  { env: { ...process.env, EPIZEN_SKIP_XCODE_RUST: '1' } },
);

const appPath = resolve(derivedData, 'Build/Products/debug-iphonesimulator/Epizen.app');
if (!existsSync(appPath)) {
  throw new Error(`Expected iOS Simulator app at ${appPath}`);
}
const bundledPrivacy = resolve(appPath, 'PrivacyInfo.xcprivacy');
if (!existsSync(bundledPrivacy) || !readFileSync(bundledPrivacy).equals(readFileSync(privacyManifestSrc))) {
  throw new Error(`Built iOS app is missing or mismatched PrivacyInfo.xcprivacy at ${bundledPrivacy}`);
}
console.log(`Built iOS Simulator app: ${appPath}`);
