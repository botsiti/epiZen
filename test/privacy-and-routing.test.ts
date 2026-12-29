/* @vitest-environment node */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Apple privacy disclosures, manifest bundling, and Rust network boundary', () => {
  it('bundles an accurate PrivacyInfo.xcprivacy manifest in tauri.conf.json', () => {
    const tauriConf = JSON.parse(readFileSync(resolve('src-tauri/tauri.conf.json'), 'utf8')) as {
      bundle?: { resources?: Record<string, string> };
    };
    expect(tauriConf.bundle?.resources?.['PrivacyInfo.xcprivacy']).toBe('PrivacyInfo.xcprivacy');

    const manifest = readFileSync(resolve('src-tauri/PrivacyInfo.xcprivacy'), 'utf8');
    expect(manifest).toContain('<key>NSPrivacyTracking</key>');
    expect(manifest).toContain('<false/>');
    expect(manifest).toContain('<key>NSPrivacyTrackingDomains</key>');
    expect(manifest).toContain('<key>NSPrivacyCollectedDataTypes</key>');
    expect(manifest).toContain('NSPrivacyAccessedAPICategoryFileTimestamp');
    expect(manifest).toContain('C617.1');
    expect(manifest).toContain('3B52.1');
    expect(manifest).toContain('DDA9.1');
    expect(manifest).toContain('NSPrivacyAccessedAPICategorySystemBootTime');
    expect(manifest).toContain('35F9.1');
    expect(manifest).toContain('NSPrivacyAccessedAPICategoryUserDefaults');
    expect(manifest).toContain('CA92.1');
  });

  it('discloses on-device default and optional cloud audio uploads accurately in Info.plist', () => {
    const plist = readFileSync(resolve('src-tauri/Info.plist'), 'utf8');
    expect(plist).not.toContain('Audio stays on your device.');
    expect(plist).toMatch(/NSSpeechRecognitionUsageDescription[\s\S]*on-device[\s\S]*OpenAI or OpenRouter/i);
    expect(plist).toMatch(/NSMicrophoneUsageDescription[\s\S]*on this Mac by default[\s\S]*OpenAI or OpenRouter[\s\S]*uploaded/i);
  });

  it('routes GitHub sync exclusively through src-tauri/src/net.rs without constructing its own reqwest::Client', () => {
    const gitSync = readFileSync(resolve('src-tauri/src/git_sync.rs'), 'utf8');
    expect(gitSync).not.toContain('reqwest::Client');
    expect(gitSync).not.toContain('Client::builder');
    expect(gitSync).toContain('use crate::net::Net;');
    expect(gitSync).toContain('github_api_send');
    expect(gitSync).toContain('github_tarball_send');
  });

  it('stages iOS PrivacyInfo.xcprivacy before xcodegen generate and verifies bundled manifests on iOS and macOS', () => {
    const iosScript = readFileSync(resolve('scripts/mobile-ios-sim.mjs'), 'utf8');
    const copyIndex = iosScript.indexOf('copyFileSync(privacyManifestSrc, privacyManifestDest)');
    const xcodegenIndex = iosScript.indexOf("run('xcodegen'");
    expect(copyIndex).toBeGreaterThan(-1);
    expect(xcodegenIndex).toBeGreaterThan(copyIndex);
    expect(iosScript).toContain('PrivacyInfo.xcprivacy in Resources');
    expect(iosScript).toContain("resolve(appPath, 'PrivacyInfo.xcprivacy')");

    const releaseScript = readFileSync(resolve('scripts/package-release.mjs'), 'utf8');
    expect(releaseScript).toContain("destination !== 'PrivacyInfo.xcprivacy'");
  });
});
