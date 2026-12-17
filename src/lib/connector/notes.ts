import { parseNote } from '../frontmatter';
import { ConnectorError } from './errors';

export interface HeadingSpan {
  /** Heading title without leading hashes or trailing closing hashes. */
  h: string;
  level: number;
  /** Inclusive 1-based line range [headingLine, sectionEndLine]. */
  lines: [number, number];
  /** Transient revision-bound anchor ID (never written to disk). */
  id: string;
  /** Breadcrumb path for disambiguation (e.g. "Plan > Delivery"). */
  breadcrumb: string;
  /** 1-based start line of the section body (line after heading). */
  bodyStartLine: number;
  /** 0-based character offset of the heading line start. */
  startOffset: number;
  /** 0-based character offset of the section body start. */
  bodyStartOffset: number;
  /** 0-based character offset of the section end (exclusive). */
  endOffset: number;
}

export interface BlockSpan {
  id: string;
  /** 1-based line number of the block. */
  line: number;
  /** 0-based start and end offsets of the block line (excluding trailing EOL). */
  startOffset: number;
  endOffset: number;
}

export interface NoteOutline {
  rev: string;
  len: number;
  lines: number;
  props?: string[];
  summary?: Record<string, string | number | boolean>;
  headings: HeadingSpan[];
  blocks: BlockSpan[];
  duplicateBlocks: Set<string>;
  lineStarts: number[];
  rawLines: string[];
  bodyStartOffset: number;
  bodyStartLine: number;
}

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const MASK64 = 0xffffffffffffffffn;

/**
 * Computes a deterministic 16-char base64url opaque revision token for note text.
 * Uses two independent 64-bit FNV-1a/SplitMix passes mixed with UTF-16 length
 * so any byte/character mutation changes the revision synchronously.
 */
export function noteRevision(text: string): string {
  let h1 = 0xcbf29ce484222325n;
  let h2 = 0x84222325cbf29ce4n;
  const len = text.length;
  for (let i = 0; i < len; i++) {
    const c = BigInt(text.charCodeAt(i));
    h1 = ((h1 ^ c) * 0x100000001b3n) & MASK64;
    h2 = ((h2 ^ (c + BigInt((i & 255) + 1))) * 0x100000001b3n) & MASK64;
  }
  h1 = ((h1 ^ BigInt(len)) * 0xbf58476d1ce4e5b9n) & MASK64;
  h1 = ((h1 ^ (h1 >> 30n)) * 0x94d049bb133111ebn) & MASK64;
  h2 = ((h2 ^ BigInt(len * 31)) * 0x94d049bb133111ebn) & MASK64;
  h2 = ((h2 ^ (h2 >> 27n)) * 0xbf58476d1ce4e5b9n) & MASK64;
  const combined = ((h1 & 0xffffffffffffn) << 48n) | (h2 & 0xffffffffffffn);
  let out = '';
  for (let shift = 90n; shift >= 0n; shift -= 6n) {
    out += B64URL[Number((combined >> shift) & 0x3fn)]!;
  }
  return out;
}

/** Slices a JS string by at most `maxChars` code units without splitting a UTF-16 surrogate pair. */
export function sliceUnicode(text: string, start: number, maxChars: number): { slice: string; nextOffset?: number } {
  if (start >= text.length) return { slice: '' };
  let safeStart = start;
  if (safeStart > 0) {
    const code = text.charCodeAt(safeStart);
    if (code >= 0xdc00 && code <= 0xdfff) safeStart += 1;
  }
  let end = Math.min(text.length, safeStart + maxChars);
  if (end < text.length) {
    const last = text.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end -= 1;
    if (end <= safeStart) end = Math.min(text.length, safeStart + 2);
  }
  return {
    slice: text.slice(safeStart, end),
    nextOffset: end < text.length ? end : undefined,
  };
}

const SUMMARY_KEYS = new Set(['status', 'date', 'type', 'rating', 'mood', 'owner', 'category', 'artist', 'author', 'director']);

/**
 * Parses a Markdown note into a revision-bound outline with 1-based line spans
 * and transient anchors, ignoring YAML frontmatter, code fences, and comments.
 */
export function parseNoteOutline(text: string): NoteOutline {
  const rev = noteRevision(text);
  const rawLines: string[] = [];
  const lineStarts: number[] = [];
  const lineEnds: number[] = [];

  let cursor = 0;
  while (cursor <= text.length) {
    const lf = text.indexOf('\n', cursor);
    if (lf === -1) {
      lineStarts.push(cursor);
      const raw = text.slice(cursor);
      rawLines.push(raw.endsWith('\r') ? raw.slice(0, -1) : raw);
      lineEnds.push(text.length);
      break;
    }
    lineStarts.push(cursor);
    const hasCr = lf > cursor && text.charCodeAt(lf - 1) === 13;
    rawLines.push(text.slice(cursor, hasCr ? lf - 1 : lf));
    lineEnds.push(lf + 1);
    cursor = lf + 1;
    if (cursor === text.length) {
      break;
    }
  }
  if (!rawLines.length) {
    rawLines.push('');
    lineStarts.push(0);
    lineEnds.push(0);
  }

  const totalLines = rawLines.length;
  let bodyStartLine = 1;
  let bodyStartOffset = 0;

  let inFrontmatter = /^\uFEFF?---[ \t]*$/.test(rawLines[0] ?? '');
  let fence: { char: string; length: number } | undefined;
  let inHtmlComment = false;
  let inObsidianComment = false;

  const rawHeadings: Array<{
    h: string;
    level: number;
    line: number;
    startOffset: number;
    bodyStartOffset: number;
    bodyStartLine: number;
  }> = [];
  const blocks: BlockSpan[] = [];
  const seenBlocks = new Set<string>();
  const duplicateBlocks = new Set<string>();

  for (let i = 0; i < totalLines; i++) {
    const line = rawLines[i] ?? '';
    const lineNo = i + 1;

    if (inFrontmatter) {
      if (i > 0 && /^---[ \t]*$/.test(line)) {
        inFrontmatter = false;
        bodyStartLine = Math.min(totalLines + 1, lineNo + 1);
        bodyStartOffset = lineEnds[i] ?? text.length;
      }
      continue;
    }

    const trimmed = line.trim();

    if (fence) {
      const close = /^(`{3,}|~{3,})[ \t]*$/.exec(trimmed);
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.length) {
        fence = undefined;
      }
      continue;
    }

    if (inHtmlComment) {
      if (line.includes('-->')) inHtmlComment = false;
      continue;
    }

    if (inObsidianComment) {
      if (line.includes('%%')) inObsidianComment = false;
      continue;
    }

    const openFence = /^(`{3,}|~{3,})/.exec(trimmed);
    if (openFence) {
      fence = { char: openFence[1]![0]!, length: openFence[1]!.length };
      continue;
    }

    if (trimmed.startsWith('<!--')) {
      if (!trimmed.includes('-->', 4)) inHtmlComment = true;
      continue;
    }

    if (trimmed.startsWith('%%')) {
      if (!trimmed.includes('%%', 2)) inObsidianComment = true;
      continue;
    }

    const heading = /^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(line);
    if (heading) {
      rawHeadings.push({
        level: heading[1]!.length,
        h: heading[2]!.trim(),
        line: lineNo,
        startOffset: lineStarts[i]!,
        bodyStartOffset: lineEnds[i] ?? text.length,
        bodyStartLine: lineNo + 1,
      });
      continue;
    }

    const blockMatch = /(?:^|\s)\^([A-Za-z0-9-]+)[ \t]*$/.exec(line);
    if (blockMatch) {
      const blockId = blockMatch[1]!;
      if (seenBlocks.has(blockId)) {
        duplicateBlocks.add(blockId);
      } else {
        seenBlocks.add(blockId);
      }
      blocks.push({
        id: blockId,
        line: lineNo,
        startOffset: lineStarts[i]!,
        endOffset: lineStarts[i]! + line.length,
      });
    }
  }

  const headings: HeadingSpan[] = [];
  const stack: Array<{ level: number; h: string }> = [];
  const revPrefix = rev.slice(0, 6);

  for (let i = 0; i < rawHeadings.length; i++) {
    const cur = rawHeadings[i]!;
    while (stack.length && stack[stack.length - 1]!.level >= cur.level) stack.pop();
    stack.push({ level: cur.level, h: cur.h });
    const breadcrumb = stack.map((item) => item.h).join(' > ');

    let endLine = totalLines;
    let endOffset = text.length;
    for (let j = i + 1; j < rawHeadings.length; j++) {
      if (rawHeadings[j]!.level <= cur.level) {
        endLine = rawHeadings[j]!.line - 1;
        endOffset = rawHeadings[j]!.startOffset;
        break;
      }
    }

    headings.push({
      h: cur.h,
      level: cur.level,
      lines: [cur.line, Math.max(cur.line, endLine)],
      id: `s${i + 1}-${revPrefix}`,
      breadcrumb,
      bodyStartLine: cur.bodyStartLine,
      startOffset: cur.startOffset,
      bodyStartOffset: cur.bodyStartOffset,
      endOffset,
    });
  }

  const parsed = parseNote(text);
  const propKeys = !parsed.error ? Object.keys(parsed.properties) : [];
  const props = propKeys.length ? propKeys.slice(0, 24) : undefined;
  const summary: Record<string, string | number | boolean> = {};
  if (!parsed.error) {
    for (const key of propKeys.slice(0, 24)) {
      if (!SUMMARY_KEYS.has(key.toLowerCase())) continue;
      const val = parsed.properties[key];
      if (typeof val === 'string' && val.length <= 80) summary[key] = val;
      else if (typeof val === 'number' && Number.isFinite(val)) summary[key] = val;
      else if (typeof val === 'boolean') summary[key] = val;
    }
  }

  return {
    rev,
    len: text.length,
    lines: totalLines,
    ...(props ? { props } : {}),
    ...(Object.keys(summary).length ? { summary } : {}),
    headings,
    blocks,
    duplicateBlocks,
    lineStarts,
    rawLines,
    bodyStartOffset,
    bodyStartLine,
  };
}

const normalizeHeading = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** Resolves a section selector by anchor ID, breadcrumb ("Parent > Child"), or unique title. */
export function resolveHeading(outline: NoteOutline, selector: string, path: string): HeadingSpan {
  const trimmed = selector.trim();
  if (!trimmed) throw new ConnectorError('invalid', 'Provide a section heading or anchor ID.', { path });

  const byId = outline.headings.find((h) => h.id === trimmed);
  if (byId) return byId;

  if (/^s\d+-[A-Za-z0-9_-]{6}$/.test(trimmed)) {
    throw new ConnectorError('stale_rev', 'Section anchor does not match the current note revision.', {
      retry: 'read_outline',
      path,
      rev: outline.rev,
    });
  }

  const norm = normalizeHeading(trimmed);
  if (trimmed.includes('>')) {
    const byCrumb = outline.headings.filter((h) => normalizeHeading(h.breadcrumb) === norm);
    if (byCrumb.length === 1) return byCrumb[0]!;
    if (byCrumb.length > 1) {
      throw new ConnectorError('ambiguous', `Multiple sections match "${trimmed}". Pass an anchor id from the outline.`, {
        retry: 'read_outline',
        path,
        rev: outline.rev,
      });
    }
  }

  const byTitle = outline.headings.filter((h) => normalizeHeading(h.h) === norm);
  if (byTitle.length === 1) return byTitle[0]!;
  if (byTitle.length > 1) {
    throw new ConnectorError('ambiguous', `Multiple headings are named "${trimmed}". Use breadcrumb or anchor id from the outline.`, {
      retry: 'read_outline',
      path,
      rev: outline.rev,
    });
  }

  throw new ConnectorError('not_found', `Section "${trimmed}" was not found.`, {
    retry: 'read_outline',
    path,
    rev: outline.rev,
  });
}

export interface ReadNoteTargetArgs {
  section?: string;
  line_range?: [number, number];
  block_id?: string;
  offset?: number;
  max_chars?: number;
  if_rev?: string;
  include_heading?: boolean;
}

/**
 * Reads a note outline-first or returns one targeted slice (`section`, `line_range`,
 * `block_id`, or explicit `offset`), always bound to an opaque `rev`.
 */
export function readNoteTarget(path: string, text: string, args: ReadNoteTargetArgs): Record<string, unknown> {
  const outline = parseNoteOutline(text);

  if (args.if_rev !== undefined && args.if_rev === outline.rev) {
    return { path, rev: outline.rev, unchanged: true };
  }

  const selectors = [
    args.section !== undefined ? 'section' : undefined,
    args.line_range !== undefined ? 'line_range' : undefined,
    args.block_id !== undefined ? 'block_id' : undefined,
    args.offset !== undefined ? 'offset' : undefined,
  ].filter(Boolean);

  if (selectors.length > 1) {
    throw new ConnectorError('invalid', 'Specify at most one of section, line_range, block_id or offset.', { path });
  }

  const maxChars = args.max_chars ?? 800;

  if (selectors.length === 0) {
    return {
      path,
      rev: outline.rev,
      len: outline.len,
      lines: outline.lines,
      ...(outline.props ? { props: outline.props } : {}),
      ...(outline.summary ? { summary: outline.summary } : {}),
      headings: outline.headings.slice(0, 60).map(({ h, level, lines, id }) => ({ h, level, lines, id })),
      ...(outline.headings.length > 60 ? { truncated: true } : {}),
    };
  }

  if (args.section !== undefined) {
    const heading = resolveHeading(outline, args.section, path);
    const startOffset = args.include_heading ? heading.startOffset : heading.bodyStartOffset;
    const rawSlice = text.slice(startOffset, heading.endOffset).replace(/(?:\r?\n)+$/, '');
    const { slice, nextOffset } = sliceUnicode(rawSlice, 0, maxChars);
    const startLine = args.include_heading ? heading.lines[0] : Math.min(heading.bodyStartLine, heading.lines[1]);
    return {
      path,
      rev: outline.rev,
      line: startLine,
      text: slice,
      ...(nextOffset !== undefined ? { next: startOffset + nextOffset, truncated: true } : {}),
    };
  }

  if (args.line_range !== undefined) {
    const [startLine, endLine] = args.line_range;
    if (startLine < 1 || endLine < startLine || startLine > outline.lines) {
      throw new ConnectorError('invalid', `line_range must be within 1..${outline.lines}.`, { path, rev: outline.rev });
    }
    const clampedEnd = Math.min(endLine, outline.lines);
    const selected = outline.rawLines.slice(startLine - 1, clampedEnd).join('\n');
    const { slice, nextOffset } = sliceUnicode(selected, 0, maxChars);
    return {
      path,
      rev: outline.rev,
      line: startLine,
      endLine: clampedEnd,
      text: slice,
      ...(nextOffset !== undefined ? { next: outline.lineStarts[startLine - 1]! + nextOffset, truncated: true } : {}),
    };
  }

  if (args.block_id !== undefined) {
    const cleanId = args.block_id.trim().replace(/^\^/, '');
    if (!cleanId) throw new ConnectorError('invalid', 'Provide a non-empty block_id.', { path });
    if (outline.duplicateBlocks.has(cleanId)) {
      throw new ConnectorError('ambiguous', `Multiple blocks share ^${cleanId}. Read by line_range instead.`, {
        retry: 'read_outline',
        path,
        rev: outline.rev,
      });
    }
    const found = outline.blocks.find((b) => b.id === cleanId);
    if (!found) {
      throw new ConnectorError('not_found', `Block ^${cleanId} was not found.`, {
        retry: 'read_outline',
        path,
        rev: outline.rev,
      });
    }
    const rawBlock = text.slice(found.startOffset, found.endOffset);
    const { slice, nextOffset } = sliceUnicode(rawBlock, 0, maxChars);
    return {
      path,
      rev: outline.rev,
      line: found.line,
      text: slice,
      ...(nextOffset !== undefined ? { next: found.startOffset + nextOffset, truncated: true } : {}),
    };
  }

  const offset = Math.min(args.offset ?? 0, text.length);
  const { slice, nextOffset } = sliceUnicode(text, offset, maxChars);
  return {
    path,
    rev: outline.rev,
    offset,
    text: slice,
    ...(nextOffset !== undefined ? { next: nextOffset, truncated: true } : {}),
  };
}
