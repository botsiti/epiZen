export type TableAlignment = 'left' | 'center' | 'right' | null;

export interface GfmTableData {
  /** Column alignments parsed from the delimiter row. */
  alignments: TableAlignment[];
  /** Header row cells (unescaped text, trimmed). */
  headers: string[];
  /** Body rows; every row has length === headers.length. */
  rows: string[][];
}

export interface GfmTable extends GfmTableData {
  /** Character offset in `doc` where the header line starts (past any leading BOM). */
  from: number;
  /** Character offset in `doc` where the last row ends (excluding trailing line break). */
  to: number;
  /** 0-based line index of the header row. */
  startLine: number;
  /** 0-based line index of the last row (inclusive). */
  endLine: number;
}

interface LineSpan {
  text: string;
  from: number;
  to: number;
}

function splitLinesWithOffsets(doc: string): LineSpan[] {
  const lines: LineSpan[] = [];
  let index = 0;
  let lineNum = 0;
  while (index <= doc.length) {
    let nl = doc.indexOf('\n', index);
    if (nl === -1) nl = doc.length;
    const hasCr = nl > index && doc.charCodeAt(nl - 1) === 13;
    const to = hasCr ? nl - 1 : nl;
    let from = index;
    let text = doc.slice(from, to);
    if (lineNum === 0 && text.startsWith('\uFEFF')) {
      from += 1;
      text = text.slice(1);
    }
    lines.push({ text, from, to });
    if (nl === doc.length) break;
    index = nl + 1;
    lineNum += 1;
  }
  return lines;
}

function countPrecedingBackslashes(text: string, pos: number): number {
  let count = 0;
  for (let i = pos - 1; i >= 0 && text.charCodeAt(i) === 92; i -= 1) {
    count += 1;
  }
  return count;
}

/** Find closing backtick run of exact length `ticks` on the same line, or -1 if unclosed. */
function findClosingCodeSpan(text: string, start: number, ticks: number): number {
  let i = start;
  while (i < text.length) {
    if (text.charCodeAt(i) === 96) {
      let run = 0;
      while (i + run < text.length && text.charCodeAt(i + run) === 96) run += 1;
      if (run === ticks) return i + run;
      i += run;
    } else {
      i += 1;
    }
  }
  return -1;
}

/** Returns true if the line contains at least one unescaped `|` outside inline code spans. */
function hasUnescapedPipe(line: string): boolean {
  let i = 0;
  while (i < line.length) {
    const ch = line.charCodeAt(i);
    if (ch === 96) {
      let ticks = 0;
      while (i + ticks < line.length && line.charCodeAt(i + ticks) === 96) ticks += 1;
      const close = findClosingCodeSpan(line, i + ticks, ticks);
      if (close !== -1) {
        i = close;
        continue;
      }
      i += ticks;
      continue;
    }
    if (ch === 124 && countPrecedingBackslashes(line, i) % 2 === 0) {
      return true;
    }
    i += 1;
  }
  return false;
}

/** Unescape GFM table pipe escapes (`\|` -> `|`) for clean cell editing. */
export function unescapeTableCell(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    if (raw.charCodeAt(i) === 92 && i + 1 < raw.length && raw.charCodeAt(i + 1) === 124) {
      out += '|';
      i += 1;
    } else {
      out += raw[i]!;
    }
  }
  return out;
}

/** Escape unescaped pipes (`|` -> `\|`) and line breaks (`<br>`) for valid GFM Markdown cells. */
export function escapeTableCell(value: string): string {
  const singleLine = value.replace(/\r\n|\r|\n/g, '<br>');
  let out = '';
  for (let i = 0; i < singleLine.length; i += 1) {
    if (singleLine.charCodeAt(i) === 124 && countPrecedingBackslashes(singleLine, i) % 2 === 0) {
      out += '\\|';
    } else {
      out += singleLine[i]!;
    }
  }
  return out.trim();
}

/** Split a GFM table row into raw cell strings, respecting `\|` escapes and inline code spans. */
function splitRawCells(line: string): string[] | null {
  if (!hasUnescapedPipe(line)) return null;
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) {
    trimmed = trimmed.slice(1);
  }
  if (trimmed.endsWith('|') && countPrecedingBackslashes(trimmed, trimmed.length - 1) % 2 === 0) {
    trimmed = trimmed.slice(0, -1);
  }

  const cells: string[] = [];
  let cellStart = 0;
  let i = 0;
  while (i < trimmed.length) {
    const ch = trimmed.charCodeAt(i);
    if (ch === 96) {
      let ticks = 0;
      while (i + ticks < trimmed.length && trimmed.charCodeAt(i + ticks) === 96) ticks += 1;
      const close = findClosingCodeSpan(trimmed, i + ticks, ticks);
      if (close !== -1) {
        i = close;
        continue;
      }
      i += ticks;
      continue;
    }
    if (ch === 124 && countPrecedingBackslashes(trimmed, i) % 2 === 0) {
      cells.push(trimmed.slice(cellStart, i).trim());
      cellStart = i + 1;
    }
    i += 1;
  }
  cells.push(trimmed.slice(cellStart).trim());
  return cells;
}

export function splitTableRow(line: string): string[] | null {
  const raw = splitRawCells(line);
  if (!raw) return null;
  return raw.map(unescapeTableCell);
}

const DELIMITER_CELL_RE = /^:?-{1,}:?$/;

function parseDelimiterRow(line: string): TableAlignment[] | null {
  const raw = splitRawCells(line);
  if (!raw || raw.length === 0) return null;
  const alignments: TableAlignment[] = [];
  for (const cell of raw) {
    if (!DELIMITER_CELL_RE.test(cell)) return null;
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) alignments.push('center');
    else if (left) alignments.push('left');
    else if (right) alignments.push('right');
    else alignments.push(null);
  }
  return alignments;
}

export interface FindGfmTablesOptions {
  /**
   * When true (default, full-note mode), a leading `---`...`---` block is excluded as YAML frontmatter.
   * Set false for slice editors (such as Library Thoughts) whose leading `---` is a horizontal rule.
   */
  allowFrontmatter?: boolean;
}

/**
 * Compute per-line exclusion mask for YAML frontmatter, fenced code blocks,
 * HTML comments (`<!-- ... -->`), and Obsidian comments (`%% ... %%`).
 */
function buildExcludedLines(lines: readonly LineSpan[], allowFrontmatter = true): boolean[] {
  const excluded = new Array<boolean>(lines.length).fill(false);

  let i = 0;
  // 1. YAML frontmatter at top of document (only in full-note mode)
  if (allowFrontmatter && lines.length >= 2 && /^---[ \t]*$/.test(lines[0]!.text)) {
    for (let j = 1; j < lines.length; j += 1) {
      if (/^---[ \t]*$/.test(lines[j]!.text)) {
        for (let k = 0; k <= j; k += 1) excluded[k] = true;
        i = j + 1;
        break;
      }
    }
  }

  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;
  let inHtmlComment = false;
  let inObsidianComment = false;

  for (; i < lines.length; i += 1) {
    const text = lines[i]!.text;

    // Fenced code blocks take precedence when not already inside a multi-line comment
    if (!inHtmlComment && !inObsidianComment) {
      if (fenceChar) {
        excluded[i] = true;
        const closeMatch = /^[ ]{0,3}(`+|~+)[ \t]*$/.exec(text);
        if (closeMatch && closeMatch[1]![0] === fenceChar && closeMatch[1]!.length >= fenceLen) {
          fenceChar = null;
          fenceLen = 0;
        }
        continue;
      }
      const openMatch = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/.exec(text);
      if (openMatch) {
        const marker = openMatch[1]!;
        const info = openMatch[2] ?? '';
        const ch = marker[0] as '`' | '~';
        // CommonMark: backtick fence info string may not contain backticks
        if (ch !== '`' || !info.includes('`')) {
          excluded[i] = true;
          fenceChar = ch;
          fenceLen = marker.length;
          continue;
        }
      }
    }

    // Track HTML comments (<!-- ... -->) and Obsidian comments (%% ... %%)
    const startedInComment = inHtmlComment || inObsidianComment;
    let visibleChars = 0;
    let pos = 0;
    while (pos < text.length) {
      if (inHtmlComment) {
        const end = text.indexOf('-->', pos);
        if (end === -1) {
          pos = text.length;
        } else {
          inHtmlComment = false;
          pos = end + 3;
        }
        continue;
      }
      if (inObsidianComment) {
        const end = text.indexOf('%%', pos);
        if (end === -1) {
          pos = text.length;
        } else {
          inObsidianComment = false;
          pos = end + 2;
        }
        continue;
      }
      // Skip inline code spans so `<!--` or `%%` inside backticks do not start comments
      if (text.charCodeAt(pos) === 96) {
        let ticks = 0;
        while (pos + ticks < text.length && text.charCodeAt(pos + ticks) === 96) ticks += 1;
        const close = findClosingCodeSpan(text, pos + ticks, ticks);
        if (close !== -1) {
          visibleChars += close - pos;
          pos = close;
          continue;
        }
        visibleChars += ticks;
        pos += ticks;
        continue;
      }
      if (text.startsWith('<!--', pos)) {
        inHtmlComment = true;
        pos += 4;
        continue;
      }
      if (text.startsWith('%%', pos) && countPrecedingBackslashes(text, pos) % 2 === 0) {
        inObsidianComment = true;
        pos += 2;
        continue;
      }
      if (!/\s/.test(text[pos]!)) {
        visibleChars += 1;
      }
      pos += 1;
    }

    if (startedInComment || inHtmlComment || inObsidianComment || (visibleChars === 0 && text.trim().length > 0)) {
      excluded[i] = true;
    }
  }

  return excluded;
}

function isBlockInterrupt(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^[ ]{0,3}#{1,6}(?:\s|$)/.test(line)) return true;
  if (/^[ ]{0,3}>/.test(line)) return true;
  if (/^[ ]{0,3}(`{3,}|~{3,})/.test(line)) return true;
  if (/^[ ]{0,3}(?:-[ \t]*){3,}$|^[ ]{0,3}(?:\*[ \t]*){3,}$|^[ ]{0,3}(?:_[ \t]*){3,}$/.test(line)) return true;
  return false;
}

function normalizeRow(cells: readonly string[], cols: number): string[] {
  const next = new Array<string>(cols);
  for (let c = 0; c < cols; c += 1) {
    next[c] = cells[c] ?? '';
  }
  return next;
}

/**
 * Find all valid GFM pipe tables in `doc`, excluding YAML frontmatter,
 * fenced code blocks, HTML comments, and Obsidian `%%` comments.
 */
export function findGfmTables(doc: string, options?: FindGfmTablesOptions): GfmTable[] {
  if (!doc) return [];
  const allowFrontmatter = options?.allowFrontmatter ?? true;
  const lines = splitLinesWithOffsets(doc);
  const excluded = buildExcludedLines(lines, allowFrontmatter);
  const tables: GfmTable[] = [];

  let i = 0;
  while (i + 1 < lines.length) {
    if (excluded[i] || excluded[i + 1]) {
      i += 1;
      continue;
    }
    const headerLine = lines[i]!.text;
    const delimLine = lines[i + 1]!.text;
    if (isBlockInterrupt(headerLine)) {
      i += 1;
      continue;
    }

    const alignments = parseDelimiterRow(delimLine);
    if (!alignments) {
      i += 1;
      continue;
    }

    const headers = splitTableRow(headerLine);
    if (!headers || headers.length !== alignments.length) {
      i += 1;
      continue;
    }

    const colCount = alignments.length;
    const rows: string[][] = [];
    let endLine = i + 1;

    while (endLine + 1 < lines.length) {
      const nextIdx = endLine + 1;
      if (excluded[nextIdx]) break;
      const candidate = lines[nextIdx]!.text;
      if (isBlockInterrupt(candidate)) break;
      const cells = splitTableRow(candidate);
      if (!cells) break;
      rows.push(normalizeRow(cells, colCount));
      endLine = nextIdx;
    }

    tables.push({
      from: lines[i]!.from,
      to: lines[endLine]!.to,
      startLine: i,
      endLine,
      alignments,
      headers,
      rows,
    });
    i = endLine + 1;
  }

  return tables;
}

function formatAlignment(alignment: TableAlignment): string {
  switch (alignment) {
    case 'left': return ':---';
    case 'center': return ':---:';
    case 'right': return '---:';
    default: return '---';
  }
}

function serializeRow(cells: readonly string[]): string {
  return `| ${cells.map(escapeTableCell).join(' | ')} |`;
}

/** Serialize a GFM table back to clean, standard GFM pipe Markdown. */
export function serializeGfmTable(table: GfmTableData, lineSeparator: '\n' | '\r\n' = '\n'): string {
  const colCount = Math.max(1, table.headers.length);
  const headers = normalizeRow(table.headers, colCount);
  const alignments: TableAlignment[] = Array.from({ length: colCount }, (_, i) => table.alignments[i] ?? null);
  const out: string[] = [
    serializeRow(headers),
    `| ${alignments.map(formatAlignment).join(' | ')} |`,
    ...table.rows.map((row) => serializeRow(normalizeRow(row, colCount))),
  ];
  return out.join(lineSeparator);
}

/** Create an empty GFM table (defaults to 3 columns × 2 rows: header + 1 body row). */
export function createEmptyTable(cols = 3, bodyRows = 1): GfmTableData {
  const safeCols = Math.max(1, cols);
  const safeBody = Math.max(0, bodyRows);
  return {
    alignments: new Array<TableAlignment>(safeCols).fill(null),
    headers: new Array<string>(safeCols).fill(''),
    rows: Array.from({ length: safeBody }, () => new Array<string>(safeCols).fill('')),
  };
}

/** Update a single cell (rowIndex 0 = header row, >= 1 = body row). */
export function updateTableCell(table: GfmTableData, rowIndex: number, colIndex: number, value: string): GfmTableData {
  if (colIndex < 0 || colIndex >= table.headers.length) return table;
  if (rowIndex === 0) {
    const headers = [...table.headers];
    headers[colIndex] = value;
    return { alignments: [...table.alignments], headers, rows: table.rows.map((r) => [...r]) };
  }
  const bodyIdx = rowIndex - 1;
  if (bodyIdx < 0 || bodyIdx >= table.rows.length) return table;
  const rows = table.rows.map((r, idx) => {
    if (idx !== bodyIdx) return [...r];
    const next = [...r];
    next[colIndex] = value;
    return next;
  });
  return { alignments: [...table.alignments], headers: [...table.headers], rows };
}

/** Insert an empty row above or below `rowIndex` (0 = header, >= 1 = body). */
export function insertTableRow(
  table: GfmTableData,
  rowIndex: number,
  position: 'above' | 'below',
): { table: GfmTableData; focusRow: number } {
  const cols = table.headers.length;
  const emptyRow = new Array<string>(cols).fill('');

  if (rowIndex === 0 && position === 'above') {
    return {
      table: {
        alignments: [...table.alignments],
        headers: emptyRow,
        rows: [[...table.headers], ...table.rows.map((r) => [...r])],
      },
      focusRow: 0,
    };
  }

  const insertBodyIdx = rowIndex === 0
    ? 0
    : Math.max(0, Math.min(table.rows.length, position === 'above' ? rowIndex - 1 : rowIndex));
  const rows = table.rows.map((r) => [...r]);
  rows.splice(insertBodyIdx, 0, emptyRow);
  return {
    table: {
      alignments: [...table.alignments],
      headers: [...table.headers],
      rows,
    },
    focusRow: insertBodyIdx + 1,
  };
}

/**
 * Delete a row from the table.
 * Deleting the header promotes the first body row to header if present;
 * returns `null` when deleting the only remaining row (caller may delete table or ignore).
 */
export function deleteTableRow(
  table: GfmTableData,
  rowIndex: number,
): { table: GfmTableData; focusRow: number } | null {
  if (rowIndex === 0) {
    if (table.rows.length === 0) return null;
    const [nextHeader, ...rest] = table.rows;
    return {
      table: {
        alignments: [...table.alignments],
        headers: [...nextHeader!],
        rows: rest.map((r) => [...r]),
      },
      focusRow: 0,
    };
  }
  const bodyIdx = rowIndex - 1;
  if (bodyIdx < 0 || bodyIdx >= table.rows.length) {
    return { table, focusRow: Math.min(rowIndex, table.rows.length) };
  }
  const rows = table.rows.filter((_, idx) => idx !== bodyIdx).map((r) => [...r]);
  const focusRow = Math.min(rowIndex, rows.length);
  return {
    table: {
      alignments: [...table.alignments],
      headers: [...table.headers],
      rows,
    },
    focusRow,
  };
}

/** Insert an empty column to the left or right of `colIndex`. */
export function insertTableColumn(
  table: GfmTableData,
  colIndex: number,
  side: 'left' | 'right',
): { table: GfmTableData; focusCol: number } {
  const insertAt = Math.max(0, Math.min(table.headers.length, side === 'left' ? colIndex : colIndex + 1));
  const alignments = [...table.alignments];
  alignments.splice(insertAt, 0, null);
  const headers = [...table.headers];
  headers.splice(insertAt, 0, '');
  const rows = table.rows.map((row) => {
    const next = [...row];
    next.splice(insertAt, 0, '');
    return next;
  });
  return {
    table: { alignments, headers, rows },
    focusCol: insertAt,
  };
}

/** Delete column `colIndex`. Returns `null` if the table has only 1 column left. */
export function deleteTableColumn(
  table: GfmTableData,
  colIndex: number,
): { table: GfmTableData; focusCol: number } | null {
  if (table.headers.length <= 1) return null;
  if (colIndex < 0 || colIndex >= table.headers.length) return { table, focusCol: 0 };
  const alignments = table.alignments.filter((_, idx) => idx !== colIndex);
  const headers = table.headers.filter((_, idx) => idx !== colIndex);
  const rows = table.rows.map((row) => row.filter((_, idx) => idx !== colIndex));
  return {
    table: { alignments, headers, rows },
    focusCol: Math.min(colIndex, headers.length - 1),
  };
}

/** Set alignment for column `colIndex`. */
export function setTableColumnAlignment(
  table: GfmTableData,
  colIndex: number,
  alignment: TableAlignment,
): GfmTableData {
  if (colIndex < 0 || colIndex >= table.headers.length) return table;
  const alignments = [...table.alignments];
  alignments[colIndex] = alignment;
  return {
    alignments,
    headers: [...table.headers],
    rows: table.rows.map((r) => [...r]),
  };
}

/** Find the GFM table containing character offset `pos`, if any. */
export function findTableAtPos(doc: string, pos: number): GfmTable | undefined {
  return findGfmTables(doc).find((table) => pos >= table.from && pos <= table.to);
}

/** Determine `(table, row, col)` for a raw character offset (useful in Source mode). */
export function findTableCellAtPos(doc: string, pos: number): { table: GfmTable; row: number; col: number } | undefined {
  const table = findTableAtPos(doc, pos);
  if (!table) return undefined;
  const lines = splitLinesWithOffsets(doc);
  let lineIdx = table.startLine;
  for (let i = table.startLine; i <= table.endLine; i += 1) {
    if (pos >= lines[i]!.from && pos <= lines[i]!.to + 1) {
      lineIdx = i;
      break;
    }
  }
  const relLine = lineIdx - table.startLine;
  // Delimiter row (relLine === 1) maps to header row 0
  const row = relLine <= 1 ? 0 : relLine - 1;
  const line = lines[lineIdx]!;
  const offsetInLine = Math.max(0, Math.min(line.text.length, pos - line.from));

  // Count unescaped pipes before offsetInLine (skipping optional leading pipe)
  const text = line.text;
  let col = 0;
  let idx = 0;
  while (idx < text.length && (text[idx] === ' ' || text[idx] === '\t')) idx += 1;
  if (idx < text.length && text[idx] === '|') idx += 1;
  while (idx < offsetInLine) {
    if (text.charCodeAt(idx) === 124 && countPrecedingBackslashes(text, idx) % 2 === 0) {
      col += 1;
    }
    idx += 1;
  }
  return {
    table,
    row: Math.min(row, table.rows.length),
    col: Math.min(col, table.headers.length - 1),
  };
}

/**
 * Compute a safe insertion edit for a new GFM table at `pos`,
 * keeping YAML frontmatter and BOM untouched and ensuring clean surrounding newlines.
 */
export function buildTableInsertion(
  doc: string,
  pos: number,
  table: GfmTableData = createEmptyTable(3, 1),
  lineSeparator: '\n' | '\r\n' = '\n',
): { from: number; to: number; insert: string; tableFrom: number; tableTo: number } {
  const fmMatch = /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(doc);
  const minPos = fmMatch ? fmMatch[0].length : (doc.startsWith('\uFEFF') ? 1 : 0);
  const at = Math.max(minPos, Math.min(doc.length, pos));

  const before = doc.slice(Math.max(0, at - 2 * lineSeparator.length), at);
  const after = doc.slice(at, Math.min(doc.length, at + 2 * lineSeparator.length));

  const doubleSep = lineSeparator + lineSeparator;
  const atDocStart = at === 0 || (doc.startsWith('\uFEFF') && at === 1);
  const lead = atDocStart
    ? ''
    : before.endsWith(doubleSep)
      ? ''
      : before.endsWith(lineSeparator)
        ? lineSeparator
        : doubleSep;

  const trail = at === doc.length
    ? lineSeparator
    : after.startsWith(doubleSep)
      ? ''
      : after.startsWith(lineSeparator)
        ? lineSeparator
        : doubleSep;

  const markdown = serializeGfmTable(table, lineSeparator);
  const insert = `${lead}${markdown}${trail}`;
  const tableFrom = at + lead.length;
  const tableTo = tableFrom + markdown.length;

  return { from: at, to: at, insert, tableFrom, tableTo };
}
