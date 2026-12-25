import { findBlockMatch } from './blockLinks';
import { extractHeadings, findHeadingMatch } from './headingLinks';
import type { WikilinkMatch } from './links';
import { parseNote } from './frontmatter';
import { lineEnding } from './text';

// A rated note's own writing, apart from what sits at its top (properties, overview link, cover)
// and any trailing `### Activity` log section. The media page edits only the thoughts span in place
// and leaves every line above and any `### Activity` section below untouched.

export interface NoteParts {
  /** The properties block as written, `---` lines and all, or `''` when the note has none. */
  properties: string;
  /** The lines under it that hold only links and embeds, with the blank lines among them. */
  links: string;
  /** Everything after: the note's own text, before any trailing `### Activity` section. */
  thoughts: string;
  /** Trailing `### Activity` log section (including leading blank lines before it), or `''`. */
  activity?: string;
}

// A line of nothing but `[[links]]` and `![[embeds]]`.
const LINKS_ONLY = /^(?:\s*!?\[\[[^\]\r\n]+\]\])+\s*$/;

/** Finds the byte offset of a trailing `### Activity` section inside `tail` (outside code fences), or `tail.length`. */
function trailingActivityOffset(tail: string): number {
  let offset = 0;
  let fence: { char: string; length: number } | undefined;
  let activityHeadingOffset = -1;
  let activityLevel = 0;

  while (offset < tail.length) {
    const nl = tail.indexOf('\n', offset);
    const next = nl === -1 ? tail.length : nl + 1;
    const raw = tail.slice(offset, next).replace(/\r?\n$/, '');
    const trimmed = raw.trim();
    const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
    if (fence) {
      if (fenceMatch && fenceMatch[1]![0] === fence.char && fenceMatch[1]!.length >= fence.length && !fenceMatch[2]!.trim()) {
        fence = undefined;
      }
      offset = next;
      continue;
    }
    if (fenceMatch) {
      fence = { char: fenceMatch[1]![0]!, length: fenceMatch[1]!.length };
      offset = next;
      continue;
    }
    const heading = /^(#{1,6})[ \t]+(.+?)[ \t]*#*$/.exec(raw);
    if (heading) {
      const level = heading[1]!.length;
      const title = heading[2]!.trim();
      if (activityHeadingOffset >= 0 && level <= activityLevel) {
        // Another heading follows Activity -> not a trailing section, leave everything in thoughts.
        activityHeadingOffset = -1;
      }
      if (/^activity$/i.test(title)) {
        activityHeadingOffset = offset;
        activityLevel = level;
      }
    }
    offset = next;
  }

  if (activityHeadingOffset < 0) return tail.length;
  // Pull preceding blank lines into the activity slice so editing thoughts above leaves clean spacing.
  let splitAt = activityHeadingOffset;
  while (splitAt > 0) {
    const prevNl = tail.lastIndexOf('\n', splitAt - 2);
    const lineStart = prevNl === -1 ? 0 : prevNl + 1;
    const prevLine = tail.slice(lineStart, splitAt).replace(/\r?\n$/, '');
    if (prevLine.trim() !== '') break;
    splitAt = lineStart;
  }
  return splitAt;
}

/** The note in its parts; `properties + links + thoughts + activity` is the note, exactly. */
export function splitThoughts(text: string): NoteParts {
  const { body } = parseNote(text);
  const start = text.length - body.length;
  let at = start;
  while (at < text.length) {
    const newline = text.indexOf('\n', at);
    const next = newline === -1 ? text.length : newline + 1;
    const line = text.slice(at, next).replace(/\r?\n$/, '');
    if (line.trim() && !LINKS_ONLY.test(line)) break;
    at = next;
  }
  const tail = text.slice(at);
  const actOffset = trailingActivityOffset(tail);
  const activity = tail.slice(actOffset);
  return {
    properties: text.slice(0, start),
    links: text.slice(start, at),
    thoughts: tail.slice(0, actOffset),
    ...(activity ? { activity } : {}),
  };
}

/** Why the thoughts weren't written: the note's text isn't what the page last saw. */
export const CHANGED_ELSEWHERE = "the note's text was changed somewhere else";

/**
 * What a first thought needs before it in this note: a line break if the note's last line has
 * none, and a blank line under a link or a cover, so it reads as a paragraph of its own.
 */
export function firstThoughtLead(text: string): string {
  const parts = splitThoughts(text);
  const beforeActivity = parts.properties + parts.links + parts.thoughts;
  const separator = lineEnding(text) ?? '\n';
  let lead = beforeActivity && !beforeActivity.endsWith('\n') ? separator : '';
  if (parts.links.trim() && !/\n[ \t]*\r?\n$/.test(beforeActivity + lead)) lead += separator;
  return lead;
}

/**
 * The note with the editable thoughts span rewritten from `before` to `after`, preserving
 * everything above (properties, overview link, cover) and any trailing `### Activity` section.
 */
export function replaceThoughts(text: string, before: string, after: string): string {
  const parts = splitThoughts(text);
  const prefix = parts.properties + parts.links + parts.thoughts;
  const head = prefix.slice(0, prefix.length - before.length);
  if (!prefix.endsWith(before) || splitThoughts(head).thoughts !== '') throw new Error(CHANGED_ELSEWHERE);
  let tail = parts.activity ?? '';
  if (tail && after && !after.endsWith('\n') && !tail.startsWith('\n') && !tail.startsWith('\r\n')) {
    const sep = lineEnding(text) ?? '\n';
    tail = `${sep}${sep}${tail}`;
  } else if (tail && after && !after.endsWith('\n') && (tail.startsWith('\n') || tail.startsWith('\r\n'))) {
    const sep = lineEnding(text) ?? '\n';
    tail = `${sep}${tail}`;
  }
  return head + after + tail;
}

/**
 * Composes the full note with a live Thoughts slice overlaid (preserving properties, leading
 * links, and trailing `### Activity`), used for self-heading lookup and settled heading diffs.
 */
export function composeThoughtsOverlay(fullText: string, sliceText: string, lead = ''): string {
  const parts = splitThoughts(fullText);
  const owned = sliceText ? lead + sliceText : '';
  let tail = parts.activity ?? '';
  if (tail && owned && !owned.endsWith('\n') && !tail.startsWith('\n') && !tail.startsWith('\r\n')) {
    const sep = lineEnding(fullText) ?? '\n';
    tail = `${sep}${sep}${tail}`;
  } else if (tail && owned && !owned.endsWith('\n') && (tail.startsWith('\n') || tail.startsWith('\r\n'))) {
    const sep = lineEnding(fullText) ?? '\n';
    tail = `${sep}${tail}`;
  }
  return parts.properties + parts.links + owned + tail;
}

export type ThoughtsJumpRegion = 'links' | 'thoughts' | 'hidden' | 'missing';

/**
 * Determines which region of a Library media note holds a target heading so incoming jumps can
 * reveal the rendered fragment (`links` or `thoughts`) or flush and switch to full Markdown for
 * hidden content (`properties`, stripped cover, or trailing `### Activity`).
 */
export function locateJumpInThoughts(
  fullText: string,
  jump: { heading?: string; blockId?: string },
  cover?: WikilinkMatch,
): ThoughtsJumpRegion {
  let offset: number | undefined;
  if (jump.blockId) {
    const block = findBlockMatch(fullText, jump.blockId);
    if (block.status !== 'found') return 'missing';
    offset = block.block.from;
  } else if (jump.heading) {
    const headings = extractHeadings(fullText);
    const match = findHeadingMatch(headings, jump.heading);
    if (!match) return 'missing';
    let cur = 0;
    let line = 1;
    while (line < match.line && cur < fullText.length) {
      const nl = fullText.indexOf('\n', cur);
      if (nl === -1) { cur = fullText.length; break; }
      cur = nl + 1;
      line += 1;
    }
    offset = cur;
  }
  if (offset === undefined) return 'missing';
  const parts = splitThoughts(fullText);
  const linksStart = parts.properties.length;
  const thoughtsStart = linksStart + parts.links.length;
  const activityStart = thoughtsStart + parts.thoughts.length;
  if (offset < linksStart || offset >= activityStart) return 'hidden';
  if (cover) {
    const coverStart = linksStart + cover.index;
    const coverEnd = coverStart + cover.length;
    if (offset >= coverStart && offset < coverEnd) return 'hidden';
  }
  if (offset < thoughtsStart) return 'links';
  return 'thoughts';
}

export function locateHeadingInThoughts(
  fullText: string,
  heading: string,
  cover?: WikilinkMatch,
): ThoughtsJumpRegion {
  return locateJumpInThoughts(fullText, { heading }, cover);
}
