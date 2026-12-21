import { validateExternalUrl } from './externalUrl';
import { dailySections } from './dailySections';

/**
 * A capture in a daily note's `### Captures`, as the page last showed it: where its bullet was, the
 * exact text of the bullet and its indented lines, and its block ID when it has one. Writes find the
 * capture again by these and refuse to touch it if it changed on disk since.
 */
export interface CaptureRef {
  line: number;
  /** The bullet line and its continuation lines, joined with `\n`. */
  raw: string;
  blockId?: string;
}

/**
 * What a capture's inline editor shows. `link`: a web link with an optional title; `text`: words
 * only (a link can be added); `files`: attachments, whose single link label is the title.
 */
export interface CaptureFields {
  kind: 'link' | 'text' | 'files';
  title: string;
  /** False when the title can't be rewritten without guessing (a batch of several files). */
  titleEditable: boolean;
  url: string;
  /** The capture's indented lines: its caption, or the rest of its words. */
  note: string;
  /** `HH:mm`, or empty when the capture never recorded a time. */
  time: string;
}

/** Only the fields the user changed; the rest of the capture stays byte for byte. */
export type CaptureEdit = Partial<Pick<CaptureFields, 'title' | 'url' | 'note' | 'time'>>;

const MARKER = /^([ \t]*-[ \t]+)/;
const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)(?=\s|$)/;
const CAPTURED = /\s*\[captured::\s*([^\]]+)\]/i;
const TAIL = /((?:\s+#[\p{L}_][\p{L}\p{N}_/-]*)*)((?:\s+\[captured::\s*[^\]]+\])?)((?:\s+\^[A-Za-z0-9-]+)?)\s*$/u;
const MD_LINK = /\[([^\]]*)\]\(([^)\s]+)\)/;
const BARE_URL = /\bhttps?:\/\/[^\s<>()]+/i;
const WIKILINK = /(!?)\[\[([^|\]]+)(?:\|([^\]]*))?\]\]/g;
const CONTINUATION = /^(?:[ \t]{2,}|\t)/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
/** An indented line holding only a capture's `[thumb:: …]` / `[channel:: …]` fields: metadata, not its note. */
const META_LINE = /^[ \t]*(?:\[(?:thumb|channel)::[^\]\n]*\][ \t]*)+$/i;
const FIELD_NAMES = /\[(captured|minutes|at|thumb|channel)::/gi;

interface Bullet {
  marker: string;
  clock?: string;
  middle: string;
  tags: string;
  captured?: string;
  blockId?: string;
}

/** Splits a capture bullet into its marker, time, words and trailing tags, timestamp and block ID. */
function splitBullet(line: string): Bullet {
  const marker = MARKER.exec(line)?.[1] ?? '- ';
  let rest = line.slice(marker.length);
  const clock = CLOCK.exec(rest);
  if (clock) rest = rest.slice(clock[0].length).replace(/^[ \t]+/, '');
  const tail = TAIL.exec(rest)!;
  let middle = rest.slice(0, tail.index);
  let captured = /\[captured::\s*([^\]]+)\]/i.exec(tail[2] ?? '')?.[1]?.trim();
  // A timestamp typed somewhere inside the words (by hand) belongs to the tail all the same.
  const inner = CAPTURED.exec(middle);
  if (!captured && inner) {
    captured = inner[1]!.trim();
    middle = `${middle.slice(0, inner.index)} ${middle.slice(inner.index + inner[0].length)}`.replace(/\s+/g, ' ');
  }
  const blockId = /\^([A-Za-z0-9-]+)/.exec(tail[3] ?? '')?.[1];
  return { marker, clock: clock ? `${clock[1]}:${clock[2]}` : undefined, middle: middle.trim(), tags: tail[1] ?? '', captured, blockId };
}

function joinBullet(bullet: Bullet): string {
  const parts = [bullet.clock, bullet.middle].filter(Boolean).join(' ');
  return `${bullet.marker}${parts}${bullet.tags}${bullet.captured ? ` [captured:: ${bullet.captured}]` : ''}${bullet.blockId ? ` ^${bullet.blockId}` : ''}`;
}

const attachmentLinks = (middle: string) => [...middle.matchAll(WIKILINK)].filter((match) => !(match[1] === '' && match[3]?.trim().startsWith('@')));

function linkIn(middle: string): { start: number; end: number; title: string; url: string } | undefined {
  const md = MD_LINK.exec(middle);
  if (md && validateExternalUrl(md[2]!)) return { start: md.index, end: md.index + md[0].length, title: md[1]!.trim(), url: md[2]! };
  if (md) return undefined;
  const bare = BARE_URL.exec(middle);
  if (!bare) return undefined;
  const url = bare[0].replace(/[.,;:!?]+$/, '');
  return validateExternalUrl(url) ? { start: bare.index, end: bare.index + url.length, title: '', url } : undefined;
}

const dedent = (lines: readonly string[]) => lines.map((line) => line.replace(/^(?: {2}|\t)/, '').trimEnd()).join('\n').trim();

/** The capture's fields as its editor opens on them, read from its bullet and indented lines. */
export function readCaptureFields(bulletLine: string, continuations: readonly string[]): CaptureFields {
  const bullet = splitBullet(bulletLine);
  const time = bullet.clock ?? (bullet.captured ? clockOf(bullet.captured) : '') ?? '';
  const note = dedent(continuations.filter((line) => !META_LINE.test(line)));
  const link = linkIn(bullet.middle);
  if (link) return { kind: 'link', title: link.title, titleEditable: true, url: link.url, note, time };
  const files = attachmentLinks(bullet.middle);
  if (files.length) {
    const single = files.length === 1 ? files[0]! : undefined;
    return { kind: 'files', title: single ? (single[3]?.trim() || single[2]!.split('/').at(-1) || '') : '', titleEditable: Boolean(single), url: '', note, time };
  }
  return { kind: 'text', title: bullet.middle, titleEditable: true, url: '', note, time };
}

/** `HH:mm` of an ISO timestamp as written (an offset keeps its own wall clock; `Z` is read as written too). */
function clockOf(iso: string): string | undefined {
  const match = /T(\d{2}):(\d{2})/.exec(iso);
  return match ? `${match[1]}:${match[2]}` : undefined;
}

/**
 * A capture timestamp moved to a new wall-clock time on the same day. An offset timestamp keeps its
 * offset and date; a `Z` instant moves by the same number of minutes the shown time moved.
 */
function retime(iso: string, time: string, shown: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d{1,3})?)?([+-]\d{2}:\d{2}|Z)$/.exec(iso.trim());
  if (!match) throw new Error('This capture’s timestamp isn’t a full ISO time. Edit it in source view.');
  if (match[4] !== 'Z') return `${match[1]}T${time}:00${match[4]}`;
  const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
  const from = TIME.test(shown) ? minutes(shown) : minutes(`${match[2]}:${match[3]}`);
  const moved = Date.parse(iso.trim()) + (minutes(time) - from) * 60_000;
  return new Date(Math.floor(moved / 60_000) * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Single-line words for a bullet: no line breaks, and nothing that reads as a field or block ID. */
function inlineWords(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(FIELD_NAMES, '[$1\\::')
    .replace(/(^|\s)\^([A-Za-z0-9-]+)\s*$/, '$1\\^$2')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A label inside `[label](url)` or `[[target|label]]`: wikilinks read as their label, brackets taken out. */
function inlineLabel(raw: string): string {
  return raw
    .replace(WIKILINK, (_whole, _bang: string, target: string, alias?: string) => alias?.trim() || target.split('/').at(-1) || target)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[[\]|\\`<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Indented caption lines: blank lines dropped (they would end the capture), list and heading marks escaped. */
function noteLines(note: string): string[] {
  return note
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.replace(FIELD_NAMES, '[$1\\::'))
    .map((line) => (/^(?:[-*+]\s+|#{1,6}\s+|\d+\.\s+|>)/.test(line) ? `\\${line}` : line))
    .map((line) => `  ${line}`);
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

function checkedUrl(raw: string): string {
  const url = validateExternalUrl(raw);
  if (!url) throw new Error('Use an ordinary http or https link without a password in it.');
  return url;
}

/** The note's lines with its BOM and line ending, refusing notes whose line endings are mixed. */
function noteLinesOf(text: string) {
  const crlf = text.includes('\r\n');
  const withoutCrlf = text.replace(/\r\n/g, '');
  if ((crlf && withoutCrlf.includes('\n')) || withoutCrlf.includes('\r')) {
    throw new Error('This note has mixed line endings. Edit the capture in source view.');
  }
  const eol = crlf ? '\r\n' : '\n';
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
  const lines = text.slice(bom.length).split(eol);
  return { lines, join: (next: string[]) => bom + next.join(eol) };
}

/** Where the capture is now: its bullet line and how many indented lines follow it. */
function locate(lines: string[], ref: CaptureRef): { line: number; count: number } {
  const sections = dailySections(lines);
  if (sections.frontmatter || sections.unfinished) {
    throw new Error('This note has an unfinished frontmatter block, code fence or comment. Fix it in source view first.');
  }
  const found: { line: number; count: number }[] = [];
  for (const span of sections.captures) {
    for (let i = span.start; i < span.end; i++) {
      if (!/^-[ \t]+/.test(lines[i] ?? '')) continue;
      let count = 1;
      while (i + count < span.end && CONTINUATION.test(lines[i + count] ?? '')) count += 1;
      found.push({ line: i, count });
      i += count - 1;
    }
  }
  const textOf = ({ line, count }: { line: number; count: number }) => lines.slice(line, line + count).join('\n');
  const blockOf = (entry: { line: number }) => splitBullet(lines[entry.line]!).blockId;
  const candidates = ref.blockId
    ? found.filter((entry) => blockOf(entry) === ref.blockId)
    : found.filter((entry) => textOf(entry) === ref.raw);
  const exact = candidates.filter((entry) => textOf(entry) === ref.raw);
  const match = exact.length === 1 ? exact[0] : exact.find((entry) => entry.line === ref.line);
  if (!match || (ref.blockId && candidates.length > 1)) {
    throw new Error('This capture changed in the note. The day is shown as it is now; try again.');
  }
  return match;
}

/**
 * Rewrites one capture's title, link, caption or time in place under `### Captures`, leaving every
 * other byte of the note as it was: neighbouring captures, other sections, frontmatter, BOM and line
 * endings. Unchanged fields keep their exact Markdown; the timestamp keeps its day and offset.
 */
export function editCaptureInNote(text: string, ref: CaptureRef, edit: CaptureEdit): string {
  const { lines, join } = noteLinesOf(text);
  const { line, count } = locate(lines, ref);
  const bullet = splitBullet(lines[line]!);
  const before = readCaptureFields(lines[line]!, lines.slice(line + 1, line + count));
  const changed = (key: keyof CaptureEdit) => { const value = edit[key]; return value !== undefined && value.trim() !== before[key].trim(); };
  const noteChanged = changed('note') || (edit.note !== undefined && !edit.note.trim() && Boolean(before.note));
  if (!changed('time') && !changed('url') && !changed('title') && !noteChanged) return text;
  let continuations = lines.slice(line + 1, line + count);

  if (edit.time !== undefined && !edit.time.trim() && before.time) {
    throw new Error('A capture keeps its time. Enter it as HH:MM.');
  } else if (changed('time')) {
    const time = edit.time!.trim();
    if (!TIME.test(time)) throw new Error('Enter the time as HH:MM, from 00:00 to 23:59.');
    bullet.clock = time;
    if (bullet.captured) bullet.captured = retime(bullet.captured, time, before.time);
  }

  if (changed('url') || changed('title')) {
    const title = edit.title ?? before.title;
    const url = edit.url ?? before.url;
    if (before.kind === 'link') {
      const link = linkIn(bullet.middle)!;
      const replacement = url.trim()
        ? `[${inlineLabel(title) || hostOf(checkedUrl(url))}](${checkedUrl(url)})`
        : inlineWords(title) || hostOf(link.url);
      bullet.middle = `${bullet.middle.slice(0, link.start)}${replacement}${bullet.middle.slice(link.end)}`.trim();
    } else if (before.kind === 'text') {
      if (url.trim()) {
        const checked = checkedUrl(url);
        bullet.middle = `[${inlineLabel(title) || hostOf(checked)}](${checked})`;
      } else {
        bullet.middle = inlineWords(title);
      }
    } else if (changed('title')) {
      if (!before.titleEditable) throw new Error('This capture holds several files; rename them in source view.');
      const label = inlineLabel(title);
      const file = attachmentLinks(bullet.middle)[0]!;
      const link = `${file[1]}[[${file[2]}${label ? `|${label}` : ''}]]`;
      bullet.middle = `${bullet.middle.slice(0, file.index)}${link}${bullet.middle.slice(file.index + file[0].length)}`;
    }
  }

  if (noteChanged) {
    // The capture's metadata lines stay, after the new note.
    continuations = [...noteLines(edit.note ?? ''), ...continuations.filter((line) => META_LINE.test(line))];
  }

  if (!bullet.middle && !continuations.length && before.kind !== 'files') {
    throw new Error('A capture needs some words or a link. Delete it instead if it should go.');
  }
  // A caption-only edit keeps the bullet line exactly as written.
  const bulletLine = changed('time') || changed('url') || changed('title') ? joinBullet(bullet) : lines[line]!;
  const next = [...lines];
  next.splice(line, count, bulletLine, ...continuations);
  return join(next);
}

/**
 * Takes one capture (its bullet and indented lines) out of `### Captures`, leaving the heading, its
 * neighbours and the rest of the note as they were. Linked attachment files stay in the vault.
 */
export function deleteCaptureFromNote(text: string, ref: CaptureRef): string {
  return removeCaptureFromNote(text, ref).text;
}

/** What Undo needs to put a deleted capture back exactly: its lines as written and where they were. */
export interface RemovedCapture {
  blockId?: string;
  /** The line its bullet was on. */
  line: number;
  /** Its bullet and indented lines, without line endings. */
  lines: string[];
  /** A blank line went with it, where two blank lines met. */
  joinedBlank: boolean;
}

/** {@link deleteCaptureFromNote}, also returning what {@link restoreCaptureInNote} needs to undo it. */
export function removeCaptureFromNote(text: string, ref: CaptureRef): { text: string; removed: RemovedCapture } {
  const { lines, join } = noteLinesOf(text);
  const { line, count } = locate(lines, ref);
  const removedLines = lines.slice(line, line + count);
  const next = [...lines];
  next.splice(line, count);
  // Two blank lines meeting where the capture was become one (the note's final newline is not a line).
  let joinedBlank = false;
  if (line > 0 && line < next.length - 1 && !next[line - 1]!.trim() && !next[line]!.trim()) {
    next.splice(line, 1);
    joinedBlank = true;
  }
  const blockId = splitBullet(removedLines[0]!).blockId;
  return { text: join(next), removed: { ...(blockId ? { blockId } : {}), line, lines: removedLines, joinedBlank } };
}

/**
 * Puts a deleted capture back under `### Captures`, byte for byte. Where the note is as the delete
 * left it, the capture returns to its own line (with the blank line it took); if the note changed
 * since, it returns to that line while it is still between captures, else after the last capture.
 * A capture that is already back is left alone. Everything else in the note stays as it was.
 */
export function restoreCaptureInNote(text: string, removed: RemovedCapture): string {
  const { lines, join } = noteLinesOf(text);
  const sections = dailySections(lines);
  if (sections.frontmatter || sections.unfinished) {
    throw new Error('This note has an unfinished frontmatter block, code fence or comment. Fix it in source view first.');
  }
  if (!sections.captures.length || !removed.lines.length) {
    throw new Error('This note no longer has a Captures heading, so the capture can’t go back.');
  }
  const raw = removed.lines.join('\n');
  for (const span of sections.captures) {
    for (let i = span.start; i < span.end; i++) {
      if (!/^-[ \t]+/.test(lines[i] ?? '')) continue;
      const same = removed.blockId
        ? splitBullet(lines[i]!).blockId === removed.blockId
        : lines.slice(i, i + removed.lines.length).join('\n') === raw;
      if (same) return text;
    }
  }
  const home = sections.captures.find((span) => removed.line >= span.start && removed.line <= span.end);
  const next = [...lines];
  if (home && !CONTINUATION.test(lines[removed.line] ?? '')) {
    const followingLine = lines[removed.line] ?? '';
    const blankBack =
      (removed.joinedBlank && !lines[removed.line - 1]?.trim() && Boolean(followingLine.trim())) ||
      (/^#{1,6}[ \t]/.test(followingLine) && Boolean(removed.lines.at(-1)?.trim()));
    next.splice(removed.line, 0, ...removed.lines, ...(blankBack ? [''] : []));
    return join(next);
  }
  const span = sections.captures[0]!;
  let at = span.start;
  for (let i = span.start; i < span.end; i++) if (lines[i]?.trim()) at = i + 1;
  next.splice(at, 0, ...removed.lines);
  return join(next);
}
