/* @vitest-environment node */
import { describe, expect, it } from 'vitest';
import type { VaultFile } from './api';
import { projectDailyActivity } from './dailyActivity';
import { day } from './dates';
import { clearParsedNoteCache } from './frontmatter';
import { buildLinkIndex, createLinkIndex } from './linkIndex';
import { linkResolver } from './links';
import { DEFAULT_PERIODIC, periodicCatalog } from './periodic';
import { createDayCreationsIndex, createLibraryIndex, createMediaIndex, createPeriodicCatalog } from './vaultIndex';

function buildSyntheticVault(count: number) {
  const files: VaultFile[] = [];
  const texts = new Map<string, string>();
  const baseMs = Date.UTC(2025, 0, 1, 12, 0, 0);
  const targetDayMs = Date.UTC(2026, 5, 15, 14, 30, 0);

  for (let i = 0; i < count; i += 1) {
    const isToday = i === count - 1;
    const isMedia = i % 50 === 0;
    const isDaily = i < 365;
    let path: string;
    let text: string;
    if (isDaily) {
      const d = new Date(Date.UTC(2025, 0, 1 + i));
      const iso = d.toISOString().slice(0, 10);
      path = `${iso}.md`;
      text = `---\nperiod: day\ndate: ${iso}\ndone: 80\n---\n\n### Tasks\n- [x] Walk\n`;
    } else if (isMedia) {
      path = `Rating/Albums/Album ${i}.md`;
      text = `---\nrating: ${70 + (i % 30)}\nartist: Artist ${i}\n---\n\nNotes about album ${i}.\n`;
    } else {
      path = `Notes/Note ${i}.md`;
      text = `---\ntags: [topic-${i % 20}]\nstatus: active\n---\n\nBody text referencing [[Note ${Math.max(365, i - 1)}]].\n`;
    }
    files.push({
      path,
      kind: 'note',
      created: isToday ? targetDayMs : baseMs + i * 60_000,
      modified: isToday ? targetDayMs : baseMs + i * 60_000,
      size: text.length,
    });
    texts.set(path, text);
  }
  return { files, texts };
}

describe('5,000-note synthetic vault scale performance', () => {
  it('keeps projectDailyActivity and incremental single-file add/remove fast at 5,000-note scale', () => {
    clearParsedNoteCache();
    const { files, texts } = buildSyntheticVault(5_000);
    const targetDate = day(2026, 5, 15);
    const resolve = linkResolver(files);
    const readLibrary = createLibraryIndex();
    const library = readLibrary(texts, files, true, resolve);

    // Warm up JIT once, then measure projectDailyActivity on 5,000 notes.
    projectDailyActivity({
      date: targetDate,
      dayPath: '2026-06-15.md',
      dayText: '---\nperiod: day\ndate: 2026-06-15\n---\n\n### Tasks\n',
      files,
      texts,
      library,
      libraryEnabled: true,
      resolveLink: resolve,
      timeZone: 'UTC',
    });

    const actBudgetMs = process.env.CI ? 40 : 15;
    const deltaBudgetMs = process.env.CI ? 60 : 25;

    let projection = projectDailyActivity({
      date: targetDate,
      dayPath: '2026-06-15.md',
      dayText: '---\nperiod: day\ndate: 2026-06-15\n---\n\n### Tasks\n',
      files,
      texts,
      library,
      libraryEnabled: true,
      resolveLink: resolve,
      timeZone: 'UTC',
    });
    let actMs = Number.POSITIVE_INFINITY;
    for (let run = 0; run < 3; run += 1) {
      const actStart = performance.now();
      projection = projectDailyActivity({
        date: targetDate,
        dayPath: '2026-06-15.md',
        dayText: '---\nperiod: day\ndate: 2026-06-15\n---\n\n### Tasks\n',
        files,
        texts,
        library,
        libraryEnabled: true,
        resolveLink: resolve,
        timeZone: 'UTC',
      });
      actMs = Math.min(actMs, performance.now() - actStart);
    }
    expect(projection.counts.note).toBe(1);
    expect(projection.items[0]?.path).toBe('Notes/Note 4999.md');
    expect(actMs).toBeLessThan(actBudgetMs);

    // Warm up incremental indexes on the 5,000-note vault.
    const readPeriodic = createPeriodicCatalog();
    const readLinks = createLinkIndex();
    const readMedia = createMediaIndex();
    readPeriodic(files, DEFAULT_PERIODIC, texts);
    readLinks(texts, files, false, resolve);
    readMedia(texts, files, true, resolve);

    // Single-note addition across all three incremental indexes.
    const addedFile: VaultFile = { path: 'Notes/Brand New.md', kind: 'note', created: Date.UTC(2026, 5, 15, 15, 0, 0), modified: Date.UTC(2026, 5, 15, 15, 0, 0), size: 32 };
    const filesAdded = [...files, addedFile];
    const textsAdded = new Map(texts).set(addedFile.path, '---\ntags: [fresh]\n---\nLinks to [[Note 4999]].\n');
    const resolveAdded = linkResolver(filesAdded);

    const addStart = performance.now();
    const catAdded = readPeriodic(filesAdded, DEFAULT_PERIODIC, textsAdded);
    const linksAdded = readLinks(textsAdded, filesAdded, false, resolveAdded);
    const mediaAdded = readMedia(textsAdded, filesAdded, true, resolveAdded);
    const addMs = performance.now() - addStart;

    expect(catAdded.index.size).toBe(365);
    expect(linksAdded.outgoing.get('Notes/Brand New.md')).toEqual(['Notes/Note 4999.md']);
    expect(mediaAdded.length).toBeGreaterThan(0);
    expect(addMs).toBeLessThan(deltaBudgetMs);

    // Single-note removal across all three incremental indexes.
    const removeStart = performance.now();
    const catRemoved = readPeriodic(files, DEFAULT_PERIODIC, texts);
    const linksRemoved = readLinks(texts, files, false, resolve);
    const mediaRemoved = readMedia(texts, files, true, resolve);
    const removeMs = performance.now() - removeStart;

    expect(catRemoved.index.size).toBe(365);
    expect(linksRemoved.outgoing.has('Notes/Brand New.md')).toBe(false);
    expect(mediaRemoved.length).toBeGreaterThan(0);
    expect(removeMs).toBeLessThan(deltaBudgetMs);

    // Verify incremental periodic + link indexes match full rebuilds when a linked target appears/disappears.
    const smallFiles: VaultFile[] = [
      { path: 'Source.md', kind: 'note' },
    ];
    const smallTexts = new Map([['Source.md', 'See [[Target]] for details.']]);
    const incLinks = createLinkIndex();
    const before = incLinks(smallTexts, smallFiles, true);
    expect(before.outgoing.get('Source.md')).toEqual([]);
    expect(before.graphReferences.get('Source.md')?.additional).toEqual([{ path: 'Target.md', missing: true }]);

    const withTargetFiles: VaultFile[] = [...smallFiles, { path: 'Folder/Target.md', kind: 'note' }];
    const withTargetTexts = new Map(smallTexts).set('Folder/Target.md', '# Target');
    const afterAdd = incLinks(withTargetTexts, withTargetFiles, true);
    const expectedAdd = buildLinkIndex([...withTargetTexts].map(([path, text]) => ({ path, text })), withTargetFiles, true);
    expect(afterAdd.outgoing).toEqual(expectedAdd.outgoing);
    expect(afterAdd.backlinks).toEqual(expectedAdd.backlinks);
    expect(afterAdd.graphReferences).toEqual(expectedAdd.graphReferences);

    const afterRemove = incLinks(smallTexts, smallFiles, true);
    const expectedRemove = buildLinkIndex([...smallTexts].map(([path, text]) => ({ path, text })), smallFiles, true);
    expect(afterRemove.outgoing).toEqual(expectedRemove.outgoing);
    expect(afterRemove.backlinks).toEqual(expectedRemove.backlinks);
    expect(afterRemove.graphReferences).toEqual(expectedRemove.graphReferences);

    // Periodic catalog parity after adding/removing a daily note.
    const incPeriodic = createPeriodicCatalog();
    const pFiles1: VaultFile[] = [{ path: '2026-06-15.md', kind: 'note' }];
    const pTexts1 = new Map([['2026-06-15.md', '---\nperiod: day\ndate: 2026-06-15\n---\n']]);
    expect(incPeriodic(pFiles1, DEFAULT_PERIODIC, pTexts1)).toEqual(periodicCatalog(pFiles1, DEFAULT_PERIODIC, pTexts1));
    const pFiles2: VaultFile[] = [...pFiles1, { path: '2026-06-16.md', kind: 'note' }];
    const pTexts2 = new Map(pTexts1).set('2026-06-16.md', '---\nperiod: day\ndate: 2026-06-16\n---\n');
    expect(incPeriodic(pFiles2, DEFAULT_PERIODIC, pTexts2)).toEqual(periodicCatalog(pFiles2, DEFAULT_PERIODIC, pTexts2));
    expect(incPeriodic(pFiles1, DEFAULT_PERIODIC, pTexts1)).toEqual(periodicCatalog(pFiles1, DEFAULT_PERIODIC, pTexts1));
  });

  it('keeps createDayCreationsIndex cold build, single-note delta, and 42-day grid lookup fast at 5,000-note scale', () => {
    clearParsedNoteCache();
    const { files, texts } = buildSyntheticVault(5_000);
    const resolve = linkResolver(files);
    const readPeriodic = createPeriodicCatalog();
    const periodic = readPeriodic(files, DEFAULT_PERIODIC, texts);
    const readLibrary = createLibraryIndex();
    const library = readLibrary(texts, files, true, resolve);

    // Warm up JIT once on a separate instance before measuring cold build.
    const warmup = createDayCreationsIndex();
    warmup({
      files,
      texts,
      periodicByPath: periodic.byPath,
      periodicIndex: periodic.index,
      library,
      libraryEnabled: true,
      resolveLink: resolve,
      timeZone: 'America/New_York',
    });

    const coldBudgetMs = process.env.CI ? 50 : 15;
    const deltaBudgetMs = process.env.CI ? 15 : 2;
    const lookupBudgetMs = process.env.CI ? 3 : 0.5;

    let coldMs = Number.POSITIVE_INFINITY;
    let reader = createDayCreationsIndex();
    let snapshot = reader({
      files,
      texts,
      periodicByPath: periodic.byPath,
      periodicIndex: periodic.index,
      library,
      libraryEnabled: true,
      resolveLink: resolve,
      timeZone: 'America/New_York',
    });
    for (let run = 0; run < 3; run += 1) {
      const freshReader = createDayCreationsIndex();
      const start = performance.now();
      const snap = freshReader({
        files,
        texts,
        periodicByPath: periodic.byPath,
        periodicIndex: periodic.index,
        library,
        libraryEnabled: true,
        resolveLink: resolve,
        timeZone: 'America/New_York',
      });
      const elapsed = performance.now() - start;
      if (elapsed < coldMs) {
        coldMs = elapsed;
        reader = freshReader;
        snapshot = snap;
      }
    }
    expect(snapshot.getSummary('2026-06-15')?.notes).toBe(1);
    expect(coldMs).toBeLessThan(coldBudgetMs);

    // 42-day mini-calendar month summary lookup must be O(1) per cell.
    const monthDays = Array.from({ length: 42 }, (_, idx) => {
      const d = new Date(Date.UTC(2026, 4, 25 + idx));
      return d.toISOString().slice(0, 10);
    });
    let lookupMs = Number.POSITIVE_INFINITY;
    let totalFound = 0;
    for (let run = 0; run < 5; run += 1) {
      let found = 0;
      const start = performance.now();
      for (const iso of monthDays) {
        found += snapshot.getSummary(iso)?.total ?? 0;
      }
      lookupMs = Math.min(lookupMs, performance.now() - start);
      totalFound = found;
    }
    expect(totalFound).toBeGreaterThanOrEqual(1);
    expect(lookupMs).toBeLessThan(lookupBudgetMs);

    // Single-note edit delta on 5,000-note vault.
    const editedPath = 'Notes/Note 4999.md';
    let deltaMs = Number.POSITIVE_INFINITY;
    for (let run = 0; run < 5; run += 1) {
      const editedTexts = new Map(texts).set(
        editedPath,
        `---\ntags: [topic-19, updated-${run}]\n---\nUpdated body text ${run}.\n`,
      );
      const start = performance.now();
      const next = reader({
        files,
        texts: editedTexts,
        periodicByPath: periodic.byPath,
        periodicIndex: periodic.index,
        library,
        libraryEnabled: true,
        resolveLink: resolve,
        timeZone: 'America/New_York',
      });
      deltaMs = Math.min(deltaMs, performance.now() - start);
      expect(next.getSummary('2026-06-15')?.notes).toBe(1);
    }
    expect(deltaMs).toBeLessThan(deltaBudgetMs);
  });
});
