import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ASSISTANT } from '../assistant/types';
import { parseDay } from '../day';
import { DEFAULT_PERIODIC } from '../periodic';
import { ALL_PLUGINS } from '../plugins';
import { initialTimer } from '../timer';
import { noteRevision, parseNoteOutline, readNoteTarget, sliceUnicode } from './notes';
import { formatOperationHelp, OPERATIONS } from './registry';
import { createSession, type Access, type Ports } from './session';
import type { Workspace } from './queries';

const SAMPLE = [
  '---',
  'status: open',
  'owner: Team 1',
  '---',
  '# Plan',
  '```md',
  '## Fake heading in code',
  '```',
  '<!--',
  '## Fake heading in html comment',
  '-->',
  '%%',
  '## Fake heading in obsidian comment',
  '%%',
  '## Scope',
  'Keep it lean. ^scope-1',
  '### Notes',
  'Alpha notes.',
  '## Delivery',
  'Send a draft on Friday. ^deliv-1',
  '### Notes',
  'Beta notes.',
  '',
].join('\n');

describe('noteRevision and parseNoteOutline', () => {
  it('produces deterministic 16-char revisions that change on any single-character edit', () => {
    const r1 = noteRevision(SAMPLE);
    const r2 = noteRevision(SAMPLE);
    const r3 = noteRevision(SAMPLE.replace('Friday', 'Monday'));
    expect(r1).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(r1).toBe(r2);
    expect(r1).not.toBe(r3);
  });

  it('ignores headings inside frontmatter, code fences, and comments', () => {
    const outline = parseNoteOutline(SAMPLE);
    expect(outline.props).toEqual(['status', 'owner']);
    expect(outline.summary).toEqual({ status: 'open', owner: 'Team 1' });
    expect(outline.headings.map((h) => [h.level, h.h, h.lines])).toEqual([
      [1, 'Plan', [5, 22]],
      [2, 'Scope', [15, 18]],
      [3, 'Notes', [17, 18]],
      [2, 'Delivery', [19, 22]],
      [3, 'Notes', [21, 22]],
    ]);
    expect(outline.blocks.map((b) => [b.id, b.line])).toEqual([
      ['scope-1', 16],
      ['deliv-1', 20],
    ]);
  });

  it('never splits UTF-16 surrogate pairs when slicing', () => {
    const emoji = 'Hi 🚀🌟 end';
    const { slice, nextOffset } = sliceUnicode(emoji, 0, 4);
    expect(slice).toBe('Hi ');
    expect(nextOffset).toBe(3);
    expect(sliceUnicode(emoji, nextOffset!, 2).slice).toBe('🚀');
  });
});

describe('readNoteTarget', () => {
  it('defaults to outline, supports targeted reads, disambiguation, and if_rev', () => {
    const outline = readNoteTarget('Plan.md', SAMPLE, {});
    expect(outline.rev).toBe(noteRevision(SAMPLE));
    expect((outline.headings as Array<{ h: string }>).map((h) => h.h)).toEqual([
      'Plan', 'Scope', 'Notes', 'Delivery', 'Notes',
    ]);

    // if_rev short-circuit
    expect(readNoteTarget('Plan.md', SAMPLE, { if_rev: String(outline.rev) })).toEqual({
      path: 'Plan.md',
      rev: outline.rev,
      unchanged: true,
    });

    // Unique section title
    const delivery = readNoteTarget('Plan.md', SAMPLE, { section: 'Delivery' });
    expect(delivery).toMatchObject({
      path: 'Plan.md',
      rev: outline.rev,
      line: 20,
      text: 'Send a draft on Friday. ^deliv-1\n### Notes\nBeta notes.',
    });

    // Duplicate heading rejects ambiguously, breadcrumb resolves cleanly
    expect(() => readNoteTarget('Plan.md', SAMPLE, { section: 'Notes' })).toThrow(/Multiple headings/);
    const betaNotes = readNoteTarget('Plan.md', SAMPLE, { section: 'Plan > Delivery > Notes' });
    expect(betaNotes).toMatchObject({ line: 22, text: 'Beta notes.' });

    // Transient revision-bound anchor works and rejects stale revision
    const anchor = (outline.headings as Array<{ id: string }>)[2]!.id;
    expect(readNoteTarget('Plan.md', SAMPLE, { section: anchor })).toMatchObject({ line: 18, text: 'Alpha notes.' });
    expect(() => readNoteTarget('Plan.md', SAMPLE, { section: 's3-AAAAAA' })).toThrow(/revision/);

    // line_range and block_id
    expect(readNoteTarget('Plan.md', SAMPLE, { line_range: [19, 20] })).toMatchObject({
      line: 19,
      endLine: 20,
      text: '## Delivery\nSend a draft on Friday. ^deliv-1',
    });
    expect(readNoteTarget('Plan.md', SAMPLE, { block_id: '^scope-1' })).toMatchObject({
      line: 16,
      text: 'Keep it lean. ^scope-1',
    });

    // Rejects combining selectors
    expect(() => readNoteTarget('Plan.md', SAMPLE, { section: 'Delivery', line_range: [1, 2] })).toThrow(/at most one/);
  });
});

describe('session integration for note reads, search projections, concise help, and dirty protection', () => {
  function setup(access: Access = 'direct') {
    const texts = new Map([
      ['2026-12-12.md', '---\nmood: 6\n---\n\n### Tasks\n- [ ] #daily/code — Test planner [minutes::43]\n'],
      ['Plan.md', SAMPLE],
      ['Projects/Project 1.md', '---\nstatus: open\n---\n# Project 1\nLaunch scope notes.\n'],
      ['Projects/Project 2.md', '---\nstatus: open\n---\n# Project 2\nLaunch scope notes.\n'],
      ['Private/Hidden.md', 'Launch secret'],
    ]);
    const context = {
      root: '/fixture/demo',
      files: [...texts.keys()].map((path) => ({ kind: 'note' as const, path })),
      texts,
      now: new Date(2026, 11, 13, 15),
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
      dayOf: (date) => date.getDate() === 12 ? { date, path: '2026-12-12.md', day: parseDay(texts.get('2026-12-12.md')!) } : { date },
    };
    const ports: Ports = {
      workspace: () => work,
      context: () => context,
      readNote: vi.fn((_root: string, p: string) => Promise.resolve(texts.get(p) ?? '')),
      render: vi.fn(() => 'encoded-png'),
      readBase: vi.fn(),
      file: vi.fn(),
      search: vi.fn().mockResolvedValue({
        skipped: 0,
        matches: [
          { path: 'Projects/Project 1.md', snippet: 'Launch scope notes.' },
          { path: 'Projects/Project 2.md', snippet: 'Launch scope notes.' },
        ],
      }),
      open: vi.fn(),
      control: vi.fn(),
      review: vi.fn(),
      save: vi.fn().mockResolvedValue({}),
      lookupMedia: vi.fn(),
      listCalendars: vi.fn(),
      listEvents: vi.fn(),
    };
    const session = createSession(ports, access);
    return { session, work, ports, texts };
  }

  it('supports path-only and field-projected find and search while preserving v1 default output', async () => {
    const { session } = setup('read');
    const v1Find = await session.request('epizen_query', { operation: 'find', fields: { query: 'launch' } });
    expect(v1Find.results).toHaveLength(2);
    expect(v1Find.paths).toBeUndefined();

    const pathOnlyFind = await session.request('epizen_query', { operation: 'find', fields: { query: 'launch', fields: ['path'] } });
    expect(pathOnlyFind).toEqual({
      total: 2,
      paths: ['Projects/Project 1.md', 'Projects/Project 2.md'],
    });

    const projectedFind = await session.request('epizen_query', { operation: 'find', fields: { query: 'launch', fields: ['path', 'line', 'rev'] } });
    expect((projectedFind.results as Array<Record<string, unknown>>)[0]).toMatchObject({
      path: 'Projects/Project 1.md',
      line: 5,
      rev: noteRevision('---\nstatus: open\n---\n# Project 1\nLaunch scope notes.\n'),
    });

    const pathOnlySearch = await session.request('epizen_query', { operation: 'search', fields: { query: 'launch', fields: ['path'] } });
    expect(pathOnlySearch).toEqual({
      skipped: undefined,
      total: 2,
      paths: ['Projects/Project 1.md', 'Projects/Project 2.md'],
    });
  });

  it('serves revision-bound note reads and blocks excluded paths with typed denied code', async () => {
    const { session } = setup('read');
    const outline = await session.request('epizen_query', { operation: 'note', fields: { path: 'Plan.md' } });
    expect(outline.rev).toBe(noteRevision(SAMPLE));
    const denied = await session.request('epizen_query', { operation: 'note', fields: { path: 'Private/Hidden.md' } });
    expect(denied.code).toBe('denied');
    expect(denied.error).toBeTruthy();
  });

  it('protects dirty background tabs and inline drafts from agent writes with typed editing code', async () => {
    const { session, work, ports } = setup('direct');
    work.isPathDirty = (path) => path === '2026-12-12.md';
    const failed = await session.request('epizen_action', {
      operation: 'set_property',
      requestId: 'dirty-check-1',
      fields: { path: '2026-12-12.md', key: 'mood', before: 6, after: 8 },
    });
    expect(failed.code).toBe('editing');
    expect(failed.retry).toBe('finish_edit');
    expect(failed.path).toBe('2026-12-12.md');
    expect(ports.save).not.toHaveBeenCalled();
  });

  it('keeps concise per-operation help within 400 wire chars across every registered operation', async () => {
    const { session } = setup('read');
    for (const op of Object.keys(OPERATIONS)) {
      const compact = formatOperationHelp(op);
      expect(compact).toBeDefined();
      expect(JSON.stringify(compact).length).toBeLessThanOrEqual(400);
    }
    const reply = await session.request('epizen_context', { operation: 'note', format: 'compact' });
    expect(reply).toMatchObject({ op: 'note', scope: 'read' });
    expect(JSON.stringify(reply).length).toBeLessThanOrEqual(400);
  });
});
