import { genreName } from './library';
import { DEFAULT_STOREFRONT, resolveStorefront, type AlbumStorefront, type Source, type StorefrontCode } from './librarySources';
import type { PodcastArtwork } from './podcasts';

// Where "Add" finds an album, film, book or podcast episode: public services that need no account,
// asked only when the user types a search, picks a result or a show. The backend
// (src-tauri/src/net.rs) refuses any other host. A search asks one or more services together;
// each has a search URL and a parser for its answer, and tests feed the parsers recorded answers
// from test/fixtures/lookup/.

/** Where a kind is looked up: albums on MusicBrainz, films on Wikipedia, books on Wikipedia and Open Library, podcasts on iTunes. */
export type { Source } from './librarySources';
/** One service a search asks. */
export type Service = 'musicbrainz' | 'wikipedia' | 'openlibrary' | 'itunes';

export interface LookupResult {
  /** The source's id, unique among the results. */
  id: string;
  title: string;
  maker?: string;
  year?: string;
  genres: string[];
  /** A small cover for the results, and the full one saved with the note. */
  thumb?: string;
  cover?: string;
  /** Original artwork URL returned by the provider when `cover` was upgraded to a larger size. */
  coverFallback?: string;
  /** A faint line about it: "Album · Live", "503 episodes". */
  note?: string;
  /** What its source says it is, in place of the maker and year on its card: Wikipedia's "2023 film by Cord Jefferson". */
  about?: string;
  /** The service it came from, named on its card when a search asks more than one. */
  from?: Service;
  /** MusicBrainz: the page with its genres, read once it is picked. */
  details?: string;
  /** Wikipedia: its Wikidata item, read once it is picked for who made it (director or author), its year and genres. */
  wikidata?: { item: string; maker: 'P57' | 'P50' | 'P175' };
  /** iTunes: a podcast's episodes, listed once the show is picked. */
  episodes?: string;
}

/** One episode of a show, with what the list of them shows besides the card. */
export interface EpisodeResult extends LookupResult {
  /** The day it came out, YYYY-MM-DD. */
  released?: string;
  /** How long it runs, in whole minutes. */
  minutes?: number;
}

/** The hosts a lookup may reach. The backend's list (HOSTS in src-tauri/src/net.rs) is the one enforced; a test keeps the two the same. */
export const LOOKUP_HOSTS = [
  'musicbrainz.org',
  'coverartarchive.org',
  'archive.org',
  'itunes.apple.com',
  'openlibrary.org',
  'covers.openlibrary.org',
  'en.wikipedia.org',
  'www.wikidata.org',
];
/** Subdomains allowed as a family: archive.org's mirrors (the Cover Art Archive redirects there), iTunes artwork, and Wikimedia's images (upload., thumb.). */
export const LOOKUP_HOST_SUFFIXES = ['.archive.org', '.mzstatic.com', '.wikimedia.org'];

/** The backend's rule, here so the URLs the sources build can be checked against it: https, the default port, no login, a listed host. */
export function allowedUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = parsed.hostname;
  return (
    parsed.protocol === 'https:' &&
    !parsed.port &&
    !parsed.username &&
    !parsed.password &&
    (LOOKUP_HOSTS.includes(host) || LOOKUP_HOST_SUFFIXES.some((suffix) => host.length > suffix.length && host.endsWith(suffix)))
  );
}

export const SERVICE_NAMES: Record<Service, string> = {
  musicbrainz: 'MusicBrainz',
  wikipedia: 'Wikipedia',
  openlibrary: 'Open Library',
  itunes: 'iTunes',
};

/** The services each source asks, in the order their results are listed. */
export const SOURCE_SERVICES: Record<Source, Service[]> = {
  'auto-album': ['itunes', 'musicbrainz', 'wikipedia'],
  'itunes-album': ['itunes'],
  musicbrainz: ['musicbrainz'],
  'wikipedia-album': ['wikipedia'],
  'wikipedia-book': ['wikipedia'],
  'wikipedia-podcast': ['wikipedia'],
  openlibrary: ['openlibrary'],
  'wikipedia-film': ['wikipedia'],
  'wikipedia-openlibrary': ['wikipedia', 'openlibrary'],
  'itunes-podcast': ['itunes'],
};

/** Where each kind is looked up, by name, for the search box. */
export const SOURCE_NAMES: Record<Source, string> = {
  'auto-album': 'Auto',
  'itunes-album': 'iTunes',
  musicbrainz: 'MusicBrainz',
  'wikipedia-album': 'Wikipedia',
  'wikipedia-book': 'Wikipedia',
  'wikipedia-podcast': 'Wikipedia',
  openlibrary: 'Open Library',
  'wikipedia-film': 'Wikipedia',
  'wikipedia-openlibrary': 'Wikipedia and Open Library',
  'itunes-podcast': 'iTunes',
};

/**
 * How long typing must pause before a search goes out, in milliseconds. Album Auto and MusicBrainz
 * wait slightly longer so rapid typing does not queue obsolete lookups.
 */
export const SEARCH_PAUSE: Record<Source, number> = {
  'auto-album': 550,
  'itunes-album': 350,
  musicbrainz: 550,
  'wikipedia-album': 220,
  'wikipedia-book': 220,
  'wikipedia-podcast': 220,
  openlibrary: 220,
  'wikipedia-film': 220,
  'wikipedia-openlibrary': 220,
  'itunes-podcast': 220,
};

// Lucene's special characters, so "AC/DC" or "Sunn O)))" are searched as words.
const LUCENE = /[+\-&|!(){}[\]^"~*?:\\/]/g;
const CJK_SCRIPT = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

export interface ParsedAlbumQuery {
  raw: string;
  normalized: string;
  artist?: string;
  album?: string;
  hasCjk: boolean;
}

/**
 * Normalizes an album search query to NFC, collapses whitespace, and splits a single spaced
 * dash (`Artist - Album`, en dash, or em dash) while preserving in-word punctuation like `AC/DC`
 * or `Post-Punk`.
 */
export function parseAlbumQuery(query: string): ParsedAlbumQuery {
  const normalized = query.normalize('NFC').trim().replace(/\s+/g, ' ');
  const hasCjk = CJK_SCRIPT.test(normalized);
  const separators = [...normalized.matchAll(/\s+[-–—]\s+/g)];
  if (separators.length === 1) {
    const match = separators[0]!;
    const idx = match.index ?? -1;
    const left = idx > 0 ? normalized.slice(0, idx).trim() : '';
    const right = idx >= 0 ? normalized.slice(idx + match[0].length).trim() : '';
    if (left && right) {
      return { raw: query, normalized, artist: left, album: right, hasCjk };
    }
  }
  return { raw: query, normalized, hasCjk };
}

/** Builds an iTunes Search API album URL for one explicit storefront. */
export function itunesAlbumUrl(query: string, storefront: StorefrontCode = 'us'): string {
  const parsed = parseAlbumQuery(query);
  const plain = parsed.artist && parsed.album ? `${parsed.artist} ${parsed.album}` : parsed.normalized;
  const lang = storefront === 'jp' && parsed.hasCjk ? '&lang=ja_jp' : '';
  return `https://itunes.apple.com/search?media=music&entity=album&term=${encodeURIComponent(plain)}&country=${encodeURIComponent(storefront)}&limit=12${lang}`;
}

function musicBrainzAlbumUrl(query: string): string {
  const parsed = parseAlbumQuery(query);
  if (parsed.artist && parsed.album) {
    const left = parsed.artist.replace(LUCENE, '\\$&');
    const right = parsed.album.replace(LUCENE, '\\$&');
    const plain = `${parsed.artist} ${parsed.album}`.replace(LUCENE, '\\$&');
    const lucene = `(artist:(${left}) AND releasegroup:(${right})) OR (releasegroup:(${left}) AND artist:(${right})) OR (${plain})`;
    return `https://musicbrainz.org/ws/2/release-group?query=${encodeURIComponent(lucene)}&fmt=json&limit=12`;
  }
  return `https://musicbrainz.org/ws/2/release-group?query=${encodeURIComponent(parsed.normalized.replace(LUCENE, '\\$&'))}&fmt=json&limit=12`;
}

/** Wikipedia's search, with each page's lead image (non-free posters and covers too), its one-line description and its Wikidata item. */
const wikipediaSearch = (words: string) =>
  `https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&generator=search&gsrsearch=${encodeURIComponent(words)}&gsrlimit=8&gsrnamespace=0&prop=pageimages|description|pageprops&piprop=thumbnail&pithumbsize=500&pilicense=any&ppprop=wikibase_item`;

/** The requests a search makes, one per service, asked together; none while there is nothing to search yet. */
export function searchRequests(source: Source, query: string, storefront: AlbumStorefront = DEFAULT_STOREFRONT): { service: Service; url: string }[] {
  const words = query.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (words.length < 2) return [];
  const term = encodeURIComponent(words);
  switch (source) {
    case 'auto-album':
    case 'itunes-album': {
      const parsed = parseAlbumQuery(words);
      const primary = parsed.hasCjk && storefront === 'auto' ? 'jp' : resolveStorefront(storefront);
      return [{ service: 'itunes', url: itunesAlbumUrl(words, primary) }];
    }
    case 'musicbrainz':
      return [{ service: 'musicbrainz', url: musicBrainzAlbumUrl(words) }];
    case 'wikipedia-album': {
      const parsed = parseAlbumQuery(words);
      const plain = parsed.artist && parsed.album ? `${parsed.artist} ${parsed.album}` : words;
      return [{ service: 'wikipedia', url: wikipediaSearch(`${plain} album`) }];
    }
    case 'wikipedia-film':
      return [{ service: 'wikipedia', url: wikipediaSearch(`${words} film`) }];
    case 'wikipedia-book':
      return [{ service: 'wikipedia', url: wikipediaSearch(`${words} book`) }];
    case 'wikipedia-podcast':
      return [{ service: 'wikipedia', url: wikipediaSearch(`${words} podcast`) }];
    case 'openlibrary':
      return [{ service: 'openlibrary', url: `https://openlibrary.org/search.json?q=${term}&fields=key,title,author_name,first_publish_year,subject,cover_i&limit=10` }];
    case 'wikipedia-openlibrary':
      return [
        { service: 'wikipedia', url: wikipediaSearch(`${words} book`) },
        { service: 'openlibrary', url: `https://openlibrary.org/search.json?q=${term}&fields=key,title,author_name,first_publish_year,subject,cover_i&limit=10` },
      ];
    case 'itunes-podcast':
      return [{ service: 'itunes', url: `https://itunes.apple.com/search?media=podcast&term=${term}&limit=12` }];
  }
}

type Json = Record<string, unknown>;
const object = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {});
const array = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const string = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : typeof value === 'number' ? String(value) : undefined);
const yearOf = (value: unknown) => /^\d{4}/.exec(string(value) ?? '')?.[0];
const unique = (items: string[]) => [...new Set(items.map(genreName).filter(Boolean))];

/**
 * The result cards from the answers that have come so far, by service (one not answered yet, or
 * that failed, is simply missing). Books list Wikipedia's books first, then Open Library's, with
 * a book both have shown once. Anything missing or odd in an answer is skipped, never thrown.
 */
export function parseSearch(source: Source, answers: Partial<Record<Service, unknown>>): LookupResult[] {
  const has = (service: Service) => answers[service] !== undefined;
  switch (source) {
    case 'auto-album': {
      const merged = [
        ...(has('itunes') ? itunesAlbums(answers.itunes) : []),
        ...(has('musicbrainz') ? musicBrainz(answers.musicbrainz) : []),
        ...(has('wikipedia') ? wikipedia(answers.wikipedia, 'album') : []),
      ];
      return dedupeAlbumResults(merged);
    }
    case 'itunes-album':
      return has('itunes') ? itunesAlbums(answers.itunes) : [];
    case 'musicbrainz':
      return has('musicbrainz') ? musicBrainz(answers.musicbrainz) : [];
    case 'wikipedia-album':
      return has('wikipedia') ? wikipedia(answers.wikipedia, 'album') : [];
    case 'wikipedia-film':
      return has('wikipedia') ? wikipedia(answers.wikipedia, 'film') : [];
    case 'wikipedia-book':
      return has('wikipedia') ? wikipedia(answers.wikipedia, 'book') : [];
    case 'wikipedia-podcast':
      return has('wikipedia') ? wikipedia(answers.wikipedia, 'podcast') : [];
    case 'openlibrary':
      return has('openlibrary') ? openLibrary(answers.openlibrary) : [];
    case 'wikipedia-openlibrary': {
      const wiki = has('wikipedia') ? wikipedia(answers.wikipedia, 'book') : [];
      const open = has('openlibrary') ? openLibrary(answers.openlibrary) : [];
      return [...wiki, ...open.filter((book) => !wiki.some((known) => sameBook(known, book)))];
    }
    case 'itunes-podcast':
      return has('itunes') ? podcasts(answers.itunes) : [];
  }
}

/** Artists as MusicBrainz credits them: "Kofi Mensah & Ines Taveira". */
function credited(value: unknown): string | undefined {
  const names = array(value).map((credit) => `${string(object(credit).name) ?? ''}${typeof object(credit).joinphrase === 'string' ? (object(credit).joinphrase as string) : ''}`);
  return names.join('').trim() || undefined;
}

/** The most-voted names in a MusicBrainz genre or tag list, at most three. */
function voted(value: unknown): string[] {
  const votes = array(value)
    .map((item) => ({ name: string(object(item).name), count: Number(object(item).count) }))
    .filter((item): item is { name: string; count: number } => Boolean(item.name) && item.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return unique(votes.map((item) => item.name)).slice(0, 3);
}

function musicBrainz(answer: unknown): LookupResult[] {
  const groups = array(object(answer)['release-groups']).map(object);
  // Best match first; among equal matches, the one with more releases (the well-known one).
  const ranked = groups
    .map((group, i) => ({ group, i, score: Number(group.score) || 0, count: Number(group.count) || 0 }))
    .sort((a, b) => b.score - a.score || b.count - a.count || a.i - b.i);
  return ranked.flatMap(({ group }) => {
    const id = string(group.id);
    const title = string(group.title);
    if (!id || !/^[0-9a-f-]{36}$/.test(id) || !title) return [];
    const kinds = [string(group['primary-type']), ...array(group['secondary-types']).map(string)].filter(Boolean);
    return [
      {
        id,
        title,
        maker: credited(group['artist-credit']),
        year: yearOf(group['first-release-date']),
        genres: voted(group.tags),
        thumb: `https://coverartarchive.org/release-group/${id}/front-250`,
        cover: `https://coverartarchive.org/release-group/${id}/front-500`,
        note: kinds.join(' · ') || undefined,
        from: 'musicbrainz' as const,
        details: `https://musicbrainz.org/ws/2/release-group/${id}?inc=genres+tags+artist-credits&fmt=json`,
      },
    ];
  });
}

/** A picked album with what its MusicBrainz page adds: its genres (or, without any, its tags). */
export function withDetails(result: LookupResult, answer: unknown): LookupResult {
  const page = object(answer);
  const genres = voted(page.genres);
  return {
    ...result,
    maker: credited(page['artist-credit']) ?? result.maker,
    year: yearOf(page['first-release-date']) ?? result.year,
    genres: genres.length ? genres : voted(page.tags).length ? voted(page.tags) : result.genres,
  };
}

/** iTunes artwork at another size: its URLs end in `100x100bb.jpg`. */
const artwork = (url: string | undefined, size: number) => url?.replace(/\/\d+x\d+bb\.(jpg|png)$/, `/${size}x${size}bb.$1`);

function itunesAlbums(answer: unknown): LookupResult[] {
  return array(object(answer).results).flatMap((value): LookupResult[] => {
    const item = object(value);
    if (item.kind === 'podcast' || item.wrapperType === 'artist') return [];
    if (item.wrapperType && item.wrapperType !== 'collection') return [];
    const id = string(item.collectionId);
    const title = string(item.collectionName);
    if (!id || !title) return [];
    const art = string(item.artworkUrl100) ?? string(item.artworkUrl60);
    const upgraded = artwork(art, 600);
    const thumb = artwork(art, 200) ?? art;
    const cover = upgraded ?? art;
    const genre = string(item.primaryGenreName);
    const tracks = string(item.trackCount);
    const collectionType = string(item.collectionType);
    const note = [collectionType && collectionType !== 'Album' ? collectionType : undefined, tracks ? `${tracks} tracks` : undefined]
      .filter(Boolean)
      .join(' · ') || undefined;
    return [
      {
        id: `itunes:${id}`,
        title,
        maker: string(item.artistName),
        year: yearOf(item.releaseDate),
        genres: genre ? unique([genre]) : [],
        thumb,
        cover,
        coverFallback: art && cover && art !== cover ? art : undefined,
        note,
        from: 'itunes' as const,
      },
    ];
  });
}

function podcasts(answer: unknown): LookupResult[] {
  return array(object(answer).results).flatMap((value) => {
    const item = object(value);
    if (item.kind !== 'podcast') return [];
    const id = string(item.collectionId) ?? string(item.trackId);
    const title = string(item.collectionName) ?? string(item.trackName);
    if (!id || !title) return [];
    const art = string(item.artworkUrl100) ?? string(item.artworkUrl600);
    const genre = string(item.primaryGenreName);
    return [
      {
        id,
        title,
        maker: string(item.artistName),
        genres: genre ? unique([genre]) : [],
        thumb: artwork(art, 200),
        cover: artwork(art, 600),
        note: string(item.trackCount) ? `${string(item.trackCount)} episodes` : undefined,
        from: 'itunes' as const,
        episodes: /^\d+$/.test(id) ? episodesUrl(id) : undefined,
      },
    ];
  });
}

/** A show's latest episodes, up to the 200 iTunes gives, newest first. */
export const episodesUrl = (show: string) => `https://itunes.apple.com/lookup?id=${encodeURIComponent(show)}&media=podcast&entity=podcastEpisode&limit=200`;

// An episode's number, as shows put it first ("#494 – ", "Ep. 12: ", "Episode 3 | ") or last
// (" - #1073"). The vault's notes leave it out: "19 Uncomfortable Truths About Human Nature - Gurwinder Bhogal".
const NUMBER_FIRST = /^\s*(?:#\s*|ep(?:isode)?\.?\s*#?\s*)\d+\s*(?:[-–—:|.]\s*)?/i;
const NUMBER_LAST = /\s*[-–—|:]\s*(?:#\s*|ep(?:isode)?\.?\s*#?\s*)\d+\s*$/i;

/** An episode's title as a note is named after it: without its number, at either end. */
export function episodeTitle(name: string): string {
  const plain = name.replace(NUMBER_FIRST, '').replace(NUMBER_LAST, '').trim();
  return plain || name.trim();
}

/**
 * A show's episodes from its iTunes lookup, newest first: each a card whose maker is the show (as
 * the vault's podcast notes name it), with the year it came out, the show's genre and the
 * preferred artwork (the show's by default), falling back to the other when missing.
 * Anything that isn't an episode is skipped, never thrown.
 */
export function parseEpisodes(answer: unknown, show: LookupResult, preferredArtwork: PodcastArtwork = 'show'): EpisodeResult[] {
  const results = array(object(answer).results).map(object);
  const own = results.find((item) => item.kind === 'podcast');
  const genre = string(own?.primaryGenreName);
  const genres = show.genres.length ? show.genres : genre ? unique([genre]) : [];
  const episodes = results.flatMap((item): EpisodeResult[] => {
    if (item.kind !== 'podcast-episode') return [];
    const id = string(item.trackId);
    const name = string(item.trackName);
    if (!id || !name) return [];
    const released = /^\d{4}-\d{2}-\d{2}/.exec(string(item.releaseDate) ?? '')?.[0];
    const millis = Number(item.trackTimeMillis);
    const art = string(item.artworkUrl600) ?? string(item.artworkUrl160) ?? string(item.artworkUrl60);
    const about = string(item.description) ?? string(item.shortDescription);
    return [
      {
        id,
        title: episodeTitle(name),
        maker: string(item.collectionName) ?? show.title,
        year: yearOf(released),
        // The show's genre, as its card had it; the episode's own only when the show has none.
        genres: genres.length ? genres : unique(array(item.genres).map((g) => string(object(g).name) ?? '')).slice(0, 1),
        thumb: preferredArtwork === 'show' ? show.thumb ?? artwork(art, 200) : artwork(art, 200) ?? show.thumb,
        cover: preferredArtwork === 'show' ? show.cover ?? artwork(art, 600) : artwork(art, 600) ?? show.cover,
        released,
        minutes: Number.isFinite(millis) && millis > 0 ? Math.round(millis / 60_000) : undefined,
        about: about?.replace(/\s+/g, ' ').trim(),
      },
    ];
  });
  return episodes.sort((a, b) => (b.released ?? '').localeCompare(a.released ?? ''));
}

const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The episodes that have every typed word in their title or their description, those with them in the title first. */
export function filterEpisodes(episodes: EpisodeResult[], query: string): EpisodeResult[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return episodes;
  const inTitle: EpisodeResult[] = [];
  const inAbout: EpisodeResult[] = [];
  for (const episode of episodes) {
    const title = fold(episode.title);
    const all = `${title} ${fold(episode.about ?? '')}`;
    if (!words.every((word) => all.includes(word))) continue;
    (words.every((word) => title.includes(word)) ? inTitle : inAbout).push(episode);
  }
  return [...inTitle, ...inAbout];
}

/** An episode's length: "52 min", "3 h 43 min", "2 h". */
export function episodeLength(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

// Open Library's subjects mix genres with shelving notes ("nyt:business-books=2017-09-10",
// "Accessible book"); a genre here is a short, plain one.
const SHELVING = /aspects|accessible book|protected daisy|in library|bestseller|large type|open library|staff picks|reading level/i;

function openLibrary(answer: unknown): LookupResult[] {
  return array(object(answer).docs).flatMap((value) => {
    const doc = object(value);
    const id = string(doc.key);
    const title = string(doc.title);
    if (!id || !title) return [];
    const cover = Number(doc.cover_i);
    const has = Number.isInteger(cover) && cover > 0;
    const genres = unique(
      array(doc.subject)
        .map(string)
        .filter((subject): subject is string => Boolean(subject) && !/[:=/,()]/.test(subject ?? '') && (subject?.length ?? 0) <= 28 && (subject?.split(' ').length ?? 0) <= 3 && !SHELVING.test(subject ?? '')),
    ).slice(0, 3);
    const authors = array(doc.author_name).map(string).filter(Boolean) as string[];
    return [
      {
        id,
        title,
        maker: authors[0],
        year: yearOf(doc.first_publish_year),
        genres,
        thumb: has ? `https://covers.openlibrary.org/b/id/${cover}-M.jpg` : undefined,
        cover: has ? `https://covers.openlibrary.org/b/id/${cover}-L.jpg` : undefined,
        note: authors.length > 1 ? `with ${authors.slice(1, 3).join(', ')}` : undefined,
        from: 'openlibrary' as const,
      },
    ];
  });
}

// ---------------------------------------------------------------- Wikipedia and Wikidata

// What a page's one-line description says it is, by the first word in it that names a kind of
// thing: "2023 film by Cord Jefferson" is a film, "2020 fantasy novel by Susanna Clarke" and "Book
// by David Lynch" books, "1999 novel adapted into a film" a book still. Genres, scores, lists and
// identifiers are neither ("Film genre", "2023 film score by Laura Karpman", "Unique numeric book
// identifier"), and a book needs an author or a year ("Self-help book" is a kind of book, not one).
const KIND_WORD =
  /\b(film series|book series|graphic novel|television series|tv series|web series|anime series|miniseries|film|movie|novella|novel|book|memoir|autobiography|biography|essay collection|short story collection|poetry collection|manga|play|album|song|EP|single|video game|genre|score|soundtrack)\b/i;
const FILM_WORDS = new Set(['film', 'movie', 'television series', 'tv series', 'web series', 'anime series', 'miniseries']);
const BOOK_WORDS = new Set(['graphic novel', 'novella', 'novel', 'book', 'memoir', 'autobiography', 'biography', 'essay collection', 'short story collection', 'poetry collection', 'manga', 'play']);
const NEITHER = /\b(genre|score|soundtrack|franchise|festival|studio|award|character|company|publisher|identifier)\b/i;

function isKind(description: string, title: string, kind: 'film' | 'book' | 'album' | 'podcast'): boolean {
  if (/^list of\b/i.test(title) || (kind !== 'album' && NEITHER.test(description))) return false;
  if (kind === 'podcast') return /\bpodcast\b/i.test(description) && !/\b(network|company|award)\b/i.test(description);
  const head = KIND_WORD.exec(description)?.[1]?.toLowerCase() ?? '';
  if (kind === 'film') return FILM_WORDS.has(head);
  if (kind === 'album') return ['album', 'ep'].includes(head);
  return BOOK_WORDS.has(head) && (/\bby\b/i.test(description) || /^\d{4}\b/.test(description));
}

/** A page's title as the thing is called: without Wikipedia's "(film)", "(2023 film)", "(novel)" or "(Epstein book)". */
export function plainTitle(title: string): string {
  return title.replace(/\s+\((?:[^()]*\s)?(?:film|movie|novel|novella|book|memoir|album|podcast|TV series|miniseries)\)$/i, '').trim() || title;
}

/** Who the description says made it: "2017 book by Max Tegmark on artificial intelligence" is Max Tegmark's. */
const byLine = (description: string) => /\bby\s+(.+?)(?:\s+(?:on|about|from|for|in|based)\s.*)?$/i.exec(description)?.[1]?.trim() || undefined;
const firstYear = (description: string) => /\b(1[5-9]\d\d|20\d\d)\b/.exec(description)?.[1];
/** A Wikimedia image's URL without the tracking Wikipedia adds to it. */
const imageUrl = (url: string | undefined) => url?.replace(/\?utm_[^#]*$/, '');

function wikipedia(answer: unknown, kind: 'film' | 'book' | 'album' | 'podcast'): LookupResult[] {
  const pages = array(object(object(answer).query).pages)
    .map(object)
    .sort((a, b) => (Number(a.index) || 0) - (Number(b.index) || 0));
  return pages.flatMap((page): LookupResult[] => {
    const title = string(page.title);
    const description = string(page.description) ?? '';
    const id = string(page.pageid) ?? title;
    if (!title || !id || !isKind(description, title, kind)) return [];
    const item = string(object(page.pageprops).wikibase_item);
    const image = imageUrl(string(object(page.thumbnail).source));
    return [
      {
        id: `wikipedia:${id}`,
        title: plainTitle(title),
        maker: byLine(description),
        year: firstYear(description),
        genres: [],
        thumb: image,
        cover: image,
        about: description || undefined,
        from: 'wikipedia',
        wikidata: kind !== 'podcast' && item && /^Q\d+$/.test(item) ? { item, maker: kind === 'film' ? 'P57' : kind === 'album' ? 'P175' : 'P50' } : undefined,
      },
    ];
  });
}

const bare = (text: string) => fold(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const surname = (name?: string) => (name ? bare(name).split(' ').at(-1) : undefined);

/** The same book from two services: one title, and the same author's surname when both name one. */
export function sameBook(a: LookupResult, b: LookupResult): boolean {
  if (bare(a.title) !== bare(b.title)) return false;
  const [x, y] = [surname(a.maker), surname(b.maker)];
  return !x || !y || x === y;
}

export const wikidataClaimsUrl = (item: string) => `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&ids=${encodeURIComponent(item)}&props=claims`;
export const wikidataLabelsUrl = (ids: string[]) => `https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&ids=${ids.map(encodeURIComponent).join('|')}&props=labels&languages=en`;

/** What a Wikidata item says of a film or a book: who made it and its genres (as item ids, to be named), and its first year. */
export interface WikidataFacts {
  makers: string[];
  genres: string[];
  year?: string;
}

/** Reads an item's claims: the director (P57) or author (P50), the genres (P136), the earliest publication date (P577). Deprecated statements are left out. */
export function wikidataFacts(answer: unknown, wikidata: NonNullable<LookupResult['wikidata']>): WikidataFacts {
  const claims = object(object(object(object(answer).entities)[wikidata.item]).claims);
  const values = (property: string) =>
    array(claims[property])
      .map(object)
      .filter((statement) => statement.rank !== 'deprecated')
      .map((statement) => object(object(object(statement.mainsnak).datavalue).value));
  const ids = (property: string) => [...new Set(values(property).flatMap((value) => (/^Q\d+$/.test(string(value.id) ?? '') ? [string(value.id) as string] : [])))];
  const years = values('P577')
    .map((value) => /^[+]?(\d{4})-/.exec(string(value.time) ?? '')?.[1])
    .filter((year): year is string => Boolean(year))
    .sort();
  return { makers: ids(wikidata.maker).slice(0, 4), genres: ids('P136').slice(0, 6), year: years[0] };
}

/** A Wikidata genre as the vault writes one: "drama film" is drama, "science fiction novel" sci-fi, "popular science literature" popular science. */
export function wikidataGenre(label: string): string | undefined {
  if (/\bbased on\b/i.test(label)) return undefined;
  const plain = genreName(label.replace(/\s+(film|movie|novel|novella|book|literature|television series|series)$/i, ''));
  return { 'science fiction': 'sci-fi', 'science-fiction': 'sci-fi' }[plain] ?? (plain || undefined);
}

/** Names joined as the vault writes several: "Joel Coen & Ethan Coen", "A, B & C". */
const joinNames = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} & ${names.at(-1) ?? ''}` : names[0]);

/** A picked Wikipedia result with what Wikidata adds: who made it, its year and its genres, named from the labels answer. */
export function withWikidata(result: LookupResult, facts: WikidataFacts, labels: unknown): LookupResult {
  const entities = object(object(labels).entities);
  const name = (id: string) => string(object(object(object(entities[id]).labels).en).value);
  const makers = facts.makers.map(name).filter((found): found is string => Boolean(found));
  const genres = unique(facts.genres.map(name).flatMap((label) => (label ? [wikidataGenre(label)] : [])).filter((genre): genre is string => Boolean(genre))).slice(0, 3);
  return { ...result, maker: joinNames(makers) ?? result.maker, year: facts.year ?? result.year, genres: genres.length ? genres : result.genres };
}

/**
 * What picking a result reads before its form opens: an album's MusicBrainz page, or a Wikipedia
 * result's Wikidata item and then the names in it. `ask` fetches a URL's JSON (the backend, or a
 * test's recorded answers). A result that needs nothing comes back as it is.
 */
export async function readDetails(result: LookupResult, ask: (url: string) => Promise<unknown>): Promise<LookupResult> {
  if (result.details) return withDetails(result, await ask(result.details));
  if (!result.wikidata) return result;
  const facts = wikidataFacts(await ask(wikidataClaimsUrl(result.wikidata.item)), result.wikidata);
  const ids = [...facts.makers, ...facts.genres];
  return withWikidata(result, facts, ids.length ? await ask(wikidataLabelsUrl(ids)) : {});
}


// ---------------------------------------------------------------- Multi-source album search

const EDITION_TAG = /\b(deluxe|remaster(?:ed)?|live|acoustic|expanded|anniversary|bonus|ep|single|instrumental|demo)\b/gi;

function albumTokens(text: string): string[] {
  return bare(text)
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

function editionSignature(result: LookupResult): string {
  const found = new Set<string>();
  for (const source of [result.title, result.note ?? '']) {
    for (const match of source.matchAll(EDITION_TAG)) {
      found.add((match[1] ?? '').toLowerCase().replace(/^remastered$/, 'remaster'));
    }
  }
  return [...found].sort().join(',');
}

function tokenMatchScore(queryTokens: string[], targetText: string): number {
  if (!queryTokens.length) return 0;
  const targetNorm = bare(targetText);
  if (!targetNorm) return 0;
  const targetTokens = targetNorm.split(/\s+/).filter(Boolean);
  let matched = 0;
  for (const token of queryTokens) {
    if (targetTokens.includes(token)) {
      matched += 1;
    } else if (token.length >= 2 && targetTokens.some((word) => word.startsWith(token) || (CJK_SCRIPT.test(token) && word.includes(token)))) {
      matched += 0.8;
    } else if (CJK_SCRIPT.test(token) && targetNorm.includes(token)) {
      matched += 0.85;
    }
  }
  return matched / queryTokens.length;
}

/** Scores an album candidate against a normalized (possibly `Artist - Album`) query. */
export function scoreAlbumResult(result: LookupResult, query: string): number {
  const parsed = parseAlbumQuery(query);
  const title = result.title;
  const maker = result.maker ?? '';
  const combined = `${maker} ${title}`;
  if (parsed.artist && parsed.album) {
    const artistTokens = albumTokens(parsed.artist);
    const albumPartTokens = albumTokens(parsed.album);
    const forward = tokenMatchScore(artistTokens, maker) * 0.5 + tokenMatchScore(albumPartTokens, title) * 0.5;
    const swapped = tokenMatchScore(artistTokens, title) * 0.45 + tokenMatchScore(albumPartTokens, maker) * 0.45;
    const bothForward = tokenMatchScore(artistTokens, maker) >= 0.6 && tokenMatchScore(albumPartTokens, title) >= 0.6 ? 0.25 : 0;
    return Math.max(forward + bothForward, swapped, tokenMatchScore(albumTokens(`${parsed.artist} ${parsed.album}`), combined) * 0.7);
  }
  const tokens = albumTokens(parsed.normalized);
  if (!tokens.length) return 0;
  const inTitle = tokenMatchScore(tokens, title);
  const inMaker = tokenMatchScore(tokens, maker);
  const inCombined = tokenMatchScore(tokens, combined);
  const exactBoost = bare(title) === bare(parsed.normalized) || bare(maker) === bare(parsed.normalized) ? 0.25 : 0;
  return Math.max(inCombined, inTitle * 0.95, inMaker * 0.85) + exactBoost;
}

/** Ranks album candidates by artist/title agreement, preserving original provider order on ties. */
export function rankAlbumResults(results: LookupResult[], query: string): LookupResult[] {
  return results
    .map((result, index) => ({ result, index, score: scoreAlbumResult(result, query) }))
    .sort((a, b) => (Math.abs(b.score - a.score) > 0.05 ? b.score - a.score : a.index - b.index))
    .map(({ result }) => result);
}

/** True when at least one candidate is a credible match for what the user typed. */
export function hasCredibleAlbumMatch(results: LookupResult[], query: string): boolean {
  if (!results.length) return false;
  const parsed = parseAlbumQuery(query);
  const threshold = parsed.artist && parsed.album ? 0.45 : 0.4;
  return results.some((result) => scoreAlbumResult(result, query) >= threshold);
}

/**
 * Deduplicates album candidates by stable ID and by matching normalized `(title, maker, year, edition)`
 * across providers while preserving distinct editions (remasters, live albums, deluxe releases).
 */
export function dedupeAlbumResults(results: LookupResult[]): LookupResult[] {
  const seenIds = new Set<string>();
  const seenKeys = new Map<string, number>();
  const out: LookupResult[] = [];
  for (const item of results) {
    if (seenIds.has(item.id)) continue;
    seenIds.add(item.id);
    const titleKey = bare(item.title);
    const makerKey = bare(item.maker ?? '');
    const editionKey = editionSignature(item);
    const crossKey = titleKey && makerKey ? `${titleKey}|${makerKey}|${item.year ?? ''}|${editionKey}` : '';
    if (crossKey) {
      const existingIndex = seenKeys.get(crossKey);
      if (existingIndex !== undefined) {
        const existing = out[existingIndex]!;
        if (!existing.cover && item.cover) {
          out[existingIndex] = { ...existing, cover: item.cover, thumb: item.thumb ?? existing.thumb, coverFallback: item.coverFallback };
        }
        continue;
      }
      seenKeys.set(crossKey, out.length);
    }
    out.push(item);
  }
  return out;
}

/**
 * Returns the ordered iTunes storefronts to try for an album query:
 * - Queries containing Japanese/CJK scripts prioritize `jp` first, falling back to the primary storefront.
 * - Other queries try the resolved storefront first, falling back to `jp` (for Japanese artists written
 *   in romaji/English like `Polaris - Family`) or `us` when primary is `jp`.
 */
export function storefrontChain(choice: AlbumStorefront = DEFAULT_STOREFRONT, query: string, locale?: string): StorefrontCode[] {
  const parsed = parseAlbumQuery(query);
  const primary = resolveStorefront(choice, locale);
  const chain: StorefrontCode[] = [];
  const push = (code: StorefrontCode) => {
    if (!chain.includes(code)) chain.push(code);
  };
  if (parsed.hasCjk) {
    push('jp');
    push(primary);
  } else {
    push(primary);
    push(primary === 'jp' ? 'us' : 'jp');
  }
  return chain;
}

export interface AlbumSearchAttempt {
  service: Service;
  storefront?: StorefrontCode;
  ok: boolean;
  count: number;
  error?: string;
}

export interface AlbumSearchOutcome {
  results: LookupResult[];
  activeService?: Service;
  storefrontUsed?: StorefrontCode;
  attempts: AlbumSearchAttempt[];
  fellBackFrom?: Service;
}

export interface AlbumSearchOptions {
  source: Source;
  query: string;
  storefront?: AlbumStorefront;
  locale?: string;
  signal?: AbortSignal;
}

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * Runs an album lookup with sequential fallback in `auto-album` mode:
 * iTunes (with smart storefront fallback) -> MusicBrainz -> Wikipedia.
 * Respects AbortSignal between every network call so superseded typing never wastes requests.
 */
export async function runAlbumSearch(
  options: AlbumSearchOptions,
  ask: (url: string) => Promise<unknown>,
): Promise<AlbumSearchOutcome> {
  const parsed = parseAlbumQuery(options.query);
  if (parsed.normalized.length < 2) {
    return { results: [], attempts: [] };
  }
  const attempts: AlbumSearchAttempt[] = [];
  const aborted = () => Boolean(options.signal?.aborted);

  const tryItunes = async (): Promise<{ results: LookupResult[]; storefront?: StorefrontCode; credible: boolean }> => {
    const chain = storefrontChain(options.storefront, parsed.normalized, options.locale);
    let weakResults: LookupResult[] = [];
    let weakStorefront: StorefrontCode | undefined;
    for (const storefront of chain) {
      if (aborted()) return { results: [], credible: false };
      const url = itunesAlbumUrl(parsed.normalized, storefront);
      try {
        const json = await ask(url);
        if (aborted()) return { results: [], credible: false };
        const found = rankAlbumResults(dedupeAlbumResults(itunesAlbums(json)), parsed.normalized);
        attempts.push({ service: 'itunes', storefront, ok: true, count: found.length });
        if (hasCredibleAlbumMatch(found, parsed.normalized)) {
          return { results: found, storefront, credible: true };
        }
        if (found.length && !weakResults.length) {
          weakResults = found;
          weakStorefront = storefront;
        }
      } catch (err) {
        attempts.push({ service: 'itunes', storefront, ok: false, count: 0, error: errorMessage(err) });
        // Network/rate-limit error on iTunes: stop hammering alternate storefronts and let fallback run.
        break;
      }
    }
    return { results: weakResults, storefront: weakStorefront, credible: false };
  };

  const tryMusicBrainz = async (): Promise<{ results: LookupResult[]; credible: boolean }> => {
    if (aborted()) return { results: [], credible: false };
    const url = musicBrainzAlbumUrl(parsed.normalized);
    try {
      const json = await ask(url);
      if (aborted()) return { results: [], credible: false };
      const found = rankAlbumResults(dedupeAlbumResults(musicBrainz(json)), parsed.normalized);
      attempts.push({ service: 'musicbrainz', ok: true, count: found.length });
      return { results: found, credible: hasCredibleAlbumMatch(found, parsed.normalized) };
    } catch (err) {
      attempts.push({ service: 'musicbrainz', ok: false, count: 0, error: errorMessage(err) });
      return { results: [], credible: false };
    }
  };

  const tryWikipedia = async (): Promise<{ results: LookupResult[]; credible: boolean }> => {
    if (aborted()) return { results: [], credible: false };
    const [request] = searchRequests('wikipedia-album', parsed.normalized);
    if (!request) return { results: [], credible: false };
    try {
      const json = await ask(request.url);
      if (aborted()) return { results: [], credible: false };
      const found = rankAlbumResults(dedupeAlbumResults(wikipedia(json, 'album')), parsed.normalized);
      attempts.push({ service: 'wikipedia', ok: true, count: found.length });
      return { results: found, credible: hasCredibleAlbumMatch(found, parsed.normalized) };
    } catch (err) {
      attempts.push({ service: 'wikipedia', ok: false, count: 0, error: errorMessage(err) });
      return { results: [], credible: false };
    }
  };

  if (options.source === 'itunes-album') {
    const itunes = await tryItunes();
    return {
      results: itunes.results,
      activeService: 'itunes',
      storefrontUsed: itunes.storefront,
      attempts,
    };
  }
  if (options.source === 'musicbrainz') {
    const mb = await tryMusicBrainz();
    return { results: mb.results, activeService: 'musicbrainz', attempts };
  }
  if (options.source === 'wikipedia-album') {
    const wiki = await tryWikipedia();
    return { results: wiki.results, activeService: 'wikipedia', attempts };
  }

  // Default: Auto (iTunes -> MusicBrainz -> Wikipedia)
  const itunes = await tryItunes();
  if (aborted()) return { results: [], attempts };
  if (itunes.credible) {
    return {
      results: itunes.results,
      activeService: 'itunes',
      storefrontUsed: itunes.storefront,
      attempts,
    };
  }

  const mb = await tryMusicBrainz();
  if (aborted()) return { results: [], attempts };
  if (mb.credible) {
    return {
      results: mb.results,
      activeService: 'musicbrainz',
      attempts,
      fellBackFrom: 'itunes',
    };
  }

  const wiki = await tryWikipedia();
  if (aborted()) return { results: [], attempts };
  if (wiki.results.length) {
    return {
      results: wiki.results,
      activeService: 'wikipedia',
      attempts,
      fellBackFrom: 'itunes',
    };
  }

  // Return weak results if any provider answered with partial matches.
  if (itunes.results.length) {
    return {
      results: itunes.results,
      activeService: 'itunes',
      storefrontUsed: itunes.storefront,
      attempts,
    };
  }
  if (mb.results.length) {
    return {
      results: mb.results,
      activeService: 'musicbrainz',
      attempts,
      fellBackFrom: 'itunes',
    };
  }
  return { results: [], activeService: undefined, attempts };
}

// ---------------------------------------------------------------- Request coalescing & short TTL cache

const LOOKUP_CACHE_TTL_MS = 60_000;
const LOOKUP_CACHE_MAX = 64;

export interface LookupCache {
  ask: (url: string, fetcher: (url: string) => Promise<unknown>, options?: { bypassCache?: boolean; now?: () => number }) => Promise<unknown>;
  clear: () => void;
}

/**
 * Creates a bounded in-memory request coalescer and short TTL cache.
 * Errors are never cached so explicit retries always hit the upstream service.
 */
export function createLookupCache(): LookupCache {
  const cache = new Map<string, { value: unknown; expiresAt: number }>();
  const inFlight = new Map<string, Promise<unknown>>();
  return {
    clear() {
      cache.clear();
      inFlight.clear();
    },
    ask(url, fetcher, options) {
      const now = options?.now ?? Date.now;
      if (!options?.bypassCache) {
        const cached = cache.get(url);
        if (cached && cached.expiresAt > now()) {
          cache.delete(url);
          cache.set(url, cached);
          return Promise.resolve(cached.value);
        }
        if (cached) cache.delete(url);
        const pending = inFlight.get(url);
        if (pending) return pending;
      }
      const promise = fetcher(url).then(
        (value) => {
          inFlight.delete(url);
          cache.set(url, { value, expiresAt: now() + LOOKUP_CACHE_TTL_MS });
          while (cache.size > LOOKUP_CACHE_MAX) {
            const oldest = cache.keys().next().value;
            if (oldest === undefined) break;
            cache.delete(oldest);
          }
          return value;
        },
        (error: unknown) => {
          inFlight.delete(url);
          throw error;
        },
      );
      inFlight.set(url, promise);
      return promise;
    },
  };
}

const sharedLookupCache = createLookupCache();

export function clearLookupCache(): void {
  sharedLookupCache.clear();
}

/** Coalesces concurrent identical lookup requests and briefly caches successful JSON replies. */
export function coalescedLookup(
  url: string,
  ask: (url: string) => Promise<unknown>,
  options?: { bypassCache?: boolean; now?: () => number },
): Promise<unknown> {
  return sharedLookupCache.ask(url, ask, options);
}
