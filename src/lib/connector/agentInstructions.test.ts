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
  buildAgentInstructions,
  canWriteDefaultAgentsMd,
  classifyAgentInstructions,
  defaultVaultAgentsMd,
  instructionsHash,
  isVaultRootAgentsPath,
  resolveVaultAgentsText,
  truncateUtf8,
  utf8ByteLength,
} from './agentInstructions';
import { createSession, type Ports } from './session';
import type { Workspace } from './queries';

function makeSession(initialTexts: [string, string][], exclusions: string[] = []) {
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
  const session = createSession(ports, 'read');
  return { session, work, context, texts, ports };
}

describe('agentInstructions helper', () => {
  it('classifies missing, managed, and custom AGENTS.md accurately', () => {
    expect(classifyAgentInstructions(undefined)).toBe('missing');
    expect(classifyAgentInstructions(null)).toBe('missing');
    const managed = defaultVaultAgentsMd('Studio');
    expect(managed).toContain(AGENT_INSTRUCTIONS_MARKER);
    expect(managed).toContain('### Captures');
    expect(managed).toContain('Rating/');
    expect(managed).toContain('seedling');
    expect(classifyAgentInstructions(managed)).toBe('managed');
    expect(classifyAgentInstructions('# Custom Vault Rules\nDo not touch drafts.\n')).toBe('custom');
  });

  it('never allows silently overwriting a custom AGENTS.md without explicit confirmation', () => {
    const custom = '# My personal vault rules\n';
    expect(canWriteDefaultAgentsMd(undefined)).toEqual({ allowed: true, status: 'missing' });
    expect(canWriteDefaultAgentsMd(defaultVaultAgentsMd())).toEqual({ allowed: true, status: 'managed' });
    expect(canWriteDefaultAgentsMd(custom, false)).toMatchObject({ allowed: false, status: 'custom' });
    expect(canWriteDefaultAgentsMd(custom, true)).toEqual({ allowed: true, status: 'custom' });
  });

  it('strictly confines path validation to vault-root AGENTS.md', () => {
    expect(isVaultRootAgentsPath('AGENTS.md')).toBe(true);
    expect(isVaultRootAgentsPath('../AGENTS.md')).toBe(false);
    expect(isVaultRootAgentsPath('/AGENTS.md')).toBe(false);
    expect(isVaultRootAgentsPath('Subfolder/AGENTS.md')).toBe(false);
    expect(isVaultRootAgentsPath('AGENTS.md\0.txt')).toBe(false);
    expect(isVaultRootAgentsPath('..\\AGENTS.md')).toBe(false);
    expect(isVaultRootAgentsPath('~/AGENTS.md')).toBe(false);
  });

  it('truncates oversized AGENTS.md cleanly at 8 KiB UTF-8 boundaries', () => {
    // 3-byte UTF-8 characters (em-dash / CJK) + emoji (4-byte surrogate pair)
    const big = '—'.repeat(3000) + '🌿'.repeat(500);
    const total = utf8ByteLength(big);
    expect(total).toBeGreaterThan(AGENT_INSTRUCTIONS_MAX_BYTES);

    const { content, truncated, totalBytes } = truncateUtf8(big, AGENT_INSTRUCTIONS_MAX_BYTES);
    expect(truncated).toBe(true);
    expect(totalBytes).toBe(total);
    expect(utf8ByteLength(content)).toBeLessThanOrEqual(AGENT_INSTRUCTIONS_MAX_BYTES);
    // Must not end with an unpaired surrogate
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

describe('compact MCP AGENTS.md auto-load & instructionsHash', () => {
  it('auto-loads bounded agentInstructions on epizen_read help and exposes instructionsHash on daily_digest', async () => {
    const template = defaultVaultAgentsMd('Demo');
    const { session } = makeSession([[AGENT_INSTRUCTIONS_PATH, template]]);

    const help = await session.request('epizen_read', { op: 'help', args: {} });
    const expected = buildAgentInstructions(template);
    expect(help.agentInstructions).toEqual({
      path: 'AGENTS.md',
      hash: expected.hash,
      content: expected.content,
      truncated: false,
      totalBytes: expected.totalBytes,
    });

    const digest = await session.request('epizen_read', { op: 'daily_digest', args: { date: '2026-12-12' } });
    expect(digest.instructionsHash).toBe(expected.hash);

    // Explicit instructions op with matching if_hash short-circuits
    const unchanged = await session.request('epizen_read', {
      op: 'instructions',
      args: { if_hash: expected.hash },
    });
    expect(unchanged).toEqual({ path: 'AGENTS.md', hash: expected.hash, unchanged: true });

    // Explicit instructions op with stale hash returns full bounded payload
    const refreshed = await session.request('epizen_read', {
      op: 'instructions',
      args: { if_hash: 'stale-hash-0000' },
    });
    expect(refreshed).toMatchObject({
      path: 'AGENTS.md',
      hash: expected.hash,
      truncated: false,
      managed: true,
    });
  });

  it('truncates giant AGENTS.md at 8 KiB without triggering too_large on epizen_read help', async () => {
    const huge = '# Vault Rules\n' + 'Line with details.\n'.repeat(1200);
    const { session } = makeSession([[AGENT_INSTRUCTIONS_PATH, huge]]);

    const help = await session.request('epizen_read', { op: 'help', args: {} });
    expect(help.error).toBeUndefined();
    const ai = help.agentInstructions as Record<string, unknown>;
    expect(ai.path).toBe('AGENTS.md');
    expect(ai.truncated).toBe(true);
    expect(ai.totalBytes).toBe(utf8ByteLength(huge));
    expect(utf8ByteLength(String(ai.content))).toBeLessThanOrEqual(AGENT_INSTRUCTIONS_MAX_BYTES);
  });

  it('omits agentInstructions and instructionsHash when AGENTS.md is absent or excluded', async () => {
    const { session } = makeSession([]);
    const help = await session.request('epizen_read', { op: 'help', args: {} });
    expect(help.agentInstructions).toBeUndefined();
    const digest = await session.request('epizen_read', { op: 'daily_digest', args: { date: '2026-12-12' } });
    expect(digest.instructionsHash).toBeUndefined();
    const missing = await session.request('epizen_read', { op: 'instructions', args: {} });
    expect(missing).toEqual({ path: 'AGENTS.md', present: false });

    const { session: excludedSession } = makeSession([[AGENT_INSTRUCTIONS_PATH, '# Secret']], ['AGENTS.md']);
    const excludedHelp = await excludedSession.request('epizen_read', { op: 'help', args: {} });
    expect(excludedHelp.agentInstructions).toBeUndefined();
  });
});
