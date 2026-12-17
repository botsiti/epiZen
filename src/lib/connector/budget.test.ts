import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ASSISTANT } from '../assistant/types';
import { parseDay } from '../day';
import { DEFAULT_PERIODIC } from '../periodic';
import { ALL_PLUGINS } from '../plugins';
import { initialTimer } from '../timer';
import { createSession, type Ports } from './session';
import type { Workspace } from './queries';

/**
 * Freezes baseline v1 read workflow sizes and verifies targeted read & search projection savings.
 */
describe('MCP token-budget read baselines', () => {
  function buildFixture() {
    const deliveryText = `# Plan\n${'Prior project notes. '.repeat(420)}\n## Delivery\nSend a draft on Friday.\n`;
    const texts = new Map<string, string>([
      ['2026-12-12.md', '---\nmood: 6\n---\n\n### Tasks\n- [ ] #daily/code — Test planner [minutes::43]\n- [x] #daily/code — Send brief [minutes::15]\n'],
      ['Other.md', deliveryText],
      ['Private/Hidden.md', 'launch secret'],
    ]);
    for (let i = 1; i <= 8; i++) {
      texts.set(
        `Projects/Project ${i}.md`,
        `---\nstatus: open\nowner: Team ${i}\n---\n# Project ${i}\n${'Brief '.repeat(12)}${'launch scope '.repeat(12)}${'facts '.repeat(20)}\n`,
      );
    }
    const context = {
      root: '/fixture/budget',
      files: [...texts.keys()].map((path) => ({ kind: 'note' as const, path })),
      texts,
      now: new Date(2026, 11, 12, 15),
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
      search: vi.fn(),
      open: vi.fn(),
      control: vi.fn(),
      review: vi.fn(),
      save: vi.fn().mockResolvedValue({}),
      lookupMedia: vi.fn(),
      listCalendars: vi.fn(),
      listEvents: vi.fn(),
    };
    return createSession(ports, 'direct');
  }

  it('cuts Workflow C (Delivery section read) by >90% compared to paging read_note', async () => {
    const session = buildFixture();
    // Baseline v1: page read_note until Delivery is reached
    let offset: number | undefined = 0;
    let v1Chars = 0;
    while (offset !== undefined) {
      const reply = await session.request('epizen_query', { operation: 'read_note', fields: { path: 'Other.md', offset } });
      v1Chars += JSON.stringify(reply).length;
      offset = typeof reply.next === 'number' ? reply.next : undefined;
    }

    // New targeted section read
    const sectionReply = await session.request('epizen_query', {
      operation: 'note',
      fields: { path: 'Other.md', section: 'Delivery' },
    });
    const v2Chars = JSON.stringify(sectionReply).length;

    expect(v1Chars).toBeGreaterThan(8000);
    expect(v2Chars).toBeLessThan(200);
    expect(sectionReply).toMatchObject({ path: 'Other.md', line: 4, text: 'Send a draft on Friday.' });
    expect(v2Chars / v1Chars).toBeLessThan(0.05);
  });

  it('cuts Workflow F (keyword paths) by >75% with path-only projection', async () => {
    const session = buildFixture();
    const v1Reply = await session.request('epizen_query', { operation: 'find', fields: { query: 'launch' } });
    const v2Reply = await session.request('epizen_query', { operation: 'find', fields: { query: 'launch', fields: ['path'] } });

    const v1Chars = JSON.stringify(v1Reply).length;
    const v2Chars = JSON.stringify(v2Reply).length;

    expect(v1Chars).toBeGreaterThan(1200);
    expect(v2Chars).toBeLessThan(250);
    expect(v2Reply).toMatchObject({ total: 8, next: 6 });
    expect(v2Reply.paths).toHaveLength(6);
    expect(v2Chars / v1Chars).toBeLessThan(0.25);
  });
});
