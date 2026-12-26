import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertSignedAppDetails,
  resolveAppPath,
  signingConfig,
  tauriBuildArgs,
} from '../scripts/build-macos-app.mjs';

describe('env-driven macOS build signing helper', () => {
  it('omits signing overrides when EPIZEN_SIGNING_IDENTITY is unset or blank', () => {
    expect(signingConfig({})).toBeUndefined();
    expect(signingConfig({ EPIZEN_SIGNING_IDENTITY: '   ' })).toBeUndefined();
    expect(tauriBuildArgs([], {})).toEqual(['build', '--bundles', 'app']);
  });

  it('constructs a Tauri --config override when EPIZEN_SIGNING_IDENTITY is set', () => {
    const identity = 'Developer ID Application: Example Corp (TEAM123456)';
    expect(signingConfig({ EPIZEN_SIGNING_IDENTITY: `  ${identity}  ` })).toEqual({
      bundle: { macOS: { signingIdentity: identity } },
    });
    const args = tauriBuildArgs(['--target', 'aarch64-apple-darwin'], {
      EPIZEN_SIGNING_IDENTITY: identity,
    });
    expect(args.slice(0, 5)).toEqual(['build', '--bundles', 'app', '--target', 'aarch64-apple-darwin']);
    expect(args[5]).toBe('--config');
    expect(JSON.parse(args[6]!)).toEqual({
      bundle: { macOS: { signingIdentity: identity } },
    });
  });

  it('resolves default, target-specific and debug macOS bundle paths', () => {
    expect(resolveAppPath([], '/repo')).toBe(
      resolve('/repo', 'src-tauri/target/release/bundle/macos/Epizen.app'),
    );
    expect(resolveAppPath(['--target', 'universal-apple-darwin'], '/repo')).toBe(
      resolve('/repo', 'src-tauri/target/universal-apple-darwin/release/bundle/macos/Epizen.app'),
    );
    expect(resolveAppPath(['--target=aarch64-apple-darwin', '--debug'], '/repo')).toBe(
      resolve('/repo', 'src-tauri/target/aarch64-apple-darwin/debug/bundle/macos/Epizen.app'),
    );
  });

  it('accepts verbatim Developer ID codesign -dvvv output alongside legacy Signature= output and rejects invalid signatures', () => {
    const developerId = [
      'Executable=/tmp/Epizen.app/Contents/MacOS/epizen',
      'Identifier=dev.epizen.desktop',
      'Format=app bundle with Mach-O thin (arm64)',
      'CodeDirectory v=20500 size=4096 flags=0x10000(runtime) hashes=120+7 location=embedded',
      'Signature size=9033',
      'Authority=Developer ID Application: Example Corp (TEAM123456)',
      'Authority=Developer ID Certification Authority',
      'Authority=Apple Root CA',
      'Timestamp=Mar 1, 2026 at 12:00:00 PM',
      'TeamIdentifier=TEAM123456',
      'Runtime Version=15.0.0',
      'Sealed Resources version=2 rules=13 files=5',
    ].join('\n');
    expect(assertSignedAppDetails(developerId)).toEqual({
      signature: 'Developer ID Application: Example Corp (TEAM123456)',
      signatureSize: 9033,
      authorities: [
        'Developer ID Application: Example Corp (TEAM123456)',
        'Developer ID Certification Authority',
        'Apple Root CA',
      ],
      teamIdentifier: 'TEAM123456',
    });

    const legacy = [
      'Executable=/tmp/Epizen.app/Contents/MacOS/epizen',
      'Identifier=dev.epizen.desktop',
      'Signature=Authority=Developer ID Application: Example Corp (TEAM123456)',
      'TeamIdentifier=TEAM123456',
    ].join('\n');
    expect(assertSignedAppDetails(legacy)).toEqual({
      signature: 'Authority=Developer ID Application: Example Corp (TEAM123456)',
      teamIdentifier: 'TEAM123456',
    });

    const adhoc = [
      'Executable=/tmp/Epizen.app/Contents/MacOS/epizen',
      'Identifier=dev.epizen.desktop',
      'Signature=adhoc',
      'TeamIdentifier=not set',
    ].join('\n');
    expect(() => assertSignedAppDetails(adhoc)).toThrow(/adhoc/i);

    const missingAuthority = [
      'Executable=/tmp/Epizen.app/Contents/MacOS/epizen',
      'Signature size=9033',
      'TeamIdentifier=TEAM123456',
    ].join('\n');
    expect(() => assertSignedAppDetails(missingAuthority)).toThrow(/Authority/i);

    const missingSignatureSize = [
      'Executable=/tmp/Epizen.app/Contents/MacOS/epizen',
      'Authority=Developer ID Application: Example Corp (TEAM123456)',
      'TeamIdentifier=TEAM123456',
    ].join('\n');
    expect(() => assertSignedAppDetails(missingSignatureSize)).toThrow(/Signature size/i);

    const missingTeam = [
      'Signature size=9033',
      'Authority=Developer ID Application: Example Corp (TEAM123456)',
      'TeamIdentifier=not set',
    ].join('\n');
    expect(() => assertSignedAppDetails(missingTeam)).toThrow(/TeamIdentifier/i);
  });
});
