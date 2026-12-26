/* @vitest-environment node */
import { describe, expect, it } from 'vitest';
import type { NoteNavMeta, VaultFile } from './api';
import { createDayCreationsIndex } from './dayCreations';
import { linkResolver } from './links';
import { extractNoteNavMeta } from './navigator/extractMeta';
import { filterNavigatorItems, isoDayInZone, projectNavigatorItems, resolveNoteCreation } from './navigator/filter';
import { sortNavigatorItems } from './navigator/grouping';
import { parseCreationDateValue } from './noteCreation';
import { DEFAULT_PERIODIC, periodicCatalog } from './periodic';
import { excludedFromVault } from './vaultExclusions';
import { createLibraryIndex } from './vaultIndex';

function noteFile(path: string, created?: number, modified?: number): VaultFile {
  return { path, kind: 'note', created, modified: modified ?? created };
}

/**
 * Simulates legacy Rust `vault_index.rs` extraction (which only sets `fmCreatedMs`/`fmCreatedDay`
 * from `createdAt`/`created_at`/`created`/`addedAt`/`date`, while storing all frontmatter keys
 * including `creation_date` and `date_created` in `props`) to prove 100% parity without touching Rust.
 */
function simulateRustNavMeta(path: string, text: string, file: VaultFile): NoteNavMeta {
  const tsMeta = extractNoteNavMeta(path, text, file);
  const propsMap = new Map(tsMeta.props.map(([k, v]) => [k.toLowerCase(), v]));
  const hasExplicitRust = propsMap.has('createdat') || propsMap.has('created_at') || propsMap.has('created');
  if (!hasExplicitRust && (propsMap.has('creation_date') || propsMap.has('date_created'))) {
    // Rust didn't extract `creation_date`/`date_created` into fmCreatedMs/fmCreatedDay,
    // and might have extracted `date` if present.
    const rawDate = propsMap.get('date');
    return {
      ...tsMeta,
      fmCreatedMs: undefined,
      fmCreatedDay: rawDate && /^\d{4}-\d{2}-\d{2}/.test(rawDate) ? rawDate.slice(0, 10) : undefined,
    };
  }
  return tsMeta;
}

describe('DayCreationsIndex × Navigator @c: creation-date parity', () => {
  it('agrees 100% across UTC/IANA zones, DST transitions, explicit offsets, older-mtime rescue, pre-1970 dates, Daily Notes, and exclusions', () => {
    const files: VaultFile[] = [
      // 1. Explicit +00:00 vs Z offset (must project identically into Asia/Tokyo -> 2026-08-02)
      noteFile('Notes/OffsetPlusZero.md', Date.UTC(2026, 7, 10, 12, 0)),
      noteFile('Notes/OffsetZulu.md', Date.UTC(2026, 7, 10, 12, 0)),
      // 2. Explicit +02:00 offset crossing midnight backward in America/New_York (2026-08-02T01:30+02:00 = 2026-08-01T23:30Z -> NY 19:30 on 2026-08-01)
      noteFile('Notes/CreationDateOffset.md', Date.UTC(2026, 7, 10, 12, 0)),
      // 3. date_created with compact +0900 offset + lowercase z + space separator + microseconds
      noteFile('Notes/DateCreatedCompact.md', Date.UTC(2026, 7, 10, 12, 0)),
      // 4. creation_date beats date even when simulated Rust navMeta populated fmCreatedDay from `date:`
      noteFile('Notes/CreationDateBeatsDate.md', Date.UTC(2026, 7, 10, 12, 0)),
      // 5. Older-mtime rescue tolerance: 500ms older stays on birth day, 5000ms older rescues mtime day
      noteFile('Notes/Jitter500ms.md', Date.UTC(2026, 7, 5, 0, 0, 0, 200), Date.UTC(2026, 7, 4, 23, 59, 59, 700)),
      noteFile('Notes/Rescued5000ms.md', Date.UTC(2026, 7, 5, 0, 0, 2, 0), Date.UTC(2026, 7, 4, 23, 59, 57, 0)),
      // 6. DST spring-forward in America/New_York (2026-03-08T04:30:00Z -> NY 2026-03-07 23:30 EST; 2026-03-08T07:05:00Z -> NY 2026-03-08 03:05 EDT)
      noteFile('Notes/DstPreSpring.md', Date.parse('2026-03-08T04:30:00Z')),
      noteFile('Notes/DstPostSpring.md', Date.parse('2026-03-08T07:05:00Z')),
      // 7. Pre-1970 finite epoch (Apollo 11 landing: 1969-07-20T20:17:00Z = -14_182_980_000)
      noteFile('Notes/Apollo11.md', Date.UTC(2026, 7, 10, 12, 0)),
      // 8. Un-tagged Obsidian-pattern Daily Note (no `period:` or `tags: [Daily]`) — must self-exclude from @c: and DayCreations
      noteFile('Calendar/2026-08-01.md', Date.UTC(2026, 7, 1, 8, 0)),
      // 9. Weekly periodic note with `date:` — must ignore `date:` and use file.created
      noteFile('Calendar/2026-W31.md', Date.UTC(2026, 7, 3, 12, 0)),
      // 10. Excluded path via Obsidian userIgnoreFilters
      noteFile('Private/Secret.md', Date.UTC(2026, 7, 1, 12, 0)),
    ];

    const texts = new Map<string, string>([
      ['Notes/OffsetPlusZero.md', '---\ncreatedAt: 2026-08-01T23:30:00+00:00\n---\nPlus zero.\n'],
      ['Notes/OffsetZulu.md', '---\ncreatedAt: 2026-08-01 23:30:00.123456z\n---\nLowercase z.\n'],
      ['Notes/CreationDateOffset.md', '---\ncreation_date: 2026-08-02T01:30:00+02:00\n---\nOffset.\n'],
      ['Notes/DateCreatedCompact.md', '---\ndate_created: 2026-08-02T08:30:00+0900\n---\nCompact offset.\n'],
      ['Notes/CreationDateBeatsDate.md', '---\ncreation_date: 2026-08-03\ndate: 2026-08-09\n---\nExplicit wins.\n'],
      ['Notes/Jitter500ms.md', '# Within 2000ms tolerance\n'],
      ['Notes/Rescued5000ms.md', '# Beyond 2000ms tolerance\n'],
      ['Notes/DstPreSpring.md', '# Pre spring\n'],
      ['Notes/DstPostSpring.md', '# Post spring\n'],
      ['Notes/Apollo11.md', '---\ncreatedAt: 1969-07-20T20:17:00Z\n---\nMoon.\n'],
      ['Calendar/2026-08-01.md', '---\ndate: 2026-08-01\n---\nDaily note without Daily tag.\n'],
      ['Calendar/2026-W31.md', '---\nperiod: week\ndate: 2026-07-27\n---\nWeekly review.\n'],
      ['Private/Secret.md', '---\ncreatedAt: 2026-08-01T10:00:00Z\n---\nHidden.\n'],
    ]);

    const periodic = periodicCatalog(files, DEFAULT_PERIODIC, texts);
    const resolveLink = linkResolver(files);
    const library = createLibraryIndex()(texts, files, true, resolveLink);
    const isExcluded = excludedFromVault(['Private']);

    const tsMetaByPath = new Map<string, NoteNavMeta>();
    const rustSimMetaByPath = new Map<string, NoteNavMeta>();
    for (const file of files) {
      tsMetaByPath.set(file.path, extractNoteNavMeta(file.path, texts.get(file.path)!, file));
      rustSimMetaByPath.set(file.path, simulateRustNavMeta(file.path, texts.get(file.path)!, file));
    }

    const daysToCheck = [
      '1969-07-20',
      '2026-03-07',
      '2026-03-08',
      '2026-07-27',
      '2026-08-01',
      '2026-08-02',
      '2026-08-03',
      '2026-08-04',
      '2026-08-05',
      '2026-08-09',
    ];

    for (const zone of ['UTC', 'America/New_York', 'Asia/Tokyo']) {
      const dcSnap = createDayCreationsIndex()({
        files,
        texts,
        periodicByPath: periodic.byPath,
        periodicIndex: periodic.index,
        library,
        libraryEnabled: true,
        isExcluded,
        resolveLink,
        timeZone: zone,
      });

      for (const metaMap of [tsMetaByPath, rustSimMetaByPath]) {
        const navItems = projectNavigatorItems(files, metaMap, {
          timeZone: zone,
          periodicByPath: periodic.byPath,
          libraryEnabled: true,
          isExcluded,
        });

        // Daily Note remains browseable in unfiltered Navigator, while excluded paths do not.
        expect(navItems.some((item) => item.path === 'Calendar/2026-08-01.md')).toBe(true);
        expect(navItems.some((item) => item.path === 'Private/Secret.md')).toBe(false);

        for (const dayIso of daysToCheck) {
          const dcPaths = dcSnap
            .hydrateDayCreations(dayIso)
            .notes.map((n) => n.path)
            .sort();
          const navPaths = filterNavigatorItems(navItems, { kind: 'all' }, `@c:${dayIso}`, {
            todayIso: '2026-08-10',
            includeSubfolders: true,
          })
            .map((item) => item.path)
            .sort();

          expect(navPaths, `zone=${zone} day=${dayIso}`).toEqual(dcPaths);
        }
      }
    }

    // Spot-check key zone projections
    const tokyoSnap = createDayCreationsIndex()({
      files,
      texts,
      periodicByPath: periodic.byPath,
      periodicIndex: periodic.index,
      isExcluded,
      timeZone: 'Asia/Tokyo',
    });
    expect(tokyoSnap.hydrateDayCreations('2026-08-02').notes.map((n) => n.path).sort()).toEqual([
      'Notes/CreationDateOffset.md',
      'Notes/DateCreatedCompact.md',
      'Notes/OffsetPlusZero.md',
      'Notes/OffsetZulu.md',
    ]);
    expect(tokyoSnap.hydrateDayCreations('2026-08-01').notes).toEqual([]);
  });

  it('supports pre-1970 finite epochs and rejects invalid civil dates in both isoDayInZone and Sort by Created', () => {
    expect(parseCreationDateValue('2026-02-31T10:00:00+02:00', 'UTC')).toBeUndefined();
    expect(isoDayInZone(Date.UTC(1969, 6, 20, 20, 17, 0), 'UTC')).toBe('1969-07-20');
    expect(isoDayInZone(0, 'UTC')).toBe('1970-01-01');
    expect(isoDayInZone(Number.NaN, 'UTC')).toBe('');

    const apollo = resolveNoteCreation(
      { created: Date.UTC(2026, 0, 1) },
      { fmCreatedMs: Date.UTC(1969, 6, 20, 20, 17, 0), fmCreatedDay: '1969-07-20' },
      'UTC',
    );
    expect(apollo.day).toBe('1969-07-20');
    expect(apollo.ms).toBe(Date.UTC(1969, 6, 20, 20, 17, 0));

    // Verify Sort by Created orders pre-1970 < 1970-01-01 < 2026 < undated cleanly without NaN
    const files: VaultFile[] = [
      { path: 'A-2026.md', kind: 'note', created: Date.UTC(2026, 5, 1) },
      { path: 'B-1969.md', kind: 'note', created: Date.UTC(1969, 6, 20, 20, 17, 0) },
      { path: 'C-Epoch0.md', kind: 'note', created: 0 },
      { path: 'D-Undated.md', kind: 'note' },
    ];
    const items = projectNavigatorItems(files, new Map(), { timeZone: 'UTC' });
    expect(sortNavigatorItems(items, 'created-desc').map((i) => i.path)).toEqual([
      'A-2026.md',
      'C-Epoch0.md',
      'B-1969.md',
      'D-Undated.md',
    ]);
  });
});
