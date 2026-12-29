import { lineEnding } from './text';

export type BlockKind = 'heading' | 'paragraph' | 'list-item' | 'table' | 'blockquote' | 'callout';

export interface NoteBlock {
  kind: BlockKind;
  /** ATX heading level (1–6) when `kind === 'heading'`. */
  level?: number;
  /** Exact UTF-16 start offset of the block in the full note text. */
  from: number;
  /** Exact UTF-16 end offset of the block in the full note text (excluding trailing line break). */
  to: number;
  /** 1-based start line number in the full note text. */
  line: number;
  /** 1-based end line number in the full note text. */
  endLine: number;
  /** Exact raw slice of the block. */
  rawText: string;
  /** Normalized display text (without terminal `^id`), preserving line breaks for 2–3 line excerpts. */
  text: string;
  /** Existing block ID (without leading `^`) if present and unique in the note. */
  id?: string;
  /** True when this block carries an ID that appears more than once in the note. */
  duplicateId?: boolean;
  /** Exact UTF-16 span of the existing marker (` ^id` or standalone `^id`) if present. */
  idSpan?: { from: number; to: number };
  /** Where a newly assigned `^xxxxxx` ID should be placed. */
  placement: 'inline-end' | 'after-unit';
  /** Exact UTF-16 insertion offset for a new ID (before trailing spaces/hard breaks, or end of unit). */
  insertAt: number;
  /** False when boundaries are ambiguous or line endings are mixed (fail closed). */
  canInsertId: boolean;
}

export interface ExtractedBlocks {
  blocks: NoteBlock[];
  /** Lowercased unique ID -> block. Ambiguous duplicate IDs are excluded. */
  byId: Map<string, NoteBlock>;
  /** Lowercased IDs that appear more than once in this note. */
  duplicateIds: Set<string>;
  /** All lowercased IDs seen anywhere in this note (including duplicates) for collision avoidance. */
  allIds: Set<string>;
  mixedEol: boolean;
}

const STANDALONE_ID_RE = /^[ \t]*\^([A-Za-z0-9-]+)[ \t]*$/;
const ATX_HEADING_RE = /^[ \t]{0,3}(#{1,6})[ \t]+(.*)$/;
const FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/;
const HR_RE = /^[ \t]{0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const LIST_ITEM_RE = /^([ \t]*)(?:[-*+]|\d+[.)])[ \t]+(.*)$/;
const QUOTE_LINE_RE = /^[ \t]{0,3}>/;
const CALLOUT_HEADER_RE = /^[ \t]{0,3}>[ \t]*\[!([\w-]+)\]/;
const TABLE_DELIM_RE = /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/;
const SINGLE_COL_TABLE_DELIM_RE = /^[ \t]*\|[ \t]*:?-{3,}:?[ \t]*\|[ \t]*$/;

function hasOddLeadingBackslashes(line: string, idx: number): boolean {
  let slashes = 0;
  for (let i = idx - 1; i >= 0 && line[i] === '\\'; i -= 1) slashes += 1;
  return slashes % 2 === 1;
}

/** True if `pos` in `line` falls inside an inline backtick code span. */
function isInsideInlineCode(line: string, pos: number): boolean {
  let i = 0;
  while (i < line.length && i <= pos) {
    if (line[i] === '`' && !hasOddLeadingBackslashes(line, i)) {
      let ticks = 1;
      while (i + ticks < line.length && line[i + ticks] === '`') ticks += 1;
      const close = line.indexOf('`'.repeat(ticks), i + ticks);
      if (close >= 0) {
        if (pos >= i && pos < close + ticks) return true;
        i = close + ticks;
        continue;
      }
      i += ticks;
    } else {
      i += 1;
    }
  }
  return false;
}

/**
 * Strips a valid Obsidian terminal block ID (` ^block-id`) from a single line, ignoring escaped
 * `\^id` and markers inside inline code spans `` `^id` ``.
 */
export function stripTerminalBlockId(line: string): {
  text: string;
  id?: string;
  /** Start offset of the ` ^id` (including leading whitespace separator) inside `line`. */
  idFrom?: number;
  /** End offset of `^id` (before trailing horizontal whitespace) inside `line`. */
  idTo?: number;
} {
  const m = /([ \t]+)\^([A-Za-z0-9-]+)([ \t]*)$/.exec(line);
  if (!m) return { text: line };
  const caretPos = m.index + m[1]!.length;
  if (hasOddLeadingBackslashes(line, caretPos) || isInsideInlineCode(line, caretPos)) {
    return { text: line };
  }
  return {
    text: line.slice(0, m.index),
    id: m[2]!,
    idFrom: m.index,
    idTo: caretPos + 1 + m[2]!.length,
  };
}

/**
 * Strips terminal ` ^id` AND optional closing ATX `#` sequence from a heading line, returning the
 * clean heading text plus the exact inline insertion point before optional closing hashes & trailing spaces.
 */
export function parseHeadingBlockLine(line: string): {
  level: number;
  text: string;
  id?: string;
  idFrom?: number;
  idTo?: number;
  insertOffsetInLine: number;
} | undefined {
  const m = ATX_HEADING_RE.exec(line);
  if (!m) return undefined;
  const level = m[1]!.length;
  // Recognize `## Heading ^id`, `## Heading ## ^id`, and `## Heading ^id ##`.
  let strippedId = stripTerminalBlockId(line);
  const contentPart = strippedId.text;
  const closingMatch = /([ \t]+#+[ \t]*)$/.exec(contentPart);
  let beforeClosing = closingMatch ? contentPart.slice(0, closingMatch.index) : contentPart;
  if (!strippedId.id && closingMatch) {
    const innerId = stripTerminalBlockId(beforeClosing);
    if (innerId.id) {
      strippedId = innerId;
      beforeClosing = innerId.text;
    }
  }
  const trailingWs = /[ \t]*$/.exec(beforeClosing)?.[0].length ?? 0;
  const insertOffsetInLine = beforeClosing.length - trailingWs;
  const headMatch = ATX_HEADING_RE.exec(beforeClosing);
  const cleanText = (headMatch ? headMatch[2]! : '').trim();
  if (!cleanText) return undefined;
  return {
    level,
    text: cleanText,
    id: strippedId.id,
    idFrom: strippedId.idFrom,
    idTo: strippedId.idTo,
    insertOffsetInLine,
  };
}

/** Computes exact inline insertion point on a content line (before trailing spaces/tabs/hard breaks). */
function inlineInsertOffsetInLine(line: string): number {
  const trailing = /[ \t]+$/.exec(line);
  return trailing ? line.length - trailing[0].length : line.length;
}

function isTableDelimiterLine(line: string): boolean {
  return TABLE_DELIM_RE.test(line) || SINGLE_COL_TABLE_DELIM_RE.test(line);
}

function isTableRowCandidate(line: string): boolean {
  return line.includes('|') && line.trim().length > 0;
}

interface LineEntry {
  text: string;
  from: number;
  to: number;
  line: number;
}

function splitLinesWithOffsets(text: string): LineEntry[] {
  const entries: LineEntry[] = [];
  let cursor = 0;
  let lineNum = 1;
  while (cursor <= text.length) {
    const nl = text.indexOf('\n', cursor);
    if (nl < 0) {
      const raw = text.slice(cursor);
      const hasCr = raw.endsWith('\r');
      const clean = hasCr ? raw.slice(0, -1) : raw;
      entries.push({ text: clean, from: cursor, to: cursor + clean.length, line: lineNum });
      break;
    }
    const raw = text.slice(cursor, nl);
    const hasCr = raw.endsWith('\r');
    const clean = hasCr ? raw.slice(0, -1) : raw;
    entries.push({ text: clean, from: cursor, to: cursor + clean.length, line: lineNum });
    cursor = nl + 1;
    lineNum += 1;
  }
  return entries;
}

/** Strips HTML (`<!-- ... -->`) and Obsidian (`%% ... %%`) comment segments on a line while tracking multiline state. */
export function maskCommentsOnLine(
  line: string,
  state: { inHtml: boolean; inObsidian: boolean },
): string {
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (state.inHtml) {
      const close = line.indexOf('-->', i);
      if (close < 0) return out;
      i = close + 3;
      state.inHtml = false;
    } else if (state.inObsidian) {
      const close = line.indexOf('%%', i);
      if (close < 0) return out;
      i = close + 2;
      state.inObsidian = false;
    } else if (line.startsWith('<!--', i) && !isInsideInlineCode(line, i)) {
      state.inHtml = true;
      i += 4;
    } else if (line.startsWith('%%', i) && !hasOddLeadingBackslashes(line, i) && !isInsideInlineCode(line, i)) {
      state.inObsidian = true;
      i += 2;
    } else {
      out += line[i]!;
      i += 1;
    }
  }
  return out;
}

/**
 * Extracts all linkable Markdown blocks from a single note with exact UTF-16 offsets,
 * existing `^block-id` associations, duplicate-ID detection, and safe ID insertion anchors.
 *
 * Call on-demand for a single target note (never eagerly across the whole vault).
 */
export function extractNoteBlocks(source: string): ExtractedBlocks {
  const mixedEol = lineEnding(source) === undefined;
  const canMutate = !mixedEol;
  const lines = splitLinesWithOffsets(source);
  const blocks: NoteBlock[] = [];

  if (!lines.length) {
    return { blocks, byId: new Map(), duplicateIds: new Set(), allIds: new Set(), mixedEol };
  }

  let idx = 0;
  // Handle optional UTF-8 BOM on line 0 and YAML frontmatter.
  const firstLineRaw = lines[0]!.text;
  const firstLineNoBom = firstLineRaw.startsWith('\uFEFF') ? firstLineRaw.slice(1) : firstLineRaw;
  if (firstLineNoBom.trim() === '---') {
    let closedAt = -1;
    for (let j = 1; j < lines.length; j += 1) {
      const trimmed = lines[j]!.text.trim();
      if (trimmed === '---' || trimmed === '...') {
        closedAt = j;
        break;
      }
    }
    if (closedAt < 0) {
      // Malformed unclosed YAML frontmatter -> fail closed (no blocks).
      return { blocks, byId: new Map(), duplicateIds: new Set(), allIds: new Set(), mixedEol };
    }
    idx = closedAt + 1;
  }

  let fenceChar: string | undefined;
  let fenceLen = 0;
  const commentState = { inHtml: false, inObsidian: false };
  let blankLinesSinceLastBlock = 0;

  const lineTextAt = (i: number): string => {
    const raw = lines[i]!.text;
    return i === 0 && raw.startsWith('\uFEFF') ? raw.slice(1) : raw;
  };

  while (idx < lines.length) {
    const entry = lines[idx]!;
    const rawLine = lineTextAt(idx);
    const bomShift = idx === 0 && entry.text.startsWith('\uFEFF') ? 1 : 0;

    // 1. Inside fenced code block
    if (fenceChar) {
      const closeRe = new RegExp(`^[ \\t]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRe.test(rawLine)) {
        fenceChar = undefined;
        fenceLen = 0;
      }
      idx += 1;
      continue;
    }

    // 2. Comments (HTML or Obsidian)
    const wasInComment = commentState.inHtml || commentState.inObsidian;
    const visible = maskCommentsOnLine(rawLine, commentState);
    if (wasInComment && !visible.trim()) {
      idx += 1;
      continue;
    }
    if (!visible.trim()) {
      if (!rawLine.trim()) blankLinesSinceLastBlock += 1;
      idx += 1;
      continue;
    }

    // 3. Fenced code opening
    const fenceOpen = FENCE_OPEN_RE.exec(visible);
    if (fenceOpen) {
      const marker = fenceOpen[1]!;
      const info = fenceOpen[2] ?? '';
      if (!(marker[0] === '`' && info.includes('`'))) {
        fenceChar = marker[0]!;
        fenceLen = marker.length;
        blankLinesSinceLastBlock = 0;
        idx += 1;
        continue;
      }
    }

    // 4. Standalone `^block-id` line attaches to the immediately preceding block (at most 1 blank line apart)
    const standalone = STANDALONE_ID_RE.exec(visible);
    if (standalone) {
      const prev = blocks[blocks.length - 1];
      if (prev && !prev.id && blankLinesSinceLastBlock <= 1) {
        prev.id = standalone[1]!;
        const caretIdx = rawLine.indexOf('^');
        prev.idSpan = {
          from: entry.from + bomShift + caretIdx,
          to: entry.from + bomShift + caretIdx + 1 + standalone[1]!.length,
        };
      }
      blankLinesSinceLastBlock = 0;
      idx += 1;
      continue;
    }

    // 5. Thematic break / horizontal rule
    if (HR_RE.test(visible)) {
      blankLinesSinceLastBlock = 0;
      idx += 1;
      continue;
    }

    // 6. ATX Heading
    const heading = parseHeadingBlockLine(visible);
    if (heading) {
      // Compute offsets on rawLine so BOM/whitespace stay exact.
      const rawHeading = parseHeadingBlockLine(rawLine) ?? heading;
      blocks.push({
        kind: 'heading',
        level: rawHeading.level,
        from: entry.from + bomShift,
        to: entry.to,
        line: entry.line,
        endLine: entry.line,
        rawText: source.slice(entry.from + bomShift, entry.to),
        text: rawHeading.text,
        id: rawHeading.id,
        idSpan:
          rawHeading.idFrom !== undefined && rawHeading.idTo !== undefined
            ? { from: entry.from + bomShift + rawHeading.idFrom, to: entry.from + bomShift + rawHeading.idTo }
            : undefined,
        placement: 'inline-end',
        insertAt: entry.from + bomShift + rawHeading.insertOffsetInLine,
        canInsertId: canMutate && !commentState.inHtml && !commentState.inObsidian,
      });
      blankLinesSinceLastBlock = 0;
      idx += 1;
      continue;
    }

    // 7. GFM Table (header row + delimiter row + body rows)
    if (
      isTableRowCandidate(visible) &&
      idx + 1 < lines.length &&
      isTableDelimiterLine(lineTextAt(idx + 1))
    ) {
      const startIdx = idx;
      let endIdx = idx + 1;
      while (endIdx + 1 < lines.length) {
        const nextLine = lineTextAt(endIdx + 1);
        if (!nextLine.trim() || !isTableRowCandidate(nextLine)) break;
        if (STANDALONE_ID_RE.test(nextLine) || ATX_HEADING_RE.test(nextLine) || FENCE_OPEN_RE.test(nextLine)) break;
        endIdx += 1;
      }
      const from = lines[startIdx]!.from + bomShift;
      const to = lines[endIdx]!.to;
      const displayLines = lines.slice(startIdx, endIdx + 1).map((l) => l.text.trim());
      blocks.push({
        kind: 'table',
        from,
        to,
        line: lines[startIdx]!.line,
        endLine: lines[endIdx]!.line,
        rawText: source.slice(from, to),
        text: displayLines.join('\n'),
        placement: 'after-unit',
        insertAt: to,
        canInsertId: canMutate,
      });
      blankLinesSinceLastBlock = 0;
      idx = endIdx + 1;
      continue;
    }

    // 8. Blockquote / Callout (contiguous `>` lines treated as one unit)
    if (QUOTE_LINE_RE.test(visible)) {
      const startIdx = idx;
      const isCallout = CALLOUT_HEADER_RE.test(visible);
      let endIdx = idx;
      while (endIdx + 1 < lines.length) {
        const nextLine = lineTextAt(endIdx + 1);
        if (!QUOTE_LINE_RE.test(nextLine)) break;
        endIdx += 1;
      }
      const from = lines[startIdx]!.from + bomShift;
      const to = lines[endIdx]!.to;
      // Check if single-line quote has an inline terminal ` ^id` (still recognized for jumps!).
      let inlineId: string | undefined;
      let inlineSpan: { from: number; to: number } | undefined;
      if (startIdx === endIdx) {
        const stripped = stripTerminalBlockId(rawLine);
        if (stripped.id && stripped.idFrom !== undefined && stripped.idTo !== undefined) {
          inlineId = stripped.id;
          inlineSpan = {
            from: entry.from + bomShift + stripped.idFrom,
            to: entry.from + bomShift + stripped.idTo,
          };
        }
      }
      const displayLines = lines.slice(startIdx, endIdx + 1).map((l, i) => {
        const content = l.text.replace(/^[ \t]{0,3}>[ \t]?/, '');
        return i === endIdx - startIdx && inlineId ? stripTerminalBlockId(content).text : content;
      });
      blocks.push({
        kind: isCallout ? 'callout' : 'blockquote',
        from,
        to,
        line: lines[startIdx]!.line,
        endLine: lines[endIdx]!.line,
        rawText: source.slice(from, to),
        text: displayLines.join('\n').trim(),
        id: inlineId,
        idSpan: inlineSpan,
        placement: 'after-unit',
        insertAt: to,
        canInsertId: canMutate,
      });
      blankLinesSinceLastBlock = 0;
      idx = endIdx + 1;
      continue;
    }

    // 9. List / Task item (each item is its own block before nested child items)
    const listMatch = LIST_ITEM_RE.exec(visible);
    if (listMatch) {
      const startIdx = idx;
      const baseIndent = listMatch[1]!.length;
      let endIdx = idx;
      let ambiguous = false;
      // Include indented plain continuation lines belonging strictly to this item (not child lists/fences/quotes).
      while (endIdx + 1 < lines.length) {
        const nextLine = lineTextAt(endIdx + 1);
        if (!nextLine.trim()) break;
        if (LIST_ITEM_RE.test(nextLine) || ATX_HEADING_RE.test(nextLine) || QUOTE_LINE_RE.test(nextLine) || STANDALONE_ID_RE.test(nextLine)) {
          break;
        }
        if (FENCE_OPEN_RE.test(nextLine)) {
          ambiguous = true;
          break;
        }
        const nextIndent = /^[ \t]*/.exec(nextLine)?.[0].length ?? 0;
        if (nextIndent <= baseIndent) break;
        endIdx += 1;
      }
      const from = lines[startIdx]!.from + bomShift;
      const lastEntry = lines[endIdx]!;
      const lastRaw = lineTextAt(endIdx);
      const lastBomShift = endIdx === 0 && lastEntry.text.startsWith('\uFEFF') ? 1 : 0;
      const stripped = stripTerminalBlockId(lastRaw);
      const textLines = lines.slice(startIdx, endIdx + 1).map((l, i) => {
        const s = i === endIdx - startIdx ? stripped.text : l.text;
        return i === 0 ? s.trim() : s.trim();
      });
      blocks.push({
        kind: 'list-item',
        from,
        to: lastEntry.to,
        line: lines[startIdx]!.line,
        endLine: lastEntry.line,
        rawText: source.slice(from, lastEntry.to),
        text: textLines.join('\n').trim(),
        id: stripped.id,
        idSpan:
          stripped.idFrom !== undefined && stripped.idTo !== undefined
            ? { from: lastEntry.from + lastBomShift + stripped.idFrom, to: lastEntry.from + lastBomShift + stripped.idTo }
            : undefined,
        placement: 'inline-end',
        insertAt: lastEntry.from + lastBomShift + inlineInsertOffsetInLine(stripped.text),
        canInsertId: canMutate && !ambiguous && endIdx === startIdx,
      });
      blankLinesSinceLastBlock = 0;
      idx = endIdx + 1;
      continue;
    }

    // 10. Paragraph (contiguous prose/tag lines)
    const startIdx = idx;
    let endIdx = idx;
    while (endIdx + 1 < lines.length) {
      const nextRaw = lineTextAt(endIdx + 1);
      if (!nextRaw.trim()) break;
      if (
        ATX_HEADING_RE.test(nextRaw) ||
        FENCE_OPEN_RE.test(nextRaw) ||
        HR_RE.test(nextRaw) ||
        QUOTE_LINE_RE.test(nextRaw) ||
        LIST_ITEM_RE.test(nextRaw) ||
        STANDALONE_ID_RE.test(nextRaw)
      ) {
        break;
      }
      // Stop if next line starts a table
      if (
        isTableRowCandidate(nextRaw) &&
        endIdx + 2 < lines.length &&
        isTableDelimiterLine(lineTextAt(endIdx + 2))
      ) {
        break;
      }
      // Stop if next line starts a comment block
      if (nextRaw.trimStart().startsWith('<!--') || nextRaw.trimStart().startsWith('%%')) break;
      endIdx += 1;
    }
    const from = lines[startIdx]!.from + bomShift;
    const lastEntry = lines[endIdx]!;
    const lastRaw = lineTextAt(endIdx);
    const lastBomShift = endIdx === 0 && lastEntry.text.startsWith('\uFEFF') ? 1 : 0;
    const stripped = stripTerminalBlockId(lastRaw);
    const displayLines = lines.slice(startIdx, endIdx + 1).map((_, i) => {
      const t = i === endIdx - startIdx ? stripped.text : lineTextAt(startIdx + i);
      return t.trim();
    });
    blocks.push({
      kind: 'paragraph',
      from,
      to: lastEntry.to,
      line: lines[startIdx]!.line,
      endLine: lastEntry.line,
      rawText: source.slice(from, lastEntry.to),
      text: displayLines.join('\n').trim(),
      id: stripped.id,
      idSpan:
        stripped.idFrom !== undefined && stripped.idTo !== undefined
          ? { from: lastEntry.from + lastBomShift + stripped.idFrom, to: lastEntry.from + lastBomShift + stripped.idTo }
          : undefined,
      placement: 'inline-end',
      insertAt: lastEntry.from + lastBomShift + inlineInsertOffsetInLine(stripped.text),
      canInsertId: canMutate && !commentState.inHtml && !commentState.inObsidian,
    });
    blankLinesSinceLastBlock = 0;
    idx = endIdx + 1;
  }

  // Count all IDs (case-insensitive) and exclude ambiguous duplicates from `byId`.
  const counts = new Map<string, number>();
  for (const block of blocks) {
    if (!block.id) continue;
    const key = block.id.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const byId = new Map<string, NoteBlock>();
  const duplicateIds = new Set<string>();
  const allIds = new Set<string>(counts.keys());
  for (const block of blocks) {
    if (!block.id) continue;
    const key = block.id.toLowerCase();
    if ((counts.get(key) ?? 0) > 1) {
      block.duplicateId = true;
      duplicateIds.add(key);
    } else {
      byId.set(key, block);
    }
  }

  return { blocks, byId, duplicateIds, allIds, mixedEol };
}

export type BlockMatchResult =
  | { status: 'found'; block: NoteBlock }
  | { status: 'duplicate' }
  | { status: 'missing' };

/** Looks up a single block ID (case-insensitive) on a pre-extracted block map or raw note text. */
export function findBlockMatch(
  source: string | ExtractedBlocks,
  blockId: string | undefined,
): BlockMatchResult {
  const clean = blockId?.trim().toLowerCase();
  if (!clean) return { status: 'missing' };
  const extracted = typeof source === 'string' ? extractNoteBlocks(source) : source;
  if (extracted.duplicateIds.has(clean)) return { status: 'duplicate' };
  const block = extracted.byId.get(clean);
  return block ? { status: 'found', block } : { status: 'missing' };
}

// Bounded on-demand LRU cache keyed by (root, path) with exact-text validation.
// Never scans or parses the vault eagerly!
const BLOCK_CACHE_LIMIT = 64;
const blockCache = new Map<string, { text: string; parsed: ExtractedBlocks }>();

export function getCachedNoteBlocks(
  root: string | undefined,
  path: string,
  text: string,
): ExtractedBlocks {
  const key = `${root ?? ''}\0${path}`;
  const hit = blockCache.get(key);
  if (hit && hit.text === text) {
    // Refresh LRU order
    blockCache.delete(key);
    blockCache.set(key, hit);
    return hit.parsed;
  }
  const parsed = extractNoteBlocks(text);
  blockCache.set(key, { text, parsed });
  if (blockCache.size > BLOCK_CACHE_LIMIT) {
    const oldest = blockCache.keys().next().value;
    if (oldest !== undefined) blockCache.delete(oldest);
  }
  return parsed;
}

export function clearBlockCache(): void {
  blockCache.clear();
}
