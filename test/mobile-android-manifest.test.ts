import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hardenAndroidManifest, validateIntentSnippet } from '../scripts/mobile-android-manifest.mjs';

const SAMPLE_MANIFEST = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application
        android:icon="@mipmap/ic_launcher"
        android:label="@string/app_name"
        android:allowBackup="true"
        android:usesCleartextTraffic="true">
        <activity
            android:name=".MainActivity"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`;

describe('mobile Android manifest hardening', () => {
  it('sets allowBackup=false, dataExtractionRules, usesCleartextTraffic=false and allowlisted epizen hosts', () => {
    const intentSnippet = readFileSync(
      resolve(process.cwd(), 'src-tauri/mobile/android/deep-link-intent.xml'),
      'utf8',
    );
    const rulesXml = readFileSync(
      resolve(process.cwd(), 'src-tauri/mobile/android/data_extraction_rules.xml'),
      'utf8',
    );
    expect(rulesXml).toContain('path="git-sync/"');

    const hardened = hardenAndroidManifest(SAMPLE_MANIFEST, intentSnippet);
    expect(hardened).toContain('android:allowBackup="false"');
    expect(hardened).not.toContain('android:allowBackup="true"');
    expect(hardened).toContain('android:dataExtractionRules="@xml/data_extraction_rules"');
    expect(hardened).toContain('android:usesCleartextTraffic="false"');
    expect(hardened).toContain('<data android:scheme="epizen" android:host="capture" />');
    expect(hardened).toContain('<data android:scheme="epizen" android:host="clip" />');
    expect(hardened).not.toMatch(/<data\s+android:scheme="epizen"\s*\/>/);
  });

  it('replaces any legacy wildcard epizen:// intent filter and rejects unsafe snippets', () => {
    const intentSnippet = readFileSync(
      resolve(process.cwd(), 'src-tauri/mobile/android/deep-link-intent.xml'),
      'utf8',
    );
    const withWildcard = SAMPLE_MANIFEST.replace(
      '</activity>',
      `<intent-filter><action android:name="android.intent.action.VIEW" /><data android:scheme="epizen" /></intent-filter></activity>`,
    );
    const hardened = hardenAndroidManifest(withWildcard, intentSnippet);
    expect(hardened).not.toMatch(/<data\s+android:scheme="epizen"\s*\/>/);
    expect(hardened).toContain('android:host="capture"');

    expect(() =>
      validateIntentSnippet('<intent-filter><data android:scheme="epizen" /></intent-filter>'),
    ).toThrow(/unsafe/i);
    expect(() =>
      validateIntentSnippet('<intent-filter><data android:scheme="epizen" android:host="evil" /></intent-filter>'),
    ).toThrow(/unsafe/i);
  });
});
