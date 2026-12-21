// Pure helper for hardening Tauri's generated AndroidManifest.xml.
// Keeps backup disabled, excludes git-sync/ via dataExtractionRules, disables cleartext traffic
// in release builds (and standalone APK builds), and restricts epizen:// deep links strictly
// to allowlisted hosts (`capture` and `clip`).

const ALLOWED_DEEP_LINK_HOSTS = ['capture', 'clip'];

function upsertApplicationAttr(manifest, attrName, attrValue) {
  return manifest.replace(/<application\b([^>]*)>/, (full, attrs) => {
    const attrPattern = new RegExp(`\\b${attrName.replace(':', '\\:')}\\s*=\\s*"[^"]*"`);
    if (attrPattern.test(attrs)) {
      return `<application${attrs.replace(attrPattern, `${attrName}="${attrValue}"`)}>`;
    }
    return `<application${attrs} ${attrName}="${attrValue}">`;
  });
}

/**
 * Validates that an intent-filter snippet contains no wildcard `epizen://` data tags
 * and only allowlisted hosts.
 */
export function validateIntentSnippet(snippet) {
  const dataTags = [...snippet.matchAll(/<data\b([^>]*)\/>/g)];
  if (dataTags.length === 0) {
    throw new Error('Android deep-link intent snippet must declare explicit <data> entries.');
  }
  for (const match of dataTags) {
    const attrs = match[1] ?? '';
    const scheme = /android:scheme="([^"]+)"/.exec(attrs)?.[1];
    const host = /android:host="([^"]+)"/.exec(attrs)?.[1];
    if (scheme !== 'epizen' || !host || !ALLOWED_DEEP_LINK_HOSTS.includes(host)) {
      throw new Error(
        `Refusing unsafe Android deep-link <data> tag (scheme=${scheme ?? 'missing'}, host=${host ?? 'missing'}).`,
      );
    }
  }
}

/**
 * Hardens AndroidManifest.xml in-place string form.
 */
export function hardenAndroidManifest(manifest, intentSnippet, options = {}) {
  const { allowCleartext = false } = options;
  validateIntentSnippet(intentSnippet);

  let updated = manifest;
  updated = upsertApplicationAttr(updated, 'android:allowBackup', 'false');
  updated = upsertApplicationAttr(updated, 'android:dataExtractionRules', '@xml/data_extraction_rules');
  updated = upsertApplicationAttr(updated, 'android:usesCleartextTraffic', allowCleartext ? 'true' : 'false');

  // Remove any previously injected epizen:// intent-filter (including legacy wildcard ones)
  updated = updated.replace(
    /\s*<intent-filter>[\s\S]*?android:scheme="epizen"[\s\S]*?<\/intent-filter>/g,
    '',
  );

  // Inject the validated host-restricted intent-filter into the main activity
  const trimmedSnippet = intentSnippet.trimEnd();
  if (!updated.includes('</activity>')) {
    throw new Error('AndroidManifest.xml is missing an </activity> element.');
  }
  updated = updated.replace('</activity>', `${trimmedSnippet}\n        </activity>`);

  // Post-condition check: never emit wildcard <data android:scheme="epizen" /> without android:host
  if (/<data\b[^>]*android:scheme="epizen"(?![^>]*android:host=")[^>]*\/>/.test(updated)) {
    throw new Error('Hardened AndroidManifest.xml still contains a wildcard epizen:// intent filter.');
  }

  return updated;
}
