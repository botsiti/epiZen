export interface Typography {
  interfaceFont?: string;
  textFont?: string;
  monospaceFont?: string;
  fontSize?: number;
}

export const DEFAULT_FONT_SIZE = 16.5;
export const MIN_FONT_SIZE = 12;
export const MAX_FONT_SIZE = 32;

/** A single local font family, never a CSS expression or a font URL. */
export function fontName(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 96) return;
  const name = value.trim().normalize('NFC');
  return /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._+&'’()-]*$/u.test(name) ? name : undefined;
}

export function noteFontSize(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_FONT_SIZE;
  return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(value * 2) / 2));
}

/** Omit defaults so an unchanged Appearance keeps its existing serialized shape. */
export function typographySettings(value: unknown): Typography | undefined {
  if (!value || typeof value !== 'object') return;
  const saved = value as Record<string, unknown>;
  const result: Typography = {};
  for (const field of ['interfaceFont', 'textFont', 'monospaceFont'] as const) {
    const name = fontName(saved[field]);
    if (name) result[field] = name;
  }
  const size = noteFontSize(saved.fontSize);
  if (size !== DEFAULT_FONT_SIZE) result.fontSize = size;
  return Object.keys(result).length ? result : undefined;
}
