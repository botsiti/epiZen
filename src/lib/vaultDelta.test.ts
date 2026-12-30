import { describe, expect, it } from 'vitest';
import type { VaultFile } from './api';
import {
  ancestorFolders,
  getFilesDelta,
  getTextMapDelta,
  recordFilesMetaDelta,
  removeFileList,
  removeTextMap,
  renameCandidateNeedles,
  upsertFileList,
  upsertFolderList,
  upsertTextMap,
} from './vaultDelta';
import { createPeriodicCatalog, createLibraryIndex } from './vaultIndex';
import { DEFAULT_PERIODIC } from './periodic';

describe('vaultDelta helpers', () => {
  it('extracts ancestor folders and preserves folder array identity when unchanged', () => {
    expect(ancestorFolders('Calendar/2026/days/26.11.2026.md')).toEqual([
      'Calendar',
      'Calendar/2026',
      'Calendar/2026/days',
    ]);
    const initial = ['Notes'];
    const added = upsertFolderList(initial, 'Calendar/2026');
    expect(added).toEqual(['Calendar', 'Calendar/2026', 'Notes']);
    expect(upsertFolderList(added, 'Calendar')).toBe(added);
  });

  it('upserts and removes files in sorted order while preserving identity for no-ops', () => {
    const initial: VaultFile[] = [
      { path: 'A.md', kind: 'note' },
      { path: 'C.md', kind: 'note' },
    ];
    const inserted = upsertFileList(initial, { path: 'B.md', kind: 'note' });
    expect(inserted.map((f) => f.path)).toEqual(['A.md', 'B.md', 'C.md']);
    expect(upsertFileList(inserted, { path: 'B.md', kind: 'note', size: 42 })).toBe(inserted);

    const removed = removeFileList(inserted, 'B.md');
    expect(removed.map((f) => f.path)).toEqual(['A.md', 'C.md']);
    expect(removeFileList(removed, 'Missing.md')).toBe(removed);
  });

  it('keeps incremental VaultIndex caches coherent across single-file deltas', () => {
    const periodic = createPeriodicCatalog();
    const library = createLibraryIndex();
    const files: VaultFile[] = [{ path: '2026-11-25.md', kind: 'note' }];
    const texts = new Map([['2026-11-25.md', '# Day']]);

    const cat1 = periodic(files, DEFAULT_PERIODIC, texts);
    expect(cat1.byPath.has('2026-11-25.md')).toBe(true);
    const lib1 = library(texts, files);

    const nextFiles = upsertFileList(files, { path: 'Notes/New.md', kind: 'note' });
    const nextTexts = upsertTextMap(texts, 'Notes/New.md', 'Hello');
    const cat2 = periodic(nextFiles, DEFAULT_PERIODIC, nextTexts);
    expect(cat2.byPath.has('2026-11-25.md')).toBe(true);
    expect(library(nextTexts, nextFiles).get('film')).toEqual(lib1.get('film'));

    const afterRemove = removeTextMap(nextTexts, 'Notes/New.md');
    expect(afterRemove.has('Notes/New.md')).toBe(false);
    expect(removeTextMap(afterRemove, 'Missing.md')).toBe(afterRemove);
  });

  it('combines only changes on the requested branch and drops hints beyond the bounded window', () => {
    const start = new Map([['A.md', 'original'], ['B.md', 'old']]);
    const edit = upsertTextMap(start, 'A.md', 'draft');
    const alternate = upsertTextMap(start, 'A.md', 'other');
    let next = removeTextMap(edit, 'A.md');
    next = removeTextMap(next, 'B.md');
    next = upsertTextMap(next, 'A.md', 'restored');
    for (let i = 0; i < 4; i++) next = upsertTextMap(next, 'C.md', String(i));

    expect(getTextMapDelta(start, next)).toMatchObject({ changedPaths: ['A.md', 'C.md'], removedPaths: ['B.md'] });
    expect(getTextMapDelta(alternate, next)).toBeNull();
    expect(getTextMapDelta(next, next)).toMatchObject({ changedPaths: [], removedPaths: [] });
    expect(getTextMapDelta(next, start)).toBeNull();

    const ninth = upsertTextMap(next, 'D.md', 'new');
    expect(getTextMapDelta(start, ninth)).toBeNull();
    expect(getTextMapDelta(edit, ninth)).toMatchObject({ changedPaths: ['A.md', 'C.md', 'D.md'], removedPaths: ['B.md'] });
  });

  it('merges metadata-only steps without crossing an unrelated file list', () => {
    const initial: VaultFile[] = [{ path: 'One.md', kind: 'note' }, { path: 'Two.md', kind: 'note' }];
    const next = initial.map((file, i) => ({ ...file, modified: i }));
    const last = next.map((file) => ({ ...file, modified: 10 }));
    recordFilesMetaDelta(initial, next, ['Two.md', 'One.md']);
    recordFilesMetaDelta(next, last, ['One.md', 'Two.md']);
    expect(getFilesDelta(initial, last)?.metaChangedPaths.toSorted()).toEqual(['One.md', 'Two.md']);
    expect(getFilesDelta(initial.slice(), last)).toBeNull();
  });

  it('computes safe candidate needles for plain and special-character renames', () => {
    expect(renameCandidateNeedles('Notes/My Note.md', 'Archive/Renamed Note.md')).toEqual([
      'My Note',
      'Renamed Note',
      'My%20Note',
      'Renamed%20Note',
    ]);
    expect(renameCandidateNeedles('Notes/C++ & Rust.md', 'Notes/Rust.md')).toEqual(['[[', '](', '<']);
    expect(renameCandidateNeedles('Notes/Café.md', 'Notes/Tea.md')).toEqual(['[[', '](', '<']);
  });
});
