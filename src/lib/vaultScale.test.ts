/* @vitest-environment node */
import { describe, expect, it } from 'vitest';
import type { VaultFile } from './api';
import { projectDailyActivity } from './dailyActivity';
import { day } from './dates';
import { clearParsedNoteCache } from './frontmatter';
import { buildLinkIndex, createLinkIndex } from './linkIndex';
import { linkResolver } from './links';
import { createNavMetaIndex, extractNoteNavMeta } from './navigator/extractMeta';
import { createNavigatorProjection, filterNavigatorItems, projectNavigatorItems } from './navigator/filter';
import { buildNavigatorRows, createNavigatorListPipeline } from './navigator/grouping';
import { buildPrefixSums } from './navigator/virtualWindow';
import { DEFAULT_PERIODIC, periodicCatalog } from './periodic';
import { upsertMetaMap, upsertTextMap } from './vaultDelta';
import {
  applyFileMeta,
  createDayCreationsIndex,
  createHabitCatalogIndex,
  createHeadingIndex,
  createLibraryIndex,
  createMediaIndex,
  createPeriodicCatalog,
  createRelationshipIndex,
  createTriageInboxIndex,
  type FileMeta,
} from './vaultIndex';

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

  it('reconciles a single noteSaved across all 10,000-note incremental indexes in < 2ms via O(1) delta hints', () => {
    clearParsedNoteCache();
    const { files, texts } = buildSyntheticVault(10_000);
    const resolve = linkResolver(files);
    const readPeriodic = createPeriodicCatalog();
    const readLinks = createLinkIndex();
    const readHeadings = createHeadingIndex();
    const readRels = createRelationshipIndex();
    const readMedia = createMediaIndex();
    const readLibrary = createLibraryIndex();
    const readHabits = createHabitCatalogIndex();
    const readTriage = createTriageInboxIndex();
    const readDayCreations = createDayCreationsIndex();

    let curTexts: ReadonlyMap<string, string> = texts;
    let curMeta: ReadonlyMap<string, FileMeta> = new Map();
    let curFiles = applyFileMeta(files, curMeta);

    const cat0 = readPeriodic(files, DEFAULT_PERIODIC, curTexts);
    readLinks(curTexts, files, false, resolve);
    readHeadings(curTexts);
    readRels(curTexts, files, resolve);
    readMedia(curTexts, files, true, resolve);
    const lib0 = readLibrary(curTexts, files, true, resolve);
    readHabits(curTexts, true);
    readTriage({ files: curFiles, texts: curTexts, periodicNotes: cat0.index, todayIso: '2026-06-15', resolve });
    const dc0 = readDayCreations({
      files: curFiles,
      texts: curTexts,
      periodicByPath: cat0.byPath,
      periodicIndex: cat0.index,
      library: lib0,
      libraryEnabled: true,
      resolveLink: resolve,
      timeZone: 'America/New_York',
    });

    const editedPath = 'Notes/Note 9999.md';
    let bestMs = Number.POSITIVE_INFINITY;
    let lastDc = dc0;
    for (let run = 0; run < 5; run += 1) {
      const nextText = `---\ntags: [topic-19]\nstatus: active\n---\n\nBody text referencing [[Note 9998]].\nAdded prose paragraph ${run}.\n`;
      const t0 = performance.now();
      curTexts = upsertTextMap(curTexts, editedPath, nextText);
      curMeta = upsertMetaMap(curMeta, editedPath, { modified: Date.UTC(2026, 5, 15, 14, 31, run), size: nextText.length });
      curFiles = applyFileMeta(files, curMeta);
      const cat = readPeriodic(files, DEFAULT_PERIODIC, curTexts);
      const links = readLinks(curTexts, files, false, resolve);
      const headings = readHeadings(curTexts);
      const rels = readRels(curTexts, files, resolve);
      const shelves = readMedia(curTexts, files, true, resolve);
      const lib = readLibrary(curTexts, files, true, resolve);
      const habits = readHabits(curTexts, true);
      const triage = readTriage({ files: curFiles, texts: curTexts, periodicNotes: cat.index, todayIso: '2026-06-15', resolve });
      const dc = readDayCreations({
        files: curFiles,
        texts: curTexts,
        periodicByPath: cat.byPath,
        periodicIndex: cat.index,
        library: lib,
        libraryEnabled: true,
        resolveLink: resolve,
        timeZone: 'America/New_York',
      });
      const elapsed = performance.now() - t0;
      bestMs = Math.min(bestMs, elapsed);
      expect(links.outgoing.get(editedPath)).toEqual(['Notes/Note 9998.md']);
      expect(headings.size).toBeGreaterThanOrEqual(0);
      expect(rels.outgoing.size).toBeGreaterThanOrEqual(0);
      expect(shelves.length).toBeGreaterThan(0);
      expect(habits.habits.length).toBe(0);
      expect(triage.length).toBe(0);
      expect(Object.is(dc, lastDc)).toBe(true);
      lastDc = dc;
    }
    expect(bestMs).toBeLessThan(process.env.CI ? 10 : 2);
  });

  it('keeps 10k-note noteSaved Navigator cascade < 3ms and full combined pipeline < 2.5ms with exact incremental parity', () => {
    clearParsedNoteCache();
    const { files, texts } = buildSyntheticVault(10_000);
    const folders = ['Notes', 'Rating', 'Rating/Albums'];
    const resolve = linkResolver(files);
    const readNavMeta = createNavMetaIndex();
    const readProjection = createNavigatorProjection();
    const readListPipeline = createNavigatorListPipeline();
    const readPeriodic = createPeriodicCatalog();
    const readLinks = createLinkIndex();
    const readHeadings = createHeadingIndex();
    const readRels = createRelationshipIndex();
    const readMedia = createMediaIndex();
    const readLibrary = createLibraryIndex();
    const readHabits = createHabitCatalogIndex();
    const readTriage = createTriageInboxIndex();
    const readDayCreations = createDayCreationsIndex();

    // Seed Rust-style navMeta so initial build mirrors warm desktop launch.
    const seed = new Map<string, ReturnType<typeof extractNoteNavMeta>>();
    for (let i = 0; i < files.length; i += 1) {
      const f = files[i]!;
      if (f.kind === 'note') seed.set(f.path, extractNoteNavMeta(f.path, texts.get(f.path)!, f));
    }

    let curTexts: ReadonlyMap<string, string> = texts;
    let curMeta: ReadonlyMap<string, FileMeta> = new Map();
    let curFiles = applyFileMeta(files, curMeta);

    const cat0 = readPeriodic(files, DEFAULT_PERIODIC, curTexts);
    readLinks(curTexts, files, false, resolve);
    readHeadings(curTexts);
    readRels(curTexts, files, resolve);
    readMedia(curTexts, files, true, resolve);
    const lib0 = readLibrary(curTexts, files, true, resolve);
    readHabits(curTexts, true);
    readTriage({ files: curFiles, texts: curTexts, periodicNotes: cat0.index, todayIso: '2026-06-15', resolve });
    const navMeta0 = readNavMeta(curFiles, curTexts, seed);
    readDayCreations({
      files: curFiles,
      texts: curTexts,
      navMeta: navMeta0,
      periodicByPath: cat0.byPath,
      periodicIndex: cat0.index,
      library: lib0,
      libraryEnabled: true,
      resolveLink: resolve,
      timeZone: 'America/New_York',
    });

    const scope = { kind: 'all' } as const;
    const projOpts = {
      timeZone: 'America/New_York',
      periodicByPath: cat0.byPath,
      libraryEnabled: true,
      resolveLink: resolve,
    };
    const listOpts = {
      includeSubfolders: true,
      todayIso: '2026-06-15',
      groupBy: 'date' as const,
      sort: 'modified-desc' as const,
      density: 'comfortable' as const,
    };

    const proj0 = readProjection(curFiles, navMeta0, folders, projOpts);
    const list0 = readListPipeline(proj0.items, scope, '', listOpts);
    buildPrefixSums(list0.rows.map((r) => r.height));

    // Measure 10k-note single-note prose edit Navigator cascade AND combined full index pipeline.
    const editedPath = 'Notes/Note 9999.md';
    let bestNavMs = Number.POSITIVE_INFINITY;
    let bestFullMs = Number.POSITIVE_INFINITY;
    let prevProj = proj0;

    for (let run = 0; run < 6; run += 1) {
      const nextText = `---\ntags: [topic-19]\nstatus: active\n---\n\nBody text referencing [[Note 9998]].\nEdited paragraph ${run}.\n`;
      const tFull0 = performance.now();
      curTexts = upsertTextMap(curTexts, editedPath, nextText);
      curMeta = upsertMetaMap(curMeta, editedPath, { modified: Date.UTC(2026, 5, 15, 14, 35, run), size: nextText.length });
      curFiles = applyFileMeta(files, curMeta);
      const cat = readPeriodic(files, DEFAULT_PERIODIC, curTexts);
      readLinks(curTexts, files, false, resolve);
      readHeadings(curTexts);
      readRels(curTexts, files, resolve);
      readMedia(curTexts, files, true, resolve);
      const lib = readLibrary(curTexts, files, true, resolve);
      readHabits(curTexts, true);
      readTriage({ files: curFiles, texts: curTexts, periodicNotes: cat.index, todayIso: '2026-06-15', resolve });
      const navMeta = readNavMeta(curFiles, curTexts, seed);
      readDayCreations({
        files: curFiles,
        texts: curTexts,
        navMeta,
        periodicByPath: cat.byPath,
        periodicIndex: cat.index,
        library: lib,
        libraryEnabled: true,
        resolveLink: resolve,
        timeZone: 'America/New_York',
      });

      const tNav0 = performance.now();
      const proj = readProjection(curFiles, navMeta, folders, { ...projOpts, periodicByPath: cat.byPath });
      const list = readListPipeline(proj.items, scope, '', listOpts);
      const heights = new Array<number>(list.rows.length);
      for (let i = 0; i < list.rows.length; i += 1) heights[i] = list.rows[i]!.height;
      buildPrefixSums(heights);
      const navMs = performance.now() - tNav0;
      const fullMs = performance.now() - tFull0;

      // Folder tree and tag tree MUST preserve exact reference identity when folder & tags are unchanged!
      expect(proj.folderCountData).toBe(prevProj.folderCountData);
      expect(proj.tagTree).toBe(prevProj.tagTree);
      prevProj = proj;
      bestNavMs = Math.min(bestNavMs, navMs);
      bestFullMs = Math.min(bestFullMs, fullMs);
    }

    expect(bestNavMs).toBeLessThan(process.env.CI ? 10 : 3);
    expect(bestFullMs).toBeLessThan(process.env.CI ? 12 : 2.5);

    // Exact parity check: incremental projection + list pipeline matches fresh from-scratch build
    // across prose edit, tag edit, and pin toggle.
    const tagEditPath = 'Notes/Note 401.md';
    const tagEditText = '---\ntags: [brand-new-tag]\nstatus: active\n---\n\nMoved to top by mtime.\n';
    curTexts = upsertTextMap(curTexts, tagEditPath, tagEditText);
    curMeta = upsertMetaMap(curMeta, tagEditPath, { modified: Date.UTC(2026, 5, 16, 10, 0, 0), size: tagEditText.length });
    curFiles = applyFileMeta(files, curMeta);
    const navMetaAfterTag = readNavMeta(curFiles, curTexts, seed);
    const projAfterTag = readProjection(curFiles, navMetaAfterTag, folders, projOpts);
    expect(projAfterTag.folderCountData).toBe(prevProj.folderCountData);
    expect(projAfterTag.tagTree).not.toBe(prevProj.tagTree);
    expect(projAfterTag.tagTree.some((t) => t.tag === 'brand-new-tag')).toBe(true);

    const listAfterTag = readListPipeline(projAfterTag.items, scope, '', listOpts);
    const freshItems = projectNavigatorItems(curFiles, navMetaAfterTag, projOpts);
    const freshFiltered = filterNavigatorItems(freshItems, scope, '', { includeSubfolders: true, todayIso: '2026-06-15' });
    const freshRows = buildNavigatorRows(freshFiltered, {
      groupBy: 'date',
      sort: 'modified-desc',
      density: 'comfortable',
      todayIso: '2026-06-15',
    });
    expect(listAfterTag.rows.map((r) => r.key)).toEqual(freshRows.map((r) => r.key));
  });

  it('seeds DayCreations Phase A dates from Rust navMeta with zero redundant re-bucketing when Phase B texts arrive', () => {
    const files: VaultFile[] = [
      { path: 'Notes/FrontmatterIso.md', kind: 'note', created: Date.UTC(2026, 7, 20, 12, 0), modified: Date.UTC(2026, 7, 20, 12, 0), size: 64 },
      { path: 'Notes/CreationDateProp.md', kind: 'note', created: Date.UTC(2026, 7, 20, 12, 0), modified: Date.UTC(2026, 7, 20, 12, 0), size: 64 },
      { path: 'Notes/PlainBirth.md', kind: 'note', created: Date.UTC(2026, 7, 5, 10, 0), modified: Date.UTC(2026, 7, 5, 10, 0), size: 32 },
    ];
    const fullTexts = new Map<string, string>([
      ['Notes/FrontmatterIso.md', '---\ncreatedAt: 2026-08-01T23:30:00+00:00\n---\nBody text here.\n'],
      ['Notes/CreationDateProp.md', '---\ncreation_date: 2026-08-03\n---\nAnother body.\n'],
      ['Notes/PlainBirth.md', '# Plain note\n'],
    ]);
    const navMeta = new Map(files.map((f) => [f.path, extractNoteNavMeta(f.path, fullTexts.get(f.path)!, f)]));
    const reader = createDayCreationsIndex();

    // Phase A: texts map is empty, navMeta is seeded from Rust bootstrap.
    const phaseA = reader({
      files,
      texts: new Map(),
      navMeta,
      timeZone: 'Asia/Tokyo',
    });
    expect(phaseA.activeDays).toEqual(['2026-08-02', '2026-08-03', '2026-08-05']);
    const s2Before = phaseA.getSummary('2026-08-02');
    const s3Before = phaseA.getSummary('2026-08-03');
    const s5Before = phaseA.getSummary('2026-08-05');
    expect(s2Before?.notes).toBe(1);
    expect(s3Before?.notes).toBe(1);
    expect(s5Before?.notes).toBe(1);

    // Phase B: full texts arrive -> zero days re-bucketed (exact summary object identity preserved!).
    const phaseB = reader({
      files,
      texts: fullTexts,
      navMeta,
      timeZone: 'Asia/Tokyo',
    });
    expect(phaseB.activeDays).toEqual(['2026-08-02', '2026-08-03', '2026-08-05']);
    expect(phaseB.getSummary('2026-08-02')).toBe(s2Before);
    expect(phaseB.getSummary('2026-08-03')).toBe(s3Before);
    expect(phaseB.getSummary('2026-08-05')).toBe(s5Before);
    // Hydrated view now exposes full excerpts after Phase B.
    expect(phaseB.hydrateDayCreations('2026-08-02').notes[0]?.excerpt).toContain('Body text here.');
  });
});
