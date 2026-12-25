import { describe, expect, it } from 'vitest';
import { kindSpec, logMediaActivity, removeMediaActivity } from './library';
import type { VaultFile } from './api';
import {
  filterDailyActivity,
  hiddenActivitySummary,
  isoDayInZone,
  parseCapturesSection,
  projectDailyActivity,
  validateExternalUrl,
} from './dailyActivity';
import { day } from './dates';
import { excludedFromVault } from './vaultExclusions';

const DEC_17 = day(2026, 11, 17);

function note(path: string, created?: number): VaultFile {
  return { path, kind: 'note', created, modified: created };
}

describe('dailyActivity projection', () => {
  it('projects all five Library kinds including videos and honest untimed dates', () => {
    const files: VaultFile[] = [
      note('Calendar/2026-12-17.md', Date.parse('2026-12-17T08:00:00-05:00')),
      note('Rating/music/Small Hours.md', Date.parse('2026-12-10T10:00:00-05:00')),
      note('Rating/kino/Past Lives.md', Date.parse('2026-12-10T10:00:00-05:00')),
      note('Rating/books/The Island.md', Date.parse('2026-12-10T10:00:00-05:00')),
      note('Rating/podcasts/Field Craft.md', Date.parse('2026-12-10T10:00:00-05:00')),
      note('Rating/youtube/Sound Design Talk.md', Date.parse('2026-12-10T10:00:00-05:00')),
      note('Rating/books/Unrated Prose.md', Date.parse('2026-12-17T14:20:00-05:00')),
      note('Rating/books/Empty Rating.md', Date.parse('2026-12-17T13:02:00-05:00')),
    ];
    const texts = new Map<string, string>([
      ['Calendar/2026-12-17.md', '---\nperiod: day\ndate: 2026-12-17\n---\n'],
      ['Rating/music/Small Hours.md', '---\nArtist: Mira\nlistened: 2026-12-17\nrating: 88\n---\n'],
      ['Rating/kino/Past Lives.md', '---\nDirector: Celine Song\nWatched: 2026-12-17\nRating: 92\n---\n'],
      ['Rating/books/The Island.md', '---\nAuthor: A. Reader\nFinished: 2026-12-17\nStarted: 2026-12-17\nRating: 85\n---\n'],
      ['Rating/podcasts/Field Craft.md', '---\nAuthor: Tape Lab\nListened: 2026-12-17\nRating: 80\n---\n'],
      ['Rating/youtube/Sound Design Talk.md', '---\nChannel: Audio Lab\nWatched: 2026-12-17\nrating: 90\n---\n'],
      // No rating property -> stays ordinary note, not Library
      ['Rating/books/Unrated Prose.md', '---\nAuthor: Someone\n---\nJust notes.'],
      // Empty rating key -> counts as Library item (Added)
      ['Rating/books/Empty Rating.md', '---\nAuthor: L. Chen\nRating:\n---\n'],
    ]);

    const result = projectDailyActivity({
      date: DEC_17,
      dayPath: 'Calendar/2026-12-17.md',
      dayText: texts.get('Calendar/2026-12-17.md'),
      files,
      texts,
      timeZone: 'America/New_York',
    });

    // Viewed daily note is excluded
    expect(result.items.some((item) => item.path === 'Calendar/2026-12-17.md')).toBe(false);

    // All 5 kinds present
    const kinds = new Set(result.items.filter((i) => i.mediaKind).map((i) => i.mediaKind));
    expect(kinds).toEqual(new Set(['album', 'film', 'book', 'podcast', 'video']));

    // Book read-only Finished fallback + Started both appear untimed (no 00:00)
    const islandRows = result.items.filter((i) => i.path === 'Rating/books/The Island.md');
    expect(islandRows.map((r) => r.verb).sort()).toEqual(['Finished', 'Started']);
    for (const row of islandRows) {
      expect(row.clock).toBeUndefined();
      expect(row.provenance).toBe('date-only');
    }

    // Empty rating key -> Library Added with file-birth clock; prose without rating -> Created note
    const emptyRating = result.items.find((i) => i.path === 'Rating/books/Empty Rating.md');
    expect(emptyRating).toMatchObject({ category: 'library', verb: 'Added', clock: '13:02', provenance: 'file-birth' });
    const unrated = result.items.find((i) => i.path === 'Rating/books/Unrated Prose.md');
    expect(unrated).toMatchObject({ category: 'note', verb: 'Created', clock: '14:20' });
  });

  it('surfaces book Finshed vs Finished date conflicts privately in detail', () => {
    const files: VaultFile[] = [note('Rating/books/Dual.md', Date.parse('2026-12-01T10:00:00Z'))];
    const texts = new Map([
      ['Rating/books/Dual.md', '---\nAuthor: X\nFinshed: 2026-12-17\nFinished: 2026-12-16\nRating: 80\n---\n'],
    ]);
    const result = projectDailyActivity({ date: DEC_17, files, texts, timeZone: 'UTC' });
    expect(result.items).toHaveLength(1);
    expect(result.items[0]!.dateConflict).toContain('2026-12-17');
    expect(result.items[0]!.dateConflict).toContain('2026-12-16');
  });

  it('combines same-day Added and untimed Watched without attaching the Added clock to Watched', () => {
    const files: VaultFile[] = [
      note('Rating/kino/Arrival.md', Date.parse('2026-12-17T13:05:00-05:00')),
    ];
    const texts = new Map([
      ['Rating/kino/Arrival.md', '---\nDirector: Denis Villeneuve\nWatched: 2026-12-17\nRating: 95\n---\n'],
    ]);
    const result = projectDailyActivity({ date: DEC_17, files, texts, timeZone: 'America/New_York' });
    expect(result.items).toHaveLength(1);
    const row = result.items[0]!;
    expect(row.verb).toBe('Watched');
    expect(row.alsoVerbs).toEqual(['Added']);
    expect(row.clock).toBeUndefined();
    expect(row.details.some((d) => d.label === 'Also added' && d.value.includes('13:05'))).toBe(true);
  });

  it('keeps independently timed ### Activity repeat logs and suppresses the mirrored scalar date', () => {
    const files: VaultFile[] = [note('Rating/music/Kind of Blue.md', Date.parse('2026-01-01T10:00:00Z'))];
    const texts = new Map([
      [
        'Rating/music/Kind of Blue.md',
        `---
Artist: Miles Davis
listened: 2026-12-17
rating: 100
---

### Activity
- Listened [at:: 2026-12-17T09:15:00-05:00] ^log-morning
- Listened [at:: 2026-12-17T19:41:02-05:00] ^log-evening
`,
      ],
    ]);
    const result = projectDailyActivity({ date: DEC_17, files, texts, timeZone: 'America/New_York' });
    expect(result.items).toHaveLength(2);
    expect(result.items.map((r) => r.clock)).toEqual(['19:41', '09:15']);
    expect(result.items.every((r) => r.provenance === 'activity-log')).toBe(true);
  });

  it('handles duplicate titles safely for legacy daily media links and merges unique matches', () => {
    const files: VaultFile[] = [
      note('Calendar/2026-12-17.md', Date.parse('2026-12-17T08:00:00Z')),
      note('Rating/music/Eclipse.md', Date.parse('2026-12-01T08:00:00Z')),
      note('Rating/kino/Eclipse.md', Date.parse('2026-12-01T08:00:00Z')),
      note('Rating/music/Unique Album.md', Date.parse('2026-12-01T08:00:00Z')),
    ];
    const dayText = [
      '---',
      'date: 2026-12-17',
      '---',
      '**Listened:** [[Eclipse]]',
      '**Listened:** [[Unique Album]]',
    ].join('\n');
    const texts = new Map([
      ['Calendar/2026-12-17.md', dayText],
      ['Rating/music/Eclipse.md', '---\nArtist: A\nrating: 70\n---\n'],
      ['Rating/kino/Eclipse.md', '---\nDirector: B\nRating: 75\n---\n'],
      ['Rating/music/Unique Album.md', '---\nArtist: C\nlistened: 2026-12-17\nrating: 90\n---\n'],
    ]);
    const result = projectDailyActivity({
      date: DEC_17,
      dayPath: 'Calendar/2026-12-17.md',
      dayText,
      files,
      texts,
      timeZone: 'UTC',
    });
    // Unique Album merged into one row
    expect(result.items.filter((i) => i.title === 'Unique Album')).toHaveLength(1);
    // Duplicate-title Eclipse retained as an unresolved ambiguous link, not matched to either file
    const eclipse = result.items.find((i) => i.title === 'Eclipse');
    expect(eclipse).toBeDefined();
    expect(eclipse?.path).toBeUndefined();
    expect(eclipse?.details.some((d) => d.value.includes('Multiple notes'))).toBe(true);
  });

  it('groups notes by local civil day across UTC midnight and sorts DST repeated hours by epoch', () => {
    // 23:30 in New York on Dec 17 is 04:30 UTC on Dec 18
    const lateLocal = Date.parse('2026-12-17T23:30:00-05:00');
    expect(isoDayInZone(lateLocal, 'America/New_York')).toBe('2026-12-17');
    const files: VaultFile[] = [note('Notes/Late Thought.md', lateLocal)];
    const texts = new Map([['Notes/Late Thought.md', '# Late']]);
    const result = projectDailyActivity({ date: DEC_17, files, texts, timeZone: 'America/New_York' });
    expect(result.items).toHaveLength(1);
    expect(result.items[0]!.clock).toBe('23:30');

    // DST fall-back repeated 01:30 hour on 2026-11-01 in America/New_York
    const first = Date.parse('2026-11-01T01:30:00-04:00');
    const second = Date.parse('2026-11-01T01:30:00-05:00');
    expect(second).toBeGreaterThan(first);
    const dstFiles: VaultFile[] = [note('Notes/First.md', first), note('Notes/Second.md', second)];
    const dstTexts = new Map([
      ['Notes/First.md', '# First'],
      ['Notes/Second.md', '# Second'],
    ]);
    const dstResult = projectDailyActivity({
      date: day(2026, 10, 1),
      files: dstFiles,
      texts: dstTexts,
      timeZone: 'America/New_York',
    });
    expect(dstResult.items.map((i) => i.title)).toEqual(['Second', 'First']);
  });

  it('respects disabled Library plugin and vault exclusions', () => {
    const files: VaultFile[] = [
      note('Rating/music/Album.md', Date.parse('2026-12-10T10:00:00Z')),
      note('Private/Secret.md', Date.parse('2026-12-17T10:00:00Z')),
      note('Public/Open.md', Date.parse('2026-12-17T11:00:00Z')),
    ];
    const texts = new Map([
      ['Rating/music/Album.md', '---\nArtist: X\nlistened: 2026-12-17\nrating: 80\n---\n'],
      ['Private/Secret.md', 'Secret'],
      ['Public/Open.md', 'Open'],
    ]);
    const result = projectDailyActivity({
      date: DEC_17,
      files,
      texts,
      libraryEnabled: false,
      isExcluded: excludedFromVault(['Private']),
      timeZone: 'UTC',
    });
    expect(result.items.map((i) => i.path)).toEqual(['Public/Open.md']);
  });

  it('parses ### Captures, validates URLs, detects clock mismatch, and computes filters/hidden summary', () => {
    const files: VaultFile[] = [
      { path: 'Calendar/_attachments/2026-12-17-1725-notes.pdf', kind: 'attachment' },
      { path: 'Private/hidden.pdf', kind: 'attachment' },
      note('People/Alex.md'),
    ];
    const dayText = `---
period: day
date: 2026-12-17
---

### Captures

- 17:25 [Urban sound maps](https://example.org/maps) #research [captured:: 2026-12-17T17:25:08-05:00] ^cap-111
- 17:30 [[Calendar/_attachments/2026-12-17-1725-notes.pdf|Field notes.pdf]] [captured:: 2026-12-17T17:26:00-05:00] ^cap-222
- 17:31 Ask [[People/Alex|@Alex]] about the recording [captured:: 2026-12-17T17:31:04-05:00] ^cap-333
- 17:40 [[Private/hidden.pdf|hidden.pdf]] [captured:: 2026-12-17T17:40:00-05:00] ^cap-444
`;
    const parsed = parseCapturesSection(dayText, 'Calendar/2026-12-17.md', files, 'America/New_York', excludedFromVault(['Private']));
    expect(parsed.ambiguousHeadings).toBe(false);
    expect(parsed.items).toHaveLength(3);
    expect(parsed.items[0]).toMatchObject({ title: 'Urban sound maps', subtitle: 'example.org', url: 'https://example.org/maps', clock: '17:25', tags: ['research'] });
    expect(parsed.items[1]).toMatchObject({ title: 'Field notes.pdf', path: 'Calendar/_attachments/2026-12-17-1725-notes.pdf', clock: '17:26', clockMismatch: true });
    expect(parsed.items[2]!.title).toContain('@Alex');

    expect(validateExternalUrl('https://user:pass@example.org')).toBeUndefined();
    expect(validateExternalUrl('javascript:alert(1)')).toBeUndefined();
    expect(validateExternalUrl('https://example.org/path')).toBe('https://example.org/path');

    const mixed = [
      ...Array.from({ length: 6 }, (_, i) => ({ ...parsed.items[0]!, id: `s-${i}`, category: 'shared' as const })),
      { ...parsed.items[0]!, id: 'l-1', category: 'library' as const, libraryAction: 'logged' as const },
      { ...parsed.items[0]!, id: 'l-2', category: 'library' as const, libraryAction: 'added' as const },
    ];
    expect(hiddenActivitySummary(mixed, 6)).toBe('Show 2 more · 2 Library');
    expect(filterDailyActivity(mixed, { category: 'library', libraryAction: 'added' })).toHaveLength(1);
  });

  it('never resurrects deleted Activity dates from frontmatter and avoids duplicate rows across timezone shifts', () => {
    const albumPath = 'Rating/music/Fanfare.md';
    const albumText = `---
Artist: advantage Lucy
Year: 1999
listened: 2026-12-26
rating: 71
---
[[00. Music 2026 MOC|music 2026]]

### Activity

- Listened [at:: 2026-12-26T04:30:00Z] ^log-tz
`;
    const vaultFiles: VaultFile[] = [{ path: albumPath, kind: 'note' }];

    const dec25 = new Date(2026, 11, 25);
    const dec26 = new Date(2026, 11, 26);
    // In America/New_York (-05:00), 2026-12-26T04:30:00Z is 2026-12-25 23:30.
    // 2026-12-26 must NOT emit a duplicate scalar-only row for the same log.
    const dec25Ny = projectDailyActivity({
      date: dec25,
      dayPath: 'Calendar/2026-12-25.md',
      dayText: '',
      files: vaultFiles,
      texts: new Map([[albumPath, albumText]]),
      timeZone: 'America/New_York',
    });
    expect(dec25Ny.items.filter((item) => item.path === albumPath)).toHaveLength(1);

    const dec26Ny = projectDailyActivity({
      date: dec26,
      dayPath: 'Calendar/2026-12-26.md',
      dayText: '',
      files: vaultFiles,
      texts: new Map([[albumPath, albumText]]),
      timeZone: 'America/New_York',
    });
    expect(dec26Ny.items.filter((item) => item.path === albumPath)).toHaveLength(0);

    const reconciled = removeMediaActivity(albumText, kindSpec('album'), { source: 'log', verb: 'Listened', date: '2026-12-26', blockId: 'log-tz' }, { timeZone: 'America/New_York' });
    for (const [day, dayIso] of [[dec25, '2026-12-25'], [dec26, '2026-12-26']] as const) {
      const result = projectDailyActivity({
        date: day,
        dayPath: `Calendar/${dayIso}.md`,
        dayText: '',
        files: vaultFiles,
        texts: new Map([[albumPath, reconciled]]),
        timeZone: 'America/New_York',
      });
      expect(result.items.filter((item) => item.path === albumPath)).toHaveLength(0);
    }
  });

  it('projects both Today (timed) and past-date (untimed) relog entries on their respective days', () => {
    const albumPath = 'Rating/music/Family.md';
    const initial = `---
Artist: Polaris
Year: 2004
listened:
rating: 88
---
[[00. Music 2026 MOC|music 2026]]
`;
    const withPast = logMediaActivity(initial, kindSpec('album'), { date: '2026-12-06', timeZone: 'UTC' }).text;
    const withToday = logMediaActivity(withPast, kindSpec('album'), { at: Date.UTC(2026, 11, 25, 14, 20, 0), timeZone: 'UTC' }).text;
    const vaultFiles: VaultFile[] = [{ path: albumPath, kind: 'note' }];

    const pastDay = projectDailyActivity({
      date: new Date(2026, 11, 6),
      files: vaultFiles,
      texts: new Map([[albumPath, withToday]]),
      timeZone: 'UTC',
    });
    const pastRow = pastDay.items.find((item) => item.path === albumPath);
    expect(pastRow).toMatchObject({ verb: 'Listened', provenance: 'date-only' });
    expect(pastRow?.clock).toBeUndefined();

    const todayDay = projectDailyActivity({
      date: new Date(2026, 11, 25),
      files: vaultFiles,
      texts: new Map([[albumPath, withToday]]),
      timeZone: 'UTC',
    });
    const todayRow = todayDay.items.find((item) => item.path === albumPath);
    expect(todayRow).toMatchObject({ verb: 'Listened', provenance: 'activity-log', clock: '14:20' });
  });
});
