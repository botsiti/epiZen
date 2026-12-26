import { describe, expect, it } from 'vitest';
import type { NoteNavMeta } from './api';
import {
  decodeNavIndexBinary,
  decodeSnapshotFrame,
  encodeNavIndexBinary,
  encodeSnapshotFrame,
  encodeSnapshotFrameV2,
} from './snapshotFrame';

describe('EZB1 / EZB2 binary snapshot & EZN1 nav-index framing', () => {
  it('round-trips EZB1 empty notes, Unicode/Cyrillic/emoji content, and large notes cleanly', () => {
    const largeText = 'Line with markdown **bold** and [[Link]].\n'.repeat(5000);
    const meta = { files: [{ path: 'A.md', kind: 'note' }], folders: ['Заметки'] };
    const notes = [
      { path: 'Empty.md', text: '' },
      { path: 'Заметки/Привет 🌍.md', text: 'Текст на кириллице — 100% точность ✨\r\n' },
      { path: 'Large.md', text: largeText },
    ];
    const encoded = encodeSnapshotFrame(meta, notes);
    const decoded = decodeSnapshotFrame<typeof meta>(encoded);
    expect(decoded.meta).toEqual(meta);
    expect(decoded.notes).toEqual(notes);
    expect(decoded.navIndexMap).toBeUndefined();
  });

  it('round-trips EZB2 frames with binary EZN1 nav-index entries directly into Map without JSON', () => {
    const entries: NoteNavMeta[] = [
      {
        path: 'Заметки/Привет 🌍.md',
        modified: 1_785_594_600_123,
        size: 4096,
        title: 'Спокойная заметка',
        fmCreatedMs: 1_785_594_600_000,
        fmCreatedDay: '2026-08-01',
        excerpt: 'Текст на кириллице без JSON-сериализации.',
        rawCover: 'covers/shot.webp',
        tags: ['design/macos', 'русский'],
        fmTagCount: 1,
        props: [['status', 'active'], ['author', 'Batraz']],
        tasksTotal: 5,
        tasksOpen: 2,
      },
      {
        path: 'History/Apollo.md',
        modified: 1000,
        size: 120,
        fmCreatedMs: -14_182_980_000, // Pre-1970 negative i64 timestamp
        fmCreatedDay: '1969-07-20',
        excerpt: 'One small step.',
        tags: [],
        fmTagCount: 0,
        props: [],
        tasksTotal: 0,
        tasksOpen: 0,
      },
    ];
    const navBytes = encodeNavIndexBinary(entries);
    const meta = { files: [{ path: 'History/Apollo.md', kind: 'note' }], folders: ['History'], hydrated: false };
    const notes = [{ path: 'History/Apollo.md', text: 'One small step.' }];

    const frame = encodeSnapshotFrameV2(meta, navBytes, notes);
    const decoded = decodeSnapshotFrame<typeof meta>(frame);
    expect(decoded.meta).toEqual(meta);
    expect(decoded.notes).toEqual(notes);
    expect(decoded.navIndexMap?.size).toBe(2);
    expect(decoded.navIndexMap?.get('Заметки/Привет 🌍.md')).toEqual(entries[0]);
    expect(decoded.navIndexMap?.get('History/Apollo.md')).toEqual(entries[1]);
  });

  it('rejects bad headers and truncated buffers for both EZB and EZN1', () => {
    expect(() => decodeSnapshotFrame(new ArrayBuffer(4))).toThrow('truncated');
    const bad = new Uint8Array([0, 1, 2, 3, 0, 0, 0, 0, 0, 0, 0, 0]).buffer;
    expect(() => decodeSnapshotFrame(bad)).toThrow('Invalid');
    expect(() => decodeNavIndexBinary(new Uint8Array([1, 2, 3, 4, 0, 0, 0, 0, 0, 0, 0, 0]))).toThrow('Invalid');
    // Truncated EZN1 with count = 1
    const trunc = new Uint8Array([0x45, 0x5a, 0x4e, 0x31, 2, 0, 0, 0, 1, 0, 0, 0]);
    expect(() => decodeNavIndexBinary(trunc)).toThrow('truncated');
  });
});
