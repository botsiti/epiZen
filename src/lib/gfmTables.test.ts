import { describe, expect, it } from 'vitest';
import {
  buildTableInsertion,
  createEmptyTable,
  deleteTableColumn,
  deleteTableRow,
  escapeTableCell,
  findGfmTables,
  findTableAtPos,
  findTableCellAtPos,
  insertTableColumn,
  insertTableRow,
  serializeGfmTable,
  setTableColumnAlignment,
  unescapeTableCell,
  updateTableCell,
} from './gfmTables';

describe('gfmTables', () => {
  it('parses standard GFM pipe tables with alignments and normalizes uneven rows', () => {
    const doc = [
      'Intro paragraph',
      '',
      '| Name | Score | Notes |',
      '| :--- | :---: | ---: |',
      '| Alpha | 10 | First |',
      '| Beta | 20 |',
      '| Gamma | 30 | Third | Extra ignored |',
      '',
      'Outro',
    ].join('\n');

    const tables = findGfmTables(doc);
    expect(tables).toHaveLength(1);
    const t = tables[0]!;
    expect(t.headers).toEqual(['Name', 'Score', 'Notes']);
    expect(t.alignments).toEqual(['left', 'center', 'right']);
    expect(t.rows).toEqual([
      ['Alpha', '10', 'First'],
      ['Beta', '20', ''],
      ['Gamma', '30', 'Third'],
    ]);
    expect(doc.slice(t.from, t.to)).toBe(doc.split('\n').slice(2, 7).join('\n'));
  });

  it('excludes tables inside YAML frontmatter, fenced code blocks, HTML comments, and Obsidian comments', () => {
    const doc = [
      '---',
      'title: Demo',
      'note: |',
      '  | fm1 | fm2 |',
      '  | --- | --- |',
      '  | a | b |',
      '---',
      '',
      '```markdown',
      '| fence1 | fence2 |',
      '| --- | --- |',
      '| x | y |',
      '```',
      '',
      '~~~',
      '| tilde1 | tilde2 |',
      '| --- | --- |',
      '~~~',
      '',
      '<!--',
      '| html1 | html2 |',
      '| --- | --- |',
      '| 1 | 2 |',
      '-->',
      '',
      '%% ',
      '| obs1 | obs2 |',
      '| --- | --- |',
      '| 1 | 2 |',
      '%%',
      '',
      '<!-- | single | comment | -->',
      '%% | single | obs | %%',
      '',
      'Setext heading',
      '---',
      '',
      '| Real | Table |',
      '| --- | --- |',
      '| Ok | Yes |',
    ].join('\n');

    const tables = findGfmTables(doc);
    expect(tables).toHaveLength(1);
    expect(tables[0]!.headers).toEqual(['Real', 'Table']);
    expect(tables[0]!.rows).toEqual([['Ok', 'Yes']]);
  });

  it('preserves escaped pipes, aliased wikilinks, and inline code spans with pipes', () => {
    const doc = [
      '| Link | Expression |',
      '| --- | --- |',
      '| [[Note#Heading\\|Display]] | `a | b` and x \\| y |',
    ].join('\n');

    const tables = findGfmTables(doc);
    expect(tables).toHaveLength(1);
    const t = tables[0]!;
    expect(t.rows).toEqual([['[[Note#Heading|Display]]', '`a | b` and x | y']]);

    // Round-trip serialization escapes pipes cleanly so GFM structure stays intact.
    const serialized = serializeGfmTable(t);
    expect(serialized).toContain('[[Note#Heading\\|Display]]');
    const reparsed = findGfmTables(serialized);
    expect(reparsed).toHaveLength(1);
    expect(reparsed[0]!.headers).toEqual(['Link', 'Expression']);
    expect(reparsed[0]!.rows[0]![0]).toBe('[[Note#Heading|Display]]');
  });

  it('handles BOM and CRLF byte-accurately without corrupting offsets or line endings', () => {
    const doc = '\uFEFF| A | B |\r\n| --- | ---: |\r\n| 1 | 2 |\r\n\r\nAfter\r\n';
    const tables = findGfmTables(doc);
    expect(tables).toHaveLength(1);
    const t = tables[0]!;
    // Offset starts right after the BOM (\uFEFF) so replacing [from, to] never strips BOM.
    expect(t.from).toBe(1);
    expect(doc.slice(t.from, t.to)).toBe('| A | B |\r\n| --- | ---: |\r\n| 1 | 2 |');
    expect(t.alignments).toEqual([null, 'right']);

    const next = serializeGfmTable(updateTableCell(t, 1, 1, '99'), '\r\n');
    const replaced = doc.slice(0, t.from) + next + doc.slice(t.to);
    expect(replaced.startsWith('\uFEFF| A | B |\r\n')).toBe(true);
    expect(replaced).toContain('| 1 | 99 |\r\n\r\nAfter\r\n');
    expect(replaced.replaceAll('\r\n', '')).not.toContain('\n');
  });

  it('supports cell updates, row/col insert & delete, and column alignments', () => {
    const base = createEmptyTable(3, 1);
    expect(base.headers).toEqual(['', '', '']);
    expect(base.rows).toEqual([['', '', '']]);

    let t = updateTableCell(base, 0, 0, 'Task');
    t = updateTableCell(t, 0, 1, 'Owner');
    t = updateTableCell(t, 1, 0, 'Ship');
    t = updateTableCell(t, 1, 1, 'Ada');

    const addedBelow = insertTableRow(t, 1, 'below');
    expect(addedBelow.focusRow).toBe(2);
    expect(addedBelow.table.rows).toHaveLength(2);

    const addedAboveHeader = insertTableRow(addedBelow.table, 0, 'above');
    expect(addedAboveHeader.focusRow).toBe(0);
    expect(addedAboveHeader.table.headers).toEqual(['', '', '']);
    expect(addedAboveHeader.table.rows[0]).toEqual(['Task', 'Owner', '']);

    const deletedHeader = deleteTableRow(addedAboveHeader.table, 0);
    expect(deletedHeader?.table.headers).toEqual(['Task', 'Owner', '']);

    const colLeft = insertTableColumn(t, 1, 'left');
    expect(colLeft.focusCol).toBe(1);
    expect(colLeft.table.headers).toEqual(['Task', '', 'Owner', '']);

    const colRight = insertTableColumn(colLeft.table, 3, 'right');
    expect(colRight.focusCol).toBe(4);
    expect(colRight.table.headers).toHaveLength(5);

    const aligned = setTableColumnAlignment(t, 1, 'center');
    expect(serializeGfmTable(aligned)).toContain('| --- | :---: | --- |');

    const removedCol = deleteTableColumn(aligned, 2);
    expect(removedCol?.table.headers).toEqual(['Task', 'Owner']);
    expect(removedCol?.focusCol).toBe(1);

    // Deleting the sole remaining column returns null
    const singleCol = createEmptyTable(1, 0);
    expect(deleteTableColumn(singleCol, 0)).toBeNull();
    expect(deleteTableRow(singleCol, 0)).toBeNull();
  });

  it('escapes and unescapes cell values including newlines and pipes', () => {
    expect(escapeTableCell('a | b\nc')).toBe('a \\| b<br>c');
    expect(escapeTableCell('[[Note\\|Alias]]')).toBe('[[Note\\|Alias]]');
    expect(unescapeTableCell('a \\| b')).toBe('a | b');
  });

  it('locates tables and cells by document offset and builds frontmatter-safe insertions', () => {
    const doc = '---\ntitle: Test\n---\n\n| H1 | H2 |\n| --- | --- |\n| R1C1 | R1C2 |\n';
    const found = findTableAtPos(doc, doc.indexOf('R1C2'));
    expect(found?.headers).toEqual(['H1', 'H2']);

    const cell = findTableCellAtPos(doc, doc.indexOf('R1C2') + 1);
    expect(cell?.row).toBe(1);
    expect(cell?.col).toBe(1);

    // Attempting to insert at pos 0 inside frontmatter clamps past closing ---
    const ins = buildTableInsertion(doc, 0);
    expect(ins.from).toBe('---\ntitle: Test\n---\n'.length);
    const result = doc.slice(0, ins.from) + ins.insert + doc.slice(ins.to);
    expect(result.startsWith('---\ntitle: Test\n---\n')).toBe(true);
    expect(findGfmTables(result)).toHaveLength(2);
    expect(result.slice(ins.tableFrom, ins.tableTo)).toBe('|  |  |  |\n| --- | --- | --- |\n|  |  |  |');
  });
});
