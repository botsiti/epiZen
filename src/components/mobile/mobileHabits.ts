import type { VaultFile } from '../../lib/api';
import { parseDay } from '../../lib/day';
import { readTldrSummary, setSummary } from '../../lib/edits';
import { parseNote } from '../../lib/frontmatter';
import { habitNameKey, withHabits, type Habit } from '../../lib/habits';
import { lineEnding } from '../../lib/text';

export interface MobileHabitItem {
  id: string;
  name: string;
  done: boolean;
}

const MAX_NOTE_TITLE_BYTES = 200;
const FORBIDDEN_TITLE_CHARS = /[\\/:*?"<>|#%&]/;
const YAML_UNSAFE_PATTERN = /(?:^[\s&*!|>'"%@`,-]|:\s|\s#|#|\s$|[[\]{},]|\r|\n)/;
const YAML_KEYWORD_PATTERN = /^(?:true|false|yes|no|on|off|null|~|[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?)$/i;

/**
 * Unicode-safe habit completion resolver for MobileShell.
 * Uses Epizen's structured `[!habits]` checklist parser (`parseDay` + `withHabits`)
 * and exact frontmatter boolean property checks (never `\b` regex or digit-1 false positives).
 */
export function computeMobileHabits(
  habits: readonly Habit[],
  todayText: string,
  todayDate: Date,
): MobileHabitItem[] {
  const slice = habits.slice(0, 8);
  if (slice.length === 0) return [];

  const day = withHabits(parseDay(todayText), [...slice], todayDate, todayDate);
  const doneById = new Map<string, boolean>();
  const doneByKey = new Map<string, boolean>();
  for (const record of day.habits) {
    if (record.habitId) doneById.set(record.habitId, record.done);
    doneByKey.set(habitNameKey(record.label), record.done);
  }

  // Also check explicit frontmatter boolean/status properties using Unicode-normalized keys.
  const fmProps = parseNote(todayText).properties;
  const fmDoneByKey = new Map<string, boolean>();
  for (const [key, value] of Object.entries(fmProps)) {
    const normalizedKey = habitNameKey(key);
    if (value === true) {
      fmDoneByKey.set(normalizedKey, true);
    } else if (typeof value === 'string') {
      const lowered = value.trim().toLowerCase();
      if (lowered === 'true' || lowered === 'done' || lowered === '✓') {
        fmDoneByKey.set(normalizedKey, true);
      }
    }
  }

  return slice.map((habit) => {
    const nameKey = habitNameKey(habit.name);
    const aliasDone = habit.aliases.some(
      (alias) => doneByKey.get(habitNameKey(alias)) || fmDoneByKey.get(habitNameKey(alias)),
    );
    const done = Boolean(
      doneById.get(habit.id) || doneByKey.get(nameKey) || fmDoneByKey.get(nameKey) || aliasDone,
    );
    return {
      id: habit.id,
      name: habit.name,
      done,
    };
  });
}

export type NoteTitleValidation =
  | { ok: true; title: string; path: string }
  | { ok: false; error: string };

/**
 * Validates and sanitizes a new mobile note title before calling `createNote`.
 * Rejects hidden dotfiles, `..`, path separators, `#`, `%`, `?`, `&`, control chars,
 * >200 UTF-8 bytes, and duplicate existing note names.
 */
export function validateMobileNoteTitle(
  rawTitle: string,
  existingFiles: readonly VaultFile[],
): NoteTitleValidation {
  const clean = rawTitle.normalize('NFC').trim().replace(/\.md$/i, '').trim();
  if (!clean) {
    return { ok: false, error: 'Enter a title for the new note.' };
  }
  if (clean.startsWith('.') || clean.includes('..')) {
    return { ok: false, error: 'Note titles cannot start with a dot or contain "..".' };
  }
  if (/[\p{Cc}]/u.test(clean) || FORBIDDEN_TITLE_CHARS.test(clean)) {
    return {
      ok: false,
      error: 'Note titles cannot contain /, \\, :, *, ?, ", <, >, |, #, %, or &.',
    };
  }
  const utf8Bytes = new TextEncoder().encode(clean).length;
  if (utf8Bytes > MAX_NOTE_TITLE_BYTES) {
    return { ok: false, error: 'Note title is too long (maximum 200 bytes).' };
  }
  const candidatePath = `${clean}.md`;
  const candidateLower = candidatePath.normalize('NFC').toLowerCase();
  const duplicate = existingFiles.some(
    (file) => file.path.normalize('NFC').toLowerCase() === candidateLower,
  );
  if (duplicate) {
    return { ok: false, error: `A note named "${clean}" already exists.` };
  }
  return { ok: true, title: clean, path: candidatePath };
}

function formatYamlScalar(value: string): string {
  if (!value) return '""';
  if (YAML_UNSAFE_PATTERN.test(value) || YAML_KEYWORD_PATTERN.test(value)) {
    return JSON.stringify(value);
  }
  return value;
}

/**
 * Extracts a periodic note's summary from YAML frontmatter (`summary:`) first,
 * falling back to desktop's `[!tldr]` callout (`readSummary`).
 */
export function extractPeriodicSummary(markdown: string): string {
  const props = parseNote(markdown).properties;
  if (typeof props.summary === 'string' && props.summary.trim()) {
    return props.summary.trim();
  }
  return readTldrSummary(markdown);
}

/**
 * Updates a periodic note's summary safely without corrupting YAML frontmatter,
 * body lines, fenced code blocks, or CRLF line endings.
 */
export function updatePeriodicSummary(markdown: string, summary: string): string {
  const eol = lineEnding(markdown);
  if (!eol) {
    throw new Error("This note mixes line endings, so Epizen won't change it.");
  }
  const clean = summary.replace(/[\r\n]+/g, ' ').trim();
  const bom = markdown.startsWith('\uFEFF') ? '\uFEFF' : '';
  const body = bom ? markdown.slice(1) : markdown;
  const fmMatch = /^---(\r?\n)([\s\S]*?)\r?\n---(?=\r?\n|$)/.exec(body);

  if (fmMatch) {
    const fmEol = fmMatch[1] ?? eol;
    const fmBlock = fmMatch[2] ?? '';
    const fmLines = fmBlock.split(/\r?\n/);
    const existingIdx = fmLines.findIndex((line) => /^summary[ \t]*:/.test(line));
    const hasTldr = /^>[ \t]*\[!tldr\]/im.test(body.slice(fmMatch[0].length));

    // If the note uses desktop [!tldr] callout and has no frontmatter summary key, use setSummary.
    if (existingIdx < 0 && hasTldr) {
      return bom + setSummary(body, clean);
    }

    const formatted = `summary: ${formatYamlScalar(clean)}`;
    if (existingIdx >= 0) {
      fmLines[existingIdx] = formatted;
    } else {
      fmLines.push(formatted);
    }
    const rebuiltFm = `---${fmEol}${fmLines.join(fmEol)}${fmEol}---`;
    return bom + rebuiltFm + body.slice(fmMatch[0].length);
  }

  // Note without YAML frontmatter: delegate to shared setSummary ([!tldr] callout, CRLF-safe).
  return bom + setSummary(body, clean);
}
