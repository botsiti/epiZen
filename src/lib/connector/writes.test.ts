import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ASSISTANT, type AssistantChange } from '../assistant/types';
import { parseDay } from '../day';
import { DEFAULT_PERIODIC } from '../periodic';
import { ALL_PLUGINS } from '../plugins';
import { initialTimer } from '../timer';
import { noteRevision } from './notes';
import { createSession, type Access, type Ports } from './session';
import type { Workspace } from './queries';

const BASE_YAML = [
  'views:',
  '  - type: table',
  '    name: OpenProjects',
  '    filters:',
  '      and:',
  '        - file.inFolder("Projects")',
  '        - status == "open"',
  '    order: [file.name, status, owner]',
].join('\n');

function setup(access: Access = 'direct') {
  const dayPath = '2026-12-12.md';
  const texts = new Map<string, string>([
    [
      dayPath,
      '---\nmood: 6\n---\n\n### Tasks\n- [ ] #daily/code — Test planner [minutes::43]\n\n### stream of consc\nQuiet day.\n',
    ],
    [
      'Other.md',
      [
        '---',
        'status: open # keep comment',
        '---',
        '# Plan',
        'Intro [[Link]] ![[Embed.png]]',
        '> [!note] Callout',
        '> Untouched body.',
        '## Delivery',
        'Send a draft on Friday.',
        '- [ ] Confirm schedule',
        '### Sub-item',
        'Child stays intact.',
        '',
      ].join('\n'),
    ],
    [
      'Projects/Project 1.md',
      '---\r\nstatus: open # keep inline\r\nowner: Team 1\r\n---\r\n\r\nBody stays verbatim.\r\n',
    ],
    [
      'Rating/books/Dune.md',
      '---\nAuthor: Frank Herbert\nRating: 90\nFinshed: 2026-01-10\n---\n\nClassic.\n',
    ],
  ]);

  const context = {
    root: '/fixture/writes',
    files: [
      ...[...texts.keys()].map((path) => ({ kind: 'note' as const, path })),
      { kind: 'base' as const, path: 'Demo.base' },
    ],
    texts,
    now: new Date('2026-12-12T23:55:00Z'),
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
    library: new Map(),
    exclusions: ['Private'],
    links: { graphReferences: new Map(), outgoing: new Map(), backlinks: new Map() },
    quests: [],
    habits: [],
    dayOf: (date) =>
      date.getFullYear() === 2026 && date.getMonth() === 11 && date.getDate() === 12
        ? { date, path: dayPath, day: parseDay(texts.get(dayPath)!) }
        : { date },
  };

  const ports: Ports = {
    workspace: () => work,
    context: () => context,
    readNote: vi.fn((_root: string, p: string) => Promise.resolve(texts.get(p) ?? '')),
    render: vi.fn(() => 'encoded-png'),
    readBase: vi.fn(() => Promise.resolve(BASE_YAML)),
    file: vi.fn(),
    search: vi.fn(),
    open: vi.fn(),
    control: vi.fn(),
    review: vi.fn(),
    save: vi.fn((_id: string, change: AssistantChange) => {
      if (change.kind === 'note') {
        texts.set(change.path, change.after);
        if (!context.files.some((f) => f.path === change.path)) {
          context.files.push({ kind: 'note', path: change.path });
        }
      }
      return Promise.resolve({});
    }),
    lookupMedia: vi.fn(),
    listCalendars: vi.fn(),
    listEvents: vi.fn(),
  };

  const session = createSession(ports, access);
  return { session, work, ports, context, texts, dayPath };
}

describe('capture_to_daily', () => {
  it('seeds the same civil day as the timestamped capture, even across midnight', async () => {
    const { session, ports, texts } = setup('direct');
    ports.newDayText = vi.fn(() => Promise.resolve('Template for the 13th\n'));
    const saved = await session.request('epizen_action', {
      operation: 'capture_to_daily', requestId: 'capture-seed-1',
      fields: { text: 'After midnight', at: '2026-12-13T00:15:00Z' },
    });
    expect(saved).toMatchObject({ status: 'saved', path: '2026-12-13.md' });
    expect(texts.get('2026-12-13.md')).toContain('Template for the 13th');
  });

  it('freezes timestamp and destination at proposal time across midnight, honors review/decline and replay', async () => {
    const { session, context, ports, texts, dayPath } = setup('review');
    const pending = await session.request('epizen_action', {
      operation: 'capture_to_daily',
      requestId: 'capture-req-1',
      fields: { title: 'Plan', url: 'https://example.org/p', tags: ['work'] },
    });
    expect(pending).toMatchObject({ requestId: 'capture-req-1', status: 'pending' });
    expect(ports.save).not.toHaveBeenCalled();

    // Advance clock past midnight before approval; destination and time must remain frozen to 2026-12-12 23:55
    context.now = new Date('2026-12-13T00:05:00Z');
    const saved = await session.resolve('capture-req-1', true);
    expect(saved).toMatchObject({
      requestId: 'capture-req-1',
      status: 'saved',
      path: dayPath,
      changed: 1,
    });
    expect(typeof saved.rev).toBe('string');
    expect(typeof saved.line).toBe('number');

    const body = texts.get(dayPath)!;
    expect(body).toContain('### Captures');
    expect(body).toContain('[Plan](https://example.org/p)');
    expect(body).toContain('[captured:: 2026-12-12T23:55:00+00:00]');
    expect(body).toContain('#work');
    // Inserted cleanly before ### stream of consc
    expect(body.indexOf('### Captures')).toBeLessThan(body.indexOf('### stream of consc'));

    // Identical replay returns cached receipt without saving twice
    const replay = await session.request('epizen_action', {
      operation: 'capture_to_daily',
      requestId: 'capture-req-1',
      fields: { title: 'Plan', url: 'https://example.org/p', tags: ['work'] },
    });
    expect(replay).toEqual(saved);
    expect(ports.save).toHaveBeenCalledOnce();

    // Decline path does not write
    const declinedReq = await session.request('epizen_action', {
      operation: 'capture_to_daily',
      requestId: 'capture-req-2',
      fields: { text: 'Scratch thought' },
    });
    expect(declinedReq.status).toBe('pending');
    expect(await session.resolve('capture-req-2', false)).toEqual({ requestId: 'capture-req-2', status: 'declined' });
    expect(ports.save).toHaveBeenCalledOnce();
  });

  it('rejects non-HTTP(S) URLs, arbitrary host file fields, and read-only sessions', async () => {
    const { session: directSession } = setup('direct');
    expect((await directSession.request('epizen_action', {
      operation: 'capture_to_daily',
      requestId: 'bad-url-1',
      fields: { url: 'file:///etc/passwd' },
    })).code).toBe('invalid');

    expect((await directSession.request('epizen_action', {
      operation: 'capture_to_daily',
      requestId: 'bad-files-1',
      fields: { text: 'Hi', files: ['/Users/me/secret.pdf'] },
    })).code).toBe('invalid');

    const { session: readSession } = setup('read');
    expect((await readSession.request('epizen_action', {
      operation: 'capture_to_daily',
      requestId: 'read-cap-1',
      fields: { text: 'Blocked' },
    })).code).toBe('denied');
  });
});

describe('same-note patch and batch', () => {
  it('applies shorthand replace_text and multi-op batch atomically while preserving untouched structure', async () => {
    const { session, texts, ports } = setup('direct');
    const rev1 = noteRevision(texts.get('Other.md')!);

    const single = await session.request('epizen_action', {
      operation: 'patch',
      requestId: 'patch-req-1',
      fields: { path: 'Other.md', rev: rev1, section: 'Delivery', replace_text: ['Friday', 'Monday'] },
    });
    expect(single).toMatchObject({
      requestId: 'patch-req-1',
      status: 'saved',
      path: 'Other.md',
      line: 9,
      changed: 1,
    });
    expect(texts.get('Other.md')).toContain('Send a draft on Monday.');
    expect(texts.get('Other.md')).toContain('Intro [[Link]] ![[Embed.png]]');
    expect(texts.get('Other.md')).toContain('> [!note] Callout');
    expect(texts.get('Other.md')).toContain('### Sub-item\nChild stays intact.');

    // Multi-op batch on the new revision: prepend after frontmatter + toggle task + append inside Delivery
    const rev2 = String(single.rev);
    const batchRes = await session.request('epizen_action', {
      operation: 'batch',
      requestId: 'batch-req-1',
      fields: {
        path: 'Other.md',
        rev: rev2,
        ops: [
          { op: 'prepend', text: 'Summary line.' },
          { op: 'toggle_task', section: 'Delivery', text: 'Confirm schedule', expected: false, done: true },
          { op: 'append', section: 'Delivery', text: '- [ ] Share notes' },
        ],
      },
    });
    expect(batchRes).toMatchObject({ status: 'saved', path: 'Other.md', changed: 3 });
    expect(ports.save).toHaveBeenCalledTimes(2);
    const updated = texts.get('Other.md')!;
    expect(updated).toContain('---\nSummary line.\n# Plan');
    expect(updated).toContain('- [x] Confirm schedule');
    expect(updated).toContain('- [ ] Share notes\n### Sub-item\nChild stays intact.');
  });

  it('rejects stale revisions, overlapping ops, >8 ops, and dirty buffers', async () => {
    const { session, work, texts, ports } = setup('direct');
    const rev = noteRevision(texts.get('Other.md')!);

    const stale = await session.request('epizen_action', {
      operation: 'patch',
      requestId: 'stale-patch-1',
      fields: { path: 'Other.md', rev: 'wrongrev12345678', section: 'Delivery', replace_text: ['Friday', 'Monday'] },
    });
    expect(stale).toMatchObject({ code: 'stale_rev', retry: 'read_section', path: 'Other.md', rev });

    const overlap = await session.request('epizen_action', {
      operation: 'batch',
      requestId: 'overlap-batch-1',
      fields: {
        path: 'Other.md',
        rev,
        ops: [
          { op: 'replace_text', before: 'Send a draft on Friday.', after: 'A' },
          { op: 'replace_text', before: 'Friday', after: 'Monday' },
        ],
      },
    });
    expect(overlap.code).toBe('ambiguous');

    const tooMany = await session.request('epizen_action', {
      operation: 'batch',
      requestId: 'toomany-batch-1',
      fields: {
        path: 'Other.md',
        rev,
        ops: Array.from({ length: 9 }, (_, i) => ({ op: 'append', text: `Item ${i}` })),
      },
    });
    expect(tooMany.code).toBe('invalid');

    work.dirtyPaths = new Set(['Other.md']);
    const dirty = await session.request('epizen_action', {
      operation: 'patch',
      requestId: 'dirty-patch-1',
      fields: { path: 'Other.md', rev, section: 'Delivery', replace_text: ['Friday', 'Monday'] },
    });
    expect(dirty).toMatchObject({ code: 'editing', retry: 'finish_edit', path: 'Other.md' });
    expect(ports.save).not.toHaveBeenCalled();
  });
});

describe('Base set_row, add_row and timed log_media', () => {
  it('updates typed row properties preserving CRLF and YAML comments, and flags visible:false when leaving view', async () => {
    const { session, texts } = setup('direct');
    const rev = noteRevision(texts.get('Projects/Project 1.md')!);

    const res = await session.request('epizen_action', {
      operation: 'set_row',
      requestId: 'set-row-1',
      fields: {
        path: 'Projects/Project 1.md',
        rev,
        set: { status: 'done' },
        base: 'Demo.base',
        view: 'OpenProjects',
      },
    });
    expect(res).toMatchObject({
      status: 'saved',
      path: 'Projects/Project 1.md',
      changed: 1,
      visible: false,
    });
    expect(texts.get('Projects/Project 1.md')).toBe(
      '---\r\nstatus: "done" # keep inline\r\nowner: Team 1\r\n---\r\n\r\nBody stays verbatim.\r\n',
    );

    // Rejects read-only file.* / formula.* fields
    const readonlyErr = await session.request('epizen_action', {
      operation: 'set_row',
      requestId: 'set-row-ro-1',
      fields: { path: 'Projects/Project 1.md', rev: String(res.rev), set: { 'file.name': 'Hacked' } },
    });
    expect(readonlyErr.code).toBe('invalid');
  });

  it('creates a non-overwriting row with add_row and previews Base view visibility', async () => {
    const { session, texts } = setup('direct');
    const created = await session.request('epizen_action', {
      operation: 'add_row',
      requestId: 'add-row-1',
      fields: {
        title: 'Project 9',
        folder: 'Projects',
        set: { status: 'archived', owner: 'Team 9' },
        base: 'Demo.base',
        view: 'OpenProjects',
      },
    });
    expect(created).toMatchObject({
      status: 'saved',
      path: 'Projects/Project 9.md',
      visible: false,
    });
    expect(texts.get('Projects/Project 9.md')).toContain('status');
    expect(texts.get('Projects/Project 9.md')).toContain('Team 9');

    // Refuses to overwrite existing note
    const collision = await session.request('epizen_action', {
      operation: 'add_row',
      requestId: 'add-row-2',
      fields: { title: 'Project 9', folder: 'Projects' },
    });
    expect(collision.code).toBe('ambiguous');
  });

  it('supports consumed_at in log_media aligned with Part 1 timed ### Activity logs and Finshed spelling', async () => {
    const { session, texts } = setup('direct');

    // Existing book with Finshed spelling + repeat timed read
    const updated = await session.request('epizen_action', {
      operation: 'log_media',
      requestId: 'media-timed-1',
      fields: {
        kind: 'book',
        title: 'Dune',
        path: 'Rating/books/Dune.md',
        consumed_at: '2026-12-12T20:15:00+00:00',
        rating: 95,
        comments: 'Even better on reread.',
      },
    });
    expect(updated).toMatchObject({ status: 'saved', path: 'Rating/books/Dune.md' });
    expect(typeof updated.rev).toBe('string');
    const note = texts.get('Rating/books/Dune.md')!;
    expect(note).toContain('Finshed: 2026-12-12');
    expect(note).toContain('Rating: 95');
    expect(note).toContain('### Activity');
    expect(note).toContain('- Finished [at:: 2026-01-10]');
    expect(note).toContain('- Finished Even better on reread. [at:: 2026-12-12T20:15:00+00:00]');
  });
});
