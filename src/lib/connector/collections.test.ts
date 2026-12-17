import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ASSISTANT } from '../assistant/types';
import { parseDay } from '../day';
import type { MediaEntry, MediaKind } from '../library';
import { DEFAULT_PERIODIC } from '../periodic';
import { ALL_PLUGINS } from '../plugins';
import { initialTimer } from '../timer';
import { noteRevision } from './notes';
import { createSession, type Ports } from './session';
import type { Workspace } from './queries';

const BASE_YAML = [
  'views:',
  '  - type: table',
  '    name: Projects',
  '    filters:',
  '      and:',
  '        - file.inFolder("Projects")',
  '    order: [file.name, status, owner]',
].join('\n');

function setupFixture() {
  const dayPath = '2026-12-12.md';
  const dayText = [
    '---',
    'mood: 6',
    '---',
    '',
    '### Tasks',
    '- [ ] #daily/code — Test planner [minutes::43]',
    '- [x] #daily/code — Send brief [minutes::15]',
    '',
    '### Captures',
    '- [Review](https://example.org/r) [captured:: 2026-12-12T09:15:00+00:00] ^cap-1',
    '',
  ].join('\n');

  const texts = new Map<string, string>([
    [dayPath, dayText],
    ['Projects/Project 1.md', '---\nstatus: open\nowner: Team 1\npriority: 3\n---\n# Project 1\n'],
    ['Projects/Project 2.md', '---\nstatus: done\nowner: Team 2\npriority: 1\n---\n# Project 2\n'],
    ['Projects/Project 3.md', '---\nstatus: open\nowner: Team 3\npriority: 2\n---\n# Project 3\n'],
    ['Private/Secret.md', '---\nstatus: open\nowner: Secret\n---\n# Secret\n'],
  ]);

  const albums: MediaEntry[] = [
    {
      path: 'Rating/music/Album 1.md',
      kind: 'album',
      title: 'Album 1',
      maker: 'Artist 1',
      date: '2026-11-02',
      rating: 80,
      genres: ['ambient'],
      tracks: [],
    },
    {
      path: 'Rating/music/Album 4.md',
      kind: 'album',
      title: 'Album 4',
      maker: 'Artist 4',
      date: '2026-12-12',
      rating: 88,
      genres: ['jazz'],
      tracks: [],
    },
    {
      path: 'Rating/music/Album 22.md',
      kind: 'album',
      title: 'Album 22',
      maker: 'Artist 22',
      date: '2026-11-01',
      rating: 75,
      genres: ['electronic'],
      tracks: [],
      // Repeat timed listen in ### Activity on Dec 9
      activity: [
        { verb: 'Listened', date: '2026-12-09', at: '2026-12-09T18:30:00+00:00', line: 10 },
      ],
    },
    {
      path: 'Rating/music/Added Only.md',
      kind: 'album',
      title: 'Added Only',
      maker: 'Artist New',
      addedAt: '2026-12-10T14:20:00+00:00',
      genres: ['rock'],
      tracks: [],
    },
    {
      path: 'Private/Hidden Album.md',
      kind: 'album',
      title: 'Hidden Album',
      maker: 'Secret Artist',
      date: '2026-12-12',
      rating: 95,
      genres: [],
      tracks: [],
    },
  ];
  const library = new Map<MediaKind, MediaEntry[]>([['album', albums]]);

  const context = {
    root: '/fixture/collections',
    files: [
      ...[...texts.keys()].map((path) => ({ kind: 'note' as const, path })),
      { kind: 'base' as const, path: 'Demo.base' },
    ],
    texts,
    now: new Date('2026-12-12T15:00:00Z'),
    calendarTimeZone: 'UTC',
    settings: DEFAULT_ASSISTANT,
    periodic: DEFAULT_PERIODIC,
  };

  const work: Workspace = {
    context,
    plugins: { ...ALL_PLUGINS },
    metrics: ['mood', 'sleep'],
    scales: { mood: 10 },
    categories: ['code'],
    timer: initialTimer(),
    library,
    exclusions: ['Private'],
    links: { graphReferences: new Map(), outgoing: new Map(), backlinks: new Map() },
    quests: [],
    habits: [],
    dayOf: (date) =>
      date.getFullYear() === 2026 && date.getMonth() === 11 && date.getDate() === 12
        ? { date, path: dayPath, day: parseDay(texts.get(dayPath)!) }
        : { date },
  };

  let baseSource = BASE_YAML;
  const ports: Ports = {
    workspace: () => work,
    context: () => context,
    readNote: vi.fn((_root: string, p: string) => Promise.resolve(texts.get(p) ?? '')),
    render: vi.fn(() => 'encoded-png'),
    readBase: vi.fn(() => Promise.resolve(baseSource)),
    file: vi.fn(),
    search: vi.fn(),
    open: vi.fn(),
    control: vi.fn(),
    review: vi.fn(),
    save: vi.fn().mockResolvedValue({}),
    lookupMedia: vi.fn(),
    listCalendars: vi.fn(),
    listEvents: vi.fn(),
  };

  const session = createSession(ports, 'read');
  return {
    session,
    work,
    texts,
    context,
    setBaseSource: (next: string) => { baseSource = next; },
  };
}

describe('Base enhanced queries, filters, projections and cursors', () => {
  it('filters by typed predicates, projects compact columns with rev, and paginates with revision-bound cursors', async () => {
    const { session, texts } = setupFixture();
    const res = await session.request('epizen_query', {
      operation: 'base',
      fields: {
        path: 'Demo.base',
        view: 'Projects',
        filter: { status: 'open', priority: { gte: 2 } },
        fields: ['status'],
        limit: 1,
      },
    });
    expect(res).toMatchObject({
      columns: ['path', 'status', 'rev'],
      rows: [['Projects/Project 1.md', 'open', noteRevision(texts.get('Projects/Project 1.md')!)]],
      total: 2,
    });
    expect(typeof res.cursor).toBe('string');

    // Follow valid cursor to second page
    const page2 = await session.request('epizen_query', {
      operation: 'base',
      fields: {
        path: 'Demo.base',
        view: 'Projects',
        filter: { status: 'open', priority: { gte: 2 } },
        fields: ['status'],
        limit: 1,
        cursor: res.cursor,
      },
    });
    expect(page2).toEqual({
      columns: ['path', 'status', 'rev'],
      rows: [['Projects/Project 3.md', 'open', noteRevision(texts.get('Projects/Project 3.md')!)]],
    });

    // Cursor invalidation when underlying note changes
    texts.set('Projects/Project 3.md', '---\nstatus: open\nowner: Team 3\npriority: 4\n---\n# Project 3\n');
    const stale = await session.request('epizen_query', {
      operation: 'base',
      fields: {
        path: 'Demo.base',
        view: 'Projects',
        filter: { status: 'open', priority: { gte: 2 } },
        fields: ['status'],
        limit: 1,
        cursor: res.cursor,
      },
    });
    expect(stale.code).toBe('stale_rev');

    // Cursor invalidation when query filter changes
    const mismatch = await session.request('epizen_query', {
      operation: 'base',
      fields: {
        path: 'Demo.base',
        view: 'Projects',
        filter: { status: 'done' },
        fields: ['status'],
        limit: 1,
        cursor: res.cursor,
      },
    });
    expect(mismatch.code).toBe('invalid');
  });

  it('never leaks excluded rows in Base counts or projections', async () => {
    const { session } = setupFixture();
    const res = await session.request('epizen_query', {
      operation: 'base',
      fields: { path: 'Demo.base', view: 'Projects', filter: { owner: { contains: 'Secret' } }, fields: ['owner'] },
    });
    expect(res).toEqual({ columns: ['path', 'owner', 'rev'], rows: [] });
  });
});

describe('Library date filtering across scalar dates, addedAt, and timed ### Activity logs', () => {
  it('filters by from/through across scalar dates, timed activity logs, and addedAt, respecting exclusions and date_scope', async () => {
    const { session } = setupFixture();

    const anyScope = await session.request('epizen_query', {
      operation: 'library',
      fields: {
        from: '2026-12-07',
        through: '2026-12-12',
        fields: ['kind', 'title', 'date'],
      },
    });
    expect(anyScope).toEqual({
      columns: ['kind', 'title', 'date'],
      rows: [
        ['album', 'Album 4', '2026-12-12'],
        ['album', 'Added Only', '2026-12-10'],
        ['album', 'Album 22', '2026-12-09'],
      ],
    });
    expect(JSON.stringify(anyScope)).not.toContain('Hidden Album');

    const consumedOnly = await session.request('epizen_query', {
      operation: 'library',
      fields: {
        from: '2026-12-07',
        through: '2026-12-12',
        date_scope: 'consumed',
        fields: ['title', 'date'],
      },
    });
    expect(consumedOnly).toEqual({
      columns: ['title', 'date'],
      rows: [
        ['Album 4', '2026-12-12'],
        ['Album 22', '2026-12-09'],
      ],
    });

    const addedOnly = await session.request('epizen_query', {
      operation: 'library',
      fields: {
        from: '2026-12-07',
        through: '2026-12-12',
        date_scope: 'added',
        fields: ['title', 'addedAt'],
      },
    });
    expect(addedOnly).toEqual({
      columns: ['title', 'addedAt'],
      rows: [['Added Only', '2026-12-10T14:20:00+00:00']],
    });
  });

  it('invalidates Library cursors when exclusions change', async () => {
    const { session, work } = setupFixture();
    const p1 = await session.request('epizen_query', {
      operation: 'library',
      fields: { from: '2026-12-07', through: '2026-12-12', fields: ['title'], limit: 1 },
    });
    expect(typeof p1.cursor).toBe('string');

    work.exclusions = ['Private', 'Rating/music/Added Only.md'];
    const stale = await session.request('epizen_query', {
      operation: 'library',
      fields: { from: '2026-12-07', through: '2026-12-12', fields: ['title'], limit: 1, cursor: p1.cursor },
    });
    expect(stale.code).toBe('stale_rev');
  });
});

describe('daily_digest projection, permissions, and token budget', () => {
  it('composes tasks, habits, captures, media, and created notes in <= 600 chars', async () => {
    const { session } = setupFixture();
    const digest = await session.request('epizen_query', {
      operation: 'daily_digest',
      fields: {},
    });
    expect(digest).toEqual({
      date: '2026-12-12',
      path: '2026-12-12.md',
      tasks: [
        ['Test planner', false, 43],
        ['Send brief', true, 15],
      ],
      habits: [],
      captures: [['09:15', 'Review', 'https://example.org/r']],
      media: [['album', 'Album 4']],
      created: null,
    });
    expect(JSON.stringify(digest).length).toBeLessThanOrEqual(600);
  });

  it('reports created notes when FileEntry.created is available and respects disabled plugins and exclusions', async () => {
    const { session, work, context } = setupFixture();
    context.files = context.files.map((f) =>
      f.path === 'Projects/Project 1.md' ? { ...f, created: Date.parse('2026-12-12T11:30:00Z') } : f,
    );
    work.plugins.habits = false;
    work.plugins.library = false;

    const digest = await session.request('epizen_query', {
      operation: 'daily_digest',
      fields: { date: '2026-12-12' },
    });
    expect(digest.habits).toBeUndefined();
    expect(digest.media).toBeUndefined();
    expect(digest.created).toEqual(['Projects/Project 1.md']);

    // Excluded day note is denied
    work.exclusions = ['2026-12-12.md'];
    const denied = await session.request('epizen_query', { operation: 'daily_digest', fields: {} });
    expect(denied.code).toBe('denied');

    // Disabled periodic plugin returns disabled
    work.plugins.periodic = false;
    const disabled = await session.request('epizen_query', { operation: 'daily_digest', fields: {} });
    expect(disabled.code).toBe('disabled');
  });
});
