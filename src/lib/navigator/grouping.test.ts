/* @vitest-environment node */
import { describe, expect, it } from 'vitest';
import type { NoteNavMeta, VaultFile } from '../api';
import { filterNavigatorItems, projectNavigatorItems } from './filter';
import {
  buildNavigatorRows,
  createNavigatorListPipeline,
  COMFORTABLE_BASE_HEIGHT,
  COMFORTABLE_EXCERPT_HEIGHT,
  COMPACT_ROW_HEIGHT,
  formatCardDate,
  GROUP_HEADER_HEIGHT,
} from './grouping';

function makeItems() {
  const specs = [
    { path: 'Pinned.md', dayMs: Date.UTC(2025, 4, 1, 10, 0), excerpt: 'Pinned note' },
    { path: 'Notes/Today.md', dayMs: Date.UTC(2026, 11, 26, 14, 20), excerpt: 'Fresh today' },
    { path: 'Notes/Yesterday.md', dayMs: Date.UTC(2026, 11, 25, 11, 0), excerpt: '' },
    { path: 'Projects/Prev7.md', dayMs: Date.UTC(2026, 11, 21, 9, 0), excerpt: 'Within seven days' },
    { path: 'Projects/Prev30.md', dayMs: Date.UTC(2026, 11, 5, 9, 0), excerpt: 'Within thirty days' },
    { path: 'Archive/Oct2026.md', dayMs: Date.UTC(2026, 9, 14, 9, 0), excerpt: 'Earlier this year' },
    { path: 'Archive/Old2024.md', dayMs: Date.UTC(2024, 2, 10, 9, 0), excerpt: 'Older year' },
  ];
  const files: VaultFile[] = specs.map((s) => ({
    path: s.path,
    kind: 'note',
    created: s.dayMs,
    modified: s.dayMs,
    size: 100,
  }));
  const meta = new Map<string, NoteNavMeta>(
    specs.map((s) => [
      s.path,
      {
        path: s.path,
        modified: s.dayMs,
        size: 100,
        excerpt: s.excerpt,
        tags: [],
        fmTagCount: 0,
        props: [],
        tasksTotal: 0,
        tasksOpen: 0,
      },
    ]),
  );
  return projectNavigatorItems(files, meta, {
    pinnedNotes: new Set(['Pinned.md']),
    timeZone: 'UTC',
  });
}

describe('navigator grouping and card date formatting', () => {
  it('groups into Pinned, Today, Yesterday, Previous 7 Days, Previous 30 Days, MMMM YYYY, and YYYY with deterministic heights', () => {
    const items = makeItems();
    const rows = buildNavigatorRows(items, {
      groupBy: 'date',
      sort: 'modified-desc',
      density: 'comfortable',
      todayIso: '2026-12-26',
    });

    const headers = rows.filter((r) => r.kind === 'header');
    expect(headers.map((h) => h.label)).toEqual([
      'Pinned',
      'Today',
      'Yesterday',
      'Previous 7 Days',
      'Previous 30 Days',
      'October 2026',
      '2024',
    ]);
    expect(headers.every((h) => h.height === GROUP_HEADER_HEIGHT)).toBe(true);
    expect(headers[1]?.periodicDayIso).toBe('2026-12-26');
    expect(headers[2]?.periodicDayIso).toBe('2026-12-25');

    const todayCard = rows.find((r) => r.kind === 'note' && r.item.path === 'Notes/Today.md');
    const yesterdayCard = rows.find((r) => r.kind === 'note' && r.item.path === 'Notes/Yesterday.md');
    expect(todayCard?.height).toBe(COMFORTABLE_EXCERPT_HEIGHT);
    expect(yesterdayCard?.height).toBe(COMFORTABLE_BASE_HEIGHT);

    // Collapsing a group hides its cards while keeping header count
    const collapsed = buildNavigatorRows(items, {
      groupBy: 'date',
      sort: 'modified-desc',
      density: 'compact',
      todayIso: '2026-12-26',
      collapsedGroups: new Set(['pinned']),
    });
    expect(collapsed.some((r) => r.kind === 'note' && r.item.path === 'Pinned.md')).toBe(false);
    const compactCard = collapsed.find((r) => r.kind === 'note');
    expect(compactCard?.height).toBe(COMPACT_ROW_HEIGHT);
  });

  it('groups by folder cleanly and formats calm tabular dates', () => {
    const items = makeItems();
    const rows = buildNavigatorRows(items, {
      groupBy: 'folder',
      sort: 'title-asc',
      density: 'comfortable',
      todayIso: '2026-12-26',
      showPinnedGroup: false,
    });
    const headers = rows.filter((r) => r.kind === 'header').map((h) => h.label);
    expect(headers).toEqual(['Vault root', 'Archive', 'Notes', 'Projects']);

    expect(formatCardDate('2026-12-26', Date.UTC(2026, 11, 26, 14, 20), '2026-12-26', 'UTC')).toBe('14:20');
    expect(formatCardDate('2026-12-25', Date.UTC(2026, 11, 25, 11, 0), '2026-12-26', 'UTC')).toBe('Yesterday');
    expect(formatCardDate('2026-12-21', Date.UTC(2026, 11, 21, 9, 0), '2026-12-26', 'UTC')).toBe('Mon');
    expect(formatCardDate('2026-10-14', Date.UTC(2026, 9, 14, 9, 0), '2026-12-26', 'UTC')).toBe('14 Oct');
    expect(formatCardDate('2024-03-10', Date.UTC(2024, 2, 10, 9, 0), '2026-12-26', 'UTC')).toBe('Mar 2024');
  });
});

it('reuses full list order without carrying it across sorts, file edits or recent order', () => {
  const items = makeItems();
  const read = createNavigatorListPipeline();
  const options = { includeSubfolders: true, todayIso: '2026-12-26', sort: 'title-asc', groupBy: 'date', density: 'comfortable' } as const;
  const all = { kind: 'all' } as const;
  for (const sort of ['title-asc', 'modified-desc', 'title-desc'] as const) {
    for (const data of [items, [...items].reverse().slice(1)]) {
      for (const query of ['', 'day', 'is:pinned', 'not-here', 'day', '']) {
        const expected = filterNavigatorItems(data, all, query, options);
        const actual = read(data, all, query, { ...options, sort });
        expect(actual.rows).toEqual(buildNavigatorRows(expected, { ...options, sort }));
      }
      const recentFiles = [data[2]!.path, data[1]!.path];
      expect(read(data, { kind: 'recent' }, '', { ...options, sort, recentFiles })
        .filteredItems.map((item) => item.path)).toEqual(recentFiles);
    }
  }
});
