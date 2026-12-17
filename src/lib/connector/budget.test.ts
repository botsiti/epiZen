import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ASSISTANT } from '../assistant/types';
import { parseDay } from '../day';
import type { MediaEntry, MediaKind } from '../library';
import { DEFAULT_PERIODIC } from '../periodic';
import { ALL_PLUGINS } from '../plugins';
import { initialTimer } from '../timer';
import { createSession, type Ports } from './session';
import type { Workspace } from './queries';

const ADAPTER_PATH = resolve('plugins/epizen/epizen.py');

const BASE_YAML = [
  'views:',
  '  - type: table',
  '    name: Projects',
  '    filters:',
  '      and:',
  '        - file.inFolder("Projects")',
  '    order: [file.name, status, owner]',
].join('\n');

function rpcExchangeChars(id: number, name: string, args: Record<string, unknown>, result: Record<string, unknown>): number {
  const req = JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } });
  const res = JSON.stringify({
    jsonrpc: '2.0',
    id,
    result: { content: [{ type: 'text', text: JSON.stringify(result) }], isError: 'error' in result },
  });
  return req.length + res.length;
}

function queryAdapterToolsList(extraArgs: string[] = []): string {
  const input = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) + '\n';
  return execFileSync('python3', ['-I', ADAPTER_PATH, ...extraArgs], {
    input,
    encoding: 'utf8',
  }).trim();
}

function buildBenchmarkFixture() {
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
  const deliveryText = `# Plan\n${'Prior project notes. '.repeat(420)}\n## Delivery\nSend a draft on Friday.\n`;

  const texts = new Map<string, string>([
    [dayPath, dayText],
    ['Other.md', deliveryText],
    ['Private/Hidden.md', 'launch secret'],
  ]);
  for (let i = 1; i <= 8; i++) {
    texts.set(
      `Projects/Project ${i}.md`,
      `---\nstatus: open\nowner: Team ${i}\n---\n# Project ${i}\n${'Brief '.repeat(12)}${'launch scope '.repeat(12)}${'facts '.repeat(20)}\n`,
    );
  }

  const albums: MediaEntry[] = Array.from({ length: 24 }, (_, idx) => {
    const n = idx + 1;
    const date = n === 4 ? '2026-12-12' : n === 22 ? '2026-12-09' : '2026-11-02';
    return {
      path: `Rating/music/Album ${n}.md`,
      kind: 'album',
      title: `Album ${n}`,
      maker: `Artist ${n}`,
      date,
      rating: 80,
      genres: [],
      tracks: [],
    };
  });

  const context = {
    root: '/fixture/budget',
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
    library: new Map<MediaKind, MediaEntry[]>([['album', albums]]),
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
    control: vi.fn().mockResolvedValue(undefined),
    app: vi.fn().mockResolvedValue(undefined),
    review: vi.fn(),
    save: vi.fn().mockResolvedValue({}),
    lookupMedia: vi.fn(),
    listCalendars: vi.fn(),
    listEvents: vi.fn(),
  };
  return createSession(ports, 'direct', { liveControl: true });
}

describe('MCP token-budget baselines and compact profile benchmarks (Workflows A–H)', () => {
  it('cuts cold tools/list schema overhead by >=50% with --profile compact while freezing v1 <=3,000 chars', () => {
    const v1List = queryAdapterToolsList();
    const compactList = queryAdapterToolsList(['--profile', 'compact']);

    const v1Parsed = JSON.parse(v1List) as { result: { tools: Array<{ name: string }> } };
    const compactParsed = JSON.parse(compactList) as { result: { tools: Array<{ name: string }> } };

    expect(v1Parsed.result.tools.map((t) => t.name)).toEqual([
      'epizen_context', 'epizen_query', 'epizen_week', 'epizen_log_media', 'epizen_action',
    ]);
    expect(compactParsed.result.tools.map((t) => t.name)).toEqual([
      'epizen_read', 'epizen_change', 'epizen_app',
    ]);

    expect(v1List.length).toBeLessThanOrEqual(3000);
    expect(compactList.length).toBeLessThanOrEqual(1400);
    const reduction = 1 - compactList.length / v1List.length;
    expect(reduction).toBeGreaterThanOrEqual(0.5);
  });

  it('meets every per-workflow wire budget and achieves >=65% aggregate cold savings across Workflows A–H', async () => {
    const v1ListChars = queryAdapterToolsList().length;
    const compactListChars = queryAdapterToolsList(['--profile', 'compact']).length;

    const v1 = buildBenchmarkFixture();
    const compact = buildBenchmarkFixture();

    // Workflow A: Today and activity
    let v1A = 0;
    v1A += rpcExchangeChars(1, 'epizen_query', { operation: 'day', fields: {} }, await v1.request('epizen_query', { operation: 'day', fields: {} }));
    v1A += rpcExchangeChars(2, 'epizen_query', { operation: 'read_note', fields: { path: '2026-12-12.md' } }, await v1.request('epizen_query', { operation: 'read_note', fields: { path: '2026-12-12.md' } }));
    v1A += rpcExchangeChars(3, 'epizen_query', { operation: 'library', fields: { offset: 0, limit: 20 } }, await v1.request('epizen_query', { operation: 'library', fields: { offset: 0, limit: 20 } }));
    v1A += rpcExchangeChars(4, 'epizen_query', { operation: 'library', fields: { offset: 20, limit: 20 } }, await v1.request('epizen_query', { operation: 'library', fields: { offset: 20, limit: 20 } }));

    const compARes = await compact.request('epizen_read', { op: 'daily_digest', args: {} });
    const compA = rpcExchangeChars(1, 'epizen_read', { op: 'daily_digest', args: {} }, compARes);
    expect(compA).toBeLessThanOrEqual(600);

    // Workflow B: Capture link to today
    let v1B = 0;
    v1B += rpcExchangeChars(1, 'epizen_query', { operation: 'read_note', fields: { path: '2026-12-12.md' } }, await v1.request('epizen_query', { operation: 'read_note', fields: { path: '2026-12-12.md' } }));
    v1B += rpcExchangeChars(2, 'epizen_action', { operation: 'append_note', requestId: 'request-B1', fields: { path: '2026-12-12.md', text: '- 15:00 [Plan](https://example.org/p)' } }, await v1.request('epizen_action', { operation: 'append_note', requestId: 'request-B1', fields: { path: '2026-12-12.md', text: '- 15:00 [Plan](https://example.org/p)' } }));

    const compBArgs = { op: 'capture_to_daily', id: 'request-B2', args: { title: 'Plan', url: 'https://example.org/p' } };
    const compB = rpcExchangeChars(1, 'epizen_change', compBArgs, await compact.request('epizen_change', compBArgs));
    expect(compB).toBeLessThanOrEqual(500);

    // Workflow C: Read and edit Delivery section
    let v1C = 0;
    let offset: number | undefined = 0;
    let step = 1;
    while (offset !== undefined) {
      const r = await v1.request('epizen_query', { operation: 'read_note', fields: { path: 'Other.md', offset } });
      v1C += rpcExchangeChars(step++, 'epizen_query', { operation: 'read_note', fields: { path: 'Other.md', offset } }, r);
      offset = typeof r.next === 'number' ? r.next : undefined;
    }
    const v1EditArgs = { operation: 'edit_note', requestId: 'request-C1', fields: { path: 'Other.md', before: 'Send a draft on Friday.', after: 'Send a draft on Monday.' } };
    v1C += rpcExchangeChars(step, 'epizen_action', v1EditArgs, await v1.request('epizen_action', v1EditArgs));

    const compCReadArgs = { op: 'note', args: { path: 'Other.md', section: 'Delivery' } };
    const compCRead = await compact.request('epizen_read', compCReadArgs);
    const compCEditArgs = { op: 'patch', id: 'request-C2', args: { path: 'Other.md', rev: String(compCRead.rev), section: 'Delivery', replace_text: ['Friday', 'Monday'] } };
    const compCEdit = await compact.request('epizen_change', compCEditArgs);
    const compC = rpcExchangeChars(1, 'epizen_read', compCReadArgs, compCRead) + rpcExchangeChars(2, 'epizen_change', compCEditArgs, compCEdit);
    expect(compC).toBeLessThanOrEqual(950);

    // Workflow D: Base query + status update
    let v1D = 0;
    v1D += rpcExchangeChars(1, 'epizen_query', { operation: 'base', fields: { path: 'Demo.base', view: 'Projects' } }, await v1.request('epizen_query', { operation: 'base', fields: { path: 'Demo.base', view: 'Projects' } }));
    const v1PropArgs = { operation: 'set_property', requestId: 'request-D1', fields: { path: 'Projects/Project 1.md', key: 'status', before: 'open', after: 'done' } };
    v1D += rpcExchangeChars(2, 'epizen_action', v1PropArgs, await v1.request('epizen_action', v1PropArgs));

    const compDReadArgs = { op: 'base', args: { path: 'Demo.base', view: 'Projects', fields: ['status'], filter: { name: 'Project 1' } } };
    const compDRead = await compact.request('epizen_read', compDReadArgs);
    const rowRev = String((compDRead.rows as unknown[][])[0]![2]);
    const compDEditArgs = { op: 'set_row', id: 'request-D2', args: { path: 'Projects/Project 1.md', rev: rowRev, set: { status: 'done' } } };
    const compDEdit = await compact.request('epizen_change', compDEditArgs);
    const compD = rpcExchangeChars(1, 'epizen_read', compDReadArgs, compDRead) + rpcExchangeChars(2, 'epizen_change', compDEditArgs, compDEdit);
    expect(compD).toBeLessThanOrEqual(1000);

    // Workflow E: This week's media
    let v1E = 0;
    v1E += rpcExchangeChars(1, 'epizen_query', { operation: 'library', fields: { offset: 0, limit: 20 } }, await v1.request('epizen_query', { operation: 'library', fields: { offset: 0, limit: 20 } }));
    v1E += rpcExchangeChars(2, 'epizen_query', { operation: 'library', fields: { offset: 20, limit: 20 } }, await v1.request('epizen_query', { operation: 'library', fields: { offset: 20, limit: 20 } }));

    const compEArgs = { op: 'library', args: { from: '2026-12-07', through: '2026-12-12', fields: ['kind', 'title', 'date'] } };
    const compE = rpcExchangeChars(1, 'epizen_read', compEArgs, await compact.request('epizen_read', compEArgs));
    expect(compE).toBeLessThanOrEqual(550);

    // Workflow F: Keyword paths
    const v1F = rpcExchangeChars(1, 'epizen_query', { operation: 'find', fields: { query: 'launch' } }, await v1.request('epizen_query', { operation: 'find', fields: { query: 'launch' } }));
    const compFArgs = { op: 'find', args: { query: 'launch', fields: ['path'] } };
    const compF = rpcExchangeChars(1, 'epizen_read', compFArgs, await compact.request('epizen_read', compFArgs));
    expect(compF).toBeLessThanOrEqual(550);

    // Workflow G: Open Library
    const v1GArgs = { operation: 'navigate', requestId: 'request-G1', fields: { plugin: 'library' } };
    const v1G = rpcExchangeChars(1, 'epizen_action', v1GArgs, await v1.request('epizen_action', v1GArgs));
    const compGArgs = { op: 'open', id: 'request-G2', args: { target: 'library' } };
    const compG = rpcExchangeChars(1, 'epizen_app', compGArgs, await compact.request('epizen_app', compGArgs));
    expect(compG).toBeLessThanOrEqual(350);

    // Workflow H: Log album
    const v1HArgs = { requestId: 'request-H1', kind: 'album', title: 'Glasshouse Weather', maker: 'Demo artist', rating: 70, date: 'yesterday' };
    const v1H = rpcExchangeChars(1, 'epizen_log_media', v1HArgs, await v1.request('epizen_log_media', v1HArgs));
    const compHArgs = { op: 'log_media', id: 'request-H2', args: { kind: 'album', title: 'Glasshouse Weather', maker: 'Demo artist', rating: 70, date: 'yesterday' } };
    const compH = rpcExchangeChars(1, 'epizen_change', compHArgs, await compact.request('epizen_change', compHArgs));
    expect(compH).toBeLessThanOrEqual(500);

    const v1WarmTotal = v1A + v1B + v1C + v1D + v1E + v1F + v1G + v1H;
    const compWarmTotal = compA + compB + compC + compD + compE + compF + compG + compH;
    const v1ColdTotal = v1WarmTotal + 8 * v1ListChars;
    const compColdTotal = compWarmTotal + 8 * compactListChars;
    const coldSaving = 1 - compColdTotal / v1ColdTotal;

    expect(coldSaving).toBeGreaterThanOrEqual(0.65);
  });
});
