import { parse } from 'yaml';
import type { Source } from './librarySources';
import type { NoteText, VaultFile } from './api';
import { calendarMoment, systemCalendarZone } from './calendarZone';
import { setProperty } from './edits';
import { parseNote, type Properties } from './frontmatter';
import { findWikilinks, linkResolver, noteTitle, type WikilinkMatch } from './links';
import { noteNameProblem } from './text';

// The library: albums, films, books, podcasts and videos, each a note in its folder under
// Rating/, written the way the vault's own notes are. Everything here is pure; the components
// in src/components/library/ draw it, and src/lib/lookup.ts finds new ones.

export const LIBRARY_ROOT = 'Rating';

export type MediaKind = 'album' | 'film' | 'book' | 'podcast' | 'video';

export interface KindSpec {
  kind: MediaKind;
  /** Its folder under Rating/. */
  folder: string;
  /** The tab's name, and the word for one. */
  tab: string;
  one: string;
  /** Property keys, as a new note writes them. Read in any case: some notes say `rating`, others `Rating`. */
  keys: {
    maker: string;
    year?: string;
    genre?: string;
    rating: string;
    /** When it was listened to, watched or finished. */
    date: string;
    /** A book's first day. */
    started?: string;
    /** An album's favourite tracks. */
    tracks?: string;
  };
  /** What the maker and the date are called on its page. */
  makerLabel: string;
  dateLabel: string;
  /** A new note's properties, in the order the vault's notes have them. */
  order: (keyof KindSpec['keys'])[];
  /** Properties written only with a value: the vault's template leaves them out, some of its notes have them. */
  sparse?: (keyof KindSpec['keys'])[];
  /** The overview note a new one links to first: one per year ("00. Music 2026 MOC"), or one for all ("00. Books"). */
  moc: 'year' | 'single';
  /** The alias the link to a yearly overview carries, as the vault's albums do: `[[00. Music 2026 MOC|music 2026]]`. */
  mocAlias?: string;
  /** The width the cover is embedded at. */
  coverWidth: number;
  /** The shape of its covers, width over height. */
  aspect: number;
  /** Where "Add" looks things up (src/lib/lookup.ts); videos are only read. */
  source?: Source;
}

/** The one place a folder under Rating/ becomes a kind of thing. */
export const KINDS: readonly KindSpec[] = [
  {
    kind: 'album',
    folder: 'music',
    tab: 'Albums',
    one: 'album',
    keys: { maker: 'Artist', year: 'Year', date: 'listened', genre: 'genre', rating: 'rating', tracks: 'favorite tracks' },
    makerLabel: 'Artist',
    dateLabel: 'Listened',
    order: ['maker', 'year', 'date', 'genre', 'rating', 'tracks'],
    moc: 'year',
    mocAlias: 'music',
    coverWidth: 240,
    aspect: 1,
    source: 'auto-album',
  },
  {
    kind: 'film',
    folder: 'kino',
    tab: 'Films',
    one: 'film',
    keys: { maker: 'Director', year: 'Year', date: 'Watched', genre: 'Genre', rating: 'Rating' },
    makerLabel: 'Director',
    dateLabel: 'Watched',
    order: ['maker', 'year', 'date', 'genre', 'rating'],
    moc: 'year',
    coverWidth: 200,
    aspect: 2 / 3,
    source: 'wikipedia-film',
  },
  {
    kind: 'book',
    folder: 'books',
    tab: 'Books',
    one: 'book',
    // "Finshed" is how the vault spells it; a note Epizen writes must match the others.
    keys: { maker: 'Author', year: 'Year', genre: 'Genre_book', rating: 'Rating', date: 'Finshed', started: 'Started' },
    makerLabel: 'Author',
    dateLabel: 'Finished',
    order: ['maker', 'year', 'genre', 'rating', 'date', 'started'],
    moc: 'single',
    coverWidth: 200,
    aspect: 2 / 3,
    source: 'wikipedia-openlibrary',
  },
  {
    kind: 'podcast',
    folder: 'podcasts',
    tab: 'Podcasts',
    one: 'podcast',
    // A note is one episode, named after it; Author is the show. The year it came out sits
    // between Rating and Genre, as the vault's notes that have one put it ("Ilya Sutskever").
    keys: { maker: 'Author', year: 'Year', genre: 'Genre', rating: 'Rating', date: 'Listened' },
    makerLabel: 'Author',
    dateLabel: 'Listened',
    order: ['maker', 'rating', 'year', 'genre', 'date'],
    sparse: ['year'],
    moc: 'year',
    coverWidth: 240,
    aspect: 1,
    source: 'itunes-podcast',
  },
  {
    kind: 'video',
    folder: 'youtube',
    tab: 'Videos',
    one: 'video',
    keys: { maker: 'Channel', date: 'Watched', rating: 'rating' },
    makerLabel: 'Channel',
    dateLabel: 'Watched',
    order: ['maker', 'date', 'rating'],
    moc: 'year',
    coverWidth: 320,
    aspect: 16 / 9,
  },
];

export const kindSpec = (kind: MediaKind): KindSpec => KINDS.find((spec) => spec.kind === kind) ?? (KINDS[0] as KindSpec);

/** The kind of a folder like `Rating/music`, if it is one of the library's. */
export function kindOfFolder(folder: string): KindSpec | undefined {
  const [root, name, ...rest] = folder.split('/');
  if (root !== LIBRARY_ROOT || !name || rest.length) return undefined;
  return KINDS.find((spec) => spec.folder.toLowerCase() === name.toLowerCase());
}

/** The kind of a note directly inside one of the library's folders (not its overview, "00. …"). */
export function kindOfPath(path: string): KindSpec | undefined {
  if (!/\.md$/i.test(path) || noteTitle(path).startsWith('00.')) return undefined;
  return kindOfFolder(path.slice(0, path.lastIndexOf('/')));
}

const TEMPLATE_MEDIA_KINDS = new Set<MediaKind>(['album', 'film', 'book', 'podcast']);

/**
 * Shared final destination path resolver for New Note preview and creation.
 * Normalizes the folder and basename to NFC and appends `.md` once.
 */
export function resolveNewNotePath(folder: string, name: string): string {
  const cleanFolder = folder.normalize('NFC').trim().replace(/^\/+|\/+$/g, '');
  const basename = name.normalize('NFC').trim();
  const filename = `${basename.replace(/\.md$/i, '') || 'Untitled'}.md`;
  return cleanFolder ? `${cleanFolder}/${filename}` : filename;
}

/**
 * Returns the Library template spec for a resolved destination path when Library is enabled.
 * Matches exact configured Library roots (`Rating/music`, `Rating/kino`, `Rating/books`,
 * `Rating/podcasts`) and excludes `00.` overview notes, `_attachments`, and hidden segments.
 */
export function libraryTemplateForPath(path: string, enabled = true): KindSpec | undefined {
  if (!enabled) return undefined;
  const normalized = path.normalize('NFC').trim().replace(/^\/+/, '');
  if (!normalized || !/\.md$/i.test(normalized)) return undefined;
  const segments = normalized.split('/');
  if (segments.some((segment) => !segment || segment.startsWith('.') || segment.toLowerCase() === '_attachments')) {
    return undefined;
  }
  const spec = kindOfPath(normalized);
  if (!spec || !TEMPLATE_MEDIA_KINDS.has(spec.kind)) return undefined;
  return spec;
}

export function libraryTemplateHint(spec: KindSpec): string {
  switch (spec.kind) {
    case 'album':
      return 'Music album template will be applied';
    case 'film':
      return 'Film template will be applied';
    case 'book':
      return 'Book template will be applied';
    case 'podcast':
      return 'Podcast episode template will be applied';
    default:
      return `${spec.one.charAt(0).toUpperCase()}${spec.one.slice(1)} template will be applied`;
  }
}

/**
 * Builds the initial Markdown text for a New Note destination.
 * Library destinations receive their structured media template with blank metadata, offset-aware
 * `addedAt`, and a resolvable overview link; all other destinations remain empty Markdown notes.
 */
export function libraryTemplateText(
  path: string,
  files: VaultFile[],
  now: Date,
  options?: { enabled?: boolean; nowMs?: number; timeZone?: string },
): { text: string; kind?: MediaKind } {
  const spec = libraryTemplateForPath(path, options?.enabled ?? true);
  if (!spec) return { text: '' };
  const addedAt = formatLibraryOffsetIso(options?.nowMs ?? now.getTime(), options?.timeZone).iso;
  const overview = findOverview(spec, files, now.getFullYear());
  const text = mediaNoteText(
    spec,
    {
      title: noteTitle(path),
      maker: '',
      year: '',
      genres: [],
      rating: '',
      date: '',
      started: '',
      addedAt,
    },
    { overview },
  );
  return { text, kind: spec.kind };
}

/** The note's own spelling of a property, matched without regard to case, if it has it. */
export function keyIn(properties: Properties, key: string): string | undefined {
  const wanted = key.toLowerCase();
  return Object.keys(properties).find((name) => name.toLowerCase() === wanted);
}

/** A property's value, whatever case the note writes its key in. The first one that has a value wins. */
export function field(properties: Properties, key: string): unknown {
  const wanted = key.toLowerCase();
  const values = Object.entries(properties).filter(([name]) => name.toLowerCase() === wanted).map(([, value]) => value);
  return values.find((value) => value !== null && value !== undefined && value !== '') ?? values[0];
}

/** A rated note: in a library folder, with a rating property (even an empty one, for "not rated yet"). */
export function isMediaNote(path: string, properties: Properties): boolean {
  return Boolean(kindOfPath(path)) && keyIn(properties, 'rating') !== undefined;
}

export type LibraryActivityVerb = 'Listened' | 'Watched' | 'Finished' | 'Started';

export interface LibraryActivityEntry {
  verb: LibraryActivityVerb;
  /** YYYY-MM-DD civil date. */
  date: string;
  /** Explicit ISO timestamp with offset/Z when timed; undefined when date-only. */
  at?: string;
  /** Optional note/comment on the log entry. */
  note?: string;
  /** Optional Obsidian block ID (`log-...`). */
  blockId?: string;
  /** Exact source line (without line ending) for verifying non-ID legacy bullets. */
  rawLine?: string;
  line: number;
}

export interface MediaEntry {
  path: string;
  kind: MediaKind;
  title: string;
  maker?: string;
  year?: string;
  /** 0–100, when it has been rated. */
  rating?: number;
  /** YYYY-MM-DD: listened, watched or finished. */
  date?: string;
  /** Raw ISO timestamp if the scalar date field explicitly carried one. */
  dateAt?: string;
  /** Set when a book has both Finshed and Finished with disagreeing dates. */
  dateConflict?: { primary: string; alternate: string };
  started?: string;
  /** Raw ISO timestamp if Started explicitly carried one. */
  startedAt?: string;
  /** Explicit offset-aware ISO timestamp recorded when the library note was created. */
  addedAt?: string;
  /** Explicit consumption log entries under `### Activity` in the media note body. */
  activity?: LibraryActivityEntry[];
  genres: string[];
  tracks: string[];
  /** The cover's vault path: the note's first embedded image. */
  cover?: string;
}

const text = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? String(value).trim() || undefined : undefined);
const list = (value: unknown): string[] => {
  const items = Array.isArray(value) ? value : value === null || value === undefined ? [] : [value];
  return items.map(text).filter((item): item is string => Boolean(item));
};
const dateOf = (value: unknown) => /^\d{4}-\d{2}-\d{2}/.exec(text(value) ?? '')?.[0];
const ISO_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const isoTimestampOf = (value: unknown): string | undefined => {
  const raw = text(value);
  if (!raw || !ISO_TIMESTAMP.test(raw)) return undefined;
  return Number.isFinite(Date.parse(raw)) ? raw : undefined;
};

const ACTIVITY_VERB: Record<string, LibraryActivityVerb> = {
  listened: 'Listened',
  watched: 'Watched',
  finished: 'Finished',
  started: 'Started',
};

/** Parses explicit log bullets under `### Activity` in a media note body, skipping fences and comments. */
export function parseLibraryActivity(body: string): LibraryActivityEntry[] {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const entries: LibraryActivityEntry[] = [];
  let inActivity = false;
  let activityLevel = 0;
  let fence: { char: string; length: number } | undefined;
  let comment = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? '';
    const trimmed = raw.trim();
    const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
    if (fence) {
      if (fenceMatch && fenceMatch[1]![0] === fence.char && fenceMatch[1]!.length >= fence.length && !fenceMatch[2]!.trim()) fence = undefined;
      continue;
    }
    if (comment || raw.includes('<!--')) {
      comment = raw.lastIndexOf('<!--') > raw.lastIndexOf('-->');
      continue;
    }
    if (fenceMatch) {
      fence = { char: fenceMatch[1]![0]!, length: fenceMatch[1]!.length };
      continue;
    }
    const heading = /^(#{1,6})[ \t]+(.+?)[ \t]*#*$/.exec(raw);
    if (heading) {
      const level = heading[1]!.length;
      const title = heading[2]!.trim();
      if (/^activity$/i.test(title)) {
        inActivity = true;
        activityLevel = level;
      } else if (inActivity && level <= activityLevel) {
        inActivity = false;
      }
      continue;
    }
    if (!inActivity) continue;
    const bullet = /^[ \t]*-[ \t]+(Listened|Watched|Finished|Started)\b(.*)$/i.exec(raw);
    if (!bullet) continue;
    const verb = ACTIVITY_VERB[bullet[1]!.toLowerCase()];
    if (!verb) continue;
    let rest = (bullet[2] ?? '').trim();
    let blockId: string | undefined;
    const blockMatch = /(?:^|\s)\^([A-Za-z0-9-]+)$/.exec(rest);
    if (blockMatch) {
      blockId = blockMatch[1];
      rest = rest.slice(0, blockMatch.index).trim();
    }
    let at: string | undefined;
    let date: string | undefined;
    const fieldMatch = /\[at::\s*([^\]]+)\]/i.exec(rest);
    if (fieldMatch) {
      const rawAt = fieldMatch[1]!.trim();
      at = isoTimestampOf(rawAt);
      date = at ? at.slice(0, 10) : dateOf(rawAt);
      rest = `${rest.slice(0, fieldMatch.index)} ${rest.slice(fieldMatch.index + fieldMatch[0].length)}`.trim();
    } else {
      const bareIso = /\b(\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?)\b/.exec(rest);
      if (bareIso) {
        at = isoTimestampOf(bareIso[1]);
        date = at ? at.slice(0, 10) : dateOf(bareIso[1]);
        rest = `${rest.slice(0, bareIso.index)} ${rest.slice(bareIso.index + bareIso[0].length)}`.trim();
      }
    }
    if (!date) continue;
    const noteText = rest.replace(/^[-—·:\s]+/, '').trim() || undefined;
    entries.push({ verb, date, ...(at ? { at } : {}), ...(noteText ? { note: noteText } : {}), ...(blockId ? { blockId } : {}), rawLine: raw, line: i });
  }
  return entries;
}

/** Reads one note as a library entry, or `undefined` when it isn't one. */
export function readEntry(path: string, note: string, resolve: (target: string, from: string) => VaultFile | undefined): MediaEntry | undefined {
  const spec = kindOfPath(path);
  if (!spec) return undefined;
  const { properties, body } = parseNote(note);
  if (keyIn(properties, 'rating') === undefined) return undefined;
  const { keys } = spec;
  const rating = Number(text(field(properties, keys.rating)));
  const cover = coverEmbed(body, path, resolve)?.file;
  const primaryDateRaw = field(properties, keys.date);
  const primaryDate = dateOf(primaryDateRaw);
  // Read-only fallback for books spelled `Finished` when legacy `Finshed` is absent.
  const alternateDateRaw = spec.kind === 'book' ? field(properties, 'Finished') : undefined;
  const alternateDate = spec.kind === 'book' ? dateOf(alternateDateRaw) : undefined;
  const chosenDateRaw = primaryDate ? primaryDateRaw : alternateDate ? alternateDateRaw : undefined;
  const date = primaryDate ?? alternateDate;
  const dateAt = isoTimestampOf(chosenDateRaw);
  const dateConflict = primaryDate && alternateDate && primaryDate !== alternateDate ? { primary: primaryDate, alternate: alternateDate } : undefined;
  const startedRaw = keys.started ? field(properties, keys.started) : undefined;
  const started = keys.started ? dateOf(startedRaw) : undefined;
  const startedAt = keys.started ? isoTimestampOf(startedRaw) : undefined;
  const addedAt = isoTimestampOf(field(properties, 'addedAt'));
  const activity = parseLibraryActivity(body);
  return {
    path,
    kind: spec.kind,
    title: noteTitle(path),
    maker: text(field(properties, keys.maker)),
    year: keys.year ? text(field(properties, keys.year)) : undefined,
    rating: text(field(properties, keys.rating)) !== undefined && Number.isFinite(rating) ? rating : undefined,
    date,
    ...(dateAt ? { dateAt } : {}),
    ...(dateConflict ? { dateConflict } : {}),
    started,
    ...(startedAt ? { startedAt } : {}),
    ...(addedAt ? { addedAt } : {}),
    ...(activity.length ? { activity } : {}),
    genres: keys.genre ? [...new Set(list(field(properties, keys.genre)).map(genreName))] : [],
    tracks: keys.tracks ? list(field(properties, keys.tracks)) : [],
    cover: cover?.path,
  };
}

/** Every library entry in the vault, by kind. */
export function collectLibrary(notes: NoteText[], files: VaultFile[], resolve: (target: string, from: string) => VaultFile | undefined = linkResolver(files)): Map<MediaKind, MediaEntry[]> {
  const library = new Map<MediaKind, MediaEntry[]>(KINDS.map((spec) => [spec.kind, []]));
  for (const { path, text: note } of notes) {
    const entry = readEntry(path, note, resolve);
    if (entry) library.get(entry.kind)?.push(entry);
  }
  return library;
}

/** A genre as the library groups it: trimmed and lower case ("self improvement " and "Self improvement" are one). */
export const genreName = (genre: string) => genre.normalize('NFC').trim().toLowerCase().normalize('NFC');

export interface LibraryStats {
  total: number;
  /** Listened to, watched or finished this calendar year. */
  thisYear: number;
  /** The mean rating of those rated, rounded. */
  average?: number;
  rated: number;
  /** How many ratings fall in each tenth: 0–9, 10–19 … 90–100. */
  histogram: number[];
}

export function libraryStats(entries: MediaEntry[], today: Date): LibraryStats {
  const year = `${today.getFullYear()}-`;
  const histogram = Array.from({ length: 10 }, () => 0);
  let thisYear = 0, rated = 0, sum = 0;
  for (const { date, rating } of entries) {
    if (date?.startsWith(year)) thisYear++;
    if (rating === undefined) continue;
    rated++;
    sum += rating;
    const bucket = Math.max(0, Math.min(9, Math.floor(rating / 10)));
    histogram[bucket] = (histogram[bucket] ?? 0) + 1;
  }
  return {
    total: entries.length,
    thisYear,
    average: rated ? Math.round(sum / rated) : undefined,
    rated,
    histogram,
  };
}

/** What the covers and the list can be sorted by. */
export type SortOrder = 'recent' | 'rating' | 'title' | 'maker' | 'year';
export const SORT_ORDERS: readonly SortOrder[] = ['recent', 'rating', 'title', 'maker', 'year'];

/** A sort: by what, and whether its own way round (the latest, the best, the newest, A to Z) or the other. */
export interface Sort {
  by: SortOrder;
  reverse?: boolean;
}

export const LATEST_FIRST: Sort = { by: 'recent' };

/** Reuse the same natural ordering across shelves, the list and the calendar. */
export const compareLibraryText = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true }).compare;
const byTitle = (a: MediaEntry, b: MediaEntry) => compareLibraryText(a.title, b.title);
const byDate = (a: MediaEntry, b: MediaEntry) => (b.date ?? '').localeCompare(a.date ?? '');
const byRating = (a: MediaEntry, b: MediaEntry) => (b.rating ?? -1) - (a.rating ?? -1);
const byMaker = (a: MediaEntry, b: MediaEntry) => compareLibraryText(a.maker ?? '', b.maker ?? '');
const yearOf = (entry: MediaEntry) => (entry.year && /^\d{1,4}$/.test(entry.year) ? Number(entry.year) : undefined);
const byYear = (a: MediaEntry, b: MediaEntry) => (yearOf(b) ?? -1) - (yearOf(a) ?? -1);

type Compare = (a: MediaEntry, b: MediaEntry) => number;
/** Each sort: what it has nothing to sort by, its own way round, and what settles a tie (never turned round). */
const SORTS: Record<SortOrder, { missing: (entry: MediaEntry) => boolean; compare: Compare; tie: Compare }> = {
  recent: { missing: (entry) => !entry.date, compare: byDate, tie: (a, b) => byRating(a, b) || byTitle(a, b) },
  rating: { missing: (entry) => entry.rating === undefined, compare: byRating, tie: (a, b) => byDate(a, b) || byTitle(a, b) },
  title: { missing: () => false, compare: byTitle, tie: () => 0 },
  maker: { missing: (entry) => !entry.maker, compare: byMaker, tie: (a, b) => byYear(a, b) || byTitle(a, b) },
  year: { missing: (entry) => yearOf(entry) === undefined, compare: byYear, tie: (a, b) => byDate(a, b) || byTitle(a, b) },
};

/**
 * Recent: the latest listened, watched or finished first. Rating: the best first. Title and maker:
 * A to Z. Year: the newest first. `reverse` turns each the other way. Either way the undated,
 * unrated, nameless and yearless go last.
 */
export function sortEntries(entries: MediaEntry[], by: SortOrder, reverse = false): MediaEntry[] {
  const sort = SORTS[by];
  return entries.toSorted((a, b) => Number(sort.missing(a)) - Number(sort.missing(b)) || (reverse ? -sort.compare(a, b) : sort.compare(a, b)) || sort.tie(a, b));
}

/** Each sort's name, and how its own way round and the other read. The maker's name is the kind's. */
export const SORT_WAYS: Record<SortOrder, { name?: string; own: string; other: string }> = {
  recent: { name: 'Recent', own: 'Latest first', other: 'Earliest first' },
  rating: { name: 'Rating', own: 'Best first', other: 'Lowest first' },
  title: { name: 'Title', own: 'A to Z', other: 'Z to A' },
  maker: { own: 'A to Z', other: 'Z to A' },
  year: { name: 'Year', own: 'Newest first', other: 'Oldest first' },
};

export const sortName = (by: SortOrder, spec?: KindSpec) => SORT_WAYS[by].name ?? spec?.makerLabel ?? 'Maker';

/**
 * What the covers say they show, by the sort: "The latest 15 of 233", "Top 15 by rating of 233",
 * "30 by artist, A to Z of 553"; "12 results" when they show all there is.
 */
export function coversCount(sort: Sort, shown: number, total: number, spec?: KindSpec): string {
  if (shown >= total) return `${total} ${total === 1 ? 'result' : 'results'}`;
  const way = sort.reverse ? 'other' : 'own';
  const lead = {
    recent: { own: `The latest ${shown}`, other: `The earliest ${shown}` },
    rating: { own: `Top ${shown} by rating`, other: `The lowest ${shown} by rating` },
    title: { own: `${shown} by title, A to Z`, other: `${shown} by title, Z to A` },
    maker: { own: `${shown} by ${sortName('maker', spec).toLowerCase()}, A to Z`, other: `${shown} by ${sortName('maker', spec).toLowerCase()}, Z to A` },
    year: { own: `The newest ${shown} by year`, other: `The oldest ${shown} by year` },
  }[sort.by][way];
  return `${lead} of ${total}`;
}

/** A sort kept in the settings, or Recent when it isn't one. */
export function readSort(value: unknown): Sort {
  const sort = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const by = SORT_ORDERS.find((order) => order === sort.by) ?? 'recent';
  return sort.reverse === true ? { by, reverse: true } : { by };
}

// ---------------------------------------------------------------- filters

/** When it was listened to, watched or finished: this calendar year, the last twelve months, one year, or ever. */
export type Period = 'this-year' | 'last-12' | 'all' | number;

/**
 * The library's filters, after Notion's: a period always (This year unless chosen otherwise), and
 * any of the others, each one added on purpose and shown as a pill. One that is there with nothing
 * chosen in it yet lets everything through. Kinds count on All only; genres are each tab's own.
 */
export interface LibraryFilters {
  period: Period;
  /** Recorded years can be selected together from the quick filter. */
  years?: string[];
  /** The year it came out, from and to, either end open. */
  released?: { from?: number; to?: number };
  /** 0–100, both ends in; or only those not rated yet. */
  rating?: { min?: number; max?: number } | 'unrated';
  kinds?: MediaKind[];
  genres?: Partial<Record<LibraryTab, string[]>>;
  cover?: 'any' | 'with' | 'without';
}

/** The filters the first time, and after Reset: this year. */
export const DEFAULT_FILTERS: LibraryFilters = { period: 'this-year' };

const isWhole = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value);
const range = (value: unknown, low: number, high: number) => {
  const raw = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const end = (n: unknown) => (isWhole(n) && n >= low && n <= high ? n : undefined);
  const from = end(raw.from ?? raw.min);
  const to = end(raw.to ?? raw.max);
  return { from, to };
};

/** The filters kept in the settings, anything that isn't one of them left out; This year when there are none. */
export function readFilters(value: unknown): LibraryFilters {
  if (typeof value !== 'object' || value === null) return { ...DEFAULT_FILTERS };
  const raw = value as Record<string, unknown>;
  const period: Period = raw.period === 'all' || raw.period === 'last-12' || raw.period === 'this-year' ? raw.period : isWhole(raw.period) && raw.period > 0 && raw.period < 10000 ? raw.period : 'this-year';
  const filters: LibraryFilters = { period };
  if (Array.isArray(raw.years)) filters.years = [...new Set(raw.years.filter((year): year is string => typeof year === 'string' && /^\d{4}$/.test(year)).slice(0, 100))];
  if ('released' in raw) {
    const { from, to } = range(raw.released, 0, 9999);
    filters.released = { ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) };
  }
  if (raw.rating === 'unrated') filters.rating = 'unrated';
  else if ('rating' in raw) {
    const { from, to } = range(raw.rating, 0, 100);
    filters.rating = { ...(from === undefined ? {} : { min: from }), ...(to === undefined ? {} : { max: to }) };
  }
  if (Array.isArray(raw.kinds)) filters.kinds = SHELVED_KINDS.filter((kind) => (raw.kinds as unknown[]).includes(kind));
  if (typeof raw.genres === 'object' && raw.genres !== null) {
    const kept = raw.genres as Record<string, unknown>;
    filters.genres = Object.fromEntries(
      Object.entries(kept)
        .filter(([tab, names]) => isLibraryTab(tab) && Array.isArray(names))
        .map(([tab, names]) => [tab, [...new Set((names as unknown[]).filter((name): name is string => typeof name === 'string' && name.length > 0 && name.length <= 100).map(genreName).filter(Boolean).slice(0, 100))]]),
    );
  }
  if (raw.cover === 'any' || raw.cover === 'with' || raw.cover === 'without') filters.cover = raw.cover;
  return filters;
}

/** How a period reads on its pill and in its menu. */
export function periodName(period: Period): string {
  if (period === 'this-year') return 'This year';
  if (period === 'last-12') return 'Last 12 months';
  if (period === 'all') return 'All time';
  return String(period);
}

/** True when the filters are This year and nothing else. */
export const isDefaultFilters = (filters: LibraryFilters) => filters.period === 'this-year' && Object.keys(filters).length === 1;

/** Compute the calendar boundaries once per filter, including for large collections. */
function periodMatch(period: Period, today: Date): (entry: MediaEntry) => boolean {
  if (period === 'all') return () => true;
  if (period === 'last-12') {
    const since = isoDate(new Date(today.getFullYear() - 1, today.getMonth(), today.getDate()));
    const through = isoDate(today);
    return ({ date }) => date !== undefined && date > since && date <= through;
  }
  const year = `${period === 'this-year' ? today.getFullYear() : period}-`;
  return ({ date }) => date?.startsWith(year) ?? false;
}

/** Whether an entry falls in the period; one without a date only in All time. */
export function inPeriod(entry: MediaEntry, period: Period, today: Date): boolean {
  return periodMatch(period, today)(entry);
}

/** What the filters let through on a tab, `except` one of them (for the counts of its own choices). */
export function filterEntries(entries: MediaEntry[], filters: LibraryFilters, tab: LibraryTab, today: Date, except?: 'kinds' | 'genres'): MediaEntry[] {
  const { released, rating, cover } = filters;
  const matchesPeriod = periodMatch(filters.period, today);
  const kinds = tab === 'all' && except !== 'kinds' && filters.kinds?.length ? new Set(filters.kinds) : undefined;
  const genres = except === 'genres' ? undefined : filters.genres?.[tab];
  return entries.filter((entry) => {
    if (!matchesPeriod(entry)) return false;
    if (filters.years?.length && (!entry.date || !filters.years.includes(entry.date.slice(0, 4)))) return false;
    if (kinds && !kinds.has(entry.kind)) return false;
    if (genres?.length && !entry.genres.some((genre) => genres.includes(genre))) return false;
    if (released && (released.from !== undefined || released.to !== undefined)) {
      const year = yearOf(entry);
      if (year === undefined || (released.from !== undefined && year < released.from) || (released.to !== undefined && year > released.to)) return false;
    }
    if (rating === 'unrated' && entry.rating !== undefined) return false;
    if (rating && rating !== 'unrated' && (rating.min !== undefined || rating.max !== undefined)) {
      if (entry.rating === undefined || (rating.min !== undefined && entry.rating < rating.min) || (rating.max !== undefined && entry.rating > rating.max)) return false;
    }
    if (cover === 'with' && !entry.cover) return false;
    if (cover === 'without' && entry.cover) return false;
    return true;
  });
}

/** The years something was listened to, watched or finished in, the latest first, for the period's choices. */
export function datedYears(entries: MediaEntry[]): number[] {
  return [...new Set(entries.flatMap((entry) => (entry.date ? [Number(entry.date.slice(0, 4))] : [])))].sort((a, b) => b - a);
}

/** The decades things came out in, the latest first, for the release year's choices. */
export function releaseDecades(entries: MediaEntry[]): number[] {
  return [...new Set(entries.flatMap((entry) => (yearOf(entry) === undefined ? [] : [Math.floor((yearOf(entry) ?? 0) / 10) * 10])))].sort((a, b) => b - a);
}

/** How the library shows what is in view: the latest as covers, or all of it as a list. Kept in the app's settings. */
export type LibraryLayout = 'covers' | 'list';

export const isLibraryLayout = (value: unknown): value is LibraryLayout => value === 'covers' || value === 'list';

/** How many covers show at first, and how many more each "Show more" adds. The list has them all. */
export const LATEST = 15;

/** The list's columns that can be hidden; the title always shows. */
export const LIST_COLUMNS = ['cover', 'maker', 'year', 'kind', 'genres', 'rating', 'date'] as const;
export type ListColumn = (typeof LIST_COLUMNS)[number];

/** The hidden columns kept in the settings, anything else in there left out. */
export const hiddenColumns = (value: unknown): ListColumn[] =>
  Array.isArray(value) ? LIST_COLUMNS.filter((column) => value.includes(column)) : [];

/** Those whose title, maker or a genre has the words searched for, in any case and either Unicode form. */
export function searchEntries(entries: MediaEntry[], query: string): MediaEntry[] {
  const fold = (text: string) => text.normalize('NFC').toLocaleLowerCase();
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return entries;
  return entries.filter((entry) => {
    const text = fold([entry.title, entry.maker ?? '', ...entry.genres].join(' '));
    return words.every((word) => text.includes(word));
  });
}

/** The genres in use, the most used first. */
export function genreCounts(entries: MediaEntry[]): [string, number][] {
  const counts = new Map<string, number>();
  for (const entry of entries) for (const genre of entry.genres) counts.set(genre, (counts.get(genre) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}


// ---------------------------------------------------------------- everything together

/** The kinds the library shelves and adds, in its tabs' order. Videos are read as pages, not shelved. */
export const SHELVED_KINDS: readonly MediaKind[] = ['album', 'film', 'book', 'podcast'];

/** A library tab: everything together ("all"), or one kind. */
export type LibraryTab = 'all' | MediaKind;

export const isLibraryTab = (value: unknown): value is LibraryTab => value === 'all' || KINDS.some((spec) => spec.kind === value);

/**
 * Every shelved entry together, in the kinds' order, or only the kinds chosen (none chosen is all
 * of them, as a filter that lets everything through).
 */
export function allEntries(library: ReadonlyMap<MediaKind, MediaEntry[]>, kinds: ReadonlySet<MediaKind> = new Set()): MediaEntry[] {
  return SHELVED_KINDS.filter((kind) => !kinds.size || kinds.has(kind)).flatMap((kind) => library.get(kind) ?? []);
}

/** Every library entry across all five kinds, including videos. */
export function allLibraryEntries(library: ReadonlyMap<MediaKind, MediaEntry[]>): MediaEntry[] {
  return KINDS.flatMap((spec) => library.get(spec.kind) ?? []);
}

/** How many of each shelved kind there are, for the kind chips. */
export function kindCounts(library: ReadonlyMap<MediaKind, MediaEntry[]>): [MediaKind, number][] {
  return SHELVED_KINDS.map((kind) => [kind, library.get(kind)?.length ?? 0]);
}

/** Turns a kind on or off among the chosen ones. Choosing every kind is choosing none: everything shows. */
export function toggleKind(kinds: ReadonlySet<MediaKind>, kind: MediaKind): Set<MediaKind> {
  const next = new Set(kinds);
  if (next.has(kind)) next.delete(kind);
  else next.add(kind);
  return SHELVED_KINDS.every((shelved) => next.has(shelved)) ? new Set() : next;
}

/** How many were listened to, watched or finished in each month of a year. */
export function monthCounts(entries: MediaEntry[], year: number): number[] {
  const counts = Array.from({ length: 12 }, () => 0);
  for (const entry of entries) {
    const [y, m] = (entry.date ?? '').split('-').map(Number);
    if (y === year && m && m >= 1 && m <= 12) counts[m - 1] = (counts[m - 1] ?? 0) + 1;
  }
  return counts;
}

/** The entries of one month by day of the month, for the calendar of covers. `month` is 0–11. */
export function monthCovers(entries: MediaEntry[], year: number, month: number): Map<number, MediaEntry[]> {
  const days = new Map<number, MediaEntry[]>();
  const prefix = `${year}-${String(month + 1).padStart(2, '0')}-`;
  const matches = entries.filter((entry) => entry.date?.startsWith(prefix));
  for (const entry of sortEntries(matches, 'rating')) {
    const date = Number(entry.date!.slice(8, 10));
    const onDay = days.get(date);
    if (onDay) onDay.push(entry);
    else days.set(date, [entry]);
  }
  return days;
}

/** The month the calendar opens on: this month if something is in it, or else the latest month that has something. */
export function calendarStart(entries: MediaEntry[], today: Date): { year: number; month: number } {
  const now = { year: today.getFullYear(), month: today.getMonth() };
  const through = isoDate(today);
  let latest = '';
  for (const { date } of entries) {
    if (date && date <= through && date > latest) latest = date;
  }
  if (!latest || latest.startsWith(through.slice(0, 8))) return now;
  return { year: Number(latest.slice(0, 4)), month: Number(latest.slice(5, 7)) - 1 };
}

export const isoDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** True for a real calendar day written YYYY-MM-DD. */
export function isDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const real = new Date(year, month - 1, date);
  return real.getFullYear() === year && real.getMonth() === month - 1 && real.getDate() === date;
}

// ---------------------------------------------------------------- a new note

export interface MediaDraft {
  trackList?: string[];
  title: string;
  maker: string;
  year: string;
  genres: string[];
  /** 0–100, or '' for not rated yet. */
  rating: string;
  /** YYYY-MM-DD, or ''. */
  date: string;
  started: string;
  /** Offset-aware ISO timestamp recorded when the library note is created. */
  addedAt?: string;
}

/** Why a draft can't be saved yet, or `undefined` when it can. */
export function draftProblem(draft: MediaDraft): string | undefined {
  if (!draft.title.trim()) return 'Give it a title.';
  if (!noteFileName(draft.title)) return "That title has nothing left to name a note with. Try another.";
  if (draft.rating.trim()) {
    const rating = Number(draft.rating);
    if (!/^\d+$/.test(draft.rating.trim()) || rating > 100) return 'A rating is a whole number from 0 to 100.';
  }
  if (draft.year.trim() && !/^\d{1,4}$/.test(draft.year.trim())) return 'A year is a number, like 1994.';
  for (const date of [draft.date, draft.started]) if (date.trim() && !isDate(date.trim())) return `${date.trim()} isn't a date like 2026-10-27.`;
  return undefined;
}

/**
 * A title as a note's file name: what Obsidian refuses in a name or a [[link]] goes, a colon
 * becomes " - " as the vault's own book notes have it, and spaces close up. `''` if nothing is left.
 */
export function noteFileName(title: string): string {
  const name = title
    .normalize('NFC')
    .replace(/\s*:\s*/g, ' - ')
    .replace(/[\\/*?"<>|#^[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120)
    .trim();
  return name && !noteNameProblem(name) ? name : '';
}

/** A cover's file name stem: lower case words joined by hyphens ("dog-man-star"), in any script. */
export function coverStem(title: string): string {
  return (
    title
      .normalize('NFC')
      .toLowerCase()
      .replaceAll('&', 'and')
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80)
      .replace(/-+$/, '') || 'cover'
  );
}

const IMAGE = /\.(svg|png|jpe?g|gif|webp)$/i;
const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/**
 * A cover path in the kind's `_attachments` folder whose name no image in the vault has yet, in
 * any extension, so `![[name]]` can only mean this file. The extension is `.jpg`; the backend
 * changes it if the image turns out to be another format.
 */
export function coverPath(spec: KindSpec, title: string, files: VaultFile[]): string {
  const taken = new Set(files.filter((file) => IMAGE.test(file.path)).map((file) => baseName(file.path).replace(IMAGE, '').normalize('NFC').toLowerCase()));
  const stem = coverStem(title);
  let name = stem;
  for (let n = 2; taken.has(name); n += 1) name = `${stem}-${n}`;
  return `${LIBRARY_ROOT}/${spec.folder}/_attachments/${name}.jpg`;
}

/** The new note's path, and whether a note with that name is in the folder already. */
export function notePath(spec: KindSpec, title: string, files: VaultFile[]): { path: string; taken: boolean } {
  const path = `${LIBRARY_ROOT}/${spec.folder}/${noteFileName(title)}.md`;
  const wanted = path.normalize('NFC').toLowerCase();
  return { path, taken: files.some((file) => file.path.normalize('NFC').toLowerCase() === wanted) };
}

/**
 * The overview note a new entry links to: for yearly ones, the "00." note in its folder that
 * names the year ("00. Music 2026 MOC", "00.Music 2026 MOC", "00. Kino 2026"); for books the one
 * "00." note that names no year ("00. Books"). `undefined` when the vault has none.
 */
export function findOverview(spec: KindSpec, files: VaultFile[], year: number): string | undefined {
  const folder = `${LIBRARY_ROOT}/${spec.folder}/`.toLowerCase();
  const titles = files
    .filter((file) => file.kind === 'note' && file.path.toLowerCase().startsWith(folder) && !file.path.slice(folder.length).includes('/'))
    .map((file) => noteTitle(file.path))
    .filter((title) => title.startsWith('00.'))
    .sort();
  if (spec.moc === 'single') {
    const plain = titles.filter((title) => !/\b(19|20)\d\d\b/.test(title));
    return plain.length === 1 ? plain[0] : undefined;
  }
  return titles.find((title) => new RegExp(`\\b${year}\\b`).test(title));
}

/** A YAML value written plain when that reads back as the same text, and in double quotes when it wouldn't. */
export function yamlText(value: string): string {
  const plain = value.trim() === value && value !== '' && !/[\r\n\t]/.test(value);
  if (plain) {
    try {
      const read: unknown = parse(`k: ${value}\n`);
      if (typeof read === 'object' && read !== null && (read as { k?: unknown }).k === value) return value;
    } catch {
      // Not plain YAML: quoted below.
    }
  }
  return JSON.stringify(value);
}

const BARE: Partial<Record<keyof KindSpec['keys'], RegExp>> = {
  year: /^\d{1,4}$/,
  rating: /^\d{1,3}$/,
  date: /^\d{4}-\d{2}-\d{2}$/,
  started: /^\d{4}-\d{2}-\d{2}$/,
};

/**
 * A new note's text, in the vault's format for its kind: the properties in the order its notes
 * have them, then a link to the year's overview (if the vault has it), then the cover embed.
 * Values the form left empty are written as an empty property, as the vault's template does.
 */
export function mediaNoteText(spec: KindSpec, draft: MediaDraft, links: { overview?: string; cover?: string }): string {
  const values: Record<keyof KindSpec['keys'], string | string[]> = {
    maker: draft.maker.trim(),
    year: draft.year.trim(),
    genre: draft.genres.map((genre) => genre.trim()).filter(Boolean),
    rating: draft.rating.trim(),
    date: draft.date.trim(),
    started: draft.started.trim(),
    tracks: [],
  };
  const lines = ['---'];
  for (const name of spec.order) {
    const key = spec.keys[name];
    if (!key) continue;
    const value = values[name];
    if (!value.length && spec.sparse?.includes(name)) continue;
    if (Array.isArray(value)) {
      lines.push(`${key}:`, ...value.map((item) => `  - ${yamlText(item)}`));
    } else {
      // Years, ratings and dates are written bare, as the vault has them; the rest is text.
      const written = value && (BARE[name]?.test(value) ? value : yamlText(value));
      lines.push(written ? `${key}: ${written}` : `${key}:`);
    }
  }
  if (spec.kind === 'album' && draft.trackList?.length) {
    lines.push('tracks:', ...draft.trackList.map((title) => `  - ${yamlText(title)}`));
  }
  if (draft.addedAt && isoTimestampOf(draft.addedAt)) {
    lines.push(`addedAt: ${yamlText(draft.addedAt.trim())}`);
  }
  lines.push('---');
  const body: string[] = [];
  if (links.overview) {
    const year = /\b(19|20)\d\d\b/.exec(links.overview)?.[0];
    body.push(spec.mocAlias && year ? `[[${links.overview}|${spec.mocAlias} ${year}]]` : `[[${links.overview}]]`);
  }
  if (links.cover) body.push(`![[${baseName(links.cover)}|${spec.coverWidth}]]`);
  return `${lines.join('\n')}\n${body.length ? `${body.join('\n\n')}\n` : ''}`;
}

/**
 * The note's cover, and the file it shows: its first embedded image, when nothing but links (the
 * overview's), other images' embeds and blank lines come before it, as the vault's notes and new
 * ones have it. An image further down, after a heading or some text, is a page of the note, not
 * its cover: two of the vault's books embed their notes' pages so.
 */
export function coverEmbed(
  body: string,
  path: string,
  resolve: (target: string, from: string) => VaultFile | undefined,
): { link: WikilinkMatch; file: VaultFile } | undefined {
  let from = 0;
  for (const link of findWikilinks(body)) {
    if (body.slice(from, link.index).trim()) return undefined;
    from = link.index + link.length;
    if (!link.embed) continue;
    const file = resolve(link.target, path);
    if (file?.kind === 'image') return { link, file };
    // An image that isn't in the vault may come before the cover; anything else embedded is the note's own.
    if (!IMAGE.test(link.target)) return undefined;
  }
  return undefined;
}

/**
 * What a media page shows of the note's text: the body without the cover embed the hero already
 * shows. Only for drawing; the note itself is never changed.
 */
export function bodyWithoutCover(body: string, link?: WikilinkMatch): string {
  if (!link) return body;
  const before = body.slice(0, link.index).replace(/[ \t]*$/, '');
  const after = body.slice(link.index + link.length).replace(/^[ \t]*/, '');
  return `${before}${after}`.replace(/\n{3,}/g, '\n\n');
}

/** The image type of a cover's bytes, for showing it from a blob. */
export function imageType(bytes: Uint8Array): string | undefined {
  const starts = (...head: number[]) => head.every((byte, i) => bytes[i] === byte);
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return 'image/webp';
  return undefined;
}


export interface LogMediaActivityInput {
  /** Defaults to the kind's primary consumption verb (`Listened`, `Watched`, `Finished`). */
  verb?: LibraryActivityVerb;
  /** Exact epoch milliseconds for a timed log ("Log now"). Omit for date-only logs. */
  at?: number;
  /** Civil YYYY-MM-DD date for a date-only log (never synthesizes 00:00). */
  date?: string;
  /** IANA time zone for formatting `at`. Defaults to system time zone. */
  timeZone?: string;
  /** Optional short note alongside the log entry. */
  note?: string;
  /** Optional explicit block ID (`log-...`). */
  blockId?: string;
}

function formatLibraryOffsetIso(epochMs: number, zone = systemCalendarZone()): { iso: string; dayIso: string } {
  const zdt = calendarMoment(epochMs, zone);
  const pad = (n: number) => String(n).padStart(2, '0');
  const dayIso = `${String(zdt.year).padStart(4, '0')}-${pad(zdt.month)}-${pad(zdt.day)}`;
  const iso = `${dayIso}T${pad(zdt.hour)}:${pad(zdt.minute)}:${pad(zdt.second)}${zdt.offset}`;
  return { iso, dayIso };
}

function libraryLogBlockId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `log-${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
  }
  return `log-${Date.now().toString(36)}`;
}

/**
 * Appends an explicit consumption log entry under `### Activity` in a media note and updates the
 * matching scalar frontmatter date compatibly when the new date is at least as recent.
 * Preserves existing YAML spelling (`Finshed` vs `Finished`), unrelated properties, and Thoughts.
 * If the note previously held an earlier distinct scalar date without an `### Activity` log,
 * retains that earlier scalar date as an honest date-only bullet so history is never lost.
 */
export function logMediaActivity(
  noteText: string,
  spec: KindSpec,
  input: LogMediaActivityInput,
): { text: string; entry: LibraryActivityEntry } {
  const verb: LibraryActivityVerb = input.verb ?? (spec.dateLabel as LibraryActivityVerb);
  let dayIso: string;
  let atIso: string | undefined;
  if (input.at !== undefined) {
    if (!Number.isFinite(input.at)) throw new Error('Invalid activity timestamp.');
    const formatted = formatLibraryOffsetIso(input.at, input.timeZone);
    dayIso = formatted.dayIso;
    atIso = formatted.iso;
  } else if (input.date && isDate(input.date.trim())) {
    dayIso = input.date.trim();
  } else {
    throw new Error('Provide either a valid timestamp or a YYYY-MM-DD date.');
  }

  const blockId = input.blockId?.trim() || libraryLogBlockId();
  const cleanNote = input.note?.replace(/[\r\n]+/g, ' ').replace(/\[at::/gi, '').trim();

  const { properties, body } = parseNote(noteText);
  const existingLogs = parseLibraryActivity(body);

  // Determine the matching scalar property (preserving note's own spelling)
  const scalarKeySpec = verb === 'Started' ? spec.keys.started : spec.keys.date;
  const existingSpelling = scalarKeySpec
    ? keyIn(properties, scalarKeySpec) ?? (spec.kind === 'book' && verb === 'Finished' ? keyIn(properties, 'Finished') : undefined) ?? scalarKeySpec
    : undefined;
  const previousScalarDate = existingSpelling ? dateOf(field(properties, existingSpelling)) : undefined;

  let next = noteText;
  if (existingSpelling && (!previousScalarDate || dayIso >= previousScalarDate)) {
    next = setProperty(next, existingSpelling, dayIso);
  }

  const eol = next.includes('\r\n') ? '\r\n' : '\n';
  const trailingNewline = next.endsWith(eol);
  const lines = next ? next.split(eol) : [];
  if (trailingNewline && lines.length && lines[lines.length - 1] === '') lines.pop();

  const newBullets: string[] = [];
  // Retain an earlier distinct scalar date as honest date-only history if no same-verb log covers it.
  if (
    previousScalarDate &&
    previousScalarDate !== dayIso &&
    dayIso > previousScalarDate &&
    !isScalarMirroredByLogs(existingLogs, verb, previousScalarDate, input.timeZone)
  ) {
    newBullets.push(`- ${verb} [at:: ${previousScalarDate}]`);
  }

  const fieldValue = atIso ?? dayIso;
  const bullet = cleanNote
    ? `- ${verb} ${cleanNote} [at:: ${fieldValue}] ^${blockId}`
    : `- ${verb} [at:: ${fieldValue}] ^${blockId}`;
  newBullets.push(bullet);

  // Locate existing `### Activity` heading outside frontmatter and code fences
  let frontmatter = /^\uFEFF?---[ \t]*$/.test(lines[0] ?? '');
  let fence: { char: string; length: number } | undefined;
  let activityStart = -1;
  let activityLevel = 0;
  let activityEnd = lines.length;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? '';
    if (frontmatter) {
      if (i > 0 && /^---[ \t]*$/.test(raw)) frontmatter = false;
      continue;
    }
    const trimmed = raw.trim();
    const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
    if (fence) {
      if (fenceMatch && fenceMatch[1]![0] === fence.char && fenceMatch[1]!.length >= fence.length && !fenceMatch[2]!.trim()) fence = undefined;
      continue;
    }
    if (fenceMatch) {
      fence = { char: fenceMatch[1]![0]!, length: fenceMatch[1]!.length };
      continue;
    }
    const heading = /^(#{1,6})[ \t]+(.+?)[ \t]*#*$/.exec(raw);
    if (heading) {
      const level = heading[1]!.length;
      const title = heading[2]!.trim();
      if (activityStart >= 0 && level <= activityLevel) {
        activityEnd = i;
        break;
      }
      if (activityStart < 0 && /^activity$/i.test(title)) {
        activityStart = i + 1;
        activityLevel = level;
      }
    }
  }

  let insertedLine: number;
  if (activityStart >= 0) {
    let insertAt = activityEnd;
    while (insertAt > activityStart && !(lines[insertAt - 1] ?? '').trim()) insertAt -= 1;
    const prefix = insertAt === activityStart ? [''] : [];
    insertedLine = insertAt + prefix.length + newBullets.length - 1;
    lines.splice(insertAt, 0, ...prefix, ...newBullets);
  } else {
    let insertAt = lines.length;
    while (insertAt > 0 && !(lines[insertAt - 1] ?? '').trim()) insertAt -= 1;
    const block: string[] = [];
    if (insertAt > 0) block.push('');
    block.push('### Activity', '', ...newBullets);
    insertedLine = insertAt + block.length - 1;
    lines.splice(insertAt, lines.length - insertAt, ...block);
  }

  const finalText = lines.join(eol) + (trailingNewline || next === '' ? eol : '');
  const entry: LibraryActivityEntry = {
    verb,
    date: dayIso,
    ...(atIso ? { at: atIso } : {}),
    ...(cleanNote ? { note: cleanNote } : {}),
    blockId,
    line: insertedLine,
  };
  return { text: finalText, entry };
}


// ---------------------------------------------------------------- Inline card metadata & title editing

const CONTROL_CHARS = /[\r\n\p{Cc}]/u;
const FULLWIDTH_DIGITS = /[\uFF10-\uFF19]/g;

/** Normalizes a media card title draft and returns an error string if invalid. */
export function inlineTitleProblem(value: string): string | undefined {
  const normalized = value.normalize('NFC');
  if (CONTROL_CHARS.test(normalized)) return 'A note name must be a single line.';
  const trimmed = normalized.trim();
  const baseProblem = noteNameProblem(trimmed);
  if (baseProblem) return baseProblem;
  const base = trimmed.replace(/\.md$/i, '').trim();
  if (!base) return 'Give the note a name.';
  if (base.startsWith('.')) return "A note name can't start with a dot.";
  if (/^00\./i.test(base)) return 'Overview names starting with "00." are reserved.';
  if (base.length > 200) return 'A note name must be 200 characters or fewer.';
  return undefined;
}

/** Normalizes a creator field (Artist / Director / Author / Channel); empty clears the value. */
export function normalizeMakerInput(value: string): { value: string; error?: string } {
  const normalized = value.normalize('NFC');
  if (CONTROL_CHARS.test(normalized)) return { value: normalized, error: 'Enter a single line.' };
  return { value: normalized.trim() };
}

/** Normalizes a Year field (converting full-width Japanese digits `０-９` to ASCII); empty clears the value. */
export function normalizeYearInput(value: string): { value: string; error?: string } {
  const ascii = value
    .normalize('NFC')
    .replace(FULLWIDTH_DIGITS, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .trim();
  if (!ascii) return { value: '' };
  if (!/^\d{1,4}$/.test(ascii)) {
    return { value: ascii, error: 'Enter a year with 1–4 digits, or leave blank to clear.' };
  }
  return { value: ascii };
}

/**
 * Conditionally updates a media note's creator or year frontmatter property on fresh note text.
 * Resolves existing key casing, rejects conflicting duplicate case variants, checks same-field
 * concurrent edits when `expectedCurrent` is provided, and delegates to `setProperty`.
 */
export function setMediaMetadataField(
  text: string,
  spec: KindSpec,
  fieldKind: 'maker' | 'year',
  rawValue: string,
  expectedCurrent?: string,
): string | undefined {
  const canonicalKey = fieldKind === 'maker' ? spec.keys.maker : spec.keys.year;
  if (!canonicalKey) throw new Error(`${spec.one} notes do not have a ${fieldKind} field.`);
  const parsed = fieldKind === 'maker' ? normalizeMakerInput(rawValue) : normalizeYearInput(rawValue);
  if (parsed.error) throw new Error(parsed.error);

  const { properties } = parseNote(text);
  const wanted = canonicalKey.toLowerCase();
  const matchingKeys = Object.keys(properties).filter((name) => name.toLowerCase() === wanted);
  if (matchingKeys.length > 1) {
    throw new Error(`This note defines multiple ${canonicalKey} keys (${matchingKeys.join(', ')}). Edit it in Markdown to resolve.`);
  }
  const effectiveKey = matchingKeys[0] ?? canonicalKey;
  const currentRaw = properties[effectiveKey];
  const currentValue = currentRaw === null || currentRaw === undefined ? '' : typeof currentRaw === 'string' || typeof currentRaw === 'number' ? String(currentRaw).trim() : undefined;
  if (currentValue === undefined) {
    throw new Error(`${effectiveKey} has a structured YAML value; edit it in Markdown.`);
  }
  if (expectedCurrent !== undefined && currentValue !== expectedCurrent.trim()) {
    throw new Error(`${effectiveKey} changed elsewhere in this note.`);
  }
  if (currentValue === parsed.value) return undefined;
  return setProperty(text, effectiveKey, parsed.value);
}


// ---------------------------------------------------------------- Activity rows, mirror matching & deletion

/**
 * Resolves the civil YYYY-MM-DD day of a Library activity entry in `zone` when timed, or its
 * recorded civil date when date-only.
 */
export function activityCivilDate(entry: Pick<LibraryActivityEntry, 'date' | 'at'>, zone = systemCalendarZone()): string {
  if (entry.at && entry.at.endsWith('Z')) {
    const ms = Date.parse(entry.at);
    if (Number.isFinite(ms)) {
      return formatLibraryOffsetIso(ms, zone).dayIso;
    }
  }
  return entry.date;
}

/**
 * Shared mirror rule for MediaPage and DailyActivity: true when an explicit same-verb log already
 * mirrors `scalarDate` (either on its recorded local day or in the active display `zone`),
 * preventing duplicate rows after timezone changes.
 */
export function isScalarMirroredByLogs(
  logs: readonly LibraryActivityEntry[] | undefined,
  verb: LibraryActivityVerb,
  scalarDate: string,
  zone = systemCalendarZone(),
): boolean {
  if (!logs?.length) return false;
  return logs.some((log) => log.verb === verb && (log.date === scalarDate || activityCivilDate(log, zone) === scalarDate));
}

export type MediaActivityRow =
  | {
      id: string;
      source: 'log';
      verb: LibraryActivityVerb;
      date: string;
      at?: string;
      note?: string;
      blockId?: string;
      rawLine?: string;
      line: number;
    }
  | {
      id: string;
      source: 'scalar';
      verb: LibraryActivityVerb;
      date: string;
      at?: string;
    };

/**
 * Builds the editable Activity rows shown on a media card: explicit `### Activity` bullets
 * (newest insertion first) plus any legacy scalar-only frontmatter date not mirrored by a bullet.
 */
export function mediaActivityRows(
  entry: MediaEntry,
  spec: KindSpec,
  zone = systemCalendarZone(),
): MediaActivityRow[] {
  const logs = entry.activity ?? [];
  const rows: MediaActivityRow[] = logs
    .slice()
    .reverse()
    .map((item, idx) => ({
      id: item.blockId ? `log:${item.blockId}` : `log:${item.line}:${item.date}:${idx}`,
      source: 'log' as const,
      verb: item.verb,
      date: item.date,
      ...(item.at ? { at: item.at } : {}),
      ...(item.note ? { note: item.note } : {}),
      ...(item.blockId ? { blockId: item.blockId } : {}),
      ...(item.rawLine !== undefined ? { rawLine: item.rawLine } : {}),
      line: item.line,
    }));

  const primaryVerb = spec.dateLabel as LibraryActivityVerb;
  if (entry.date && !isScalarMirroredByLogs(logs, primaryVerb, entry.date, zone)) {
    rows.push({
      id: `scalar:${primaryVerb.toLowerCase()}:${entry.date}`,
      source: 'scalar',
      verb: primaryVerb,
      date: entry.date,
      ...(entry.dateAt ? { at: entry.dateAt } : {}),
    });
  }
  if (spec.kind === 'book' && entry.started && !isScalarMirroredByLogs(logs, 'Started', entry.started, zone)) {
    rows.push({
      id: `scalar:started:${entry.started}`,
      source: 'scalar',
      verb: 'Started',
      date: entry.started,
      ...(entry.startedAt ? { at: entry.startedAt } : {}),
    });
  }
  return rows;
}

export type RemoveMediaActivityTarget =
  | {
      source: 'log';
      verb: LibraryActivityVerb;
      date: string;
      blockId?: string;
      rawLine?: string;
      line?: number;
    }
  | {
      source: 'scalar';
      verb: LibraryActivityVerb;
      date: string;
    };

function resolveScalarKeysForVerb(
  properties: Properties,
  spec: KindSpec,
  verb: LibraryActivityVerb,
): { keys: string[]; currentDate?: string } {
  if (verb === 'Started') {
    const canonical = spec.keys.started;
    if (!canonical) return { keys: [] };
    const matches = Object.keys(properties).filter((name) => name.toLowerCase() === canonical.toLowerCase());
    if (matches.length > 1) {
      throw new Error(`This note defines multiple ${canonical} keys. Edit it in Markdown to resolve.`);
    }
    const effective = matches[0];
    return {
      keys: effective ? [effective] : [],
      currentDate: effective ? dateOf(properties[effective]) : undefined,
    };
  }
  const canonical = spec.keys.date;
  const primaryMatches = Object.keys(properties).filter((name) => name.toLowerCase() === canonical.toLowerCase());
  const aliasMatches =
    spec.kind === 'book' && canonical.toLowerCase() === 'finshed'
      ? Object.keys(properties).filter((name) => name.toLowerCase() === 'finished')
      : [];
  if (primaryMatches.length > 1 || aliasMatches.length > 1) {
    throw new Error(`This note defines multiple ${spec.dateLabel} keys. Edit it in Markdown to resolve.`);
  }
  const primaryKey = primaryMatches[0];
  const aliasKey = aliasMatches[0];
  const primaryDate = primaryKey ? dateOf(properties[primaryKey]) : undefined;
  const aliasDate = aliasKey ? dateOf(properties[aliasKey]) : undefined;
  if (primaryKey && aliasKey && primaryDate && aliasDate && primaryDate !== aliasDate) {
    throw new Error(`This book has conflicting ${primaryKey} (${primaryDate}) and ${aliasKey} (${aliasDate}) dates. Resolve them in Markdown first.`);
  }
  const keys = [primaryKey, aliasKey].filter((k): k is string => Boolean(k));
  return { keys, currentDate: primaryDate ?? aliasDate };
}

function newestSurvivingDate(logs: readonly LibraryActivityEntry[], verb: LibraryActivityVerb, zone: string): string | undefined {
  let newest: string | undefined;
  for (const log of logs) {
    if (log.verb !== verb) continue;
    const day = activityCivilDate(log, zone);
    if (!newest || day > newest) newest = day;
  }
  return newest;
}

/**
 * Removes an explicit `### Activity` bullet (or surfaced legacy scalar-only row) and reconciles the
 * associated frontmatter scalar in ONE atomic note transformation so Daily Activity and Library
 * sorting stay consistent and never resurrect deleted dates.
 */
export function removeMediaActivity(
  noteText: string,
  spec: KindSpec,
  target: RemoveMediaActivityTarget,
  options?: { timeZone?: string },
): string {
  const zone = options?.timeZone ?? systemCalendarZone();
  const { properties, body } = parseNote(noteText);
  const { keys: scalarKeys, currentDate } = resolveScalarKeysForVerb(properties, spec, target.verb);

  if (target.source === 'scalar') {
    const logs = parseLibraryActivity(body);
    if (!scalarKeys.length || currentDate !== target.date) {
      throw new Error('That activity date was already changed or removed.');
    }
    if (isScalarMirroredByLogs(logs, target.verb, target.date, zone)) {
      throw new Error('That activity entry changed in the note.');
    }
    const replacement = newestSurvivingDate(logs, target.verb, zone) ?? '';
    let next = noteText;
    for (const scalarKey of scalarKeys) {
      next = setProperty(next, scalarKey, replacement);
    }
    return next;
  }

  // Locate the exact bullet inside `### Activity` while preserving BOM, EOL, fences, and comments.
  const eol = noteText.includes('\r\n') ? '\r\n' : '\n';
  const trailingNewline = noteText.endsWith(eol);
  const lines = noteText ? noteText.split(eol) : [];
  if (trailingNewline && lines.length && lines[lines.length - 1] === '') lines.pop();

  let frontmatterEnd = 0;
  if (/^\uFEFF?---[ \t]*$/.test(lines[0] ?? '')) {
    for (let i = 1; i < lines.length; i++) {
      if (/^---[ \t]*$/.test(lines[i] ?? '')) {
        frontmatterEnd = i + 1;
        break;
      }
    }
  }

  const bodyLines = lines.slice(frontmatterEnd);
  const parsedBodyLogs = parseLibraryActivity(bodyLines.join('\n'));
  const matches = target.blockId
    ? parsedBodyLogs.filter((item) => item.blockId === target.blockId)
    : target.rawLine !== undefined
      ? parsedBodyLogs.filter((item) => !item.blockId && item.rawLine === target.rawLine && item.verb === target.verb && item.date === target.date)
      : [];

  let chosen: LibraryActivityEntry | undefined;
  if (target.blockId) {
    if (matches.length === 0) throw new Error('That activity entry was already changed or removed.');
    if (matches.length > 1) throw new Error('Multiple activity entries share the same block ID; edit this note in Markdown.');
    chosen = matches[0]!;
    if (target.rawLine !== undefined && chosen.rawLine !== target.rawLine) {
      throw new Error('That activity entry changed in the note.');
    }
  } else {
    if (matches.length === 0) throw new Error('That activity entry was already changed or removed.');
    if (matches.length === 1) {
      chosen = matches[0]!;
    } else if (target.line !== undefined) {
      const exact = matches.filter((item) => item.line === target.line);
      if (exact.length !== 1) throw new Error('Multiple identical activity entries exist; edit this note in Markdown.');
      chosen = exact[0]!;
    } else {
      throw new Error('Multiple identical activity entries exist; edit this note in Markdown.');
    }
  }

  const removeAbsoluteIndex = frontmatterEnd + chosen.line;
  lines.splice(removeAbsoluteIndex, 1);

  // If the Activity heading section is now completely empty (no remaining bullets, text, or comments),
  // remove the empty heading and its immediately preceding blank separator line.
  let headingIdx = -1;
  let headingLevel = 0;
  let sectionEnd = lines.length;
  let fence: { char: string; length: number } | undefined;
  for (let i = frontmatterEnd; i < lines.length; i++) {
    const raw = lines[i] ?? '';
    const trimmed = raw.trim();
    const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
    if (fence) {
      if (fenceMatch && fenceMatch[1]![0] === fence.char && fenceMatch[1]!.length >= fence.length && !fenceMatch[2]!.trim()) fence = undefined;
      continue;
    }
    if (fenceMatch) {
      fence = { char: fenceMatch[1]![0]!, length: fenceMatch[1]!.length };
      continue;
    }
    const heading = /^(#{1,6})[ \t]+(.+?)[ \t]*#*$/.exec(raw);
    if (heading) {
      const level = heading[1]!.length;
      const title = heading[2]!.trim();
      if (headingIdx >= 0 && level <= headingLevel) {
        sectionEnd = i;
        break;
      }
      if (headingIdx < 0 && /^activity$/i.test(title) && i < removeAbsoluteIndex) {
        headingIdx = i;
        headingLevel = level;
      }
    }
  }
  if (headingIdx >= 0) {
    const hasContent = lines.slice(headingIdx + 1, sectionEnd).some((line) => line.trim().length > 0);
    if (!hasContent) {
      let startCut = headingIdx;
      while (startCut > frontmatterEnd && !(lines[startCut - 1] ?? '').trim()) startCut -= 1;
      lines.splice(startCut, sectionEnd - startCut);
    }
  }

  let next = lines.join(eol) + (trailingNewline ? eol : '');

  // Reconcile the associated frontmatter scalar in the same write.
  if (scalarKeys.length && currentDate) {
    const removedDayLocal = activityCivilDate(chosen, zone);
    const mirroredScalar = currentDate === chosen.date || currentDate === removedDayLocal;
    if (mirroredScalar) {
      const surviving = parseLibraryActivity(parseNote(next).body);
      const stillCovered = isScalarMirroredByLogs(surviving, chosen.verb, currentDate, zone);
      if (!stillCovered) {
        const replacement = newestSurvivingDate(surviving, chosen.verb, zone) ?? '';
        for (const scalarKey of scalarKeys) {
          next = setProperty(next, scalarKey, replacement);
        }
      }
    }
  }

  return next;
}


// ---------------------------------------------------------------- Compact relogging labels & validation

/** Label for the single relogging trigger button on MediaPage. */
export function mediaRelogLabel(kind: MediaKind, hasDate: boolean): string {
  switch (kind) {
    case 'album':
    case 'podcast':
      return hasDate ? 'Listen again' : 'Log listen';
    case 'film':
    case 'video':
      return hasDate ? 'Watch again' : 'Log watch';
    case 'book':
      return hasDate ? 'Read again' : 'Log read';
  }
}

/** Validates a civil YYYY-MM-DD date entered in the relog popover (must be a real date <= today). */
export function validatePastLogDate(raw: string, todayIso?: string): { value?: string; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { error: 'Choose a date (YYYY-MM-DD).' };
  if (!isDate(trimmed)) return { error: 'Enter a valid date (YYYY-MM-DD).' };
  if (todayIso && trimmed > todayIso) return { error: 'Choose today or an earlier date.' };
  return { value: trimmed };
}
