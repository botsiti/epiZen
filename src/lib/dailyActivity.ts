import type { VaultFile } from './api';
import { stripInlineFormatting } from './inlineFormatting';
import { calendarDayStart, calendarMoment, systemCalendarZone } from './calendarZone';
import { dailySections } from './dailySections';
import { addDays, formatDate } from './dates';
import { frontmatterHeader, parseNote } from './frontmatter';
import { allLibraryEntries, collectLibrary, isScalarMirroredByLogs, kindSpec, type LibraryActivityVerb, type MediaEntry, type MediaKind } from './library';
import { findWikilinks, linkResolver, noteFolder, noteTitle } from './links';
import { readCaptureFields, type CaptureFields, type CaptureRef } from './captureEdits';
import { validateExternalUrl } from './externalUrl';

export { validateExternalUrl };

export type ActivityCategory = 'shared' | 'note' | 'library';

/** What a shared capture holds, for the shelf and the filter: a photo, a video link, a web clip or words. */
export type ShareKind = 'photo' | 'video' | 'clip' | 'text';

/** The filter's buckets: every Activity row falls in exactly one. */
export type ActivityKind = 'photo' | 'video' | 'clip' | 'library' | 'note';
export type ActivityKindFilter = 'all' | ActivityKind;
export const ACTIVITY_KINDS: readonly ActivityKind[] = ['photo', 'video', 'clip', 'library', 'note'];

export type ActivityVerb = 'Shared' | 'Created' | 'Added' | 'Listened' | 'Watched' | 'Finished' | 'Started';

export type TimeProvenance =
  | 'captured'
  | 'activity-log'
  | 'added-at'
  | 'frontmatter'
  | 'file-birth'
  | 'date-only';

export interface ActivityAttachment {
  target: string;
  path?: string;
  label: string;
  kind: 'image' | 'document' | 'note' | 'missing';
  extension?: string;
}

export interface ActivityDetail {
  label: string;
  value: string;
}

export interface ActivityItem {
  id: string;
  category: ActivityCategory;
  verb: ActivityVerb;
  alsoVerbs?: ActivityVerb[];
  title: string;
  subtitle?: string;
  path?: string;
  url?: string;
  cover?: string;
  mediaKind?: MediaKind;
  fileKind?: VaultFile['kind'];
  attachments?: ActivityAttachment[];
  caption?: string;
  tags?: string[];
  /** Epoch milliseconds when a genuine clock time exists; undefined for date-only facts. */
  timestamp?: number;
  /** Original ISO timestamp string when known (for semantic <time dateTime>). */
  isoTimestamp?: string;
  /** Formatted HH:mm ONLY when a real clock exists. Never synthesized as 00:00. */
  clock?: string;
  provenance: TimeProvenance;
  provenanceLabel: string;
  clockMismatch?: boolean;
  dateConflict?: string;
  libraryAction?: 'logged' | 'added';
  blockId?: string;
  /** For a capture in `### Captures`: where it is in the note and what its editor opens on. */
  capture?: { ref: CaptureRef; fields: CaptureFields };
  /** Shared captures only: what the capture holds. */
  shareKind?: ShareKind;
  /** A video link's site and, for YouTube, its 11-character video ID. */
  video?: { site: 'youtube' | 'vimeo'; id?: string };
  /** A cached thumbnail in the vault, from the capture's `[thumb:: …]` field. */
  thumb?: string;
  /** A video's channel, from the capture's `[channel:: …]` field. */
  channel?: string;
  /** Created notes only: the start of the note's text, and how many words it has. */
  excerpt?: string;
  wordCount?: number;
  details: ActivityDetail[];
  order: number;
}

export interface ActivityFilter {
  category: 'all' | 'shared' | 'note' | 'library';
  libraryAction?: 'all' | 'logged' | 'added';
}

export interface DailyActivityInput {
  date: Date;
  dayPath?: string;
  dayText?: string;
  files: readonly VaultFile[];
  texts: ReadonlyMap<string, string>;
  library?: ReadonlyMap<MediaKind, MediaEntry[]>;
  libraryEnabled?: boolean;
  isExcluded?: (path: string) => boolean;
  resolveLink?: (target: string, fromPath: string) => VaultFile | undefined;
  timeZone?: string;
}

export interface DailyActivityProjection {
  dateIso: string;
  timeZone: string;
  items: ActivityItem[];
  counts: {
    all: number;
    shared: number;
    note: number;
    library: number;
  };
  ambiguousCaptureHeadings: boolean;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Local civil date YYYY-MM-DD in the given IANA time zone. Never slices UTC ISO strings. */
export function isoDayInZone(epochMs: number, zone: string): string {
  const zdt = calendarMoment(epochMs, zone);
  return `${String(zdt.year).padStart(4, '0')}-${pad2(zdt.month)}-${pad2(zdt.day)}`;
}

/** Local 24h HH:mm clock in the given IANA time zone. */
export function clockInZone(epochMs: number, zone: string): string {
  const zdt = calendarMoment(epochMs, zone);
  return `${pad2(zdt.hour)}:${pad2(zdt.minute)}`;
}

export interface ParsedTimestamp {
  epochMs: number;
  iso: string;
  day: string;
  clock: string;
}

const OFFSET_ISO = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d{1,3})?)?([+-]\d{2}:\d{2}|Z)$/;

/**
 * Parses a full ISO timestamp with explicit offset or Z.
 * Preserves original civil day and wall clock when a numeric offset is supplied (e.g. `-05:00`),
 * and converts `Z` instants into `displayZone`. Returns undefined for date-only strings.
 */
export function parseIsoTimestamp(raw: unknown, displayZone: string): ParsedTimestamp | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  const match = OFFSET_ISO.exec(trimmed);
  if (!match) return undefined;
  const epochMs = Date.parse(trimmed);
  if (!Number.isFinite(epochMs)) return undefined;
  const [, rawDay, rawHour, rawMinute, zonePart] = match;
  if (zonePart === 'Z') {
    return {
      epochMs,
      iso: trimmed,
      day: isoDayInZone(epochMs, displayZone),
      clock: clockInZone(epochMs, displayZone),
    };
  }
  return {
    epochMs,
    iso: trimmed,
    day: rawDay!,
    clock: `${rawHour!}:${rawMinute!}`,
  };
}

function urlHost(href: string): string | undefined {
  try {
    return new URL(href).hostname.replace(/^www\./i, '');
  } catch {
    return undefined;
  }
}

function fileExtension(path: string): string | undefined {
  const name = path.split('/').at(-1) ?? path;
  const dot = name.lastIndexOf('.');
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toLowerCase() : undefined;
}

function attachmentKind(file: VaultFile | undefined): ActivityAttachment['kind'] {
  if (!file) return 'missing';
  if (file.kind === 'image') return 'image';
  if (file.kind === 'note') return 'note';
  return 'document';
}

function extractTags(text: string): string[] {
  const withoutUrls = stripInlineFormatting(text).replace(/https?:\/\/\S+/gi, ' ');
  const found = new Set<string>();
  for (const match of withoutUrls.matchAll(/(?:^|\s)#([\p{L}_][\p{L}\p{N}_/-]*)/gu)) {
    found.add(match[1]!);
  }
  return [...found];
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com']);

/** The 11-character video ID of a YouTube link (`watch?v=`, `youtu.be/`, `shorts/`, `embed/`, `live/`), if it is one. */
export function youtubeVideoId(href: string): string | undefined {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  let id: string | undefined;
  if (host === 'youtu.be') id = parts[0];
  else if (YOUTUBE_HOSTS.has(host)) {
    if (parts[0] === 'watch' && parts.length === 1) id = url.searchParams.get('v') ?? undefined;
    else if (['shorts', 'embed', 'live', 'v'].includes(parts[0] ?? '')) id = parts[1];
  }
  return id && YOUTUBE_ID.test(id) ? id : undefined;
}

/** A link to a YouTube or Vimeo video, or undefined for any other link. */
export function videoLink(href: string): ActivityItem['video'] | undefined {
  const id = youtubeVideoId(href);
  if (id) return { site: 'youtube', id };
  try {
    const url = new URL(href);
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    if ((host === 'vimeo.com' || host === 'player.vimeo.com') && url.pathname.split('/').some((part) => /^\d{5,}$/.test(part))) {
      return { site: 'vimeo' };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp']);

/** A plain vault-relative image path: no scheme, no absolute or parent segments, no hidden folders. */
export function vaultImagePath(raw: string): string | undefined {
  const path = raw.trim();
  if (!path || path.length > 512 || /[\\:\0<>|?*]/.test(path)) return undefined;
  const segments = path.split('/');
  if (segments.some((part) => !part || part === '.' || part === '..' || part.startsWith('.'))) return undefined;
  const extension = fileExtension(path);
  return extension && IMAGE_EXTENSIONS.has(extension) ? path : undefined;
}

const META_FIELD = /\[(thumb|channel)::[ \t]*([^\]\n]*)\]/gi;

/** Takes a capture's `[thumb:: …]` and `[channel:: …]` fields out of a line, returning what is left. */
function takeCaptureMeta(line: string, meta: { thumb?: string; channel?: string }): string {
  return line.replace(META_FIELD, (_whole, key: string, value: string) => {
    const clean = value.trim();
    if (key.toLowerCase() === 'thumb') meta.thumb ??= clean;
    else if (clean) meta.channel ??= clean.replace(/\s+/g, ' ').slice(0, 120);
    return '';
  });
}

/** The start of a note's text as plain words (no frontmatter, Markdown marks or links), and its word count. */
export function noteExcerpt(text: string, max = 140): { excerpt?: string; words: number } {
  const { body } = parseNote(text);
  const plain = stripInlineFormatting(body)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/^(`{3,}|~{3,})[\s\S]*?^\1[ \t]*$/gm, ' ')
    .replace(/!\[\[[^\]]*\]\]/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[\[([^|\]]+)(?:\|([^\]]*))?\]\]/g, (_whole, target: string, alias?: string) => alias?.trim() || noteTitle(target))
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[[\w-]+::[^\]]*\]/g, ' ')
    .replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+(?:\[.\][ \t]+)?|\d+[.)][ \t]+)/gm, '')
    .replace(/[*_~`=]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const words = plain ? plain.split(' ').filter((word) => /[\p{L}\p{N}]/u.test(word)).length : 0;
  if (!plain) return { words };
  if (plain.length <= max) return { excerpt: plain, words };
  const cut = plain.slice(0, max + 1);
  const space = cut.lastIndexOf(' ');
  return { excerpt: `${(space > max * 0.6 ? cut.slice(0, space) : cut.slice(0, max)).replace(/[\s,;:.—-]+$/, '')}…`, words };
}

function stripTagsAndFields(text: string): string {
  return stripInlineFormatting(text)
    .replace(/\[captured::\s*[^\]]+\]/gi, '')
    .replace(/(?:^|\s)\^[A-Za-z0-9-]+$/g, '')
    .replace(/(?:^|\s)#([\p{L}_][\p{L}\p{N}_/-]*)/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseCaptureEntry(
  rawLine: string,
  rawContinuations: string[],
  index: number,
  dayPath: string,
  resolve: (target: string, from: string) => VaultFile | undefined,
  zone: string,
  isExcluded?: (path: string) => boolean,
): ActivityItem | undefined {
  const meta: { thumb?: string; channel?: string } = {};
  let body = takeCaptureMeta(rawLine.replace(/^[ \t]*-[ \t]+/, ''), meta).trim();
  if (!body) return undefined;
  // Metadata lines (`  [thumb:: …]`) describe the capture; they are not its caption.
  const continuations = rawContinuations.map((line) => takeCaptureMeta(line, meta)).filter((line) => line.trim());

  let blockId: string | undefined;
  const blockMatch = /(?:^|\s)\^(cap-[A-Za-z0-9-]+|[A-Za-z0-9-]+)$/.exec(body);
  if (blockMatch) {
    blockId = blockMatch[1];
    body = body.slice(0, blockMatch.index).trim();
  }

  let parsedTs: ParsedTimestamp | undefined;
  const capturedField = /\[captured::\s*([^\]]+)\]/i.exec(body);
  if (capturedField) {
    parsedTs = parseIsoTimestamp(capturedField[1], zone);
    body = `${body.slice(0, capturedField.index)} ${body.slice(capturedField.index + capturedField[0].length)}`.trim();
  }

  let visibleClock: string | undefined;
  const clockPrefix = /^([01]\d|2[0-3]):([0-5]\d)(?:\s+|$)/.exec(body);
  if (clockPrefix) {
    visibleClock = `${clockPrefix[1]!}:${clockPrefix[2]!}`;
    body = body.slice(clockPrefix[0].length).trim();
  }

  const clockMismatch = Boolean(visibleClock && parsedTs && visibleClock !== parsedTs.clock);
  const fullText = continuations.length ? `${body}\n${continuations.join('\n')}` : body;
  const tags = extractTags(fullText);

  // Extract wikilinks & embeds across the first line and any continuation lines.
  const rawWikilinks = findWikilinks(fullText);
  const attachments: ActivityAttachment[] = [];
  let sawExcludedAttachment = false;
  let keptVisibleAttachment = false;
  for (const link of rawWikilinks) {
    // Skip @mentions (which resolve to notes with `@Name` alias) from file attachments list
    if (!link.embed && link.alias?.startsWith('@')) continue;
    const resolved = resolve(link.target, dayPath);
    if (resolved && isExcluded?.(resolved.path)) {
      sawExcludedAttachment = true;
      continue;
    }
    keptVisibleAttachment = true;
    const fallbackLabel = link.alias?.trim() || (resolved ? resolved.path.split('/').at(-1)! : link.target.split('/').at(-1) ?? link.target);
    attachments.push({
      target: link.target,
      path: resolved?.path,
      label: fallbackLabel,
      kind: attachmentKind(resolved),
      extension: fileExtension(resolved?.path ?? link.target),
    });
  }

  // Extract Markdown external links `[Title](url)` or bare `https://...`
  let url: string | undefined;
  let linkTitle: string | undefined;
  const mdLink = /\[([^\]]+)\]\(([^)\s]+)\)/.exec(body);
  if (mdLink) {
    const valid = validateExternalUrl(mdLink[2]!);
    if (valid) {
      url = valid;
      linkTitle = mdLink[1]!.trim() || urlHost(valid) || valid;
    }
  } else {
    const bareUrl = /\b(https?:\/\/[^\s<>()]+)\b/i.exec(body);
    if (bareUrl) {
      const cleaned = bareUrl[1]!.replace(/[.,;:!?]+$/, '');
      const valid = validateExternalUrl(cleaned);
      if (valid) {
        url = valid;
        linkTitle = urlHost(valid) || valid;
      }
    }
  }

  // If the capture only referenced excluded vault paths and has no URL or remaining prose, hide it.
  const proseCandidate = stripTagsAndFields(
    body
      .replace(/!?\[\[[^\]]+\]\]/g, '')
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '$1')
      .replace(/\bhttps?:\/\/[^\s<>()]+\b/gi, '')
      .replace(/^[·•,\s-]+|[·•,\s-]+$/g, ''),
  );
  if (sawExcludedAttachment && !keptVisibleAttachment && !url && !proseCandidate) {
    return undefined;
  }

  // Replace visible mention wikilinks `[[People/Alex|@Alex]]` cleanly in display text while stripping excluded targets.
  const cleanBody = stripTagsAndFields(
    body.replace(/(!?)\[\[([^|\]]+)(?:\|([^\]]+))?\]\]/g, (_whole, _bang: string, target: string, alias?: string) => {
      const resolved = resolve(target, dayPath);
      if (resolved && isExcluded?.(resolved.path)) return '';
      return alias?.trim() || noteTitle(target);
    }),
  );

  let title: string;
  let subtitle: string | undefined;
  let path: string | undefined;
  let fileKind: VaultFile['kind'] | undefined;

  const video = url ? videoLink(url) : undefined;
  const shareKind: ShareKind = video
    ? 'video'
    : attachments.some((attachment) => attachment.kind === 'image' && attachment.path)
      ? 'photo'
      : url
        ? 'clip'
        : 'text';
  const thumbPath = meta.thumb ? vaultImagePath(meta.thumb) : undefined;
  const thumb = video && thumbPath && !isExcluded?.(thumbPath) ? thumbPath : undefined;
  const channel = video ? meta.channel : undefined;

  if (attachments.length > 0 && !url) {
    const first = attachments[0]!;
    path = first.path;
    fileKind = first.kind === 'image' ? 'image' : first.kind === 'note' ? 'note' : first.kind === 'document' ? 'attachment' : undefined;
    title = attachments.length === 1 ? first.label : `${first.label} + ${attachments.length - 1} more`;
    if (proseCandidate) {
      subtitle = proseCandidate;
    } else if (first.path && attachments.length === 1) {
      subtitle = noteFolder(first.path) || undefined;
    } else if (attachments.length > 1) {
      subtitle = `${attachments.length} files`;
    }
  } else if (url) {
    title = linkTitle || urlHost(url) || url;
    const host = urlHost(url);
    subtitle = channel ? channel : host && host !== title ? host : undefined;
  } else {
    title = cleanBody || 'Captured note';
    if (continuations.length) {
      const cleanedContinuation = continuations.map((line) => line.trim()).filter(Boolean).join(' ');
      if (cleanedContinuation) subtitle = cleanedContinuation;
    }
  }

  const captionLines = continuations
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) =>
      line.replace(/(!?)\[\[([^|\]]+)(?:\|([^\]]+))?\]\]/g, (_whole, _bang: string, target: string, alias?: string) => {
        const resolved = resolve(target, dayPath);
        if (resolved && isExcluded?.(resolved.path)) return '[excluded]';
        return alias?.trim() || noteTitle(target);
      }),
    );
  const caption = captionLines.length ? captionLines.join('\n') : (attachments.length && proseCandidate ? proseCandidate : undefined);

  const details: ActivityDetail[] = [];
  if (parsedTs) {
    details.push({
      label: 'Captured',
      value: clockMismatch ? `${parsedTs.iso} (text shows ${visibleClock})` : parsedTs.iso,
    });
  } else if (visibleClock) {
    details.push({ label: 'Time in note', value: `${visibleClock} (unverified text prefix)` });
  } else {
    details.push({ label: 'Time', value: 'Not recorded' });
  }
  if (url) details.push({ label: 'Link', value: url });
  if (channel) details.push({ label: 'Channel', value: channel });
  if (path) details.push({ label: 'Location', value: path });
  if (attachments.length > 1) {
    details.push({ label: 'Files', value: `${attachments.length} items in batch` });
  }
  if (tags.length) details.push({ label: 'Tags', value: tags.map((tag) => `#${tag}`).join(' ') });

  return {
    id: blockId ? `capture:${blockId}:${index}` : `capture:${index}`,
    category: 'shared',
    verb: 'Shared',
    title,
    ...(subtitle ? { subtitle } : {}),
    ...(path ? { path } : {}),
    ...(url ? { url } : {}),
    ...(fileKind ? { fileKind } : {}),
    ...(attachments.length ? { attachments } : {}),
    ...(caption ? { caption } : {}),
    ...(tags.length ? { tags } : {}),
    ...(parsedTs ? { timestamp: parsedTs.epochMs, isoTimestamp: parsedTs.iso, clock: parsedTs.clock } : {}),
    provenance: parsedTs ? 'captured' : 'date-only',
    provenanceLabel: parsedTs
      ? clockMismatch
        ? `Captured at ${parsedTs.clock} (note prefix edited to ${visibleClock})`
        : `Captured at ${parsedTs.clock}`
      : 'Shared in daily note (time not recorded)',
    ...(clockMismatch ? { clockMismatch: true } : {}),
    ...(blockId ? { blockId } : {}),
    shareKind,
    ...(video ? { video } : {}),
    ...(thumb ? { thumb } : {}),
    ...(channel ? { channel } : {}),
    details,
    order: index,
  };
}

export function parseCapturesSection(
  dayText: string,
  dayPath: string,
  files: readonly VaultFile[],
  zone: string,
  isExcluded?: (path: string) => boolean,
  resolveLink?: (target: string, fromPath: string) => VaultFile | undefined,
): { items: ActivityItem[]; ambiguousHeadings: boolean } {
  const lines = dayText.replace(/\r\n?/g, '\n').split('\n');
  const sections = dailySections(lines);
  if (sections.captures.length === 0) return { items: [], ambiguousHeadings: false };
  const resolve = resolveLink ?? linkResolver([...files]);
  const items: ActivityItem[] = [];
  let order = 0;

  for (const span of sections.captures) {
    let i = span.start;
    while (i < span.end) {
      const line = lines[i] ?? '';
      if (/^-[ \t]+/.test(line)) {
        const continuations: string[] = [];
        let j = i + 1;
        while (j < span.end) {
          const next = lines[j] ?? '';
          if (/^(?:[ \t]{2,}|\t)/.test(next)) {
            continuations.push(next);
            j += 1;
          } else {
            break;
          }
        }
        const parsed = parseCaptureEntry(line, continuations, order, dayPath, resolve, zone, isExcluded);
        if (parsed) {
          items.push({
            ...parsed,
            capture: {
              ref: { line: i, raw: [line, ...continuations].join('\n'), ...(parsed.blockId ? { blockId: parsed.blockId } : {}) },
              fields: readCaptureFields(line, continuations),
            },
          });
          order += 1;
        }
        i = j;
      } else {
        i += 1;
      }
    }
  }

  return { items, ambiguousHeadings: sections.captures.length > 1 };
}

const LEGACY_MEDIA_LINE = /^\*\*(Listened|Watched):\*\*\s*(.+)$/i;
const HAS_LEGACY_MEDIA = /\*\*(?:Listened|Watched):\*\*/i;

function parseLegacyDailyMedia(
  dayText: string,
  dayPath: string,
  files: readonly VaultFile[],
  isExcluded?: (path: string) => boolean,
  resolveLink?: (target: string, fromPath: string) => VaultFile | undefined,
): { verb: 'Listened' | 'Watched'; rawTitle: string; resolved?: VaultFile; ambiguous: boolean; line: number }[] {
  if (!HAS_LEGACY_MEDIA.test(dayText)) return [];
  const lines = dayText.replace(/\r\n?/g, '\n').split('\n');
  const resolve = resolveLink ?? linkResolver([...files]);
  const results: { verb: 'Listened' | 'Watched'; rawTitle: string; resolved?: VaultFile; ambiguous: boolean; line: number }[] = [];

  // Count basename occurrences among notes to guard against matching duplicate-named works blindly.
  const byTitle = new Map<string, VaultFile[]>();
  for (const file of files) {
    if (file.kind !== 'note') continue;
    const key = noteTitle(file.path).toLowerCase();
    const list = byTitle.get(key) ?? [];
    list.push(file);
    byTitle.set(key, list);
  }

  let frontmatter = /^\uFEFF?---[ \t]*$/.test(lines[0] ?? '');
  let fence: { char: string; length: number } | undefined;
  let comment = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? '';
    if (frontmatter) {
      if (i > 0 && /^---[ \t]*$/.test(raw)) frontmatter = false;
      continue;
    }
    const trimmed = raw.trim();
    const marker = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
    if (fence) {
      if (marker && marker[1]![0] === fence.char && marker[1]!.length >= fence.length && !marker[2]!.trim()) fence = undefined;
      continue;
    }
    if (comment || raw.includes('<!--')) {
      comment = raw.lastIndexOf('<!--') > raw.lastIndexOf('-->');
      continue;
    }
    if (marker) {
      fence = { char: marker[1]![0]!, length: marker[1]!.length };
      continue;
    }
    const match = LEGACY_MEDIA_LINE.exec(trimmed);
    if (!match) continue;
    const verb = match[1]!.toLowerCase() === 'listened' ? 'Listened' : 'Watched';
    const rest = match[2]!.trim();
    const links = findWikilinks(rest);
    if (links.length > 0) {
      for (const link of links) {
        const hasPath = link.target.includes('/');
        const sameName = !hasPath ? (byTitle.get(noteTitle(link.target).toLowerCase()) ?? []) : [];
        const ambiguous = !hasPath && sameName.length > 1;
        const resolved = ambiguous ? undefined : resolve(link.target, dayPath);
        if (resolved && isExcluded?.(resolved.path)) continue;
        results.push({
          verb,
          rawTitle: link.alias?.trim() || noteTitle(link.target),
          resolved,
          ambiguous,
          line: i,
        });
      }
    } else if (rest) {
      const sameName = byTitle.get(rest.toLowerCase()) ?? [];
      const ambiguous = sameName.length > 1;
      const resolved = ambiguous ? undefined : sameName[0];
      if (resolved && isExcluded?.(resolved.path)) continue;
      results.push({ verb, rawTitle: rest, resolved, ambiguous, line: i });
    }
  }
  return results;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function noteCreationInfo(
  file: VaultFile,
  noteText: string | undefined,
  zone: string,
  dayStartMs: number,
  dayEndMs: number,
  dateIso: string,
): { day: string; timestamp?: number; iso?: string; clock?: string; provenance: TimeProvenance; label: string } | undefined {
  if (noteText !== undefined) {
    const fm = frontmatterHeader(noteText);
    if (fm && /created/i.test(fm.header)) {
      const { properties, error } = parseNote(noteText);
      if (!error) {
        for (const key of ['createdAt', 'created_at', 'created']) {
          const matchKey = Object.keys(properties).find((candidate) => candidate.toLowerCase() === key.toLowerCase());
          if (!matchKey) continue;
          const value = properties[matchKey];
          const parsed = parseIsoTimestamp(value, zone);
          if (parsed) {
            return {
              day: parsed.day,
              timestamp: parsed.epochMs,
              iso: parsed.iso,
              clock: parsed.clock,
              provenance: 'frontmatter',
              label: `Note property (${matchKey})`,
            };
          }
          if (typeof value === 'string' && DATE_ONLY.test(value.trim())) {
            return {
              day: value.trim(),
              provenance: 'date-only',
              label: `Note property (${matchKey}, time not recorded)`,
            };
          }
        }
      }
    }
  }
  if (file.created !== undefined && Number.isFinite(file.created)) {
    if (file.created < dayStartMs || file.created >= dayEndMs) return undefined;
    const clock = clockInZone(file.created, zone);
    return {
      day: dateIso,
      timestamp: file.created,
      iso: new Date(file.created).toISOString(),
      clock,
      provenance: 'file-birth',
      label: 'File created',
    };
  }
  return undefined;
}

function libraryDateVerb(kind: MediaKind): LibraryActivityVerb {
  return kindSpec(kind).dateLabel as LibraryActivityVerb;
}

/** Projects all Activity rows for a single civil day from current vault files, Library entries, and Daily Note content. */
export function projectDailyActivity(input: DailyActivityInput): DailyActivityProjection {
  const zone = input.timeZone ?? systemCalendarZone();
  const dateIso = formatDate(input.date, 'YYYY-MM-DD');
  const dayStartMs = calendarDayStart(input.date, zone);
  const dayEndMs = calendarDayStart(addDays(input.date, 1), zone);
  const libraryEnabled = input.libraryEnabled !== false;
  const isExcluded = input.isExcluded;
  let cachedResolve = input.resolveLink;
  const resolveLazy = (target: string, fromPath: string) => (cachedResolve ??= linkResolver([...input.files]))(target, fromPath);

  const items: ActivityItem[] = [];
  let order = 0;

  // 1. Captures from ### Captures in the daily note
  let ambiguousCaptureHeadings = false;
  if (input.dayText) {
    const parsed = parseCapturesSection(input.dayText, input.dayPath ?? '', input.files, zone, isExcluded, resolveLazy);
    ambiguousCaptureHeadings = parsed.ambiguousHeadings;
    for (const item of parsed.items) {
      items.push({ ...item, order: order++ });
    }
  }

  // Track vault paths already represented by Library items on this day (to combine creation & addition)
  const libraryPathsRepresented = new Set<string>();
  const libraryByPath = new Map<string, MediaEntry>();
  const libraryRowsByPathVerb = new Map<string, ActivityItem>();

  // 2. Library additions, explicit ### Activity logs, and scalar consumption dates (all 5 kinds incl. video)
  if (libraryEnabled) {
    const fileByPath = new Map(input.files.map((file) => [file.path, file] as const));
    const libMap =
      input.library ??
      collectLibrary(
        [...input.texts.entries()].map(([path, text]) => ({ path, text })),
        [...input.files],
      );
    const allMedia = allLibraryEntries(libMap);
    for (const entry of allMedia) {
      if (entry.path === input.dayPath || isExcluded?.(entry.path)) continue;
      libraryByPath.set(entry.path, entry);
      const file = fileByPath.get(entry.path);
      const cover = entry.cover && !isExcluded?.(entry.cover) ? entry.cover : undefined;
      const conflictNote = entry.dateConflict
        ? `Finshed (${entry.dateConflict.primary}) disagrees with Finished (${entry.dateConflict.alternate})`
        : undefined;

      // Determine whether this Library item was added on dateIso
      let addedFact: { timestamp: number; iso: string; clock: string; provenance: TimeProvenance; label: string } | undefined;
      if (entry.addedAt) {
        const ts = parseIsoTimestamp(entry.addedAt, zone);
        if (ts && ts.day === dateIso) {
          addedFact = { timestamp: ts.epochMs, iso: ts.iso, clock: ts.clock, provenance: 'added-at', label: 'Added to Library' };
        }
      } else if (
        file?.created !== undefined &&
        Number.isFinite(file.created) &&
        file.created >= dayStartMs &&
        file.created < dayEndMs
      ) {
        addedFact = {
          timestamp: file.created,
          iso: new Date(file.created).toISOString(),
          clock: clockInZone(file.created, zone),
          provenance: 'file-birth',
          label: 'Library note created',
        };
      }

      // Collect explicit ### Activity logs on dateIso
      const explicitLogs = (entry.activity ?? []).filter((log) => {
        if (log.at) {
          const ts = parseIsoTimestamp(log.at, zone);
          return ts ? ts.day === dateIso : log.date === dateIso;
        }
        return log.date === dateIso;
      });
      const loggedVerbsOnDay = new Set<LibraryActivityVerb>(explicitLogs.map((log) => log.verb));

      // Build consumption rows for this entry on dateIso
      const consumptionRows: ActivityItem[] = [];

      for (let idx = 0; idx < explicitLogs.length; idx++) {
        const log = explicitLogs[idx]!;
        const ts = log.at ? parseIsoTimestamp(log.at, zone) : undefined;
        const details: ActivityDetail[] = [
          { label: 'Source', value: ts ? `Logged in Library at ${ts.clock}` : 'Logged in Library (time not recorded)' },
          { label: 'Location', value: entry.path },
        ];
        if (entry.maker) details.push({ label: kindSpec(entry.kind).makerLabel, value: entry.maker });
        if (entry.rating !== undefined) details.push({ label: 'Rating', value: `${entry.rating}/100` });
        if (log.note) details.push({ label: 'Note', value: log.note });
        if (conflictNote) details.push({ label: 'Date conflict', value: conflictNote });

        consumptionRows.push({
          id: log.blockId ? `library:${entry.path}:log:${log.blockId}` : `library:${entry.path}:log:${idx}`,
          category: 'library',
          verb: log.verb,
          title: entry.title,
          ...(entry.maker ? { subtitle: entry.maker } : {}),
          path: entry.path,
          ...(cover ? { cover } : {}),
          mediaKind: entry.kind,
          fileKind: 'note',
          ...(ts ? { timestamp: ts.epochMs, isoTimestamp: ts.iso, clock: ts.clock } : {}),
          provenance: ts ? 'activity-log' : 'date-only',
          provenanceLabel: ts ? `Logged in Library at ${ts.clock}` : 'Logged in Library (time not recorded)',
          ...(conflictNote ? { dateConflict: conflictNote } : {}),
          libraryAction: 'logged',
          ...(log.blockId ? { blockId: log.blockId } : {}),
          details,
          order: order++,
        });
      }

      // Scalar consumption date (Listened / Watched / Finished) — suppress only if mirrored by explicit log on same day
      const primaryVerb = libraryDateVerb(entry.kind);
      if (entry.date === dateIso && !loggedVerbsOnDay.has(primaryVerb) && !isScalarMirroredByLogs(entry.activity, primaryVerb, entry.date, zone)) {
        const ts = entry.dateAt ? parseIsoTimestamp(entry.dateAt, zone) : undefined;
        const details: ActivityDetail[] = [
          { label: 'Source', value: ts ? `Library ${primaryVerb.toLowerCase()} timestamp` : 'Logged date (time not recorded)' },
          { label: 'Location', value: entry.path },
        ];
        if (entry.maker) details.push({ label: kindSpec(entry.kind).makerLabel, value: entry.maker });
        if (entry.rating !== undefined) details.push({ label: 'Rating', value: `${entry.rating}/100` });
        if (conflictNote) details.push({ label: 'Date conflict', value: conflictNote });

        consumptionRows.push({
          id: `library:${entry.path}:${primaryVerb.toLowerCase()}`,
          category: 'library',
          verb: primaryVerb,
          title: entry.title,
          ...(entry.maker ? { subtitle: entry.maker } : {}),
          path: entry.path,
          ...(cover ? { cover } : {}),
          mediaKind: entry.kind,
          fileKind: 'note',
          ...(ts ? { timestamp: ts.epochMs, isoTimestamp: ts.iso, clock: ts.clock } : {}),
          provenance: ts ? 'frontmatter' : 'date-only',
          provenanceLabel: ts ? `Library ${primaryVerb.toLowerCase()} at ${ts.clock}` : 'Logged date (time not recorded)',
          ...(conflictNote ? { dateConflict: conflictNote } : {}),
          libraryAction: 'logged',
          details,
          order: order++,
        });
      }

      // Book `Started` date
      if (entry.kind === 'book' && entry.started === dateIso && !loggedVerbsOnDay.has('Started') && !isScalarMirroredByLogs(entry.activity, 'Started', entry.started, zone)) {
        const ts = entry.startedAt ? parseIsoTimestamp(entry.startedAt, zone) : undefined;
        const details: ActivityDetail[] = [
          { label: 'Source', value: ts ? 'Book started timestamp' : 'Started date (time not recorded)' },
          { label: 'Location', value: entry.path },
        ];
        if (entry.maker) details.push({ label: 'Author', value: entry.maker });
        if (conflictNote) details.push({ label: 'Date conflict', value: conflictNote });

        consumptionRows.push({
          id: `library:${entry.path}:started`,
          category: 'library',
          verb: 'Started',
          title: entry.title,
          ...(entry.maker ? { subtitle: entry.maker } : {}),
          path: entry.path,
          ...(cover ? { cover } : {}),
          mediaKind: entry.kind,
          fileKind: 'note',
          ...(ts ? { timestamp: ts.epochMs, isoTimestamp: ts.iso, clock: ts.clock } : {}),
          provenance: ts ? 'frontmatter' : 'date-only',
          provenanceLabel: ts ? `Started at ${ts.clock}` : 'Started date (time not recorded)',
          ...(conflictNote ? { dateConflict: conflictNote } : {}),
          libraryAction: 'logged',
          details,
          order: order++,
        });
      }

      if (consumptionRows.length > 0) {
        libraryPathsRepresented.add(entry.path);
        // Combine same-day Added fact into the consumption row's details WITHOUT copying Added's clock onto untimed consumption!
        if (addedFact) {
          const target = consumptionRows[0]!;
          target.alsoVerbs = [...(target.alsoVerbs ?? []), 'Added'];
          target.details = [
            ...target.details,
            { label: 'Also added', value: `${addedFact.clock} (${addedFact.label})` },
          ];
        }
        for (const row of consumptionRows) {
          items.push(row);
          libraryRowsByPathVerb.set(`${entry.path}::${row.verb}`, row);
        }
      } else if (addedFact) {
        libraryPathsRepresented.add(entry.path);
        const details: ActivityDetail[] = [
          { label: 'Source', value: `${addedFact.label} · ${addedFact.clock}` },
          { label: 'Location', value: entry.path },
        ];
        if (entry.maker) details.push({ label: kindSpec(entry.kind).makerLabel, value: entry.maker });
        if (entry.rating !== undefined) details.push({ label: 'Rating', value: `${entry.rating}/100` });
        if (conflictNote) details.push({ label: 'Date conflict', value: conflictNote });

        items.push({
          id: `library:${entry.path}:added`,
          category: 'library',
          verb: 'Added',
          title: entry.title,
          ...(entry.maker ? { subtitle: entry.maker } : {}),
          path: entry.path,
          ...(cover ? { cover } : {}),
          mediaKind: entry.kind,
          fileKind: 'note',
          timestamp: addedFact.timestamp,
          isoTimestamp: addedFact.iso,
          clock: addedFact.clock,
          provenance: addedFact.provenance,
          provenanceLabel: addedFact.label,
          ...(conflictNote ? { dateConflict: conflictNote } : {}),
          libraryAction: 'added',
          details,
          order: order++,
        });
      }
    }
  }

  // 3. Legacy daily media references (`**Listened:** [[Album]]`, `**Watched:** [[Film]]`)
  if (input.dayText && HAS_LEGACY_MEDIA.test(input.dayText)) {
    const legacy = parseLegacyDailyMedia(input.dayText, input.dayPath ?? '', input.files, isExcluded, resolveLazy);
    for (const ref of legacy) {
      if (ref.resolved && libraryEnabled) {
        const existing = libraryRowsByPathVerb.get(`${ref.resolved.path}::${ref.verb}`);
        if (existing) {
          existing.details = [...existing.details, { label: 'Daily note', value: 'Also mentioned in daily note' }];
          continue;
        }
      }
      const matchedEntry = ref.resolved && libraryEnabled ? libraryByPath.get(ref.resolved.path) : undefined;
      const cover = matchedEntry?.cover && !isExcluded?.(matchedEntry.cover) ? matchedEntry.cover : undefined;
      const details: ActivityDetail[] = [
        { label: 'Source', value: 'Mentioned in daily note (time not recorded)' },
      ];
      if (ref.resolved) details.push({ label: 'Location', value: ref.resolved.path });
      else if (ref.ambiguous) details.push({ label: 'Link status', value: 'Multiple notes share this title — open note to disambiguate' });
      else details.push({ label: 'Link status', value: 'Target note not found in vault' });

      items.push({
        id: `legacy:${ref.verb.toLowerCase()}:${ref.line}:${ref.rawTitle}`,
        category: libraryEnabled ? 'library' : 'note',
        verb: ref.verb,
        title: matchedEntry?.title ?? ref.rawTitle,
        ...(matchedEntry?.maker ? { subtitle: matchedEntry.maker } : {}),
        ...(ref.resolved ? { path: ref.resolved.path, fileKind: ref.resolved.kind } : {}),
        ...(cover ? { cover } : {}),
        ...(matchedEntry ? { mediaKind: matchedEntry.kind } : {}),
        provenance: 'date-only',
        provenanceLabel: 'Mentioned in daily note (time not recorded)',
        ...(libraryEnabled ? { libraryAction: 'logged' as const } : {}),
        details,
        order: order++,
      });
    }
  }

  // 4. Ordinary created notes on dateIso
  for (const file of input.files) {
    if (file.kind !== 'note') continue;
    if (file.path === input.dayPath) continue;
    if (isExcluded?.(file.path)) continue;
    if (libraryPathsRepresented.has(file.path)) continue;

    const noteText = input.texts.get(file.path);
    const created = noteCreationInfo(file, noteText, zone, dayStartMs, dayEndMs, dateIso);
    if (!created || created.day !== dateIso) continue;

    const folder = noteFolder(file.path);
    const { excerpt, words } = noteText === undefined ? { excerpt: undefined, words: undefined } : noteExcerpt(noteText);
    const details: ActivityDetail[] = [
      { label: 'Source', value: created.clock ? `${created.label} · ${created.clock}` : created.label },
      { label: 'Location', value: file.path },
    ];
    if (words) details.push({ label: 'Words', value: String(words) });
    items.push({
      id: `note:${file.path}`,
      category: 'note',
      verb: 'Created',
      title: noteTitle(file.path),
      ...(folder ? { subtitle: folder } : {}),
      path: file.path,
      fileKind: 'note',
      ...(created.timestamp !== undefined ? { timestamp: created.timestamp, isoTimestamp: created.iso, clock: created.clock } : {}),
      provenance: created.provenance,
      provenanceLabel: created.label,
      ...(excerpt ? { excerpt } : {}),
      ...(words !== undefined ? { wordCount: words } : {}),
      details,
      order: order++,
    });
  }

  // Sort: timed newest-first by epoch ms (handles repeated DST hours accurately), then untimed in stable order.
  items.sort((a, b) => {
    const aTimed = a.timestamp !== undefined;
    const bTimed = b.timestamp !== undefined;
    if (aTimed !== bTimed) return aTimed ? -1 : 1;
    if (aTimed && bTimed && a.timestamp !== b.timestamp) return b.timestamp! - a.timestamp!;
    return a.order - b.order || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
  });

  const counts = {
    all: items.length,
    shared: items.filter((item) => item.category === 'shared').length,
    note: items.filter((item) => item.category === 'note').length,
    library: items.filter((item) => item.category === 'library').length,
  };

  return { dateIso, timeZone: zone, items, counts, ambiguousCaptureHeadings };
}

export function filterDailyActivity(items: readonly ActivityItem[], filter: ActivityFilter): ActivityItem[] {
  return items.filter((item) => {
    if (filter.category !== 'all' && item.category !== filter.category) return false;
    if (filter.category === 'library' && filter.libraryAction && filter.libraryAction !== 'all') {
      return item.libraryAction === filter.libraryAction;
    }
    return true;
  });
}

const CATEGORY_LABEL: Record<ActivityCategory, string> = {
  shared: 'Shared',
  note: 'Notes',
  library: 'Library',
};

/** Builds the disclosure label, noting when an entire source sits below the fold (e.g. "Show 7 more · 3 Library"). */
export function hiddenActivitySummary(items: readonly ActivityItem[], visibleCount: number): string {
  const remaining = items.length - visibleCount;
  if (remaining <= 0) return '';
  const visible = items.slice(0, visibleCount);
  const hidden = items.slice(visibleCount);
  const visibleCategories = new Set(visible.map((item) => item.category));
  const hiddenOnlyParts: string[] = [];
  for (const cat of ['library', 'note', 'shared'] as const) {
    if (visibleCategories.has(cat)) continue;
    const count = hidden.filter((item) => item.category === cat).length;
    if (count > 0) hiddenOnlyParts.push(`${count} ${CATEGORY_LABEL[cat]}`);
  }
  return hiddenOnlyParts.length
    ? `Show ${remaining} more · ${hiddenOnlyParts.join(', ')}`
    : `Show ${remaining} more`;
}

/** The filter bucket a row falls in: a shared capture by what it holds, words-only captures with notes. */
export function activityKind(item: ActivityItem): ActivityKind {
  if (item.category === 'library') return 'library';
  if (item.category === 'shared' && item.shareKind && item.shareKind !== 'text') return item.shareKind;
  return 'note';
}

export function activityKindCounts(items: readonly ActivityItem[]): Record<ActivityKindFilter, number> {
  const counts: Record<ActivityKindFilter, number> = { all: items.length, photo: 0, video: 0, clip: 0, library: 0, note: 0 };
  for (const item of items) counts[activityKind(item)] += 1;
  return counts;
}

export function filterActivityByKind(items: readonly ActivityItem[], kind: ActivityKindFilter): ActivityItem[] {
  return kind === 'all' ? [...items] : items.filter((item) => activityKind(item) === kind);
}

/**
 * The filter pills a day earns: only the buckets that have rows, led by All. A day with rows of one
 * kind only (or none) gets no pills at all, since a filter there could only show the same list.
 */
export function activityFilterOptions(counts: Record<ActivityKindFilter, number>): ActivityKindFilter[] {
  const present = ACTIVITY_KINDS.filter((kind) => counts[kind] > 0);
  return present.length > 1 ? ['all', ...present] : [];
}

export interface DaySummary {
  /** `A quiet day:` for one or two rows, `A day of` otherwise. */
  lead: string;
  /** Each counted phrase, e.g. `2 photos`, `an album`. */
  parts: string[];
  text: string;
}

const LIBRARY_NOUN: Partial<Record<MediaKind, string>> = { album: 'album', book: 'book', film: 'film', podcast: 'podcast' };

function counted(count: number, noun: string, plural = `${noun}s`): string {
  if (count !== 1) return `${count} ${plural}`;
  return `${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun}`;
}

/**
 * One quiet sentence for the day, in plain English: "A day of 2 photos, a video, an album and 2 new
 * notes." Empty kinds are left out; a day of one or two rows reads "A quiet day: \u2026".
 */
export function daySummary(items: readonly ActivityItem[]): DaySummary | undefined {
  let photos = 0;
  let videos = 0;
  let clips = 0;
  let files = 0;
  let thoughts = 0;
  let notes = 0;
  let libraryOther = 0;
  const library = new Map<string, number>();
  for (const item of items) {
    if (item.category === 'library') {
      if (item.mediaKind === 'video') videos += 1;
      else if (item.mediaKind && LIBRARY_NOUN[item.mediaKind]) library.set(LIBRARY_NOUN[item.mediaKind]!, (library.get(LIBRARY_NOUN[item.mediaKind]!) ?? 0) + 1);
      else libraryOther += 1;
      continue;
    }
    if (item.category === 'note') {
      if (item.verb === 'Created') notes += 1;
      continue;
    }
    switch (item.shareKind) {
      case 'photo':
        photos += Math.max(1, (item.attachments ?? []).filter((attachment) => attachment.kind === 'image' && attachment.path).length);
        break;
      case 'video':
        videos += 1;
        break;
      case 'clip':
        clips += 1;
        break;
      default:
        if (item.attachments?.length) files += item.attachments.length;
        else thoughts += 1;
    }
  }
  const parts: string[] = [];
  if (photos) parts.push(counted(photos, 'photo'));
  if (videos) parts.push(counted(videos, 'video'));
  if (clips) parts.push(counted(clips, 'saved link'));
  for (const noun of ['album', 'book', 'film', 'podcast']) {
    const count = library.get(noun);
    if (count) parts.push(counted(count, noun));
  }
  if (libraryOther) parts.push(counted(libraryOther, 'library entry', 'library entries'));
  if (files) parts.push(counted(files, 'file'));
  if (thoughts) parts.push(counted(thoughts, 'thought'));
  if (notes) parts.push(counted(notes, 'new note'));
  if (!parts.length) return undefined;
  const lead = items.length <= 2 ? 'A quiet day:' : 'A day of';
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)!}` : parts[0]!;
  return { lead, parts, text: `${lead} ${list}.` };
}
