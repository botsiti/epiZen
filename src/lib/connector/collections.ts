import { baseRows, parseBase, queryBase, type BaseRow, type BaseView } from '../bases/bases';
import { textValue, type Value } from '../bases/values';
import { systemCalendarZone } from '../calendarZone';
import { parseIsoTimestamp, projectDailyActivity } from '../dailyActivity';
import type { MediaEntry } from '../library';
import { excludedFromVault } from '../vaultExclusions';
import { ConnectorError } from './errors';
import { instructionsHash, resolveVaultAgentsText } from './agentInstructions';
import { noteRevision } from './notes';
import { int, iso, page, relative, string, type Fields, type Workspace } from './queries';

const CURSOR_TTL_MS = 15 * 60 * 1000;
const MAX_CURSORS = 128;
const PAGE_CHAR_TARGET = 4096;

interface CursorRecord {
  op: string;
  contextRev: string;
  queryKey: string;
  offset: number;
  expiresAt: number;
}

/**
 * Session-scoped opaque cursor registry bound to operation, source revision,
 * query signature, position, and expiry. Rejects stale or cross-query cursors.
 */
export class CursorStore {
  private readonly items = new Map<string, CursorRecord>();
  private seq = 0;

  issue(record: Omit<CursorRecord, 'expiresAt'>, nowMs: number): string {
    for (const [key, value] of this.items) {
      if (value.expiresAt <= nowMs) this.items.delete(key);
    }
    if (this.items.size >= MAX_CURSORS) {
      const oldest = this.items.keys().next().value;
      if (oldest !== undefined) this.items.delete(oldest);
    }
    this.seq += 1;
    const tag = noteRevision(`${record.op}:${record.contextRev}:${record.queryKey}:${record.offset}:${this.seq}`).slice(0, 12);
    const token = `c1_${tag}`;
    this.items.set(token, { ...record, expiresAt: nowMs + CURSOR_TTL_MS });
    return token;
  }

  resolve(
    token: string,
    expected: { op: string; contextRev: string; queryKey: string; nowMs: number },
  ): number {
    const rec = this.items.get(token);
    if (!rec || rec.expiresAt <= expected.nowMs) {
      this.items.delete(token);
      throw new ConnectorError('stale_rev', 'Cursor expired or unknown. Run the query again without a cursor.', {
        retry: 'requery',
      });
    }
    if (rec.op !== expected.op || rec.queryKey !== expected.queryKey) {
      throw new ConnectorError('invalid', 'Cursor does not match this query. Omit cursor when changing filters or fields.', {
        retry: 'requery',
      });
    }
    if (rec.contextRev !== expected.contextRev) {
      throw new ConnectorError('stale_rev', 'The underlying collection changed since this cursor was issued.', {
        retry: 'requery',
      });
    }
    return rec.offset;
  }

  clear() {
    this.items.clear();
  }
}

type FilterScalar = string | number | boolean | null;
interface FilterPredicate {
  eq?: FilterScalar;
  ne?: FilterScalar;
  gt?: string | number;
  gte?: string | number;
  lt?: string | number;
  lte?: string | number;
  contains?: string;
  tag?: string;
  in?: FilterScalar[];
  from?: string;
  through?: string;
}

type ParsedFilter = Record<string, FilterPredicate>;

const isScalar = (value: unknown): value is FilterScalar =>
  value === null || typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) || typeof value === 'boolean';

const fold = (s: string) => s.normalize('NFKC').toLocaleLowerCase();
const tokens = (s: string) => fold(s).match(/[\p{L}\p{N}]+/gu) ?? [];

export function parseTypedFilter(raw: unknown): ParsedFilter | undefined {
  if (raw === undefined) return undefined;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConnectorError('invalid', 'filter must be an object mapping field names to values or predicates.');
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > 8) throw new ConnectorError('invalid', 'filter accepts at most 8 field predicates.');
  const out: ParsedFilter = {};
  const allowedOps = new Set(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains', 'tag', 'in', 'from', 'through']);
  for (const [key, val] of entries) {
    if (!key.trim() || key.length > 80) throw new ConnectorError('invalid', 'Invalid filter key.');
    if (isScalar(val)) {
      out[key] = { eq: val };
      continue;
    }
    if (!val || typeof val !== 'object' || Array.isArray(val)) {
      throw new ConnectorError('invalid', `Invalid predicate for filter.${key}.`);
    }
    const pred: FilterPredicate = {};
    for (const [op, opVal] of Object.entries(val as Record<string, unknown>)) {
      if (!allowedOps.has(op)) throw new ConnectorError('invalid', `Unsupported filter operator: ${op}.`);
      if (op === 'eq' || op === 'ne') {
        if (!isScalar(opVal)) throw new ConnectorError('invalid', `${op} expects a scalar value.`);
        pred[op] = opVal;
      } else if (op === 'gt' || op === 'gte' || op === 'lt' || op === 'lte') {
        if (typeof opVal !== 'string' && !(typeof opVal === 'number' && Number.isFinite(opVal))) {
          throw new ConnectorError('invalid', `${op} expects a number or string.`);
        }
        pred[op] = opVal;
      } else if (op === 'contains' || op === 'tag') {
        pred[op] = string(opVal, op, 120);
      } else if (op === 'from' || op === 'through') {
        pred[op] = string(opVal, op, 20);
      } else if (op === 'in') {
        if (!Array.isArray(opVal) || opVal.length === 0 || opVal.length > 20 || !opVal.every(isScalar)) {
          throw new ConnectorError('invalid', 'in expects a non-empty array of up to 20 scalars.');
        }
        pred.in = opVal;
      }
    }
    out[key] = pred;
  }
  return out;
}

const asText = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return textValue(value as Value);
};

function compareScalar(actual: unknown, expected: string | number): number | undefined {
  if (typeof expected === 'number') {
    const num = typeof actual === 'number' ? actual : typeof actual === 'string' && actual.trim() ? Number(actual) : NaN;
    return Number.isFinite(num) ? num - expected : undefined;
  }
  const str = actual === null || actual === undefined ? undefined : asText(actual);
  if (str === undefined) return undefined;
  return str.localeCompare(expected);
}

function scalarEquals(actual: unknown, expected: FilterScalar): boolean {
  if (expected === null) return actual === null || actual === undefined || actual === '';
  if (Array.isArray(actual)) return actual.some((item) => scalarEquals(item, expected));
  if (typeof expected === 'string') return fold(asText(actual)) === fold(expected);
  return actual === expected;
}

function matchesPredicate(actual: unknown, pred: FilterPredicate): boolean {
  if (pred.eq !== undefined && !scalarEquals(actual, pred.eq)) return false;
  if (pred.ne !== undefined && scalarEquals(actual, pred.ne)) return false;
  if (pred.in !== undefined && !pred.in.some((item) => scalarEquals(actual, item))) return false;
  if (pred.contains !== undefined) {
    const hay = Array.isArray(actual) ? actual.map(asText).join(' ') : asText(actual);
    if (!fold(hay).includes(fold(pred.contains))) return false;
  }
  if (pred.tag !== undefined) {
    const wanted = fold(pred.tag.replace(/^#/, ''));
    const tags = Array.isArray(actual) ? actual.map((t) => fold(asText(t).replace(/^#/, ''))) : tokens(asText(actual));
    if (!tags.some((t) => t === wanted || t.startsWith(wanted + '/'))) return false;
  }
  if (pred.gt !== undefined) {
    const cmp = compareScalar(actual, pred.gt);
    if (cmp === undefined || cmp <= 0) return false;
  }
  if (pred.gte !== undefined) {
    const cmp = compareScalar(actual, pred.gte);
    if (cmp === undefined || cmp < 0) return false;
  }
  if (pred.lt !== undefined) {
    const cmp = compareScalar(actual, pred.lt);
    if (cmp === undefined || cmp >= 0) return false;
  }
  if (pred.lte !== undefined) {
    const cmp = compareScalar(actual, pred.lte);
    if (cmp === undefined || cmp > 0) return false;
  }
  if (pred.from !== undefined) {
    const day = /^\d{4}-\d{2}-\d{2}/.exec(asText(actual))?.[0];
    if (!day || day < pred.from) return false;
  }
  if (pred.through !== undefined) {
    const day = /^\d{4}-\d{2}-\d{2}/.exec(asText(actual))?.[0];
    if (!day || day > pred.through) return false;
  }
  return true;
}

function parseFieldsList(raw: unknown, max = 12): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > max) {
    throw new ConnectorError('invalid', `fields must be a non-empty list of up to ${max} field names.`);
  }
  const out: string[] = [];
  for (const item of raw) {
    const name = string(item, 'field', 80).trim();
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

function resolveBaseField(row: BaseRow, view: BaseView, key: string, texts: ReadonlyMap<string, string>): unknown {
  const lower = key.toLowerCase();
  if (lower === 'path' || lower === 'file.path') return row.path;
  if (lower === 'name' || lower === 'file.name') return view.value(row, 'file.name');
  if (lower === 'folder' || lower === 'file.folder') return view.value(row, 'file.folder');
  if (lower === 'tags' || lower === 'file.tags') return view.value(row, 'file.tags');
  if (lower === 'rev') {
    const text = texts.get(row.path);
    return text !== undefined ? noteRevision(text) : undefined;
  }
  const col = view.columns.find((c) => c.property === key || c.property === `note.${key}` || c.label.toLowerCase() === lower);
  if (col) return view.value(row, col.property);
  if (Object.hasOwn(row.properties, key)) return row.properties[key];
  const ciKey = Object.keys(row.properties).find((k) => k.toLowerCase() === lower);
  if (ciKey) return row.properties[ciKey];
  return view.value(row, key.includes('.') ? key : `note.${key}`);
}

function projectCell(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') return value.slice(0, 180);
  if (Array.isArray(value)) return value.slice(0, 12).map((item) => textValue(item as Value).slice(0, 60));
  return textValue(value as Value).slice(0, 180);
}

function paginateWithBudget<T>(
  items: readonly T[],
  start: number,
  limit: number,
  project: (item: T) => unknown,
  charBudget = PAGE_CHAR_TARGET,
): { projected: unknown[]; nextOffset?: number } {
  const slice = items.slice(start, start + limit);
  const projected: unknown[] = [];
  let used = 0;
  for (let i = 0; i < slice.length; i++) {
    const row = project(slice[i]!);
    const len = JSON.stringify(row).length + 1;
    if (projected.length > 0 && used + len > charBudget) {
      return { projected, nextOffset: start + i };
    }
    projected.push(row);
    used += len;
  }
  const end = start + slice.length;
  return { projected, nextOffset: end < items.length ? end : undefined };
}

/**
 * Queries a Base view with backward-compatible v1 defaults plus bounded typed filters,
 * date bounds, field projection, compact header+row output, and revision-bound cursors.
 */
export function queryBaseCollection(
  work: Workspace,
  path: string,
  source: string,
  args: Fields,
  cursors: CursorStore,
): Record<string, unknown> {
  const { context, exclusions } = work;
  const exclude = excludedFromVault(exclusions ?? []);
  const eligibleFiles = context.files.filter((f) => !exclude(f.path));
  const rows = baseRows(eligibleFiles, context.texts);
  const base = parseBase(source, { path, rows });
  const view = args.view ? base.views.find((v) => v.name === args.view) : base.views[0];
  if (!view || view.unavailable) throw new ConnectorError('not_found', 'Choose a supported Base view.', { path });

  const hasEnhanced =
    args.filter !== undefined ||
    args.fields !== undefined ||
    args.format !== undefined ||
    args.from !== undefined ||
    args.through !== undefined ||
    args.cursor !== undefined ||
    args.include_meta !== undefined;

  // Preserve 100% v1 output shape when only v1 fields are passed
  if (!hasEnhanced) {
    const columns = view.columns.slice(0, 10);
    return {
      views: base.views.map((v) => v.name),
      columns: columns.map((c) => c.label),
      ...page(queryBase(rows, view), args, (row) => [
        row.path,
        ...columns.map((c) => textValue(view.value(row, c.property)).slice(0, 180)),
      ]),
    };
  }

  const filter = parseTypedFilter(args.filter);
  const fields = parseFieldsList(args.fields);
  const from = args.from !== undefined ? iso(relative(args.from, context.now, context.calendarTimeZone)) : undefined;
  const through = args.through !== undefined ? iso(relative(args.through, context.now, context.calendarTimeZone)) : undefined;
  const format = args.format === undefined ? 'compact' : string(args.format, 'format', 16);
  if (format !== 'compact' && format !== 'full') throw new ConnectorError('invalid', 'format must be compact or full.');
  const limit = int(args.limit ?? 6, 1, 20);

  let matched = queryBase(rows, view);
  if (filter) {
    matched = matched.filter((row) =>
      Object.entries(filter).every(([key, pred]) => matchesPredicate(resolveBaseField(row, view, key, context.texts), pred)),
    );
  }
  if (from || through) {
    matched = matched.filter((row) => {
      const candidate = resolveBaseField(row, view, 'date', context.texts);
      const day = /^\d{4}-\d{2}-\d{2}/.exec(asText(candidate))?.[0];
      if (!day) return false;
      if (from && day < from) return false;
      if (through && day > through) return false;
      return true;
    });
  }

  // Context revision binds cursors to Base source, exclusions, and matched note revisions
  const contextRev = noteRevision(
    `${source}\n${(exclusions ?? []).join(',')}\n${matched.map((r) => `${r.path}:${noteRevision(context.texts.get(r.path) ?? '')}`).join('|')}`,
  );
  const queryKey = JSON.stringify({ path, view: view.name, filter, fields, from, through, format });
  const nowMs = context.now.getTime();
  const start = args.cursor !== undefined
    ? cursors.resolve(string(args.cursor, 'cursor', 64), { op: 'base', contextRev, queryKey, nowMs })
    : int(args.offset ?? 0, 0, 1_000_000);

  // Determine projected columns. In compact mode with fields, always lead with path and include rev for direct follow-up set_row.
  const defaultCols = view.columns.slice(0, 10).map((c) => c.property.replace(/^note\./, ''));
  let cols: string[];
  if (fields) {
    cols = [...fields];
    if (format === 'compact') {
      if (!cols.includes('path')) cols.unshift('path');
      if (!cols.includes('rev')) cols.push('rev');
    }
  } else {
    cols = ['path', ...defaultCols];
  }

  if (format === 'full') {
    const { projected, nextOffset } = paginateWithBudget(matched, start, limit, (row) => {
      const rec: Record<string, unknown> = {};
      for (const col of cols) rec[col] = projectCell(resolveBaseField(row, view, col, context.texts));
      return rec;
    });
    const nextCursor = nextOffset !== undefined
      ? cursors.issue({ op: 'base', contextRev, queryKey, offset: nextOffset }, nowMs)
      : undefined;
    return {
      ...(args.include_meta === true ? { views: base.views.map((v) => v.name) } : {}),
      total: matched.length,
      results: projected,
      ...(nextCursor ? { cursor: nextCursor } : {}),
    };
  }

  const { projected, nextOffset } = paginateWithBudget(matched, start, limit, (row) =>
    cols.map((col) => projectCell(resolveBaseField(row, view, col, context.texts))),
  );
  const nextCursor = nextOffset !== undefined
    ? cursors.issue({ op: 'base', contextRev, queryKey, offset: nextOffset }, nowMs)
    : undefined;
  return {
    ...(args.include_meta === true ? { views: base.views.map((v) => v.name) } : {}),
    columns: cols,
    rows: projected,
    ...(nextCursor ? { total: matched.length, cursor: nextCursor } : {}),
  };
}

function libraryEntryDates(entry: MediaEntry, timeZone: string, scope: 'any' | 'consumed' | 'added'): string[] {
  const dates = new Set<string>();
  const addDate = (raw: string | undefined) => {
    if (!raw) return;
    const parsed = parseIsoTimestamp(raw, timeZone);
    if (parsed) {
      dates.add(parsed.day);
      return;
    }
    const day = /^\d{4}-\d{2}-\d{2}/.exec(raw)?.[0];
    if (day) dates.add(day);
  };
  if (scope === 'any' || scope === 'consumed') {
    addDate(entry.dateAt ?? entry.date);
    addDate(entry.startedAt ?? entry.started);
    for (const log of entry.activity ?? []) {
      addDate(log.at ?? log.date);
    }
  }
  if (scope === 'any' || scope === 'added') {
    addDate(entry.addedAt);
  }
  return [...dates].sort();
}

function resolveLibraryField(entry: MediaEntry, key: string, texts: ReadonlyMap<string, string>): unknown {
  switch (key) {
    case 'path': return entry.path;
    case 'kind': return entry.kind;
    case 'title': return entry.title;
    case 'maker': return entry.maker ?? null;
    case 'year': return entry.year ?? null;
    case 'rating': return entry.rating ?? null;
    case 'date': return entry.date ?? null;
    case 'dateAt': return entry.dateAt ?? null;
    case 'started': return entry.started ?? null;
    case 'addedAt': return entry.addedAt ?? null;
    case 'genres': return entry.genres;
    case 'genre': return entry.genres;
    case 'activity_count': return entry.activity?.length ?? 0;
    case 'rev': {
      const text = texts.get(entry.path);
      return text !== undefined ? noteRevision(text) : null;
    }
    default:
      throw new ConnectorError('invalid', `Unsupported library field: ${key}.`);
  }
}

/**
 * Queries the Library collection with v1 defaults plus `from`/`through` date filtering
 * (covering scalar dates, `addedAt`, and timed `### Activity` logs), typed `filter`,
 * `fields` projection, compact column+row output, and revision-bound cursors.
 */
export function queryLibraryCollection(work: Workspace, args: Fields, cursors: CursorStore): Record<string, unknown> {
  if (!work.plugins.library) throw new ConnectorError('disabled', 'Enable Library first.');
  const { context, exclusions } = work;
  const exclude = excludedFromVault(exclusions ?? []);
  const timeZone = context.calendarTimeZone ?? systemCalendarZone();

  const hasEnhanced =
    args.filter !== undefined ||
    args.fields !== undefined ||
    args.format !== undefined ||
    args.from !== undefined ||
    args.through !== undefined ||
    args.date_scope !== undefined ||
    args.cursor !== undefined;

  const words = tokens(args.query === undefined ? '' : string(args.query, 'query'));
  let items = [...work.library.values()]
    .flat()
    .filter((m) => !exclude(m.path) && (!args.kind || args.kind === m.kind)
      && words.every((w) => fold(`${m.title} ${m.maker ?? ''} ${m.genres.join(' ')}`).includes(w)));

  if (!hasEnhanced) {
    return page(items, args, ({ path, kind, title, maker, date, rating }) => ({ path, kind, title, maker, date, rating }));
  }

  const dateScope = args.date_scope === undefined ? 'any' : string(args.date_scope, 'date_scope', 16);
  if (dateScope !== 'any' && dateScope !== 'consumed' && dateScope !== 'added') {
    throw new ConnectorError('invalid', 'date_scope must be any, consumed or added.');
  }
  const from = args.from !== undefined ? iso(relative(args.from, context.now, context.calendarTimeZone)) : undefined;
  const through = args.through !== undefined ? iso(relative(args.through, context.now, context.calendarTimeZone)) : undefined;
  const filter = parseTypedFilter(args.filter);
  const fields = parseFieldsList(args.fields);
  const format = args.format === undefined ? 'compact' : string(args.format, 'format', 16);
  if (format !== 'compact' && format !== 'full') throw new ConnectorError('invalid', 'format must be compact or full.');
  const limit = int(args.limit ?? 6, 1, 20);

  const matchedDate = new Map<string, string>();
  if (from || through) {
    items = items.filter((entry) => {
      const dates = libraryEntryDates(entry, timeZone, dateScope);
      const inRange = dates.filter((d) => (!from || d >= from) && (!through || d <= through));
      if (!inRange.length) return false;
      matchedDate.set(entry.path, inRange[inRange.length - 1]!);
      return true;
    });
    // Sort most recent matching date first, deterministic path tie-break
    items.sort((a, b) => (matchedDate.get(b.path) ?? '').localeCompare(matchedDate.get(a.path) ?? '') || a.path.localeCompare(b.path));
  } else {
    items.sort((a, b) => a.path.localeCompare(b.path));
  }

  if (filter) {
    items = items.filter((entry) =>
      Object.entries(filter).every(([key, pred]) => matchesPredicate(resolveLibraryField(entry, key, context.texts), pred)),
    );
  }

  const contextRev = noteRevision(
    `${(exclusions ?? []).join(',')}\n${items.map((m) => `${m.path}:${m.date ?? ''}:${m.addedAt ?? ''}:${m.activity?.length ?? 0}:${m.rating ?? ''}`).join('|')}`,
  );
  const queryKey = JSON.stringify({ kind: args.kind, query: args.query, from, through, dateScope, filter, fields, format });
  const nowMs = context.now.getTime();
  const start = args.cursor !== undefined
    ? cursors.resolve(string(args.cursor, 'cursor', 64), { op: 'library', contextRev, queryKey, nowMs })
    : int(args.offset ?? 0, 0, 1_000_000);

  const cols = fields ?? ['path', 'kind', 'title', 'maker', 'date', 'rating'];
  const getCell = (entry: MediaEntry, col: string) => {
    if (col === 'date' && matchedDate.has(entry.path)) return matchedDate.get(entry.path)!;
    return resolveLibraryField(entry, col, context.texts);
  };

  if (format === 'full') {
    const { projected, nextOffset } = paginateWithBudget(items, start, limit, (entry) => {
      const rec: Record<string, unknown> = {};
      for (const col of cols) rec[col] = getCell(entry, col);
      return rec;
    });
    const nextCursor = nextOffset !== undefined
      ? cursors.issue({ op: 'library', contextRev, queryKey, offset: nextOffset }, nowMs)
      : undefined;
    return { total: items.length, results: projected, ...(nextCursor ? { cursor: nextCursor } : {}) };
  }

  const { projected, nextOffset } = paginateWithBudget(items, start, limit, (entry) => cols.map((col) => getCell(entry, col)));
  const nextCursor = nextOffset !== undefined
    ? cursors.issue({ op: 'library', contextRev, queryKey, offset: nextOffset }, nowMs)
    : undefined;
  return {
    columns: cols,
    rows: projected,
    ...(nextCursor ? { total: items.length, cursor: nextCursor } : {}),
  };
}

type DigestGroup = 'tasks' | 'habits' | 'captures' | 'media' | 'created' | 'metrics';
const DIGEST_GROUPS = new Set<DigestGroup>(['tasks', 'habits', 'captures', 'media', 'created', 'metrics']);

/**
 * Returns one compact bounded summary for a single local day reusing Part 1's
 * `projectDailyActivity` and `dayOf`, respecting exclusions and disabled plugins.
 */
export function dailyDigest(work: Workspace, args: Fields, cursors: CursorStore, includeAgentInstructions = false): Record<string, unknown> {
  if (!work.plugins.periodic) throw new ConnectorError('disabled', 'Enable Periodic notes first.');
  const { context, plugins } = work;
  const exclude = excludedFromVault(work.exclusions ?? []);
  const timeZone = context.calendarTimeZone ?? systemCalendarZone();
  const targetDate = relative(args.date, context.now, context.calendarTimeZone);
  const dateIso = iso(targetDate);
  const dayEntry = work.dayOf(targetDate);
  if (dayEntry.path && exclude(dayEntry.path)) {
    throw new ConnectorError('denied', 'This date is excluded from agent access.', { path: dayEntry.path });
  }

  let include: DigestGroup[];
  if (args.include !== undefined) {
    if (!Array.isArray(args.include) || args.include.length === 0 || args.include.length > 6) {
      throw new ConnectorError('invalid', 'include must be a non-empty list of tasks, habits, captures, media, created, metrics.');
    }
    include = [];
    for (const item of args.include) {
      if (typeof item !== 'string' || !DIGEST_GROUPS.has(item as DigestGroup)) {
        throw new ConnectorError('invalid', `Unsupported daily_digest group: ${String(item)}.`);
      }
      if (!include.includes(item as DigestGroup)) include.push(item as DigestGroup);
    }
  } else {
    include = ['tasks', 'habits', 'captures', 'media', 'created'];
  }

  const limit = int(args.limit ?? 8, 1, 20);
  const dayText = dayEntry.path ? context.texts.get(dayEntry.path) : undefined;
  const activity = projectDailyActivity({
    date: targetDate,
    dayPath: dayEntry.path,
    dayText,
    files: context.files,
    texts: context.texts,
    library: work.library,
    libraryEnabled: plugins.library,
    isExcluded: exclude,
    timeZone,
  });

  const allTasks = dayEntry.day?.tasks ?? [];
  const allHabits = plugins.habits ? (dayEntry.day?.habits ?? []) : [];
  const allCaptures = activity.items.filter((item) => item.category === 'shared');
  const allMedia = plugins.library ? activity.items.filter((item) => item.category === 'library') : [];
  const hasCreationMeta = context.files.some((f) => typeof f.created === 'number' && Number.isFinite(f.created));
  const allCreated = activity.items.filter((item) => item.category === 'note');

  const contextRev = noteRevision(
    `${dateIso}|${dayEntry.path ?? ''}|${dayText ?? ''}|${allCaptures.length}|${allMedia.length}|${allCreated.length}|${(work.exclusions ?? []).join(',')}`,
  );
  const queryKey = JSON.stringify({ dateIso, include, limit });
  const nowMs = context.now.getTime();
  const start = args.cursor !== undefined
    ? cursors.resolve(string(args.cursor, 'cursor', 64), { op: 'daily_digest', contextRev, queryKey, nowMs })
    : int(args.offset ?? 0, 0, 1_000_000);

  const out: Record<string, unknown> = { date: dateIso };
  if (dayEntry.path) out.path = dayEntry.path;
  if (includeAgentInstructions) {
    const agents = resolveVaultAgentsText(context.files, context.texts, work.exclusions);
    if (agents.present && agents.text !== undefined) {
      out.instructionsHash = instructionsHash(agents.text);
    }
  }

  let hasMore = false;
  const totals: Record<string, number> = {};

  if (include.includes('tasks')) {
    const slice = allTasks.slice(start, start + limit);
    if (start + limit < allTasks.length) { hasMore = true; totals.tasks = allTasks.length; }
    out.tasks = slice.map((t) => (t.minutes ? [t.label, t.done, t.minutes] : [t.label, t.done]));
  }
  if (include.includes('habits') && plugins.habits) {
    const slice = allHabits.slice(start, start + limit);
    if (start + limit < allHabits.length) { hasMore = true; totals.habits = allHabits.length; }
    out.habits = slice.map((h) => (h.habitValue !== undefined ? [h.label, h.done, h.habitValue] : [h.label, h.done]));
  }
  if (include.includes('captures')) {
    const slice = allCaptures.slice(start, start + limit);
    if (start + limit < allCaptures.length) { hasMore = true; totals.captures = allCaptures.length; }
    out.captures = slice.map((c) => {
      const tuple: unknown[] = [c.clock ?? null, c.title.slice(0, 100)];
      if (c.url) tuple.push(c.url);
      return tuple;
    });
  }
  if (include.includes('media') && plugins.library) {
    const slice = allMedia.slice(start, start + limit);
    if (start + limit < allMedia.length) { hasMore = true; totals.media = allMedia.length; }
    out.media = slice.map((m) => (m.clock ? [m.mediaKind ?? 'media', m.title, m.clock] : [m.mediaKind ?? 'media', m.title]));
  }
  if (include.includes('created')) {
    if (!hasCreationMeta && allCreated.length === 0) {
      out.created = null;
    } else {
      const slice = allCreated.slice(start, start + limit);
      if (start + limit < allCreated.length) { hasMore = true; totals.created = allCreated.length; }
      out.created = slice.map((n) => n.path ?? n.title);
    }
  }
  if (include.includes('metrics') && plugins.checkins) {
    const metrics: Record<string, number> = {};
    for (const key of work.metrics) {
      const val = dayEntry.day?.numbers[key];
      if (val !== undefined) metrics[key] = val;
    }
    out.metrics = metrics;
  }

  if (hasMore) {
    out.totals = totals;
    out.cursor = cursors.issue({ op: 'daily_digest', contextRev, queryKey, offset: start + limit }, nowMs);
  }

  return out;
}
