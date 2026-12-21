export function validateIntentSnippet(snippet: string): void;
export function hardenAndroidManifest(
  manifest: string,
  intentSnippet: string,
  options?: { allowCleartext?: boolean },
): string;
