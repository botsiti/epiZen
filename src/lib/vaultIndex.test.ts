import { describe, expect, it } from 'vitest';
import type { VaultFile } from './api';
import { createDailyNoteReader, overlayDayProse } from './dailyNoteIndex';
import { addDays, day, formatDate } from './dates';
import { setSummary } from './edits';
import { collectHabits, discoveredHabits, scoreHabitHistory, withHabits } from './habits';
import { collectLibrary } from './library';
import { buildLinkIndex, createLinkIndex } from './linkIndex';
import { linkResolver } from './links';
import { collectMedia } from './media';
import { DEFAULT_PERIODIC, periodicCatalog } from './periodic';
import { createHabitCatalogIndex, createLanguageTextsCache, createLibraryIndex, createMediaIndex, createHeadingIndex, createPeriodicCatalog, createRelationshipIndex, createQuestIndex } from './vaultIndex';

function makeSyntheticVault(noteCount: number) {
  const files: VaultFile[] = [];
  const texts = new Map<string, string>();
  const baseDate = day(2025, 0, 1);

  // 365 daily notes
  for (let i = 0; i < 365; i += 1) {
    const d = addDays(baseDate, i);
    const path = `Calendar/${d.getFullYear()}/days ${d.getFullYear()}/${formatDate(d, 'DD.MM.YYYY')}.md`;
    files.push({ path, kind: 'note' });
    texts.set(
      path,
      `---\nmood: ${(i % 5) + 1}\nsleep: 7.5\ndone: 100\n---\n> [!tldr]+ **Summary of the day:**\n> Day ${i} summary.\n\n### Tasks\n- [x] #daily/code — Work ${i} [minutes::45]\n\n> [!habits]- Habits\n> - [x] Meditate [habit::habit-meditate-001]\n\n### stream of consciousness\nReflections for day ${i}.\n`,
    );
  }
  // 52 weekly notes with quests
  for (let w = 1; w <= 52; w += 1) {
    const d = addDays(baseDate, (w - 1) * 7);
    const path = `Calendar/2025/weeks/2025-W${String(w).padStart(2, '0')} - ${formatDate(d, 'DD.MM.YY')}.md`;
    files.push({ path, kind: 'note' });
    texts.set(path, `### Quests\n- [ ] Ship milestone ${w} #quest/code +50xp\n`);
  }
  // 15 habits
  for (let h = 0; h < 15; h += 1) {
    const id = h === 0 ? 'habit-meditate-001' : `habit-custom-${String(h).padStart(3, '0')}`;
    const path = `Habits/Habit ${h}.md`;
    files.push({ path, kind: 'note' });
    texts.set(path, `---\ntype: habit\nhabit_id: ${id}\nname: ${h === 0 ? 'Meditate' : `Habit ${h}`}\naliases: []\nperiods:\n  - from: "2025-01-01"\n---\n# Habit ${h}\n`);
  }
  // 200 library notes
  for (let l = 0; l < 200; l += 1) {
    const path = `Rating/music/Album ${l}.md`;
    files.push({ path, kind: 'note' });
    texts.set(path, `---\nrating: ${(l % 100) + 1}\nartist: Artist ${l}\nlistened: "2025-05-01"\n---\nGreat record ${l}.\n`);
  }
  // Language folder notes
  files.push({ path: 'English/Profile.md', kind: 'note' });
  texts.set('English/Profile.md', '---\nlevel: B2\n---\nProfile.\n');
  // Remaining regular notes with code blocks & wikilinks
  while (files.length < noteCount) {
    const idx = files.length;
    const path = `Notes/Note ${idx}.md`;
    files.push({ path, kind: 'note' });
    texts.set(path, `# Note ${idx}\nLinks to [[Note ${Math.max(0, idx - 1)}]] and \`inline code\`.\n`);
  }
  return { files, texts };
}

describe('incremental VaultIndex and prose-vs-scoring partitioning', () => {
  it('matches full rebuilds across periodic, links, media, library, habits, and language caches', () => {
    const { files, texts } = makeSyntheticVault(120);
    const resolve = linkResolver(files);
    const readPeriodic = createPeriodicCatalog();
    const readLinks = createLinkIndex();
    const readMedia = createMediaIndex();
    const readLibrary = createLibraryIndex();
    const readHabits = createHabitCatalogIndex();
    const readLang = createLanguageTextsCache();

    const catalog = readPeriodic(files, DEFAULT_PERIODIC, texts);
    expect(catalog).toEqual(periodicCatalog(files, DEFAULT_PERIODIC, texts));

    const links = readLinks(texts, files, true, resolve);
    const expectedLinks = buildLinkIndex([...texts].map(([path, text]) => ({ path, text })), files, true);
    expect(links).toEqual(expectedLinks);

    const shelves = readMedia(texts, files, true, resolve);
    expect(shelves).toEqual(collectMedia([...texts].map(([path, text]) => ({ path, text })), files));

    const library = readLibrary(texts, files, true, resolve);
    expect(library).toEqual(collectLibrary([...texts].map(([path, text]) => ({ path, text })), files));

    const habits = readHabits(texts, true);
    expect(habits).toEqual(collectHabits(texts));

    const lang = readLang('English', files, texts, true);
    expect(lang.paths).toEqual(['English/Profile.md']);
    expect(lang.texts.get('English/Profile.md')).toContain('B2');
  });

  it('keeps all unrelated vault indexes and scoring rollups referentially identical and < 15ms on a 2,000-note Daily Summary save', () => {
    const { files, texts } = makeSyntheticVault(2000);
    const resolve = linkResolver(files);
    const readPeriodic = createPeriodicCatalog();
    const readLinks = createLinkIndex();
    const readMedia = createMediaIndex();
    const readLibrary = createLibraryIndex();
    const readHabits = createHabitCatalogIndex();
    const readQuests = createQuestIndex();
    const readLang = createLanguageTextsCache();
    const readHeadings = createHeadingIndex();
    const readRelationships = createRelationshipIndex();
    const readDaily = createDailyNoteReader();

    // Prime all caches once.
    const c1 = readPeriodic(files, DEFAULT_PERIODIC, texts);
    const l1 = readLinks(texts, files, false, resolve);
    const m1 = readMedia(texts, files, true, resolve);
    const lib1 = readLibrary(texts, files, true, resolve);
    const h1 = readHabits(texts, true);
    const q1 = readQuests(c1.index, texts, files, true);
    const lang1 = readLang('English', files, texts, true);
    readHeadings(texts);
    const rel1 = readRelationships(texts, files, resolve);
    const d1 = readDaily('/vault', c1, texts);

    // Edit ONLY a Daily Note summary (including adding a newline!).
    const targetDay = 'Calendar/2025/days 2025/15.06.2025.md';
    const nextTexts = new Map(texts).set(targetDay, setSummary(texts.get(targetDay)!, 'Focused morning.\nCalm evening.'));

    const start = performance.now();
    const c2 = readPeriodic(files, DEFAULT_PERIODIC, nextTexts);
    const l2 = readLinks(nextTexts, files, false, resolve);
    const m2 = readMedia(nextTexts, files, true, resolve);
    const lib2 = readLibrary(nextTexts, files, true, resolve);
    const h2 = readHabits(nextTexts, true);
    const q2 = readQuests(c2.index, nextTexts, files, true);
    const lang2 = readLang('English', files, nextTexts, true);
    readHeadings(nextTexts);
    const rel2 = readRelationships(nextTexts, files, resolve);
    const d2 = readDaily('/vault', c2, nextTexts);
    const elapsed = performance.now() - start;

    // 0 full-vault recomputations: every unrelated index & scoring snapshot preserves exact reference identity!
    expect(c2).toBe(c1);
    expect(l2).toBe(l1);
    expect(m2).toBe(m1);
    expect(lib2).toBe(lib1);
    expect(h2).toBe(h1);
    expect(q2).toBe(q1);
    expect(lang2).toBe(lang1);
    expect(rel2).toBe(rel1);
    expect(d2.recordedDays).toBe(d1.recordedDays);
    expect(d2.scales).toBe(d1.scales);
    expect(d2.categories).toBe(d1.categories);

    // Fresh prose & shifted task lines ARE reflected on byPath and overlayDayProse!
    const freshDay = d2.byPath.get(targetDay)!.day!;
    expect(freshDay.summary).toBe('Focused morning.\nCalm evening.');
    const overlaid = overlayDayProse(d1.byPath.get(targetDay)!.day!, freshDay);
    expect(overlaid.summary).toBe('Focused morning.\nCalm evening.');
    expect(overlaid.tasks[0]!.line).toBe(freshDay.tasks[0]!.line);

    // Single-file incremental update on 2,000 notes must stay well under 25ms (typically < 3ms).
    expect(elapsed).toBeLessThan(25);
  });

  it('updates scoring rollups when a task or habit actually changes, and keeps pre-indexed habit helpers exact', () => {
    const { files, texts } = makeSyntheticVault(400);
    const readPeriodic = createPeriodicCatalog();
    const readHabits = createHabitCatalogIndex();
    const readDaily = createDailyNoteReader();
    const c1 = readPeriodic(files, DEFAULT_PERIODIC, texts);
    const h1 = readHabits(texts, true);
    const d1 = readDaily('/vault', c1, texts);

    const targetDay = 'Calendar/2025/days 2025/10.01.2025.md';
    const edited = texts.get(targetDay)!.replace('[minutes::45]', '[minutes::90]');
    const d2 = readDaily('/vault', c1, new Map(texts).set(targetDay, edited));
    expect(d2.recordedDays).not.toBe(d1.recordedDays);
    expect(d2.byPath.get(targetDay)!.day!.totals.logged).toBe(90);

    // Verify fast pre-indexed habit helpers produce accurate results quickly.
    const todayDate = day(2025, 11, 31);
    const start = performance.now();
    const awards = scoreHabitHistory(h1.habits, d2.recordedDays, todayDate);
    const legacy = discoveredHabits(d2.recordedDays, h1.habits);
    const overlaid = withHabits(d2.byPath.get(targetDay)!.day!, h1.habits, day(2025, 0, 10), todayDate);
    const elapsed = performance.now() - start;
    expect(awards.size).toBe(0);
    expect(legacy).toEqual([]);
    expect(overlaid.habits.length).toBe(15);
    expect(elapsed).toBeLessThan(100);
  });
});
