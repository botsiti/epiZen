import { calendarDay } from '../calendarZone';
import { addDays, formatDate, startOfWeek } from '../dates';
import type { AssistantContext } from '../assistant/types';
import { planningDate } from '../assistant/planning';
import { safeNotePath } from '../assistant/changes';
import type { DayEntry } from '../rollup';
import { rollup } from '../rollup';
import type { PluginSettings } from '../plugins';
import type { MediaEntry, MediaKind } from '../library';
import type { LinkIndex } from '../linkIndex';
import type { Habit } from '../habits';
import type { QuestEntry } from '../quests';
import type { TimerState } from '../timer';
import { elapsed, shownSeconds } from '../timer';
import { excludedFromVault } from '../vaultExclusions';
import { ConnectorError } from './errors';
import { noteRevision } from './notes';

export type Fields = Record<string, unknown>;
export interface Workspace {
  context: AssistantContext;
  plugins: PluginSettings;
  dayOf: (date: Date) => DayEntry;
  links: LinkIndex;
  library: ReadonlyMap<MediaKind, MediaEntry[]>;
  habits: Habit[];
  quests: QuestEntry[];
  categories: string[];
  metrics: string[];
  scales: Record<string, number>;
  exclusions?: string[];
  timer: TimerState;
  editing?: string;
  dirtyPaths?: ReadonlySet<string>;
  isPathDirty?: (path: string) => boolean;
}

/** Checks whether a note path is actively open in an editor, holding a dirty draft, or saving. */
export function isPathEditing(work: Workspace, path: string): boolean {
  return work.editing === path || Boolean(work.dirtyPaths?.has(path)) || Boolean(work.isPathDirty?.(path));
}

export function string(value: unknown, name: string, max = 500) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new ConnectorError('invalid', `Expected ${name} (1–${max} characters).`);
  }
  return value;
}
export function int(value: unknown, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new ConnectorError('invalid', `Expected a whole number from ${min} to ${max}.`);
  }
  return value;
}
export const iso = (d: Date) => formatDate(d, 'YYYY-MM-DD');
export function relative(value: unknown, now: Date, timeZone?: string): Date {
  const reference = timeZone ? calendarDay(now.getTime(), timeZone) : now;
  const local = planningDate('', reference);
  if (value === undefined || value === 'today') return local;
  if (value === 'yesterday') return addDays(local, -1);
  if (value === 'tomorrow') return addDays(local, 1);
  if (value === 'last-week') return addDays(startOfWeek(local), -7);
  if (value === '') return local;
  return planningDate(string(value, 'date', 10), reference);
}

export function weekSummary(work: Workspace, date: Date) {
  if (!work.plugins.periodic) throw new ConnectorError('disabled', 'Enable Periodic notes first.');
  const start = startOfWeek(date);
  const exclude = excludedFromVault(work.exclusions ?? []);
  const days = Array.from({ length: 7 }, (_, i) => {
    const entry = work.dayOf(addDays(start, i));
    return entry.path && exclude(entry.path) ? { date: entry.date } : entry;
  });
  const week = rollup(days);
  const stats = (day: DayEntry['day']) => day && ({
    minutes: day.totals.logged, tasks: [day.totals.tasksDone, day.totals.tasks],
    ...(work.plugins.habits ? { habits: [day.totals.habitsDone, day.totals.habits] } : {}),
  });
  return {
    from: iso(start), through: iso(addDays(start, 6)), daysLogged: week.noted,
    minutes: week.totals.logged, tasks: [week.totals.tasksDone, week.totals.tasks],
    ...(work.plugins.habits ? { habits: [week.totals.habitsDone, week.totals.habits] } : {}),
    ...(work.plugins.checkins ? { averages: Object.fromEntries(work.metrics.map(key => [key, week.average(key)])) } : {}),
    categories: week.byCategory.slice(0, 8).map(([category, minutes]) => ({ name: category.name, color: category.color, minutes })),
    days: days.map(entry => ({ date: iso(entry.date), path: entry.path, ...stats(entry.day) })),
  };
}
export type WeekSummary = ReturnType<typeof weekSummary>;

const fold = (s: string) => s.normalize('NFKC').toLocaleLowerCase();
const tokens = (s: string) => fold(s).match(/[\p{L}\p{N}]+/gu) ?? [];

export type SearchField = 'path' | 'excerpt' | 'line' | 'rev';
const SEARCH_FIELDS = new Set<SearchField>(['path', 'excerpt', 'line', 'rev']);

export function parseSearchFields(raw: unknown): SearchField[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 4) {
    throw new ConnectorError('invalid', 'fields must be a non-empty list of path, excerpt, line, rev.');
  }
  const out: SearchField[] = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !SEARCH_FIELDS.has(item as SearchField)) {
      throw new ConnectorError('invalid', `Unsupported search field: ${String(item)}.`);
    }
    if (!out.includes(item as SearchField)) out.push(item as SearchField);
  }
  return out;
}

function lineAtOffset(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

export function projectSearchMatches(
  matches: readonly { path: string; snippet: string }[],
  texts: ReadonlyMap<string, string>,
  args: Fields,
) {
  const fields = parseSearchFields(args.fields);
  const contextChars = args.context_chars === undefined ? 180 : int(args.context_chars, 0, 200);
  if (fields && fields.length === 1 && fields[0] === 'path') {
    const start = int(args.offset ?? 0, 0, 1_000_000);
    const limit = int(args.limit ?? 6, 1, 20);
    const paths = matches.slice(start, start + limit).map(m => m.path);
    return { total: matches.length, paths, ...(start + limit < matches.length ? { next: start + limit } : {}) };
  }
  return page(matches, args, m => {
    if (!fields) return { path: m.path, excerpt: m.snippet.slice(0, contextChars) || undefined };
    const out: Record<string, unknown> = {};
    const text = texts.get(m.path);
    for (const f of fields) {
      if (f === 'path') out.path = m.path;
      else if (f === 'excerpt' && m.snippet && contextChars > 0) out.excerpt = m.snippet.slice(0, contextChars);
      else if (f === 'rev' && text !== undefined) out.rev = noteRevision(text);
      else if (f === 'line' && text !== undefined && m.snippet) {
        const needle = m.snippet.trim().slice(0, 32);
        const at = needle ? text.indexOf(needle) : -1;
        if (at >= 0) out.line = lineAtOffset(text, at);
      }
    }
    return out;
  });
}

/** Build once on demand. Keep postings and small excerpts on this Mac.
 * Re-index only changed paths when Epizen replaces the note snapshot. */
export class VaultIndex {
  private documents = new Map<string, { text: string; words: Set<string> }>();
  private postings = new Map<string, Set<string>>();
  private last?: AssistantContext['texts'];
  private files?: AssistantContext['files'];
  private exclusions?: string[];
  private index({ context, exclusions }: Workspace) {
    if (this.last === context.texts && this.files === context.files && this.exclusions === exclusions) return;
    const excluded = excludedFromVault(exclusions ?? []);
    const present = new Set(context.files.filter(f => !excluded(f.path)).map(f => f.path));
    for (const [path, old] of this.documents) {
      if (present.has(path) && old.text === (context.texts.get(path) ?? '')) continue;
      for (const word of old.words) {
        const entries = this.postings.get(word)!;
        entries.delete(path);
        if (!entries.size) this.postings.delete(word);
      }
      this.documents.delete(path);
    }
    for (const path of present) {
      if (this.documents.has(path)) continue;
      const text = context.texts.get(path) ?? '';
      const words = new Set([...tokens(path), ...tokens(text)]);
      for (const word of words) {
        const entries = this.postings.get(word) ?? new Set<string>();
        entries.add(path);
        this.postings.set(word, entries);
      }
      this.documents.set(path, { text, words });
    }
    this.last = context.texts;
    this.files = context.files;
    this.exclusions = exclusions;
  }
  find(work: Workspace, args: Fields) {
    if (!work.plugins.search) throw new ConnectorError('disabled', 'Enable Search first.');
    const q = string(args.query, 'query', 250);
    const words = [...new Set(tokens(q))];
    if (!words.length || words.length > 16) throw new ConnectorError('invalid', 'Use 1–16 search words.');
    const fields = parseSearchFields(args.fields);
    const contextChars = args.context_chars === undefined ? 185 : int(args.context_chars, 0, 200);
    this.index(work);
    const hits = words.map(word => this.postings.get(word)).sort((a, b) => (a?.size ?? 0) - (b?.size ?? 0));
    const results = [...(hits[0] ?? [])].filter(path => hits.every(hit => hit?.has(path)));
    const rank = (path: string) => words.filter(w => fold(path).includes(w)).length;
    results.sort((a, b) => rank(b) - rank(a) || a.localeCompare(b));
    if (fields && fields.length === 1 && fields[0] === 'path') {
      const start = int(args.offset ?? 0, 0, 1_000_000);
      const limit = int(args.limit ?? 6, 1, 20);
      const paths = results.slice(start, start + limit);
      return { total: results.length, paths, ...(start + limit < results.length ? { next: start + limit } : {}) };
    }
    return page(results, args, path => {
      const source = this.documents.get(path)!.text;
      const at = fold(source).indexOf(words[0]!);
      if (!fields) {
        return { path, ...(at < 0 ? {} : { excerpt: source.slice(Math.max(0, at - 55), at + 130).trim() }) };
      }
      const out: Record<string, unknown> = {};
      for (const f of fields) {
        if (f === 'path') out.path = path;
        else if (f === 'excerpt' && at >= 0 && contextChars > 0) {
          const half = Math.floor(contextChars / 3);
          out.excerpt = source.slice(Math.max(0, at - half), at + (contextChars - half)).trim();
        } else if (f === 'line' && at >= 0) out.line = lineAtOffset(source, at);
        else if (f === 'rev') out.rev = noteRevision(source);
      }
      return out;
    });
  }
}

export function page<T>(items: readonly T[], args: Fields, project: (item: T) => unknown) {
  const start = int(args.offset ?? 0, 0, 1_000_000);
  const limit = int(args.limit ?? 6, 1, 20);
  const results = items.slice(start, start + limit).map(project);
  return { total: items.length, results, next: start + limit < items.length ? start + limit : undefined };
}

export function localQuery(work: Workspace, operation: string, args: Fields, index: VaultIndex) {
  const { context, plugins } = work;
  const date = () => relative(args.date, context.now, context.calendarTimeZone);
  const exclude = excludedFromVault(work.exclusions ?? []);
  switch (operation) {
    case 'find': return index.find(work, args);
    case 'links': {
      if (!plugins.graph) throw new ConnectorError('disabled', 'Enable Graph first.');
      const path = safeNotePath(string(args.path, 'path', 1024));
      return { incoming: page((work.links.backlinks.get(path) ?? []).filter(link => !exclude(link.from)), args, link => link.from),
        outgoing: page((work.links.outgoing.get(path) ?? []).filter(link => !exclude(link)), args, name => name) };
    }
    case 'library': {
      if (!plugins.library) throw new ConnectorError('disabled', 'Enable Library first.');
      const words = tokens(args.query === undefined ? '' : string(args.query, 'query'));
      const kinds = [...work.library.values()].flat().filter(m => !exclude(m.path) && (!args.kind || args.kind === m.kind)
        && words.every(w => fold(`${m.title} ${m.maker ?? ''} ${m.genres.join(' ')}`).includes(w)));
      return page(kinds, args, ({ path, kind, title, maker, date, rating }) => ({ path, kind, title, maker, date, rating }));
    }
    case 'day': {
      if (!plugins.periodic) throw new ConnectorError('disabled', 'Enable Periodic notes first.');
      const entry = work.dayOf(date());
      if (entry.path && exclude(entry.path)) throw new ConnectorError('denied', 'This date is excluded from agent access.');
      return { date: iso(entry.date), path: entry.path, summary: entry.day?.summary?.slice(0, 240),
        tasks: page(entry.day?.tasks ?? [], args, t => ({ label: t.label, category: t.category?.name, line: t.line, done: t.done, minutes: t.minutes, steps: t.subtasks.length || undefined })),
        habits: plugins.habits ? page(entry.day?.habits ?? [], args, h => ({ id: h.habitId, label: h.label, done: h.done, value: h.habitValue })) : undefined,
        metrics: plugins.checkins ? Object.fromEntries(work.metrics.map(key => [key, entry.day?.numbers[key]])) : undefined };
    }
    case 'quests': {
      if (!plugins.quests) throw new ConnectorError('disabled', 'Enable Quests first.');
      return page(work.quests.filter(item => !exclude(item.quest.path)), args, ({ quest: q }) => ({ path: q.path, title: q.title, done: q.done, target: q.target, current: q.current, deadline: q.deadline }));
    }
    case 'timer': {
      if (!plugins.timer) throw new ConnectorError('disabled', 'Enable Focus timer first.');
      const { session, pendingBreak, rest } = work.timer;
      if (session?.task.vault !== context.root && session) throw new ConnectorError('scope_changed', 'The current session belongs to another vault.');
      return session ? { mode: session.mode, label: session.task.label, paused: session.pausedAt !== undefined,
        seconds: shownSeconds(session, context.now.getTime()), elapsed: Math.floor(elapsed(session, context.now.getTime()) / 1000) }
        : { mode: pendingBreak ? 'break-ready' : rest ? 'break' : 'idle' };
    }
    default: throw new ConnectorError('invalid', 'Unknown query. Use epizen_context to list operations.');
  }
}
