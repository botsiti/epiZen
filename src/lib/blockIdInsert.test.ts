import { describe, expect, it, vi } from 'vitest';
import { assignOrReuseBlockId } from './blockIdApply';
import { buildBlockIdPatch, cmOffsetToRawOffset, generateBlockId, rawOffsetToCmOffset } from './blockIdInsert';
import { extractNoteBlocks, findBlockMatch } from './blockLinks';
import { registerLiveEditor } from './editorRegistry';

function fixedRng(bytes: number[]) {
  let cursor = 0;
  return (len: number) => {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i += 1) {
      out[i] = bytes[cursor % bytes.length]!;
      cursor += 1;
    }
    return out;
  };
}

describe('blockIdInsert generation and placement', () => {
  it('generates 6-char lowercase alphanumeric IDs and retries collisions case-insensitively', () => {
    const existing = new Set(['aaaaaa']);
    // First 8 bytes -> 'aaaaaa' (collides!), next 8 bytes -> 'bbbbbb'
    const rng = fixedRng([0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1]);
    const id = generateBlockId(existing, rng);
    expect(id).toBe('bbbbbb');
    expect(id).toMatch(/^[a-z0-9]{6}$/);
  });

  it('inserts inline IDs preserving BOM, CRLF, hard breaks, ATX closing hashes, and final newline state', () => {
    const doc = '\uFEFF## Heading ##\r\n\r\nParagraph with hard break  \r\n\r\n- [ ] Task item';
    const parsed = extractNoteBlocks(doc);

    // ATX heading with closing hashes: inserts before ` ##`
    const hPatch = buildBlockIdPatch(doc, parsed.blocks[0]!, 'h12345');
    expect(hPatch.text.startsWith('\uFEFF## Heading ^h12345 ##\r\n')).toBe(true);
    expect(findBlockMatch(hPatch.text, 'h12345')).toMatchObject({ status: 'found', block: { kind: 'heading', text: 'Heading' } });

    // Paragraph with 2-space Markdown hard break: inserts BEFORE trailing spaces
    const pPatch = buildBlockIdPatch(doc, parsed.blocks[1]!, 'p12345');
    expect(pPatch.text).toContain('Paragraph with hard break ^p12345  \r\n');

    // Task item at EOF without trailing newline: preserves lack of trailing newline
    const tPatch = buildBlockIdPatch(doc, parsed.blocks[2]!, 't12345');
    expect(tPatch.text.endsWith('- [ ] Task item ^t12345')).toBe(true);

    // Roundtrip CRLF <-> CodeMirror offset conversion
    const cmDoc = doc.replaceAll('\r\n', '\n');
    const rawOff = doc.indexOf('Paragraph');
    const cmOff = rawOffsetToCmOffset(doc, rawOff, '\r\n');
    expect(cmDoc.slice(cmOff, cmOff + 9)).toBe('Paragraph');
    expect(cmOffsetToRawOffset(cmDoc, cmOff, '\r\n')).toBe(rawOff);
  });

  it('places table and callout IDs unquoted on their own blank-separated line after the complete unit, reusing blank lines', () => {
    const doc = [
      '| Metric | Value |',
      '| --- | --- |',
      '| Focus | 20 |',
      '',
      '> [!tip] Keystone',
      '> Start small.',
      'Following paragraph.',
    ].join('\n');

    const parsed = extractNoteBlocks(doc);
    // Table already has a blank line after it -> reuses it, never triples blank lines!
    const tblPatch = buildBlockIdPatch(doc, parsed.blocks[0]!, 'tbl111');
    expect(tblPatch.text).toContain('| Focus | 20 |\n\n^tbl111\n\n> [!tip] Keystone');
    expect(findBlockMatch(tblPatch.text, 'tbl111')).toMatchObject({ status: 'found', block: { kind: 'table' } });

    // Callout followed immediately by paragraph -> inserts blank lines on both sides cleanly!
    const callPatch = buildBlockIdPatch(doc, parsed.blocks[1]!, 'cal222');
    expect(callPatch.text).toContain('> Start small.\n\n^cal222\n\nFollowing paragraph.');
    expect(findBlockMatch(callPatch.text, 'cal222')).toMatchObject({ status: 'found', block: { kind: 'callout' } });
  });

  it('fails closed on mixed line endings', () => {
    const mixed = 'Line one\r\n\r\nLine two\n';
    const parsed = extractNoteBlocks(mixed);
    expect(() => buildBlockIdPatch(mixed, parsed.blocks[0]!, 'mix123')).toThrow(/mixed|cannot safely/i);
  });
});

describe('assignOrReuseBlockId ownership and CAS concurrency protocol', () => {
  it('reuses an existing unique ID with zero I/O', async () => {
    const doc = 'Keep habits simple ^keep01\n';
    const block = extractNoteBlocks(doc).blocks[0]!;
    const writeNoteScoped = vi.fn();
    const res = await assignOrReuseBlockId({
      root: '/v',
      targetPath: 'ADHD.md',
      targetSnapshot: doc,
      block,
      isSameEditor: false,
      io: { readNote: vi.fn(), writeNoteScoped },
    });
    expect(res).toEqual({ status: 'reused', id: 'keep01' });
    expect(writeNoteScoped).not.toHaveBeenCalled();
  });

  it('declines silent save when another open editor has dirty unrelated edits, and updates a clean open editor cleanly', async () => {
    let liveDoc = 'Find keystone habits\n';
    let dirty = true;
    const flushSave = vi.fn(() => Promise.resolve(true));
    const unregister = registerLiveEditor({
      root: '/v',
      path: 'ADHD.md',
      role: 'main',
      isSlice: false,
      getSnapshot: () => liveDoc,
      isDirty: () => dirty,
      isBusyOrFailed: () => false,
      applyRawInsert: (from, to, ins) => {
        liveDoc = liveDoc.slice(0, from) + ins + liveDoc.slice(to);
        return true;
      },
      flushSave,
    });

    try {
      const block = extractNoteBlocks(liveDoc).blocks[0]!;
      const declined = await assignOrReuseBlockId({
        root: '/v',
        targetPath: 'ADHD.md',
        targetSnapshot: liveDoc,
        block,
        isSameEditor: false,
        randomBytes: fixedRng([2, 2, 2, 2, 2, 2, 2, 2]),
      });
      expect(declined.status).toBe('declined');
      if (declined.status === 'declined') expect(declined.message).toMatch(/finish editing/i);
      expect(flushSave).not.toHaveBeenCalled();

      // Now target editor is clean -> dispatches minimal insert & flushes normal conditional save!
      dirty = false;
      const ok = await assignOrReuseBlockId({
        root: '/v',
        targetPath: 'ADHD.md',
        targetSnapshot: liveDoc,
        block,
        isSameEditor: false,
        randomBytes: fixedRng([2, 2, 2, 2, 2, 2, 2, 2]),
      });
      expect(ok.status).toBe('written-target');
      expect(flushSave).toHaveBeenCalledTimes(1);
      expect(liveDoc).toBe('Find keystone habits ^cccccc\n');
    } finally {
      unregister();
    }
  });

  it('protects closed target with re-read CAS and compensates safely if source changed concurrently', async () => {
    let disk = 'Find keystone habits\n';
    const onExternalNoteUpdated = vi.fn();
    const io = {
      readNote: vi.fn(() => Promise.resolve(disk)),
      writeNoteScoped: vi.fn((_root: string, _path: string, next: string, expected: string) => {
        if (disk !== expected) return Promise.reject(new Error('changed on disk'));
        disk = next;
        return Promise.resolve();
      }),
      onExternalNoteUpdated,
    };

    const block = extractNoteBlocks(disk).blocks[0]!;
    // Simulate disk moving before selection completes -> aborts cleanly without overwriting!
    disk = 'Find keystone habits (edited externally)\n';
    const stale = await assignOrReuseBlockId({
      root: '/v',
      targetPath: 'ADHD.md',
      targetSnapshot: 'Find keystone habits\n',
      block,
      isSameEditor: false,
      io,
    });
    expect(stale.status).toBe('declined');
    expect(io.writeNoteScoped).not.toHaveBeenCalled();

    // Fresh snapshot succeeds, notifies vault state, and compensation reverts ONLY exact postimage!
    const freshSnap = disk;
    const freshBlock = extractNoteBlocks(freshSnap).blocks[0]!;
    const written = await assignOrReuseBlockId({
      root: '/v',
      targetPath: 'ADHD.md',
      targetSnapshot: freshSnap,
      block: freshBlock,
      isSameEditor: false,
      io,
      randomBytes: fixedRng([3, 3, 3, 3, 3, 3, 3, 3]),
    });
    expect(written.status).toBe('written-target');
    expect(disk).toBe('Find keystone habits (edited externally) ^dddddd\n');
    expect(onExternalNoteUpdated).toHaveBeenCalledWith('ADHD.md', disk);

    // Simulate concurrent source change -> compensate reverts target cleanly back to freshSnap!
    if (written.status === 'written-target') {
      await written.compensate();
    }
    expect(disk).toBe(freshSnap);
  });
});
