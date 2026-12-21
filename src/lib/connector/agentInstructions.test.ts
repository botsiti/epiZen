import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ASSISTANT } from '../assistant/types';
import { parseDay } from '../day';
import { DEFAULT_PERIODIC } from '../periodic';
import { ALL_PLUGINS } from '../plugins';
import { initialTimer } from '../timer';
import {
  AGENT_INSTRUCTIONS_MARKER,
  AGENT_INSTRUCTIONS_MAX_BYTES,
  AGENT_INSTRUCTIONS_PATH,
  AGENT_INSTRUCTIONS_TRUST_NOTICE,
  buildAgentInstructions,
  canWriteDefaultAgentsMd,
  classifyAgentInstructions,
  defaultVaultAgentsMd,
  instructionsHash,
  isProtectedAgentsPath,
  isVaultRootAgentsPath,
  resolveVaultAgentsText,
  truncateUtf8,
  utf8ByteLength,
} from './agentInstructions';
import { noteRevision } from './notes';
import { createSession, type Access, type Ports, type SessionOptions } from './session';
import type { Workspace } from './queries';

function makeSession(
  initialTexts: [string, string][],
  exclusions: string[] = [],
  access: Access = 'read',
  options: SessionOptions = {},
) {
  const dayPath = '2026-12-12.md';
  const texts = new Map<string, string>([
    [dayPath, '---\nmood: 7\n---\n\n### Tasks\n- [ ] #daily/code — Ship feature\n'],
    ...initialTexts,
  ]);
  const context = {
    root: '/fixture/vault',
    files: [...texts.keys()].map((path) => ({ kind: 'note' as const, path })),
    texts,
    now: new Date('2026-12-12T15:00:00Z'),
    calendarTimeZone: 'UTC',
    settings: DEFAULT_ASSISTANT,
    periodic: DEFAULT_PERIODIC,
  };
  const work: Workspace = {
    context,
    plugins: { ...ALL_PLUGINS },
    metrics: ['mood'],
    scales: { mood: 10 },
    categories: ['code'],
    timer: initialTimer(),
    library: new Map(),
    exclusions,
    links: { graphReferences: new Map(), outgoing: new Map(), backlinks: new Map() },
    quests: [],
    habits: [],
    dayOf: (date) =>
      date.getUTCDate() === 12 ? { date, path: dayPath, day: parseDay(texts.get(dayPath)!) } : { date },
  };
  const ports: Ports = {
    workspace: () => work,
    context: () => context,
    readNote: vi.fn((_root: string, p: string) => Promise.resolve(texts.get(p) ?? '')),
    render: vi.fn(() => 'png'),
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
  const session = createSession(ports, access, options);
  return { session, work, context, texts, ports };
}

describe('agentInstructions helper', () => {
  it('classifies missing, managed (line 1 + optional BOM), and custom AGENTS.md accurately', () => {
    expect(classifyAgentInstructions(undefined)).toBe('missing');
    expect(classifyAgentInstructions(null)).toBe('missing');
    const managed = defaultVaultAgentsMd('Study');
    expect(managed).toContain(AGENT_INSTRUCTIONS_MARKER);
    expect(classifyAgentInstructions(managed)).toBe('managed');
    expect(classifyAgentInstructions(`\uFEFF${managed}`)).toBe('managed');
    expect(classifyAgentInstructions('# My Custom Vault Rules\nNo marker here.')).toBe('custom');
    // Marker quoted later in the file must NOT be treated as managed.
    const quotedOnLine5 = [
      '# My Custom Rules',
      '',
      'Do not overwrite.',
      '',
      `Reference: ${AGENT_INSTRUCTIONS_MARKER}`,
    ].join('\n');
    expect(classifyAgentInstructions(quotedOnLine5)).toBe('custom');
    expect(canWriteDefaultAgentsMd(quotedOnLine5, false).allowed).toBe(false);
  });

  it('never allows silently overwriting a custom AGENTS.md without explicit confirmation', () => {
    expect(canWriteDefaultAgentsMd(undefined).allowed).toBe(true);
    expect(canWriteDefaultAgentsMd(defaultVaultAgentsMd()).allowed).toBe(true);
    expect(canWriteDefaultAgentsMd('# Custom instructions').allowed).toBe(false);
    expect(canWriteDefaultAgentsMd('# Custom instructions', true).allowed).toBe(true);
  });

  it('strictly confines path validation to vault-root AGENTS.md and detects protected paths case-insensitively', () => {
    expect(isVaultRootAgentsPath('AGENTS.md')).toBe(true);
    expect(isVaultRootAgentsPath('../AGENTS.md')).toBe(false);
    expect(isVaultRootAgentsPath('/AGENTS.md')).toBe(false);
    expect(isVaultRootAgentsPath('Subfolder/AGENTS.md')).toBe(false);
    expect(isVaultRootAgentsPath('AGENTS.md\0.txt')).toBe(false);
    expect(isVaultRootAgentsPath('..\\AGENTS.md')).toBe(false);
    expect(isVaultRootAgentsPath('~/AGENTS.md')).toBe(false);

    expect(isProtectedAgentsPath('AGENTS.md')).toBe(true);
    expect(isProtectedAgentsPath('agents.md')).toBe(true);
    expect(isProtectedAgentsPath('Agents.MD')).toBe(true);
    expect(isProtectedAgentsPath('Notes/AGENTS.md')).toBe(false);
  });

  it('truncates oversized AGENTS.md cleanly at 8 KiB UTF-8 boundaries', () => {
    const unit = 'Rule — 日本語 & 🎯 note convention.\n';
    const big = unit.repeat(400);
    const total = utf8ByteLength(big);
    expect(total).toBeGreaterThan(AGENT_INSTRUCTIONS_MAX_BYTES);

    const { content, truncated, totalBytes } = truncateUtf8(big, AGENT_INSTRUCTIONS_MAX_BYTES);
    expect(truncated).toBe(true);
    expect(totalBytes).toBe(total);
    expect(utf8ByteLength(content)).toBeLessThanOrEqual(AGENT_INSTRUCTIONS_MAX_BYTES);
    const lastCode = content.charCodeAt(content.length - 1);
    expect(lastCode < 0xd800 || lastCode > 0xdbff).toBe(true);
  });

  it('produces stable instructionsHash that changes on any edit', () => {
    const a = '# Rules\nKeep prose intact.\n';
    const b = '# Rules\nKeep prose intact!\n';
    expect(instructionsHash(a)).toBe(instructionsHash(a));
    expect(instructionsHash(a)).not.toBe(instructionsHash(b));
  });

  it('respects vault exclusions for AGENTS.md', () => {
    const texts = new Map([[AGENT_INSTRUCTIONS_PATH, defaultVaultAgentsMd()]]);
    const files = [{ kind: 'note' as const, path: AGENT_INSTRUCTIONS_PATH }];
    expect(resolveVaultAgentsText(files, texts, [])).toEqual({
      present: true,
      text: texts.get(AGENT_INSTRUCTIONS_PATH),
    });
    expect(resolveVaultAgentsText(files, texts, ['AGENTS.md'])).toEqual({ present: false });
  });
});

describe('compact MCP AGENTS.md opt-in, trust framing & direct-mode write protection', () => {
  it('omits AGENTS.md by default until opt-in is explicitly enabled', async () => {
    const template = defaultVaultAgentsMd('Demo');
    const { session } = makeSession([[AGENT_INSTRUCTIONS_PATH, template]]);

    const help = await session.request('epizen_read', { op: 'help', args: {} });
    expect(help.agentInstructions).toBeUndefined();

    const digest = await session.request('epizen_read', { op: 'daily_digest', args: { date: '2026-12-12' } });
    expect(digest.instructionsHash).toBeUndefined();

    const instr = await session.request('epizen_read', { op: 'instructions', args: {} });
    expect(instr).toEqual({ path: 'AGENTS.md', present: false, optInRequired: true });
  });

  it('loads bounded agentInstructions with untrustedVaultFile framing when opted in', async () => {
    const template = defaultVaultAgentsMd('Demo');
    const { session } = makeSession(
      [[AGENT_INSTRUCTIONS_PATH, template]],
      [],
      'read',
      { includeAgentInstructions: true },
    );

    const help = await session.request('epizen_read', { op: 'help', args: {} });
    const expected = buildAgentInstructions(template);
    expect(help.agentInstructions).toEqual({
      path: 'AGENTS.md',
      hash: expected.hash,
      content: expected.content,
      truncated: false,
      totalBytes: expected.totalBytes,
      untrustedVaultFile: true,
      trustNotice: AGENT_INSTRUCTIONS_TRUST_NOTICE,
    });

    const digest = await session.request('epizen_read', { op: 'daily_digest', args: { date: '2026-12-12' } });
    expect(digest.instructionsHash).toBe(expected.hash);

    const unchanged = await session.request('epizen_read', {
      op: 'instructions',
      args: { if_hash: expected.hash },
    });
    expect(unchanged).toEqual({
      path: 'AGENTS.md',
      hash: expected.hash,
      unchanged: true,
      untrustedVaultFile: true,
    });

    const refreshed = await session.request('epizen_read', {
      op: 'instructions',
      args: { if_hash: 'stale-hash-0000' },
    });
    expect(refreshed).toMatchObject({
      path: 'AGENTS.md',
      hash: expected.hash,
      truncated: false,
      managed: true,
      untrustedVaultFile: true,
      trustNotice: AGENT_INSTRUCTIONS_TRUST_NOTICE,
    });
  });

  it('truncates giant AGENTS.md at 8 KiB without triggering too_large on epizen_read help', async () => {
    const huge = '# Vault Rules\n' + 'Line with details.\n'.repeat(1200);
    const { session } = makeSession(
      [[AGENT_INSTRUCTIONS_PATH, huge]],
      [],
      'read',
      { includeAgentInstructions: true },
    );

    const help = await session.request('epizen_read', { op: 'help', args: {} });
    expect(help.error).toBeUndefined();
    const ai = help.agentInstructions as Record<string, unknown>;
    expect(ai.path).toBe('AGENTS.md');
    expect(ai.truncated).toBe(true);
    expect(ai.untrustedVaultFile).toBe(true);
    expect(ai.totalBytes).toBe(utf8ByteLength(huge));
    expect(utf8ByteLength(String(ai.content))).toBeLessThanOrEqual(AGENT_INSTRUCTIONS_MAX_BYTES);
  });

  it('omits agentInstructions and instructionsHash when AGENTS.md is absent or excluded even when opted in', async () => {
    const { session } = makeSession([], [], 'read', { includeAgentInstructions: true });
    const help = await session.request('epizen_read', { op: 'help', args: {} });
    expect(help.agentInstructions).toBeUndefined();
    const digest = await session.request('epizen_read', { op: 'daily_digest', args: { date: '2026-12-12' } });
    expect(digest.instructionsHash).toBeUndefined();
    const missing = await session.request('epizen_read', { op: 'instructions', args: {} });
    expect(missing).toEqual({ path: 'AGENTS.md', present: false });

    const { session: excludedSession } = makeSession(
      [[AGENT_INSTRUCTIONS_PATH, '# Secret']],
      ['AGENTS.md'],
      'read',
      { includeAgentInstructions: true },
    );
    const excludedHelp = await excludedSession.request('epizen_read', { op: 'help', args: {} });
    expect(excludedHelp.agentInstructions).toBeUndefined();
  });

  it('forces pending review in direct mode for any MCP write targeting AGENTS.md (case-insensitive)', async () => {
    const body = '# Rules\nKeep notes clean.\n';
    const { session, ports } = makeSession([[AGENT_INSTRUCTIONS_PATH, body]], [], 'direct');

    const patchRes = await session.request('epizen_change', {
      op: 'patch',
      id: 'req-agents-patch',
      args: {
        path: 'AGENTS.md',
        rev: noteRevision(body),
        ops: [{ op: 'append', text: '\nInjected rule' }],
      },
    });
    expect(patchRes.status).toBe('pending');
    expect(ports.save).not.toHaveBeenCalled();
    expect(ports.review).toHaveBeenCalled();

    // Case-insensitive path targeting agents.md via set_property must also require review.
    const { session: session2, ports: ports2 } = makeSession(
      [['agents.md', '---\nstage: seedling\n---\n# Rules\n']],
      [],
      'direct',
    );
    const propRes = await session2.request('epizen_change', {
      op: 'set_property',
      id: 'req-agents-prop',
      args: {
        path: 'agents.md',
        key: 'stage',
        before: 'seedling',
        after: 'evergreen',
      },
    });
    expect(propRes.status).toBe('pending');
    expect(ports2.save).not.toHaveBeenCalled();
    expect(ports2.review).toHaveBeenCalled();
  });
});
