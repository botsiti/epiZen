import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_ASSISTANT } from '../assistant/types';
import { parseDay } from '../day';
import { DEFAULT_PERIODIC } from '../periodic';
import { ALL_PLUGINS } from '../plugins';
import { initialTimer } from '../timer';
import { createSession, type Access, type Ports, type SessionOptions } from './session';
import type { Workspace } from './queries';

function setup(access: Access, options?: SessionOptions) {
  const texts = new Map([
    ['2026-12-12.md', '---\nmood: 6\n---\n\n### Tasks\n- [ ] #daily/code — Test planner [minutes::43]\n'],
    ['Plan.md', '# Plan\nHello.\n'],
  ]);
  const context = {
    root: '/fixture/live',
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
    control: vi.fn().mockResolvedValue(undefined),
    app: vi.fn().mockResolvedValue(undefined),
    review: vi.fn(),
    save: vi.fn().mockResolvedValue({}),
    lookupMedia: vi.fn(),
    listCalendars: vi.fn(),
    listEvents: vi.fn(),
  };
  const session = createSession(ports, access, options);
  return { session, ports, work };
}

describe('independent live control grants and compact profile handshake', () => {
  it('completes positive epizen_profile handshake and rejects unsupported profiles', async () => {
    const { session } = setup('read', { liveControl: false });
    expect(await session.request('epizen_profile', { profile: 'compact', version: 2 })).toEqual({
      ok: true,
      profile: 'compact',
      version: 2,
    });
    expect((await session.request('epizen_profile', { profile: 'compact', version: 1 })).code).toBe('invalid');
  });

  it('keeps live control off when a direct session omits the grant', async () => {
    const { session, ports } = setup('direct');
    const result = await session.request('epizen_app', { op: 'open', id: 'default-off', args: { target: 'home' } });
    expect(result.code).toBe('denied');
    expect(ports.app).not.toHaveBeenCalled();
  });

  it('denies live app control when liveControl is false even in direct write mode', async () => {
    const { session, ports } = setup('direct', { liveControl: false });
    const appRes = await session.request('epizen_app', {
      op: 'open',
      id: 'live-deny-1',
      args: { target: 'library' },
    });
    expect(appRes.code).toBe('denied');
    expect(ports.app).not.toHaveBeenCalled();

    const navRes = await session.request('epizen_action', {
      operation: 'navigate',
      requestId: 'live-deny-2',
      fields: { plugin: 'library' },
    });
    expect(navRes.code).toBe('denied');

    // Vault writes still work in direct mode
    const writeRes = await session.request('epizen_change', {
      op: 'capture_to_daily',
      id: 'write-ok-1',
      args: { text: 'Captured while live control is off' },
    });
    expect(writeRes).toMatchObject({ id: 'write-ok-1', status: 'saved' });
    expect(ports.save).toHaveBeenCalledOnce();
  });

  it('allows scoped live app control in read-only mode when liveControl is explicitly enabled, while still blocking writes', async () => {
    const { session, ports } = setup('read', { liveControl: true });
    const openRes = await session.request('epizen_app', {
      op: 'open',
      id: 'live-open-1',
      args: { target: 'library', tab: 'album' },
    });
    expect(openRes).toEqual({ id: 'live-open-1', status: 'completed' });
    expect(ports.app).toHaveBeenCalledWith({ kind: 'open', target: 'library', tab: 'album', create: false });

    const captureUi = await session.request('epizen_app', {
      op: 'show_capture',
      id: 'live-cap-1',
      args: { title: 'Draft only', url: 'https://example.org/a' },
    });
    expect(captureUi).toEqual({ id: 'live-cap-1', status: 'completed' });
    expect(ports.save).not.toHaveBeenCalled();

    // Cannot smuggle a vault write through epizen_app or epizen_change in read mode
    const smuggled = await session.request('epizen_app', {
      op: 'capture_to_daily',
      id: 'smuggle-1',
      args: { text: 'Nope' },
    });
    expect(smuggled.code).toBe('invalid');

    const deniedWrite = await session.request('epizen_change', {
      op: 'capture_to_daily',
      id: 'denied-write-1',
      args: { text: 'Nope' },
    });
    expect(deniedWrite.code).toBe('denied');
    const timer = await session.request('epizen_app', { op: 'focus', id: 'timer-stop-1', args: { command: 'stop' } });
    expect(timer.code).toBe('denied');
    expect(ports.app).toHaveBeenCalledTimes(2);
  });

  it('queues live app intents for review when access is review and liveControl is enabled', async () => {
    const { session, ports } = setup('review', { liveControl: true });
    const pending = await session.request('epizen_app', {
      op: 'focus_search',
      id: 'review-live-1',
      args: { query: 'tag:project' },
    });
    expect(pending).toMatchObject({ id: 'review-live-1', status: 'pending' });
    expect(ports.app).not.toHaveBeenCalled();

    const applied = await session.resolve('review-live-1', true);
    expect(applied).toEqual({ id: 'review-live-1', status: 'completed' });
    expect(ports.app).toHaveBeenCalledWith({ kind: 'focus_search', query: 'tag:project' });
  });
});
