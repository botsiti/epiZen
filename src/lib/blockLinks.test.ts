import { describe, expect, it } from 'vitest';
import {
  clearBlockCache,
  extractNoteBlocks,
  findBlockMatch,
  getCachedNoteBlocks,
  stripTerminalBlockId,
} from './blockLinks';
import { extractHeadings } from './headingLinks';

const ADHD_NOTE = `---
tags:
  - focus
---
#psychology
#productivity

#### ADHD refocused after trip ^head01

find keystone habits and start from them. For example blockers and no internet ^para02

To not feel guilty of losing streak, plan like 20 times/month or for example once per month you can eat sweets

- [ ] First task ^task03
  - Nested child item
- Second item

| Metric | Target |
| --- | --- |
| Focus | 20/month |

^tbl04

> [!tip] Keystone
> Start small and stay consistent.

^call05

\`\`\`markdown
Not a block ^fake01
\`\`\`

<!-- HTML comment ^fake02 -->
%% Obsidian comment ^fake03 %%
`;

describe('blockLinks extraction and ID matching', () => {
  it('extracts paragraphs, ATX headings, list items, tables, callouts in document order while skipping frontmatter, code, and comments', () => {
    const parsed = extractNoteBlocks(ADHD_NOTE);
    expect(parsed.mixedEol).toBe(false);
    expect(parsed.blocks.map((b) => [b.kind, b.id])).toEqual([
      ['paragraph', undefined], // #psychology\n#productivity
      ['heading', 'head01'],
      ['paragraph', 'para02'],
      ['paragraph', undefined],
      ['list-item', 'task03'],
      ['list-item', undefined],
      ['list-item', undefined],
      ['table', 'tbl04'],
      ['callout', 'call05'],
    ]);
    // Tag paragraph preserves both lines (Image #6)
    expect(parsed.blocks[0]!.text).toBe('#psychology\n#productivity');
    // Heading strips ^head01 cleanly and captures H4 level
    expect(parsed.blocks[1]).toMatchObject({ kind: 'heading', level: 4, text: 'ADHD refocused after trip', id: 'head01' });
    // extractHeadings also strips ^head01 and skips Obsidian comments
    const headings = extractHeadings(ADHD_NOTE);
    expect(headings).toHaveLength(1);
    expect(headings[0]).toMatchObject({ level: 4, text: 'ADHD refocused after trip' });

    // Case-insensitive lookup for existing unique IDs
    expect(findBlockMatch(parsed, 'HEAD01')).toMatchObject({ status: 'found', block: { kind: 'heading' } });
    expect(findBlockMatch(parsed, 'tbl04')).toMatchObject({ status: 'found', block: { kind: 'table' } });
    expect(findBlockMatch(parsed, 'call05')).toMatchObject({ status: 'found', block: { kind: 'callout' } });
    // Skipped regions never match
    expect(findBlockMatch(parsed, 'fake01')).toEqual({ status: 'missing' });
    expect(findBlockMatch(parsed, 'fake02')).toEqual({ status: 'missing' });
    expect(findBlockMatch(parsed, 'fake03')).toEqual({ status: 'missing' });
  });

  it('ignores duplicate/ambiguous block IDs safely and ignores escaped or inline-code markers', () => {
    const dupDoc = 'First paragraph ^dup1\n\nSecond paragraph ^DUP1\n\nLiteral `^code1` and escaped \\^esc1\n';
    const parsed = extractNoteBlocks(dupDoc);
    expect(parsed.duplicateIds.has('dup1')).toBe(true);
    expect(findBlockMatch(parsed, 'dup1')).toEqual({ status: 'duplicate' });
    expect(findBlockMatch(parsed, 'code1')).toEqual({ status: 'missing' });
    expect(findBlockMatch(parsed, 'esc1')).toEqual({ status: 'missing' });
    expect(stripTerminalBlockId('Code `^abc`').id).toBeUndefined();
    expect(stripTerminalBlockId('Escaped \\^abc').id).toBeUndefined();
    expect(stripTerminalBlockId('Valid ^abc-123  ')).toMatchObject({ text: 'Valid', id: 'abc-123' });
  });

  it('handles UTF-8 BOM, CRLF line endings, mixed EOL fail-closed, malformed YAML fail-closed, and bounded LRU cache', () => {
    const bomCrlf = '\uFEFF---\r\ntitle: Test\r\n---\r\nFirst line ^crlf1\r\n\r\n## Heading ##\r\n';
    const parsed = extractNoteBlocks(bomCrlf);
    expect(parsed.mixedEol).toBe(false);
    expect(findBlockMatch(parsed, 'crlf1')).toMatchObject({ status: 'found', block: { text: 'First line' } });
    expect(parsed.blocks[1]).toMatchObject({ kind: 'heading', level: 2, text: 'Heading', canInsertId: true });
    // Heading insertAt sits right before optional closing hashes (` ##`)
    expect(bomCrlf.slice(parsed.blocks[1]!.from, parsed.blocks[1]!.insertAt)).toBe('## Heading');

    // Mixed EOL marks canInsertId = false (fail closed)
    const mixed = 'Line one\r\nLine two\n';
    const mixedParsed = extractNoteBlocks(mixed);
    expect(mixedParsed.mixedEol).toBe(true);
    expect(mixedParsed.blocks[0]!.canInsertId).toBe(false);

    // Malformed unclosed YAML fails closed
    expect(extractNoteBlocks('---\ntitle: Unclosed\nbody text\n').blocks).toEqual([]);

    // Bounded LRU cache reuses parsed result when text identity matches
    clearBlockCache();
    const first = getCachedNoteBlocks('/v', 'ADHD.md', ADHD_NOTE);
    const second = getCachedNoteBlocks('/v', 'ADHD.md', ADHD_NOTE);
    expect(second).toBe(first);
  });
});
