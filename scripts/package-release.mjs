#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const tauri = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));

const app = resolve(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 'src-tauri/target/release/bundle/macos/Epizen.app');
if (process.platform !== 'darwin' || basename(app) !== 'Epizen.app') throw new Error('Package the production Epizen.app on macOS.');
const plist = `${app}/Contents/Info.plist`;
const field = (key) => execFileSync('plutil', ['-extract', key, 'raw', '-o', '-', plist], { encoding: 'utf8' }).trim();
if (field('CFBundleIdentifier') !== tauri.identifier || field('CFBundleShortVersionString') !== version) throw new Error('The built app does not match this version.');
// Include the local marketplace and adapter even on Macs without a source checkout.
for (const [source, destination] of Object.entries(tauri.bundle.resources)) {
  if (!destination.startsWith('connector/') && destination !== 'PrivacyInfo.xcprivacy') continue;
  const file = resolve(app, 'Contents/Resources', destination);
  if (!existsSync(file) || !readFileSync(file).equals(readFileSync(resolve('src-tauri', source)))) throw new Error('Bundled resource mismatch in ' + destination);
}
const archs = (binary) => execFileSync('lipo', ['-archs', binary], { encoding: 'utf8' }).trim().split(/\s+/).sort().join(' ');
const architecture = archs(resolve(app, 'Contents/MacOS/epizen'));
const platform = { 'arm64 x86_64': 'universal', arm64: 'arm64', x86_64: 'x86_64' }[architecture];
if (!platform) throw new Error(`Unsupported macOS architectures: ${architecture}.`);
const speechHelper = resolve(app, 'Contents/MacOS/epizen-local-speech');
if (archs(speechHelper) !== architecture) throw new Error('The speech helper architecture does not match Epizen.');
const outputFlag = process.argv.indexOf('--output');
if (outputFlag >= 0 && !process.argv[outputFlag + 1]) throw new Error('Give --output a destination folder.');
const output = resolve(outputFlag >= 0 ? process.argv[outputFlag + 1] : 'release-artifacts');
const name = `Epizen_${version}_macOS_${platform}.zip`;
mkdirSync(output, { recursive: true });
if (existsSync(`${output}/${name}`)) throw new Error(`Refusing to replace ${name}; deliver a new version instead.`);
// Tauri signs both executables during bundling. Re-signing here invalidates a notarization ticket.
execFileSync('codesign', ['--verify', '--all-architectures', '--strict', speechHelper], { stdio: 'inherit' });
execFileSync('codesign', ['--verify', '--all-architectures', '--deep', '--strict', app], { stdio: 'inherit' });
if (process.argv.includes('--require-notarized')) {
  execFileSync('xcrun', ['stapler', 'validate', app], { stdio: 'inherit' });
  execFileSync('spctl', ['--assess', '--type', 'execute', '--verbose', app], { stdio: 'inherit' });
}
const signed = execFileSync('codesign', ['--display', '--entitlements', '-', '--xml', app], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const entitlements = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', '-'], { input: signed, encoding: 'utf8' }));
if (entitlements['com.apple.security.device.audio-input'] !== true || entitlements['com.apple.security.personal-information.calendars'] !== true || !field('NSMicrophoneUsageDescription') || !field('NSSpeechRecognitionUsageDescription') || !field('NSCalendarsFullAccessUsageDescription')) throw new Error('The signed app is missing its speech, microphone or calendar permission declarations.');
execFileSync('ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, `${output}/${name}`]);
const digest = createHash('sha256').update(readFileSync(`${output}/${name}`)).digest('hex');
writeFileSync(`${output}/SHA256SUMS`, `${digest}  ${name}\n`);
console.log(`${output}/${name}`);
