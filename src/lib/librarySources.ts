/** Supported public catalogues. Saved values are validated before a lookup is built. */
export type Source =
  | 'auto-album'
  | 'itunes-album'
  | 'musicbrainz'
  | 'wikipedia-album'
  | 'wikipedia-film'
  | 'wikipedia-book'
  | 'openlibrary'
  | 'wikipedia-openlibrary'
  | 'itunes-podcast'
  | 'wikipedia-podcast';
export type SearchKind = 'album' | 'film' | 'book' | 'podcast';
export type LibrarySources = Record<SearchKind, Source>;

export const SOURCE_OPTIONS: Record<SearchKind, readonly Source[]> = {
  album: ['auto-album', 'itunes-album', 'musicbrainz', 'wikipedia-album'],
  film: ['wikipedia-film'],
  book: ['wikipedia-openlibrary', 'wikipedia-book', 'openlibrary'],
  podcast: ['itunes-podcast', 'wikipedia-podcast'],
};

export const DEFAULT_SOURCES: LibrarySources = {
  album: 'auto-album',
  film: 'wikipedia-film',
  book: 'wikipedia-openlibrary',
  podcast: 'itunes-podcast',
};

export function librarySources(value: unknown): LibrarySources {
  const stored = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  return Object.fromEntries(
    Object.entries(SOURCE_OPTIONS).map(([kind, options]) => [
      kind,
      options.includes(stored[kind] as Source) ? stored[kind] : DEFAULT_SOURCES[kind as SearchKind],
    ]),
  ) as LibrarySources;
}

export type StorefrontCode = 'us' | 'jp' | 'gb' | 'ca' | 'au' | 'de' | 'fr' | 'kr' | 'nl' | 'se' | 'br' | 'es' | 'it';
export type AlbumStorefront = 'auto' | StorefrontCode;

export const STOREFRONT_OPTIONS: readonly { value: AlbumStorefront; label: string }[] = [
  { value: 'auto', label: 'Auto (region)' },
  { value: 'us', label: 'United States (US)' },
  { value: 'jp', label: 'Japan (JP)' },
  { value: 'gb', label: 'United Kingdom (GB)' },
  { value: 'ca', label: 'Canada (CA)' },
  { value: 'au', label: 'Australia (AU)' },
  { value: 'de', label: 'Germany (DE)' },
  { value: 'fr', label: 'France (FR)' },
  { value: 'kr', label: 'South Korea (KR)' },
  { value: 'nl', label: 'Netherlands (NL)' },
  { value: 'se', label: 'Sweden (SE)' },
  { value: 'br', label: 'Brazil (BR)' },
  { value: 'es', label: 'Spain (ES)' },
  { value: 'it', label: 'Italy (IT)' },
];

export const DEFAULT_STOREFRONT: AlbumStorefront = 'auto';

const STOREFRONT_CODES = new Set<string>(STOREFRONT_OPTIONS.map((option) => option.value).filter((value) => value !== 'auto'));

export function albumStorefront(value: unknown): AlbumStorefront {
  if (typeof value !== 'string') return DEFAULT_STOREFRONT;
  const lowered = value.trim().toLowerCase();
  if (lowered === 'auto' || STOREFRONT_CODES.has(lowered)) return lowered as AlbumStorefront;
  return DEFAULT_STOREFRONT;
}

/** Resolves `auto` against a BCP 47 locale (e.g. `ja-JP` -> `jp`, `en-GB` -> `gb`), defaulting to `us`. */
export function resolveStorefront(choice: AlbumStorefront = DEFAULT_STOREFRONT, locale?: string): StorefrontCode {
  if (choice !== 'auto') return choice;
  const tag = (locale ?? (typeof navigator !== 'undefined' ? navigator.language : '')).trim();
  const regionMatch = /[-_]([A-Za-z]{2})(?:$|[-_])/.exec(tag);
  const region = regionMatch?.[1]?.toLowerCase();
  if (region && STOREFRONT_CODES.has(region)) return region as StorefrontCode;
  if (/^ja(?:$|[-_])/i.test(tag)) return 'jp';
  if (/^ko(?:$|[-_])/i.test(tag)) return 'kr';
  return 'us';
}
