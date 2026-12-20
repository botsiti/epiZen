import type { NoteEdit, NoteText, VaultFile } from './api';
import { escaped, linkSpans, type Span } from './linkSpans';
import { findWikilinks, linkResolver, noteTitle } from './links';

export interface NoteHeading {
  /** Heading text with leading `#` markers and optional closing `#` stripped. */
  text: string;
  /** ATX heading level (1–6). */
  level: number;
  /** 1-based line number in the full note text (including frontmatter). */
  line: number;
  /** Canonical loose key (case-, punctuation-, emoji-, and whitespace-insensitive). */
  key: string;
}

export type HeadingIndex = ReadonlyMap<string, readonly NoteHeading[]>;

export interface ResolvedHeadingLink {
  /** Resolved target file, if found. */
  file: VaultFile | undefined;
  /** Note portion before `#` (empty string for same-note `[[#Heading]]`). */
  target: string;
  /** Heading portion after `#`, only populated when the left side resolves to a file (or same-note `#`). */
  heading: string | undefined;
  /** Loose heading key when `heading` is present. */
  headingKey: string | undefined;
  /** True for same-note links like `[[#Heading]]`. */
  isSameNote: boolean;
  /** Original trimmed destination before `|alias`. */
  rawDestination: string;
}

export interface HeadingRename {
  oldHeading: NoteHeading;
  newHeading: NoteHeading;
}

const samePath = (a: string | undefined, b: string) =>
  a !== undefined && a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();

const covered = (at: number, spans: readonly Span[]) =>
  spans.some(({ from, to }) => at >= from && at < to);

/**
 * Loose canonical key for heading matching: ignores case, punctuation, emoji,
 * Markdown link syntax, and extra whitespace so `[[Meditations#on anger]]`
 * matches `## 🏛 On Anger!`.
 */
export function headingLinkKey(raw: string): string {
  const cleaned = raw
    .normalize('NFKC')
    .replace(/!?\[\[([^[\]|#]*)(?:#[^[\]|]*)?(?:\|([^[\]]*))?\]\]/g, (_, target: string, alias?: string) => (alias ?? target).trim())
    .replace(/!?\[([^\]]+)\]\([^)]*\)/g, '$1')
    .toLowerCase();
  const key = cleaned.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  if (key) return key;
  return cleaned.replace(/\s+/g, ' ').trim();
}

const ATX_HEADING = /^[ \t]{0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/;
const FENCE_OPEN = /^[ \t]{0,3}(`{3,}|~{3,})/;

/**
 * Extracts ATX headings (`#`–`######`) from a Markdown note, skipping YAML
 * frontmatter and fenced code blocks while preserving 1-based line numbers.
 */
export function extractHeadings(text: string): NoteHeading[] {
  if (!text.includes('#')) return [];
  const lines = text.split(/\r?\n/);
  const headings: NoteHeading[] = [];
  let i = 0;

  // Skip YAML frontmatter if properly closed at the top of the file.
  if (/^---[ \t]*$/.test(lines[0] ?? '')) {
    for (let j = 1; j < lines.length; j += 1) {
      if (/^(?:---|\.\.\.)[ \t]*$/.test(lines[j] ?? '')) {
        i = j + 1;
        break;
      }
    }
  }

  let fenceChar: string | undefined;
  let fenceLen = 0;

  for (; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (fenceChar) {
      const close = new RegExp(`^[ \\t]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (close.test(line)) {
        fenceChar = undefined;
        fenceLen = 0;
      }
      continue;
    }
    const open = FENCE_OPEN.exec(line);
    if (open) {
      fenceChar = open[1]![0]!;
      fenceLen = open[1]!.length;
      continue;
    }
    const match = ATX_HEADING.exec(line);
    if (!match) continue;
    const headingText = match[2]!.trim();
    if (!headingText) continue;
    headings.push({
      text: headingText,
      level: match[1]!.length,
      line: i + 1,
      key: headingLinkKey(headingText),
    });
  }

  return headings;
}

function sameHeadings(a: readonly NoteHeading[], b: readonly NoteHeading[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]!.text !== b[i]!.text || a[i]!.level !== b[i]!.level || a[i]!.line !== b[i]!.line || a[i]!.key !== b[i]!.key) {
      return false;
    }
  }
  return true;
}

/**
 * Incremental per-note heading index cache. Re-parses only edited note(s) and
 * preserves exact map identity when no headings changed.
 */
export function createHeadingIndex() {
  const perPath = new Map<string, { text: string; headings: readonly NoteHeading[] }>();
  let current: Map<string, readonly NoteHeading[]> = new Map();

  return (texts: ReadonlyMap<string, string>): HeadingIndex => {
    let dirty = false;
    for (const path of perPath.keys()) {
      if (!texts.has(path)) {
        perPath.delete(path);
        dirty = true;
      }
    }
    for (const [path, text] of texts) {
      const cached = perPath.get(path);
      if (cached && cached.text === text) continue;
      const headings = extractHeadings(text);
      perPath.set(path, { text, headings });
      if (!cached || !sameHeadings(cached.headings, headings)) dirty = true;
    }
    if (!dirty) return current;
    const next = new Map<string, readonly NoteHeading[]>();
    for (const [path, { headings }] of perPath) {
      if (headings.length) next.set(path, headings);
    }
    current = next;
    return current;
  };
}

/**
 * Resolves a wikilink destination with the Title-wins `#` rule:
 * 1. `[[#Heading]]` resolves to the current note (`fromPath`) with `heading`.
 * 2. First try resolving the entire destination as a file (so `[[C# Notes]]` matches `C# Notes.md`).
 * 3. Only split on `#` (right-to-left) if the left side resolves to a file (so `[[C# Notes#Basics]]`
 *    matches `C# Notes.md` + `Basics`, and missing notes with `#` in their title are never wrongly split).
 */
export function resolveHeadingWikilink(
  rawTarget: string,
  resolve: (target: string, fromPath: string) => VaultFile | undefined,
  fromPath = '',
): ResolvedHeadingLink {
  const pipe = rawTarget.indexOf('|');
  const destination = (pipe >= 0 ? rawTarget.slice(0, pipe) : rawTarget).trim();

  if (destination.startsWith('#')) {
    const heading = destination.slice(1).trim() || undefined;
    const file = fromPath ? resolve('', fromPath) : undefined;
    return {
      file,
      target: '',
      heading,
      headingKey: heading ? headingLinkKey(heading) : undefined,
      isSameNote: true,
      rawDestination: destination,
    };
  }

  if (destination) {
    const whole = resolve(destination, fromPath);
    if (whole) {
      return {
        file: whole,
        target: destination,
        heading: undefined,
        headingKey: undefined,
        isSameNote: false,
        rawDestination: destination,
      };
    }

    let hash = destination.lastIndexOf('#');
    while (hash > 0) {
      const left = destination.slice(0, hash).trim();
      const right = destination.slice(hash + 1).trim();
      const found = left ? resolve(left, fromPath) : undefined;
      if (found) {
        return {
          file: found,
          target: left,
          heading: right || undefined,
          headingKey: right ? headingLinkKey(right) : undefined,
          isSameNote: false,
          rawDestination: destination,
        };
      }
      hash = destination.lastIndexOf('#', hash - 1);
    }
  }

  return {
    file: undefined,
    target: destination,
    heading: undefined,
    headingKey: undefined,
    isSameNote: false,
    rawDestination: destination,
  };
}

/** Finds a heading in a note using exact trimmed match first, then loose `headingLinkKey` match. */
export function findHeadingMatch(
  headings: readonly NoteHeading[] | undefined,
  heading: string | undefined,
): NoteHeading | undefined {
  if (!headings?.length || !heading) return undefined;
  const trimmed = heading.trim().toLowerCase();
  const exact = headings.find((item) => item.text.trim().toLowerCase() === trimmed);
  if (exact) return exact;
  const key = headingLinkKey(heading);
  if (!key) return undefined;
  return headings.find((item) => item.key === key);
}

/** Formats how a resolved heading wikilink displays (`Note › Heading`, `Heading`, or `|Label`). */
export function formatHeadingWikilinkLabel(resolved: ResolvedHeadingLink, alias?: string): string {
  const custom = alias?.trim();
  if (custom) return custom;
  if (resolved.heading) {
    if (resolved.isSameNote || !resolved.target) return resolved.heading;
    const noteLabel = resolved.file ? noteTitle(resolved.file.path) : noteTitle(resolved.target);
    return `${noteLabel} › ${resolved.heading}`;
  }
  return resolved.rawDestination || resolved.target;
}

/**
 * Detects an unambiguous settled single-heading rename:
 * same heading count, exactly one heading changed loose key in place,
 * old key no longer present, and new key did not already exist.
 */
export function detectSingleHeadingRename(
  before: readonly NoteHeading[],
  after: readonly NoteHeading[],
): HeadingRename | undefined {
  if (!before.length || before.length !== after.length) return undefined;
  let changedIndex = -1;
  for (let i = 0; i < before.length; i += 1) {
    if (before[i]!.key !== after[i]!.key) {
      if (changedIndex >= 0) return undefined;
      changedIndex = i;
    }
  }
  if (changedIndex < 0) return undefined;
  const oldHeading = before[changedIndex]!;
  const newHeading = after[changedIndex]!;
  if (!oldHeading.key || !newHeading.key) return undefined;
  if (after.some((item) => item.key === oldHeading.key)) return undefined;
  if (before.some((item) => item.key === newHeading.key)) return undefined;
  return { oldHeading, newHeading };
}

/**
 * Rewrites incoming `[[Note#Old]]` (and same-note `[[#Old]]` when `fromPath === targetNotePath`)
 * wikilinks to `[[Note#New]]`, preserving code blocks, comments, escapes, `#`-in-title notes,
 * path prefixes, whitespace, and `|Label` aliases.
 */
export function rewriteHeadingLinksInText(
  text: string,
  fromPath: string,
  targetNotePath: string,
  oldHeading: NoteHeading,
  newHeading: NoteHeading,
  resolve: (target: string, fromPath: string) => VaultFile | undefined,
): string {
  if (!text.includes('[[') || !text.includes('#')) return text;
  const { blocked, wikiBlocked } = linkSpans(text);
  const replacements: { from: number; to: number; text: string }[] = [];

  for (const link of findWikilinks(text)) {
    const bracket = link.index + (link.embed ? 1 : 0);
    if (escaped(text, bracket) || covered(link.index, blocked) || covered(link.index, wikiBlocked)) continue;
    const rawDest = link.rawDestination ?? (link.heading ? `${link.target}#${link.heading}` : link.target);
    const resolved = resolveHeadingWikilink(rawDest, resolve, fromPath);
    if (!resolved.file || !samePath(resolved.file.path, targetNotePath)) continue;
    if (!resolved.heading || resolved.headingKey !== oldHeading.key) continue;

    const innerStart = bracket + 2;
    const innerEnd = link.index + link.length - 2;
    const inner = text.slice(innerStart, innerEnd);
    const pipe = inner.indexOf('|');
    const destSlice = pipe < 0 ? inner : inner.slice(0, pipe);

    let hash = -1;
    if (resolved.isSameNote) {
      hash = destSlice.indexOf('#');
    } else {
      let cursor = destSlice.lastIndexOf('#');
      while (cursor > 0) {
        if (destSlice.slice(0, cursor).trim() === resolved.target && destSlice.slice(cursor + 1).trim() === resolved.heading) {
          hash = cursor;
          break;
        }
        cursor = destSlice.lastIndexOf('#', cursor - 1);
      }
    }
    if (hash < 0) continue;

    const rawHeading = destSlice.slice(hash + 1);
    const leading = rawHeading.length - rawHeading.trimStart().length;
    const trailing = rawHeading.length - rawHeading.trimEnd().length;
    const from = innerStart + hash + 1 + leading;
    const to = innerStart + destSlice.length - trailing;
    if (text.slice(from, to) === newHeading.text) continue;
    replacements.push({ from, to, text: newHeading.text });
  }

  if (!replacements.length) return text;
  return replacements
    .sort((a, b) => b.from - a.from)
    .reduce((value, change) => value.slice(0, change.from) + change.text + value.slice(change.to), text);
}

/**
 * Produces conditional minimal `NoteEdit[]` for incoming backlinking notes after a settled
 * single-heading rename. Pass only backlinking candidate notes (never full-vault rescans).
 */
export function settledHeadingRenameEdits(
  notes: readonly NoteText[],
  files: VaultFile[],
  targetNotePath: string,
  beforeHeadings: readonly NoteHeading[],
  afterHeadings: readonly NoteHeading[],
  resolve: (target: string, fromPath: string) => VaultFile | undefined = linkResolver(files),
): NoteEdit[] {
  const renamed = detectSingleHeadingRename(beforeHeadings, afterHeadings);
  if (!renamed) return [];
  return notes.flatMap(({ path, text: expected }) => {
    const text = rewriteHeadingLinksInText(expected, path, targetNotePath, renamed.oldHeading, renamed.newHeading, resolve);
    return text === expected ? [] : [{ path, expected, text }];
  });
}
