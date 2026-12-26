import type { Properties } from '../frontmatter';

function propString(properties: Properties, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [key, value] of Object.entries(properties)) {
    if (key.toLowerCase() !== lower) continue;
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed) return trimmed;
    }
  }
  return undefined;
}

export function isLanguageStudyNote(properties: Properties): boolean {
  return propString(properties, 'type')?.toLowerCase() === 'language-study-note';
}

export function isLanguageLessonNote(properties: Properties): boolean {
  return propString(properties, 'type')?.toLowerCase() === 'language-lesson';
}
