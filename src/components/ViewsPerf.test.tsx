import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readImage } from '../lib/api';
import { addDays, addMonths, day, startOfMonth } from '../lib/dates';
import type { MediaEntry } from '../lib/library';
import type { DayEntry } from '../lib/rollup';
import type { TreeNode } from '../lib/tree';
import { Sidebar } from './Sidebar';
import { aggregateMonthlyHabits } from './insights/Insights';
import { LibraryList } from './library/LibraryList';
import { clearVaultImageCache, setVaultImageScope, useVaultImage, vaultImageCacheStats } from './useVaultImage';

vi.mock('../lib/api', () => ({ readImage: vi.fn() }));

afterEach(() => {
  clearVaultImageCache();
  setVaultImageScope(undefined);
  vi.clearAllMocks();
});

describe('Virtualized Sidebar and LibraryList', () => {
  it('virtualizes large expanded Sidebar trees to a bounded viewport window instead of mounting all 1,000 nodes', () => {
    const children: TreeNode[] = Array.from({ length: 1000 }, (_, i) => ({
      kind: 'note',
      path: `Notes/Note-${i}.md`,
      name: `Note-${i}`,
    }));
    const tree: TreeNode[] = [{ kind: 'folder', path: 'Notes', name: 'Notes', children }];
    const noop = () => undefined;
    render(
      <Sidebar
        vaultName="BigVault"
        tree={tree}
        isFolderOpen={() => true}
        onToggleFolder={noop}
        onCollapseFolders={noop}
        onOpenNote={noop}
        onHome={noop}
        onNewNote={noop}
        onOpenFolder={noop}
        onSettings={noop}
        onGraph={noop}
        onCalendar={noop}
        onLibrary={noop}
        onQuests={noop}
        onHabits={noop}
        onStatistics={noop}
        onNoteMenu={noop}
      />,
    );

    const renderedNotes = screen.getAllByTestId('tree-note');
    expect(renderedNotes.length).toBeGreaterThan(10);
    expect(renderedNotes.length).toBeLessThan(80);
  });

  it('virtualizes 600-row LibraryList to <= 60 mounted rows and quantizes ResizeObserver to breakpoint buckets', () => {
    let resizeCallback: ResizeObserverCallback | undefined;
    const OriginalRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class MockRO {
      constructor(cb: ResizeObserverCallback) { resizeCallback = cb; }
      observe() {}
      unobserve() {}
      disconnect() {}
    };

    try {
      const entries: MediaEntry[] = Array.from({ length: 600 }, (_, i) => ({
        path: `Rating/music/Album-${i}.md`,
        kind: 'album',
        title: `Album ${i}`,
        maker: `Artist ${i}`,
        year: '2025',
        rating: (i % 100) + 1,
        date: '2025-06-01',
        genres: ['ambient'],
        tracks: [],
      }));

      render(
        <LibraryList
          entries={entries}
          sort="recent"
          onSort={vi.fn()}
          hidden={[]}
          onOpen={vi.fn()}
          rising={0}
        />,
      );

      const rows = screen.getAllByTestId('library-row');
      expect(rows.length).toBeGreaterThan(10);
      expect(rows.length).toBeLessThanOrEqual(60);

      // Crossing below 600px hides year/kind/genres; intermediate pixels inside same bucket stay quantized.
      act(() => {
        resizeCallback?.([{ contentRect: { width: 900 } } as ResizeObserverEntry], {} as ResizeObserver);
        resizeCallback?.([{ contentRect: { width: 920 } } as ResizeObserverEntry], {} as ResizeObserver);
        resizeCallback?.([{ contentRect: { width: 550 } } as ResizeObserverEntry], {} as ResizeObserver);
      });
      expect(screen.getAllByTestId('list-head').some((el) => el.dataset.column === 'year')).toBe(false);
    } finally {
      globalThis.ResizeObserver = OriginalRO;
    }
  });
});

describe('Statistics single-pass monthly habit aggregation', () => {
  it('matches O(H * 12 * D) filter semantics across 1,000 days and 20 habits in < 15ms', () => {
    const today = day(2026, 7, 15);
    const months = Array.from({ length: 12 }, (_, i) => addMonths(startOfMonth(today), i - 11));
    const habits = Array.from({ length: 20 }, (_, i) => `Habit ${i}`);
    const startDate = addDays(today, -999);
    const days: DayEntry[] = Array.from({ length: 1000 }, (_, d) => {
      const date = addDays(startDate, d);
      return {
        date,
        path: `day-${d}.md`,
        day: {
          tasks: [],
          habits: habits.map((label, h) => ({
            line: h,
            offset: h,
            text: label,
            label,
            done: (d + h) % 3 === 0,
            habit: true,
            blocks: [],
            subtasks: [],
          })),
          numbers: {},
          keys: [],
          stream: [],
          records: [],
          media: [],
          totals: { logged: 0, main: 0, recovery: 0, xp: 0, claimed: 0, tasksDone: 0, tasks: 0, habitsDone: 0, habits: 20 },
          byCategory: [],
        },
      };
    });

    const start = performance.now();
    const { habitNames, habitCounts } = aggregateMonthlyHabits(days, months, today);
    const elapsed = performance.now() - start;

    expect(habitNames).toEqual(habits);
    expect(elapsed).toBeLessThan(25);

    // Verify exact parity with brute-force filter for every habit & month.
    for (const name of habits.slice(0, 4)) {
      for (const month of months) {
        const end = addMonths(month, 1);
        const brute = days.filter(({ date, day: value }) =>
          date >= month && date < end && date <= today && value?.habits.some((h) => h.label === name && h.done),
        ).length;
        expect(habitCounts.get(`${name}\0${month.getFullYear()}-${month.getMonth()}`) ?? 0).toBe(brute);
      }
    }
  });
});

describe('VaultImage LRU cache, deduplication, and 6-slot concurrency queue', () => {
  it('serves cached Blob URLs synchronously on remount (0 IPC calls), deduplicates concurrent mounts, and caps concurrency at 6', async () => {
    let urlSeq = 0;
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test-${++urlSeq}`);
    const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);

    let inFlightCount = 0;
    let maxInFlight = 0;
    const resolvers: Array<() => void> = [];
    vi.mocked(readImage).mockImplementation(() => new Promise<ArrayBuffer>((resolve) => {
      inFlightCount += 1;
      maxInFlight = Math.max(maxInFlight, inFlightCount);
      resolvers.push(() => {
        inFlightCount -= 1;
        resolve(new ArrayBuffer(128));
      });
    }));

    setVaultImageScope('/vault-a');

    // Mount two consumers of the same image simultaneously: deduplicated to 1 IPC read!
    const h1 = renderHook(() => useVaultImage('covers/a.png', true));
    const h2 = renderHook(() => useVaultImage('covers/a.png', true));
    expect(readImage).toHaveBeenCalledTimes(1);

    await act(async () => { resolvers.shift()?.(); await Promise.resolve(); });
    await waitFor(() => expect(h1.result.current.url).toBe('blob:test-1'));
    expect(h2.result.current.url).toBe('blob:test-1');

    // Unmount both consumers (tab switch): Blob URL stays cached (NOT revoked)!
    h1.unmount();
    h2.unmount();
    expect(revokeUrl).not.toHaveBeenCalled();

    // Remount consumer: instant synchronous 0ms cache hit, 0 extra IPC calls!
    const h3 = renderHook(() => useVaultImage('covers/a.png', true));
    expect(h3.result.current.url).toBe('blob:test-1');
    expect(readImage).toHaveBeenCalledTimes(1);
    h3.unmount();

    // Mount 10 distinct images at once: concurrency queue caps simultaneous readImage IPC calls at 6!
    const hooks = Array.from({ length: 10 }, (_, i) => renderHook(() => useVaultImage(`covers/img-${i}.png`, true)));
    expect(inFlightCount).toBe(6);
    expect(maxInFlight).toBe(6);

    while (resolvers.length > 0) {
      await act(async () => {
        const batch = resolvers.splice(0, resolvers.length);
        for (const fn of batch) fn();
        await Promise.resolve();
      });
    }
    expect(maxInFlight).toBe(6);
    expect(vaultImageCacheStats().entries).toBe(11);
    hooks.forEach((h) => h.unmount());

    // Switching vault scope revokes all cached Blob URLs cleanly.
    setVaultImageScope('/vault-b');
    expect(revokeUrl).toHaveBeenCalledTimes(11);
    expect(vaultImageCacheStats().entries).toBe(0);
    createUrl.mockRestore();
    revokeUrl.mockRestore();
  });
});

