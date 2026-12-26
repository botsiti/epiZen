import type { Settings, VaultFile } from './api';
import { checkInSettings } from './plugins';
import { addDays, addMonths, day, formatDate, parseDate, startOfMonth, startOfWeek } from './dates';
import { noteFolder } from './links';
import { frontmatterHeader, parseNote } from './frontmatter';
import { dateInName, type DateOrder, type PeriodDate } from './periodicNames';

export type Period = 'day' | 'week' | 'month';
export const PERIODS: Period[] = ['day', 'week', 'month'];

export interface PeriodSettings {
  /** Vault folder the notes go in; `''` is the top of the vault. */
  folder: string;
  /** moment.js format of the note name, as in Obsidian's daily notes settings. */
  format: string;
  /** Legacy setting, retained for compatibility; new notes use built-in text. */
  template: string;
  /** Previous locations/names remain readable after changing how future notes are created. */
  history?: { folder: string; format: string }[];
}
export type PeriodicSettings = Record<Period, PeriodSettings>;

/** Obsidian's own defaults (the daily notes and periodic notes plugins). */
export const DEFAULT_PERIODIC: PeriodicSettings = {
  day: { folder: '', format: 'YYYY-MM-DD', template: '' },
  week: { folder: '', format: 'gggg-[W]ww', template: '' },
  month: { folder: '', format: 'YYYY-MM', template: '' },
};

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** The periodic notes setup kept in the app's settings, with Obsidian's defaults for whatever is missing. */
export function periodicSettings(settings: Settings): PeriodicSettings {
  const stored = record(settings.periodic);
  const read = (period: Period): PeriodSettings => {
    const value = record(stored[period]);
    const text = (key: 'folder' | 'format' | 'template') => (typeof value[key] === 'string' ? value[key] : DEFAULT_PERIODIC[period][key]);
    const history = Array.isArray(value.history) ? value.history.filter((entry): entry is { folder: string; format: string } => typeof record(entry).folder === 'string' && typeof record(entry).format === 'string') : [];
    return { folder: text('folder'), format: text('format') || DEFAULT_PERIODIC[period].format, template: text('template'), ...(history.length ? { history } : {}) };
  };
  return { day: read('day'), week: read('week'), month: read('month') };
}

export const startOfPeriod = (period: Period, date: Date) =>
  period === 'day' ? date : period === 'week' ? startOfWeek(date) : startOfMonth(date);

const cleanFolder = (folder: string) => folder.trim().replace(/^\/+|\/+$/g, '');

const LEADING_HEADING_RE = /^#{1,2} ([^\r\n]+)(?:\r?\n|$)/;

interface CompiledPeriodicLocation {
  readonly period: Period;
  readonly folder: string;
  readonly prefix: string;
  readonly format: string;
}

interface CompiledPeriodicSettings {
  readonly locations: readonly CompiledPeriodicLocation[];
  readonly nonEmptyFolders: readonly string[];
}

const compiledSettingsCache = new WeakMap<PeriodicSettings, CompiledPeriodicSettings>();

function compilePeriodicSettings(settings: PeriodicSettings): CompiledPeriodicSettings {
  const cached = compiledSettingsCache.get(settings);
  if (cached) return cached;
  const raw: CompiledPeriodicLocation[] = [];
  const nonEmpty: string[] = [];
  for (const period of PERIODS) {
    const ps = settings[period];
    if (ps.history) {
      for (const entry of ps.history) {
        const folder = cleanFolder(entry.folder);
        const prefix = folder ? `${folder}/` : '';
        raw.push({ period, folder, prefix, format: entry.format });
        if (prefix && !nonEmpty.includes(prefix)) nonEmpty.push(prefix);
      }
    }
    const folder = cleanFolder(ps.folder);
    const prefix = folder ? `${folder}/` : '';
    raw.push({ period, folder, prefix, format: ps.format });
    if (prefix && !nonEmpty.includes(prefix)) nonEmpty.push(prefix);
  }
  raw.sort((a, b) => b.folder.length - a.folder.length);
  const compiled: CompiledPeriodicSettings = { locations: raw, nonEmptyFolders: nonEmpty };
  compiledSettingsCache.set(settings, compiled);
  return compiled;
}

function isMarkdownPath(path: string): boolean {
  const len = path.length;
  if (len <= 3 || path.charCodeAt(len - 3) !== 46) return false;
  const m = path.charCodeAt(len - 2) | 32;
  const d = path.charCodeAt(len - 1) | 32;
  return m === 109 && d === 100;
}

function matchesKeywordAt(text: string, pos: number, end: number, word: string): boolean {
  const wLen = word.length;
  if (pos + wLen > end) return false;
  for (let i = 0; i < wLen; i += 1) {
    if ((text.charCodeAt(pos + i) | 32) !== word.charCodeAt(i)) return false;
  }
  let after = pos + wLen;
  if (after < end && (text.charCodeAt(after) === 39 || text.charCodeAt(after) === 34)) after += 1;
  while (after < end && (text.charCodeAt(after) === 32 || text.charCodeAt(after) === 9)) after += 1;
  return after < end && text.charCodeAt(after) === 58;
}

/** Zero-allocation scan of leading YAML frontmatter for `period:`, `type:`, or `date:` keys. */
function hasPeriodicFrontmatterKey(text: string): boolean {
  const bomOffset = text.startsWith('\uFEFF') ? 1 : 0;
  if (!text.startsWith('---\n', bomOffset) && !text.startsWith('---\r\n', bomOffset)) return false;
  let pos = text.indexOf('\n', bomOffset) + 1;
  const len = text.length;
  while (pos <= len) {
    const nl = text.indexOf('\n', pos);
    const rawEnd = nl === -1 ? len : nl;
    const end = rawEnd > pos && text.charCodeAt(rawEnd - 1) === 13 ? rawEnd - 1 : rawEnd;
    if (end >= pos + 3 && text.charCodeAt(pos) === 45 && text.charCodeAt(pos + 1) === 45 && text.charCodeAt(pos + 2) === 45) {
      let onlySpace = true;
      for (let i = pos + 3; i < end; i += 1) {
        const c = text.charCodeAt(i);
        if (c !== 32 && c !== 9) { onlySpace = false; break; }
      }
      if (onlySpace) return false;
    }
    let start = pos;
    while (start < end && (text.charCodeAt(start) === 32 || text.charCodeAt(start) === 9)) start += 1;
    if (start < end) {
      let keyStart = start;
      const q = text.charCodeAt(keyStart);
      if (q === 39 || q === 34) keyStart += 1;
      if (keyStart < end) {
        const first = text.charCodeAt(keyStart) | 32;
        if (
          (first === 112 && matchesKeywordAt(text, keyStart, end, 'period'))
          || (first === 116 && matchesKeywordAt(text, keyStart, end, 'type'))
          || (first === 100 && matchesKeywordAt(text, keyStart, end, 'date'))
        ) {
          // Confirm the frontmatter actually closes before trusting the key.
          return frontmatterHeader(text) !== undefined;
        }
      }
    }
    if (nl === -1) break;
    pos = nl + 1;
  }
  return false;
}

/**
 * Returns true if `text` can change `periodOf(path, settings, text)` relative to `text = undefined`:
 * either frontmatter contains `period`/`type`/`date`, or `path` sits inside a non-empty periodic folder
 * where a leading heading date is considered.
 */
export function mayPeriodicDependOnText(path: string, settings: PeriodicSettings, text: string | undefined): boolean {
  if (!text) return false;
  const compiled = compilePeriodicSettings(settings);
  for (let i = 0; i < compiled.nonEmptyFolders.length; i += 1) {
    if (path.startsWith(compiled.nonEmptyFolders[i]!)) return true;
  }
  return hasPeriodicFrontmatterKey(text);
}

/** Where the note for that day, week or month belongs. A format may hold folders of its own (`YYYY/MM/DD`). */
export function periodicPath(period: Period, date: Date, settings: PeriodicSettings): string {
  const { folder, format } = settings[period];
  const name = `${formatDate(startOfPeriod(period, date), format)}.md`;
  return cleanFolder(folder) ? `${cleanFolder(folder)}/${name}` : name;
}

export interface PeriodicRecognition {
  dateOrder: DateOrder;
  /** Explicit links, stored only in app settings. null leaves a note out of the calendar. */
  dates: Record<string, { period: Period; date: string } | null>;
  /** One chosen note per date when an import contains duplicates. */
  preferred: Record<string, string>;
}
export const DEFAULT_RECOGNITION: PeriodicRecognition = { dateOrder: 'dmy', dates: {}, preferred: {} };
export function recognitionSettings(value: unknown): PeriodicRecognition {
  const stored = record(value);
  const dates: PeriodicRecognition['dates'] = {};
  for (const [path, entry] of Object.entries(record(stored.dates))) {
    const item = record(entry);
    if (entry === null) dates[path] = null;
    else if (PERIODS.includes(item.period as Period) && typeof item.date === 'string' && parseDate(item.date, 'YYYY-MM-DD')) dates[path] = { period: item.period as Period, date: item.date };
  }
  return { dateOrder: stored.dateOrder === 'mdy' ? 'mdy' : 'dmy', dates, preferred: Object.fromEntries(Object.entries(record(stored.preferred)).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) };
}

/** Recognizes old notes without changing their contents or requiring the future naming pattern. */
export function periodOf(path: string, settings: PeriodicSettings, text = '', recognition = DEFAULT_RECOGNITION): PeriodDate | undefined {
  if (!isMarkdownPath(path)) return undefined;
  if (Object.hasOwn(recognition.dates, path)) {
    const linked = recognition.dates[path];
    const date = linked && parseDate(linked.date, 'YYYY-MM-DD');
    return linked && date ? { period: linked.period, date: startOfPeriod(linked.period, date) } : undefined;
  }
  const needsYaml = text.length > 0 && hasPeriodicFrontmatterKey(text);
  const fm = !needsYaml && text.length > 0 ? frontmatterHeader(text) : undefined;
  const { properties, body } = needsYaml
    ? parseNote(text)
    : { properties: {} as Record<string, unknown>, body: fm ? text.slice(fm.bodyStart) : text };
  const declared = needsYaml
    ? PERIODS.find((period) => properties.period === period || properties.type === ({ day: 'daily', week: 'weekly', month: 'monthly' }[period]))
    : undefined;
  const dateProperty = needsYaml && typeof properties.date === 'string' ? properties.date.replace(/T.*$/, '') : '';
  const metadata = dateProperty ? (parseDate(dateProperty, 'YYYY-MM-DD') ?? dateInName(dateProperty, recognition.dateOrder)?.date) : undefined;
  if (declared && metadata) return { period: declared, date: startOfPeriod(declared, metadata) };
  // Language records use dated filenames even when the vault root is a historical journal folder.
  if (needsYaml && typeof properties.type === 'string' && properties.type.startsWith('language-')) return undefined;

  const compiled = compilePeriodicSettings(settings);
  let locations: readonly CompiledPeriodicLocation[];
  if (compiled.nonEmptyFolders.length === 0) {
    locations = compiled.locations;
  } else {
    const matched: CompiledPeriodicLocation[] = [];
    for (let i = 0; i < compiled.locations.length; i += 1) {
      const loc = compiled.locations[i]!;
      if (!loc.prefix || path.startsWith(loc.prefix)) matched.push(loc);
    }
    locations = matched;
  }
  if (!locations.length) return undefined;

  const pathNoExt = path.slice(0, -3);
  const slash = pathNoExt.lastIndexOf('/');
  const title = slash >= 0 ? pathNoExt.slice(slash + 1) : pathNoExt;
  const hinted = dateInName(title, recognition.dateOrder);

  if (metadata) {
    // Metadata gives arbitrarily named notes a date, but a generic library's `date` isn't a daily note.
    const topLen = locations[0]!.folder.length;
    const kinds: Period[] = [];
    for (const loc of locations) {
      if (loc.folder.length === topLen && !kinds.includes(loc.period)) kinds.push(loc.period);
    }
    const metadataFolders: Period[] = [];
    for (const { period, prefix, format } of locations) {
      const parent = noteFolder(`${prefix}${formatDate(metadata, format)}.md`);
      if (parent && path.startsWith(`${parent}/`) && !metadataFolders.includes(period)) metadataFolders.push(period);
    }
    if (kinds.length === 1 || metadataFolders.length === 1 || hinted || !path.includes('/')) {
      const namedPeriod = locations.some(({ period }) => period === hinted?.period) ? hinted?.period : undefined;
      const period = declared ?? (metadataFolders.length === 1 ? metadataFolders[0] : namedPeriod ?? (kinds.length === 1 ? kinds[0] : 'day'));
      if (period) return { period, date: startOfPeriod(period, metadata) };
    }
  }

  for (const { period, prefix, format } of locations) {
    const below = prefix ? pathNoExt.slice(prefix.length) : pathNoExt;
    const date = parseDate(title, format) ?? (below !== title ? parseDate(below, format) : undefined);
    if (date) return hinted?.period === 'day' && period === 'day' ? hinted : { period, date: startOfPeriod(period, date) };
  }

  let cachedBelowKey: string | undefined;
  let cachedBelowResult: PeriodDate | undefined;
  let headingComputed = false;
  let fromHeading: PeriodDate | undefined;

  for (const { period, folder, prefix } of locations) {
    const below = prefix ? pathNoExt.slice(prefix.length) : pathNoExt;
    let found = hinted;
    if (!found) {
      if (below === title) {
        found = undefined;
      } else if (cachedBelowKey === below) {
        found = cachedBelowResult;
      } else {
        cachedBelowKey = below;
        cachedBelowResult = dateInName(below, recognition.dateOrder);
        found = cachedBelowResult;
      }
    }
    if (found?.period === period) return found;
    // Only a leading date heading counts inside a configured periodic folder, never a date in prose.
    if (folder && body) {
      if (!headingComputed) {
        headingComputed = true;
        const heading = LEADING_HEADING_RE.exec(body.trimStart())?.[1];
        fromHeading = heading ? dateInName(heading, recognition.dateOrder) : undefined;
      }
      if (fromHeading?.period === period) return fromHeading;
    }
  }
  return undefined;
}

/** Keep exact historical patterns for unusual names, automatically, when preferences change. */
export function rememberPeriodic(previous: PeriodicSettings, next: PeriodicSettings): PeriodicSettings {
  const result = { ...next };
  for (const period of PERIODS) {
    const old = previous[period], current = next[period];
    if (old.folder === current.folder && old.format === current.format) continue;
    const history = [...(old.history ?? []), { folder: old.folder, format: old.format }];
    result[period] = { ...current, history: history.filter((item, index) => history.findIndex((other) => other.folder === item.folder && other.format === item.format) === index) };
  }
  return result;
}

/** Which day, week or month a link's target names, wherever that note is or would be. */
export function periodOfName(name: string, settings: PeriodicSettings): { period: Period; date: Date } | undefined {
  const target = name.trim().replace(/\.md$/i, '');
  for (const period of PERIODS) {
    const { folder, format } = settings[period];
    const prefix = cleanFolder(folder);
    const relative = prefix && target.startsWith(`${prefix}/`) ? target.slice(prefix.length + 1) : target;
    const date = parseDate(relative, format) ?? (!target.includes('/') && format.includes('/') ? parseDate(target, format.split('/').at(-1)!) : undefined);
    if (date) return { period, date: startOfPeriod(period, date) };
  }
  return undefined;
}

export const periodKey = (period: Period, date: Date) => `${period}:${formatDate(startOfPeriod(period, date), 'YYYY-MM-DD')}`;

/** A create collision may belong to a different or explicitly excluded note. Never adopt it blindly. */
export function assertPeriodicNote(path: string, text: string, period: Period, date: Date, settings: PeriodicSettings, recognition: PeriodicRecognition): void {
  const found = periodOf(path, settings, text, recognition);
  if (!found || periodKey(found.period, found.date) !== periodKey(period, date)) {
    throw new Error(`The name ${path} is already used by another note. Link it to this date in Settings or choose a different future name.`);
  }
}

/** One calendar entry per date. Duplicates stay unresolved until the user chooses a file. */
export function periodicCatalog(files: VaultFile[], settings: PeriodicSettings, texts: ReadonlyMap<string, string> = new Map(), recognition = DEFAULT_RECOGNITION) {
  const index = new Map<string, string>();
  const byPath = new Map<string, PeriodDate>();
  const matches = new Map<string, string[]>();
  for (const file of files) {
    if (file.kind !== 'note') continue;
    const found = periodOf(file.path, settings, texts.get(file.path), recognition);
    if (!found) continue;
    const key = periodKey(found.period, found.date);
    byPath.set(file.path, found);
    matches.set(key, [...(matches.get(key) ?? []), file.path]);
  }
  for (const [key, paths] of matches) {
    const preferred = recognition.preferred[key];
    const path = paths.length === 1 ? paths[0] : preferred && paths.includes(preferred) ? preferred : undefined;
    if (path) index.set(key, path);
  }
  return { index, byPath, matches };
}

export const periodicIndex = (files: VaultFile[], settings: PeriodicSettings, texts?: ReadonlyMap<string, string>, recognition?: PeriodicRecognition) => periodicCatalog(files, settings, texts, recognition).index;

/** Old prose stays readable; only compatible dashboards replace the reading view. */
export function hasPeriodicDashboard(text: string, period: Period): boolean {
  const { properties, error } = parseNote(text);
  if (error) return false;
  const classes = Array.isArray(properties.cssclasses) ? properties.cssclasses : typeof properties.cssclasses === 'string' ? properties.cssclasses.split(/\s+/) : [];
  if (classes.includes(`rpg-${period}`)) return true;
  return period === 'day' && ['done', 'sleep', 'focus', 'energy', 'mood'].filter((key) => Object.hasOwn(properties, key)).length >= 3;
}

const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

function shift(date: Date, amount: number, unit: string): Date {
  if (unit === 'd') return addDays(date, amount);
  if (unit === 'w') return addDays(date, amount * 7);
  // Months and years keep the day of the month, or the month's last day when it is shorter, as moment does.
  const target = addMonths(date, unit === 'M' ? amount : amount * 12);
  const lastDay = day(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  return day(target.getFullYear(), target.getMonth(), Math.min(date.getDate(), lastDay));
}

interface TemplateContext {
  /** The new note's name. */
  title: string;
  /** The day the note stands for: the day, the week's Monday or the month's first day. */
  date: Date;
  /** That period's name format, which a bare `{{date}}` uses. */
  format: string;
  /** For times: `{{time}}`, and `HH:mm` inside a date format. */
  now: Date;
}

/**
 * Fills the template variables Obsidian's daily and periodic notes fill: `{{title}}`, `{{date}}`,
 * `{{time}}`, `{{date:FORMAT}}`, `{{date+1d:FORMAT}}` (d, w, M, y), `{{yesterday}}`, `{{tomorrow}}`,
 * and `{{monday:FORMAT}}` … `{{sunday:FORMAT}}` for the days of the note's week. Anything else stays as written.
 */
export function fillTemplate(template: string, { title, date, format, now }: TemplateContext): string {
  const at = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), now.getHours(), now.getMinutes(), now.getSeconds());
  return template.replace(/{{\s*(\w+)\s*(?:([+-]\d+)([dwMy]))?\s*(?::([^}]*))?}}/g, (whole, name: string, amount?: string, unit?: string, custom?: string) => {
    const key = name.toLowerCase();
    if (key === 'title' && !amount && custom === undefined) return title;
    if (key === 'time' && !amount) return formatDate(now, custom?.trim() || 'HH:mm');
    if (key === 'yesterday' || key === 'tomorrow') return formatDate(addDays(date, key === 'yesterday' ? -1 : 1), custom?.trim() || format);
    const weekday = WEEKDAYS.indexOf(key);
    if (weekday >= 0 && !amount) return formatDate(at(addDays(startOfWeek(date), weekday)), custom?.trim() || format);
    if (key === 'date') {
      const shifted = amount && unit ? shift(date, Number(amount), unit) : date;
      return formatDate(at(shifted), custom?.trim() || format);
    }
    return whole;
  });
}

/** Built-in starting text for new notes. Existing vault notes are never rewritten. */
export function builtInPeriodicText(period: Period, date: Date): string {
  date = startOfPeriod(period, date);
  if (period === 'day') return `---
period: day
date: ${formatDate(date, 'YYYY-MM-DD')}
done:
sleep:
focus:
energy:
mood:
---

> [!tldr]+ Summary of the day
>

### Tasks

**Gratitude practice:**

### stream of consc
`;
  const metadata = `---\nperiod: ${period}\ndate: ${formatDate(date, 'YYYY-MM-DD')}\ncssclasses:\n  - rpg-${period}\n---\n\n`;
  return metadata + (period === 'week' ? '#### Plus\n\n#### Minus\n\n#### Next\n' : '## Month Summary\n');
}

export interface PeriodicFeatures { habits: boolean; thoughtRecords: boolean; language?: boolean; quests?: boolean; timer?: boolean; statistics?: boolean; checkIns?: import('./plugins').CheckInSettings }
export const DEFAULT_PERIODIC_FEATURES: PeriodicFeatures = { habits: true, thoughtRecords: true };
export function periodicFeatures(value: unknown): PeriodicFeatures {
  const stored = record(value);
  return {
    habits: typeof stored.habits === 'boolean' ? stored.habits : true,
    thoughtRecords: typeof stored.thoughtRecords === 'boolean' ? stored.thoughtRecords : true,
    ...(stored.checkIns !== undefined ? { checkIns: checkInSettings(stored.checkIns) } : {}),
  };
}

/** Naming only needs to produce safe, distinct paths; recognition no longer depends on it. */
export function periodicNamingError(settings: PeriodicSettings): string | undefined {
  for (const period of PERIODS) {
    const paths = new Set<string>();
    const count = period === 'day' ? 400 : period === 'week' ? 60 : 25;
    for (let i = 0; i < count; i++) {
      const date = new Date(2026, period === 'month' ? i : 0, period === 'month' ? 1 : 1 + i * (period === 'week' ? 7 : 1));
      const path = periodicPath(period, date, settings);
      if (!settings[period].format.trim() || path.split('/').some((part) => !part.trim() || part === '.' || part === '..' || part.startsWith('.')) || (path.includes('\\') || [...path].some((character) => character.charCodeAt(0) < 32))) return `Choose a valid folder and future name for ${({ day: 'daily notes', week: 'weekly notes', month: 'monthly notes' }[period])}.`;
      if (paths.has(path.toLowerCase())) return `Future ${({ day: 'daily notes', week: 'weekly notes', month: 'monthly notes' }[period])} need distinct names, including a year and the ${period}.`;
      paths.add(path.toLowerCase());
    }
  }
  return undefined;
}
