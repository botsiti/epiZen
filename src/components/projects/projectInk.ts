import type { CSSProperties } from 'react';

/** Use the whole stable identifier, including non-hex IDs and common prefixes. */
export function projectSeed(id: string) {
  let seed = 2166136261;
  for (let i = 0; i < id.length; i++) seed = Math.imul(seed ^ id.charCodeAt(i), 16777619);
  return seed >>> 0;
}

/** One repeatable folder colour across the project gallery, sidebar and calendar. */
export function projectInk(id: string) {
  const tone = 1 + ((projectSeed(id) >>> 28) % 8);
  return `color-mix(in srgb, oklch(from var(--graph-${tone}) l calc(c * 1.65) h) 78%, var(--text))`;
}

export const projectStyle = (id: string) => ({ '--project-ink': projectInk(id) }) as CSSProperties;
