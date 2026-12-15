import { afterEach, expect, it, vi } from 'vitest';
import { openMainWindow, readNote } from '../../lib/api';
import { initialTimer } from '../../lib/timer';
import { deckNotes } from './notes';
import type { DeckHost } from './ports';

vi.mock('../../lib/api', () => ({ readNote: vi.fn(), openMainWindow: vi.fn() }));
afterEach(() => { vi.clearAllMocks(); vi.useRealTimers(); });

function fixture() {
  const source = Array.from({ length: 7 }, (_, i) => '- [ ] Task ' + i).join('\n');
  vi.mocked(readNote).mockResolvedValue(source);
  const notes = {
    hidden: [], known: new Map([['day', source], ['week', source]]),
    validate: vi.fn(), refresh: vi.fn(), color: () => '#ddd', saved: vi.fn(), open: vi.fn(),
    path: vi.fn((period: string): string | undefined => period),
  };
  const host = { root: 'demo', enabled: true, notes, timer: { state: initialTimer() } } as unknown as DeckHost;
  return { notes, host, deck: deckNotes(() => host) };
}

it('paginates, rolls the day and never exposes vault data beyond the displayed fields', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 10, 12, 23, 59));
  const { deck } = fixture();
  const first = await deck.page(0);
  expect(first.rows).toHaveLength(5);
  expect((await deck.page(1)).rows.map(row => row.label)).toEqual(['Task 5', 'Task 6']);
  expect((await deck.page(8)).page).toBe(0);
  vi.setSystemTime(new Date(2026, 10, 13, 0, 1));
  expect((await deck.page(0)).rows[0]?.token).not.toBe(first.rows[0]?.token);
  expect(JSON.stringify(first)).not.toContain('demo');
});

it('only opens validated existing notes and rate limits missing catalog scans', async () => {
  const { notes, deck } = fixture();
  await deck.open('week', () => true);
  expect(notes.open).toHaveBeenCalledWith('week');
  notes.path.mockReturnValue(undefined);
  expect(await deck.open('day', () => true)).toHaveProperty('error');
  await deck.page(0);
  expect(notes.refresh).toHaveBeenCalledOnce();
  expect(openMainWindow).toHaveBeenCalledOnce();
});
it('abandons a delayed read after switching vaults or entering the editor', async () => {
  const { deck, host } = fixture();
  const pending = deck.page(0);
  host.root = 'other';
  expect((await pending).rows).toEqual([]);
  host.notes!.editing = 'day';
  expect((await deck.page(0)).rows).toEqual([]);
  expect(readNote).toHaveBeenCalledOnce();
});
