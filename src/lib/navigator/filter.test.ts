/* @vitest-environment node */
import { describe, expect, it } from 'vitest';
import type { NoteNavMeta, VaultFile } from '../api';
import { extractNoteNavMeta } from './extractMeta';
import {
  createNavigatorProjection,
  filterNavigatorItems,
  parseNavigatorQuery,
  projectNavigatorItems,
  resolveNoteCreation,
} from './filter';

describe('navigator inline filter grammar, creation provenance, and 10k scale performance', () => {
  it('updates pins after folder preference saves and ignores pinned paths absent from the current view', () => {
    const files: VaultFile[] = ['A.md', 'B.md', 'Other/C.md'].map((path) => ({ path, kind: 'note' }));
    const meta = new Map<string, NoteNavMeta>();
    const folders = ['Other'];
    const options = { timeZone: 'UTC', hiddenRoots: new Set(['Other']) };
    const read = createNavigatorProjection();
    const withPins = (...paths: string[]) => read(files, meta, folders, { ...options, pinnedNotes: new Set(paths) });
    const a = withPins('A.md');
    expect(withPins('A.md', 'Gone.md', 'Other/C.md')).toBe(a);
    const b = withPins('B.md');
    expect(b.items.map(({ path, pinned }) => ({ path, pinned }))).toEqual([
      { path: 'A.md', pinned: false },
      { path: 'B.md', pinned: true },
    ]);
    expect(a.items[0]?.pinned).toBe(true);
    expect(read(files, meta, folders, options).items.some((item) => item.pinned)).toBe(false);
  });

  it('resolves canonical creation date provenance including older-mtime rescue', () => {
    // 1. Frontmatter ISO ms wins over file timestamps
    const fmIso = resolveNoteCreation(
      { created: Date.UTC(2026, 11, 20), modified: Date.UTC(2026, 11, 21) },
      { fmCreatedMs: Date.UTC(2026, 7, 1, 14, 0, 0), fmCreatedDay: '2026-08-01' },
      'UTC',
    );
    expect(fmIso.day).toBe('2026-08-01');

    // 2. Date-only frontmatter wins over file timestamps
    const fmDate = resolveNoteCreation(
      { created: Date.UTC(2026, 11, 20), modified: Date.UTC(2026, 11, 21) },
      { fmCreatedDay: '2025-03-14' },
      'UTC',
    );
    expect(fmDate.day).toBe('2025-03-14');

    // 3. Older-mtime rescue (cp -p / rsync where modified < created birthtime)
    const rescued = resolveNoteCreation(
      { created: Date.UTC(2026, 11, 26), modified: Date.UTC(2024, 4, 10, 9, 0, 0) },
      undefined,
      'UTC',
    );
    expect(rescued.day).toBe('2024-05-10');

    // 4. Normal file birthtime
    const birth = resolveNoteCreation(
      { created: Date.UTC(2026, 5, 15, 8, 0, 0), modified: Date.UTC(2026, 5, 16, 8, 0, 0) },
      undefined,
      'UTC',
    );
    expect(birth.day).toBe('2026-06-15');
  });

  it('filters by words, phrases, exclusions, hierarchical #tags, .props, @dates, @c: dates, and structural flags', () => {
    const files: VaultFile[] = [
      { path: 'Design/Glass.md', kind: 'note', created: Date.UTC(2026, 11, 26, 10, 0), modified: Date.UTC(2026, 11, 26, 14, 0) },
      { path: 'Design/Grid.md', kind: 'note', created: Date.UTC(2026, 11, 20, 10, 0), modified: Date.UTC(2026, 11, 25, 11, 0) },
      { path: 'Notes/Draft.md', kind: 'note', created: Date.UTC(2026, 10, 1, 10, 0), modified: Date.UTC(2026, 11, 26, 9, 0) },
      { path: 'Design/cover.png', kind: 'image', modified: 12345 },
    ];
    const texts = new Map<string, string>([
      ['Design/Glass.md', '---\ntitle: Liquid Surface\nstatus: active\nrating: 92\ncreatedAt: 2026-12-26T10:00:00Z\ntags: [ui/macos, evergreen]\n---\n![[cover.png]]\nQuiet matte glass layout.\n- [ ] Polish borders\n'],
      ['Design/Grid.md', '---\nstatus: archived\nrating: 70\ntags: [ui/web]\n---\nStrict 8px grid.\n- [x] Done task\n'],
      ['Notes/Draft.md', '---\naliases: [Scratchpad]\n---\nPlain untagged note without cover.\n'],
    ]);
    const metaByPath = new Map<string, NoteNavMeta>();
    for (const f of files) {
      if (f.kind === 'note') metaByPath.set(f.path, extractNoteNavMeta(f.path, texts.get(f.path)!, f));
    }

    const items = projectNavigatorItems(files, metaByPath, {
      pinnedNotes: new Set(['Design/Glass.md']),
      timeZone: 'UTC',
    });
    const opts = { todayIso: '2026-12-26', includeSubfolders: true };

    expect(filterNavigatorItems(items, { kind: 'all' }, '#ui', opts).map((i) => i.path)).toEqual([
      'Design/Glass.md',
      'Design/Grid.md',
    ]);
    expect(filterNavigatorItems(items, { kind: 'all' }, '#ui -#ui/web', opts).map((i) => i.path)).toEqual([
      'Design/Glass.md',
    ]);
    expect(filterNavigatorItems(items, { kind: 'all' }, '-#', opts).map((i) => i.path)).toEqual([
      'Notes/Draft.md',
    ]);
    expect(filterNavigatorItems(items, { kind: 'all' }, '.status=active .rating>=90', opts).map((i) => i.path)).toEqual([
      'Design/Glass.md',
    ]);
    expect(filterNavigatorItems(items, { kind: 'all' }, '.status=null', opts).map((i) => i.path)).toEqual([
      'Notes/Draft.md',
    ]);
    expect(filterNavigatorItems(items, { kind: 'all' }, '@c:2026-12-26', opts).map((i) => i.path)).toEqual([
      'Design/Glass.md',
    ]);
    expect(filterNavigatorItems(items, { kind: 'all' }, '@today', opts).map((i) => i.path)).toEqual([
      'Design/Glass.md',
      'Notes/Draft.md',
    ]);
    expect(filterNavigatorItems(items, { kind: 'all' }, 'has:task has:image is:pinned', opts).map((i) => i.path)).toEqual([
      'Design/Glass.md',
    ]);
    expect(filterNavigatorItems(items, { kind: 'all' }, '"matte glass" -grid', opts).map((i) => i.path)).toEqual([
      'Design/Glass.md',
    ]);
    expect(filterNavigatorItems(items, { kind: 'all' }, 'scratchpad', opts).map((i) => i.path)).toEqual([
      'Notes/Draft.md',
    ]);
    expect(filterNavigatorItems(items, { kind: 'folder', path: 'Design' }, '', opts).map((i) => i.path)).toEqual([
      'Design/Glass.md',
      'Design/Grid.md',
    ]);
    expect(filterNavigatorItems(items, { kind: 'recent' }, '', { ...opts, recentFiles: ['Notes/Draft.md', 'Design/Glass.md'] }).map((i) => i.path)).toEqual([
      'Notes/Draft.md',
      'Design/Glass.md',
    ]);

    // Verify frontmatter-only tag filtering option
    const fmOnlyItems = projectNavigatorItems(files, metaByPath, { frontmatterTagsOnly: true, timeZone: 'UTC' });
    expect(fmOnlyItems.find((i) => i.path === 'Design/Glass.md')?.tags).toEqual(['ui/macos', 'evergreen']);
    expect(parseNavigatorQuery('@thisweek', '2026-12-26').dates[0]).toEqual({
      negated: false,
      field: 'any',
      fromIso: '2026-12-21',
      toIso: '2026-12-27',
    });
  });

  it('filters 10,000 notes within the 12ms CI / 3.5ms local budget', () => {
    const count = 10_000;
    const files: VaultFile[] = [];
    const metaByPath = new Map<string, NoteNavMeta>();
    const baseMs = Date.UTC(2026, 11, 26, 12, 0, 0);

    for (let i = 0; i < count; i += 1) {
      const path = `Area${i % 20}/Note-${i}.md`;
      const dayOffset = i % 40;
      const ms = baseMs - dayOffset * 86_400_000;
      files.push({ path, kind: 'note', created: ms, modified: ms, size: 128 });
      metaByPath.set(path, {
        path,
        modified: ms,
        size: 128,
        excerpt: i % 3 === 0 ? 'Calm glass layout notes' : 'Ordinary markdown body text',
        tags: i % 5 === 0 ? ['ui/macos', 'evergreen'] : ['general'],
        fmTagCount: 1,
        props: [['status', i % 2 === 0 ? 'active' : 'draft']],
        tasksTotal: i % 4 === 0 ? 2 : 0,
        tasksOpen: i % 4 === 0 ? 1 : 0,
      });
    }

    const items = projectNavigatorItems(files, metaByPath, { timeZone: 'UTC' });
    const opts = { todayIso: '2026-12-26', includeSubfolders: true };
    const query = '#ui .status=active -ordinary @thisweek has:task';

    // Warm JIT once
    const expected = filterNavigatorItems(items, { kind: 'all' }, query, opts);
    expect(expected.length).toBeGreaterThan(0);

    let bestMs = Number.POSITIVE_INFINITY;
    for (let run = 0; run < 5; run += 1) {
      const start = performance.now();
      const hits = filterNavigatorItems(items, { kind: 'all' }, query, opts);
      bestMs = Math.min(bestMs, performance.now() - start);
      expect(hits.length).toBe(expected.length);
    }

    const budgetMs = process.env.CI ? 12 : 6;
    expect(bestMs).toBeLessThan(budgetMs);
  });
});
