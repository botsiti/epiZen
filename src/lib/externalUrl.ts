/** Accepts only http(s) URLs without embedded credentials or control characters. */
export function validateExternalUrl(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed || [...trimmed].some((ch) => { const c = ch.charCodeAt(0); return c <= 0x1f || c === 0x7f; })) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    if (parsed.username || parsed.password) return undefined;
    if (!parsed.hostname) return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}
