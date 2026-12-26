import type { VaultFile } from './api';
import { calendarDayStart, calendarInstant, offsetMsInZone, systemCalendarZone } from './calendarZone';
import {
  noteExcerpt,
  parseCapturesSection,
  parseIsoTimestamp,
  type ActivityDetail,
  type ActivityItem,
  type TimeProvenance,
} from './dailyActivity';
import { day, formatDate } from './dates';
import { frontmatterHeader, parseNote } from './frontmatter';
import {
  allLibraryEntries,
  isScalarMirroredByLogs,
  kindOfPath,
  kindSpec,
  readEntry,
  type LibraryActivityVerb,
  type MediaEntry,
  type MediaKind,
} from './library';
import { findWikilinks, linkResolver, markdownLinkTarget, noteFolder, noteTitle } from './links';
import type { Period } from './periodic';
import { getFilesDelta, getTextMapDelta } from './vaultDelta';

/** Minimum un-frontmattered file-birth notes within BULK_BURST_WINDOW_MS to auto-collapse as a bulk sync/clone. */
export const BULK_BURST_MIN_COUNT = 25;
/** Sliding window duration (2 minutes) for bulk-clone birth-time collision detection. */
export const BULK_BURST_WINDOW_MS = 120_000;
/** Minimum difference between modified and created to rescue an older mtime (e.g. cp -p / rsync -t). */
export const OLDER_MTIME_TOLERANCE_MS = 2_000;
/** Bounded LRU capacity for lazy per-day showcase hydration. */
export const HYDRATION_LRU_LIMIT = 32;

export type CreationProvenance =
  | 'frontmatter'
  | 'frontmatter-date'
  | 'file-mtime-older'
  | 'file-birth'
  | 'file-mtime-fallback'
  | 'date-only';

export interface DayBucketSummary {
  readonly dateIso: string;
  /** Visible creations on this day (notes + library + captures; excludes bulk-imported notes). */
  readonly total: number;
  /** Non-bulk ordinary notes created on this day. */
  readonly notes: number;
  /** Library entries logged or added on this day. */
  readonly library: number;
  /** Captures parsed from this day's Daily Note `### Captures` section. */
  readonly captures: number;
  /** Un-frontmattered file-birth notes auto-collapsed behind a quiet disclosure. */
  readonly bulkImportedNotes: number;
  /** Whether a recognized Daily Note exists for this day. */
  readonly hasDailyNote: boolean;
}

export interface DayCreationNoteItem {
  readonly id: string;
  readonly path: string;
  readonly title: string;
  readonly folder?: string;
  readonly timestamp?: number;
  readonly isoTimestamp?: string;
  readonly clock?: string;
  readonly provenance: CreationProvenance;
  readonly provenanceLabel: string;
  readonly excerpt?: string;
  readonly wordCount: number;
  readonly tags: readonly string[];
  /** First resolved vault image embed in the note body, if any. */
  readonly featuredImage?: string;
  readonly bulkImported: boolean;
}

export interface DayCreationLibraryItem {
  readonly id: string;
  readonly path: string;
  readonly title: string;
  readonly kind: MediaKind;
  readonly verb: LibraryActivityVerb | 'Added';
  readonly alsoVerbs?: readonly ('Added')[];
  readonly maker?: string;
  readonly year?: string;
  readonly rating?: number;
  readonly genres?: readonly string[];
  readonly cover?: string;
  readonly timestamp?: number;
  readonly isoTimestamp?: string;
  readonly clock?: string;
  readonly provenance: TimeProvenance;
  readonly provenanceLabel: string;
  readonly libraryAction: 'logged' | 'added';
}

export interface HydratedDayCreations {
  readonly dateIso: string;
  readonly timeZone: string;
  readonly summary: DayBucketSummary;
  readonly dailyNotePath?: string;
  /** Visible created notes (excludes bulk-imported bursts). */
  readonly notes: readonly DayCreationNoteItem[];
  /** Auto-collapsed bulk-imported notes (file-birth burst >= 25 in 120s). */
  readonly bulkImportedNotes: readonly DayCreationNoteItem[];
  /** Library items logged or added on this day (all 5 kinds). */
  readonly library: readonly DayCreationLibraryItem[];
  /** Daily Note `### Captures` items for this day. */
  readonly captures: readonly ActivityItem[];
  /** Combined ActivityItem representation (visible items only) for `daySummary()` parity. */
  readonly activityItems: readonly ActivityItem[];
}

export interface DayCreationsInput {
  readonly files: readonly VaultFile[];
  readonly texts: ReadonlyMap<string, string>;
  readonly periodicByPath?: ReadonlyMap<string, { period: Period; date: Date }>;
  readonly periodicIndex?: ReadonlyMap<string, string>;
  readonly library?: ReadonlyMap<MediaKind, MediaEntry[]>;
  readonly libraryEnabled?: boolean;
  readonly isExcluded?: (path: string) => boolean;
  readonly resolveLink?: (target: string, fromPath: string) => VaultFile | undefined;
  readonly timeZone?: string;
}

export interface DayCreationsSnapshot {
  readonly timeZone: string;
  /** Sorted ascending YYYY-MM-DD keys with visible creations (`total > 0`). */
  readonly activeDays: readonly string[];
  readonly getSummary: (dayIso: string) => DayBucketSummary | undefined;
  readonly getAdjacentActiveDay: (dayIso: string, dir: -1 | 1) => string | undefined;
  readonly hydrateDayCreations: (dayIso: string) => HydratedDayCreations;
}

const pad2 = (value: number) => (value < 10 ? `0${value}` : `${value}`);
const pad4 = (value: number) => String(value).padStart(4, '0');

function epochToCivil(epochMs: number, zone: string): { dayIso: string; clock: string } {
  const shifted = new Date(epochMs + offsetMsInZone(epochMs, zone));
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const date = shifted.getUTCDate();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  return {
    dayIso: `${pad4(year)}-${pad2(month)}-${pad2(date)}`,
    clock: `${pad2(hour)}:${pad2(minute)}`,
  };
}

const EXPLICIT_CREATION_KEYS = ['createdAt', 'created_at', 'created', 'creation_date', 'date_created'] as const;
const FM_EXPLICIT_HINT = /^[ \t]*(?:created(?:at|_at)?|creation_date|date_created)[ \t]*:/im;
const FM_ANY_CREATION_HINT = /^[ \t]*(?:created(?:at|_at)?|creation_date|date_created|date)[ \t]*:/im;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?$/;
const CAPTURES_HEADING_HINT = /^###[ \t]+captures\b/im;

function isValidCivilDate(year: number, month: number, date: number): boolean {
  if (month < 1 || month > 12 || date < 1 || date > 31) return false;
  const candidate = day(year, month - 1, date);
  return candidate.getFullYear() === year && candidate.getMonth() === month - 1 && candidate.getDate() === date;
}

interface ParsedCreationValue {
  readonly dayIso: string;
  readonly timestamp?: number;
  readonly iso?: string;
  readonly clock?: string;
  readonly hasClock: boolean;
}

const OFFSET_ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,6})?)?([+-]\d{2}:\d{2}|Z)$/;

export function parseFrontmatterCreationValue(value: unknown, zone: string): ParsedCreationValue | undefined {
  if (value instanceof Date) {
    const ms = value.getTime();
    if (!Number.isFinite(ms)) return undefined;
    const civil = epochToCivil(ms, zone);
    return {
      dayIso: civil.dayIso,
      timestamp: ms,
      iso: value.toISOString(),
      clock: civil.clock,
      hasClock: true,
    };
  }
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;

  // 1. ISO timestamp with explicit offset or Z
  const isoMatch = OFFSET_ISO.exec(trimmed);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    const hour = Number(isoMatch[4]);
    const minute = Number(isoMatch[5]);
    const second = isoMatch[6] ? Number(isoMatch[6]) : 0;
    const tz = isoMatch[7]!;
    if (!isValidCivilDate(y, m, d) || hour > 23 || minute > 59 || second > 59) return undefined;
    if (tz !== 'Z') {
      const offH = Number(tz.slice(1, 3));
      const offM = Number(tz.slice(4, 6));
      if (offH > 23 || offM > 59) return undefined;
    }
    const epochMs = Date.parse(trimmed);
    if (Number.isFinite(epochMs)) {
      if (tz === 'Z') {
        const civil = epochToCivil(epochMs, zone);
        return {
          dayIso: civil.dayIso,
          timestamp: epochMs,
          iso: trimmed,
          clock: civil.clock,
          hasClock: true,
        };
      }
      return {
        dayIso: `${isoMatch[1]!}-${isoMatch[2]!}-${isoMatch[3]!}`,
        timestamp: epochMs,
        iso: trimmed,
        clock: `${isoMatch[4]!}:${isoMatch[5]!}`,
        hasClock: true,
      };
    }
  }

  // 2. Local datetime without offset: YYYY-MM-DD HH:mm(:ss) or YYYY-MM-DDTHH:mm(:ss)
  const localMatch = LOCAL_DATE_TIME.exec(trimmed);
  if (localMatch) {
    const y = Number(localMatch[1]);
    const m = Number(localMatch[2]);
    const d = Number(localMatch[3]);
    const hour = Number(localMatch[4]);
    const minute = Number(localMatch[5]);
    const second = localMatch[6] ? Number(localMatch[6]) : 0;
    if (!isValidCivilDate(y, m, d) || hour > 23 || minute > 59 || second > 59) return undefined;
    const baseDate = day(y, m - 1, d);
    let epochMs: number;
    try {
      epochMs = calendarInstant(baseDate, hour * 60 + minute, zone) + second * 1000;
    } catch {
      // Spring-forward nonexistent wall minute: fall back to civil day start + offset.
      epochMs = calendarDayStart(baseDate, zone) + (hour * 60 + minute) * 60_000 + second * 1000;
    }
    return {
      dayIso: `${localMatch[1]!}-${localMatch[2]!}-${localMatch[3]!}`,
      timestamp: epochMs,
      iso: trimmed,
      clock: `${localMatch[4]!}:${localMatch[5]!}`,
      hasClock: true,
    };
  }

  // 3. Date-only YYYY-MM-DD (never synthesize a fake 00:00 clock)
  const dateMatch = DATE_ONLY.exec(trimmed);
  if (dateMatch) {
    const y = Number(dateMatch[1]);
    const m = Number(dateMatch[2]);
    const d = Number(dateMatch[3]);
    if (!isValidCivilDate(y, m, d)) return undefined;
    return {
      dayIso: trimmed,
      hasClock: false,
    };
  }

  return undefined;
}

interface NoteCreationFact {
  readonly dayIso: string;
  readonly timestamp?: number;
  readonly iso?: string;
  readonly clock?: string;
  readonly provenance: CreationProvenance;
  readonly provenanceLabel: string;
  /** Eligible for sliding-window bulk-clone burst detection (un-frontmattered file-birth with |mtime - created| < 120s). */
  readonly burstCandidate: boolean;
  readonly burstTimestamp?: number;
  readonly burstBucket?: number;
}

/**
 * Canonical provenance hierarchy for a note's creation date:
 * 1. Explicit frontmatter (`createdAt`, `created_at`, `created`, `creation_date`, `date_created`)
 * 2. Non-periodic & non-library frontmatter `date`
 * 3. Older-`mtime` rescue (`file.modified < file.created - 2000`, e.g. `cp -p` / `rsync -t`)
 * 4. APFS `file.created` (`file-birth`)
 * 5. `file.modified` fallback when `file.created` is unavailable
 */
function resolveNoteCreation(
  file: VaultFile,
  noteText: string | undefined,
  zone: string,
  isPeriodic: boolean,
  isLibrary: boolean,
): NoteCreationFact | undefined {
  if (noteText !== undefined) {
    const fm = frontmatterHeader(noteText);
    const hint = isPeriodic || isLibrary ? FM_EXPLICIT_HINT : FM_ANY_CREATION_HINT;
    if (fm && hint.test(fm.header)) {
      const { properties, error } = parseNote(noteText);
      if (!error) {
        const keys = Object.keys(properties);
        // Priority 1: Explicit creation keys
        for (const wanted of EXPLICIT_CREATION_KEYS) {
          const wantedLower = wanted.toLowerCase();
          const matchKey = keys.find((candidate) => candidate.toLowerCase() === wantedLower);
          if (!matchKey) continue;
          const parsed = parseFrontmatterCreationValue(properties[matchKey], zone);
          if (!parsed) continue;
          return {
            dayIso: parsed.dayIso,
            ...(parsed.timestamp !== undefined ? { timestamp: parsed.timestamp } : {}),
            ...(parsed.iso !== undefined ? { iso: parsed.iso } : {}),
            ...(parsed.clock !== undefined ? { clock: parsed.clock } : {}),
            provenance: parsed.hasClock ? 'frontmatter' : 'date-only',
            provenanceLabel: parsed.hasClock
              ? `Note property (${matchKey})`
              : `Note property (${matchKey}, time not recorded)`,
            burstCandidate: false,
          };
        }

        // Priority 2: Non-periodic & non-library frontmatter `date`
        if (!isPeriodic && !isLibrary) {
          const dateKey = keys.find((candidate) => candidate.toLowerCase() === 'date');
          if (dateKey) {
            const parsed = parseFrontmatterCreationValue(properties[dateKey], zone);
            if (parsed) {
              return {
                dayIso: parsed.dayIso,
                ...(parsed.timestamp !== undefined ? { timestamp: parsed.timestamp } : {}),
                ...(parsed.iso !== undefined ? { iso: parsed.iso } : {}),
                ...(parsed.clock !== undefined ? { clock: parsed.clock } : {}),
                provenance: parsed.hasClock ? 'frontmatter-date' : 'date-only',
                provenanceLabel: parsed.hasClock
                  ? `Note property (${dateKey})`
                  : `Note property (${dateKey}, time not recorded)`,
                burstCandidate: false,
              };
            }
          }
        }
      }
    }
  }

  const hasCreated = file.created !== undefined && Number.isFinite(file.created);
  const hasModified = file.modified !== undefined && Number.isFinite(file.modified);

  // Priority 3: Older-mtime rescue (cp -p / rsync -t / archive extraction)
  if (hasCreated && hasModified && file.modified! < file.created! - OLDER_MTIME_TOLERANCE_MS) {
    const ms = file.modified!;
    const civil = epochToCivil(ms, zone);
    return {
      dayIso: civil.dayIso,
      timestamp: ms,
      iso: new Date(ms).toISOString(),
      clock: civil.clock,
      provenance: 'file-mtime-older',
      provenanceLabel: 'File modified (preserved older timestamp)',
      burstCandidate: false,
    };
  }

  // Priority 4: APFS / filesystem birth time
  if (hasCreated) {
    const ms = file.created!;
    const civil = epochToCivil(ms, zone);
    const burstCandidate = hasModified && Math.abs(file.modified! - ms) < BULK_BURST_WINDOW_MS;
    return {
      dayIso: civil.dayIso,
      timestamp: ms,
      iso: new Date(ms).toISOString(),
      clock: civil.clock,
      provenance: 'file-birth',
      provenanceLabel: 'File created',
      burstCandidate,
      ...(burstCandidate ? { burstTimestamp: ms, burstBucket: Math.floor(ms / BULK_BURST_WINDOW_MS) } : {}),
    };
  }

  // Priority 5: Filesystem mtime fallback when birth time is unavailable
  if (hasModified) {
    const ms = file.modified!;
    const civil = epochToCivil(ms, zone);
    return {
      dayIso: civil.dayIso,
      timestamp: ms,
      iso: new Date(ms).toISOString(),
      clock: civil.clock,
      provenance: 'file-mtime-fallback',
      provenanceLabel: 'File modified',
      burstCandidate: false,
    };
  }

  return undefined;
}

/** Strips fenced code blocks, inline code, and HTML comments for safe body inspection. */
function maskCodeAndComments(body: string): string {
  return body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/^(`{3,}|~{3,})[\s\S]*?^\1[ \t]*$/gm, ' ')
    .replace(/`[^`\n]+`/g, ' ');
}

const MARKDOWN_IMAGE = /!\[[^\]]*\]\(([^)\s]+)(?:\s+(?:"[^"]*"|'[^']*'))?\)/g;

/**
 * Extracts the first resolved local vault image embed (`![[img.jpg]]` or `![](img.png)`)
 * from a note's Markdown body, ignoring code blocks, comments, and excluded paths.
 */
export function extractFeaturedImage(
  noteText: string | undefined,
  notePath: string,
  resolveLink: (target: string, fromPath: string) => VaultFile | undefined,
  isExcluded?: (path: string) => boolean,
): string | undefined {
  if (!noteText) return undefined;
  const fm = frontmatterHeader(noteText);
  const rawBody = fm ? noteText.slice(fm.bodyStart) : noteText;
  if (!rawBody.includes('!')) return undefined;
  const body = maskCodeAndComments(rawBody);

  let bestIndex = Number.POSITIVE_INFINITY;
  let bestPath: string | undefined;

  for (const link of findWikilinks(body)) {
    if (!link.embed || link.index >= bestIndex) continue;
    const resolved = resolveLink(link.target, notePath);
    if (resolved && resolved.kind === 'image' && !isExcluded?.(resolved.path)) {
      bestIndex = link.index;
      bestPath = resolved.path;
    }
  }

  MARKDOWN_IMAGE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MARKDOWN_IMAGE.exec(body)) !== null) {
    if (match.index >= bestIndex) break;
    const localTarget = markdownLinkTarget(match[1], notePath);
    if (!localTarget) continue;
    const resolved = resolveLink(localTarget, notePath);
    if (resolved && resolved.kind === 'image' && !isExcluded?.(resolved.path)) {
      bestPath = resolved.path;
      break;
    }
  }

  return bestPath;
}

/** Extracts deduplicated frontmatter and inline `#tags` from a note (up to `maxTags`). */
export function extractNoteTags(noteText: string | undefined, maxTags = 4): string[] {
  if (!noteText) return [];
  const tags: string[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    const cleaned = raw.trim().replace(/^#+/, '');
    if (!cleaned || tags.length >= maxTags) return;
    const lower = cleaned.toLowerCase();
    if (seen.has(lower)) return;
    seen.add(lower);
    tags.push(cleaned);
  };

  const fm = frontmatterHeader(noteText);
  if (fm && /^[ \t]*tags?[ \t]*:/im.test(fm.header)) {
    const { properties, error } = parseNote(noteText);
    if (!error) {
      for (const key of Object.keys(properties)) {
        const lower = key.toLowerCase();
        if (lower !== 'tags' && lower !== 'tag') continue;
        const val = properties[key];
        if (typeof val === 'string') {
          for (const part of val.split(/[,\s]+/)) push(part);
        } else if (Array.isArray(val)) {
          for (const item of val) {
            if (typeof item === 'string') push(item);
          }
        }
      }
    }
  }

  if (tags.length < maxTags) {
    const rawBody = fm ? noteText.slice(fm.bodyStart) : noteText;
    if (rawBody.includes('#')) {
      const cleanedBody = maskCodeAndComments(rawBody).replace(/https?:\/\/\S+/gi, ' ');
      for (const match of cleanedBody.matchAll(/(?:^|\s)#([\p{L}_][\p{L}\p{N}_/-]*)/gu)) {
        push(match[1]!);
        if (tags.length >= maxTags) break;
      }
    }
  }

  return tags;
}

function libraryDateVerb(kind: MediaKind): LibraryActivityVerb {
  return kindSpec(kind).dateLabel as LibraryActivityVerb;
}

function buildLibraryItemsByDay(
  entry: MediaEntry,
  file: VaultFile | undefined,
  zone: string,
  isExcluded?: (path: string) => boolean,
): Map<string, DayCreationLibraryItem[]> {
  const byDay = new Map<string, DayCreationLibraryItem[]>();
  const cover = entry.cover && !isExcluded?.(entry.cover) ? entry.cover : undefined;

  // 1. Determine Library addition day & clock (addedAt -> older-mtime rescue -> file.created)
  let added: { dayIso: string; timestamp: number; iso: string; clock: string; provenance: TimeProvenance; label: string } | undefined;
  if (entry.addedAt) {
    const parsed = parseIsoTimestamp(entry.addedAt, zone);
    if (parsed) {
      added = {
        dayIso: parsed.day,
        timestamp: parsed.epochMs,
        iso: parsed.iso,
        clock: parsed.clock,
        provenance: 'added-at',
        label: 'Added to Library',
      };
    }
  } else if (file?.created !== undefined && Number.isFinite(file.created)) {
    const useOlderMtime =
      file.modified !== undefined &&
      Number.isFinite(file.modified) &&
      file.modified < file.created - OLDER_MTIME_TOLERANCE_MS;
    const ms = useOlderMtime ? file.modified! : file.created;
    const civil = epochToCivil(ms, zone);
    added = {
      dayIso: civil.dayIso,
      timestamp: ms,
      iso: new Date(ms).toISOString(),
      clock: civil.clock,
      provenance: 'file-birth',
      label: 'Library note created',
    };
  }

  const consumptionByDay = new Map<string, DayCreationLibraryItem[]>();
  const loggedVerbsByDay = new Map<string, Set<LibraryActivityVerb>>();

  const addConsumption = (dayIso: string, item: DayCreationLibraryItem) => {
    let list = consumptionByDay.get(dayIso);
    if (!list) {
      list = [];
      consumptionByDay.set(dayIso, list);
    }
    list.push(item);
  };

  // 2. Explicit ### Activity logs
  const logs = entry.activity ?? [];
  for (let idx = 0; idx < logs.length; idx += 1) {
    const log = logs[idx]!;
    const parsedTs = log.at ? parseIsoTimestamp(log.at, zone) : undefined;
    const dayIso = parsedTs ? parsedTs.day : log.date;
    if (!dayIso || !DATE_ONLY.test(dayIso)) continue;
    let verbs = loggedVerbsByDay.get(dayIso);
    if (!verbs) {
      verbs = new Set();
      loggedVerbsByDay.set(dayIso, verbs);
    }
    verbs.add(log.verb);

    addConsumption(dayIso, {
      id: log.blockId ? `library:${entry.path}:log:${log.blockId}` : `library:${entry.path}:log:${dayIso}:${idx}`,
      path: entry.path,
      title: entry.title,
      kind: entry.kind,
      verb: log.verb,
      ...(entry.maker ? { maker: entry.maker } : {}),
      ...(entry.year !== undefined ? { year: entry.year } : {}),
      ...(entry.rating !== undefined ? { rating: entry.rating } : {}),
      ...(entry.genres?.length ? { genres: entry.genres } : {}),
      ...(cover ? { cover } : {}),
      ...(parsedTs ? { timestamp: parsedTs.epochMs, isoTimestamp: parsedTs.iso, clock: parsedTs.clock } : {}),
      provenance: parsedTs ? 'activity-log' : 'date-only',
      provenanceLabel: parsedTs ? `Logged at ${parsedTs.clock}` : 'Logged in Library (time not recorded)',
      libraryAction: 'logged',
    });
  }

  // 3. Scalar consumption date (`listened` / `Watched` / `Finshed` / `Finished`)
  if (entry.date) {
    const verb = libraryDateVerb(entry.kind);
    const parsedTs = parseIsoTimestamp(entry.date, zone);
    const dayIso = parsedTs ? parsedTs.day : (DATE_ONLY.test(entry.date.trim()) ? entry.date.trim() : undefined);
    if (dayIso && !loggedVerbsByDay.get(dayIso)?.has(verb) && !isScalarMirroredByLogs(entry.activity, verb, dayIso, zone)) {
      addConsumption(dayIso, {
        id: `library:${entry.path}:${verb.toLowerCase()}:${dayIso}`,
        path: entry.path,
        title: entry.title,
        kind: entry.kind,
        verb,
        ...(entry.maker ? { maker: entry.maker } : {}),
        ...(entry.year !== undefined ? { year: entry.year } : {}),
        ...(entry.rating !== undefined ? { rating: entry.rating } : {}),
        ...(entry.genres?.length ? { genres: entry.genres } : {}),
        ...(cover ? { cover } : {}),
        ...(parsedTs ? { timestamp: parsedTs.epochMs, isoTimestamp: parsedTs.iso, clock: parsedTs.clock } : {}),
        provenance: parsedTs ? 'frontmatter' : 'date-only',
        provenanceLabel: parsedTs ? `${verb} at ${parsedTs.clock}` : `${verb} date (time not recorded)`,
        libraryAction: 'logged',
      });
    }
  }

  // 4. Scalar Started date (e.g. books)
  if (entry.started) {
    const parsedTs = parseIsoTimestamp(entry.started, zone);
    const dayIso = parsedTs ? parsedTs.day : (DATE_ONLY.test(entry.started.trim()) ? entry.started.trim() : undefined);
    if (dayIso && !loggedVerbsByDay.get(dayIso)?.has('Started') && !isScalarMirroredByLogs(entry.activity, 'Started', dayIso, zone)) {
      addConsumption(dayIso, {
        id: `library:${entry.path}:started:${dayIso}`,
        path: entry.path,
        title: entry.title,
        kind: entry.kind,
        verb: 'Started',
        ...(entry.maker ? { maker: entry.maker } : {}),
        ...(entry.year !== undefined ? { year: entry.year } : {}),
        ...(entry.rating !== undefined ? { rating: entry.rating } : {}),
        ...(entry.genres?.length ? { genres: entry.genres } : {}),
        ...(cover ? { cover } : {}),
        ...(parsedTs ? { timestamp: parsedTs.epochMs, isoTimestamp: parsedTs.iso, clock: parsedTs.clock } : {}),
        provenance: parsedTs ? 'frontmatter' : 'date-only',
        provenanceLabel: parsedTs ? `Started at ${parsedTs.clock}` : 'Started date (time not recorded)',
        libraryAction: 'logged',
      });
    }
  }

  // 5. Merge same-day Added into consumption without copying Added's clock onto untimed consumption
  let addedMerged = false;
  for (const [dayIso, rows] of consumptionByDay) {
    if (added && added.dayIso === dayIso && rows.length > 0) {
      addedMerged = true;
      const first = rows[0]!;
      byDay.set(dayIso, [{ ...first, alsoVerbs: ['Added'] }, ...rows.slice(1)]);
    } else {
      byDay.set(dayIso, rows);
    }
  }

  if (added && !addedMerged) {
    byDay.set(added.dayIso, [
      {
        id: `library:${entry.path}:added`,
        path: entry.path,
        title: entry.title,
        kind: entry.kind,
        verb: 'Added',
        ...(entry.maker ? { maker: entry.maker } : {}),
        ...(entry.year !== undefined ? { year: entry.year } : {}),
        ...(entry.rating !== undefined ? { rating: entry.rating } : {}),
        ...(entry.genres?.length ? { genres: entry.genres } : {}),
        ...(cover ? { cover } : {}),
        timestamp: added.timestamp,
        isoTimestamp: added.iso,
        clock: added.clock,
        provenance: added.provenance,
        provenanceLabel: added.label,
        libraryAction: 'added',
      },
    ]);
  }

  return byDay;
}

function emptySummary(dateIso: string, hasDailyNote = false): DayBucketSummary {
  return {
    dateIso,
    total: 0,
    notes: 0,
    library: 0,
    captures: 0,
    bulkImportedNotes: 0,
    hasDailyNote,
  };
}

function binarySearchAdjacent(sorted: readonly string[], dayIso: string, dir: -1 | 1): string | undefined {
  const len = sorted.length;
  if (len === 0) return undefined;
  let lo = 0;
  let hi = len;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! < dayIso) lo = mid + 1;
    else hi = mid;
  }
  if (dir === -1) {
    return lo > 0 ? sorted[lo - 1] : undefined;
  }
  if (lo < len && sorted[lo] === dayIso) {
    return lo + 1 < len ? sorted[lo + 1] : undefined;
  }
  return lo < len ? sorted[lo] : undefined;
}

interface CachedNoteRecord {
  text: string | undefined;
  created: number | undefined;
  modified: number | undefined;
  isPeriodic: boolean;
  isDaily: boolean;
  isLibrary: boolean;
  excluded: boolean;
  fact: NoteCreationFact | undefined;
  bulkImported: boolean;
}

interface CachedDailyCaptureRecord {
  text: string | undefined;
  dayIso: string;
  count: number;
  items: ActivityItem[];
}

interface CachedLibraryRecord {
  entry: MediaEntry;
  created: number | undefined;
  modified: number | undefined;
  byDay: Map<string, DayCreationLibraryItem[]>;
}

interface HydratedCacheEntry {
  readonly gen: number;
  readonly imagesGen: number;
  readonly data: HydratedDayCreations;
}

function noteItemToActivity(item: DayCreationNoteItem, order: number): ActivityItem {
  const details: ActivityDetail[] = [
    { label: 'Source', value: item.clock ? `${item.provenanceLabel} · ${item.clock}` : item.provenanceLabel },
    { label: 'Location', value: item.path },
  ];
  if (item.wordCount) details.push({ label: 'Words', value: String(item.wordCount) });
  const activityProvenance: TimeProvenance =
    item.provenance === 'frontmatter' || item.provenance === 'frontmatter-date'
      ? 'frontmatter'
      : item.provenance === 'date-only'
        ? 'date-only'
        : 'file-birth';
  return {
    id: item.id,
    category: 'note',
    verb: 'Created',
    title: item.title,
    ...(item.folder ? { subtitle: item.folder } : {}),
    path: item.path,
    fileKind: 'note',
    ...(item.timestamp !== undefined ? { timestamp: item.timestamp } : {}),
    ...(item.isoTimestamp !== undefined ? { isoTimestamp: item.isoTimestamp } : {}),
    ...(item.clock !== undefined ? { clock: item.clock } : {}),
    provenance: activityProvenance,
    provenanceLabel: item.provenanceLabel,
    ...(item.excerpt ? { excerpt: item.excerpt } : {}),
    wordCount: item.wordCount,
    ...(item.tags.length ? { tags: [...item.tags] } : {}),
    details,
    order,
  };
}

function libraryItemToActivity(item: DayCreationLibraryItem, order: number): ActivityItem {
  const details: ActivityDetail[] = [
    { label: 'Source', value: item.provenanceLabel },
    { label: 'Location', value: item.path },
  ];
  if (item.maker) details.push({ label: kindSpec(item.kind).makerLabel, value: item.maker });
  if (item.rating !== undefined) details.push({ label: 'Rating', value: `${item.rating}/100` });
  return {
    id: item.id,
    category: 'library',
    verb: item.verb,
    ...(item.alsoVerbs?.length ? { alsoVerbs: [...item.alsoVerbs] } : {}),
    title: item.title,
    ...(item.maker ? { subtitle: item.maker } : {}),
    path: item.path,
    ...(item.cover ? { cover: item.cover } : {}),
    mediaKind: item.kind,
    fileKind: 'note',
    ...(item.timestamp !== undefined ? { timestamp: item.timestamp } : {}),
    ...(item.isoTimestamp !== undefined ? { isoTimestamp: item.isoTimestamp } : {}),
    ...(item.clock !== undefined ? { clock: item.clock } : {}),
    provenance: item.provenance,
    provenanceLabel: item.provenanceLabel,
    libraryAction: item.libraryAction,
    details,
    order,
  };
}

/**
 * Incremental O(1)-delta day creations index:
 * - Tier 1 maintains a per-path cache, sliding 120s bulk-clone burst detector, and
 *   per-day summary buckets (`getSummary`, `getAdjacentActiveDay`) in O(1) lookup time.
 * - Tier 2 (`hydrateDayCreations`) lazily extracts note excerpts, word counts, tags,
 *   and featured vault images only for the hovered or opened day, cached in a 32-day LRU.
 */
export function createDayCreationsIndex() {
  let prevZone: string | undefined;
  let prevLibraryEnabled: boolean | undefined;
  let prevIsExcluded: ((path: string) => boolean) | undefined;
  let prevFiles: readonly VaultFile[] | undefined;
  let prevTexts: ReadonlyMap<string, string> | undefined;
  let prevPeriodicByPath: ReadonlyMap<string, { period: Period; date: Date }> | undefined;
  let prevPeriodicIndex: ReadonlyMap<string, string> | undefined;
  let prevLibraryInput: ReadonlyMap<MediaKind, MediaEntry[]> | undefined;
  let prevResolveLink: ((target: string, fromPath: string) => VaultFile | undefined) | undefined;

  let activeFiles: readonly VaultFile[] = [];
  let activeTexts: ReadonlyMap<string, string> = new Map();
  let activeResolveLink: (target: string, fromPath: string) => VaultFile | undefined = () => undefined;
  let activeIsExcluded: ((path: string) => boolean) | undefined;
  let activeZone = 'UTC';

  let prevImages = new Set<string>();
  let imagesGen = 0;

  const perNote = new Map<string, CachedNoteRecord>();
  const perDailyCaptures = new Map<string, CachedDailyCaptureRecord>();
  const perLibrary = new Map<string, CachedLibraryRecord>();
  const fallbackLibPerPath = new Map<string, { text: string; entry: MediaEntry | undefined }>();
  const fileByPath = new Map<string, VaultFile>();
  const fileIndexByPath = new Map<string, number>();
  const dailyPathToDay = new Map<string, string>();
  const libraryPathSet = new Set<string>();

  const dayNotes = new Map<string, Set<string>>();
  const dayBulkCount = new Map<string, number>();
  const dayLibrary = new Map<string, Map<string, DayCreationLibraryItem[]>>();
  const dayCaptures = new Map<string, CachedDailyCaptureRecord>();
  const dayDailyPath = new Map<string, string>();
  const dayGenerations = new Map<string, number>();
  const daySummaries = new Map<string, DayBucketSummary>();
  const burstBuckets = new Map<number, Set<string>>();
  const hydratedCache = new Map<string, HydratedCacheEntry>();

  let sortedActiveDays: string[] = [];
  let activeDaysDirty = true;
  let currentSnapshot: DayCreationsSnapshot | undefined;

  function bumpDay(dayIso: string, dirtyDays: Set<string>): void {
    dirtyDays.add(dayIso);
    dayGenerations.set(dayIso, (dayGenerations.get(dayIso) ?? 0) + 1);
    hydratedCache.delete(dayIso);
  }

  function addNoteToDay(dayIso: string, path: string, bulk: boolean, dirtyDays: Set<string>): void {
    let set = dayNotes.get(dayIso);
    if (!set) {
      set = new Set();
      dayNotes.set(dayIso, set);
    }
    set.add(path);
    if (bulk) dayBulkCount.set(dayIso, (dayBulkCount.get(dayIso) ?? 0) + 1);
    bumpDay(dayIso, dirtyDays);
  }

  function removeNoteFromDay(dayIso: string, path: string, bulk: boolean, dirtyDays: Set<string>): void {
    const set = dayNotes.get(dayIso);
    if (set) {
      set.delete(path);
      if (set.size === 0) dayNotes.delete(dayIso);
    }
    if (bulk) {
      const next = (dayBulkCount.get(dayIso) ?? 0) - 1;
      if (next <= 0) dayBulkCount.delete(dayIso);
      else dayBulkCount.set(dayIso, next);
    }
    bumpDay(dayIso, dirtyDays);
  }

  function addBurstCandidate(bucket: number, path: string, dirtyBurstBuckets: Set<number>): void {
    let set = burstBuckets.get(bucket);
    if (!set) {
      set = new Set();
      burstBuckets.set(bucket, set);
    }
    set.add(path);
    dirtyBurstBuckets.add(bucket);
  }

  function removeBurstCandidate(bucket: number, path: string, dirtyBurstBuckets: Set<number>): void {
    const set = burstBuckets.get(bucket);
    if (set) {
      set.delete(path);
      if (set.size === 0) burstBuckets.delete(bucket);
    }
    dirtyBurstBuckets.add(bucket);
  }

  /**
   * Re-evaluates sliding 120s bulk-clone burst membership ONLY for contiguous runs of
   * 2-minute buckets touched by changed notes. O(1) when no bucket neighborhood reaches 25.
   */
  function reconcileBurstBuckets(dirtyBurstBuckets: Set<number>, dirtyDays: Set<string>): void {
    if (dirtyBurstBuckets.size === 0) return;

    const visited = new Set<number>();
    for (const seed of dirtyBurstBuckets) {
      if (visited.has(seed)) continue;

      // Expand to contiguous non-empty bucket run including seed's immediate neighbors.
      let left = seed;
      while (burstBuckets.has(left - 1)) left -= 1;
      let right = seed;
      while (burstBuckets.has(right + 1)) right += 1;

      // Quick O(1) short-circuit when total candidates across the run cannot reach threshold.
      let totalInRun = 0;
      for (let b = left; b <= right; b += 1) {
        visited.add(b);
        totalInRun += burstBuckets.get(b)?.size ?? 0;
      }

      if (totalInRun < BULK_BURST_MIN_COUNT) {
        // Ensure no note in this run remains marked bulkImported.
        for (let b = left; b <= right; b += 1) {
          const paths = burstBuckets.get(b);
          if (!paths) continue;
          for (const path of paths) {
            const rec = perNote.get(path);
            if (rec && rec.bulkImported && rec.fact) {
              rec.bulkImported = false;
              const next = (dayBulkCount.get(rec.fact.dayIso) ?? 0) - 1;
              if (next <= 0) dayBulkCount.delete(rec.fact.dayIso);
              else dayBulkCount.set(rec.fact.dayIso, next);
              bumpDay(rec.fact.dayIso, dirtyDays);
            }
          }
        }
        continue;
      }

      // Collect candidates in this hot run and run exact 2-pointer sliding 120s window.
      const entries: { path: string; ts: number }[] = [];
      for (let b = left; b <= right; b += 1) {
        const paths = burstBuckets.get(b);
        if (!paths) continue;
        for (const path of paths) {
          const ts = perNote.get(path)?.fact?.burstTimestamp;
          if (ts !== undefined) entries.push({ path, ts });
        }
      }
      entries.sort((a, b) => a.ts - b.ts);

      const inBurst = new Set<string>();
      let winLeft = 0;
      let markedUpTo = -1;
      for (let winRight = 0; winRight < entries.length; winRight += 1) {
        const rightTs = entries[winRight]!.ts;
        while (rightTs - entries[winLeft]!.ts > BULK_BURST_WINDOW_MS) {
          winLeft += 1;
        }
        if (winRight - winLeft + 1 >= BULK_BURST_MIN_COUNT) {
          const startMark = Math.max(winLeft, markedUpTo + 1);
          for (let k = startMark; k <= winRight; k += 1) {
            inBurst.add(entries[k]!.path);
          }
          markedUpTo = winRight;
        }
      }

      for (const { path } of entries) {
        const rec = perNote.get(path);
        if (!rec || !rec.fact) continue;
        const shouldBeBulk = inBurst.has(path);
        if (rec.bulkImported !== shouldBeBulk) {
          rec.bulkImported = shouldBeBulk;
          const prevBulk = dayBulkCount.get(rec.fact.dayIso) ?? 0;
          const nextBulk = prevBulk + (shouldBeBulk ? 1 : -1);
          if (nextBulk <= 0) dayBulkCount.delete(rec.fact.dayIso);
          else dayBulkCount.set(rec.fact.dayIso, nextBulk);
          bumpDay(rec.fact.dayIso, dirtyDays);
        }
      }
    }
  }

  function rebuildDirtySummaries(dirtyDays: Set<string>): void {
    for (const dayIso of dirtyDays) {
      const totalNotesOnDay = dayNotes.get(dayIso)?.size ?? 0;
      const bulkCount = dayBulkCount.get(dayIso) ?? 0;
      const visibleNotes = Math.max(0, totalNotesOnDay - bulkCount);

      let libraryCount = 0;
      const libMap = dayLibrary.get(dayIso);
      if (libMap) {
        for (const items of libMap.values()) libraryCount += items.length;
      }

      const captureCount = dayCaptures.get(dayIso)?.count ?? 0;
      const hasDailyNote = dayDailyPath.has(dayIso);
      const total = visibleNotes + libraryCount + captureCount;

      const prev = daySummaries.get(dayIso);
      const wasActive = (prev?.total ?? 0) > 0;
      const isActive = total > 0;
      if (wasActive !== isActive) activeDaysDirty = true;

      if (total === 0 && bulkCount === 0 && !hasDailyNote) {
        daySummaries.delete(dayIso);
      } else if (
        !prev ||
        prev.total !== total ||
        prev.notes !== visibleNotes ||
        prev.library !== libraryCount ||
        prev.captures !== captureCount ||
        prev.bulkImportedNotes !== bulkCount ||
        prev.hasDailyNote !== hasDailyNote
      ) {
        daySummaries.set(dayIso, {
          dateIso: dayIso,
          total,
          notes: visibleNotes,
          library: libraryCount,
          captures: captureCount,
          bulkImportedNotes: bulkCount,
          hasDailyNote,
        });
      }
    }
  }

  function ensureActiveDays(): readonly string[] {
    if (!activeDaysDirty) return sortedActiveDays;
    const keys: string[] = [];
    for (const [dayIso, summary] of daySummaries) {
      if (summary.total > 0) keys.push(dayIso);
    }
    keys.sort();
    sortedActiveDays = keys;
    activeDaysDirty = false;
    return sortedActiveDays;
  }

  function hydrateDayCreations(dayIso: string): HydratedDayCreations {
    const gen = dayGenerations.get(dayIso) ?? 0;
    const cached = hydratedCache.get(dayIso);
    if (cached && cached.gen === gen && cached.imagesGen === imagesGen) {
      // Touch LRU order
      hydratedCache.delete(dayIso);
      hydratedCache.set(dayIso, cached);
      return cached.data;
    }

    const summary = daySummaries.get(dayIso) ?? emptySummary(dayIso, dayDailyPath.has(dayIso));
    const dailyNotePath = dayDailyPath.get(dayIso);

    // 1. Hydrate notes on this day (separating visible vs. auto-collapsed bulk-imported)
    const notes: DayCreationNoteItem[] = [];
    const bulkImportedNotes: DayCreationNoteItem[] = [];
    const notePaths = dayNotes.get(dayIso);
    if (notePaths) {
      for (const path of notePaths) {
        const rec = perNote.get(path);
        if (!rec || !rec.fact) continue;
        const text = activeTexts.get(path);
        const { excerpt, words } = text !== undefined ? noteExcerpt(text, 220) : { excerpt: undefined, words: 0 };
        const tags = extractNoteTags(text, 4);
        const featuredImage = rec.bulkImported
          ? undefined
          : extractFeaturedImage(text, path, activeResolveLink, activeIsExcluded);
        const folder = noteFolder(path) || undefined;

        const item: DayCreationNoteItem = {
          id: `note:${path}`,
          path,
          title: noteTitle(path),
          ...(folder ? { folder } : {}),
          ...(rec.fact.timestamp !== undefined ? { timestamp: rec.fact.timestamp } : {}),
          ...(rec.fact.iso !== undefined ? { isoTimestamp: rec.fact.iso } : {}),
          ...(rec.fact.clock !== undefined ? { clock: rec.fact.clock } : {}),
          provenance: rec.fact.provenance,
          provenanceLabel: rec.fact.provenanceLabel,
          ...(excerpt ? { excerpt } : {}),
          wordCount: words,
          tags,
          ...(featuredImage ? { featuredImage } : {}),
          bulkImported: rec.bulkImported,
        };

        if (rec.bulkImported) bulkImportedNotes.push(item);
        else notes.push(item);
      }
    }

    const sortNotes = (a: DayCreationNoteItem, b: DayCreationNoteItem) => {
      if (a.timestamp !== undefined && b.timestamp !== undefined) {
        if (a.timestamp !== b.timestamp) return b.timestamp - a.timestamp;
      } else if (a.timestamp !== undefined || b.timestamp !== undefined) {
        return a.timestamp !== undefined ? -1 : 1;
      }
      return a.title.localeCompare(b.title) || a.path.localeCompare(b.path);
    };
    notes.sort(sortNotes);
    bulkImportedNotes.sort((a, b) => a.title.localeCompare(b.title) || a.path.localeCompare(b.path));

    // 2. Hydrate Library entries on this day
    const libraryItems: DayCreationLibraryItem[] = [];
    const libDayMap = dayLibrary.get(dayIso);
    if (libDayMap) {
      for (const rows of libDayMap.values()) {
        for (const row of rows) libraryItems.push(row);
      }
    }
    libraryItems.sort((a, b) => {
      if (a.timestamp !== undefined && b.timestamp !== undefined) {
        if (a.timestamp !== b.timestamp) return b.timestamp - a.timestamp;
      } else if (a.timestamp !== undefined || b.timestamp !== undefined) {
        return a.timestamp !== undefined ? -1 : 1;
      }
      return a.title.localeCompare(b.title) || a.id.localeCompare(b.id);
    });

    // 3. Daily Note ### Captures on this day
    const captureRecord = dayCaptures.get(dayIso);
    const captures: ActivityItem[] = captureRecord ? [...captureRecord.items] : [];
    captures.sort((a, b) => {
      if (a.timestamp !== undefined && b.timestamp !== undefined) {
        if (a.timestamp !== b.timestamp) return b.timestamp - a.timestamp;
      } else if (a.timestamp !== undefined || b.timestamp !== undefined) {
        return a.timestamp !== undefined ? -1 : 1;
      }
      return a.order - b.order || a.title.localeCompare(b.title);
    });

    // 4. Combined visible ActivityItem[] for `daySummary()` parity
    const activityItems: ActivityItem[] = [];
    let order = 0;
    for (const cap of captures) activityItems.push({ ...cap, order: order++ });
    for (const lib of libraryItems) activityItems.push(libraryItemToActivity(lib, order++));
    for (const note of notes) activityItems.push(noteItemToActivity(note, order++));

    const data: HydratedDayCreations = {
      dateIso: dayIso,
      timeZone: activeZone,
      summary,
      ...(dailyNotePath ? { dailyNotePath } : {}),
      notes,
      bulkImportedNotes,
      library: libraryItems,
      captures,
      activityItems,
    };

    if (hydratedCache.size >= HYDRATION_LRU_LIMIT) {
      const oldestKey = hydratedCache.keys().next().value;
      if (oldestKey !== undefined) hydratedCache.delete(oldestKey);
    }
    hydratedCache.set(dayIso, { gen, imagesGen, data });
    return data;
  }

  return (input: DayCreationsInput): DayCreationsSnapshot => {
    const zone = input.timeZone ?? systemCalendarZone();
    const libraryEnabled = input.libraryEnabled !== false;
    const isExcluded = input.isExcluded;
    const files = input.files;
    const texts = input.texts;
    const periodicByPath = input.periodicByPath;
    const periodicIndex = input.periodicIndex;

    const fullReset =
      prevZone !== zone ||
      prevLibraryEnabled !== libraryEnabled ||
      prevIsExcluded !== isExcluded;

    // Fast no-op short-circuit when all references are identical.
    if (
      !fullReset &&
      currentSnapshot &&
      prevFiles === files &&
      prevTexts === texts &&
      prevPeriodicByPath === periodicByPath &&
      prevPeriodicIndex === periodicIndex &&
      prevLibraryInput === input.library &&
      prevResolveLink === input.resolveLink
    ) {
      return currentSnapshot;
    }

    const filesChanged = fullReset || prevFiles !== files;
    const periodicChanged = fullReset || prevPeriodicByPath !== periodicByPath || prevPeriodicIndex !== periodicIndex;
    const filesDelta = !fullReset ? getFilesDelta(prevFiles, files) : null;
    const textDelta = !fullReset ? getTextMapDelta(prevTexts, texts) : null;
    const canFastDelta =
      !fullReset &&
      !periodicChanged &&
      input.library === prevLibraryInput &&
      input.resolveLink === prevResolveLink &&
      filesDelta !== null &&
      !filesDelta.structuralChanged &&
      textDelta !== null;

    if (fullReset) {
      prevZone = zone;
      prevLibraryEnabled = libraryEnabled;
      prevIsExcluded = isExcluded;
      perNote.clear();
      perDailyCaptures.clear();
      perLibrary.clear();
      fallbackLibPerPath.clear();
      fileByPath.clear();
      fileIndexByPath.clear();
      dailyPathToDay.clear();
      libraryPathSet.clear();
      dayNotes.clear();
      dayBulkCount.clear();
      dayLibrary.clear();
      dayCaptures.clear();
      dayDailyPath.clear();
      dayGenerations.clear();
      daySummaries.clear();
      burstBuckets.clear();
      hydratedCache.clear();
      prevImages.clear();
      activeDaysDirty = true;
    }

    activeZone = zone;
    activeFiles = files;
    activeTexts = texts;
    activeIsExcluded = isExcluded;

    // Track image file set changes (for featured image & capture attachment invalidation).
    let imagesChanged = false;
    if (filesChanged && !canFastDelta) {
      const nextImages = new Set<string>();
      for (const file of files) {
        if (file.kind === 'image') nextImages.add(file.path);
      }
      if (!fullReset) {
        imagesChanged = nextImages.size !== prevImages.size;
        if (!imagesChanged) {
          for (const path of nextImages) {
            if (!prevImages.has(path)) {
              imagesChanged = true;
              break;
            }
          }
        }
      }
      prevImages = nextImages;
      if (imagesChanged) {
        imagesGen += 1;
        hydratedCache.clear();
      }
      activeResolveLink = input.resolveLink ?? linkResolver([...files]);
    } else if (input.resolveLink) {
      activeResolveLink = input.resolveLink;
    }

    prevFiles = files;
    prevTexts = texts;
    prevPeriodicByPath = periodicByPath;
    prevPeriodicIndex = periodicIndex;
    prevLibraryInput = input.library;
    prevResolveLink = input.resolveLink;

    const dirtyDays = new Set<string>();
    const dirtyBurstBuckets = new Set<number>();

    const reconcileSingleNote = (file: VaultFile, libraryPaths: ReadonlySet<string>) => {
      const path = file.path;
      const text = texts.get(path);
      const excluded = Boolean(isExcluded?.(path));
      const periodicInfo = periodicByPath?.get(path);
      const isPeriodic = Boolean(periodicInfo);
      const isDaily = periodicInfo?.period === 'day';
      const isLibrary = libraryEnabled && libraryPaths.has(path);
      const isLibraryFolder = libraryEnabled && (isLibrary || Boolean(kindOfPath(path)));

      const cached = perNote.get(path);
      if (
        cached &&
        cached.text === text &&
        cached.created === file.created &&
        cached.modified === file.modified &&
        cached.isPeriodic === isPeriodic &&
        cached.isDaily === isDaily &&
        cached.isLibrary === isLibrary &&
        cached.excluded === excluded
      ) {
        return;
      }

      // Compute updated fact (Daily Notes, excluded files, and recognized Library entries stay out of ordinary notes).
      const nextFact =
        excluded || isDaily || isLibrary
          ? undefined
          : resolveNoteCreation(file, text, zone, isPeriodic, isLibraryFolder);

      // Remove old bucket/burst contributions if day or burst eligibility changed
      const oldFact = cached?.fact;
      const oldBucket = oldFact?.burstBucket;
      const newBucket = nextFact?.burstBucket;
      const factChanged =
        oldFact?.dayIso !== nextFact?.dayIso ||
        oldFact?.timestamp !== nextFact?.timestamp ||
        oldFact?.provenance !== nextFact?.provenance ||
        oldFact?.burstCandidate !== nextFact?.burstCandidate ||
        oldBucket !== newBucket;

      if (cached && oldFact && !factChanged) {
        // Same day & creation metadata — only note prose/tags/images changed.
        cached.text = text;
        cached.created = file.created;
        cached.modified = file.modified;
        cached.isPeriodic = isPeriodic;
        cached.isDaily = isDaily;
        cached.isLibrary = isLibrary;
        cached.excluded = excluded;
        // Invalidate Tier-2 hydration for this day without touching Tier-1 summary counts.
        dayGenerations.set(oldFact.dayIso, (dayGenerations.get(oldFact.dayIso) ?? 0) + 1);
        hydratedCache.delete(oldFact.dayIso);
        return;
      }

      if (cached && oldFact) {
        removeNoteFromDay(oldFact.dayIso, path, cached.bulkImported, dirtyDays);
        if (oldBucket !== undefined) removeBurstCandidate(oldBucket, path, dirtyBurstBuckets);
      }

      const nextRecord: CachedNoteRecord = {
        text,
        created: file.created,
        modified: file.modified,
        isPeriodic,
        isDaily,
        isLibrary,
        excluded,
        fact: nextFact,
        bulkImported: false,
      };
      perNote.set(path, nextRecord);

      if (nextFact) {
        addNoteToDay(nextFact.dayIso, path, false, dirtyDays);
        if (newBucket !== undefined) addBurstCandidate(newBucket, path, dirtyBurstBuckets);
      }
    };

    const reconcileSingleLibraryEntry = (entry: MediaEntry) => {
      const file = fileByPath.get(entry.path);
      const cached = perLibrary.get(entry.path);
      if (
        cached &&
        cached.entry === entry &&
        cached.created === file?.created &&
        cached.modified === file?.modified &&
        !imagesChanged
      ) {
        return;
      }
      if (cached) {
        for (const oldDay of cached.byDay.keys()) {
          const dayMap = dayLibrary.get(oldDay);
          if (dayMap) {
            dayMap.delete(entry.path);
            if (dayMap.size === 0) dayLibrary.delete(oldDay);
          }
          bumpDay(oldDay, dirtyDays);
        }
      }
      const byDay = buildLibraryItemsByDay(entry, file, zone, isExcluded);
      perLibrary.set(entry.path, { entry, created: file?.created, modified: file?.modified, byDay });
      for (const [dayIso, rows] of byDay) {
        let dayMap = dayLibrary.get(dayIso);
        if (!dayMap) {
          dayMap = new Map();
          dayLibrary.set(dayIso, dayMap);
        }
        dayMap.set(entry.path, rows);
        bumpDay(dayIso, dirtyDays);
      }
    };

    if (canFastDelta) {
      for (const path of filesDelta.metaChangedPaths) {
        const idx = fileIndexByPath.get(path);
        if (idx !== undefined) {
          const updated = files[idx]!;
          if (updated.kind === 'note') fileByPath.set(path, updated);
        }
      }
      const touched = new Set<string>();
      for (const path of textDelta.changedPaths) touched.add(path);
      for (const path of textDelta.removedPaths) touched.add(path);
      for (const path of filesDelta.metaChangedPaths) touched.add(path);

      for (const path of touched) {
        // 1. Library O(1) delta (fallback parser when input.library absent, or file meta change on existing library entry)
        if (libraryEnabled) {
          if (!input.library && kindOfPath(path)) {
            const text = texts.get(path);
            if (text === undefined || isExcluded?.(path)) {
              fallbackLibPerPath.delete(path);
              libraryPathSet.delete(path);
              const cachedLib = perLibrary.get(path);
              if (cachedLib) {
                perLibrary.delete(path);
                for (const oldDay of cachedLib.byDay.keys()) {
                  const dayMap = dayLibrary.get(oldDay);
                  if (dayMap) {
                    dayMap.delete(path);
                    if (dayMap.size === 0) dayLibrary.delete(oldDay);
                  }
                  bumpDay(oldDay, dirtyDays);
                }
              }
            } else {
              const prevFb = fallbackLibPerPath.get(path);
              const entry = prevFb && prevFb.text === text ? prevFb.entry : readEntry(path, text, activeResolveLink);
              fallbackLibPerPath.set(path, { text, entry });
              if (entry) {
                libraryPathSet.add(path);
                reconcileSingleLibraryEntry(entry);
              } else {
                libraryPathSet.delete(path);
                const cachedLib = perLibrary.get(path);
                if (cachedLib) {
                  perLibrary.delete(path);
                  for (const oldDay of cachedLib.byDay.keys()) {
                    const dayMap = dayLibrary.get(oldDay);
                    if (dayMap) {
                      dayMap.delete(path);
                      if (dayMap.size === 0) dayLibrary.delete(oldDay);
                    }
                    bumpDay(oldDay, dirtyDays);
                  }
                }
              }
            }
          } else if (input.library) {
            const cachedLib = perLibrary.get(path);
            if (cachedLib) reconcileSingleLibraryEntry(cachedLib.entry);
          }
        }

        // 2. Daily Captures O(1) delta
        const dailyDayIso = dailyPathToDay.get(path);
        if (dailyDayIso !== undefined) {
          const dayText = texts.get(path);
          const cached = perDailyCaptures.get(path);
          if (!cached || cached.text !== dayText || cached.dayIso !== dailyDayIso) {
            let items: ActivityItem[] = [];
            if (dayText && CAPTURES_HEADING_HINT.test(dayText)) {
              items = parseCapturesSection(dayText, path, activeFiles, zone, isExcluded, activeResolveLink).items;
            }
            const nextRec: CachedDailyCaptureRecord = { text: dayText, dayIso: dailyDayIso, count: items.length, items };
            perDailyCaptures.set(path, nextRec);
            if (items.length > 0) dayCaptures.set(dailyDayIso, nextRec);
            else dayCaptures.delete(dailyDayIso);
            bumpDay(dailyDayIso, dirtyDays);
          }
        }

        // 3. Ordinary Note O(1) delta
        const file = fileByPath.get(path);
        if (file) reconcileSingleNote(file, libraryPathSet);
      }
    } else {
      // Rebuild file lookup maps on structural change / reset.
      if (filesChanged || fullReset) {
        fileByPath.clear();
        fileIndexByPath.clear();
        for (let i = 0; i < files.length; i += 1) {
          const file = files[i]!;
          fileIndexByPath.set(file.path, i);
          if (file.kind === 'note') fileByPath.set(file.path, file);
        }
      }

      // 1. Reconcile Library index (all 5 kinds)
      const libraryInputsUnchanged =
        !fullReset && !filesChanged && !imagesChanged && Boolean(input.library) && input.library === prevLibraryInput;
      if (!libraryInputsUnchanged) {
        libraryPathSet.clear();
        if (libraryEnabled) {
          let entries: MediaEntry[];
          if (input.library) {
            fallbackLibPerPath.clear();
            entries = allLibraryEntries(input.library);
          } else {
            // Incremental O(Δ) fallback when caller does not supply a prebuilt createLibraryIndex() map.
            for (const path of fallbackLibPerPath.keys()) {
              if (!texts.has(path)) fallbackLibPerPath.delete(path);
            }
            if (imagesChanged) {
              for (const [path] of fallbackLibPerPath) {
                const text = texts.get(path);
                if (text === undefined) continue;
                fallbackLibPerPath.set(path, { text, entry: readEntry(path, text, activeResolveLink) });
              }
            }
            for (const [path, text] of texts) {
              if (!kindOfPath(path)) continue;
              const cached = fallbackLibPerPath.get(path);
              if (cached && cached.text === text) continue;
              fallbackLibPerPath.set(path, { text, entry: readEntry(path, text, activeResolveLink) });
            }
            entries = [];
            for (const { entry } of fallbackLibPerPath.values()) {
              if (entry) entries.push(entry);
            }
          }
          for (const entry of entries) {
            if (isExcluded?.(entry.path)) continue;
            libraryPathSet.add(entry.path);
            reconcileSingleLibraryEntry(entry);
          }
          // Remove deleted or un-rated library entries
          for (const [path, cached] of perLibrary) {
            if (libraryPathSet.has(path)) continue;
            perLibrary.delete(path);
            for (const oldDay of cached.byDay.keys()) {
              const dayMap = dayLibrary.get(oldDay);
              if (dayMap) {
                dayMap.delete(path);
                if (dayMap.size === 0) dayLibrary.delete(oldDay);
              }
              bumpDay(oldDay, dirtyDays);
            }
          }
        }
      }

      // 2. Reconcile Daily Note registry (`dayDailyPath`) & `### Captures`
      if (periodicChanged || fullReset) {
        const nextDailyByDay = new Map<string, string>();
        if (periodicIndex) {
          for (const [key, path] of periodicIndex) {
            if (!key.startsWith('day:')) continue;
            if (isExcluded?.(path)) continue;
            const dayIso = key.slice(4);
            if (DATE_ONLY.test(dayIso)) nextDailyByDay.set(dayIso, path);
          }
        } else if (periodicByPath) {
          for (const [path, periodInfo] of periodicByPath) {
            if (periodInfo.period !== 'day' || isExcluded?.(path)) continue;
            const dayIso = formatDate(periodInfo.date, 'YYYY-MM-DD');
            if (!nextDailyByDay.has(dayIso)) nextDailyByDay.set(dayIso, path);
          }
        }
        for (const [oldDay, oldPath] of dayDailyPath) {
          if (nextDailyByDay.get(oldDay) !== oldPath) {
            dayDailyPath.delete(oldDay);
            bumpDay(oldDay, dirtyDays);
          }
        }
        for (const [dayIso, path] of nextDailyByDay) {
          if (dayDailyPath.get(dayIso) !== path) {
            dayDailyPath.set(dayIso, path);
            bumpDay(dayIso, dirtyDays);
          }
        }
        dailyPathToDay.clear();
        for (const [dayIso, path] of dayDailyPath) dailyPathToDay.set(path, dayIso);
      }

      const activeDailyPaths = new Set<string>();
      for (const [dayIso, dailyPath] of dayDailyPath) {
        activeDailyPaths.add(dailyPath);
        const dayText = texts.get(dailyPath);
        const cached = perDailyCaptures.get(dailyPath);
        if (cached && cached.text === dayText && cached.dayIso === dayIso && !imagesChanged) {
          continue;
        }
        if (cached && cached.dayIso !== dayIso) {
          dayCaptures.delete(cached.dayIso);
          bumpDay(cached.dayIso, dirtyDays);
        }
        let items: ActivityItem[] = [];
        if (dayText && CAPTURES_HEADING_HINT.test(dayText)) {
          items = parseCapturesSection(dayText, dailyPath, activeFiles, zone, isExcluded, activeResolveLink).items;
        }
        const nextRec: CachedDailyCaptureRecord = { text: dayText, dayIso, count: items.length, items };
        perDailyCaptures.set(dailyPath, nextRec);
        if (items.length > 0) {
          dayCaptures.set(dayIso, nextRec);
        } else {
          dayCaptures.delete(dayIso);
        }
        bumpDay(dayIso, dirtyDays);
      }
      for (const [oldPath, cached] of perDailyCaptures) {
        if (activeDailyPaths.has(oldPath)) continue;
        perDailyCaptures.delete(oldPath);
        if (dayCaptures.get(cached.dayIso) === cached) {
          dayCaptures.delete(cached.dayIso);
        }
        bumpDay(cached.dayIso, dirtyDays);
      }

      // 3. Reconcile ordinary created notes incrementally (`perNote`)
      const seenNotes = filesChanged && !fullReset ? new Set<string>() : undefined;
      const metaAndRoleStable = !fullReset && !filesChanged && !periodicChanged && libraryInputsUnchanged;
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i]!;
        if (file.kind !== 'note') continue;
        seenNotes?.add(file.path);
        if (metaAndRoleStable) {
          const cached = perNote.get(file.path);
          if (cached && cached.text === texts.get(file.path)) continue;
        }
        reconcileSingleNote(file, libraryPathSet);
      }

      // Remove deleted note files
      if (seenNotes) {
        for (const [path, cached] of perNote) {
          if (seenNotes.has(path)) continue;
          perNote.delete(path);
          if (cached.fact) {
            removeNoteFromDay(cached.fact.dayIso, path, cached.bulkImported, dirtyDays);
            if (cached.fact.burstBucket !== undefined) {
              removeBurstCandidate(cached.fact.burstBucket, path, dirtyBurstBuckets);
            }
          }
        }
      }
    }

    // 4. Reconcile sliding 120s bulk-clone burst windows for touched buckets
    reconcileBurstBuckets(dirtyBurstBuckets, dirtyDays);

    // 5. Rebuild DayBucketSummary only for modified days
    if (dirtyDays.size > 0) {
      rebuildDirtySummaries(dirtyDays);
    }

    // Preserve exact snapshot identity on prose-only edits that leave all day summaries & activeDays untouched.
    if (!fullReset && currentSnapshot && dirtyDays.size === 0 && !imagesChanged) {
      return currentSnapshot;
    }

    const activeDays = ensureActiveDays();
    currentSnapshot = {
      timeZone: zone,
      activeDays,
      getSummary: (dayIso: string) => daySummaries.get(dayIso),
      getAdjacentActiveDay: (dayIso: string, dir: -1 | 1) => binarySearchAdjacent(activeDays, dayIso, dir),
      hydrateDayCreations,
    };

    return currentSnapshot;
  };
}
