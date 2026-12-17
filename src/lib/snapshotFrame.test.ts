import { describe, expect, it } from 'vitest';
import { decodeSnapshotFrame, encodeSnapshotFrame } from './snapshotFrame';

describe('EZB1 binary snapshot framing', () => {
  it('round-trips empty notes, Unicode/Cyrillic/emoji content, and large notes cleanly', () => {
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
  });

  it('rejects bad headers and truncated buffers', () => {
    expect(() => decodeSnapshotFrame(new ArrayBuffer(4))).toThrow('truncated');
    const bad = new Uint8Array([0, 1, 2, 3, 0, 0, 0, 0, 0, 0, 0, 0]).buffer;
    expect(() => decodeSnapshotFrame(bad)).toThrow('Invalid');
  });
});
