import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';
import { Facet, StateEffect, StateField, type EditorState, type Text } from '@codemirror/state';
import type { SyntaxNode, Tree } from '@lezer/common';
import { frontmatterHeader, parseNote, type Properties } from '../../lib/frontmatter';
import { findGfmTables, type GfmTable } from '../../lib/gfmTables';
import { parseCalloutMarker, type CalloutMarker } from '../../lib/markdown';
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

export type LivePreviewLinkResolver = (rawDestination: string, currentDoc: string) => LivePreviewLinkInfo | undefined;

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
      if (v.documentMode !== undefined) merged.documentMode = v.documentMode;
      if (v.passive !== undefined) merged.passive = v.passive;
      if (v.onOpenLink !== undefined) merged.onOpenLink = v.onOpenLink;
    }
    return merged;
  },
});

const highlightDelimiter = { resolve: 'Highlight', mark: 'HighlightMark' };

/** Shared CodeMirror Markdown language with Obsidian highlight, wikilink, and wiki-embed inline nodes. */
export const noteMarkdown = markdown({
  base: markdownLanguage,
  extensions: [{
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
  }],
});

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
  rawInner: string;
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
  /** Diagnostic counter incremented each time a full index rebuild runs. */
  rebuilds: number;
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

function mergeSpans(spans: Span[]): Span[] {
  if (spans.length <= 1) return spans;
  spans.sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: Span[] = [spans[0]!];
  for (let i = 1; i < spans.length; i += 1) {
    const cur = spans[i]!;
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

export function buildPreviewIndex(state: EditorState, prevRebuilds = 0): PreviewIndex {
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

  const excludedRaw: Span[] = [];
  if (frontmatter) {
    excludedRaw.push({ from: 0, to: frontmatter.to });
  }

  const owned: OwnedBlock[] = [];
  if (frontmatter) {
    owned.push(frontmatter);
  }

  const linkReferences = new Set<string>();
  const linkReferenceUrls = new Map<string, string>();
  const footnoteDefinitions = new Map<string, number>();
  const codeAndHtmlCommentSpans: Span[] = [];
  const candidateCallouts: CalloutBlock[] = [];
  const candidateMermaids: MermaidBlock[] = [];
  const candidateCodeBlocks: CodeBlockInfo[] = [];
  const candidateRules: HorizontalRuleBlock[] = [];
  const candidateImageEmbeds: ImageEmbedBlock[] = [];

  const iterFrom = bodyTree ? 0 : bodyStart;
  activeTree.iterate({
    from: iterFrom,
    to: activeTree.length,
    enter(node) {
      const from = node.from + treeOffset;
      const to = node.to + treeOffset;
      if (frontmatter && from < frontmatter.bodyStart) {
        // Never classify nodes inside frontmatter.
        if (to <= frontmatter.bodyStart) return false;
      }

      const name = node.name;
      if (name === 'CommentBlock' || name === 'Comment') {
        codeAndHtmlCommentSpans.push({ from, to });
        return false;
      }

      if (name === 'LinkReference') {
        const label = node.node.getChild('LinkLabel');
        if (label) {
          const rawLabel = doc.sliceString(label.from + treeOffset, label.to + treeOffset);
          const norm = normalizeLinkRefLabel(rawLabel);
          if (norm) {
            linkReferences.add(norm);
            const urlNode = node.node.getChild('URL');
            if (urlNode) {
              linkReferenceUrls.set(norm, doc.sliceString(urlNode.from + treeOffset, urlNode.to + treeOffset));
            }
          }
        }
        return false;
      }

      if (name === 'Blockquote') {
        const callout = detectCallout(doc, node.node, treeOffset);
        if (callout) {
          candidateCallouts.push(callout);
          // Callout owns all its descendants; still scan descendants for LinkReference? CommonMark ignores
          // link definitions inside quotes only if inside lazy text, actually LinkReference inside blockquote
          // is valid in CommonMark, so don't return false? Wait: if we return false, nested FencedCode/HR/Callout
          // inside the callout won't become competing top-level owned blocks! That's exactly what we want:
          // "A callout owns descendants in both rendered and raw states."
          return false;
        }
        return;
      }

      if (name === 'FencedCode') {
        codeAndHtmlCommentSpans.push({ from, to });
        const info = node.node.getChild('CodeInfo');
        const lang = info ? doc.sliceString(info.from + treeOffset, info.to + treeOffset).trim() : '';
        const textNode = node.node.getChild('CodeText');
        const codeFrom = textNode ? textNode.from + treeOffset : from;
        const codeTo = textNode ? textNode.to + treeOffset : from;
        if (lang && isMermaidLanguage(lang)) {
          candidateMermaids.push({
            kind: 'mermaid',
            from,
            to,
            codeFrom,
            codeTo,
            source: textNode ? doc.sliceString(codeFrom, codeTo) : '',
          });
        } else {
          candidateCodeBlocks.push({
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
        codeAndHtmlCommentSpans.push({ from, to });
        candidateCodeBlocks.push({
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
        candidateRules.push({ kind: 'horizontalRule', from, to });
        return false;
      }

      if (name === 'Paragraph') {
        // Detect GFM footnote definitions (`[^id]: ...`) at start of paragraph lines outside excluded spans.
        const startLn = doc.lineAt(from).number;
        const endLn = doc.lineAt(Math.max(from, to - 1)).number;
        for (let ln = startLn; ln <= endLn; ln += 1) {
          const lineText = doc.line(ln).text;
          const fnMatch = /^[ ]{0,3}\[\^([^\s\]]+)\]:[ \t]*/.exec(lineText);
          if (fnMatch) {
            const key = fnMatch[1]!.toLowerCase();
            if (!footnoteDefinitions.has(key)) {
              footnoteDefinitions.set(key, footnoteDefinitions.size + 1);
            }
          }
        }
        // Standalone wiki-embed paragraph (e.g. `![[image.png|240]]`) outside blockquotes.
        const parent = node.node.parent;
        if (parent && parent.name === 'Document') {
          const first = node.node.firstChild;
          if (first && first.name === 'WikiEmbed' && !first.nextSibling) {
            const embedFrom = first.from + treeOffset;
            const embedTo = first.to + treeOffset;
            const paraText = doc.sliceString(from, to).trim();
            const embedText = doc.sliceString(embedFrom, embedTo);
            if (paraText === embedText) {
              candidateImageEmbeds.push({
                kind: 'imageEmbed',
                from,
                to,
                rawInner: doc.sliceString(embedFrom + 3, embedTo - 2),
              });
            }
          }
        }
      }
    },
  });

  // Merge code + HTML comment spans, then find Obsidian `%% ... %%` comments outside them.
  const preObsidianSkip = mergeSpans([...excludedRaw, ...codeAndHtmlCommentSpans]);
  const obsidianComments = findObsidianComments(doc, bodyStart, preObsidianSkip);
  const excludedRanges = mergeSpans([...preObsidianSkip, ...obsidianComments]);

  // Comment-only spans (HTML + Obsidian) prevent blocks inside comments from being claimed.
  const commentOnlySpans = mergeSpans([
    ...codeAndHtmlCommentSpans.filter((s) => {
      // Only HTML comments (code blocks are owned directly below).
      return !candidateMermaids.some((m) => m.from === s.from && m.to === s.to)
        && !candidateCodeBlocks.some((c) => c.from === s.from && c.to === s.to);
    }),
    ...obsidianComments,
  ]);

  // Claim owned blocks in strict disjoint priority order:
  // 1. frontmatter (already in `owned`)
  // 2. callouts (owning descendants)
  // 3. mermaid (before generic fenced code)
  // 4. generic code blocks
  // 5. GFM tables (single findGfmTables pass)
  // 6. horizontal rules
  // 7. standalone image embeds
  const claimedSpans: Span[] = owned.map((b) => ({ from: b.from, to: b.to }));

  const tryClaim = (block: OwnedBlock): boolean => {
    if (block.from >= block.to) return false;
    if (overlapsAnySpan(block.from, block.to, commentOnlySpans)) return false;
    if (overlapsAnySpan(block.from, block.to, claimedSpans)) return false;
    owned.push(block);
    // Keep claimedSpans sorted for binary search.
    let idx = claimedSpans.length;
    while (idx > 0 && claimedSpans[idx - 1]!.from > block.from) idx -= 1;
    claimedSpans.splice(idx, 0, { from: block.from, to: block.to });
    return true;
  };

  for (const c of candidateCallouts) tryClaim(c);
  for (const m of candidateMermaids) tryClaim(m);
  for (const c of candidateCodeBlocks) tryClaim(c);

  // Single findGfmTables pass shared with `#98` tablePreviewField.
  const rawTables = getCachedGfmTables(doc, allowFrontmatter);
  const tables: GfmTable[] = [];
  for (const table of rawTables) {
    const block: TableBlock = { kind: 'table', from: table.from, to: table.to, table };
    if (tryClaim(block)) {
      tables.push(table);
    }
  }

  for (const hr of candidateRules) tryClaim(hr);
  for (const img of candidateImageEmbeds) tryClaim(img);

  owned.sort((a, b) => a.from - b.from || a.to - b.to);

  return {
    documentMode: config.documentMode,
    frontmatter,
    blocks: owned,
    tables,
    excludedRanges,
    linkReferences,
    linkReferenceUrls,
    footnoteDefinitions,
    bodyTree,
    bodyTreeOffset: treeOffset,
    rebuilds: prevRebuilds + 1,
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
    if (!value) return false;
    if (tr.docChanged || tr.selection) return false;
    return value;
  },
});

/**
 * Unified Live Preview ownership index field. Installed ONLY via `createLivePreview`.
 * Rebuilds on document or syntax-tree changes; never rescans on selection-only updates!
 */
export const previewIndexField = StateField.define<PreviewIndex>({
  create(state) {
    return buildPreviewIndex(state, 0);
  },
  update(value, tr) {
    const modeChanged = tr.startState.facet(previewConfigFacet).documentMode !== tr.state.facet(previewConfigFacet).documentMode;
    if (tr.docChanged || modeChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state)) {
      return buildPreviewIndex(tr.state, value.rebuilds);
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
    state.selection.main.empty &&
    state.selection.main.head === 0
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
