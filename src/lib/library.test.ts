import { describe, expect, it } from 'vitest';
import type { VaultFile } from './api';
import { parseNote } from './frontmatter';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEpisodes, parseSearch } from './lookup';
import {
  allEntries,
  datedYears,
  DEFAULT_FILTERS,
  filterEntries,
  inPeriod,
  isDefaultFilters,
  bodyWithoutCover,
  calendarStart,
  collectLibrary,
  coverEmbed,
  coverPath,
  coverStem,
  draftProblem,
  field,
  findOverview,
  genreCounts,
  hiddenColumns,
  imageType,
  isLibraryLayout,
  isLibraryTab,
  isMediaNote,
  keyIn,
  kindOfFolder,
  kindCounts,
  kindOfPath,
  libraryTemplateForPath,
  libraryTemplateHint,
  libraryTemplateText,
  inlineTitleProblem,
  normalizeMakerInput,
  normalizeYearInput,
  resolveNewNotePath,
  setMediaMetadataField,
  validatePastLogDate,
  kindSpec,
  libraryStats,
  logMediaActivity,
  mediaActivityRows,
  mediaRelogLabel,
  mediaNoteText,
  removeMediaActivity,
  readEntry,
  monthCounts,
  monthCovers,
  noteFileName,
  readFilters,
  readSort,
  releaseDecades,
  notePath,
  searchEntries,
  sortEntries,
  toggleKind,
  yamlText,
  type LibraryFilters,
  type LibraryTab,
  type MediaDraft,
  type MediaEntry,
} from './library';
import { linkResolver } from './links';

const files: VaultFile[] = [
  { path: 'Rating/music/00. Music 2026 MOC.md', kind: 'note' },
  { path: 'Rating/music/00. Music 2025 MOC.md', kind: 'note' },
  { path: 'Rating/music/Glasshouse Weather.md', kind: 'note' },
  { path: 'Rating/music/Dog Man Star.md', kind: 'note' },
  { path: 'Rating/music/_attachments/glasshouse-weather.svg', kind: 'image' },
  { path: 'Rating/kino/00. Kino 2026.md', kind: 'note' },
  { path: 'Rating/kino/00. Series MOC.md', kind: 'note' },
  { path: 'Rating/kino/Election.md', kind: 'note' },
  { path: 'Rating/books/00. Books.md', kind: 'note' },
  { path: 'Rating/books/Life 3.0.md', kind: 'note' },
  { path: 'Rating/podcasts/00. Podcast 2026.md', kind: 'note' },
  { path: 'Rating/podcasts/Jensen Huang.md', kind: 'note' },
  { path: 'Rating/youtube/How I Plan a Week in Plain Text.md', kind: 'note' },
  { path: 'Calendar/2026/days 2026/14.08.2026.md', kind: 'note' },
];

// Notes as the owner's vault and the demo vault write them, shortened. Keys come in either case.
const notes = [
  {
    path: 'Rating/music/Glasshouse Weather.md',
    text: '---\nArtist: Mira Okonkwo\nYear: 2021\nlistened: 2026-08-10\ngenre:\n  - art pop\nrating: 88\nfavorite tracks:\n  - Condensation\n  - Greenhouse Effect\n---\n[[00. Music 2026 MOC|music 2026]]\n\n![[glasshouse-weather.svg|240]]\n\nFine in the background.\n',
  },
  {
    path: 'Rating/music/Dog Man Star.md',
    text: '---\nArtist: Suede\nYear: 1994\nlistened: 2026-10-07\ngenre:\n  - art-rock\n  - alternative rock\nrating:\nfavorite tracks:\n  - "4"\n  - "9"\n---\n[[00.Music 2026 MOC|music 2026]]\n',
  },
  { path: 'Rating/kino/Election.md', text: '---\nYear: 1999\ngenre:\n  - black comedy\n  - drama\nrating: 58\nWatched: 2026-09-09\n---\n[[00. Kino 2026]]\nJim McAllister…' },
  {
    path: 'Rating/books/Life 3.0.md',
    text: '---\nYear: 2017\nGenre_book:\n  - sci-fi\n  - self improvement \nRating: 88\nFinshed: 2025-05-17\nStarted: 2025-03-06\n---\n[[00. Books]]\n',
  },
  { path: 'Rating/podcasts/Jensen Huang.md', text: '---\nAuthor: Lex Fridman\nGenre:\n  - AI\n  - business\nRating: 77\nListened: 2026-07-04\n---\n[[00. Podcast 2026]]\n' },
  { path: 'Rating/youtube/How I Plan a Week in Plain Text.md', text: '---\nChannel: Slow Systems\nWatched: 2026-08-15\nrating: 81\n---\n' },
  { path: 'Rating/music/00. Music 2026 MOC.md', text: '# Music 2026\n' },
  { path: 'Calendar/2026/days 2026/14.08.2026.md', text: '---\nmood: 4\n---\n' },
];

describe('kinds', () => {
  it('maps each folder under Rating/ to one kind, and nothing else', () => {
    expect(['music', 'kino', 'books', 'podcasts', 'youtube'].map((folder) => kindOfFolder(`Rating/${folder}`)?.kind)).toEqual(['album', 'film', 'book', 'podcast', 'video']);
    expect(kindOfFolder('Rating/Music')?.kind).toBe('album');
    for (const folder of ['Rating', 'Rating/music/_attachments', 'Notes/music', 'music', 'Rating/games']) expect(kindOfFolder(folder)).toBeUndefined();
    expect(kindOfPath('Rating/books/Life 3.0.md')?.tab).toBe('Books');
    expect(kindOfPath('Rating/music/00. Music 2026 MOC.md')).toBeUndefined();
    expect(kindOfPath('Rating/music/_attachments/cover.png')).toBeUndefined();
    expect(kindOfPath('Rating/music/old/Album.md')).toBeUndefined();
  });

  it('reads a property whatever case its key is in, and finds the note\'s own spelling', () => {
    const { properties } = parseNote('---\nrating: 58\nGenre:\n  - drama\nWatched: 2026-09-09\nYear:\n---\n');
    expect(field(properties, 'Rating')).toBe(58);
    expect(field(properties, 'genre')).toEqual(['drama']);
    expect(keyIn(properties, 'Rating')).toBe('rating');
    expect(keyIn(properties, 'watched')).toBe('Watched');
    expect(keyIn(properties, 'Director')).toBeUndefined();
    // Both spellings in one note: the one with a value wins.
    expect(field(parseNote('---\nrating:\nRating: 70\n---\n').properties, 'rating')).toBe(70);
  });

  it('counts a note as rated when it has a rating property, even an empty one', () => {
    expect(isMediaNote('Rating/music/Dog Man Star.md', { rating: null })).toBe(true);
    expect(isMediaNote('Rating/music/Dog Man Star.md', { Artist: 'Suede' })).toBe(false);
    expect(isMediaNote('Notes/Dog Man Star.md', { rating: 80 })).toBe(false);
  });
});

describe('collectLibrary', () => {
  const library = collectLibrary(notes, files);

  it('reads every rated note in its kind, with its maker, year, date, genres and cover', () => {
    expect(library.get('album')).toEqual([
      {
        path: 'Rating/music/Glasshouse Weather.md',
        kind: 'album',
        title: 'Glasshouse Weather',
        maker: 'Mira Okonkwo',
        year: '2021',
        rating: 88,
        date: '2026-08-10',
        started: undefined,
        genres: ['art pop'],
        tracks: ['Condensation', 'Greenhouse Effect'],
        cover: 'Rating/music/_attachments/glasshouse-weather.svg',
      },
      {
        path: 'Rating/music/Dog Man Star.md',
        kind: 'album',
        title: 'Dog Man Star',
        maker: 'Suede',
        year: '1994',
        rating: undefined,
        date: '2026-10-07',
        started: undefined,
        genres: ['art-rock', 'alternative rock'],
        tracks: ['4', '9'],
        cover: undefined,
      },
    ]);
    expect(library.get('film')?.[0]).toMatchObject({ title: 'Election', rating: 58, date: '2026-09-09', genres: ['black comedy', 'drama'], maker: undefined });
    expect(library.get('book')?.[0]).toMatchObject({ rating: 88, date: '2025-05-17', started: '2025-03-06', genres: ['sci-fi', 'self improvement'] });
    expect(library.get('podcast')?.[0]).toMatchObject({ maker: 'Lex Fridman', rating: 77, date: '2026-07-04', genres: ['ai', 'business'], year: undefined });
    expect(library.get('video')?.[0]).toMatchObject({ maker: 'Slow Systems', rating: 81, date: '2026-08-15' });
  });

  it('works out the counts, the average and the spread of ratings', () => {
    const albums = library.get('album') ?? [];
    expect(libraryStats(albums, new Date(2026, 9, 27))).toEqual({
      total: 2,
      thisYear: 2,
      average: 88,
      rated: 1,
      histogram: [0, 0, 0, 0, 0, 0, 0, 0, 1, 0],
    });
    expect(libraryStats([], new Date(2026, 9, 27))).toMatchObject({ total: 0, average: undefined });
    expect(libraryStats(library.get('book') ?? [], new Date(2026, 9, 27)).thisYear).toBe(0);
  });

  it('sorts by the latest, the best, the title, the maker or the year, either way round', () => {
    const all = [...(library.get('album') ?? []), ...(library.get('film') ?? [])];
    const titles = (sorted: MediaEntry[]) => sorted.map((entry) => entry.title);
    // The other way round; what has nothing to sort by (unrated, no maker) still goes last.
    expect(titles(sortEntries(all, 'recent', true))).toEqual(['Glasshouse Weather', 'Election', 'Dog Man Star']);
    expect(titles(sortEntries(all, 'rating', true))).toEqual(['Election', 'Glasshouse Weather', 'Dog Man Star']);
    expect(titles(sortEntries(all, 'title', true))).toEqual(['Glasshouse Weather', 'Election', 'Dog Man Star']);
    expect(titles(sortEntries(all, 'maker', true))).toEqual(['Dog Man Star', 'Glasshouse Weather', 'Election']);
    expect(sortEntries(all, 'year', true).map((entry) => entry.year)).toEqual(['1994', '1999', '2021']);
    expect(readSort({ by: 'rating', reverse: true })).toEqual({ by: 'rating', reverse: true });
    expect(readSort({ by: 'nonsense', reverse: 'yes' })).toEqual({ by: 'recent' });
    expect(readSort(undefined)).toEqual({ by: 'recent' });
    expect(sortEntries(all, 'recent').map((entry) => entry.title)).toEqual(['Dog Man Star', 'Election', 'Glasshouse Weather']);
    expect(sortEntries(all, 'rating').map((entry) => entry.title)).toEqual(['Glasshouse Weather', 'Election', 'Dog Man Star']);
    expect(sortEntries(all, 'title').map((entry) => entry.title)).toEqual(['Dog Man Star', 'Election', 'Glasshouse Weather']);
    // The list's headers sort by maker (A to Z, a film without a director last) and by year (the newest first).
    expect(sortEntries(all, 'maker').map((entry) => entry.maker ?? entry.title)).toEqual(['Mira Okonkwo', 'Suede', 'Election']);
    expect(sortEntries(all, 'year').map((entry) => entry.year)).toEqual(['2021', '1999', '1994']);
    expect(sortEntries([...all, { ...all[0]!, path: 'x.md', title: 'No year', year: undefined }], 'year').at(-1)?.title).toBe('No year');
    expect(isLibraryLayout('list') && isLibraryLayout('covers') && !isLibraryLayout('grid') && !isLibraryLayout(undefined)).toBe(true);
    expect(hiddenColumns(['genres', 'nonsense', 'year'])).toEqual(['year', 'genres']);
    expect(hiddenColumns('genres')).toEqual([]);
    // Search: every word, in title, maker or genre, any case; a decomposed "й" (as macOS writes names) finds a composed one.
    expect(searchEntries(all, 'suede').map((entry) => entry.title)).toEqual(['Dog Man Star']);
    expect(searchEntries(all, 'DRAMA elect').map((entry) => entry.title)).toEqual(['Election']);
    expect(searchEntries(all, '  ')).toHaveLength(3);
    const cyrillic = { ...all[0]!, title: 'Пепел и йод', maker: undefined, genres: [] };
    expect(searchEntries([cyrillic], 'йод'.normalize('NFD'))).toHaveLength(1);
    expect(genreCounts(all)[0]).toEqual(['alternative rock', 1]);
  });

  it('filters by when, release year, rating, kind, genre and cover, after Notion', () => {
    const today = new Date(2026, 9, 28);
    const every = allEntries(library);
    const titles = (filters: Partial<LibraryFilters>, tab: LibraryTab = 'all', except?: 'kinds' | 'genres') =>
      filterEntries(every, { period: 'all', ...filters }, tab, today, except).map((entry) => entry.title).sort();
    // When: this year by default; the book was finished in 2025.
    expect(titles(DEFAULT_FILTERS)).toEqual(['Dog Man Star', 'Election', 'Glasshouse Weather', 'Jensen Huang']);
    expect(titles({ period: 2025 })).toEqual(['Life 3.0']);
    expect(titles({ period: 'last-12' })).toEqual(['Dog Man Star', 'Election', 'Glasshouse Weather', 'Jensen Huang']);
    expect(titles({ period: 'all' })).toHaveLength(5);
    expect(inPeriod({ ...every[0]!, date: undefined }, 'this-year', today)).toBe(false);
    expect(inPeriod({ ...every[0]!, date: undefined }, 'all', today)).toBe(true);
    expect(inPeriod({ ...every[0]!, date: '2025-10-29' }, 'last-12', today)).toBe(true);
    expect(inPeriod({ ...every[0]!, date: '2025-10-28' }, 'last-12', today)).toBe(false);
    // Release year, both ends in; a podcast without a year is out once it is set.
    expect(titles({ released: { from: 1990, to: 1999 } })).toEqual(['Dog Man Star', 'Election']);
    expect(titles({ released: { from: 2000 } })).toEqual(['Glasshouse Weather', 'Life 3.0']);
    expect(titles({ released: {} })).toHaveLength(5);
    // Rating: a range, or not rated yet.
    expect(titles({ rating: { min: 80 } })).toEqual(['Glasshouse Weather', 'Life 3.0']);
    expect(titles({ rating: { min: 60, max: 79 } })).toEqual(['Jensen Huang']);
    expect(titles({ rating: 'unrated' })).toEqual(['Dog Man Star']);
    // Kinds on All only; genres, any of several, each tab's own.
    expect(titles({ kinds: ['film', 'book'] })).toEqual(['Election', 'Life 3.0']);
    expect(filterEntries(library.get('album') ?? [], { period: 'all', kinds: ['film'] }, 'album', today)).toHaveLength(2);
    expect(titles({ kinds: ['film'] }, 'all', 'kinds')).toHaveLength(5);
    expect(titles({ genres: { all: ['drama', 'art pop'] } })).toEqual(['Election', 'Glasshouse Weather']);
    expect(titles({ genres: { album: ['drama'] } })).toHaveLength(5);
    expect(titles({ genres: { all: ['drama'] } }, 'all', 'genres')).toHaveLength(5);
    // Cover: with one or without.
    expect(titles({ cover: 'with' })).toEqual(['Glasshouse Weather']);
    expect(titles({ cover: 'without' })).toHaveLength(4);
    expect(titles({ cover: 'any' })).toHaveLength(5);
    // The choices: the years with something in them, the decades things came out in.
    expect(datedYears(every)).toEqual([2026, 2025]);
    expect(releaseDecades(every)).toEqual([2020, 2010, 1990]);
  });

  it('reads the filters kept in the settings, leaving out what is not one of them', () => {
    expect(readFilters(undefined)).toEqual(DEFAULT_FILTERS);
    expect(readFilters('all')).toEqual(DEFAULT_FILTERS);
    expect(readFilters({ period: 'all' })).toEqual({ period: 'all' });
    expect(readFilters({ period: 2025.5 })).toEqual({ period: 'this-year' });
    expect(
      readFilters({ period: 2025, rating: { min: 70, max: 300 }, released: { from: 1990, to: 'x' }, kinds: ['film', 'video', 'x'], genres: { album: ['ambient', 3], nope: ['b'] }, cover: 'with', other: 1 }),
    ).toEqual({ period: 2025, rating: { min: 70 }, released: { from: 1990 }, kinds: ['film'], genres: { album: ['ambient'] }, cover: 'with' });
    expect(readFilters({ period: 'last-12', rating: 'unrated', cover: 'maybe' })).toEqual({ period: 'last-12', rating: 'unrated' });
    expect(isDefaultFilters(DEFAULT_FILTERS)).toBe(true);
    expect(isDefaultFilters({ period: 'this-year', cover: 'any' })).toBe(false);
    expect(isDefaultFilters({ period: 'all' })).toBe(false);
  });

  it('lays a month out by day for the calendar of covers, and opens on the latest month', () => {
    const albums = library.get('album') ?? [];
    expect(monthCounts(albums, 2026)).toEqual([0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0]);
    expect([...monthCovers(albums, 2026, 7)].map(([date, entries]) => [date, entries.map((entry) => entry.title)])).toEqual([[10, ['Glasshouse Weather']]]);
    expect(calendarStart(albums, new Date(2026, 9, 27))).toEqual({ year: 2026, month: 9 });
    expect(calendarStart(albums, new Date(2026, 11, 1))).toEqual({ year: 2026, month: 9 });
    expect(calendarStart(albums, new Date(2026, 8, 1))).toEqual({ year: 2026, month: 7 });
    expect(calendarStart([], new Date(2026, 8, 1))).toEqual({ year: 2026, month: 8 });
  });

  it('keeps only the chosen month in a cover fan and skips future activity when opening', () => {
    const album = library.get('album')![0]!;
    const sameDay = ['Part 10', 'Unrated', 'Part 2'].map((title, i) => ({
      ...album, date: '2026-03-16', title, rating: i === 1 ? undefined : 88,
    }));
    const entries = [
      { ...album, date: '2027-03-16' },
      ...sameDay,
      { ...album, date: undefined },
      { ...album, date: '2025-03-16' },
    ];
    expect(calendarStart(entries, new Date(2026, 10, 4))).toEqual({ year: 2026, month: 2 });
    expect(monthCovers(entries, 2026, 2).get(16)?.map((item) => item.title)).toEqual(['Part 2', 'Part 10', 'Unrated']);
  });
});

describe('everything together', () => {
  const library = collectLibrary(notes, files);

  it('puts every shelved kind together, or only the kinds chosen, and counts each', () => {
    const counts = kindCounts(library);
    expect(counts.map(([kind]) => kind)).toEqual(['album', 'film', 'book', 'podcast']);
    expect(allEntries(library)).toHaveLength(counts.reduce((sum, [, count]) => sum + count, 0));
    expect(allEntries(library).some((entry) => entry.kind === 'video')).toBe(false);
    expect(allEntries(library, new Set(['podcast'])).map((entry) => entry.kind)).toEqual(['podcast']);
    expect(allEntries(library, new Set(['film', 'book'])).every((entry) => entry.kind === 'film' || entry.kind === 'book')).toBe(true);
  });

  it('turns kinds on and off, and every kind on is none: everything shows', () => {
    let kinds = toggleKind(new Set(), 'album');
    expect([...kinds]).toEqual(['album']);
    kinds = toggleKind(toggleKind(kinds, 'film'), 'album');
    expect([...kinds]).toEqual(['film']);
    for (const kind of ['album', 'book', 'podcast'] as const) kinds = toggleKind(kinds, kind);
    expect(kinds.size).toBe(0);
  });

  it('knows its tabs', () => {
    expect(['all', 'album', 'podcast', 'video'].every(isLibraryTab)).toBe(true);
    expect([undefined, 'games', 'toString', 1].some(isLibraryTab)).toBe(false);
  });
});

describe('a new note', () => {
  const draft = (patch: Partial<MediaDraft>): MediaDraft => ({ title: '', maker: '', year: '', genres: [], rating: '', date: '', started: '', ...patch });

  it('writes an album as the vault does: Artist, Year, listened, genre, rating, favorite tracks, the year\'s overview, the cover', () => {
    const text = mediaNoteText(
      kindSpec('album'),
      draft({ title: 'Dog Man Star', maker: 'Suede', year: '1994', genres: ['britpop', 'glam rock', 'art rock'], rating: '86', date: '2026-10-07' }),
      { overview: '00. Music 2026 MOC', cover: 'Rating/music/_attachments/dog-man-star.png' },
    );
    expect(text).toBe(
      '---\nArtist: Suede\nYear: 1994\nlistened: 2026-10-07\ngenre:\n  - britpop\n  - glam rock\n  - art rock\nrating: 86\nfavorite tracks:\n---\n[[00. Music 2026 MOC|music 2026]]\n\n![[dog-man-star.png|240]]\n',
    );
  });

  it('writes a film: Director, Year, Watched, Genre, Rating', () => {
    expect(
      mediaNoteText(kindSpec('film'), draft({ title: 'American Fiction', maker: 'Cord Jefferson', year: '2023', genres: ['comedy'], rating: '77', date: '2026-10-20' }), {
        overview: '00. Kino 2026',
        cover: 'Rating/kino/_attachments/american-fiction.jpg',
      }),
    ).toBe('---\nDirector: Cord Jefferson\nYear: 2023\nWatched: 2026-10-20\nGenre:\n  - comedy\nRating: 77\n---\n[[00. Kino 2026]]\n\n![[american-fiction.jpg|200]]\n');
  });

  it('writes a book: Author, Year, Genre_book, Rating, Finshed (as the vault spells it), Started', () => {
    expect(
      mediaNoteText(
        kindSpec('book'),
        draft({ title: 'Life 3.0', maker: 'Max Tegmark', year: '2017', genres: ['sci-fi', 'self improvement'], rating: '88', date: '2025-05-17', started: '2025-03-06' }),
        { overview: '00. Books', cover: 'Rating/books/_attachments/life-3-0.jpg' },
      ),
    ).toBe('---\nAuthor: Max Tegmark\nYear: 2017\nGenre_book:\n  - sci-fi\n  - self improvement\nRating: 88\nFinshed: 2025-05-17\nStarted: 2025-03-06\n---\n[[00. Books]]\n\n![[life-3-0.jpg|200]]\n');
  });

  it('writes a podcast: Author, Rating, Genre, Listened', () => {
    expect(
      mediaNoteText(kindSpec('podcast'), draft({ title: 'Jensen Huang', maker: 'Lex Fridman', genres: ['AI', 'business'], rating: '77', date: '2026-07-04' }), { overview: '00. Podcast 2026' }),
    ).toBe('---\nAuthor: Lex Fridman\nRating: 77\nGenre:\n  - AI\n  - business\nListened: 2026-07-04\n---\n[[00. Podcast 2026]]\n');
  });

  it('writes a podcast episode with the year it came out where the vault\'s notes that have one put it, between Rating and Genre', () => {
    // As "Ilya Sutskever" is written in the owner's vault: Author, Rating, Year, Genre, Listened.
    expect(
      mediaNoteText(kindSpec('podcast'), draft({ title: 'Ilya Sutskever', maker: 'Dwarkesh', year: '2025', genres: ['AI', 'interview'], rating: '68', date: '2026-01-06' }), {
        overview: '00. Podcast 2025 MOC',
      }),
    ).toBe('---\nAuthor: Dwarkesh\nRating: 68\nYear: 2025\nGenre:\n  - AI\n  - interview\nListened: 2026-01-06\n---\n[[00. Podcast 2025 MOC]]\n');
    // Without a year it is left out, as the vault's template leaves it out; other empty ones stay.
    expect(mediaNoteText(kindSpec('podcast'), draft({ title: 'Tear' }), {})).toBe('---\nAuthor:\nRating:\nGenre:\nListened:\n---\n');
  });

  it('writes an episode picked from a show\'s episodes: its title for the name, the show as Author, its year, its artwork as the cover', () => {
    // The recorded iTunes answers (test/fixtures/lookup/), read from the project's root: this file runs in jsdom.
    const json = (name: string): unknown => JSON.parse(readFileSync(join(process.cwd(), 'test/fixtures/lookup', name), 'utf8'));
    const show = parseSearch('itunes-podcast', { itunes: json('itunes-podcast.json') })[0]!;
    const episode = parseEpisodes(json('itunes-episodes.json'), show).find((found) => found.title.startsWith('Jensen Huang'))!;
    const spec = kindSpec('podcast');
    const picked = draft({ title: episode.title, maker: episode.maker, year: episode.year, genres: episode.genres, rating: '77', date: '2026-09-21' });
    const cover = coverPath(spec, picked.title, files);
    expect(notePath(spec, picked.title, files).path).toBe('Rating/podcasts/Jensen Huang - NVIDIA – The $4 Trillion Company & the AI Revolution.md');
    expect(cover).toBe('Rating/podcasts/_attachments/jensen-huang-nvidia-the-4-trillion-company-and-the-ai-revolution.jpg');
    expect(mediaNoteText(spec, picked, { overview: findOverview(spec, files, 2026), cover: cover.replace(/\.jpg$/, '.png') })).toBe(
      '---\nAuthor: Lex Fridman Podcast\nRating: 77\nYear: 2026\nGenre:\n  - technology\nListened: 2026-09-21\n---\n[[00. Podcast 2026]]\n\n![[jensen-huang-nvidia-the-4-trillion-company-and-the-ai-revolution.png|240]]\n',
    );
  });

  it('leaves what the form left empty as an empty property, and quotes only what YAML would misread', () => {
    expect(mediaNoteText(kindSpec('film'), draft({ title: 'X', maker: 'Ed: Wood', year: '' }), {})).toBe('---\nDirector: "Ed: Wood"\nYear:\nWatched:\nGenre:\nRating:\n---\n');
    expect(yamlText('Nino & the Quiet Hours')).toBe('Nino & the Quiet Hours');
    expect(yamlText('Тбилиси')).toBe('Тбилиси');
    expect(yamlText('1999')).toBe('"1999"');
    expect(yamlText('true')).toBe('"true"');
    expect(yamlText('- dash')).toBe('"- dash"');
    expect(yamlText('Sunn O)))')).toBe('Sunn O)))');
    expect(yamlText('a #tag')).toBe('"a #tag"');
    expect(yamlText('"quoted"')).toBe('"\\"quoted\\""');
    expect(yamlText(' padded ')).toBe('" padded "');
  });

  it('finds the year\'s overview note, or the single one for books, and never a wrong one', () => {
    expect(findOverview(kindSpec('album'), files, 2026)).toBe('00. Music 2026 MOC');
    expect(findOverview(kindSpec('album'), files, 2025)).toBe('00. Music 2025 MOC');
    expect(findOverview(kindSpec('album'), files, 2027)).toBeUndefined();
    expect(findOverview(kindSpec('album'), [{ path: 'Rating/music/00.Music 2026 MOC.md', kind: 'note' }], 2026)).toBe('00.Music 2026 MOC');
    expect(findOverview(kindSpec('film'), files, 2026)).toBe('00. Kino 2026');
    // "00. Series MOC" names no year, and films are yearly: no link rather than a wrong one.
    expect(findOverview(kindSpec('film'), files, 2024)).toBeUndefined();
    expect(findOverview(kindSpec('book'), files, 2026)).toBe('00. Books');
    expect(findOverview(kindSpec('podcast'), files, 2026)).toBe('00. Podcast 2026');
  });

  it('names the note after the title, and the cover so no other image has its name', () => {
    expect(noteFileName('Range: Why Generalists Triumph in a Specialized World')).toBe('Range - Why Generalists Triumph in a Specialized World');
    expect(noteFileName('AC/DC [Live] #1?')).toBe('AC DC Live 1');
    expect(noteFileName('...Baby One More Time')).toBe('Baby One More Time');
    expect(noteFileName('Жить')).toBe('Жить');
    expect(noteFileName('???')).toBe('');
    expect(coverStem('Salt & Graphite')).toBe('salt-and-graphite');
    expect(coverStem('Икиру (Жить)')).toBe('икиру-жить');
    expect(coverStem('!!!')).toBe('cover');
    expect(coverPath(kindSpec('album'), 'Glasshouse Weather', files)).toBe('Rating/music/_attachments/glasshouse-weather-2.jpg');
    expect(coverPath(kindSpec('book'), 'Life 3.0', files)).toBe('Rating/books/_attachments/life-3-0.jpg');
    expect(notePath(kindSpec('album'), 'Dog Man Star', files)).toEqual({ path: 'Rating/music/Dog Man Star.md', taken: true });
    expect(notePath(kindSpec('album'), 'dog man star', files).taken).toBe(true);
    expect(notePath(kindSpec('book'), 'Feeling Good', files)).toEqual({ path: 'Rating/books/Feeling Good.md', taken: false });
  });

  it('checks the form before anything is written', () => {
    expect(draftProblem(draft({}))).toBe('Give it a title.');
    expect(draftProblem(draft({ title: 'X', rating: '101' }))).toMatch(/0 to 100/);
    expect(draftProblem(draft({ title: 'X', rating: '8.5' }))).toMatch(/whole number/);
    expect(draftProblem(draft({ title: 'X', date: '2026-02-30' }))).toMatch(/isn't a date/);
    expect(draftProblem(draft({ title: 'X', year: 'nineties' }))).toMatch(/year/);
    expect(draftProblem(draft({ title: 'X', rating: '0', date: '2026-10-27', year: '1994' }))).toBeUndefined();
  });
});

describe('the media page', () => {
  it('shows the note\'s text without the cover the hero already shows', () => {
    const body = '[[00. Music 2026 MOC|music 2026]]\n\n![[glasshouse-weather.svg|240]]\n\nFine in the background.\n';
    const cover = coverEmbed(body, 'Rating/music/Glasshouse Weather.md', linkResolver(files));
    expect(cover?.file.path).toBe('Rating/music/_attachments/glasshouse-weather.svg');
    expect(bodyWithoutCover(body, cover?.link)).toBe('[[00. Music 2026 MOC|music 2026]]\n\nFine in the background.\n');
    expect(bodyWithoutCover(body)).toBe(body);
  });

  it('tells a cover\'s image type by its bytes', () => {
    expect(imageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(imageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBe('image/png');
    expect(imageType(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8'))).toBe('image/webp');
    expect(imageType(new TextEncoder().encode('<svg/>'))).toBeUndefined();
  });
});

describe('logMediaActivity and addedAt', () => {
  it('writes addedAt cleanly and appends timed repeat logs while preserving earlier distinct scalar date and unrelated YAML', () => {
    const initial = `---
Author: A. Author
Year: 2020
Genre_book:
  - fiction
Rating: 88
Finshed: 2025-05-01
Started: 2025-04-10
---
[[00. Books]]

Thoughtful book.
`;
    const ts = Date.parse('2026-12-17T19:41:02-05:00');
    const first = logMediaActivity(initial, kindSpec('book'), {
      at: ts,
      timeZone: 'America/New_York',
      blockId: 'log-reread1',
    });
    // Preserves legacy Finshed spelling, updates scalar to latest day, keeps earlier 2025-05-01 as date-only history, keeps Thoughts untouched!
    expect(first.text).toContain('Finshed: 2026-12-17');
    expect(first.text).toContain('Started: 2025-04-10');
    expect(first.text).toContain('Thoughtful book.');
    expect(first.text).toContain('### Activity\n\n- Finished [at:: 2025-05-01]\n- Finished [at:: 2026-12-17T19:41:02-05:00] ^log-reread1');

    // Logging an older past date appends to ### Activity without regressing scalar date
    const older = logMediaActivity(first.text, kindSpec('book'), {
      date: '2026-01-15',
      blockId: 'log-past1',
    });
    expect(older.text).toContain('Finshed: 2026-12-17');
    expect(older.text).toContain('- Finished [at:: 2026-01-15] ^log-past1');
    expect(older.text).not.toContain('2026-01-15T00:00');
  });
});

describe('New Note Library folder templates', () => {
  const vaultFiles: VaultFile[] = [
    { path: 'Rating/music/00. Music 2026 MOC.md', kind: 'note' },
    { path: 'Rating/kino/00. Kino 2026.md', kind: 'note' },
    { path: 'Rating/books/00. Books.md', kind: 'note' },
    { path: 'Rating/podcasts/00. Podcast 2026.md', kind: 'note' },
  ];

  it('resolves NFC destination paths consistently for preview and creation', () => {
    const nfd = 'ファンファーレ'.normalize('NFD');
    expect(resolveNewNotePath('Rating/music', nfd)).toBe('Rating/music/ファンファーレ.md');
    expect(resolveNewNotePath('/Rating/music/', '  Family.md ')).toBe('Rating/music/Family.md');
    expect(resolveNewNotePath('', '')).toBe('Untitled.md');
  });

  it('matches the four Library roots and excludes overviews, _attachments, hidden paths and disabled Library', () => {
    expect(libraryTemplateForPath('Rating/music/Family.md')?.kind).toBe('album');
    expect(libraryTemplateForPath('Rating/kino/Ikiru.md')?.kind).toBe('film');
    expect(libraryTemplateForPath('Rating/books/Piranesi.md')?.kind).toBe('book');
    expect(libraryTemplateForPath('Rating/podcasts/Sleep.md')?.kind).toBe('podcast');
    expect(libraryTemplateHint(libraryTemplateForPath('Rating/music/Family.md')!)).toBe('Music album template will be applied');

    for (const excluded of [
      'Rating/music/00. Music 2026 MOC.md',
      'Rating/music/_attachments/note.md',
      'Rating/music/.hidden/note.md',
      'Rating/music/sub/Album.md',
      'Rating/youtube/Talk.md',
      'Inbox/Plain.md',
    ]) {
      expect(libraryTemplateForPath(excluded)).toBeUndefined();
    }
    expect(libraryTemplateForPath('Rating/music/Family.md', false)).toBeUndefined();
  });

  it('builds valid media templates with blank fields, offset-aware addedAt, and overview links', () => {
    const now = new Date(2026, 11, 25, 10, 30, 0);
    for (const [path, expectedKind, expectedLink, requiredKey] of [
      ['Rating/music/Family.md', 'album', '[[00. Music 2026 MOC|music 2026]]', 'Artist:'],
      ['Rating/kino/Ikiru.md', 'film', '[[00. Kino 2026]]', 'Director:'],
      ['Rating/books/Piranesi.md', 'book', '[[00. Books]]', 'Finshed:'],
      ['Rating/podcasts/Episode.md', 'podcast', '[[00. Podcast 2026]]', 'Author:'],
    ] as const) {
      const built = libraryTemplateText(path, vaultFiles, now, { enabled: true, nowMs: now.getTime(), timeZone: 'UTC' });
      expect(built.kind).toBe(expectedKind);
      expect(built.text).toContain(requiredKey);
      expect(built.text).toContain(expectedLink);
      expect(built.text).toMatch(/addedAt: 2026-12-25T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})/);
      expect(built.text).not.toContain('### Activity');
      // Immediately recognized as a Library entry by readEntry.
      const entry = readEntry(path, built.text, () => undefined);
      expect(entry?.kind).toBe(expectedKind);
      expect(entry?.rating).toBeUndefined();
      expect(entry?.date).toBeUndefined();
    }
    expect(libraryTemplateText('Inbox/Plain.md', vaultFiles, now)).toEqual({ text: '' });
    expect(libraryTemplateText('Rating/music/Family.md', vaultFiles, now, { enabled: false })).toEqual({ text: '' });
  });
});

describe('inline card title, creator, and year helpers', () => {
  it('validates inline titles including NFC Unicode, reserved overviews, control chars, and length', () => {
    expect(inlineTitleProblem('ファンファーレ'.normalize('NFD'))).toBeUndefined();
    expect(inlineTitleProblem('Album.md')).toBeUndefined();
    expect(inlineTitleProblem('00. Music 2026 MOC')).toMatch(/reserved/i);
    expect(inlineTitleProblem('Line 1\nLine 2')).toMatch(/single line/i);
    expect(inlineTitleProblem('a'.repeat(201))).toMatch(/200/);
    expect(inlineTitleProblem('.hidden')).toMatch(/dot/i);
    expect(inlineTitleProblem('   ')).toMatch(/name/i);
  });

  it('normalizes full-width Japanese digits for Year and allows clearing', () => {
    expect(normalizeYearInput('１９９９')).toEqual({ value: '1999' });
    expect(normalizeYearInput('   ')).toEqual({ value: '' });
    expect(normalizeYearInput('99')).toEqual({ value: '99' });
    expect(normalizeYearInput('19999').error).toMatch(/1–4 digits/);
    expect(normalizeYearInput('abcd').error).toMatch(/1–4 digits/);
    expect(normalizeMakerInput('advantage Lucy')).toEqual({ value: 'advantage Lucy' });
    expect(normalizeMakerInput('Line\nBreak').error).toMatch(/single line/i);
  });

  it('updates creator and year conditionally while preserving YAML spelling and rejecting duplicates/conflicts', () => {
    const album = '---\nartist: Old Band\nYear: 1998\nrating: 71\n---\n[[00. Music 2026 MOC|music 2026]]\n';
    const updatedMaker = setMediaMetadataField(album, kindSpec('album'), 'maker', 'advantage Lucy', 'Old Band');
    expect(updatedMaker).toContain('artist: advantage Lucy');
    expect(updatedMaker).toContain('rating: 71');

    const clearedYear = setMediaMetadataField(album, kindSpec('album'), 'year', '', '1998');
    expect(clearedYear).toContain('Year:\n');

    // Rejects concurrent modification of the same field.
    expect(() => setMediaMetadataField(album, kindSpec('album'), 'maker', 'Other', 'Stale Band')).toThrow(/changed elsewhere/i);

    // Rejects conflicting duplicate case variants instead of clobbering.
    const dup = '---\nArtist: A\nartist: B\nrating: 70\n---\n';
    expect(() => setMediaMetadataField(dup, kindSpec('album'), 'maker', 'C')).toThrow(/multiple/i);

    // Works for podcast Author (show).
    const podcast = '---\nAuthor: Old Show\nRating: 80\n---\n';
    expect(setMediaMetadataField(podcast, kindSpec('podcast'), 'maker', 'New Show', 'Old Show')).toContain('Author: New Show');
  });
});

describe('Activity deletion and frontmatter date reconciliation', () => {
  it('reconciles older, latest, same-day, and last Activity rows atomically', () => {
    const album = `---
Artist: advantage Lucy
Year: 1999
listened: 2026-12-25
rating: 71
addedAt: 2026-12-01T10:00:00+00:00
---
[[00. Music 2026 MOC|music 2026]]

### Activity

- Listened [at:: 2026-12-06] ^log-old
- Listened [at:: 2026-12-25T02:41:00+00:00] ^log-new1
- Listened [at:: 2026-12-25T18:10:00+00:00] ^log-new2
`;
    const spec = kindSpec('album');

    // Removing older row leaves newer scalar intact.
    const afterOld = removeMediaActivity(album, spec, { source: 'log', verb: 'Listened', date: '2026-12-06', blockId: 'log-old' }, { timeZone: 'UTC' });
    expect(afterOld).toContain('listened: 2026-12-25');
    expect(afterOld).not.toContain('^log-old');

    // Removing one of two same-day logs leaves scalar intact.
    const afterOneNew = removeMediaActivity(album, spec, { source: 'log', verb: 'Listened', date: '2026-12-25', blockId: 'log-new2' }, { timeZone: 'UTC' });
    expect(afterOneNew).toContain('listened: 2026-12-25');
    expect(afterOneNew).toContain('^log-new1');

    // Removing the last 2026-12-25 log reconciles scalar back to surviving 2026-12-06.
    const afterBothNew = removeMediaActivity(afterOneNew, spec, { source: 'log', verb: 'Listened', date: '2026-12-25', blockId: 'log-new1' }, { timeZone: 'UTC' });
    expect(afterBothNew).toContain('listened: 2026-12-06');
    expect(afterBothNew).toContain('^log-old');

    // Removing the final surviving log clears scalar AND removes empty ### Activity heading.
    const afterLast = removeMediaActivity(afterBothNew, spec, { source: 'log', verb: 'Listened', date: '2026-12-06', blockId: 'log-old' }, { timeZone: 'UTC' });
    expect(afterLast).toContain('listened:\n');
    expect(afterLast).not.toContain('### Activity');
    expect(afterLast).toContain('addedAt: 2026-12-01T10:00:00+00:00');
  });

  it('surfaces and deletes legacy scalar-only rows while preserving BOM, CRLF, comments and book Finshed spelling', () => {
    const legacyBook = '\uFEFF---\r\nAuthor: Susanna Clarke\r\nRating: 92\r\nFinshed: 2026-11-10\r\nStarted: 2026-11-01\r\n---\r\n[[00. Books]]\r\n\r\n<!-- keep comment -->\r\n';
    const spec = kindSpec('book');
    const entry = readEntry('Rating/books/Piranesi.md', legacyBook, () => undefined)!;
    const rows = mediaActivityRows(entry, spec, 'UTC');
    expect(rows.map((r) => [r.source, r.verb, r.date])).toEqual([
      ['scalar', 'Finished', '2026-11-10'],
      ['scalar', 'Started', '2026-11-01'],
    ]);

    const afterFinished = removeMediaActivity(legacyBook, spec, { source: 'scalar', verb: 'Finished', date: '2026-11-10' }, { timeZone: 'UTC' });
    expect(afterFinished.startsWith('\uFEFF---\r\n')).toBe(true);
    expect(afterFinished).toContain('Finshed:\r\n');
    expect(afterFinished).toContain('Started: 2026-11-01\r\n');
    expect(afterFinished).toContain('<!-- keep comment -->');

    // Conflicting Finshed and Finished dates are rejected cleanly.
    const conflicting = '---\nAuthor: A\nRating: 80\nFinshed: 2026-11-10\nFinished: 2026-11-12\n---\n';
    expect(() => removeMediaActivity(conflicting, spec, { source: 'scalar', verb: 'Finished', date: '2026-11-10' })).toThrow(/conflicting/i);
  });

  it('rejects stale, duplicate block IDs, and ambiguous non-ID rows, and preserves comments inside Activity', () => {
    const spec = kindSpec('album');
    const dupId = '---\nrating: 70\nlistened: 2026-12-01\n---\n### Activity\n\n- Listened [at:: 2026-12-01] ^log-dup\n- Listened [at:: 2026-12-01] ^log-dup\n';
    expect(() => removeMediaActivity(dupId, spec, { source: 'log', verb: 'Listened', date: '2026-12-01', blockId: 'log-dup' })).toThrow(/same block ID/i);

    const stale = '---\nrating: 70\nlistened: 2026-12-01\n---\n### Activity\n\n- Listened [at:: 2026-12-01] ^log-a\n';
    expect(() => removeMediaActivity(stale, spec, { source: 'log', verb: 'Listened', date: '2026-12-01', blockId: 'log-missing' })).toThrow(/already changed or removed/i);

    const withComment = '---\nrating: 70\nlistened: 2026-12-01\n---\n### Activity\n\n<!-- note -->\n- Listened [at:: 2026-12-01] ^log-a\n';
    const after = removeMediaActivity(withComment, spec, { source: 'log', verb: 'Listened', date: '2026-12-01', blockId: 'log-a' });
    expect(after).toContain('### Activity');
    expect(after).toContain('<!-- note -->');
    expect(after).toContain('listened:\n');
  });
});

describe('compact relogging labels and date validation', () => {
  it('chooses concise Log/Again labels per kind and whether a date exists', () => {
    expect(mediaRelogLabel('album', false)).toBe('Log listen');
    expect(mediaRelogLabel('album', true)).toBe('Listen again');
    expect(mediaRelogLabel('podcast', false)).toBe('Log listen');
    expect(mediaRelogLabel('podcast', true)).toBe('Listen again');
    expect(mediaRelogLabel('film', false)).toBe('Log watch');
    expect(mediaRelogLabel('film', true)).toBe('Watch again');
    expect(mediaRelogLabel('book', false)).toBe('Log read');
    expect(mediaRelogLabel('book', true)).toBe('Read again');
  });

  it('validates past civil dates and rejects invalid calendar dates or future dates', () => {
    expect(validatePastLogDate('2026-12-06', '2026-12-25')).toEqual({ value: '2026-12-06' });
    expect(validatePastLogDate('2026-12-25', '2026-12-25')).toEqual({ value: '2026-12-25' });
    expect(validatePastLogDate('2026-12-26', '2026-12-25').error).toMatch(/today or an earlier/i);
    expect(validatePastLogDate('2026-02-30', '2026-12-25').error).toMatch(/valid date/i);
    expect(validatePastLogDate('', '2026-12-25').error).toMatch(/choose a date/i);
  });
});
