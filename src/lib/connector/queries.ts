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
}

export function string(value: unknown, name: string, max = 500) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error(`Expected ${name} (1–${max} characters).`);
  return value;
}
export function int(value: unknown, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new Error(`Expected a whole number from ${min} to ${max}.`);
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
  if (!work.plugins.periodic) throw new Error('Enable Periodic notes first.');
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
    if (!work.plugins.search) throw new Error('Enable Search first.');
    const q = string(args.query, 'query', 250);
    const words = [...new Set(tokens(q))];
    if (!words.length || words.length > 16) throw new Error('Use 1–16 search words.');
    this.index(work);
    const hits = words.map(word => this.postings.get(word)).sort((a, b) => (a?.size ?? 0) - (b?.size ?? 0));
    const results = [...(hits[0] ?? [])].filter(path => hits.every(hit => hit?.has(path)));
    const rank = (path: string) => words.filter(w => fold(path).includes(w)).length;
    results.sort((a, b) => rank(b) - rank(a) || a.localeCompare(b));
    return page(results, args, path => {
      const source = this.documents.get(path)!.text;
      const at = fold(source).indexOf(words[0]!);
      return { path, ...(at < 0 ? {} : { excerpt: source.slice(Math.max(0, at - 55), at + 130).trim() }) };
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
      if (!plugins.graph) throw new Error('Enable Graph first.');
      const path = safeNotePath(string(args.path, 'path', 1024));
      return { incoming: page((work.links.backlinks.get(path) ?? []).filter(link => !exclude(link.from)), args, link => link.from),
        outgoing: page((work.links.outgoing.get(path) ?? []).filter(link => !exclude(link)), args, name => name) };
    }
    case 'library': {
      if (!plugins.library) throw new Error('Enable Library first.');
      const words = tokens(args.query === undefined ? '' : string(args.query, 'query'));
      const kinds = [...work.library.values()].flat().filter(m => !exclude(m.path) && (!args.kind || args.kind === m.kind)
        && words.every(w => fold(`${m.title} ${m.maker ?? ''} ${m.genres.join(' ')}`).includes(w)));
      return page(kinds, args, ({ path, kind, title, maker, date, rating }) => ({ path, kind, title, maker, date, rating }));
    }
    case 'day': {
      if (!plugins.periodic) throw new Error('Enable Periodic notes first.');
      const entry = work.dayOf(date());
      if (entry.path && exclude(entry.path)) throw new Error('This date is excluded from agent access.');
      return { date: iso(entry.date), path: entry.path, summary: entry.day?.summary?.slice(0, 240),
        tasks: page(entry.day?.tasks ?? [], args, t => ({ label: t.label, category: t.category?.name, line: t.line, done: t.done, minutes: t.minutes, steps: t.subtasks.length || undefined })),
        habits: plugins.habits ? page(entry.day?.habits ?? [], args, h => ({ id: h.habitId, label: h.label, done: h.done, value: h.habitValue })) : undefined,
        metrics: plugins.checkins ? Object.fromEntries(work.metrics.map(key => [key, entry.day?.numbers[key]])) : undefined };
    }
    case 'quests': {
      if (!plugins.quests) throw new Error('Enable Quests first.');
      return page(work.quests.filter(item => !exclude(item.quest.path)), args, ({ quest: q }) => ({ path: q.path, title: q.title, done: q.done, target: q.target, current: q.current, deadline: q.deadline }));
    }
    case 'timer': {
      if (!plugins.timer) throw new Error('Enable Focus timer first.');
      const { session, pendingBreak, rest } = work.timer;
      if (session?.task.vault !== context.root && session) throw new Error('The current session belongs to another vault.');
      return session ? { mode: session.mode, label: session.task.label, paused: session.pausedAt !== undefined,
        seconds: shownSeconds(session, context.now.getTime()), elapsed: Math.floor(elapsed(session, context.now.getTime()) / 1000) }
        : { mode: pendingBreak ? 'break-ready' : rest ? 'break' : 'idle' };
    }
    default: throw new Error('Unknown query. Use epizen_context to list operations.');
  }
}
