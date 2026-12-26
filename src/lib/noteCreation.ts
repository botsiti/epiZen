import type { NoteNavMeta, VaultFile } from './api';
import {
  calendarDayStart,
  calendarInstant,
  isoDayInZone as zoneIsoDayInZone,
  offsetMsInZone,
} from './calendarZone';
import { day } from './dates';
import { frontmatterHeader, parseNote } from './frontmatter';

/** Minimum difference between modified and created to rescue an older mtime (e.g. `cp -p` / `rsync -t`). */
export const OLDER_MTIME_TOLERANCE_MS = 2_000;
/** Sliding window duration (2 minutes) for bulk-clone birth-time collision detection. */
export const BULK_BURST_WINDOW_MS = 120_000;

/** Canonical explicit frontmatter creation keys in strict priority order. */
export const EXPLICIT_CREATION_KEYS = [
  'createdAt',
  'created_at',
  'created',
  'creation_date',
  'date_created',
] as const;

export const EXPLICIT_CREATION_KEYS_LOWER = [
  'createdat',
  'created_at',
  'created',
  'creation_date',
  'date_created',
] as const;

export const FM_EXPLICIT_CREATION_HINT = /^[ \t]*(?:created(?:at|_at)?|creation_date|date_created)[ \t]*:/im;
export const FM_ANY_CREATION_HINT = /^[ \t]*(?:created(?:at|_at)?|creation_date|date_created|date)[ \t]*:/im;
export const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const OFFSET_ISO_RE =
  /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|z|[+-]\d{2}:\d{2}|[+-]\d{4})$/;
const LOCAL_DATE_TIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$/;

const pad2 = (value: number) => (value < 10 ? `0${value}` : `${value}`);
const pad4 = (value: number) =>
  value >= 1000 && value <= 9999
    ? `${value}`
    : value < 0
      ? `-${String(-value).padStart(4, '0')}`
      : String(value).padStart(4, '0');

export type NoteCreationProvenance =
  | 'frontmatter'
  | 'frontmatter-date'
  | 'file-mtime-older'
  | 'file-birth'
  | 'file-mtime-fallback'
  | 'date-only';

export interface ParsedCreationValue {
  readonly dayIso: string;
  readonly timestamp?: number;
  readonly iso?: string;
  readonly clock?: string;
  readonly hasClock: boolean;
}

export interface NoteCreationFact {
  readonly dayIso: string;
  readonly timestamp?: number;
  readonly iso?: string;
  readonly clock?: string;
  readonly provenance: NoteCreationProvenance;
  readonly provenanceLabel: string;
  /** Eligible for sliding-window bulk-clone burst detection (un-frontmattered file-birth with |mtime - created| < 120s). */
  readonly burstCandidate: boolean;
  readonly burstTimestamp?: number;
  readonly burstBucket?: number;
}

export function isValidCivilDate(year: number, month: number, date: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(date)) return false;
  if (month < 1 || month > 12 || date < 1 || date > 31) return false;
  const candidate = new Date(Date.UTC(year, month - 1, date));
  return (
    candidate.getUTCFullYear() === year &&
    candidate.getUTCMonth() === month - 1 &&
    candidate.getUTCDate() === date
  );
}

/**
 * Fast civil `YYYY-MM-DD` formatting for any finite epoch millisecond (including pre-1970 negative
 * epochs and epoch 0) in IANA `zone`, backed by `calendarZone.ts`'s cached DST interval table.
 */
export function isoDayInZone(epochMs: number, zone: string): string {
  if (!Number.isFinite(epochMs)) return '';
  return zoneIsoDayInZone(epochMs, zone);
}

/** Fast civil `YYYY-MM-DD` and 24-hour `HH:mm` clock in IANA `zone` via cached DST offsets. */
export function epochToCivilInZone(epochMs: number, zone: string): { dayIso: string; clock: string } {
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

/** Noon UTC anchor for date-only `YYYY-MM-DD` sort keys (returns `-Infinity` when invalid). */
export function noonUtcOfIsoDay(iso: string): number {
  const m = DATE_ONLY_RE.exec(iso);
  if (!m) return Number.NEGATIVE_INFINITY;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!isValidCivilDate(y, mo, d)) return Number.NEGATIVE_INFINITY;
  return Date.UTC(y, mo - 1, d, 12, 0, 0);
}

function parseMillisFraction(frac: string | undefined): number {
  if (!frac) return 0;
  let millis = 0;
  for (let i = 0; i < 3; i += 1) {
    millis *= 10;
    if (i < frac.length) millis += frac.charCodeAt(i) - 48;
  }
  return millis;
}

function parseExplicitOffsetMinutes(tz: string): number | undefined {
  if (tz === 'Z' || tz === 'z') return 0;
  const sign = tz[0] === '+' ? 1 : tz[0] === '-' ? -1 : 0;
  if (!sign) return undefined;
  const digits = tz.slice(1);
  let oh: number;
  let om: number;
  if (digits.length === 5 && digits[2] === ':') {
    oh = Number(digits.slice(0, 2));
    om = Number(digits.slice(3, 5));
  } else if (digits.length === 4) {
    oh = Number(digits.slice(0, 2));
    om = Number(digits.slice(2, 4));
  } else {
    return undefined;
  }
  if (!Number.isInteger(oh) || !Number.isInteger(om) || oh < 0 || oh > 23 || om < 0 || om > 59) {
    return undefined;
  }
  return sign * (oh * 60 + om);
}

/**
 * Timezone-independent parser for `NoteNavMeta` frontmatter creation values (TS mirror of Rust `parse_fm_date`).
 * Returns `{ ms, day }` when an explicit offset / `Z` is present, or `{ day }` for local datetime / date-only.
 */
export function parseFrontmatterDateRaw(raw: string): { ms?: number; day: string } | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  const isoMatch = OFFSET_ISO_RE.exec(trimmed);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    const hour = Number(isoMatch[4]);
    const minute = Number(isoMatch[5]);
    const second = isoMatch[6] ? Number(isoMatch[6]) : 0;
    const millis = parseMillisFraction(isoMatch[7]);
    const tz = isoMatch[8]!;
    if (y < 1900 || y > 2999 || !isValidCivilDate(y, m, d) || hour > 23 || minute > 59 || second > 59) {
      return undefined;
    }
    const offsetMinutes = parseExplicitOffsetMinutes(tz);
    if (offsetMinutes === undefined) return undefined;
    const epochMs = Date.UTC(y, m - 1, d, hour, minute, second, millis) - offsetMinutes * 60_000;
    if (!Number.isFinite(epochMs)) return undefined;
    return { ms: epochMs, day: `${isoMatch[1]!}-${isoMatch[2]!}-${isoMatch[3]!}` };
  }

  const localMatch = LOCAL_DATE_TIME_RE.exec(trimmed);
  if (localMatch) {
    const y = Number(localMatch[1]);
    const m = Number(localMatch[2]);
    const d = Number(localMatch[3]);
    const hour = Number(localMatch[4]);
    const minute = Number(localMatch[5]);
    const second = localMatch[6] ? Number(localMatch[6]) : 0;
    if (y < 1900 || y > 2999 || !isValidCivilDate(y, m, d) || hour > 23 || minute > 59 || second > 59) {
      return undefined;
    }
    return { day: `${localMatch[1]!}-${localMatch[2]!}-${localMatch[3]!}` };
  }

  const dateMatch = DATE_ONLY_RE.exec(trimmed);
  if (dateMatch) {
    const y = Number(dateMatch[1]);
    const m = Number(dateMatch[2]);
    const d = Number(dateMatch[3]);
    if (y < 1900 || y > 2999 || !isValidCivilDate(y, m, d)) return undefined;
    return { day: trimmed };
  }

  return undefined;
}

/**
 * Canonical frontmatter creation-date parser shared by `DayCreationsIndex` and `NotebookNavigator`.
 * Always projects explicit-offset ISO instants (`Z`, `z`, `±HH:MM`, `±HHMM`) into `zone` using
 * `calendarZone.ts`'s cached DST offsets so both surfaces agree 100% across every time zone.
 */
export function parseCreationDateValue(value: unknown, zone: string): ParsedCreationValue | undefined {
  if (value instanceof Date) {
    const ms = value.getTime();
    if (!Number.isFinite(ms)) return undefined;
    const civil = epochToCivilInZone(ms, zone);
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

  // 1. ISO timestamp with explicit offset or Z -> convert exact instant into display `zone`
  const isoMatch = OFFSET_ISO_RE.exec(trimmed);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    const hour = Number(isoMatch[4]);
    const minute = Number(isoMatch[5]);
    const second = isoMatch[6] ? Number(isoMatch[6]) : 0;
    const millis = parseMillisFraction(isoMatch[7]);
    const tz = isoMatch[8]!;
    if (!isValidCivilDate(y, m, d) || hour > 23 || minute > 59 || second > 59) return undefined;
    const offsetMinutes = parseExplicitOffsetMinutes(tz);
    if (offsetMinutes === undefined) return undefined;
    const epochMs = Date.UTC(y, m - 1, d, hour, minute, second, millis) - offsetMinutes * 60_000;
    if (Number.isFinite(epochMs)) {
      const civil = epochToCivilInZone(epochMs, zone);
      return {
        dayIso: civil.dayIso,
        timestamp: epochMs,
        iso: trimmed,
        clock: civil.clock,
        hasClock: true,
      };
    }
  }

  // 2. Local datetime without offset: YYYY-MM-DD HH:mm(:ss) or YYYY-MM-DDTHH:mm(:ss)
  const localMatch = LOCAL_DATE_TIME_RE.exec(trimmed);
  if (localMatch) {
    const y = Number(localMatch[1]);
    const m = Number(localMatch[2]);
    const d = Number(localMatch[3]);
    const hour = Number(localMatch[4]);
    const minute = Number(localMatch[5]);
    const second = localMatch[6] ? Number(localMatch[6]) : 0;
    const millis = parseMillisFraction(localMatch[7]);
    if (!isValidCivilDate(y, m, d) || hour > 23 || minute > 59 || second > 59) return undefined;
    const baseDate = day(y, m - 1, d);
    let epochMs: number;
    try {
      epochMs = calendarInstant(baseDate, hour * 60 + minute, zone) + second * 1000 + millis;
    } catch {
      // Spring-forward nonexistent wall minute: fall back to civil day start + offset.
      epochMs = calendarDayStart(baseDate, zone) + (hour * 60 + minute) * 60_000 + second * 1000 + millis;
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
  const dateMatch = DATE_ONLY_RE.exec(trimmed);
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

/** Shared filesystem creation-date fallback with 2000ms older-mtime rescue and pre-1970 finite epoch support. */
export function resolveFilesystemCreation(
  file: Pick<VaultFile, 'created' | 'modified'>,
  zone: string,
): NoteCreationFact | undefined {
  const hasCreated = file.created !== undefined && Number.isFinite(file.created);
  const hasModified = file.modified !== undefined && Number.isFinite(file.modified);

  // Priority 3: Older-mtime rescue (cp -p / rsync -t / archive extraction)
  if (hasCreated && hasModified && file.modified! < file.created! - OLDER_MTIME_TOLERANCE_MS) {
    const ms = file.modified!;
    const civil = epochToCivilInZone(ms, zone);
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
    const civil = epochToCivilInZone(ms, zone);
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
    const civil = epochToCivilInZone(ms, zone);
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

export interface ResolveCreationOptions {
  readonly isPeriodic?: boolean;
  readonly isLibrary?: boolean;
}

/**
 * Resolves a note's canonical creation fact from full Markdown text (Phase B) or falls back to filesystem dates.
 */
export function resolveCreationFromText(
  file: Pick<VaultFile, 'created' | 'modified'>,
  noteText: string | undefined,
  zone: string,
  options: ResolveCreationOptions = {},
): NoteCreationFact | undefined {
  const isPeriodic = options.isPeriodic === true;
  const isLibrary = options.isLibrary === true;
  if (noteText !== undefined) {
    const fm = frontmatterHeader(noteText);
    const hint = isPeriodic || isLibrary ? FM_EXPLICIT_CREATION_HINT : FM_ANY_CREATION_HINT;
    if (fm && hint.test(fm.header)) {
      const { properties, error } = parseNote(noteText);
      if (!error) {
        const keys = Object.keys(properties);
        // Priority 1: Explicit creation keys
        for (const wanted of EXPLICIT_CREATION_KEYS) {
          const wantedLower = wanted.toLowerCase();
          const matchKey = keys.find((candidate) => candidate.toLowerCase() === wantedLower);
          if (!matchKey) continue;
          const parsed = parseCreationDateValue(properties[matchKey], zone);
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
            const parsed = parseCreationDateValue(properties[dateKey], zone);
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

  return resolveFilesystemCreation(file, zone);
}

/**
 * Resolves a note's canonical creation fact from `NoteNavMeta` (Rust-seeded or TS-extracted) + `VaultFile`,
 * guaranteeing 100% parity with `resolveCreationFromText` across `creation_date`, `date_created`,
 * explicit `±HH:MM` offsets, local wall clocks, periodic/library `date:` suppression, 2000ms older-mtime
 * rescue, and pre-1970 finite epochs.
 */
export function resolveCreationFromNavMeta(
  file: Pick<VaultFile, 'created' | 'modified'>,
  meta: Partial<Pick<NoteNavMeta, 'fmCreatedMs' | 'fmCreatedDay' | 'props'>> | undefined,
  zone: string,
  options: ResolveCreationOptions = {},
): NoteCreationFact | undefined {
  const isPeriodic = options.isPeriodic === true;
  const isLibrary = options.isLibrary === true;
  const props = meta?.props;
  let suppressedDateProp = false;
  let suppressedAddedAtProp = false;

  if (props && props.length > 0) {
    // Priority 1: Explicit creation keys in strict order (`createdAt`, `created_at`, `created`, `creation_date`, `date_created`).
    for (let k = 0; k < EXPLICIT_CREATION_KEYS_LOWER.length; k += 1) {
      const wantedLower = EXPLICIT_CREATION_KEYS_LOWER[k]!;
      for (let i = 0; i < props.length; i += 1) {
        const [rawKey, rawVal] = props[i]!;
        if (rawKey.toLowerCase() !== wantedLower) continue;
        const parsed = parseCreationDateValue(rawVal, zone);
        if (parsed) {
          return {
            dayIso: parsed.dayIso,
            ...(parsed.timestamp !== undefined ? { timestamp: parsed.timestamp } : {}),
            ...(parsed.iso !== undefined ? { iso: parsed.iso } : {}),
            ...(parsed.clock !== undefined ? { clock: parsed.clock } : {}),
            provenance: parsed.hasClock ? 'frontmatter' : 'date-only',
            provenanceLabel: parsed.hasClock
              ? `Note property (${rawKey})`
              : `Note property (${rawKey}, time not recorded)`,
            burstCandidate: false,
          };
        }
      }
    }

    // Priority 2: Library `addedAt` (when `isLibrary`) or non-periodic & non-library frontmatter `date`
    for (let i = 0; i < props.length; i += 1) {
      const [rawKey, rawVal] = props[i]!;
      const lower = rawKey.toLowerCase();
      if (lower === 'addedat') {
        if (isLibrary) {
          const parsed = parseCreationDateValue(rawVal, zone);
          if (parsed) {
            return {
              dayIso: parsed.dayIso,
              ...(parsed.timestamp !== undefined ? { timestamp: parsed.timestamp } : {}),
              ...(parsed.iso !== undefined ? { iso: parsed.iso } : {}),
              ...(parsed.clock !== undefined ? { clock: parsed.clock } : {}),
              provenance: parsed.hasClock ? 'frontmatter' : 'date-only',
              provenanceLabel: parsed.hasClock
                ? `Note property (${rawKey})`
                : `Note property (${rawKey}, time not recorded)`,
              burstCandidate: false,
            };
          }
        } else {
          suppressedAddedAtProp = true;
        }
      } else if (lower === 'date') {
        if (isPeriodic || isLibrary) {
          suppressedDateProp = true;
        } else {
          const parsed = parseCreationDateValue(rawVal, zone);
          if (parsed) {
            return {
              dayIso: parsed.dayIso,
              ...(parsed.timestamp !== undefined ? { timestamp: parsed.timestamp } : {}),
              ...(parsed.iso !== undefined ? { iso: parsed.iso } : {}),
              ...(parsed.clock !== undefined ? { clock: parsed.clock } : {}),
              provenance: parsed.hasClock ? 'frontmatter-date' : 'date-only',
              provenanceLabel: parsed.hasClock
                ? `Note property (${rawKey})`
                : `Note property (${rawKey}, time not recorded)`,
              burstCandidate: false,
            };
          }
        }
      }
    }
  }

  // Fallback to pre-extracted `fmCreatedMs` / `fmCreatedDay` (e.g. synthetic meta without `props`, or notes with >24 props)
  // unless `props` shows the pre-extracted date came from a key suppressed for this note type.
  if (!suppressedDateProp && !suppressedAddedAtProp) {
    if (meta?.fmCreatedMs !== undefined && Number.isFinite(meta.fmCreatedMs)) {
      const ms = meta.fmCreatedMs;
      const civil = epochToCivilInZone(ms, zone);
      return {
        dayIso: civil.dayIso,
        timestamp: ms,
        iso: new Date(ms).toISOString(),
        clock: civil.clock,
        provenance: 'frontmatter',
        provenanceLabel: 'Note property',
        burstCandidate: false,
      };
    }
    if (meta?.fmCreatedDay && DATE_ONLY_RE.test(meta.fmCreatedDay)) {
      const y = Number(meta.fmCreatedDay.slice(0, 4));
      const m = Number(meta.fmCreatedDay.slice(5, 7));
      const d = Number(meta.fmCreatedDay.slice(8, 10));
      if (isValidCivilDate(y, m, d)) {
        return {
          dayIso: meta.fmCreatedDay,
          provenance: 'date-only',
          provenanceLabel: 'Note property (time not recorded)',
          burstCandidate: false,
        };
      }
    }
  }

  return resolveFilesystemCreation(file, zone);
}
