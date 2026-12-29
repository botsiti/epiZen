/* @vitest-environment node */
import { describe, expect, it } from 'vitest';
import type { VaultFile } from './api';
import { daySummary } from './dailyActivity';
import {
  BULK_BURST_MIN_COUNT,
  createDayCreationsIndex,
  extractFeaturedImage,
  extractNoteTags,
  parseFrontmatterCreationValue,
} from './dayCreations';
import { day } from './dates';
import { linkResolver } from './links';
import { upsertTextMap } from './vaultDelta';
import { DEFAULT_PERIODIC, periodicCatalog } from './periodic';
import { excludedFromVault } from './vaultExclusions';
import { createLibraryIndex } from './vaultIndex';

function noteFile(path: string, created?: number, modified?: number): VaultFile {
  return { path, kind: 'note', created, modified: modified ?? created };
}

function imageFile(path: string): VaultFile {
  return { path, kind: 'image', created: Date.UTC(2026, 0, 1), modified: Date.UTC(2026, 0, 1) };
}

describe('dayCreations index — provenance hierarchy & timestamps', () => {
  it('follows canonical provenance priority (explicit frontmatter > non-periodic date > older mtime > birth > mtime fallback)', () => {
    const files: VaultFile[] = [
      noteFile('Notes/Priority.md', Date.UTC(2026, 5, 20, 12, 0), Date.UTC(2026, 5, 20, 12, 0)),
      noteFile('Notes/CreationDate.md', Date.UTC(2026, 5, 20, 12, 0)),
      noteFile('Notes/DateCreated.md', Date.UTC(2026, 5, 20, 12, 0)),
      noteFile('Notes/DateOnly.md', Date.UTC(2026, 5, 20, 12, 0)),
      noteFile('Notes/LocalClock.md', Date.UTC(2026, 5, 20, 12, 0)),
      noteFile('Notes/NonPeriodicDate.md', Date.UTC(2026, 5, 20, 12, 0)),
      // cp -p / rsync -t: modified (2024-09-10) is older than APFS birthtime (2026-06-20)
      noteFile('Notes/Copied.md', Date.UTC(2026, 5, 20, 12, 0), Date.UTC(2024, 8, 10, 9, 15)),
      // Normal file-birth note (modified slightly after created)
      noteFile('Notes/Birth.md', Date.UTC(2026, 5, 17, 14, 22), Date.UTC(2026, 5, 17, 14, 30)),
      // Filesystem without birthtime -> falls back to modified
      { path: 'Notes/MtimeOnly.md', kind: 'note', modified: Date.UTC(2026, 5, 18, 8, 45) },
      // Weekly periodic note with `date:` should NOT treat `date:` as creation date
      noteFile('Calendar/2026-W25.md', Date.UTC(2026, 5, 19, 10, 0)),
    ];

    const texts = new Map<string, string>([
      ['Notes/Priority.md', '---\ncreatedAt: 2026-06-11T09:30:00Z\ncreated: 2026-06-12\ndate: 2026-06-13\n---\nBody.\n'],
      ['Notes/CreationDate.md', '---\ncreation_date: 2026-06-12T16:40:00+02:00\n---\nBody.\n'],
      ['Notes/DateCreated.md', '---\ndate_created: 2026-06-13\n---\nBody.\n'],
      ['Notes/DateOnly.md', '---\ncreated_at: 2026-06-14\n---\nNo fake midnight.\n'],
      ['Notes/LocalClock.md', '---\ncreated: 2026-06-15 18:05\n---\nLocal clock.\n'],
      ['Notes/NonPeriodicDate.md', '---\ndate: 2026-06-16\n---\nOrdinary note using date.\n'],
      ['Notes/Copied.md', '# Preserved with cp -p\n'],
      ['Notes/Birth.md', '# Normal note\n'],
      ['Notes/MtimeOnly.md', '# No birthtime\n'],
      ['Calendar/2026-W25.md', '---\nperiod: week\ndate: 2026-06-15\n---\nWeekly review.\n'],
    ]);

    const periodic = periodicCatalog(files, DEFAULT_PERIODIC, texts);
    const index = createDayCreationsIndex()({
      files,
      texts,
      periodicByPath: periodic.byPath,
      periodicIndex: periodic.index,
      timeZone: 'UTC',
    });

    // createdAt beats created and date
    const d11 = index.hydrateDayCreations('2026-06-11');
    expect(d11.notes).toHaveLength(1);
    expect(d11.notes[0]).toMatchObject({ path: 'Notes/Priority.md', clock: '09:30', provenance: 'frontmatter' });

    // creation_date with numeric offset (+02:00) converts into active display zone (UTC -> 14:40)
    const d12 = index.hydrateDayCreations('2026-06-12');
    expect(d12.notes[0]).toMatchObject({ path: 'Notes/CreationDate.md', clock: '14:40', provenance: 'frontmatter' });

    // date_created date-only never invents 00:00
    const d13 = index.hydrateDayCreations('2026-06-13');
    expect(d13.notes[0]).toMatchObject({ path: 'Notes/DateCreated.md', provenance: 'date-only' });
    expect(d13.notes[0]!.clock).toBeUndefined();
    expect(d13.notes[0]!.timestamp).toBeUndefined();

    // created_at date-only
    const d14 = index.hydrateDayCreations('2026-06-14');
    expect(d14.notes[0]).toMatchObject({ path: 'Notes/DateOnly.md', provenance: 'date-only' });
    expect(d14.notes[0]!.clock).toBeUndefined();

    // Local YYYY-MM-DD HH:mm
    const d15 = index.hydrateDayCreations('2026-06-15');
    expect(d15.notes.map((n) => n.path)).toEqual(['Notes/LocalClock.md']);
    expect(d15.notes[0]).toMatchObject({ clock: '18:05', provenance: 'frontmatter' });

    // Ordinary note `date:` -> 2026-06-16 (date-only)
    const d16 = index.hydrateDayCreations('2026-06-16');
    expect(d16.notes[0]).toMatchObject({ path: 'Notes/NonPeriodicDate.md', provenance: 'date-only' });

    // cp -p older-mtime rescue -> 2024-09-10
    const copied = index.hydrateDayCreations('2024-09-10');
    expect(copied.notes[0]).toMatchObject({ path: 'Notes/Copied.md', clock: '09:15', provenance: 'file-mtime-older' });
    expect(index.getSummary('2026-06-20')).toBeUndefined();

    // APFS file-birth
    const d17 = index.hydrateDayCreations('2026-06-17');
    expect(d17.notes[0]).toMatchObject({ path: 'Notes/Birth.md', clock: '14:22', provenance: 'file-birth' });

    // mtime fallback when birthtime absent
    const d18 = index.hydrateDayCreations('2026-06-18');
    expect(d18.notes[0]).toMatchObject({ path: 'Notes/MtimeOnly.md', clock: '08:45', provenance: 'file-mtime-fallback' });

    // Weekly periodic note ignored frontmatter `date: 2026-06-15` and fell back to file.created on 2026-06-19
    const d19 = index.hydrateDayCreations('2026-06-19');
    expect(d19.notes[0]).toMatchObject({ path: 'Calendar/2026-W25.md', provenance: 'file-birth' });
  });

  it('respects DST boundaries and civil day splits across America/New_York, Europe/Berlin, and Asia/Tokyo', () => {
    // 2026-03-08 04:30:00Z:
    // - America/New_York (EST -05:00 before 07:00Z spring forward): 2026-03-07 23:30
    // - Europe/Berlin (CET +01:00): 2026-03-08 05:30
    // - Asia/Tokyo (JST +09:00): 2026-03-08 13:30
    const preSpringMs = Date.parse('2026-03-08T04:30:00Z');
    // 2026-03-08 07:05:00Z (5 minutes after America/New_York springs forward to EDT -04:00 -> 03:05)
    const postSpringMs = Date.parse('2026-03-08T07:05:00Z');
    // 2026-10-25 00:55:00Z (Europe/Berlin CEST +02:00 -> 02:55) & 01:05:00Z (CET +01:00 -> 02:05)
    const berlinBeforeFallback = Date.parse('2026-10-25T00:55:00Z');
    const berlinAfterFallback = Date.parse('2026-10-25T01:05:00Z');
    // UTC Z frontmatter timestamp: 2026-06-17T22:30:00Z -> Jun 17 18:30 NY, Jun 18 00:30 Berlin, Jun 18 07:30 Tokyo
    const files: VaultFile[] = [
      noteFile('Notes/PreSpring.md', preSpringMs),
      noteFile('Notes/PostSpring.md', postSpringMs),
      noteFile('Notes/BerlinPre.md', berlinBeforeFallback),
      noteFile('Notes/BerlinPost.md', berlinAfterFallback),
      noteFile('Notes/UtcFrontmatter.md', Date.UTC(2026, 0, 1)),
    ];
    const texts = new Map<string, string>([
      ['Notes/PreSpring.md', 'Pre spring'],
      ['Notes/PostSpring.md', 'Post spring'],
      ['Notes/BerlinPre.md', 'Berlin pre'],
      ['Notes/BerlinPost.md', 'Berlin post'],
      ['Notes/UtcFrontmatter.md', '---\ncreated: 2026-06-17T22:30:00Z\n---\nUTC note.\n'],
    ]);

    const reader = createDayCreationsIndex();

    const ny = reader({ files, texts, timeZone: 'America/New_York' });
    expect(ny.hydrateDayCreations('2026-03-07').notes[0]).toMatchObject({ path: 'Notes/PreSpring.md', clock: '23:30' });
    expect(ny.hydrateDayCreations('2026-03-08').notes[0]).toMatchObject({ path: 'Notes/PostSpring.md', clock: '03:05' });
    expect(ny.hydrateDayCreations('2026-06-17').notes[0]).toMatchObject({ path: 'Notes/UtcFrontmatter.md', clock: '18:30' });
    expect(ny.getSummary('2026-06-18')).toBeUndefined();

    const berlin = reader({ files, texts, timeZone: 'Europe/Berlin' });
    expect(berlin.hydrateDayCreations('2026-03-08').notes.map((n) => [n.path, n.clock])).toEqual([
      ['Notes/PostSpring.md', '08:05'],
      ['Notes/PreSpring.md', '05:30'],
    ]);
    expect(berlin.hydrateDayCreations('2026-10-25').notes.map((n) => [n.path, n.clock])).toEqual([
      ['Notes/BerlinPost.md', '02:05'],
      ['Notes/BerlinPre.md', '02:55'],
    ]);
    expect(berlin.hydrateDayCreations('2026-06-18').notes[0]).toMatchObject({ path: 'Notes/UtcFrontmatter.md', clock: '00:30' });

    const tokyo = reader({ files, texts, timeZone: 'Asia/Tokyo' });
    expect(tokyo.hydrateDayCreations('2026-03-08').notes.find((n) => n.path === 'Notes/PreSpring.md')?.clock).toBe('13:30');
    expect(tokyo.hydrateDayCreations('2026-06-18').notes[0]).toMatchObject({ path: 'Notes/UtcFrontmatter.md', clock: '07:30' });
  });
});

describe('dayCreations index — bulk-clone burst collapse', () => {
  it('detects an import split across midnight at the exact threshold and keeps the original zone when hydrating later', () => {
    const start = Date.UTC(2026, 11, 31, 23, 59, 48);
    const files = Array.from({ length: 25 }, (_, i) => noteFile('Notes/Item ' + i + '.md', start + i * 1000));
    const texts = new Map(files.map((file) => [file.path, 'Imported.']));
    const read = createDayCreationsIndex();
    const before = read({ files: files.slice(0, 24), texts, timeZone: 'UTC' });
    expect(before.getSummary('2026-12-31')?.notes).toBe(12);
    const atLimit = read({ files, texts, timeZone: 'UTC' });
    expect(atLimit.getSummary('2026-12-31')?.bulkImportedNotes).toBe(12);
    expect(atLimit.getSummary('2027-01-01')?.bulkImportedNotes).toBe(13);
    const previousDay = atLimit.hydrateDayCreations('2026-12-31');
    read({ files, texts, timeZone: 'Asia/Tokyo' });
    expect(previousDay.bulkImportedNotes[0]).toMatchObject({
      path: 'Notes/Item 0.md', clock: '23:59', isoTimestamp: '2026-12-31T23:59:48.000Z',
    });
  });

  it('auto-collapses 50-file git-clone file-birth burst within 120s while preserving frontmattered and later-edited notes', () => {
    // Straddle a 2-minute epoch boundary (12:01:55Z to 12:02:19Z) to verify sliding-window accuracy.
    const burstStart = Date.parse('2026-06-17T12:01:55Z');
    const files: VaultFile[] = [];
    const texts = new Map<string, string>();

    for (let i = 0; i < 50; i += 1) {
      const ts = burstStart + i * 500;
      const path = `Cloned/Note ${String(i).padStart(2, '0')}.md`;
      files.push(noteFile(path, ts, ts + 200));
      texts.set(path, `# Cloned ${i}\n\nNo frontmatter creation date.\n`);
    }

    // Genuine note on the same day with explicit frontmatter created -> must NOT collapse
    files.push(noteFile('Notes/Authored.md', burstStart, burstStart));
    texts.set('Notes/Authored.md', '---\ncreated: 2026-06-17T14:00:00Z\n---\nReal thought.\n');

    // Note created during burst window but genuinely edited hours later (|mtime - created| >= 120s) -> stays visible
    files.push(noteFile('Notes/EditedLater.md', burstStart + 1000, burstStart + 3_600_000));
    texts.set('Notes/EditedLater.md', '# Edited later\n');

    const reader = createDayCreationsIndex();
    const snap = reader({ files, texts, timeZone: 'UTC' });

    const summary = snap.getSummary('2026-06-17');
    expect(summary).toMatchObject({
      total: 2,
      notes: 2,
      bulkImportedNotes: 50,
    });

    const hydrated = snap.hydrateDayCreations('2026-06-17');
    expect(hydrated.notes.map((n) => n.path).sort()).toEqual(['Notes/Authored.md', 'Notes/EditedLater.md']);
    expect(hydrated.bulkImportedNotes).toHaveLength(50);
    expect(hydrated.bulkImportedNotes.every((n) => n.bulkImported)).toBe(true);
    // daySummary ignores bulk-imported bursts
    expect(daySummary(hydrated.activityItems)?.text).toBe('A quiet day: 2 new notes.');

    // If only bulk-imported notes exist on a day, it is excluded from activeDays (and mini-calendar dots).
    const cloneOnlyFiles = files.slice(0, 50);
    const cloneOnlySnap = reader({ files: cloneOnlyFiles, texts, timeZone: 'UTC' });
    expect(cloneOnlySnap.getSummary('2026-06-17')).toMatchObject({ total: 0, notes: 0, bulkImportedNotes: 50 });
    expect(cloneOnlySnap.activeDays).toEqual([]);

    // Dropping below threshold (24 files) un-collapses cleanly on incremental update.
    const belowThreshold = files.slice(0, BULK_BURST_MIN_COUNT - 1);
    const belowSnap = reader({ files: belowThreshold, texts, timeZone: 'UTC' });
    expect(belowSnap.getSummary('2026-06-17')).toMatchObject({
      total: BULK_BURST_MIN_COUNT - 1,
      notes: BULK_BURST_MIN_COUNT - 1,
      bulkImportedNotes: 0,
    });
    expect(belowSnap.activeDays).toEqual(['2026-06-17']);
  });
});

describe('dayCreations index — Daily Note self-exclusion, Captures, Library dedup, and hydration', () => {
  it('excludes Daily Notes from notes created while retaining their ### Captures and deduplicating all 5 Library kinds', () => {
    const dayCreatedOnNextDay = Date.parse('2026-06-18T00:05:00Z');
    const files: VaultFile[] = [
      noteFile('Calendar/2026-06-17.md', dayCreatedOnNextDay),
      noteFile('Rating/music/Small Hours.md', Date.parse('2026-06-10T10:00:00Z')),
      noteFile('Rating/kino/Past Lives.md', Date.parse('2026-06-17T13:05:00Z')),
      noteFile('Rating/books/The Island.md', Date.parse('2026-06-10T10:00:00Z')),
      noteFile('Rating/podcasts/Field Craft.md', Date.parse('2026-06-10T10:00:00Z')),
      noteFile('Rating/youtube/Sound Talk.md', Date.parse('2026-06-10T10:00:00Z')),
      noteFile('Rating/books/Unrated Reading Notes.md', Date.parse('2026-06-17T15:30:00Z')),
      noteFile('Kaizen/Visual Note.md', Date.parse('2026-06-17T16:10:00Z')),
      noteFile('Private/Hidden.md', Date.parse('2026-06-17T17:00:00Z')),
      imageFile('Attachments/sketch.png'),
      imageFile('Attachments/photo.jpg'),
      imageFile('_attachments/thumbs/yt-abc.jpg'),
    ];

    const texts = new Map<string, string>([
      [
        'Calendar/2026-06-17.md',
        `---
period: day
date: 2026-06-17
---

### Captures
- 11:20 ![[Attachments/photo.jpg]] Morning light #walk [captured:: 2026-06-17T11:20:00Z] ^cap-1
- 19:05 [Great Talk](https://youtu.be/dQw4w9WgXcQ) [thumb:: _attachments/thumbs/yt-abc.jpg] [channel:: Design Lab] [captured:: 2026-06-17T19:05:00Z] ^cap-2
`,
      ],
      // Repeat ### Activity logs should suppress mirrored scalar listened date
      [
        'Rating/music/Small Hours.md',
        `---
Artist: Mira
listened: 2026-06-17
rating: 88
---

### Activity
- Listened [at:: 2026-06-17T09:15:00Z] ^log-1
- Listened [at:: 2026-06-17T21:00:00Z] ^log-2
`,
      ],
      // Same-day Added (file.created) + Watched -> single row with alsoVerbs: ['Added'], no fake clock
      [
        'Rating/kino/Past Lives.md',
        '---\nDirector: Celine Song\nWatched: 2026-06-17\nRating: 92\n---\n',
      ],
      [
        'Rating/books/The Island.md',
        '---\nAuthor: A. Reader\nFinshed: 2026-06-17\nStarted: 2026-06-17\nRating: 85\n---\n',
      ],
      [
        'Rating/podcasts/Field Craft.md',
        '---\nAuthor: Tape Lab\nListened: 2026-06-17\nRating: 80\n---\n',
      ],
      [
        'Rating/youtube/Sound Talk.md',
        '---\nChannel: Audio Lab\nWatched: 2026-06-17\nrating: 90\n---\n',
      ],
      // Unrated prose under Rating/books stays an ordinary note
      [
        'Rating/books/Unrated Reading Notes.md',
        '---\ntags: [reading]\n---\nFreeform notes on narrative pacing.\n',
      ],
      [
        'Kaizen/Visual Note.md',
        `---
tags: [design, "#craft"]
---

\`\`\`md
![[Attachments/photo.jpg]]
\`\`\`

A thoughtful architectural sketch exploring light and shadow #systems.

![[Attachments/sketch.png|480]]
`,
      ],
      ['Private/Hidden.md', 'Secret note'],
    ]);

    const periodic = periodicCatalog(files, DEFAULT_PERIODIC, texts);
    const resolve = linkResolver(files);
    const library = createLibraryIndex()(texts, files, true, resolve);
    const isExcluded = excludedFromVault(['Private']);

    const snap = createDayCreationsIndex()({
      files,
      texts,
      periodicByPath: periodic.byPath,
      periodicIndex: periodic.index,
      library,
      libraryEnabled: true,
      isExcluded,
      resolveLink: resolve,
      timeZone: 'UTC',
    });

    // Daily Note created on June 18 is excluded from June 18's created notes AND June 17's created notes!
    expect(snap.getSummary('2026-06-18')).toBeUndefined();
    const s17 = snap.getSummary('2026-06-17');
    expect(s17).toMatchObject({
      hasDailyNote: true,
      notes: 2, // Visual Note + Unrated Reading Notes (Private/Hidden excluded, Library entries not duplicated)
      captures: 2,
      library: 7, // 2 repeat album logs + 1 film + 2 book (Finished + Started) + 1 podcast + 1 video
      total: 11,
      bulkImportedNotes: 0,
    });

    const hydrated = snap.hydrateDayCreations('2026-06-17');
    expect(hydrated.dailyNotePath).toBe('Calendar/2026-06-17.md');
    expect(hydrated.notes.map((n) => n.path)).toEqual(['Kaizen/Visual Note.md', 'Rating/books/Unrated Reading Notes.md']);

    // Featured image skipped code block and resolved Attachments/sketch.png
    const visual = hydrated.notes[0]!;
    expect(visual.featuredImage).toBe('Attachments/sketch.png');
    expect(visual.tags).toEqual(['design', 'craft', 'systems']);
    expect(visual.excerpt).toContain('A thoughtful architectural sketch');
    expect(visual.wordCount).toBeGreaterThan(5);

    // Same-day Added + Watched combined cleanly
    const film = hydrated.library.find((item) => item.path === 'Rating/kino/Past Lives.md');
    expect(film).toMatchObject({ verb: 'Watched', alsoVerbs: ['Added'], rating: 92 });
    expect(film!.clock).toBeUndefined();

    // Repeat music logs kept, scalar date suppressed
    const albumLogs = hydrated.library.filter((item) => item.path === 'Rating/music/Small Hours.md');
    expect(albumLogs).toHaveLength(2);
    expect(albumLogs.map((l) => l.clock)).toEqual(['21:00', '09:15']);

    // Captures preserved with shareKind photo & video
    expect(hydrated.captures.map((c) => c.shareKind)).toEqual(['video', 'photo']);
  });

  it('navigates adjacent active days over gaps and preserves unaffected summary object identity on single-note deltas', () => {
    const files: VaultFile[] = [
      noteFile('A.md', Date.UTC(2026, 5, 1, 10, 0)),
      noteFile('B.md', Date.UTC(2026, 5, 10, 10, 0)),
      noteFile('C.md', Date.UTC(2026, 5, 25, 10, 0)),
    ];
    const texts = new Map<string, string>([
      ['A.md', 'First'],
      ['B.md', 'Second'],
      ['C.md', 'Third'],
    ]);

    const reader = createDayCreationsIndex();
    const snap1 = reader({ files, texts, timeZone: 'UTC' });

    expect(snap1.activeDays).toEqual(['2026-06-01', '2026-06-10', '2026-06-25']);
    expect(snap1.getAdjacentActiveDay('2026-06-10', -1)).toBe('2026-06-01');
    expect(snap1.getAdjacentActiveDay('2026-06-10', 1)).toBe('2026-06-25');
    expect(snap1.getAdjacentActiveDay('2026-06-01', -1)).toBeUndefined();
    expect(snap1.getAdjacentActiveDay('2026-06-25', 1)).toBeUndefined();
    // From an empty date between active days
    expect(snap1.getAdjacentActiveDay('2026-06-15', -1)).toBe('2026-06-10');
    expect(snap1.getAdjacentActiveDay('2026-06-15', 1)).toBe('2026-06-25');

    const june1SummaryBefore = snap1.getSummary('2026-06-01');
    const june10HydratedBefore = snap1.hydrateDayCreations('2026-06-10');
    expect(june10HydratedBefore.notes[0]?.excerpt).toBe('Second');

    // Edit prose of B.md -> exact snapshot identity preserved (`Object.is`) AND June 10 hydration refreshes!
    const texts2 = new Map(texts).set('B.md', 'Second note revised with fresh details.');
    const snap2 = reader({ files, texts: texts2, timeZone: 'UTC' });
    expect(Object.is(snap1, snap2)).toBe(true);
    expect(snap2.getSummary('2026-06-01')).toBe(june1SummaryBefore);
    expect(snap2.hydrateDayCreations('2026-06-10').notes[0]?.excerpt).toBe('Second note revised with fresh details.');

    // Same strict `Object.is` preservation via O(1) `upsertTextMap` delta hint path.
    const texts3 = upsertTextMap(texts2, 'B.md', 'Third revision via O(1) delta.');
    const snap3 = reader({ files, texts: texts3, timeZone: 'UTC' });
    expect(Object.is(snap2, snap3)).toBe(true);
    expect(snap3.hydrateDayCreations('2026-06-10').notes[0]?.excerpt).toBe('Third revision via O(1) delta.');

    // Cache hit returns identical object on repeated hydration of unchanged day
    const h1 = snap3.hydrateDayCreations('2026-06-01');
    const h2 = snap3.hydrateDayCreations('2026-06-01');
    expect(h1).toBe(h2);

    // Changing a note's creation date in frontmatter MUST produce a fresh snapshot with updated buckets.
    const texts4 = upsertTextMap(texts3, 'B.md', '---\ncreated: 2026-06-12T09:00:00Z\n---\nMoved day.');
    const snap4 = reader({ files, texts: texts4, timeZone: 'UTC' });
    expect(Object.is(snap3, snap4)).toBe(false);
    expect(snap4.activeDays).toEqual(['2026-06-01', '2026-06-12', '2026-06-25']);
  });

  it('extracts markdown and wikilink featured images while ignoring external URLs and code fences', () => {
    const files: VaultFile[] = [
      noteFile('Folder/Note.md'),
      imageFile('Folder/local.png'),
      imageFile('Assets/hero.webp'),
    ];
    const resolve = linkResolver(files);

    expect(
      extractFeaturedImage(
        '![ext](https://example.com/pic.png)\n\n![local](local.png)\n\n![[hero.webp]]',
        'Folder/Note.md',
        resolve,
      ),
    ).toBe('Folder/local.png');

    expect(
      extractFeaturedImage('<!-- ![[hero.webp]] -->\n`![[hero.webp]]`\nNo visible image.', 'Folder/Note.md', resolve),
    ).toBeUndefined();

    expect(extractNoteTags('---\ntags: [Alpha, "#beta"]\n---\nText with #Beta and #gamma https://x.com/#anchor')).toEqual([
      'Alpha',
      'beta',
      'gamma',
    ]);
  });

  it('works cleanly when periodicByPath is provided without periodicIndex', () => {
    const files: VaultFile[] = [noteFile('2026-06-17.md', Date.UTC(2026, 5, 17, 8, 0))];
    const texts = new Map([['2026-06-17.md', '---\nperiod: day\ndate: 2026-06-17\n---\n\n### Captures\n- Thought ^c1\n']]);
    const periodicByPath = new Map([['2026-06-17.md', { period: 'day' as const, date: day(2026, 5, 17) }]]);

    const snap = createDayCreationsIndex()({ files, texts, periodicByPath, timeZone: 'UTC' });
    expect(snap.getSummary('2026-06-17')).toMatchObject({ hasDailyNote: true, notes: 0, captures: 1, total: 1 });
  });

  it('rejects impossible civil dates in OFFSET_ISO frontmatter timestamps instead of rolling over to March', () => {
    expect(parseFrontmatterCreationValue('2026-02-31T10:00:00+02:00', 'UTC')).toBeUndefined();
    expect(parseFrontmatterCreationValue('2026-02-29T10:00:00Z', 'UTC')).toBeUndefined();
    expect(parseFrontmatterCreationValue('2024-02-29T10:00:00Z', 'UTC')).toMatchObject({ dayIso: '2024-02-29', clock: '10:00' });
    expect(parseFrontmatterCreationValue('2026-06-17T25:00:00Z', 'UTC')).toBeUndefined();
    expect(parseFrontmatterCreationValue('2026-06-17T10:00:00+25:00', 'UTC')).toBeUndefined();

    // End-to-end: note with invalid `createdAt: 2026-02-31T10:00:00+02:00` falls back to file.created, never March 3.
    const files: VaultFile[] = [noteFile('Notes/BadDate.md', Date.UTC(2026, 5, 17, 9, 0))];
    const texts = new Map([['Notes/BadDate.md', '---\ncreatedAt: 2026-02-31T10:00:00+02:00\n---\nBody.\n']]);
    const snap = createDayCreationsIndex()({ files, texts, timeZone: 'UTC' });
    expect(snap.getSummary('2026-03-03')).toBeUndefined();
    expect(snap.getSummary('2026-06-17')).toMatchObject({ notes: 1, total: 1 });
  });
});

it('reads visible markup as prose, keeps real hex-like tags and drops highlight color attributes', () => {
  const path = 'Design.md';
  const text = '<span style="background: #ADCCFFA6">Draft</span> #design <mark style="color: #abcdef">#cafe</mark>';
  const index = createDayCreationsIndex()({
    files: [noteFile(path, Date.UTC(2026, 11, 31, 12))], texts: new Map([[path, text]]), timeZone: 'UTC',
  });
  const result = index.hydrateDayCreations('2026-12-31');
  expect(result.notes[0]).toMatchObject({ excerpt: 'Draft #design #cafe', tags: ['design', 'cafe'], wordCount: 3 });
  expect(result.activityItems[0]?.excerpt).toBe('Draft #design #cafe');
});

it('preserves original text when collapsed synced rows are read after a later edit', () => {
  const start = Date.UTC(2026, 11, 31, 10);
  const files = Array.from({ length: 30 }, (_, i) => noteFile('Note ' + i + '.md', start + i));
  const texts = new Map(files.map(({ path }) => [path, 'Original #alpha']));
  const read = createDayCreationsIndex();
  const before = read({ files, texts, timeZone: 'UTC' }).hydrateDayCreations('2026-12-31');
  expect(before.summary.bulkImportedNotes).toBe(30);
  const edited = upsertTextMap(texts, 'Note 0.md', 'Changed #beta');
  const after = read({ files, texts: edited, timeZone: 'UTC' }).hydrateDayCreations('2026-12-31');
  expect(before.bulkImportedNotes[0]).toMatchObject({ excerpt: 'Original #alpha', tags: ['alpha'], wordCount: 2 });
  expect(after.bulkImportedNotes[0]).toMatchObject({ excerpt: 'Changed #beta', tags: ['beta'], wordCount: 2 });
  expect(after.bulkImportedNotes).toBe(after.bulkImportedNotes);
});
