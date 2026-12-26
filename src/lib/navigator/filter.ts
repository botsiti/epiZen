import type { NoteNavMeta, VaultFile } from '../api';
import { calendarMoment, systemCalendarZone } from '../calendarZone';
import { addDays, day, formatDate, startOfMonth, startOfWeek } from '../dates';
import { linkResolver, noteFolder, noteTitle } from '../links';
import type { NavigatorNoteItem, NavigatorScope } from './types';

export type DateFieldMode = 'any' | 'created' | 'modified';

export interface DateRangeClause {
  negated: boolean;
  field: DateFieldMode;
  fromIso: string;
  toIso: string;
}

export interface TagClause {
  negated: boolean;
  /** Empty string means "any tag" (`#` / `-#`). */
  tagLower: string;
}

export interface PropClause {
  negated: boolean;
  keyLower: string;
  op?: '=' | '!=' | '>' | '>=' | '<' | '<=';
  value?: string;
  numericValue?: number;
  isNull?: boolean;
}

export interface FlagClause {
  negated: boolean;
  flag: 'task' | 'image' | 'pinned';
}

export interface TextClause {
  negated: boolean;
  needleLower: string;
}

export interface ParsedNavigatorQuery {
  raw: string;
  empty: boolean;
  text: TextClause[];
  tags: TagClause[];
  props: PropClause[];
  dates: DateRangeClause[];
  flags: FlagClause[];
}

export function isoDayInZone(epochMs: number, zone: string): string {
  if (!Number.isFinite(epochMs) || epochMs <= 0) return '';
  if (zone === 'UTC' || zone === 'Etc/UTC') {
    return new Date(epochMs).toISOString().slice(0, 10);
  }
  return calendarMoment(epochMs, zone).toPlainDate().toString();
}

function noonUtcOfIsoDay(iso: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return 0;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
}

/**
 * Canonical creation-date contract matching `dailyActivity.ts` + older-`mtime` rescue:
 * 1. Frontmatter `createdAt`/`created_at`/`created`/`addedAt` & non-periodic `date` (epoch ms or civil day)
 * 2. Older-`mtime` rescue when `file.modified < file.created` (e.g. `cp -p` / `rsync` / clone)
 * 3. Filesystem birth time `file.created`
 * 4. Filesystem `file.modified` fallback
 */
export function resolveNoteCreation(
  file: Pick<VaultFile, 'created' | 'modified'>,
  meta: Pick<NoteNavMeta, 'fmCreatedMs' | 'fmCreatedDay'> | undefined,
  zone: string,
): { ms: number; day: string } {
  if (meta?.fmCreatedMs !== undefined && Number.isFinite(meta.fmCreatedMs)) {
    return { ms: meta.fmCreatedMs, day: isoDayInZone(meta.fmCreatedMs, zone) };
  }
  if (meta?.fmCreatedDay) {
    return { ms: noonUtcOfIsoDay(meta.fmCreatedDay), day: meta.fmCreatedDay };
  }
  const hasCreated = file.created !== undefined && Number.isFinite(file.created) && file.created > 0;
  const hasModified = file.modified !== undefined && Number.isFinite(file.modified) && file.modified > 0;
  if (hasCreated && hasModified && file.modified! < file.created!) {
    return { ms: file.modified!, day: isoDayInZone(file.modified!, zone) };
  }
  if (hasCreated) {
    return { ms: file.created!, day: isoDayInZone(file.created!, zone) };
  }
  if (hasModified) {
    return { ms: file.modified!, day: isoDayInZone(file.modified!, zone) };
  }
  return { ms: 0, day: '' };
}

export interface ProjectNavigatorOptions {
  preferFrontmatterTitle?: boolean;
  frontmatterTagsOnly?: boolean;
  pinnedNotes?: ReadonlySet<string>;
  timeZone?: string;
  hiddenRoots?: ReadonlySet<string>;
}

/** Projects vault files + `NoteNavMeta` summaries into pre-normalized Navigator items for fast filtering & sorting. */
export function projectNavigatorItems(
  files: readonly VaultFile[],
  metaByPath: ReadonlyMap<string, NoteNavMeta>,
  options: ProjectNavigatorOptions = {},
): NavigatorNoteItem[] {
  const zone = options.timeZone ?? systemCalendarZone();
  const preferFmTitle = options.preferFrontmatterTitle === true;
  const fmTagsOnly = options.frontmatterTagsOnly === true;
  const pinnedSet = options.pinnedNotes;
  const hiddenRoots = options.hiddenRoots;

  const fileByPath = new Map<string, VaultFile>();
  for (let i = 0; i < files.length; i += 1) {
    const f = files[i]!;
    fileByPath.set(f.path, f);
  }
  const resolve = linkResolver([...files]);

  const items: NavigatorNoteItem[] = [];
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i]!;
    if (file.kind !== 'note') continue;
    const folder = noteFolder(file.path);
    if (hiddenRoots && folder) {
      const top = folder.includes('/') ? folder.slice(0, folder.indexOf('/')) : folder;
      if (hiddenRoots.has(top)) continue;
    }
    const meta = metaByPath.get(file.path) ?? {
      path: file.path,
      modified: file.modified ?? 0,
      size: file.size ?? 0,
      excerpt: '',
      tags: [],
      fmTagCount: 0,
      props: [],
      tasksTotal: 0,
      tasksOpen: 0,
    };
    const stem = noteTitle(file.path);
    const displayTitle = preferFmTitle && meta.title ? meta.title : stem;
    const tags = fmTagsOnly ? meta.tags.slice(0, meta.fmTagCount) : meta.tags;
    const tagsLower = tags.map((t) => t.toLowerCase());
    const propsLower: [string, string][] = meta.props.map(([k, v]) => [k.toLowerCase(), v.toLowerCase()]);

    let aliases = '';
    for (let p = 0; p < propsLower.length; p += 1) {
      const [k, v] = propsLower[p]!;
      if (k === 'aliases' || k === 'alias') {
        aliases = aliases ? `${aliases} ${v}` : v;
      }
    }

    const created = resolveNoteCreation(file, meta, zone);
    const modifiedMs = file.modified ?? meta.modified ?? 0;
    const modifiedDay = modifiedMs > 0 ? isoDayInZone(modifiedMs, zone) : created.day;

    let coverPath: string | undefined;
    let coverModified: number | undefined;
    if (meta.rawCover) {
      const resolved = resolve(meta.rawCover, file.path);
      if (resolved && resolved.kind === 'image') {
        coverPath = resolved.path;
        coverModified = fileByPath.get(resolved.path)?.modified;
      }
    }

    const searchableText = `${displayTitle.toLowerCase()}\0${stem.toLowerCase()}\0${aliases}\0${meta.excerpt.toLowerCase()}`;

    items.push({
      path: file.path,
      file,
      meta,
      folder,
      stem,
      displayTitle,
      tags,
      tagsLower,
      propsLower,
      createdMs: created.ms,
      createdDay: created.day,
      modifiedMs,
      modifiedDay,
      coverPath,
      coverModified,
      pinned: Boolean(pinnedSet?.has(file.path)),
      searchableText,
    });
  }
  return items;
}

function parseIsoDayDate(iso: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return undefined;
  const d = day(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return formatDate(d, 'YYYY-MM-DD') === iso ? d : undefined;
}

function lastDayOfMonthIso(year: number, month: number): string {
  const last = new Date(year, month, 0);
  return formatDate(last, 'YYYY-MM-DD');
}

function parseDateSpec(spec: string, todayIso: string): { fromIso: string; toIso: string } | undefined {
  const baseDate = parseIsoDayDate(todayIso) ?? new Date();
  const lower = spec.toLowerCase();

  if (lower === 'today') return { fromIso: todayIso, toIso: todayIso };
  if (lower === 'yesterday') {
    const y = formatDate(addDays(baseDate, -1), 'YYYY-MM-DD');
    return { fromIso: y, toIso: y };
  }
  if (lower === 'last7d') {
    return { fromIso: formatDate(addDays(baseDate, -6), 'YYYY-MM-DD'), toIso: todayIso };
  }
  if (lower === 'last30d') {
    return { fromIso: formatDate(addDays(baseDate, -29), 'YYYY-MM-DD'), toIso: todayIso };
  }
  if (lower === 'thisweek') {
    const mon = startOfWeek(baseDate);
    const sun = addDays(mon, 6);
    return { fromIso: formatDate(mon, 'YYYY-MM-DD'), toIso: formatDate(sun, 'YYYY-MM-DD') };
  }
  if (lower === 'thismonth') {
    const first = startOfMonth(baseDate);
    const fromIso = formatDate(first, 'YYYY-MM-DD');
    const toIso = lastDayOfMonthIso(first.getFullYear(), first.getMonth() + 1);
    return { fromIso, toIso };
  }
  if (spec.includes('..')) {
    const [a, b] = spec.split('..', 2);
    const fromIso = a && parseIsoDayDate(a) ? a : undefined;
    const toIso = b && parseIsoDayDate(b) ? b : undefined;
    if (fromIso && toIso) {
      return fromIso <= toIso ? { fromIso, toIso } : { fromIso: toIso, toIso: fromIso };
    }
    return undefined;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(spec) && parseIsoDayDate(spec)) {
    return { fromIso: spec, toIso: spec };
  }
  const ym = /^(\d{4})-(\d{2})$/.exec(spec);
  if (ym) {
    const y = Number(ym[1]);
    const m = Number(ym[2]);
    if (m >= 1 && m <= 12) {
      return { fromIso: `${ym[1]}-${ym[2]}-01`, toIso: lastDayOfMonthIso(y, m) };
    }
  }
  return undefined;
}

/** Tokenizes raw inline filter query keeping quoted spans (including `."spaced key"="val"`). */
function tokenizeQuery(raw: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < raw.length) {
    while (i < raw.length && /\s/.test(raw[i]!)) i += 1;
    if (i >= raw.length) break;
    let cur = '';
    let inQuote = false;
    while (i < raw.length) {
      const ch = raw[i]!;
      if (ch === '\\' && inQuote && i + 1 < raw.length) {
        cur += raw[i + 1]!;
        i += 2;
        continue;
      }
      if (ch === '"') {
        inQuote = !inQuote;
        cur += ch;
        i += 1;
        continue;
      }
      if (!inQuote && /\s/.test(ch)) break;
      cur += ch;
      i += 1;
    }
    if (cur) tokens.push(cur);
  }
  return tokens;
}

function unquote(value: string): string {
  const t = value.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    return t.slice(1, -1);
  }
  return t;
}

function parsePropToken(body: string, negated: boolean): PropClause | undefined {
  // Body starts right after `.` — supports `key`, `key=val`, `"spaced key"="val"`, `rating>=85`, `url=null`
  let keyPart: string;
  let rest: string;
  if (body.startsWith('"')) {
    const endQuote = body.indexOf('"', 1);
    if (endQuote < 0) return undefined;
    keyPart = body.slice(1, endQuote).trim();
    rest = body.slice(endQuote + 1);
  } else {
    const opIdx = body.search(/!=|>=|<=|=|>|</);
    if (opIdx < 0) {
      keyPart = body.trim();
      rest = '';
    } else {
      keyPart = body.slice(0, opIdx).trim();
      rest = body.slice(opIdx);
    }
  }
  if (!keyPart) return undefined;
  const keyLower = keyPart.toLowerCase();
  if (!rest) {
    return { negated, keyLower };
  }
  const opMatch = /^(<=|>=|!=|=|<|>)(.*)$/.exec(rest);
  if (!opMatch) return undefined;
  const op = opMatch[1] as PropClause['op'];
  const rawVal = opMatch[2] ?? '';
  const unquoted = unquote(rawVal);
  const isNull = !rawVal.startsWith('"') && unquoted.toLowerCase() === 'null';
  const numeric = !isNull && unquoted !== '' && Number.isFinite(Number(unquoted)) ? Number(unquoted) : undefined;
  return {
    negated,
    keyLower,
    op,
    value: unquoted.toLowerCase(),
    numericValue: numeric,
    isNull,
  };
}

/**
 * Parses inline Navigator filter grammar (`word`, `"phrase"`, `-exclude`, `#tag`, `-#tag`,
 * `#` / `-#`, `.prop=val`, `.rating>=85`, `.url=null`, `@today`/`@thisweek`/`@YYYY-MM-DD`/`@c:YYYY-MM-DD`,
 * `has:task`, `has:image`, `is:pinned`).
 */
export function parseNavigatorQuery(raw: string, todayIso: string): ParsedNavigatorQuery {
  const trimmed = raw.trim();
  const parsed: ParsedNavigatorQuery = {
    raw: trimmed,
    empty: !trimmed,
    text: [],
    tags: [],
    props: [],
    dates: [],
    flags: [],
  };
  if (!trimmed) return parsed;

  const tokens = tokenizeQuery(trimmed);
  for (let i = 0; i < tokens.length; i += 1) {
    let token = tokens[i]!;
    let negated = false;
    if (token.startsWith('-') && token.length > 1) {
      negated = true;
      token = token.slice(1);
    }

    // 1. Tag clause: `#`, `#tag`, `#a/b`
    if (token.startsWith('#')) {
      const tagLower = token.slice(1).toLowerCase();
      parsed.tags.push({ negated, tagLower });
      continue;
    }

    // 2. Date clause: `@today`, `@c:2026-12-26`, `@m:last7d`, `@2026-01-01..2026-03-31`
    if (token.startsWith('@') && token.length > 1) {
      let field: DateFieldMode = 'any';
      let spec = token.slice(1);
      if (spec.startsWith('c:') || spec.startsWith('C:')) {
        field = 'created';
        spec = spec.slice(2);
      } else if (spec.startsWith('m:') || spec.startsWith('M:')) {
        field = 'modified';
        spec = spec.slice(2);
      }
      const range = parseDateSpec(spec, todayIso);
      if (range) {
        parsed.dates.push({ negated, field, fromIso: range.fromIso, toIso: range.toIso });
        continue;
      }
    }

    // 3. Property clause: `.status=active`, `.rating>=85`, `."reading status"="in progress"`, `.url=null`
    if (token.startsWith('.') && token.length > 1) {
      const prop = parsePropToken(token.slice(1), negated);
      if (prop) {
        parsed.props.push(prop);
        continue;
      }
    }

    // 4. Structural flags
    const lowerToken = token.toLowerCase();
    if (lowerToken === 'has:task' || lowerToken === 'has:tasks') {
      parsed.flags.push({ negated, flag: 'task' });
      continue;
    }
    if (lowerToken === 'has:image' || lowerToken === 'has:cover') {
      parsed.flags.push({ negated, flag: 'image' });
      continue;
    }
    if (lowerToken === 'is:pinned') {
      parsed.flags.push({ negated, flag: 'pinned' });
      continue;
    }

    // 5. Text / phrase clause
    const needle = unquote(token).toLowerCase();
    if (needle) {
      parsed.text.push({ negated, needleLower: needle });
    }
  }

  parsed.empty =
    parsed.text.length === 0
    && parsed.tags.length === 0
    && parsed.props.length === 0
    && parsed.dates.length === 0
    && parsed.flags.length === 0;

  return parsed;
}

function matchesTag(tagsLower: readonly string[], tagLower: string): boolean {
  if (!tagLower) return tagsLower.length > 0;
  const prefix = `${tagLower}/`;
  for (let i = 0; i < tagsLower.length; i += 1) {
    const t = tagsLower[i]!;
    if (t === tagLower || t.startsWith(prefix)) return true;
  }
  return false;
}

function matchesProp(propsLower: readonly [string, string][], clause: PropClause): boolean {
  let foundVal: string | undefined;
  for (let i = 0; i < propsLower.length; i += 1) {
    if (propsLower[i]![0] === clause.keyLower) {
      foundVal = propsLower[i]![1];
      break;
    }
  }
  if (clause.isNull) {
    const missing = foundVal === undefined || foundVal === '';
    return clause.op === '!=' ? !missing : missing;
  }
  if (foundVal === undefined) return clause.op === '!=';
  if (!clause.op) return true;

  if (clause.op === '=' || clause.op === '!=') {
    const target = clause.value ?? '';
    let eq = foundVal === target;
    if (!eq && foundVal.includes(', ')) {
      eq = foundVal.split(', ').some((part) => part === target);
    }
    return clause.op === '=' ? eq : !eq;
  }

  // Ordered comparison (numeric when operand is numeric, matching vaultQuery.ts).
  if (clause.numericValue !== undefined) {
    const num = Number(foundVal);
    if (!foundVal.trim() || !Number.isFinite(num)) return false;
    switch (clause.op) {
      case '>': return num > clause.numericValue;
      case '>=': return num >= clause.numericValue;
      case '<': return num < clause.numericValue;
      case '<=': return num <= clause.numericValue;
    }
  }
  const target = clause.value ?? '';
  switch (clause.op) {
    case '>': return foundVal > target;
    case '>=': return foundVal >= target;
    case '<': return foundVal < target;
    case '<=': return foundVal <= target;
  }
}

function matchesDate(item: NavigatorNoteItem, clause: DateRangeClause): boolean {
  const inRange = (iso: string) => Boolean(iso) && iso >= clause.fromIso && iso <= clause.toIso;
  if (clause.field === 'created') return inRange(item.createdDay);
  if (clause.field === 'modified') return inRange(item.modifiedDay);
  return inRange(item.createdDay) || inRange(item.modifiedDay);
}

function matchesQuery(item: NavigatorNoteItem, query: ParsedNavigatorQuery): boolean {
  for (let i = 0; i < query.flags.length; i += 1) {
    const f = query.flags[i]!;
    const hit =
      f.flag === 'task' ? item.meta.tasksOpen > 0
        : f.flag === 'image' ? item.coverPath !== undefined
          : item.pinned;
    if (f.negated ? hit : !hit) return false;
  }
  for (let i = 0; i < query.tags.length; i += 1) {
    const t = query.tags[i]!;
    const hit = matchesTag(item.tagsLower, t.tagLower);
    if (t.negated ? hit : !hit) return false;
  }
  for (let i = 0; i < query.dates.length; i += 1) {
    const d = query.dates[i]!;
    const hit = matchesDate(item, d);
    if (d.negated ? hit : !hit) return false;
  }
  for (let i = 0; i < query.props.length; i += 1) {
    const p = query.props[i]!;
    const hit = matchesProp(item.propsLower, p);
    if (p.negated ? hit : !hit) return false;
  }
  for (let i = 0; i < query.text.length; i += 1) {
    const tx = query.text[i]!;
    const hit = item.searchableText.includes(tx.needleLower);
    if (tx.negated ? hit : !hit) return false;
  }
  return true;
}

export interface FilterNavigatorOptions {
  includeSubfolders?: boolean;
  todayIso: string;
  recentFiles?: readonly string[];
}

/**
 * Filters pre-projected `NavigatorNoteItem[]` by active scope and inline filter query.
 * Designed for `< 3.5ms` local / `< 12ms` CI execution across 10,000 items with zero allocations per item.
 */
export function filterNavigatorItems(
  items: readonly NavigatorNoteItem[],
  scope: NavigatorScope,
  rawQuery: string,
  options: FilterNavigatorOptions,
): NavigatorNoteItem[] {
  const includeSubfolders = options.includeSubfolders !== false;
  const combinedRaw = scope.kind === 'query'
    ? (rawQuery.trim() ? `${scope.query} ${rawQuery}` : scope.query)
    : rawQuery;
  const query = parseNavigatorQuery(combinedRaw, options.todayIso);

  if (scope.kind === 'recent') {
    const recentOrder = options.recentFiles ?? [];
    if (recentOrder.length === 0) return [];
    const byPath = new Map<string, NavigatorNoteItem>();
    for (let i = 0; i < items.length; i += 1) {
      byPath.set(items[i]!.path, items[i]!);
    }
    const result: NavigatorNoteItem[] = [];
    for (let i = 0; i < recentOrder.length; i += 1) {
      const item = byPath.get(recentOrder[i]!);
      if (item && (query.empty || matchesQuery(item, query))) {
        result.push(item);
      }
    }
    return result;
  }

  const folderPrefix = scope.kind === 'folder' && scope.path ? `${scope.path}/` : '';
  const scopeTagLower = scope.kind === 'tag' ? scope.tag.toLowerCase() : '';
  const result: NavigatorNoteItem[] = [];

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i]!;
    if (scope.kind === 'folder') {
      if (scope.path === '') {
        if (!includeSubfolders && item.folder !== '') continue;
      } else if (item.folder !== scope.path) {
        if (!includeSubfolders || !item.folder.startsWith(folderPrefix)) continue;
      }
    } else if (scope.kind === 'tag') {
      if (!matchesTag(item.tagsLower, scopeTagLower)) continue;
    }
    if (query.empty || matchesQuery(item, query)) {
      result.push(item);
    }
  }
  return result;
}
