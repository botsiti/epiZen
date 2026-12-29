import { markdownKeymap, markdownLanguage, pasteURLAsLink } from '@codemirror/lang-markdown';
import { Language, LanguageSupport, syntaxTree } from '@codemirror/language';
import { Facet, Prec, StateEffect, StateField, type ChangeDesc, type EditorState, type Text, type Transaction } from '@codemirror/state';
import { keymap } from '@codemirror/view';
import type { SyntaxNode, Tree } from '@lezer/common';
import type { MarkdownParser } from '@lezer/markdown';
import {
  extractNoteBlocks,
  maskCommentsOnLine,
  parseHeadingBlockLine,
  type BlockMatchResult,
  type NoteBlock,
} from '../../lib/blockLinks';
import { frontmatterHeader, parseNote, type Properties } from '../../lib/frontmatter';
import { headingLinkKey, type NoteHeading } from '../../lib/headingLinks';
import { externalSyncAnnotation, previewJumpAnnotation } from './editorSync';
import { findGfmTables, type GfmTable } from '../../lib/gfmTables';
import { parseCalloutMarker, type CalloutMarker } from '../../lib/markdown';
import type { LivePreviewDocInput, SelfDocHandle } from '../../lib/noteLinkAdapters';
import type { FragmentKind } from '../../lib/wikilinkSyntax';
import { isMermaidLanguage } from './mermaidLoader';

/** Dispatched when target notes/headings/texts change so live-preview link decorations refresh immediately. */
export const livePreviewRefreshEffect = StateEffect.define<void>();

export interface LivePreviewLinkInfo {
  /** Resolved note exists in the vault. */
  noteExists: boolean;
  fragmentKind?: FragmentKind;
  /** Heading part when split (undefined when link points to a whole note, including `#`-in-title notes). */
  heading?: string;
  /** Block ID (without `^`) when `fragmentKind === 'block'`. */
  blockId?: string;
  /** True when `heading` is set and does not match any heading in the target note yet. */
  missingHeading?: boolean;
  /** True when `blockId` is set and does not exist in the target note yet. */
  missingBlock?: boolean;
  /** True when `blockId` appears multiple times in the target note (ambiguous). */
  duplicateBlock?: boolean;
  /** Short excerpt of the matched target block for tooltip preview. */
  blockExcerpt?: string;
  /** Note target portion before `#`/`^` (empty string for same-note links). */
  target?: string;
  /** True for same-note `[[#Heading]]` or `[[#^id]]`. */
  isSameNote?: boolean;
}

export type LivePreviewLinkResolver = (rawDestination: string, currentDoc: LivePreviewDocInput) => LivePreviewLinkInfo | undefined;
export type { LivePreviewDocInput, SelfDocHandle };

export interface LivePreviewAssetInfo {
  kind: 'image' | 'note' | 'base' | 'missing';
  /** Vault-relative file path when resolved. */
  path?: string;
}

export type LivePreviewAssetResolver = (target: string) => LivePreviewAssetInfo | undefined;

export type LivePreviewDocumentMode = 'note' | 'slice';

export interface LivePreviewConfig {
  resolveLink?: LivePreviewLinkResolver;
  resolveAsset?: LivePreviewAssetResolver;
  /** Vault-relative path of the current note for resolving local Markdown links (`[label](Note.md)`). */
  fromPath?: string;
  documentMode: LivePreviewDocumentMode;
  passive: boolean;
  onOpenLink?: (target: string) => void;
}

const DEFAULT_PREVIEW_CONFIG: LivePreviewConfig = {
  documentMode: 'note',
  passive: false,
};

export const previewConfigFacet = Facet.define<Partial<LivePreviewConfig>, LivePreviewConfig>({
  combine(values) {
    const merged: LivePreviewConfig = { ...DEFAULT_PREVIEW_CONFIG };
    for (const v of values) {
      if (v.resolveLink !== undefined) merged.resolveLink = v.resolveLink;
      if (v.resolveAsset !== undefined) merged.resolveAsset = v.resolveAsset;
      if (v.fromPath !== undefined) merged.fromPath = v.fromPath;
      if (v.documentMode !== undefined) merged.documentMode = v.documentMode;
      if (v.passive !== undefined) merged.passive = v.passive;
      if (v.onOpenLink !== undefined) merged.onOpenLink = v.onOpenLink;
    }
    return merged;
  },
});

const highlightDelimiter = { resolve: 'Highlight', mark: 'HighlightMark' };

/** Shared CodeMirror Markdown language with Obsidian highlight, wikilink, and wiki-embed inline nodes. */
const noteMarkdownLanguage = new Language(
  markdownLanguage.data,
  (markdownLanguage.parser as unknown as MarkdownParser).configure([{
    defineNodes: [{ name: 'Highlight' }, { name: 'HighlightMark' }, { name: 'WikiLink' }, { name: 'WikiEmbed' }],
    parseInline: [
      {
        name: 'Highlight',
        before: 'Emphasis',
        parse(cx, next, pos) {
          if (next !== 61 || cx.char(pos + 1) !== 61 || cx.char(pos + 2) === 61 || cx.char(pos - 1) === 61) return -1;
          return cx.addDelimiter(
            highlightDelimiter,
            pos,
            pos + 2,
            !/\s/.test(cx.slice(pos + 2, pos + 3)),
            !/\s/.test(cx.slice(pos - 1, pos)),
          );
        },
      },
      {
        name: 'WikiEmbed',
        before: 'Image',
        parse(cx, next, pos) {
          if (next !== 33 || cx.char(pos + 1) !== 91 || cx.char(pos + 2) !== 91) return -1;
          const match = /^!\[\[[^\]\n]+\]\]/.exec(cx.slice(pos, cx.end));
          return match ? cx.addElement(cx.elt('WikiEmbed', pos, pos + match[0].length)) : -1;
        },
      },
      {
        name: 'WikiLink',
        before: 'Link',
        parse(cx, next, pos) {
          if (next !== 91 || cx.char(pos + 1) !== 91) return -1;
          const match = /^\[\[[^\]\n]+\]\]/.exec(cx.slice(pos, cx.end));
          return match ? cx.addElement(cx.elt('WikiLink', pos, pos + match[0].length)) : -1;
        },
      },
    ],
  }]),
  [],
  'markdown',
);

export const noteMarkdown = new LanguageSupport(noteMarkdownLanguage, [
  Prec.high(keymap.of(markdownKeymap)),
  pasteURLAsLink,
]);

const bodyReparseLanguage = noteMarkdown.language;

export interface Span {
  from: number;
  to: number;
}

export type FrontmatterStatus = 'valid' | 'invalid' | 'unfinished';

export interface FrontmatterBlock {
  kind: 'frontmatter';
  status: FrontmatterStatus;
  /** Content start offset (after optional leading BOM `\uFEFF`). */
  from: number;
  /** Inclusive end offset of closing `---` (excluding trailing body newline) or unfinished YAML end. */
  to: number;
  /** Offset where the Markdown body starts (past the closing `---\n`). */
  bodyStart: number;
  header: string;
  properties?: Properties;
  error?: string;
}

export interface CalloutBlock {
  kind: 'callout';
  from: number;
  to: number;
  type: string;
  fold: CalloutMarker['fold'];
  markerFrom: number;
  markerTo: number;
  titleFrom: number;
  titleTo: number;
}

export interface MermaidBlock {
  kind: 'mermaid';
  from: number;
  to: number;
  codeFrom: number;
  codeTo: number;
  source: string;
}

export interface CodeBlockInfo {
  kind: 'codeBlock';
  from: number;
  to: number;
  fenced: boolean;
  language: string;
  codeFrom: number;
  codeTo: number;
}

export interface TableBlock {
  kind: 'table';
  from: number;
  to: number;
  table: GfmTable;
}

export interface HorizontalRuleBlock {
  kind: 'horizontalRule';
  from: number;
  to: number;
}

export interface ImageEmbedBlock {
  kind: 'imageEmbed';
  from: number;
  to: number;
  syntax: 'wiki' | 'markdown';
  rawInner: string;
  alt?: string;
  url?: string;
}

export type OwnedBlock =
  | FrontmatterBlock
  | CalloutBlock
  | MermaidBlock
  | CodeBlockInfo
  | TableBlock
  | HorizontalRuleBlock
  | ImageEmbedBlock;

export interface PreviewIndex {
  documentMode: LivePreviewDocumentMode;
  frontmatter: FrontmatterBlock | undefined;
  /** Strictly disjoint owned blocks sorted ascending by `from`. */
  blocks: readonly OwnedBlock[];
  /** Filtered standalone GFM tables from a single `findGfmTables` pass (shared with `#98` `tablePreviewField`). */
  tables: readonly GfmTable[];
  /** Non-overlapping excluded ranges (YAML, fenced/indented code, HTML comments, Obsidian `%%` comments). */
  excludedRanges: readonly Span[];
  /** Normalized CommonMark link reference definition labels present in the document. */
  linkReferences: ReadonlySet<string>;
  /** Normalized CommonMark link reference definition URLs keyed by normalized label. */
  linkReferenceUrls: ReadonlyMap<string, string>;
  /** GFM footnote definitions (`[^id]: ...`) mapped from lowercase id to 1-based ordinal. */
  footnoteDefinitions: ReadonlyMap<string, number>;
  /** Body tree used when YAML contained fence-like text that derailed CM's syntaxTree. */
  bodyTree: Tree | null;
  /** Document offset added to `bodyTree` positions (equals `frontmatter.bodyStart` when `bodyTree` is non-null). */
  bodyTreeOffset: number;
  /** Character offset in the document up to which Lezer syntaxTree blocks have been indexed. */
  indexedTreeTo: number;
  /** Sorted non-overlapping fenced/indented code block spans collected from the syntax tree. */
  codeSpans: readonly Span[];
  /** Sorted non-overlapping HTML comment spans collected from the syntax tree. */
  htmlCommentSpans: readonly Span[];
  /** Sorted non-overlapping Obsidian `%% ... %%` comment spans. */
  obsidianCommentSpans: readonly Span[];
  /** Monotonic document revision incremented only on `tr.docChanged`. */
  docRevision: number;
  /** Lazy incremental self-note heading cache (computed on demand, updated incrementally on edits). */
  selfHeadingsCache: SelfHeadingsSlot;
  /** Lazy incremental self-note block-ID cache (computed on demand, updated incrementally on edits). */
  selfBlocksCache: SelfBlocksSlot;
  /** Diagnostic counter incremented each time a full index rebuild runs. */
  rebuilds: number;
  /** Diagnostic counter incremented each time a localized incremental window update runs. */
  incrementalUpdates: number;
  /** Dirty range updated by the most recent incremental transaction, or `null` after a full rebuild. */
  lastDirtyWindow: Span | null;
}

interface SelfHeadingsSlot {
  value: readonly NoteHeading[] | null;
}

interface SelfBlocksData {
  idBlocks: readonly NoteBlock[];
  byId: ReadonlyMap<string, NoteBlock>;
  duplicateIds: ReadonlySet<string>;
}

interface SelfBlocksSlot {
  value: SelfBlocksData | null;
}

// Bounded LRU cache for validated YAML frontmatter headers so body edits never re-parse YAML.
const MAX_YAML_CACHE = 256;
const yamlHeaderCache = new Map<string, { status: 'valid' | 'invalid'; properties?: Properties; error?: string }>();

function validateYamlHeader(header: string): { status: 'valid' | 'invalid'; properties?: Properties; error?: string } {
  const cached = yamlHeaderCache.get(header);
  if (cached) {
    yamlHeaderCache.delete(header);
    yamlHeaderCache.set(header, cached);
    return cached;
  }
  const parsed = parseNote(`---\n${header}\n---\n`);
  const entry: { status: 'valid' | 'invalid'; properties?: Properties; error?: string } = parsed.error
    ? { status: 'invalid', error: parsed.error }
    : { status: 'valid', properties: parsed.properties };
  if (yamlHeaderCache.size >= MAX_YAML_CACHE) {
    const oldest = yamlHeaderCache.keys().next().value;
    if (oldest !== undefined) yamlHeaderCache.delete(oldest);
  }
  yamlHeaderCache.set(header, entry);
  return entry;
}

const YAML_KEY_LINE_RE = /^[A-Za-z0-9_.\-\u00C0-\u024F\u0400-\u04FF][\w.\- \u00C0-\u024F\u0400-\u04FF]*:[ \t]*(?:.*)?$/;
const CLOSING_FENCE_RE = /^---[ \t]*$/;

/**
 * Inspect leading YAML frontmatter on CM LF coordinates in O(header lines).
 * Returns undefined for slice mode or when line 1 is not a `---` opener.
 */
export function analyzeFrontmatter(doc: Text, allowFrontmatter: boolean): FrontmatterBlock | undefined {
  if (!allowFrontmatter || doc.lines < 2) return undefined;
  const line1 = doc.line(1);
  const bomLen = line1.text.startsWith('\uFEFF') ? 1 : 0;
  const firstText = line1.text.slice(bomLen);
  // Match frontmatterHeader strictly: opening line is `---` (exact, matching src/lib/frontmatter.ts:32).
  if (firstText !== '---') return undefined;

  for (let ln = 2; ln <= doc.lines; ln += 1) {
    const line = doc.line(ln);
    if (CLOSING_FENCE_RE.test(line.text)) {
      const prefixEnd = line.to < doc.length ? line.to + 1 : line.to;
      const prefix = doc.sliceString(0, prefixEnd);
      const fm = frontmatterHeader(prefix);
      if (!fm) return undefined;
      const validated = validateYamlHeader(fm.header);
      return {
        kind: 'frontmatter',
        status: validated.status,
        from: bomLen,
        to: line.to,
        bodyStart: fm.bodyStart,
        header: fm.header,
        properties: validated.properties,
        error: validated.error,
      };
    }
  }

  // No closing `---` found: distinguish unfinished YAML while typing from a genuine lone opening HR (`---\n\nParagraph`).
  const line2 = doc.line(2);
  if (YAML_KEY_LINE_RE.test(line2.text)) {
    let endPos = line2.to;
    for (let ln = 3; ln <= doc.lines; ln += 1) {
      const line = doc.line(ln);
      if (line.text.trim().length === 0) break;
      endPos = line.to;
    }
    return {
      kind: 'frontmatter',
      status: 'unfinished',
      from: bomLen,
      to: endPos,
      bodyStart: endPos < doc.length ? endPos + 1 : doc.length,
      header: doc.sliceString(line1.to + 1, endPos),
    };
  }

  return undefined;
}

/** Normalize a CommonMark reference link label for case-insensitive lookup. */
export function normalizeLinkRefLabel(raw: string): string {
  const trimmed = raw.startsWith('[') && raw.endsWith(']') ? raw.slice(1, -1) : raw;
  return trimmed.trim().replace(/\s+/g, ' ').toLowerCase();
}

function countPrecedingBackslashes(text: string, pos: number): number {
  let count = 0;
  for (let i = pos - 1; i >= 0 && text.charCodeAt(i) === 92; i -= 1) count += 1;
  return count;
}

function findClosingBackticks(text: string, start: number, ticks: number): number {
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

/** Scan Obsidian `%% ... %%` comments outside frontmatter and fenced/indented code spans. */
function findObsidianComments(doc: Text, startOffset: number, skipRanges: readonly Span[]): Span[] {
  const ranges: Span[] = [];
  if (startOffset >= doc.length) return ranges;

  let skipIdx = 0;
  const isSkipped = (pos: number): Span | undefined => {
    while (skipIdx < skipRanges.length && skipRanges[skipIdx]!.to <= pos) skipIdx += 1;
    const cur = skipRanges[skipIdx];
    return cur && cur.from <= pos && pos < cur.to ? cur : undefined;
  };

  const firstLine = doc.lineAt(startOffset).number;
  let openFrom = -1;

  for (let ln = firstLine; ln <= doc.lines; ln += 1) {
    const line = doc.line(ln);
    const skipped = isSkipped(line.from);
    if (skipped && skipped.to >= line.to) {
      continue;
    }
    const text = line.text;
    let pos = line.from < startOffset ? startOffset - line.from : 0;
    while (pos < text.length) {
      const absPos = line.from + pos;
      const inSkip = isSkipped(absPos);
      if (inSkip) {
        pos = Math.min(text.length, inSkip.to - line.from);
        continue;
      }
      if (openFrom !== -1) {
        const close = text.indexOf('%%', pos);
        if (close === -1) {
          pos = text.length;
        } else if (countPrecedingBackslashes(text, close) % 2 === 0) {
          ranges.push({ from: openFrom, to: line.from + close + 2 });
          openFrom = -1;
          pos = close + 2;
        } else {
          pos = close + 2;
        }
        continue;
      }
      // Skip inline code spans so `%%` inside backticks does not open a comment.
      if (text.charCodeAt(pos) === 96) {
        let ticks = 0;
        while (pos + ticks < text.length && text.charCodeAt(pos + ticks) === 96) ticks += 1;
        const close = findClosingBackticks(text, pos + ticks, ticks);
        pos = close !== -1 ? close : pos + ticks;
        continue;
      }
      if (text.startsWith('%%', pos) && countPrecedingBackslashes(text, pos) % 2 === 0) {
        openFrom = line.from + pos;
        pos += 2;
        continue;
      }
      pos += 1;
    }
  }

  if (openFrom !== -1) {
    ranges.push({ from: openFrom, to: doc.length });
  }
  return ranges;
}

export function mergeSpans(spans: readonly Span[]): Span[] {
  if (spans.length <= 1) return [...spans];
  const sorted = [...spans].sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: Span[] = [{ from: sorted[0]!.from, to: sorted[0]!.to }];
  for (let i = 1; i < sorted.length; i += 1) {
    const cur = sorted[i]!;
    const last = merged[merged.length - 1]!;
    if (cur.from <= last.to) {
      if (cur.to > last.to) last.to = cur.to;
    } else {
      merged.push({ from: cur.from, to: cur.to });
    }
  }
  return merged;
}

/** Binary search whether `pos` falls inside any half-open `[from, to)` excluded span. */
export function isPosInSpans(pos: number, spans: readonly Span[]): boolean {
  let lo = 0;
  let hi = spans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const span = spans[mid]!;
    if (pos < span.from) hi = mid - 1;
    else if (pos >= span.to) lo = mid + 1;
    else return true;
  }
  return false;
}

/** Binary search whether `[from, to)` overlaps any span in a sorted non-overlapping list. */
export function overlapsAnySpan(from: number, to: number, spans: readonly Span[]): boolean {
  if (from >= to || spans.length === 0) return false;
  let lo = 0;
  let hi = spans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const span = spans[mid]!;
    if (to <= span.from) hi = mid - 1;
    else if (from >= span.to) lo = mid + 1;
    else return true;
  }
  return false;
}

/** Find the owned block containing `pos` (inclusive of boundaries) via binary search. */
export function findOwnedBlockAt(blocks: readonly OwnedBlock[], pos: number): OwnedBlock | undefined {
  let lo = 0;
  let hi = blocks.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const block = blocks[mid]!;
    if (pos < block.from) hi = mid - 1;
    else if (pos > block.to) lo = mid + 1;
    else return block;
  }
  return undefined;
}

/**
 * Find indices `[start, end)` of owned blocks overlapping `[from, to]` (inclusive of boundaries)
 * in O(log N) time via binary search.
 */
export function findOverlappingBlockRange(
  blocks: readonly OwnedBlock[],
  from: number,
  to: number,
): { start: number; end: number } {
  const n = blocks.length;
  if (n === 0) return { start: 0, end: 0 };

  // Find first block with `block.to >= from`.
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (blocks[mid]!.to < from) lo = mid + 1;
    else hi = mid;
  }
  const start = lo;

  // Find first block with `block.from > to`.
  lo = start;
  hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (blocks[mid]!.from <= to) lo = mid + 1;
    else hi = mid;
  }
  return { start, end: lo };
}

/** O(log N) range lookup for GFM tables overlapping `[from, to]`. */
export function findOverlappingTableRange(
  tables: readonly GfmTable[],
  from: number,
  to: number,
): { start: number; end: number } {
  let lo = 0;
  let hi = tables.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tables[mid]!.to < from) lo = mid + 1;
    else hi = mid;
  }
  const start = lo;
  hi = tables.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tables[mid]!.from <= to) lo = mid + 1;
    else hi = mid;
  }
  return { start, end: lo };
}

/**
 * Compute a canonical key and active spans for owned-block indices matching `kindFilter` in O(log N)
 * so selection-only moves and incremental edits only touch blocks whose active state changed.
 */
export function computeActiveBlocks(
  state: EditorState,
  index: PreviewIndex,
  kindFilter: (kind: OwnedBlock['kind']) => boolean,
): { key: string; spans: Span[] } {
  const untouched = state.field(initialCaretUntouchedField, false) ?? false;
  if (
    untouched &&
    state.selection.ranges.length === 1 &&
    state.selection.main.empty
  ) {
    return { key: '', spans: [] };
  }

  let key = '';
  const spans: Span[] = [];
  const seen = new Set<number>();
  for (const range of state.selection.ranges) {
    const { start, end } = findOverlappingBlockRange(index.blocks, range.from, range.to);
    for (let i = start; i < end; i += 1) {
      if (seen.has(i)) continue;
      const block = index.blocks[i]!;
      if (!kindFilter(block.kind)) continue;
      if (range.empty) {
        if (range.head < block.from || range.head > block.to) continue;
      } else {
        if (!(range.from < block.to && range.to > block.from)) continue;
      }
      seen.add(i);
      key += key ? `,${i}` : `${i}`;
      spans.push({ from: block.from, to: block.to });
    }
  }
  return { key, spans };
}

/**
 * Compute a canonical key of active owned-block indices matching `kindFilter` in O(log N)
 * so selection-only moves outside rich blocks skip full DecorationSet rebuilds completely.
 */
export function computeActiveBlockKey(
  state: EditorState,
  index: PreviewIndex,
  kindFilter: (kind: OwnedBlock['kind']) => boolean,
): string {
  return computeActiveBlocks(state, index, kindFilter).key;
}

function hasDerailedFrontmatterTree(tree: Tree, bodyStart: number): boolean {
  let derailed = false;
  tree.iterate({
    from: 0,
    to: Math.min(tree.length, bodyStart + 1),
    enter(node) {
      if (node.name === 'Document') return;
      if (node.from < bodyStart && node.to > bodyStart) {
        derailed = true;
        return false;
      }
      if (node.from >= bodyStart) return false;
    },
  });
  return derailed;
}

function detectCallout(doc: Text, quoteNode: SyntaxNode, offset: number): CalloutBlock | undefined {
  let child = quoteNode.firstChild;
  while (child && child.name === 'QuoteMark') {
    child = child.nextSibling;
  }
  if (!child || child.name !== 'Paragraph') return undefined;

  const paraFrom = child.from + offset;
  const paraTo = child.to + offset;
  const line = doc.lineAt(paraFrom);
  const firstLineEnd = Math.min(paraTo, line.to);
  const firstLineRaw = doc.sliceString(paraFrom, firstLineEnd);
  const parsed = parseCalloutMarker(firstLineRaw);
  if (!parsed) return undefined;

  return {
    kind: 'callout',
    from: quoteNode.from + offset,
    to: quoteNode.to + offset,
    type: parsed.type,
    fold: parsed.fold,
    markerFrom: paraFrom,
    markerTo: paraFrom + parsed.matchLength,
    titleFrom: paraFrom + parsed.matchLength,
    titleTo: firstLineEnd,
  };
}

// Weak cache of findGfmTables per document Text instance + mode so selection/viewport updates never rescan.
const tableCache = new WeakMap<Text, { allowFrontmatter: boolean; tables: GfmTable[] }>();

export function getCachedGfmTables(doc: Text, allowFrontmatter: boolean): GfmTable[] {
  const cached = tableCache.get(doc);
  if (cached && cached.allowFrontmatter === allowFrontmatter) {
    return cached.tables;
  }
  const tables = findGfmTables(doc.toString(), { allowFrontmatter });
  tableCache.set(doc, { allowFrontmatter, tables });
  return tables;
}

// Weak cache of body re-parses when YAML contains fence-like text.
const bodyTreeCache = new WeakMap<Text, { bodyStart: number; tree: Tree }>();

interface TreeRangeCandidates {
  codeSpans: Span[];
  htmlCommentSpans: Span[];
  callouts: CalloutBlock[];
  mermaids: MermaidBlock[];
  codeBlocks: CodeBlockInfo[];
  rules: HorizontalRuleBlock[];
  imageEmbeds: ImageEmbedBlock[];
  linkReferences: { norm: string; url?: string }[];
  footnoteIds: string[];
}

function collectTreeRange(
  doc: Text,
  tree: Tree,
  treeOffset: number,
  iterFrom: number,
  iterTo: number,
  options: {
    bodyStart: number;
    clipWindow?: Span;
    collectRefsAndFootnotes: boolean;
  },
): TreeRangeCandidates {
  const codeSpans: Span[] = [];
  const htmlCommentSpans: Span[] = [];
  const callouts: CalloutBlock[] = [];
  const mermaids: MermaidBlock[] = [];
  const codeBlocks: CodeBlockInfo[] = [];
  const rules: HorizontalRuleBlock[] = [];
  const imageEmbeds: ImageEmbedBlock[] = [];
  const linkReferences: { norm: string; url?: string }[] = [];
  const footnoteIds: string[] = [];

  const { bodyStart, clipWindow, collectRefsAndFootnotes } = options;

  tree.iterate({
    from: iterFrom,
    to: iterTo,
    enter(node) {
      if (node.name === 'Document') return;
      const from = node.from + treeOffset;
      const to = node.to + treeOffset;
      if (bodyStart > 0 && from < bodyStart) {
        // Never classify nodes inside frontmatter.
        if (to <= bodyStart) return false;
      }
      if (clipWindow && (from < clipWindow.from || to > clipWindow.to)) {
        if (
          node.name === 'Blockquote' ||
          node.name === 'FencedCode' ||
          node.name === 'CodeBlock' ||
          node.name === 'CommentBlock'
        ) {
          return false;
        }
        return;
      }

      const name = node.name;
      if (name === 'CommentBlock' || name === 'Comment') {
        htmlCommentSpans.push({ from, to });
        return false;
      }

      if (name === 'LinkReference') {
        if (collectRefsAndFootnotes) {
          const label = node.node.getChild('LinkLabel');
          if (label) {
            const rawLabel = doc.sliceString(label.from + treeOffset, label.to + treeOffset);
            const norm = normalizeLinkRefLabel(rawLabel);
            if (norm) {
              const urlNode = node.node.getChild('URL');
              const url = urlNode ? doc.sliceString(urlNode.from + treeOffset, urlNode.to + treeOffset) : undefined;
              linkReferences.push({ norm, url });
            }
          }
        }
        return false;
      }

      if (name === 'Blockquote') {
        const callout = detectCallout(doc, node.node, treeOffset);
        if (callout) {
          callouts.push(callout);
          // A callout owns its descendants in both rendered and raw states.
          return false;
        }
        return;
      }

      if (name === 'FencedCode') {
        codeSpans.push({ from, to });
        const info = node.node.getChild('CodeInfo');
        const lang = info ? doc.sliceString(info.from + treeOffset, info.to + treeOffset).trim() : '';
        const textNode = node.node.getChild('CodeText');
        const codeFrom = textNode ? textNode.from + treeOffset : from;
        const codeTo = textNode ? textNode.to + treeOffset : from;
        if (lang && isMermaidLanguage(lang)) {
          mermaids.push({
            kind: 'mermaid',
            from,
            to,
            codeFrom,
            codeTo,
            source: textNode ? doc.sliceString(codeFrom, codeTo) : '',
          });
        } else {
          codeBlocks.push({
            kind: 'codeBlock',
            from,
            to,
            fenced: true,
            language: lang,
            codeFrom,
            codeTo,
          });
        }
        return false;
      }

      if (name === 'CodeBlock') {
        codeSpans.push({ from, to });
        codeBlocks.push({
          kind: 'codeBlock',
          from,
          to,
          fenced: false,
          language: '',
          codeFrom: from,
          codeTo: to,
        });
        return false;
      }

      if (name === 'HorizontalRule') {
        rules.push({ kind: 'horizontalRule', from, to });
        return false;
      }

      if (name === 'Paragraph') {
        if (collectRefsAndFootnotes) {
          // Detect GFM footnote definitions (`[^id]: ...`) at start of paragraph lines outside excluded spans.
          const startLn = doc.lineAt(from).number;
          const endLn = doc.lineAt(Math.max(from, to - 1)).number;
          for (let ln = startLn; ln <= endLn; ln += 1) {
            const lineText = doc.line(ln).text;
            const fnMatch = /^[ ]{0,3}\[\^([^\s\]]+)\]:[ \t]*/.exec(lineText);
            if (fnMatch) {
              footnoteIds.push(fnMatch[1]!.toLowerCase());
            }
          }
        }
        // Standalone wiki-embed (`![[image.png|240]]`) or Markdown image (`![alt](url)`) paragraph outside blockquotes.
        const parent = node.node.parent;
        if (parent && parent.name === 'Document') {
          const first = node.node.firstChild;
          if (first && first.name === 'WikiEmbed' && !first.nextSibling) {
            const embedFrom = first.from + treeOffset;
            const embedTo = first.to + treeOffset;
            const paraText = doc.sliceString(from, to).trim();
            const embedText = doc.sliceString(embedFrom, embedTo);
            if (paraText === embedText) {
              imageEmbeds.push({
                kind: 'imageEmbed',
                from,
                to,
                syntax: 'wiki',
                rawInner: doc.sliceString(embedFrom + 3, embedTo - 2),
              });
            }
          } else if (first && first.name === 'Image' && !first.nextSibling) {
            const imgFrom = first.from + treeOffset;
            const imgTo = first.to + treeOffset;
            const paraText = doc.sliceString(from, to).trim();
            const imgText = doc.sliceString(imgFrom, imgTo);
            if (paraText === imgText) {
              const urlNode = first.getChild('URL');
              const url = urlNode ? doc.sliceString(urlNode.from + treeOffset, urlNode.to + treeOffset) : '';
              const marks = first.getChildren('LinkMark');
              const closeBracket = marks[1];
              const alt = closeBracket
                ? doc.sliceString(imgFrom + 2, closeBracket.from + treeOffset)
                : '';
              imageEmbeds.push({
                kind: 'imageEmbed',
                from,
                to,
                syntax: 'markdown',
                rawInner: imgText,
                alt,
                url,
              });
            }
          }
        }
      }
    },
  });

  return {
    codeSpans,
    htmlCommentSpans,
    callouts,
    mermaids,
    codeBlocks,
    rules,
    imageEmbeds,
    linkReferences,
    footnoteIds,
  };
}

function claimCandidatesInPriorityOrder(
  initialOwned: OwnedBlock[],
  candidates: TreeRangeCandidates,
  rawTables: readonly GfmTable[],
  commentOnlySpans: readonly Span[],
): { blocks: OwnedBlock[]; tables: GfmTable[] } {
  // Claim owned blocks in strict disjoint priority order:
  // 1. frontmatter (if in `initialOwned`)
  // 2. callouts (owning descendants)
  // 3. mermaid (before generic fenced code)
  // 4. generic code blocks
  // 5. GFM tables
  // 6. horizontal rules
  // 7. standalone image embeds
  const owned = [...initialOwned];
  const claimedSpans: Span[] = owned.map((b) => ({ from: b.from, to: b.to }));

  const tryClaim = (block: OwnedBlock): boolean => {
    if (block.from >= block.to) return false;
    if (overlapsAnySpan(block.from, block.to, commentOnlySpans)) return false;
    if (overlapsAnySpan(block.from, block.to, claimedSpans)) return false;
    owned.push(block);
    let idx = claimedSpans.length;
    while (idx > 0 && claimedSpans[idx - 1]!.from > block.from) idx -= 1;
    claimedSpans.splice(idx, 0, { from: block.from, to: block.to });
    return true;
  };

  for (const c of candidates.callouts) tryClaim(c);
  for (const m of candidates.mermaids) tryClaim(m);
  for (const c of candidates.codeBlocks) tryClaim(c);

  const tables: GfmTable[] = [];
  for (const table of rawTables) {
    if (tryClaim({ kind: 'table', from: table.from, to: table.to, table })) {
      tables.push(table);
    }
  }

  for (const hr of candidates.rules) tryClaim(hr);
  for (const img of candidates.imageEmbeds) tryClaim(img);

  owned.sort((a, b) => a.from - b.from || a.to - b.to);
  return { blocks: owned, tables };
}

const SELF_FENCE_OPEN_RE = /^[ \t]{0,3}(`{3,}|~{3,})(.*)$/;
const SELF_BLOCK_ID_CANDIDATE_RE = /(?:^|[ \t])\^[A-Za-z0-9-]/;
const SELF_STANDALONE_ID_RE = /^[ \t]*\^([A-Za-z0-9-]+)[ \t]*$/;
const EMPTY_SELF_BLOCKS: SelfBlocksData = {
  idBlocks: [],
  byId: new Map(),
  duplicateIds: new Set(),
};

function stripHtmlCommentsOnLine(line: string, inComment: boolean): { text: string; inComment: boolean } {
  let active = inComment;
  let cursor = 0;
  let out = '';
  while (cursor < line.length) {
    if (active) {
      const closeIdx = line.indexOf('-->', cursor);
      if (closeIdx < 0) return { text: out, inComment: true };
      cursor = closeIdx + 3;
      active = false;
    } else {
      const openIdx = line.indexOf('<!--', cursor);
      if (openIdx < 0) {
        out += line.slice(cursor);
        return { text: out, inComment: false };
      }
      out += line.slice(cursor, openIdx);
      cursor = openIdx + 4;
      active = true;
    }
  }
  return { text: out, inComment: active };
}

function isEscapedInLine(line: string, pos: number): boolean {
  let slashes = 0;
  for (let i = pos - 1; i >= 0 && line.charCodeAt(i) === 92; i -= 1) slashes += 1;
  return slashes % 2 === 1;
}

/**
 * Extracts ATX headings directly from CodeMirror's `Text` rope without flattening via `doc.toString()`,
 * matching `extractHeadings` (BOM, YAML frontmatter, fenced code, HTML/Obsidian comments, 1-based lines).
 */
function extractHeadingsFromDoc(doc: Text): NoteHeading[] {
  if (doc.length === 0) return [];
  const headings: NoteHeading[] = [];
  let ln = 1;

  const firstLine = doc.line(1).text.replace(/^\uFEFF/, '');
  if (/^---[ \t]*$/.test(firstLine)) {
    for (let j = 2; j <= doc.lines; j += 1) {
      if (/^(?:---|\.\.\.)[ \t]*$/.test(doc.line(j).text)) {
        ln = j + 1;
        break;
      }
    }
  }

  let fenceChar: string | undefined;
  let fenceLen = 0;
  let inHtmlComment = false;
  let inObsidianComment = false;

  for (; ln <= doc.lines; ln += 1) {
    const rawLine = ln === 1 ? firstLine : doc.line(ln).text;
    if (fenceChar) {
      const close = new RegExp(`^[ \\t]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (close.test(rawLine)) {
        fenceChar = undefined;
        fenceLen = 0;
      }
      continue;
    }
    const stripped = stripHtmlCommentsOnLine(rawLine, inHtmlComment);
    inHtmlComment = stripped.inComment;
    let line = '';
    let c = 0;
    while (c < stripped.text.length) {
      if (inObsidianComment) {
        const end = stripped.text.indexOf('%%', c);
        if (end < 0) break;
        c = end + 2;
        inObsidianComment = false;
      } else if (stripped.text.startsWith('%%', c) && !isEscapedInLine(stripped.text, c)) {
        inObsidianComment = true;
        c += 2;
      } else {
        line += stripped.text[c]!;
        c += 1;
      }
    }
    if (!line.trim()) continue;

    const open = SELF_FENCE_OPEN_RE.exec(line);
    if (open) {
      const marker = open[1]!;
      const info = open[2] ?? '';
      if (!(marker[0] === '`' && info.includes('`'))) {
        fenceChar = marker[0]!;
        fenceLen = marker.length;
        continue;
      }
    }
    if (!line.includes('#')) continue;
    const parsedHeading = parseHeadingBlockLine(line);
    if (!parsedHeading) continue;
    headings.push({
      text: parsedHeading.text,
      level: parsedHeading.level,
      line: ln,
      key: headingLinkKey(parsedHeading.text),
    });
  }

  return headings;
}

function buildSelfBlocksData(idBlocks: readonly NoteBlock[]): SelfBlocksData {
  if (idBlocks.length === 0) return EMPTY_SELF_BLOCKS;
  const counts = new Map<string, number>();
  for (const block of idBlocks) {
    if (!block.id) continue;
    const key = block.id.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const byId = new Map<string, NoteBlock>();
  const duplicateIds = new Set<string>();
  for (const block of idBlocks) {
    if (!block.id) continue;
    const key = block.id.toLowerCase();
    if ((counts.get(key) ?? 0) > 1) {
      duplicateIds.add(key);
    } else {
      byId.set(key, block);
    }
  }
  return { idBlocks, byId, duplicateIds };
}

function extractIdBlocksInLineWindow(doc: Text, startLine: number, endLine: number): NoteBlock[] {
  const fromOffset = doc.line(startLine).from;
  const toOffset = doc.line(endLine).to;
  // Prepend a leading newline when `startLine > 1` so a body `---` rule is never parsed as YAML frontmatter.
  const useLeadingNewline = startLine > 1;
  const sliceText = useLeadingNewline
    ? doc.sliceString(fromOffset - 1, toOffset)
    : doc.sliceString(fromOffset, toOffset);
  const offsetShift = useLeadingNewline ? fromOffset - 1 : fromOffset;
  const lineShift = useLeadingNewline ? startLine - 2 : startLine - 1;
  const extracted = extractNoteBlocks(sliceText);
  const out: NoteBlock[] = [];
  for (const b of extracted.blocks) {
    if (!b.id) continue;
    out.push({
      ...b,
      from: b.from + offsetShift,
      to: b.to + offsetShift,
      line: b.line + lineShift,
      endLine: b.endLine + lineShift,
      insertAt: b.insertAt + offsetShift,
      idSpan: b.idSpan
        ? { from: b.idSpan.from + offsetShift, to: b.idSpan.to + offsetShift }
        : undefined,
    });
  }
  return out;
}

/**
 * Extracts all `^block-id`-bearing blocks directly from CodeMirror's `Text` rope without flattening
 * the full document via `doc.toString()`, parsing only tiny blank-line windows around lines carrying `^id`.
 */
function extractSelfBlocksFromDoc(doc: Text): SelfBlocksData {
  if (doc.length === 0) return EMPTY_SELF_BLOCKS;
  let startLine = 1;
  const firstLineNoBom = doc.line(1).text.replace(/^\uFEFF/, '');
  if (firstLineNoBom.trim() === '---') {
    let closedAt = -1;
    for (let ln = 2; ln <= doc.lines; ln += 1) {
      const trimmed = doc.line(ln).text.trim();
      if (trimmed === '---' || trimmed === '...') {
        closedAt = ln;
        break;
      }
    }
    if (closedAt < 0) return EMPTY_SELF_BLOCKS;
    startLine = closedAt + 1;
  }

  let fenceChar: string | undefined;
  let fenceLen = 0;
  const commentState = { inHtml: false, inObsidian: false };
  let safeFloorLine = startLine;
  const candidateWindows: { startLine: number; endLine: number }[] = [];

  for (let ln = startLine; ln <= doc.lines; ln += 1) {
    const rawLine = ln === 1 ? firstLineNoBom : doc.line(ln).text;
    if (fenceChar) {
      const close = new RegExp(`^[ \\t]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (close.test(rawLine)) {
        fenceChar = undefined;
        fenceLen = 0;
        safeFloorLine = ln + 1;
      }
      continue;
    }
    const wasInComment = commentState.inHtml || commentState.inObsidian;
    const visible = maskCommentsOnLine(rawLine, commentState);
    if (wasInComment && !commentState.inHtml && !commentState.inObsidian) {
      safeFloorLine = ln + 1;
    }
    if (wasInComment && !visible.trim()) continue;
    if (!visible.trim()) continue;

    const open = SELF_FENCE_OPEN_RE.exec(visible);
    if (open) {
      const marker = open[1]!;
      const info = open[2] ?? '';
      if (!(marker[0] === '`' && info.includes('`'))) {
        fenceChar = marker[0]!;
        fenceLen = marker.length;
        continue;
      }
    }

    if (!visible.includes('^') || !SELF_BLOCK_ID_CANDIDATE_RE.test(visible)) continue;

    // Expand backward to include the block (and preceding block across at most 1 blank line for standalone `^id`).
    let wStart = ln;
    if (SELF_STANDALONE_ID_RE.test(visible)) {
      let probe = ln - 1;
      if (probe >= safeFloorLine && !doc.line(probe).text.trim()) probe -= 1;
      while (probe >= safeFloorLine && doc.line(probe).text.trim().length > 0) {
        wStart = probe;
        probe -= 1;
      }
    } else {
      while (wStart > safeFloorLine && doc.line(wStart - 1).text.trim().length > 0) {
        wStart -= 1;
      }
    }
    let wEnd = ln;
    while (wEnd < doc.lines && doc.line(wEnd + 1).text.trim().length > 0) {
      const nextText = doc.line(wEnd + 1).text;
      if (SELF_FENCE_OPEN_RE.test(nextText) || nextText.includes('<!--') || nextText.includes('%%')) break;
      wEnd += 1;
    }

    const last = candidateWindows[candidateWindows.length - 1];
    if (last && wStart <= last.endLine + 1) {
      if (wEnd > last.endLine) last.endLine = wEnd;
    } else {
      candidateWindows.push({ startLine: wStart, endLine: wEnd });
    }
  }

  if (candidateWindows.length === 0) return EMPTY_SELF_BLOCKS;
  const idBlocks: NoteBlock[] = [];
  for (const w of candidateWindows) {
    for (const b of extractIdBlocksInLineWindow(doc, w.startLine, w.endLine)) {
      idBlocks.push(b);
    }
  }
  return buildSelfBlocksData(idBlocks);
}

function getCachedSelfHeadings(doc: Text, index: PreviewIndex): readonly NoteHeading[] {
  if (index.selfHeadingsCache.value === null) {
    index.selfHeadingsCache.value = extractHeadingsFromDoc(doc);
  }
  return index.selfHeadingsCache.value;
}

function findCachedSelfBlock(doc: Text, index: PreviewIndex, blockId: string): BlockMatchResult {
  const clean = blockId.trim().toLowerCase();
  if (!clean) return { status: 'missing' };
  if (index.selfBlocksCache.value === null) {
    index.selfBlocksCache.value = extractSelfBlocksFromDoc(doc);
  }
  const data = index.selfBlocksCache.value;
  if (data.duplicateIds.has(clean)) return { status: 'duplicate' };
  const block = data.byId.get(clean);
  return block ? { status: 'found', block } : { status: 'missing' };
}

/**
 * Create a lazy `SelfDocHandle` backed by `state.doc` and `previewIndexField` so live-preview
 * link resolution never calls `state.doc.toString()` on keystrokes, caret moves, or scroll frames.
 */
export function createSelfDocHandle(state: EditorState, providedIndex?: PreviewIndex): SelfDocHandle {
  const index = providedIndex ?? state.field(previewIndexField, false);
  let textCache: string | undefined;
  return {
    revision: index?.docRevision ?? 0,
    getText: () => (textCache ??= state.doc.toString()),
    ...(index
      ? {
          getSelfHeadings: () => getCachedSelfHeadings(state.doc, index),
          findSelfBlock: (blockId: string) => findCachedSelfBlock(state.doc, index, blockId),
        }
      : {}),
  };
}

function findHeadingRangeByLine(
  headings: readonly NoteHeading[],
  startLine: number,
  endLine: number,
): { start: number; end: number } {
  let lo = 0;
  let hi = headings.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (headings[mid]!.line < startLine) lo = mid + 1;
    else hi = mid;
  }
  const start = lo;
  hi = headings.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (headings[mid]!.line <= endLine) lo = mid + 1;
    else hi = mid;
  }
  return { start, end: lo };
}

function overlapsFencedOrComment(
  from: number,
  to: number,
  blocks: readonly OwnedBlock[],
  htmlCommentSpans: readonly Span[],
  obsidianCommentSpans: readonly Span[],
): boolean {
  if (overlapsAnySpan(from, to, htmlCommentSpans) || overlapsAnySpan(from, to, obsidianCommentSpans)) {
    return true;
  }
  const range = findOverlappingBlockRange(blocks, from, to);
  for (let i = range.start; i < range.end; i += 1) {
    const b = blocks[i]!;
    if (b.kind === 'mermaid' || (b.kind === 'codeBlock' && b.fenced)) return true;
  }
  return false;
}

function updateSelfHeadingsIncremental(
  prevSlot: SelfHeadingsSlot,
  tr: Transaction,
  dirtyFromA: number,
  dirtyToA: number,
  dirtyFrom: number,
  dirtyTo: number,
  lineDelta: number,
  mappedIndexedTo: number,
  nextBlocks: readonly OwnedBlock[],
  nextHtmlCommentSpans: readonly Span[],
  nextObsidianCommentSpans: readonly Span[],
): SelfHeadingsSlot {
  const prevHeadings = prevSlot.value;
  if (prevHeadings === null) return { value: null };

  const prevDoc = tr.startState.doc;
  const doc = tr.state.doc;
  const editStartLineA = prevDoc.lineAt(Math.min(prevDoc.length, dirtyFromA)).number;
  const editEndLineA = prevDoc.lineAt(Math.min(prevDoc.length, dirtyToA)).number;
  const editStartLineB = doc.lineAt(Math.min(doc.length, dirtyFrom)).number;
  const editEndLineB = doc.lineAt(Math.min(doc.length, dirtyTo)).number;

  const hRange = findHeadingRangeByLine(prevHeadings, editStartLineA, editEndLineA);
  const hadOldHeading = hRange.start < hRange.end;

  let newHasHash = false;
  for (let ln = editStartLineB; ln <= editEndLineB; ln += 1) {
    if (doc.line(ln).text.includes('#')) {
      newHasHash = true;
      break;
    }
  }

  if (!hadOldHeading && !newHasHash) {
    if (lineDelta === 0) return prevSlot;
    const next: NoteHeading[] = prevHeadings.slice(0, hRange.end);
    for (let i = hRange.end; i < prevHeadings.length; i += 1) {
      const h = prevHeadings[i]!;
      next.push({ ...h, line: h.line + lineDelta });
    }
    return { value: next };
  }

  const lineFrom = doc.line(editStartLineB).from;
  const lineTo = doc.line(editEndLineB).to;
  // Past `mappedIndexedTo`, enclosing multiline fences/comments may not be parsed yet: invalidate lazily.
  if (
    lineTo > mappedIndexedTo ||
    overlapsFencedOrComment(lineFrom, lineTo, nextBlocks, nextHtmlCommentSpans, nextObsidianCommentSpans)
  ) {
    return { value: null };
  }

  const winHeadings: NoteHeading[] = [];
  for (let ln = editStartLineB; ln <= editEndLineB; ln += 1) {
    const text = doc.line(ln).text;
    if (!text.includes('#')) continue;
    const parsed = parseHeadingBlockLine(text);
    if (!parsed) continue;
    winHeadings.push({
      text: parsed.text,
      level: parsed.level,
      line: ln,
      key: headingLinkKey(parsed.text),
    });
  }

  const next: NoteHeading[] = prevHeadings.slice(0, hRange.start);
  for (const h of winHeadings) next.push(h);
  for (let i = hRange.end; i < prevHeadings.length; i += 1) {
    const h = prevHeadings[i]!;
    next.push(lineDelta === 0 ? h : { ...h, line: h.line + lineDelta });
  }
  return { value: next };
}

function shiftNoteBlock(block: NoteBlock, charDelta: number, lineDelta: number): NoteBlock {
  if (charDelta === 0 && lineDelta === 0) return block;
  return {
    ...block,
    from: block.from + charDelta,
    to: block.to + charDelta,
    line: block.line + lineDelta,
    endLine: block.endLine + lineDelta,
    insertAt: block.insertAt + charDelta,
    idSpan: block.idSpan
      ? { from: block.idSpan.from + charDelta, to: block.idSpan.to + charDelta }
      : undefined,
  };
}

function mapNoteBlock(block: NoteBlock, changes: ChangeDesc, doc: Text): NoteBlock {
  const from = changes.mapPos(block.from, 1);
  const to = changes.mapPos(block.to, -1);
  const insertAt = changes.mapPos(block.insertAt, -1);
  const line = doc.lineAt(Math.min(from, doc.length)).number;
  const endLine = doc.lineAt(Math.min(to, doc.length)).number;
  return {
    ...block,
    from,
    to,
    line,
    endLine,
    insertAt,
    idSpan: block.idSpan
      ? { from: changes.mapPos(block.idSpan.from, 1), to: changes.mapPos(block.idSpan.to, -1) }
      : undefined,
  };
}

function updateSelfBlocksIncremental(
  prevSlot: SelfBlocksSlot,
  tr: Transaction,
  bodyStart: number,
  winFrom: number,
  winTo: number,
  dirtyFromA: number,
  dirtyToA: number,
  charDelta: number,
  lineDelta: number,
  singleContiguous: boolean,
  mappedIndexedTo: number,
  nextBlocks: readonly OwnedBlock[],
  nextHtmlCommentSpans: readonly Span[],
  nextObsidianCommentSpans: readonly Span[],
): SelfBlocksSlot {
  const prevData = prevSlot.value;
  if (prevData === null) return { value: null };

  const prevDoc = tr.startState.doc;
  const doc = tr.state.doc;
  const bodyStartLine = bodyStart < doc.length ? doc.lineAt(bodyStart).number : doc.lines;
  const invChanges = tr.changes.invert(prevDoc);

  // Start from the localized container window `[winFrom, winTo]` (trimming leading blank separator lines
  // so an edited paragraph right after a fenced code block never pulls the fence into the slice).
  let sliceStartLine = Math.max(bodyStartLine, doc.lineAt(Math.min(doc.length, winFrom)).number);
  let sliceEndLine = doc.lineAt(Math.min(doc.length, winTo)).number;
  while (sliceStartLine < sliceEndLine && !doc.line(sliceStartLine).text.trim()) {
    sliceStartLine += 1;
  }

  // Expand forward across at most 1 blank line ONLY when a trailing standalone `^block-id` attaches here.
  {
    let probe = sliceEndLine + 1;
    if (probe <= doc.lines && !doc.line(probe).text.trim()) probe += 1;
    if (probe <= doc.lines && SELF_STANDALONE_ID_RE.test(doc.line(probe).text)) {
      sliceEndLine = probe;
    }
  }

  // Expand backward across at most 1 blank line ONLY when the window touches a standalone `^block-id`
  // (or an existing block whose `idSpan` overlaps `[winFrom, winTo]`), avoiding unnecessary fence overlap.
  const baseFrom = Math.max(bodyStart, doc.line(sliceStartLine).from);
  const baseTo = doc.line(sliceEndLine).to;
  const oldBaseFrom = Math.max(0, Math.min(prevDoc.length, invChanges.mapPos(baseFrom, -1)));
  const oldBaseTo = Math.max(0, Math.min(prevDoc.length, invChanges.mapPos(baseTo, 1)));

  let needsBackwardAttach = false;
  for (let ln = sliceStartLine; ln <= sliceEndLine; ln += 1) {
    if (SELF_STANDALONE_ID_RE.test(doc.line(ln).text)) {
      needsBackwardAttach = true;
      break;
    }
  }
  if (!needsBackwardAttach) {
    const oldStartLn = prevDoc.lineAt(oldBaseFrom).number;
    const oldEndLn = prevDoc.lineAt(oldBaseTo).number;
    for (let ln = oldStartLn; ln <= oldEndLn; ln += 1) {
      if (SELF_STANDALONE_ID_RE.test(prevDoc.line(ln).text)) {
        needsBackwardAttach = true;
        break;
      }
    }
  }
  if (!needsBackwardAttach) {
    for (const b of prevData.idBlocks) {
      const spanTo = Math.max(b.to, b.idSpan?.to ?? b.to);
      if (b.from < oldBaseFrom && spanTo >= oldBaseFrom) {
        needsBackwardAttach = true;
        break;
      }
    }
  }

  if (needsBackwardAttach) {
    let probe = sliceStartLine - 1;
    if (probe >= bodyStartLine && !doc.line(probe).text.trim()) probe -= 1;
    while (probe >= bodyStartLine && doc.line(probe).text.trim().length > 0) {
      sliceStartLine = probe;
      probe -= 1;
    }
  }

  const sliceFrom = Math.max(bodyStart, doc.line(sliceStartLine).from);
  const sliceTo = doc.line(sliceEndLine).to;
  const oldSliceFrom = Math.max(0, Math.min(prevDoc.length, invChanges.mapPos(sliceFrom, -1)));
  const oldSliceTo = Math.max(0, Math.min(prevDoc.length, invChanges.mapPos(sliceTo, 1)));

  let touchesExistingIdBlock = false;
  for (const b of prevData.idBlocks) {
    const spanTo = Math.max(b.to, b.idSpan?.to ?? b.to);
    if (spanTo >= oldSliceFrom && b.from <= oldSliceTo) {
      touchesExistingIdBlock = true;
      break;
    }
  }

  const newSliceText = doc.sliceString(sliceFrom, sliceTo);
  const oldSliceText = prevDoc.sliceString(oldSliceFrom, oldSliceTo);
  const touchesCaret = newSliceText.includes('^') || oldSliceText.includes('^');

  if (!touchesExistingIdBlock && !touchesCaret) {
    if (prevData.idBlocks.length === 0 || (charDelta === 0 && lineDelta === 0)) {
      return prevSlot;
    }
    let needsShift = false;
    for (let i = prevData.idBlocks.length - 1; i >= 0; i -= 1) {
      const b = prevData.idBlocks[i]!;
      if (Math.max(b.to, b.idSpan?.to ?? b.to) >= dirtyFromA) {
        needsShift = true;
        break;
      }
    }
    if (!needsShift) return prevSlot;
    const shifted = prevData.idBlocks.map((b) => {
      const spanTo = Math.max(b.to, b.idSpan?.to ?? b.to);
      if (spanTo < dirtyFromA) return b;
      if (singleContiguous && b.from > dirtyToA) return shiftNoteBlock(b, charDelta, lineDelta);
      return mapNoteBlock(b, tr.changes, doc);
    });
    return { value: buildSelfBlocksData(shifted) };
  }

  // Past `mappedIndexedTo`, enclosing multiline fences/comments may not be parsed yet: invalidate lazily.
  if (
    sliceTo > mappedIndexedTo ||
    overlapsFencedOrComment(sliceFrom, sliceTo, nextBlocks, nextHtmlCommentSpans, nextObsidianCommentSpans)
  ) {
    return { value: null };
  }

  const winIdBlocks = extractIdBlocksInLineWindow(doc, sliceStartLine, sliceEndLine);
  const nextIdBlocks: NoteBlock[] = [];
  let inserted = false;
  for (const b of prevData.idBlocks) {
    const oldSpanTo = Math.max(b.to, b.idSpan?.to ?? b.to);
    if (oldSpanTo >= oldSliceFrom && b.from <= oldSliceTo) {
      if (!inserted) {
        for (const w of winIdBlocks) nextIdBlocks.push(w);
        inserted = true;
      }
      continue;
    }
    const mapped =
      oldSpanTo < dirtyFromA
        ? b
        : singleContiguous && b.from > dirtyToA
          ? shiftNoteBlock(b, charDelta, lineDelta)
          : mapNoteBlock(b, tr.changes, doc);
    if (!inserted && mapped.from > sliceTo) {
      for (const w of winIdBlocks) nextIdBlocks.push(w);
      inserted = true;
    }
    nextIdBlocks.push(mapped);
  }
  if (!inserted) {
    for (const w of winIdBlocks) nextIdBlocks.push(w);
  }

  return { value: buildSelfBlocksData(nextIdBlocks) };
}

export function buildPreviewIndex(state: EditorState, prevRebuilds = 0, prevIncremental = 0, docRevision = 1): PreviewIndex {
  const config = state.facet(previewConfigFacet);
  const allowFrontmatter = config.documentMode === 'note';
  const doc = state.doc;
  const frontmatter = analyzeFrontmatter(doc, allowFrontmatter);

  const cmTree = syntaxTree(state);
  let activeTree = cmTree;
  let treeOffset = 0;
  let bodyTree: Tree | null = null;
  const bodyStart = frontmatter ? frontmatter.bodyStart : 0;

  if (frontmatter && (frontmatter.status === 'valid' || frontmatter.status === 'invalid') && bodyStart < doc.length) {
    if (hasDerailedFrontmatterTree(cmTree, bodyStart)) {
      const cached = bodyTreeCache.get(doc);
      if (cached && cached.bodyStart === bodyStart) {
        bodyTree = cached.tree;
      } else {
        bodyTree = bodyReparseLanguage.parser.parse(doc.sliceString(bodyStart));
        bodyTreeCache.set(doc, { bodyStart, tree: bodyTree });
      }
      activeTree = bodyTree;
      treeOffset = bodyStart;
    }
  }

  const excludedRaw: Span[] = frontmatter ? [{ from: 0, to: frontmatter.to }] : [];
  const initialOwned: OwnedBlock[] = frontmatter ? [frontmatter] : [];

  const iterFrom = bodyTree ? 0 : bodyStart;
  const candidates = collectTreeRange(doc, activeTree, treeOffset, iterFrom, activeTree.length, {
    bodyStart,
    collectRefsAndFootnotes: true,
  });

  const linkReferences = new Set<string>();
  const linkReferenceUrls = new Map<string, string>();
  for (const ref of candidates.linkReferences) {
    linkReferences.add(ref.norm);
    if (ref.url !== undefined) linkReferenceUrls.set(ref.norm, ref.url);
  }
  const footnoteDefinitions = new Map<string, number>();
  for (const key of candidates.footnoteIds) {
    if (!footnoteDefinitions.has(key)) {
      footnoteDefinitions.set(key, footnoteDefinitions.size + 1);
    }
  }

  const codeSpans = mergeSpans(candidates.codeSpans);
  const htmlCommentSpans = mergeSpans(candidates.htmlCommentSpans);
  const preObsidianSkip = mergeSpans([...excludedRaw, ...codeSpans, ...htmlCommentSpans]);
  const obsidianCommentSpans = findObsidianComments(doc, bodyStart, preObsidianSkip);
  const excludedRanges = mergeSpans([...preObsidianSkip, ...obsidianCommentSpans]);
  const commentOnlySpans = mergeSpans([...htmlCommentSpans, ...obsidianCommentSpans]);

  // Single findGfmTables pass shared with `#98` tablePreviewField.
  const rawTables = getCachedGfmTables(doc, allowFrontmatter);
  const { blocks, tables } = claimCandidatesInPriorityOrder(initialOwned, candidates, rawTables, commentOnlySpans);

  return {
    documentMode: config.documentMode,
    frontmatter,
    blocks,
    tables,
    excludedRanges,
    linkReferences,
    linkReferenceUrls,
    footnoteDefinitions,
    bodyTree,
    bodyTreeOffset: treeOffset,
    indexedTreeTo: bodyTree ? doc.length : cmTree.length,
    codeSpans,
    htmlCommentSpans,
    obsidianCommentSpans,
    docRevision,
    selfHeadingsCache: { value: null },
    selfBlocksCache: { value: null },
    rebuilds: prevRebuilds + 1,
    incrementalUpdates: prevIncremental,
    lastDirtyWindow: null,
  };
}

const STRUCTURAL_CHANGE_RE = /(?:```|~~~|<!--|-->|%%|\]:|^---[ \t]*$)/m;

function shiftOwnedBlockFast(block: OwnedBlock, charDelta: number, lineDelta: number): OwnedBlock {
  if (charDelta === 0 && lineDelta === 0) return block;
  const from = block.from + charDelta;
  const to = block.to + charDelta;
  switch (block.kind) {
    case 'frontmatter':
      return { ...block, from, to, bodyStart: block.bodyStart + charDelta };
    case 'callout':
      return {
        ...block,
        from,
        to,
        markerFrom: block.markerFrom + charDelta,
        markerTo: block.markerTo + charDelta,
        titleFrom: block.titleFrom + charDelta,
        titleTo: block.titleTo + charDelta,
      };
    case 'mermaid':
      return { ...block, from, to, codeFrom: block.codeFrom + charDelta, codeTo: block.codeTo + charDelta };
    case 'codeBlock':
      return { ...block, from, to, codeFrom: block.codeFrom + charDelta, codeTo: block.codeTo + charDelta };
    case 'table':
      return {
        kind: 'table',
        from,
        to,
        table: {
          ...block.table,
          from,
          to,
          startLine: block.table.startLine + lineDelta,
          endLine: block.table.endLine + lineDelta,
        },
      };
    case 'horizontalRule':
      return { kind: 'horizontalRule', from, to };
    case 'imageEmbed':
      return { ...block, from, to };
  }
}

function findOverlappingSpanRange(spans: readonly Span[], from: number, to: number): { start: number; end: number } {
  let lo = 0;
  let hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (spans[mid]!.to < from) lo = mid + 1;
    else hi = mid;
  }
  const start = lo;
  hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (spans[mid]!.from <= to) lo = mid + 1;
    else hi = mid;
  }
  return { start, end: lo };
}

function mapOwnedBlock(block: OwnedBlock, changes: ChangeDesc, doc: Text): OwnedBlock {
  const from = changes.mapPos(block.from, 1);
  const to = changes.mapPos(block.to, -1);
  switch (block.kind) {
    case 'frontmatter':
      return {
        ...block,
        from,
        to,
        bodyStart: changes.mapPos(block.bodyStart, 1),
      };
    case 'callout':
      return {
        ...block,
        from,
        to,
        markerFrom: changes.mapPos(block.markerFrom, 1),
        markerTo: changes.mapPos(block.markerTo, -1),
        titleFrom: changes.mapPos(block.titleFrom, 1),
        titleTo: changes.mapPos(block.titleTo, -1),
      };
    case 'mermaid':
      return {
        ...block,
        from,
        to,
        codeFrom: changes.mapPos(block.codeFrom, 1),
        codeTo: changes.mapPos(block.codeTo, -1),
      };
    case 'codeBlock':
      return {
        ...block,
        from,
        to,
        codeFrom: changes.mapPos(block.codeFrom, 1),
        codeTo: changes.mapPos(block.codeTo, -1),
      };
    case 'table': {
      const startLine = doc.lineAt(Math.min(from, doc.length)).number - 1;
      const endLine = doc.lineAt(Math.min(to, doc.length)).number - 1;
      return {
        kind: 'table',
        from,
        to,
        table: { ...block.table, from, to, startLine, endLine },
      };
    }
    case 'horizontalRule':
      return { kind: 'horizontalRule', from, to };
    case 'imageEmbed':
      return { ...block, from, to };
  }
}

/**
 * Attempt an O(touched window + log N) incremental index update on localized edits in large notes.
 * Maps untouched prefix/suffix blocks through `tr.changes` and re-classifies only the stabilized
 * dirty container window. Falls back to full `buildPreviewIndex` for structural/frontmatter edits.
 */
function tryIncrementalUpdate(prev: PreviewIndex, tr: Transaction): PreviewIndex | null {
  const state = tr.state;
  const doc = state.doc;
  // For small documents, a full rebuild is already sub-millisecond.
  if (doc.lines < 80 || prev.bodyTree) return null;

  const fmEnd = prev.frontmatter ? prev.frontmatter.bodyStart : (tr.startState.doc.line(1).to + 1);
  let dirtyFromA = tr.startState.doc.length;
  let dirtyToA = 0;
  let dirtyFrom = doc.length;
  let dirtyTo = 0;
  let changeCount = 0;
  let structural = false;

  tr.changes.iterChanges((fromA, toA, fromB, toB) => {
    if (structural) return;
    if (fromA < fmEnd || fromB < fmEnd) {
      structural = true;
      return;
    }
    const prevDoc = tr.startState.doc;
    const oldLineFrom = prevDoc.lineAt(fromA).from;
    const oldLineTo = prevDoc.lineAt(toA).to;
    const newLineFrom = doc.lineAt(fromB).from;
    const newLineTo = doc.lineAt(toB).to;
    if (
      STRUCTURAL_CHANGE_RE.test(prevDoc.sliceString(oldLineFrom, oldLineTo)) ||
      STRUCTURAL_CHANGE_RE.test(doc.sliceString(newLineFrom, newLineTo))
    ) {
      structural = true;
      return;
    }
    changeCount += 1;
    if (fromA < dirtyFromA) dirtyFromA = fromA;
    if (toA > dirtyToA) dirtyToA = toA;
    if (fromB < dirtyFrom) dirtyFrom = fromB;
    if (toB > dirtyTo) dirtyTo = toB;
  });

  if (structural || dirtyFrom > dirtyTo) return null;

  const charDelta = doc.length - tr.startState.doc.length;
  const lineDelta = doc.lines - tr.startState.doc.lines;
  const singleContiguous = changeCount === 1;

  // Expand window outward to blank-line container boundaries around the edit.
  const bodyStart = prev.frontmatter ? prev.frontmatter.bodyStart : 0;
  let startLine = Math.max(1, doc.lineAt(Math.max(bodyStart, dirtyFrom)).number - 1);
  let endLine = Math.min(doc.lines, doc.lineAt(Math.min(doc.length, dirtyTo)).number + 1);
  while (startLine > 1 && doc.line(startLine).from > bodyStart && doc.line(startLine).text.trim().length > 0) {
    startLine -= 1;
  }
  while (endLine < doc.lines && doc.line(endLine).text.trim().length > 0) {
    endLine += 1;
  }

  let winFrom = Math.max(bodyStart, doc.line(startLine).from);
  let winTo = doc.line(endLine).to;

  // Expand window using O(log N) binary search until no mapped previous block or excluded range straddles `[winFrom, winTo]`.
  const prevDocLen = tr.startState.doc.length;
  const invChanges = tr.changes.invert(tr.startState.doc);
  let changed = true;
  while (changed) {
    changed = false;
    const oldFrom = Math.max(0, Math.min(prevDocLen, invChanges.mapPos(winFrom, -1)));
    const oldTo = Math.max(0, Math.min(prevDocLen, invChanges.mapPos(winTo, 1)));
    const bRange = findOverlappingBlockRange(prev.blocks, oldFrom, oldTo);
    for (let i = bRange.start; i < bRange.end; i += 1) {
      const b = prev.blocks[i]!;
      if (b.kind === 'frontmatter') continue;
      const mFrom = tr.changes.mapPos(b.from, 1);
      const mTo = tr.changes.mapPos(b.to, -1);
      if (mTo >= winFrom && mFrom <= winTo) {
        if (mFrom < winFrom) {
          winFrom = Math.max(bodyStart, mFrom);
          changed = true;
        }
        if (mTo > winTo) {
          winTo = Math.min(doc.length, mTo);
          changed = true;
        }
      }
    }
    const exRange = findOverlappingSpanRange(prev.excludedRanges, oldFrom, oldTo);
    for (let i = exRange.start; i < exRange.end; i += 1) {
      const ex = prev.excludedRanges[i]!;
      if (prev.frontmatter && ex.to <= prev.frontmatter.to) continue;
      const mFrom = tr.changes.mapPos(ex.from, 1);
      const mTo = tr.changes.mapPos(ex.to, -1);
      if (mTo >= winFrom && mFrom <= winTo) {
        if (mFrom < winFrom) {
          winFrom = Math.max(bodyStart, mFrom);
          changed = true;
        }
        if (mTo > winTo) {
          winTo = Math.min(doc.length, mTo);
          changed = true;
        }
      }
    }
  }

  // Align stabilized window to full line boundaries.
  winFrom = Math.max(bodyStart, doc.lineAt(winFrom).from);
  winTo = doc.lineAt(Math.min(doc.length, winTo)).to;

  // Use CM's incremental syntaxTree when it already covers `winTo`; otherwise parse ONLY `[winFrom, winTo]`
  // (a stabilized blank-line container window, typically <1 KB) so edits past the lazily parsed prefix stay O(1)!
  const cmTree = syntaxTree(state);
  let activeWinTree: Tree;
  let winTreeOffset: number;
  let winIterFrom: number;
  let winIterTo: number;
  if (cmTree.length >= winTo) {
    activeWinTree = cmTree;
    winTreeOffset = 0;
    winIterFrom = winFrom;
    winIterTo = winTo;
  } else {
    activeWinTree = bodyReparseLanguage.parser.parse(doc.sliceString(winFrom, winTo));
    winTreeOffset = winFrom;
    winIterFrom = 0;
    winIterTo = activeWinTree.length;
  }

  // Re-classify ONLY `[winFrom, winTo]`.
  const winCandidates = collectTreeRange(doc, activeWinTree, winTreeOffset, winIterFrom, winIterTo, {
    bodyStart,
    clipWindow: { from: winFrom, to: winTo },
    collectRefsAndFootnotes: false,
  });

  const mapSpanList = (prevSpans: readonly Span[], replacement: readonly Span[], keepFrontmatter = false): Span[] => {
    const out: Span[] = [];
    for (let i = 0; i < prevSpans.length; i += 1) {
      const sp = prevSpans[i]!;
      let mFrom: number;
      let mTo: number;
      if (sp.to < dirtyFromA) {
        mFrom = sp.from;
        mTo = sp.to;
      } else if (singleContiguous && sp.from > dirtyToA) {
        mFrom = sp.from + charDelta;
        mTo = sp.to + charDelta;
      } else {
        mFrom = tr.changes.mapPos(sp.from, 1);
        mTo = tr.changes.mapPos(sp.to, -1);
      }
      if (keepFrontmatter && prev.frontmatter && sp.to <= prev.frontmatter.to) {
        out.push({ from: mFrom, to: mTo });
        continue;
      }
      if (mTo >= winFrom && mFrom <= winTo) continue;
      out.push({ from: mFrom, to: mTo });
    }
    for (const sp of replacement) out.push(sp);
    return replacement.length > 0 ? mergeSpans(out) : out;
  };

  // Preserve mapped Obsidian comments outside `[winFrom, winTo]` (non-structural edits never touch `%%`).
  const nextObsidianCommentSpans: Span[] = [];
  const winObsidianComments: Span[] = [];
  for (let i = 0; i < prev.obsidianCommentSpans.length; i += 1) {
    const sp = prev.obsidianCommentSpans[i]!;
    let mFrom: number;
    let mTo: number;
    if (sp.to < dirtyFromA) {
      mFrom = sp.from;
      mTo = sp.to;
    } else if (singleContiguous && sp.from > dirtyToA) {
      mFrom = sp.from + charDelta;
      mTo = sp.to + charDelta;
    } else {
      mFrom = tr.changes.mapPos(sp.from, 1);
      mTo = tr.changes.mapPos(sp.to, -1);
    }
    const mapped = { from: mFrom, to: mTo };
    nextObsidianCommentSpans.push(mapped);
    if (mTo >= winFrom && mFrom <= winTo) winObsidianComments.push(mapped);
  }

  const winCommentOnly = mergeSpans([...winCandidates.htmlCommentSpans, ...winObsidianComments]);
  const winLineOffset = doc.lineAt(winFrom).number - 1;
  const winText = doc.sliceString(winFrom, winTo);
  const winTablesRaw = winText.includes('|')
    ? findGfmTables(winText, { allowFrontmatter: false }).map((t) => ({
        ...t,
        from: t.from + winFrom,
        to: t.to + winFrom,
        startLine: t.startLine + winLineOffset,
        endLine: t.endLine + winLineOffset,
      }))
    : [];

  const { blocks: winOwned, tables: winTables } = claimCandidatesInPriorityOrder(
    [],
    winCandidates,
    winTablesRaw,
    winCommentOnly,
  );

  // Splice untouched prefix (zero alloc!) + window + shifted suffix (no `doc.lineAt`!).
  const nextBlocks: OwnedBlock[] = [];
  const nextTables: GfmTable[] = [];
  let winInserted = false;
  for (let i = 0; i < prev.blocks.length; i += 1) {
    const b = prev.blocks[i]!;
    let mapped: OwnedBlock;
    if (b.to < dirtyFromA) {
      mapped = b;
    } else if (singleContiguous && b.from > dirtyToA) {
      mapped = shiftOwnedBlockFast(b, charDelta, lineDelta);
    } else {
      mapped = mapOwnedBlock(b, tr.changes, doc);
    }
    if (mapped.kind !== 'frontmatter' && mapped.to >= winFrom && mapped.from <= winTo) {
      if (!winInserted) {
        for (const w of winOwned) nextBlocks.push(w);
        for (const t of winTables) nextTables.push(t);
        winInserted = true;
      }
      continue;
    }
    if (!winInserted && mapped.from > winTo) {
      for (const w of winOwned) nextBlocks.push(w);
      for (const t of winTables) nextTables.push(t);
      winInserted = true;
    }
    nextBlocks.push(mapped);
    if (mapped.kind === 'table') nextTables.push(mapped.table);
  }
  if (!winInserted) {
    for (const w of winOwned) nextBlocks.push(w);
    for (const t of winTables) nextTables.push(t);
  }

  const nextCodeSpans = mapSpanList(prev.codeSpans, winCandidates.codeSpans);
  const nextHtmlCommentSpans = mapSpanList(prev.htmlCommentSpans, winCandidates.htmlCommentSpans);
  const winExcluded = [...winCandidates.codeSpans, ...winCandidates.htmlCommentSpans, ...winObsidianComments];
  const nextExcluded = mapSpanList(prev.excludedRanges, winExcluded, true);
  const mappedIndexedTo = Math.min(doc.length, tr.changes.mapPos(prev.indexedTreeTo, 1));

  const nextSelfHeadings = updateSelfHeadingsIncremental(
    prev.selfHeadingsCache,
    tr,
    dirtyFromA,
    dirtyToA,
    dirtyFrom,
    dirtyTo,
    lineDelta,
    mappedIndexedTo,
    nextBlocks,
    nextHtmlCommentSpans,
    nextObsidianCommentSpans,
  );
  const nextSelfBlocks = updateSelfBlocksIncremental(
    prev.selfBlocksCache,
    tr,
    bodyStart,
    winFrom,
    winTo,
    dirtyFromA,
    dirtyToA,
    charDelta,
    lineDelta,
    singleContiguous,
    mappedIndexedTo,
    nextBlocks,
    nextHtmlCommentSpans,
    nextObsidianCommentSpans,
  );

  return {
    ...prev,
    blocks: nextBlocks,
    tables: nextTables,
    excludedRanges: nextExcluded,
    indexedTreeTo: mappedIndexedTo,
    codeSpans: nextCodeSpans,
    htmlCommentSpans: nextHtmlCommentSpans,
    obsidianCommentSpans: nextObsidianCommentSpans,
    docRevision: prev.docRevision + 1,
    selfHeadingsCache: nextSelfHeadings,
    selfBlocksCache: nextSelfBlocks,
    incrementalUpdates: prev.incrementalUpdates + 1,
    lastDirtyWindow: { from: winFrom, to: winTo },
  };
}

function sameSpanList(a: readonly Span[], b: readonly Span[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]!.from !== b[i]!.from || a[i]!.to !== b[i]!.to) return false;
  }
  return true;
}

function spliceSpansInWindow(prevSpans: readonly Span[], winFrom: number, winTo: number, replacement: readonly Span[]): Span[] {
  const { start, end } = findOverlappingSpanRange(prevSpans, winFrom, winTo);
  if (start === end && replacement.length === 0) return prevSpans as Span[];
  const mergedReplacement = replacement.length > 1 ? mergeSpans(replacement) : replacement;
  return [
    ...prevSpans.slice(0, start),
    ...mergedReplacement,
    ...prevSpans.slice(end),
  ];
}

/**
 * Incrementally index newly parsed Lezer syntaxTree suffix on `docChanged === false` async tree-growth
 * transactions (e.g. background idle parse ~50ms post-edit or scrolling past the lazily parsed prefix).
 * Emits a strictly bounded `lastDirtyWindow` so downstream richBlocks/mermaid/liveTables fields patch
 * only the newly parsed suffix without full-document rebuilds or widget remounts.
 */
function tryIncrementalTreeGrowth(prev: PreviewIndex, tr: Transaction): PreviewIndex | null {
  if (prev.bodyTree) {
    // Full body tree already covers the document; CM syntaxTree growth does not affect the index.
    return prev;
  }

  const state = tr.state;
  const doc = state.doc;
  const prevTree = syntaxTree(tr.startState);
  const nextTree = syntaxTree(state);
  const nextTo = nextTree.length;
  const bodyStart = prev.frontmatter ? prev.frontmatter.bodyStart : 0;

  // Post-edit async parse catch-up within already-indexed document prefix: verify O(1) that no
  // spanning block across `prevTree.length` diverged from `prev`, otherwise fall back to full rebuild.
  if (nextTo <= prev.indexedTreeTo) {
    if (nextTo > prevTree.length) {
      if (
        prev.frontmatter &&
        (prev.frontmatter.status === 'valid' || prev.frontmatter.status === 'invalid') &&
        bodyStart < doc.length &&
        prevTree.length <= bodyStart &&
        hasDerailedFrontmatterTree(nextTree, bodyStart)
      ) {
        return null;
      }
      if (prevTree.length > bodyStart) {
        const crossing = nextTree.topNode.childBefore(Math.min(nextTree.length, prevTree.length + 1));
        if (crossing && crossing.from < prevTree.length && crossing.to > prevTree.length) {
          const name = crossing.name;
          if (name === 'FencedCode' || name === 'CodeBlock') {
            const existing = findOwnedBlockAt(prev.blocks, crossing.from);
            if (!existing || existing.from !== crossing.from || existing.to !== crossing.to) {
              return null;
            }
          } else if (name === 'CommentBlock') {
            const hRange = findOverlappingSpanRange(prev.htmlCommentSpans, crossing.from, crossing.to);
            const matched =
              hRange.start < hRange.end &&
              prev.htmlCommentSpans[hRange.start]!.from <= crossing.from &&
              prev.htmlCommentSpans[hRange.start]!.to >= crossing.to;
            if (!matched) return null;
          } else if (name === 'Blockquote' && detectCallout(doc, crossing, 0)) {
            const existing = findOwnedBlockAt(prev.blocks, crossing.from);
            if (!existing || existing.kind !== 'callout' || existing.from !== crossing.from || existing.to !== crossing.to) {
              return null;
            }
          }
        }
      }
      return prev;
    }
    return null;
  }

  // If frontmatter hadn't been covered by CM's tree yet and now derails it, fall back to full build (bodyTree).
  if (
    prev.frontmatter &&
    (prev.frontmatter.status === 'valid' || prev.frontmatter.status === 'invalid') &&
    bodyStart < doc.length &&
    prev.indexedTreeTo <= bodyStart &&
    hasDerailedFrontmatterTree(nextTree, bodyStart)
  ) {
    return null;
  }

  const allowFrontmatter = prev.documentMode === 'note';
  // Reuse cached full-doc raw tables ONLY on a WeakMap hit (zero `doc.toString()` on post-edit growth!).
  const cachedFullTables = tableCache.get(doc);
  const rawTables = cachedFullTables && cachedFullTables.allowFrontmatter === allowFrontmatter
    ? cachedFullTables.tables
    : null;

  // Start from the previous indexed frontier and back up to a blank-line container boundary so any
  // construct crossing `prev.indexedTreeTo` (callout, fence, comment, list, embed, table) is re-classified cleanly.
  const frontier = Math.max(bodyStart, Math.min(doc.length, prev.indexedTreeTo));
  let startLine = Math.max(1, doc.lineAt(frontier).number - 1);
  while (startLine > 1 && doc.line(startLine).from > bodyStart && doc.line(startLine).text.trim().length > 0) {
    startLine -= 1;
  }
  let winFrom = Math.max(bodyStart, doc.line(startLine).from);
  let winTo = Math.min(doc.length, nextTo);

  // Expand `[winFrom, winTo]` backward past any straddling node/block/span/table, and forward past
  // `nextTo` ONLY for GFM tables straddling `nextTo` (never expanding non-table spans past `nextTo`
  // so previously indexed blocks in `(nextTo, ...]` cannot be dropped before Lezer parses them).
  let expanded = true;
  while (expanded) {
    expanded = false;

    const straddlingChild = nextTree.topNode.childBefore(Math.min(nextTree.length, winFrom + 1));
    if (straddlingChild && straddlingChild.to >= winFrom && straddlingChild.from < winFrom) {
      const candidateFrom = Math.max(bodyStart, doc.lineAt(straddlingChild.from).from);
      if (candidateFrom < winFrom) {
        winFrom = candidateFrom;
        expanded = true;
      }
    }
    if (winFrom < nextTree.length) {
      nextTree.iterate({
        from: winFrom,
        to: Math.min(nextTree.length, winFrom + 1),
        enter(node) {
          if (node.name === 'Document') return;
          if (node.from < winFrom && node.to >= winFrom) {
            const candidateFrom = Math.max(bodyStart, doc.lineAt(node.from).from);
            if (candidateFrom < winFrom) {
              winFrom = candidateFrom;
              expanded = true;
            }
          }
          return false;
        },
      });
    }

    const bRange = findOverlappingBlockRange(prev.blocks, winFrom, winTo);
    for (let i = bRange.start; i < bRange.end; i += 1) {
      const b = prev.blocks[i]!;
      if (b.kind === 'frontmatter') continue;
      if (b.from < winFrom) {
        winFrom = Math.max(bodyStart, doc.lineAt(b.from).from);
        expanded = true;
      }
      if (b.kind === 'table' && b.to > winTo) {
        winTo = Math.min(doc.length, b.to);
        expanded = true;
      }
    }

    if (rawTables) {
      const tRange = findOverlappingTableRange(rawTables, winFrom, winTo);
      for (let i = tRange.start; i < tRange.end; i += 1) {
        const t = rawTables[i]!;
        if (t.from < bodyStart) continue;
        if (t.from < winFrom) {
          winFrom = Math.max(bodyStart, doc.lineAt(t.from).from);
          expanded = true;
        }
        if (t.to > winTo) {
          winTo = Math.min(doc.length, t.to);
          expanded = true;
        }
      }
    }

    for (const spans of [prev.codeSpans, prev.htmlCommentSpans, prev.excludedRanges]) {
      const sRange = findOverlappingSpanRange(spans, winFrom, winTo);
      for (let i = sRange.start; i < sRange.end; i += 1) {
        const s = spans[i]!;
        if (prev.frontmatter && s.to <= prev.frontmatter.to) continue;
        if (s.from < winFrom) {
          winFrom = Math.max(bodyStart, doc.lineAt(s.from).from);
          expanded = true;
        }
      }
    }
  }

  // Classify ONLY `[winFrom, Math.min(nextTo, winTo)]` from the extended syntaxTree.
  const treeIterTo = Math.min(nextTo, winTo);
  const winCandidates = collectTreeRange(doc, nextTree, 0, winFrom, treeIterTo, {
    bodyStart,
    clipWindow: { from: winFrom, to: treeIterTo },
    collectRefsAndFootnotes: true,
  });

  const nextCodeSpans = spliceSpansInWindow(prev.codeSpans, winFrom, treeIterTo, winCandidates.codeSpans);
  const nextHtmlCommentSpans = spliceSpansInWindow(prev.htmlCommentSpans, winFrom, treeIterTo, winCandidates.htmlCommentSpans);

  // Reconcile Obsidian `%% ... %%` comments in O(log M) when none actually overlap `[winFrom, winTo]`.
  // Avoids quadratic rescans when an Obsidian comment sits near EOF far past the current parse chunk.
  let nextObsidianCommentSpans = prev.obsidianCommentSpans;
  const overlappingObs = findOverlappingSpanRange(prev.obsidianCommentSpans, winFrom, winTo);
  if (overlappingObs.start < overlappingObs.end) {
    const firstOverlap = prev.obsidianCommentSpans[overlappingObs.start]!;
    const obsStart = Math.max(bodyStart, Math.min(winFrom, firstOverlap.from));
    const fmSpans: Span[] = prev.frontmatter ? [{ from: 0, to: prev.frontmatter.to }] : [];
    const nextPreSkip = mergeSpans([...fmSpans, ...nextCodeSpans, ...nextHtmlCommentSpans]);
    const recomputedSuffix = findObsidianComments(doc, obsStart, nextPreSkip);
    const prevSuffix = prev.obsidianCommentSpans.slice(overlappingObs.start);
    if (!sameSpanList(prevSuffix, recomputedSuffix)) {
      const prevOutside = prevSuffix.filter((s) => s.from < winFrom || s.to > winTo);
      const nextOutside = recomputedSuffix.filter((s) => s.from < winFrom || s.to > winTo);
      if (!sameSpanList(prevOutside, nextOutside)) {
        return null;
      }
      nextObsidianCommentSpans = [...prev.obsidianCommentSpans.slice(0, overlappingObs.start), ...recomputedSuffix];
    }
  }

  const winObsRange = findOverlappingSpanRange(nextObsidianCommentSpans, winFrom, winTo);
  const winObsidianComments = nextObsidianCommentSpans.slice(winObsRange.start, winObsRange.end);
  const winCommentOnly = mergeSpans([...winCandidates.htmlCommentSpans, ...winObsidianComments]);

  // Obtain GFM tables strictly inside `[winFrom, winTo]` without ever flattening the full document!
  let winRawTables: GfmTable[];
  if (rawTables) {
    const winTableRange = findOverlappingTableRange(rawTables, winFrom, winTo);
    winRawTables = [];
    for (let i = winTableRange.start; i < winTableRange.end; i += 1) {
      const t = rawTables[i]!;
      if (t.from >= winFrom && t.to <= winTo) winRawTables.push(t);
    }
  } else {
    // Post-edit growth (new `Text` instance not in `tableCache`): scan ONLY the local window slice.
    // Extend table scan to finish any pipe-table row straddling `winTo` without widening tree splicing.
    let tableScanEndLine = doc.lineAt(Math.min(doc.length, winTo)).number;
    if (doc.line(tableScanEndLine).text.includes('|')) {
      while (tableScanEndLine < doc.lines) {
        const nextText = doc.line(tableScanEndLine + 1).text;
        if (!nextText.trim() || !nextText.includes('|')) break;
        tableScanEndLine += 1;
      }
    }
    const tableScanTo = doc.line(tableScanEndLine).to;
    const winSlice = doc.sliceString(winFrom, tableScanTo);
    if (winSlice.includes('|')) {
      const winLineOffset = doc.lineAt(winFrom).number - 1;
      winRawTables = findGfmTables(winSlice, { allowFrontmatter: false }).map((t) => ({
        ...t,
        from: t.from + winFrom,
        to: t.to + winFrom,
        startLine: t.startLine + winLineOffset,
        endLine: t.endLine + winLineOffset,
      }));
      for (const t of winRawTables) {
        if (t.to > winTo) winTo = t.to;
      }
    } else {
      winRawTables = [];
    }
  }

  const { blocks: winOwned, tables: winTables } = claimCandidatesInPriorityOrder(
    [],
    winCandidates,
    winRawTables,
    winCommentOnly,
  );

  // Splice blocks & tables cleanly: preserve any non-table blocks starting strictly after `treeIterTo`
  // (e.g. from an earlier localized edit past `indexedTreeTo`) when `winTo` extended for a straddling table.
  const bSplice = findOverlappingBlockRange(prev.blocks, winFrom, winTo);
  const spliceStart = prev.frontmatter && bSplice.start === 0 && prev.blocks[0]?.kind === 'frontmatter' ? 1 : bSplice.start;
  const preservedTailBlocks: OwnedBlock[] = [];
  if (winTo > treeIterTo) {
    for (let i = bSplice.start; i < bSplice.end; i += 1) {
      const b = prev.blocks[i]!;
      if (b.kind !== 'table' && b.from > treeIterTo) preservedTailBlocks.push(b);
    }
  }
  const mergedWinBlocks = preservedTailBlocks.length
    ? [...winOwned, ...preservedTailBlocks].sort((a, b) => a.from - b.from || a.to - b.to)
    : winOwned;
  const nextBlocks = [
    ...prev.blocks.slice(0, spliceStart),
    ...mergedWinBlocks,
    ...prev.blocks.slice(bSplice.end),
  ];

  const tSplice = findOverlappingTableRange(prev.tables, winFrom, winTo);
  const nextTables = [
    ...prev.tables.slice(0, tSplice.start),
    ...winTables,
    ...prev.tables.slice(tSplice.end),
  ];

  const winExcluded = mergeSpans([
    ...winCandidates.codeSpans,
    ...winCandidates.htmlCommentSpans,
    ...winObsidianComments.filter((s) => s.from <= treeIterTo),
  ]);
  const exSplice = findOverlappingSpanRange(prev.excludedRanges, winFrom, treeIterTo);
  const exStart =
    prev.frontmatter &&
    exSplice.start === 0 &&
    prev.excludedRanges[0] !== undefined &&
    prev.excludedRanges[0].to <= prev.frontmatter.to
      ? 1
      : exSplice.start;
  const nextExcludedRanges = mergeSpans([
    ...prev.excludedRanges.slice(0, exStart),
    ...winExcluded,
    ...prev.excludedRanges.slice(exSplice.end),
  ]);

  // Copy-on-write link references and footnote definitions discovered in the newly parsed suffix.
  let nextLinkReferences = prev.linkReferences;
  let nextLinkReferenceUrls = prev.linkReferenceUrls;
  for (const ref of winCandidates.linkReferences) {
    if (!nextLinkReferences.has(ref.norm)) {
      if (nextLinkReferences === prev.linkReferences) nextLinkReferences = new Set(prev.linkReferences);
      (nextLinkReferences as Set<string>).add(ref.norm);
    }
    if (ref.url !== undefined && nextLinkReferenceUrls.get(ref.norm) !== ref.url) {
      if (nextLinkReferenceUrls === prev.linkReferenceUrls) nextLinkReferenceUrls = new Map(prev.linkReferenceUrls);
      (nextLinkReferenceUrls as Map<string, string>).set(ref.norm, ref.url);
    }
  }

  let nextFootnoteDefinitions = prev.footnoteDefinitions;
  for (const key of winCandidates.footnoteIds) {
    if (!nextFootnoteDefinitions.has(key)) {
      if (nextFootnoteDefinitions === prev.footnoteDefinitions) {
        nextFootnoteDefinitions = new Map(prev.footnoteDefinitions);
      }
      (nextFootnoteDefinitions as Map<string, number>).set(key, nextFootnoteDefinitions.size + 1);
    }
  }

  return {
    ...prev,
    blocks: nextBlocks,
    tables: nextTables,
    excludedRanges: nextExcludedRanges,
    linkReferences: nextLinkReferences,
    linkReferenceUrls: nextLinkReferenceUrls,
    footnoteDefinitions: nextFootnoteDefinitions,
    indexedTreeTo: nextTo,
    codeSpans: nextCodeSpans,
    htmlCommentSpans: nextHtmlCommentSpans,
    obsidianCommentSpans: nextObsidianCommentSpans,
    incrementalUpdates: prev.incrementalUpdates + 1,
    lastDirtyWindow: { from: winFrom, to: winTo },
  };
}

/**
 * Distinguishes the untouched initial caret at position 0 (on note open) from an intentional
 * click, keyboard navigation, or edit, so first-block previews render cleanly on open.
 */
export const initialCaretUntouchedField = StateField.define<boolean>({
  create(state) {
    return state.selection.ranges.length === 1 && state.selection.main.empty && state.selection.main.head === 0;
  },
  update(value, tr) {
    if (tr.annotation(previewJumpAnnotation)) {
      return tr.state.selection.ranges.length === 1 && tr.state.selection.main.empty;
    }
    if (tr.annotation(externalSyncAnnotation)) return value;
    if (!value) return false;
    if (tr.docChanged || tr.selection) return false;
    return value;
  },
});

/**
 * Unified Live Preview ownership index field. Installed ONLY via `createLivePreview`.
 * Uses localized incremental window updates on large-note edits and never rescans on selection moves.
 */
export const previewIndexField = StateField.define<PreviewIndex>({
  create(state) {
    return buildPreviewIndex(state, 0, 0, 1);
  },
  update(value, tr) {
    const modeChanged = tr.startState.facet(previewConfigFacet).documentMode !== tr.state.facet(previewConfigFacet).documentMode;
    if (!modeChanged && tr.docChanged) {
      const incremental = tryIncrementalUpdate(value, tr);
      if (incremental) return incremental;
      return buildPreviewIndex(tr.state, value.rebuilds, value.incrementalUpdates, value.docRevision + 1);
    }
    if (modeChanged) {
      const nextRev = tr.docChanged ? value.docRevision + 1 : value.docRevision;
      return buildPreviewIndex(tr.state, value.rebuilds, value.incrementalUpdates, nextRev);
    }
    if (syntaxTree(tr.startState) !== syntaxTree(tr.state)) {
      const grown = tryIncrementalTreeGrowth(value, tr);
      if (grown) return grown;
      // Preserve cached self-note heading/block slots across docChanged=false rebuilds.
      const rebuilt = buildPreviewIndex(tr.state, value.rebuilds, value.incrementalUpdates, value.docRevision);
      return {
        ...rebuilt,
        selfHeadingsCache: value.selfHeadingsCache,
        selfBlocksCache: value.selfBlocksCache,
      };
    }
    return value;
  },
});

/**
 * Unit-reveal activation test:
 * - Untouched initial caret at pos 0 does NOT activate pos-0 constructs so first-block previews render on open.
 * - Caret (empty selection) on either boundary or inside (`head >= from && head <= to`) activates the construct.
 * - Nonempty selection activates every intersecting half-open range (`range.from < to && range.to > from`).
 */
export function isRangeActive(
  state: EditorState,
  from: number,
  to: number,
  sharedEdge?: { leftAdjacent?: boolean; rightAdjacent?: boolean },
): boolean {
  const untouched = state.field(initialCaretUntouchedField, false) ?? false;
  if (
    untouched &&
    state.selection.ranges.length === 1 &&
    state.selection.main.empty
  ) {
    return false;
  }
  for (const range of state.selection.ranges) {
    if (range.empty) {
      if (range.head < from || range.head > to) continue;
      if (range.head === from && sharedEdge?.leftAdjacent && range.assoc < 0) continue;
      if (range.head === to && sharedEdge?.rightAdjacent && range.assoc > 0) continue;
      return true;
    }
    if (range.from < to && range.to > from) return true;
  }
  return false;
}

/**
 * Determine whether a Lezer `Link` node has a confirmed inline destination or a resolved
 * CommonMark reference definition. Never returns true for unresolved shortcut brackets
 * such as `[!note]`, `[word]`, `[^1]`, or `![[image]]`.
 */
export function isResolvedLinkNode(state: EditorState, linkNode: SyntaxNode, index: PreviewIndex, offset = 0): boolean {
  if (linkNode.name !== 'Link') return false;

  // Inline link: `[label](url)` or `[label](url "title")` has a `URL` child or `(` `)` parens.
  if (linkNode.getChild('URL')) return true;
  const marks = linkNode.getChildren('LinkMark');
  let hasOpenParen = false;
  let hasCloseParen = false;
  for (const mark of marks) {
    const text = state.sliceDoc(mark.from + offset, mark.to + offset);
    if (text === '(') hasOpenParen = true;
    else if (text === ')') hasCloseParen = true;
  }
  if (hasOpenParen && hasCloseParen) return true;

  // Full or collapsed reference link: `[label][ref]` or `[label][]`.
  const linkLabel = linkNode.getChild('LinkLabel');
  if (linkLabel) {
    const rawLabel = state.sliceDoc(linkLabel.from + offset, linkLabel.to + offset);
    if (rawLabel === '[]') {
      // Collapsed reference: label is the link text between the first `[` and `]`.
      const closeBracket = marks.find((m) => state.sliceDoc(m.from + offset, m.to + offset) === ']');
      if (!closeBracket) return false;
      const textLabel = state.sliceDoc(linkNode.from + offset + 1, closeBracket.from + offset);
      return index.linkReferences.has(normalizeLinkRefLabel(textLabel));
    }
    return index.linkReferences.has(normalizeLinkRefLabel(rawLabel));
  }

  // Shortcut reference link: `[ref]` with only `[` and `]`.
  // Never treat footnote markers `[^1]` as shortcut links.
  const from = linkNode.from + offset;
  const to = linkNode.to + offset;
  if (to - from < 3) return false;
  const inner = state.sliceDoc(from + 1, to - 1);
  if (inner.startsWith('^')) return false;
  return index.linkReferences.has(normalizeLinkRefLabel(inner));
}
