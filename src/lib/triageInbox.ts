import type { VaultFile } from './api';
import { systemCalendarZone } from './calendarZone';
import type { CaptureRef } from './captureEdits';
import { resolveUniqueClipPath, sanitizeClipTitle, validateClipFolder } from './clip';
import { parseCapturesSection } from './dailyActivity';
import { dailySections } from './dailySections';
import { addDays, formatDate, parseDate } from './dates';
import { parseNote, type Properties } from './frontmatter';
import { findWikilinks, linkResolver, noteFolder, noteTitle } from './links';
import {
  addRelationshipToFrontmatter,
  extractNoteRelationships,
  isValidRelationshipField,
  normalizeRelationshipFieldInput,
} from './relationships';
import { lineEnding } from './text';
import { getFilesDelta, getTextMapDelta } from './vaultDelta';

export type TriageItemKind = 'capture' | 'note';
export type EvergreenMaturity = 'seedling' | 'budding' | 'evergreen';

export const EVERGREEN_MATURITIES: readonly EvergreenMaturity[] = ['seedling', 'budding', 'evergreen'];
export const DEFAULT_CAPTURE_WINDOW_DAYS = 30;

export interface TriageCaptureItem {
  id: string;
  kind: 'capture';
  title: string;
  excerpt?: string;
  /** Vault-relative path to the daily note holding this capture. */
  path: string;
  dayIso: string;
  clock?: string;
  url?: string;
  tags: readonly string[];
  captureRef: CaptureRef;
  /** Cleaned prose + caption suitable as initial Evergreen note body. */
  draftBody: string;
  sortKey: number;
}

export interface TriageNoteItem {
  id: string;
  kind: 'note';
  title: string;
  excerpt?: string;
  path: string;
  folder: string;
  url?: string;
  tags: readonly string[];
  sourceLabel?: string;
  relationshipCount: number;
  sortKey: number;
}

export type TriageItem = TriageCaptureItem | TriageNoteItem;

export interface CaptureTriageUndo {
  kind: 'capture';
  path: string;
  field: 'triaged' | 'dismissed';
  line: number;
  blockId?: string;
  beforeLine: string;
  afterLine: string;
}

export interface NoteTriageUndo {
  kind: 'note';
  path: string;
  field: '_organized' | '_dismissed';
  hadFrontmatter: boolean;
  addedFrontmatter: boolean;
  previousLine?: string;
}

export type TriageUndoPayload = CaptureTriageUndo | NoteTriageUndo;

export interface TriageRelationshipDraft {
  field: string;
  target: string;
}

export interface PromoteCaptureInput {
  title: string;
  folder?: string;
  maturity: EvergreenMaturity;
  body?: string;
  relationships?: readonly TriageRelationshipDraft[];
}

export interface TriageProjectionInput {
  files: readonly VaultFile[];
  texts: ReadonlyMap<string, string>;
  /** Periodic note index (`day:YYYY-MM-DD` -> vault path). */
  periodicNotes: ReadonlyMap<string, string>;
  /** Today in civil `YYYY-MM-DD` format. */
  todayIso: string;
  /** Configured inbox folder (defaults to `Inbox`). */
  inboxFolder?: string;
  /** IANA calendar time zone for capture timestamp parsing. */
  zone?: string;
  /** Optional vault exclusion predicate. */
  isExcluded?: (path: string) => boolean;
  /** Number of recent calendar days of daily captures to include (default 30). */
  windowDays?: number;
  /** Optional shared vault link resolver to avoid rebuilding `linkResolver` on every daily note. */
  resolve?: (target: string, fromPath: string) => VaultFile | undefined;
}

const TRIAGED_FIELD = /\[triaged::\s*true\]/i;
const DISMISSED_FIELD = /\[dismissed::\s*true\]/i;
const TRIAGED_ANY = /\s*\[triaged::\s*[^\]]*\]/i;
const DISMISSED_ANY = /\s*\[dismissed::\s*[^\]]*\]/i;
const TRAILING_BLOCK_ID = /([ \t]+\^[A-Za-z0-9-]+)[ \t]*$/;
const CAPTURE_TAIL_ANCHOR = /((?:[ \t]+#[\p{L}_][\p{L}\p{N}_/-]*)*(?:[ \t]+\[(?:captured|triaged|dismissed)::\s*[^\]]*\])*(?:[ \t]+\^[A-Za-z0-9-]+)?)[ \t]*$/u;
const CONTINUATION = /^(?:[ \t]{2,}|\t)/;
const FRONTMATTER_BLOCK = /^---\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/;

function splitBom(text: string): { bom: string; content: string } {
  return text.startsWith('\uFEFF') ? { bom: '\uFEFF', content: text.slice(1) } : { bom: '', content: text };
}

function narrowCaptureFiles(
  dayText: string,
  dayPath: string,
  resolve: (target: string, fromPath: string) => VaultFile | undefined,
): VaultFile[] {
  if (!dayText.includes('[[') && !dayText.includes('](')) return [];
  const seen = new Set<string>();
  const subset: VaultFile[] = [];
  const add = (target: string) => {
    const clean = target.trim();
    if (!clean) return;
    const found = resolve(clean, dayPath);
    if (found && !seen.has(found.path)) {
      seen.add(found.path);
      subset.push(found);
    }
  };
  for (const link of findWikilinks(dayText)) {
    add(link.target);
  }
  const mdLinkRe = /!?\[[^\]]*\]\(([^)\n]+)\)/g;
  for (const match of dayText.matchAll(mdLinkRe)) {
    const raw = (match[1] ?? '').trim();
    if (!raw || /^[a-z][a-z0-9+.-]*:/i.test(raw)) continue;
    try {
      add(decodeURIComponent(raw.split(/[?#]/, 1)[0] ?? raw));
    } catch {
      add(raw.split(/[?#]/, 1)[0] ?? raw);
    }
  }
  return subset;
}
const EXTRA_INBOX_FOLDERS = ['Clips', 'Clippings'];
const INBOX_TAGS = new Set(['inbox', 'clipped', 'clip', 'triage', 'to-process']);
const INBOX_STATUSES = new Set(['inbox', 'unprocessed', 'triage', 'clipped']);

function isTruthyFlag(value: unknown): boolean {
  if (value === true) return true;
  if (typeof value === 'string') return value.trim().toLowerCase() === 'true';
  return false;
}

function normalizeFolderPrefix(raw: string): string {
  return raw.trim().replace(/^\/+|\/+$/g, '');
}

function pathInFolder(path: string, folder: string): boolean {
  const clean = normalizeFolderPrefix(folder);
  if (!clean) return false;
  return path.toLowerCase().startsWith(`${clean.toLowerCase()}/`);
}

function extractFrontmatterTags(properties: Properties): string[] {
  const raw = properties.tags ?? properties.tag;
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[,\s]+/) : [];
  const tags: string[] = [];
  for (const entry of list) {
    if (typeof entry !== 'string') continue;
    const clean = entry.trim().replace(/^#+/, '');
    if (clean && !tags.includes(clean)) tags.push(clean);
  }
  return tags;
}

function stringProp(properties: Properties, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = properties[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return undefined;
}

function firstBodyExcerpt(body: string, maxChars = 180): string | undefined {
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('---') || line.startsWith('```')) continue;
    const plain = line
      .replace(/^[-*+]\s+(?:\[[ xX]\]\s+)?/, '')
      .replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, '$2')
      .replace(/\[\[([^\]]+)\]\]/g, '$1')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[*_`~]/g, '')
      .trim();
    if (!plain) continue;
    return plain.length > maxChars ? `${plain.slice(0, maxChars - 1).trimEnd()}…` : plain;
  }
  return undefined;
}

/** True when a daily capture bullet has already been marked triaged or dismissed. */
export function isCaptureProcessed(rawCapture: string): boolean {
  const firstLine = rawCapture.split(/\r?\n/, 1)[0] ?? '';
  return TRIAGED_FIELD.test(firstLine) || DISMISSED_FIELD.test(firstLine);
}

function buildCaptureDraftBody(title: string, url?: string, caption?: string): string {
  const parts: string[] = [];
  if (title && (!url || title !== url)) parts.push(title);
  if (caption && caption !== title) parts.push(caption);
  if (url) parts.push(`Source: ${url}`);
  return parts.join('\n\n').trim();
}

function parseDailyIsoDate(dayIso: string): number {
  const parsed = parseDate(dayIso, 'YYYY-MM-DD');
  return parsed ? parsed.getTime() : 0;
}

function inspectDailyCaptures(
  dayIso: string,
  dayPath: string,
  dayText: string,
  resolve: (target: string, fromPath: string) => VaultFile | undefined,
  zone: string,
  isExcluded?: (path: string) => boolean,
): TriageCaptureItem[] {
  const dayFiles = narrowCaptureFiles(dayText, dayPath, resolve);
  const { items } = parseCapturesSection(dayText, dayPath, dayFiles, zone, isExcluded);
  const result: TriageCaptureItem[] = [];
  const baseDateMs = parseDailyIsoDate(dayIso);

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    const ref = item.capture?.ref;
    if (!ref) continue;
    if (isCaptureProcessed(ref.raw)) continue;

    const cleanTitle = item.title
      .replace(TRIAGED_ANY, '')
      .replace(DISMISSED_ANY, '')
      .replace(/\s+/g, ' ')
      .trim() || 'Captured note';
    const caption = item.capture?.fields.note || item.subtitle;
    const excerpt = caption && caption !== cleanTitle ? caption : undefined;
    const id = `capture:${dayPath}:${ref.blockId ?? `line-${ref.line}`}`;
    const sortKey = item.timestamp ?? baseDateMs + (items.length - i);

    result.push({
      id,
      kind: 'capture',
      title: cleanTitle,
      ...(excerpt ? { excerpt } : {}),
      path: dayPath,
      dayIso,
      ...(item.clock ? { clock: item.clock } : {}),
      ...(item.url ? { url: item.url } : {}),
      tags: item.tags ?? [],
      captureRef: ref,
      draftBody: buildCaptureDraftBody(cleanTitle, item.url, caption),
      sortKey,
    });
  }
  return result;
}

function inspectNoteCandidate(
  file: VaultFile,
  text: string,
  inboxFolders: readonly string[],
): TriageNoteItem | undefined {
  const inInboxFolder = inboxFolders.some((folder) => pathInFolder(file.path, folder));
  const { content } = splitBom(text);
  const hasFrontmatter = content.startsWith('---\n') || content.startsWith('---\r\n');

  // O(1) fast path: notes outside inbox folders without YAML frontmatter cannot be clipped/inbox notes.
  if (!inInboxFolder && !hasFrontmatter) return undefined;

  const parsed = hasFrontmatter ? parseNote(content) : { properties: {}, body: content };
  if (parsed.error) return undefined;
  const props = parsed.properties;

  if (
    isTruthyFlag(props._organized) ||
    isTruthyFlag(props._dismissed) ||
    isTruthyFlag(props._archived) ||
    isTruthyFlag(props.archived)
  ) {
    return undefined;
  }

  const tags = extractFrontmatterTags(props);
  const status = typeof props.status === 'string' ? props.status.trim().toLowerCase() : '';
  const hasClipMeta =
    props.clipped_at !== undefined ||
    props.clip_source !== undefined ||
    props.source_url !== undefined ||
    isTruthyFlag(props.clipped) ||
    isTruthyFlag(props.triage) ||
    INBOX_STATUSES.has(status) ||
    tags.some((tag) => INBOX_TAGS.has(tag.toLowerCase()));

  if (!inInboxFolder && !hasClipMeta) return undefined;

  const url = stringProp(props, 'source_url', 'clip_source', 'url', 'source');
  const clippedAt = stringProp(props, 'clipped_at', 'created', 'date');
  const clippedMs = clippedAt ? Date.parse(clippedAt) : NaN;
  const sortKey = Number.isFinite(clippedMs) ? clippedMs : (file.modified ?? 0);
  const folder = noteFolder(file.path);
  const relationships = extractNoteRelationships(file.path, text, () => undefined);
  const excerpt = firstBodyExcerpt(parsed.body);
  const sourceLabel = inInboxFolder
    ? (folder || 'Inbox')
    : (props.clipped_at || props.clip_source || props.source_url || isTruthyFlag(props.clipped) ? 'Clipped' : 'Inbox tag');

  return {
    id: `note:${file.path}`,
    kind: 'note',
    title: noteTitle(file.path),
    ...(excerpt ? { excerpt } : {}),
    path: file.path,
    folder,
    ...(url ? { url } : {}),
    tags,
    sourceLabel,
    relationshipCount: relationships.length,
    sortKey,
  };
}

function collectRecentDailyPaths(
  periodicNotes: ReadonlyMap<string, string>,
  todayIso: string,
  windowDays: number,
): Array<{ dayIso: string; path: string }> {
  const endDate = parseDate(todayIso, 'YYYY-MM-DD');
  if (!endDate) return [];
  const days = Math.max(1, Math.floor(windowDays));
  const startIso = formatDate(addDays(endDate, -(days - 1)), 'YYYY-MM-DD');
  const recent: Array<{ dayIso: string; path: string }> = [];

  for (const [key, path] of periodicNotes) {
    if (!key.startsWith('day:')) continue;
    const dayIso = key.slice(4);
    if (dayIso >= startIso && dayIso <= todayIso) {
      recent.push({ dayIso, path });
    }
  }
  recent.sort((a, b) => b.dayIso.localeCompare(a.dayIso));
  return recent;
}

/** One-shot projection of unprocessed daily captures (recent 30 days) and clipped/inbox notes. */
export function collectTriageItems(input: TriageProjectionInput): TriageItem[] {
  const index = createTriageInboxIndex();
  return [...index(input)];
}

/**
 * Incremental triage inbox cache: caches per-path capture parsing and note triage eligibility
 * keyed on `(path, text)`, so editing an unrelated note never rescans the full vault.
 */
export function createTriageInboxIndex() {
  const captureCache = new Map<string, { text: string; dayIso: string; zone: string; items: TriageCaptureItem[] }>();
  const noteCache = new Map<string, { text: string; inboxKey: string; modified: number | undefined; item: TriageNoteItem | undefined }>();
  const fileByPath = new Map<string, VaultFile>();
  const fileIndexByPath = new Map<string, number>();
  const recentDailyByPath = new Map<string, string>();
  let periodicPaths = new Set<string>();

  let prevFiles: readonly VaultFile[] | undefined;
  let prevTexts: ReadonlyMap<string, string> | undefined;
  let prevPeriodic: ReadonlyMap<string, string> | undefined;
  let prevTodayIso: string | undefined;
  let prevInboxKey: string | undefined;
  let prevZone: string | undefined;
  let prevWindowDays: number | undefined;
  let prevIsExcluded: ((path: string) => boolean) | undefined;
  let prevResult: readonly TriageItem[] = [];

  return (input: TriageProjectionInput): readonly TriageItem[] => {
    const zone = input.zone || systemCalendarZone();
    const windowDays = input.windowDays ?? DEFAULT_CAPTURE_WINDOW_DAYS;
    const primaryInbox = normalizeFolderPrefix(input.inboxFolder || 'Inbox') || 'Inbox';
    const inboxFolders = [primaryInbox, ...EXTRA_INBOX_FOLDERS.filter((f) => f.toLowerCase() !== primaryInbox.toLowerCase())];
    const inboxKey = inboxFolders.join('|');

    if (
      prevFiles === input.files &&
      prevTexts === input.texts &&
      prevPeriodic === input.periodicNotes &&
      prevTodayIso === input.todayIso &&
      prevInboxKey === inboxKey &&
      prevZone === zone &&
      prevWindowDays === windowDays &&
      prevIsExcluded === input.isExcluded
    ) {
      return prevResult;
    }

    const filesDelta = getFilesDelta(prevFiles, input.files);
    const textDelta = getTextMapDelta(prevTexts, input.texts);
    const canFastDelta =
      prevFiles !== undefined &&
      filesDelta !== null &&
      !filesDelta.structuralChanged &&
      textDelta !== null &&
      prevPeriodic === input.periodicNotes &&
      prevTodayIso === input.todayIso &&
      prevInboxKey === inboxKey &&
      prevZone === zone &&
      prevWindowDays === windowDays &&
      prevIsExcluded === input.isExcluded;

    let cachedResolver: ((target: string, fromPath: string) => VaultFile | undefined) | undefined = input.resolve;
    const getResolver = () => {
      if (!cachedResolver) cachedResolver = linkResolver([...input.files]);
      return cachedResolver;
    };

    let anyChanged = prevFiles === undefined;

    if (canFastDelta) {
      for (const path of filesDelta.metaChangedPaths) {
        const idx = fileIndexByPath.get(path);
        if (idx !== undefined) fileByPath.set(path, input.files[idx]!);
      }
      const touched = new Set<string>();
      for (const path of textDelta.changedPaths) touched.add(path);
      for (const path of textDelta.removedPaths) touched.add(path);
      for (const path of filesDelta.metaChangedPaths) touched.add(path);

      for (const path of touched) {
        const dailyDayIso = recentDailyByPath.get(path);
        if (dailyDayIso !== undefined) {
          const text = input.texts.get(path);
          if (text === undefined || input.isExcluded?.(path)) {
            if (captureCache.delete(path)) anyChanged = true;
          } else {
            const cached = captureCache.get(path);
            if (!cached || cached.text !== text || cached.dayIso !== dailyDayIso || cached.zone !== zone) {
              const parsed = inspectDailyCaptures(dailyDayIso, path, text, getResolver(), zone, input.isExcluded);
              captureCache.set(path, { text, dayIso: dailyDayIso, zone, items: parsed });
              anyChanged = true;
            }
          }
          continue;
        }

        const file = fileByPath.get(path);
        if (!file || file.kind !== 'note' || !/\.md$/i.test(path) || periodicPaths.has(path) || input.isExcluded?.(path)) {
          const removed = noteCache.get(path);
          if (removed) {
            noteCache.delete(path);
            if (removed.item) anyChanged = true;
          }
          continue;
        }
        const text = input.texts.get(path);
        if (text === undefined) {
          const removed = noteCache.get(path);
          if (removed) {
            noteCache.delete(path);
            if (removed.item) anyChanged = true;
          }
          continue;
        }
        const cached = noteCache.get(path);
        if (cached && cached.text === text && cached.inboxKey === inboxKey && cached.modified === file.modified) {
          continue;
        }
        const candidate = inspectNoteCandidate(file, text, inboxFolders);
        noteCache.set(path, { text, inboxKey, modified: file.modified, item: candidate });
        if (cached?.item !== candidate) anyChanged = true;
      }
    } else {
      const recentDays = collectRecentDailyPaths(input.periodicNotes, input.todayIso, windowDays);
      periodicPaths = new Set<string>(input.periodicNotes.values());
      recentDailyByPath.clear();
      for (const { dayIso, path } of recentDays) recentDailyByPath.set(path, dayIso);
      if (prevFiles !== input.files) {
        fileByPath.clear();
        fileIndexByPath.clear();
        for (let i = 0; i < input.files.length; i += 1) {
          const file = input.files[i]!;
          fileByPath.set(file.path, file);
          fileIndexByPath.set(file.path, i);
        }
      }
      const activeCapturePaths = new Set<string>();
      const activeNotePaths = new Set<string>();

      for (const { dayIso, path } of recentDays) {
        if (input.isExcluded?.(path)) continue;
        const text = input.texts.get(path);
        if (text === undefined) continue;
        activeCapturePaths.add(path);
        const cached = captureCache.get(path);
        if (cached && cached.text === text && cached.dayIso === dayIso && cached.zone === zone) {
          continue;
        }
        const parsed = inspectDailyCaptures(dayIso, path, text, getResolver(), zone, input.isExcluded);
        captureCache.set(path, { text, dayIso, zone, items: parsed });
        anyChanged = true;
      }

      for (const path of captureCache.keys()) {
        if (!activeCapturePaths.has(path)) {
          captureCache.delete(path);
          anyChanged = true;
        }
      }

      for (const file of input.files) {
        if (file.kind !== 'note' || !/\.md$/i.test(file.path)) continue;
        if (periodicPaths.has(file.path) || input.isExcluded?.(file.path)) continue;
        const text = input.texts.get(file.path);
        if (text === undefined) continue;
        activeNotePaths.add(file.path);

        const cached = noteCache.get(file.path);
        if (cached && cached.text === text && cached.inboxKey === inboxKey && cached.modified === file.modified) {
          continue;
        }
        const candidate = inspectNoteCandidate(file, text, inboxFolders);
        noteCache.set(file.path, { text, inboxKey, modified: file.modified, item: candidate });
        if (cached?.item !== candidate) {
          anyChanged = true;
        }
      }

      for (const path of noteCache.keys()) {
        if (!activeNotePaths.has(path)) {
          const removed = noteCache.get(path);
          noteCache.delete(path);
          if (removed?.item) anyChanged = true;
        }
      }
    }

    prevFiles = input.files;
    prevTexts = input.texts;
    prevPeriodic = input.periodicNotes;
    prevTodayIso = input.todayIso;
    prevInboxKey = inboxKey;
    prevZone = zone;
    prevWindowDays = windowDays;
    prevIsExcluded = input.isExcluded;

    if (!anyChanged) {
      return prevResult;
    }

    const items: TriageItem[] = [];
    for (const cached of captureCache.values()) {
      items.push(...cached.items);
    }
    for (const cached of noteCache.values()) {
      if (cached.item) items.push(cached.item);
    }
    items.sort((a, b) => b.sortKey - a.sortKey || a.id.localeCompare(b.id));
    prevResult = items;
    return prevResult;
  };
}

function splitLines(text: string): { lines: string[]; join: (next: string[]) => string } {
  const eol = lineEnding(text);
  if (!eol) throw new Error('This note mixes line endings, so Epizen won’t change it automatically.');
  const lines = text.split(eol);
  return { lines, join: (next) => next.join(eol) };
}

function blockIdOf(line: string): string | undefined {
  return TRAILING_BLOCK_ID.exec(line)?.[1]?.trim().slice(1);
}

function locateCaptureLine(lines: string[], ref: CaptureRef): number {
  const sections = dailySections(lines);
  if (sections.frontmatter || sections.unfinished) {
    throw new Error('This note has an unfinished frontmatter block, code fence or comment. Fix it in source view first.');
  }
  const matches: number[] = [];
  for (const span of sections.captures) {
    for (let i = span.start; i < span.end; i += 1) {
      const line = lines[i] ?? '';
      if (!/^-[ \t]+/.test(line)) continue;
      let count = 1;
      while (i + count < span.end && CONTINUATION.test(lines[i + count] ?? '')) count += 1;
      const raw = lines.slice(i, i + count).join('\n');
      if (ref.blockId) {
        if (blockIdOf(line) === ref.blockId) matches.push(i);
      } else if (raw === ref.raw) {
        matches.push(i);
      }
    }
  }
  if (!matches.length) throw new Error('This capture changed on disk before it could be updated.');
  if (ref.blockId) {
    const exact = matches.find((idx) => idx === ref.line) ?? matches[0]!;
    if (matches.length > 1) throw new Error('More than one capture shares this block ID.');
    const foundLine = lines[exact] ?? '';
    const refFirstLine = ref.raw.split('\n', 1)[0] ?? '';
    if (foundLine !== refFirstLine) throw new Error('This capture changed on disk before it could be updated.');
    return exact;
  }
  const atLine = matches.find((idx) => idx === ref.line);
  if (atLine !== undefined) return atLine;
  if (matches.length === 1) return matches[0]!;
  throw new Error('This capture changed on disk before it could be updated.');
}

function setInlineCaptureFlag(line: string, field: 'triaged' | 'dismissed'): string {
  const fieldPattern = field === 'triaged' ? /\[triaged::\s*[^\]]*\]/i : /\[dismissed::\s*[^\]]*\]/i;
  const token = `[${field}:: true]`;
  if (fieldPattern.test(line)) {
    return line.replace(fieldPattern, token);
  }
  const blockMatch = TRAILING_BLOCK_ID.exec(line);
  if (blockMatch) {
    const head = line.slice(0, blockMatch.index).trimEnd();
    return `${head} ${token}${blockMatch[1]}`;
  }
  return `${line.trimEnd()} ${token}`;
}

/**
 * Conflict-checked edit that marks a daily capture `[triaged:: true]` or `[dismissed:: true]`
 * while preserving prose, timestamps, tags, and trailing Obsidian `^block-id`.
 */
export function markCaptureTriageField(
  text: string,
  path: string,
  ref: CaptureRef,
  field: 'triaged' | 'dismissed' = 'triaged',
): { text: string; undo: CaptureTriageUndo } {
  const { lines, join } = splitLines(text);
  const lineIdx = locateCaptureLine(lines, ref);
  const beforeLine = lines[lineIdx]!;
  const afterLine = setInlineCaptureFlag(beforeLine, field);
  const next = [...lines];
  next[lineIdx] = afterLine;
  return {
    text: join(next),
    undo: {
      kind: 'capture',
      path,
      field,
      line: lineIdx,
      ...(ref.blockId ? { blockId: ref.blockId } : {}),
      beforeLine,
      afterLine,
    },
  };
}

/** Reverts a capture triage/dismiss edit byte-for-byte if the capture still matches its triaged state. */
export function undoCaptureTriageField(text: string, undo: CaptureTriageUndo): string {
  const { lines, join } = splitLines(text);
  const sections = dailySections(lines);
  if (sections.frontmatter || sections.unfinished) {
    throw new Error('This note has an unfinished frontmatter block, code fence or comment.');
  }
  let found = -1;
  for (const span of sections.captures) {
    for (let i = span.start; i < span.end; i += 1) {
      const candidate = lines[i] ?? '';
      if (undo.blockId) {
        if (blockIdOf(candidate) === undo.blockId) {
          if (candidate === undo.beforeLine) return text;
          if (candidate !== undo.afterLine) throw new Error('This capture was edited since it was triaged.');
          found = i;
          break;
        }
      } else if (candidate === undo.afterLine) {
        found = i;
        if (i === undo.line) break;
      }
    }
    if (found >= 0) break;
  }
  if (found < 0) {
    if (lines[undo.line] === undo.beforeLine) return text;
    throw new Error('This capture changed on disk, so undo was skipped.');
  }
  const next = [...lines];
  next[found] = undo.beforeLine;
  return join(next);
}

/**
 * Attaches a `[[Target]]` wikilink reference to a daily capture bullet without disturbing
 * trailing tags, `[captured:: ...]`, or `^block-id`.
 */
export function attachLinkToCapture(text: string, ref: CaptureRef, targetLink: string): string {
  const clean = targetLink.trim().replace(/^\[\[/, '').replace(/\]\]$/, '').trim();
  if (!clean) throw new Error('Choose a target note to link.');
  const wikilink = `[[${clean}]]`;
  const { lines, join } = splitLines(text);
  const lineIdx = locateCaptureLine(lines, ref);
  const current = lines[lineIdx]!;
  if (current.toLowerCase().includes(wikilink.toLowerCase())) return text;

  const tail = CAPTURE_TAIL_ANCHOR.exec(current);
  const updated = tail && tail[1]
    ? `${current.slice(0, tail.index).trimEnd()} ${wikilink}${tail[1]}`
    : `${current.trimEnd()} ${wikilink}`;
  const next = [...lines];
  next[lineIdx] = updated;
  return join(next);
}

/**
 * Conflict-checked frontmatter mutation setting `_organized: true` or `_dismissed: true` on a note,
 * creating a minimal frontmatter block if none exists yet, and returning an exact undo payload.
 */
export function markNoteTriageField(
  text: string,
  path: string,
  field: '_organized' | '_dismissed' = '_organized',
): { text: string; undo: NoteTriageUndo } {
  const eol = lineEnding(text);
  if (!eol) throw new Error('This note mixes line endings, so Epizen won’t edit its frontmatter.');
  const { bom, content } = splitBom(text);
  const match = FRONTMATTER_BLOCK.exec(content);

  if (!match) {
    const bodyPrefix = content ? `${eol}` : '';
    const nextText = `${bom}---${eol}${field}: true${eol}---${eol}${bodyPrefix}${content}`;
    return {
      text: nextText,
      undo: { kind: 'note', path, field, hadFrontmatter: false, addedFrontmatter: true },
    };
  }

  const parsed = parseNote(content);
  if (parsed.error) {
    throw new Error('This note’s frontmatter isn’t valid YAML, so Epizen leaves it to the editor.');
  }

  const lines = content.split(eol);
  const close = lines.findIndex((line, i) => i > 0 && /^---[ \t]*$/.test(line));
  if (close < 0) throw new Error('This note’s frontmatter never closes.');

  const keyPattern = new RegExp(`^${field}[ \\t]*:`);
  const at = lines.findIndex((line, i) => i > 0 && i < close && keyPattern.test(line));
  const nextLine = `${field}: true`;

  if (at < 0) {
    lines.splice(close, 0, nextLine);
    return {
      text: `${bom}${lines.join(eol)}`,
      undo: { kind: 'note', path, field, hadFrontmatter: true, addedFrontmatter: false },
    };
  }

  const previousLine = lines[at]!;
  if (at + 1 < close && /^[ \t]+\S|^-[ \t]/.test(lines[at + 1] ?? '')) {
    throw new Error(`“${field}” holds more than one line, so Epizen leaves it to the editor.`);
  }
  lines[at] = nextLine;
  return {
    text: `${bom}${lines.join(eol)}`,
    undo: { kind: 'note', path, field, hadFrontmatter: true, addedFrontmatter: false, previousLine },
  };
}

/** Reverts a note `_organized` / `_dismissed` edit safely without disturbing other properties. */
export function undoNoteTriageField(text: string, undo: NoteTriageUndo): string {
  const eol = lineEnding(text);
  if (!eol) throw new Error('This note mixes line endings, so Epizen won’t undo its frontmatter edit.');
  const { bom, content } = splitBom(text);
  const match = FRONTMATTER_BLOCK.exec(content);
  if (!match) return text;

  const lines = content.split(eol);
  const close = lines.findIndex((line, i) => i > 0 && /^---[ \t]*$/.test(line));
  if (close < 0) return text;

  const keyPattern = new RegExp(`^${undo.field}[ \\t]*:`);
  const at = lines.findIndex((line, i) => i > 0 && i < close && keyPattern.test(line));
  if (at < 0) return text;

  // Verify the property wasn't modified externally since triage before reverting or removing it.
  const currentWithoutComment = (lines[at] ?? '').replace(/[ \t]+#.*$/, '').trim();
  if (currentWithoutComment !== `${undo.field}: true`) {
    throw new Error(`“${undo.field}” changed on disk since it was triaged, so undo was skipped.`);
  }

  if (undo.previousLine !== undefined) {
    lines[at] = undo.previousLine;
    return `${bom}${lines.join(eol)}`;
  }

  const remainingProps = lines.slice(1, close).filter((_, idx) => idx + 1 !== at).filter((l) => l.trim().length > 0);
  if (undo.addedFrontmatter && remainingProps.length === 0) {
    let bodyStart = close + 1;
    if (lines[bodyStart] === '') bodyStart += 1;
    return `${bom}${lines.slice(bodyStart).join(eol)}`;
  }

  lines.splice(at, 1);
  return `${bom}${lines.join(eol)}`;
}

/**
 * Builds a standalone Evergreen Markdown note from a daily capture, with `maturity`,
 * `from_daily: "[[YYYY-MM-DD]]"`, `_organized: true`, and any chosen typed relationships
 * formatted canonically through PR #90's `addRelationshipToFrontmatter`.
 */
export function buildEvergreenNoteFromCapture(
  capture: Pick<TriageCaptureItem, 'dayIso' | 'title' | 'draftBody' | 'url'>,
  input: PromoteCaptureInput,
  existingPaths: ReadonlySet<string>,
  resolve?: (target: string, fromPath: string) => VaultFile | undefined,
): { path: string; text: string; deduplicated: boolean } {
  const titleCheck = sanitizeClipTitle(input.title || capture.title);
  if (!titleCheck.ok) throw new Error(titleCheck.error);

  const folderCheck = validateClipFolder((input.folder ?? '').trim());
  if (!folderCheck.ok) throw new Error(folderCheck.error);

  const unique = resolveUniqueClipPath(folderCheck.folder, titleCheck.stem, existingPaths);
  if (!unique) throw new Error('Couldn’t find an available filename in that folder.');

  const maturity: EvergreenMaturity = EVERGREEN_MATURITIES.includes(input.maturity) ? input.maturity : 'seedling';
  const heading = (input.title || capture.title).trim();
  const body = (input.body ?? capture.draftBody).trim();

  const frontmatterLines = [
    '---',
    `maturity: ${maturity}`,
    `from_daily: "[[${capture.dayIso}]]"`,
    '_organized: true',
    '---',
  ];

  let noteText = `${frontmatterLines.join('\n')}\n\n# ${heading}\n`;
  if (body) noteText += `\n${body}\n`;

  for (const rel of input.relationships ?? []) {
    const field = normalizeRelationshipFieldInput(rel.field);
    const target = rel.target.trim();
    if (!field || !target) continue;
    if (!isValidRelationshipField(field)) {
      throw new Error(`Invalid relationship field “${rel.field}”.`);
    }
    noteText = addRelationshipToFrontmatter(noteText, field, target, {
      fromPath: unique.path,
      resolve,
    });
  }

  return { path: unique.path, text: noteText, deduplicated: unique.deduplicated };
}
