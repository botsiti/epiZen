import type { NoteEdit, NoteText, VaultFile } from './api';
import { escaped, linkSpans, type Span } from './linkSpans';
import { findWikilinks, linkResolver, noteTitle } from './links';
import { getTextMapDelta } from './vaultDelta';
import { parseHeadingBlockLine } from './blockLinks';
import { parseWikilinkDestination, splitWikilinkAlias, type FragmentDelimiter, type FragmentKind } from './wikilinkSyntax';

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
  /** Note portion before `#`/`^` (empty string for same-note `[[#Heading]]` / `[[#^id]]`). */
  target: string;
  /** Fragment kind (`none`, `heading`, or `block`). */
  fragmentKind?: FragmentKind;
  /** Exact fragment delimiter spelling (`'#'`, `'#^'`, or `'^'`). */
  fragmentDelimiter?: FragmentDelimiter;
  /** Heading portion after `#`, only populated when the left side resolves to a file (or same-note `#`). */
  heading: string | undefined;
  /** Loose heading key when `heading` is present. */
  headingKey: string | undefined;
  /** Block ID fragment (without leading `^`), when `fragmentKind === 'block'`. */
  blockId?: string;
  /** True for same-note links like `[[#Heading]]` or `[[#^id]]`. */
  isSameNote: boolean;
  /** Original trimmed destination before `|alias` or `\|alias`. */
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

const FENCE_OPEN = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/;
const FRONTMATTER_BLOCK = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** Strips HTML comments on a single line while tracking multiline `<!-- ... -->` state. */
function stripHtmlCommentsOnLine(line: string, inComment: boolean): { text: string; inComment: boolean } {
  let active = inComment;
  let cursor = 0;
  let out = '';
  while (cursor < line.length) {
    if (active) {
      const closeIdx = line.indexOf('-->', cursor);
      if (closeIdx < 0) return { text: out, inComment: true };
      cursor = closeIdx + 3;
      active = false;
    } else {
      const openIdx = line.indexOf('<!--', cursor);
      if (openIdx < 0) {
        out += line.slice(cursor);
        return { text: out, inComment: false };
      }
      out += line.slice(cursor, openIdx);
      cursor = openIdx + 4;
      active = true;
    }
  }
  return { text: out, inComment: active };
}

/**
 * Extracts ATX headings (`#`–`######`) from a Markdown note, skipping optional
 * UTF-8 BOM, YAML frontmatter, CommonMark fenced code blocks, and multiline
 * HTML comments while preserving 1-based line numbers.
 */
export function extractHeadings(text: string): NoteHeading[] {
  if (!text.includes('#')) return [];
  const lines = text.split(/\r?\n/);
  const headings: NoteHeading[] = [];
  let i = 0;

  // Skip YAML frontmatter (allowing an optional leading UTF-8 BOM).
  const firstLine = (lines[0] ?? '').replace(/^\uFEFF/, '');
  if (/^---[ \t]*$/.test(firstLine)) {
    for (let j = 1; j < lines.length; j += 1) {
      if (/^(?:---|\.\.\.)[ \t]*$/.test(lines[j] ?? '')) {
        i = j + 1;
        break;
      }
    }
  }

  let fenceEnd: RegExp | undefined;
  let inHtmlComment = false;
  let inObsidianComment = false;

  for (; i < lines.length; i += 1) {
    let line = i === 0 ? firstLine : (lines[i] ?? '');
    if (fenceEnd) {
      if (fenceEnd.test(line)) fenceEnd = undefined;
      continue;
    }
    // Ordinary prose never needs to be reconstructed one character at a time.
    // Still process comments before testing for headings or opening fences.
    if (inHtmlComment || line.includes('<!--')) {
      const stripped = stripHtmlCommentsOnLine(line, inHtmlComment);
      inHtmlComment = stripped.inComment;
      line = stripped.text;
    }
    if (inObsidianComment || line.includes('%%')) {
      const source = line;
      line = '';
      let start = 0;
      let marker = source.indexOf('%%');
      while (marker >= 0) {
        if (!inObsidianComment && escaped(source, marker)) {
          marker = source.indexOf('%%', marker + 1);
          continue;
        }
        if (!inObsidianComment) line += source.slice(start, marker);
        inObsidianComment = !inObsidianComment;
        start = marker + 2;
        marker = source.indexOf('%%', start);
      }
      if (!inObsidianComment) line += source.slice(start);
    }
    if (!line) continue;

    const open = FENCE_OPEN.exec(line);
    if (open) {
      const marker = open[1]!;
      const info = open[2] ?? '';
      // CommonMark: a backtick fence info string cannot contain backtick characters.
      if (!(marker[0] === '`' && info.includes('`'))) {
        fenceEnd = new RegExp(`^[ \t]{0,3}${marker[0]}{${marker.length},}[ \t]*$`);
        continue;
      }
    }
    const parsedHeading = parseHeadingBlockLine(line);
    if (!parsedHeading) continue;
    headings.push({
      text: parsedHeading.text,
      level: parsedHeading.level,
      line: i + 1,
      key: headingLinkKey(parsedHeading.text),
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
  let prevTexts: ReadonlyMap<string, string> | undefined;
  const perPath = new Map<string, { text: string; headings: readonly NoteHeading[] }>();
  let current: Map<string, readonly NoteHeading[]> = new Map();

  return (texts: ReadonlyMap<string, string>): HeadingIndex => {
    const textDelta = getTextMapDelta(prevTexts, texts);
    prevTexts = texts;

    let dirty = false;
    const patchedPaths: string[] = [];
    if (textDelta) {
      for (const path of textDelta.removedPaths) {
        const cached = perPath.get(path);
        if (!cached) continue;
        perPath.delete(path);
        if (cached.headings.length) {
          dirty = true;
          patchedPaths.push(path);
        }
      }
      for (const path of textDelta.changedPaths) {
        const text = texts.get(path);
        if (text === undefined) continue;
        const cached = perPath.get(path);
        if (cached && cached.text === text) continue;
        const headings = extractHeadings(text);
        perPath.set(path, { text, headings });
        if (!cached || !sameHeadings(cached.headings, headings)) {
          dirty = true;
          patchedPaths.push(path);
        }
      }
    } else {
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
    }
    if (!dirty) return current;
    if (textDelta && patchedPaths.length <= 64) {
      const next = new Map(current);
      for (const path of patchedPaths) {
        const entry = perPath.get(path);
        if (entry && entry.headings.length) next.set(path, entry.headings);
        else next.delete(path);
      }
      current = next;
      return current;
    }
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
  const parsed = parseWikilinkDestination(rawTarget, resolve, fromPath);
  const heading = parsed.fragmentKind === 'heading' ? parsed.heading : undefined;
  const blockId = parsed.fragmentKind === 'block' ? parsed.blockId : undefined;
  return {
    file: parsed.file,
    target: parsed.target,
    fragmentKind: parsed.fragmentKind,
    fragmentDelimiter: parsed.fragmentDelimiter,
    heading,
    headingKey: heading ? headingLinkKey(heading) : undefined,
    blockId,
    isSameNote: parsed.isSameNote,
    rawDestination: parsed.rawDestination,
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
  if (resolved.fragmentKind === 'block' && resolved.blockId) {
    if (resolved.isSameNote || !resolved.target) return `^${resolved.blockId}`;
    const noteLabel = resolved.file ? noteTitle(resolved.file.path) : noteTitle(resolved.target);
    return `${noteLabel} › ^${resolved.blockId}`;
  }
  if (resolved.heading) {
    if (resolved.isSameNote || !resolved.target) return resolved.heading;
    const noteLabel = resolved.file ? noteTitle(resolved.file.path) : noteTitle(resolved.target);
    return `${noteLabel} › ${resolved.heading}`;
  }
  return resolved.rawDestination || resolved.target;
}

const MAX_RENAME_LINE_DRIFT = 15;
const UNSAFE_WIKILINK_HEADING_CHARS = /[|[\]]/;

/**
 * Detects an unambiguous settled single-heading rename:
 * same heading count, exactly one heading changed loose key in place at the
 * same heading level and within bounded line proximity relative to neighbors,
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
  if (oldHeading.level !== newHeading.level) return undefined;
  if (after.some((item) => item.key === oldHeading.key)) return undefined;
  if (before.some((item) => item.key === newHeading.key)) return undefined;

  // Guard against deleting a heading in one part of the note and adding an unrelated heading far away.
  const delta = newHeading.line - oldHeading.line;
  const hasPrev = changedIndex > 0;
  const hasNext = changedIndex + 1 < before.length;
  if (!hasPrev && !hasNext) {
    if (Math.abs(delta) > MAX_RENAME_LINE_DRIFT) return undefined;
  } else {
    const prevShift = hasPrev ? after[changedIndex - 1]!.line - before[changedIndex - 1]!.line : undefined;
    const nextShift = hasNext ? after[changedIndex + 1]!.line - before[changedIndex + 1]!.line : undefined;
    const nearPrev = prevShift !== undefined && Math.abs(delta - prevShift) <= MAX_RENAME_LINE_DRIFT;
    const nearNext = nextShift !== undefined && Math.abs(delta - nextShift) <= MAX_RENAME_LINE_DRIFT;
    if (!nearPrev && !nearNext) return undefined;
  }

  return { oldHeading, newHeading };
}

/**
 * Scans YAML frontmatter lines to identify:
 * - `# ...` YAML comment spans (must never be rewritten)
 * - double-quoted and single-quoted scalar spans (for safe YAML escaping)
 */
function scanFrontmatterYaml(text: string): {
  bodyStart: number;
  comments: Span[];
  doubleQuoted: Span[];
  singleQuoted: Span[];
} {
  const match = FRONTMATTER_BLOCK.exec(text);
  if (!match) return { bodyStart: 0, comments: [], doubleQuoted: [], singleQuoted: [] };

  const bodyStart = match[0].length;
  const openEnd = text.indexOf('\n') + 1;
  const content = match[1] ?? '';
  const comments: Span[] = [];
  const doubleQuoted: Span[] = [];
  const singleQuoted: Span[] = [];

  let i = 0;
  while (i < content.length) {
    let lineEnd = content.indexOf('\n', i);
    if (lineEnd < 0) lineEnd = content.length;
    let quote: '"' | "'" | undefined;
    let quoteStart = -1;

    for (let j = i; j < lineEnd; j += 1) {
      const ch = content[j]!;
      if (quote === '"') {
        if (ch === '\\' && j + 1 < lineEnd) {
          j += 1;
          continue;
        }
        if (ch === '"') {
          doubleQuoted.push({ from: openEnd + quoteStart, to: openEnd + j + 1 });
          quote = undefined;
          quoteStart = -1;
        }
        continue;
      }
      if (quote === "'") {
        if (ch === "'" && content[j + 1] === "'") {
          j += 1;
          continue;
        }
        if (ch === "'") {
          singleQuoted.push({ from: openEnd + quoteStart, to: openEnd + j + 1 });
          quote = undefined;
          quoteStart = -1;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        quoteStart = j;
        continue;
      }
      if (ch === '#' && (j === i || content[j - 1] === ' ' || content[j - 1] === '\t')) {
        comments.push({ from: openEnd + j, to: openEnd + lineEnd });
        break;
      }
    }
    i = lineEnd + 1;
  }

  return { bodyStart, comments, doubleQuoted, singleQuoted };
}

/** Finds Obsidian `%% ... %%` comment spans in the note body outside code blocks. */
function findObsidianCommentSpans(text: string, bodyStart: number, blocked: readonly Span[]): Span[] {
  const spans: Span[] = [];
  let i = bodyStart;
  while (i < text.length) {
    const open = text.indexOf('%%', i);
    if (open < 0) break;
    if (covered(open, blocked) || escaped(text, open)) {
      i = open + 2;
      continue;
    }
    let close = text.indexOf('%%', open + 2);
    while (close >= 0 && (covered(close, blocked) || escaped(text, close))) {
      close = text.indexOf('%%', close + 2);
    }
    if (close < 0) {
      spans.push({ from: open, to: text.length });
      break;
    }
    spans.push({ from: open, to: close + 2 });
    i = close + 2;
  }
  return spans;
}

/**
 * Rewrites incoming `[[Note#Old]]` (and same-note `[[#Old]]` when `fromPath === targetNotePath`)
 * wikilinks to `[[Note#New]]`, preserving code blocks, YAML/Obsidian comments, escapes,
 * YAML scalar quoting, `#`-in-title notes, path prefixes, whitespace, and `|Label` aliases.
 * Refuses automatic rewrites when `newHeading.text` contains wikilink-breaking `|`, `[`, or `]`.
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
  if (UNSAFE_WIKILINK_HEADING_CHARS.test(newHeading.text)) return text;

  const bomOffset = text.startsWith('\uFEFF') ? 1 : 0;
  const rawSpans = linkSpans(bomOffset ? text.slice(1) : text);
  const shift = (spans: readonly Span[]): Span[] =>
    bomOffset ? spans.map(({ from, to }) => ({ from: from + bomOffset, to: to + bomOffset })) : [...spans];
  const blocked = shift(rawSpans.blocked);
  const wikiBlocked = shift(rawSpans.wikiBlocked);

  const yamlInfo = scanFrontmatterYaml(text);
  const obsidianComments = findObsidianCommentSpans(text, yamlInfo.bodyStart, blocked);
  const allBlocked = blocked.concat(yamlInfo.comments, obsidianComments);

  const replacements: { from: number; to: number; text: string }[] = [];

  for (const link of findWikilinks(text)) {
    const bracket = link.index + (link.embed ? 1 : 0);
    if (escaped(text, bracket) || covered(link.index, allBlocked) || covered(link.index, wikiBlocked)) continue;
    const rawDest = link.rawDestination ?? (link.heading ? `${link.target}#${link.heading}` : link.target);
    const resolved = resolveHeadingWikilink(rawDest, resolve, fromPath);
    if (!resolved.file || !samePath(resolved.file.path, targetNotePath)) continue;
    if (!resolved.heading || resolved.headingKey !== oldHeading.key) continue;

    const innerStart = bracket + 2;
    const innerEnd = link.index + link.length - 2;
    const inner = text.slice(innerStart, innerEnd);
    const split = splitWikilinkAlias(inner);
    const destSlice = inner.slice(split.destFrom, split.destTo);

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

    let replacement = newHeading.text;
    if (covered(from, yamlInfo.doubleQuoted)) {
      replacement = replacement.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    } else if (covered(from, yamlInfo.singleQuoted)) {
      replacement = replacement.replace(/'/g, "''");
    }

    if (text.slice(from, to) === replacement) continue;
    replacements.push({ from, to, text: replacement });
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
