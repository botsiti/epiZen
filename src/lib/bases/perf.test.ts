import { describe, expect, it } from 'vitest';
import { fileValue } from './rows';
import type { VaultFile } from '../api';
import { baseRows, createBaseRowsIndex, groupRows, parseBase, queryBase, summarize } from './bases';

function makeSyntheticBaseVault(count: number) {
  const files: VaultFile[] = [];
  const texts = new Map<string, string>();
  files.push({ path: 'Projects/Hub.md', kind: 'note', created: Date.UTC(2026, 0, 1), modified: Date.UTC(2026, 5, 1), size: 120 });
  texts.set('Projects/Hub.md', '---\narea: engineering\npriority: 3\n---\n# Hub\n');

  for (let i = 0; i < count; i += 1) {
    const path = `Items/Item ${String(i).padStart(4, '0')}.md`;
    files.push({
      path,
      kind: 'note',
      created: Date.UTC(2025, 0, 1) + i * 3600_000,
      modified: Date.UTC(2026, 0, 1) + i * 1000,
      size: 100 + (i % 500),
    });
    const group = `Group-${i % 25}`;
    const score = (i * 37) % 1000;
    const area = i % 2 === 0 ? 'engineering' : 'design';
    texts.set(
      path,
      `---\nscore: ${score}\ngroup: "${group}"\narea: ${area}\nparent: "[[Hub]]"\n---\nLinked to [[Hub]].\n`,
    );
  }
  return { files, texts };
}

describe('Bases O(N log N) engine and incremental row cache', () => {
  it('keeps the local creation day at both edges of midnight', () => {
    for (const hour of [0, 23]) {
      const created = new Date(2026, 0, 2, hour, 30).getTime();
      const file: VaultFile = { path: 'Local.md', kind: 'note', created };
      expect(fileValue({ path: file.path, properties: {}, file })).toMatchObject({ cday: '2026-01-02' });
    }
  });

  it('matches full baseRows on incremental single-file edits and reuses unchanged BaseRow instances', () => {
    const { files, texts } = makeSyntheticBaseVault(150);
    const readRows = createBaseRowsIndex();
    const first = readRows(files, texts);
    expect(first.rows.length).toBe(files.length);

    const editedPath = 'Items/Item 0042.md';
    const nextTexts = new Map(texts).set(editedPath, '---\nscore: 9999\ngroup: "Group-1"\narea: engineering\nparent: "[[Hub]]"\n---\nLinked to [[Hub]].\n');
    const second = readRows(files, nextTexts);

    expect(second.rows[0]).toBe(first.rows[0]);
    expect(second.rowByPath.get('Items/Item 0001.md')).toBe(first.rowByPath.get('Items/Item 0001.md'));
    expect(second.rowByPath.get(editedPath)).not.toBe(first.rowByPath.get(editedPath));
    expect(second.rowByPath.get(editedPath)!.properties.score).toBe(9999);

    // Parity with fresh baseRows
    const fresh = baseRows(files, nextTexts);
    expect(second.rows.map((r) => ({ path: r.path, score: r.properties.score }))).toEqual(
      fresh.map((r) => ({ path: r.path, score: r.properties.score })),
    );
  });

  it('evaluates this.*, @file:*, sort, groupRows, and Unique summary over 2,000 rows quickly with exact parity', () => {
    const { files, texts } = makeSyntheticBaseVault(2000);
    const readRows = createBaseRowsIndex();
    let activeIndex = readRows(files, texts);

    const source = `
filters:
  and:
    - 'file.folder == "Items"'
    - 'area == this.area'
    - 'file.hasLink("Hub")'
formulas:
  boosted: 'score + this.priority + file("Hub").properties.priority'
views:
  - type: table
    name: Ranked
    order:
      - file.name
      - score
      - formula.boosted
      - group
    sort:
      - property: formula.boosted
        direction: DESC
      - property: file.name
        direction: ASC
    groupBy:
      property: group
      direction: ASC
`;

    // Compiled once, decoupled from rows identity via getRowIndex!
    const def = parseBase(source, { getRowIndex: () => activeIndex, path: 'Projects/Hub.md' });
    const view = def.views[0]!;

    const start = performance.now();
    const sorted = queryBase(activeIndex.rows, view);
    const groups = groupRows(sorted, view);
    const uniqueGroups = summarize(sorted.map((r) => view.value(r, 'group')), 'Unique');
    const elapsed = performance.now() - start;

    // Half of 2,000 items have area == engineering (matching Projects/Hub.md's `this.area`).
    expect(sorted.length).toBe(1000);
    expect(uniqueGroups).toBe(25);
    expect(groups.length).toBe(25);
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = Number(view.value(sorted[i - 1]!, 'formula.boosted'));
      const curr = Number(view.value(sorted[i]!, 'formula.boosted'));
      expect(prev).toBeGreaterThanOrEqual(curr);
    }
    expect(Number(view.value(sorted[0]!, 'formula.boosted'))).toBe(Number(sorted[0]!.properties.score) + 6);
    expect(elapsed).toBeLessThan(120);

    // Updating 1 row incrementally WITHOUT re-parsing Base YAML sees the fresh `this.priority` & `file("Hub")`!
    const nextTexts = new Map(texts).set('Projects/Hub.md', '---\narea: engineering\npriority: 100\n---\n# Hub\n');
    const incStart = performance.now();
    activeIndex = readRows(files, nextTexts);
    const nextSorted = queryBase(activeIndex.rows, view);
    const incElapsed = performance.now() - incStart;
    expect(Number(view.value(nextSorted[0]!, 'formula.boosted'))).toBe(Number(nextSorted[0]!.properties.score) + 200);
    expect(incElapsed).toBeLessThan(120);
  });
});
