import { usePluginDisplay } from './workspace/PluginDisplay';
import { SearchVaultContext } from './workspace/searchContext';
import { EmbeddedSearch } from './workspace/EmbeddedSearch';
import { createContext, lazy, memo, startTransition, Suspense, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';
import type { Root } from 'mdast';
import remarkGfm from 'remark-gfm';
import { visit } from 'unist-util-visit';
import type { VaultFile } from '../lib/api';
import {
  findHeadingMatch,
  formatHeadingWikilinkLabel,
  headingLinkKey,
  resolveHeadingWikilink,
  type HeadingIndex,
} from '../lib/headingLinks';
import { markdownLinkTarget, sharedLinkResolver } from '../lib/links';
import { highlightInk, remarkHighlights } from '../lib/highlights';
import { findBlockMatch, getCachedNoteBlocks } from '../lib/blockLinks';
import { parseVaultUrl, remarkBlockIds, remarkCallouts, remarkWikilinks, urlTransform } from '../lib/markdown';
import { VaultImage } from './VaultImage';
import { ImageControls } from './ImageControls';
import { imageSize } from '../lib/imageEmbeds';
import { openClicks } from './workspace/clicks';
import { BaseBlock } from './bases/BaseBlock';
const BaseDocument = lazy(() => import('./bases/BaseDocument').then((m) => ({ default: m.BaseDocument })));
import { ErrorBoundary } from './ErrorBoundary';
import { MermaidBlock } from './editor/MermaidBlock';
import { useBases } from './bases/context';
import { baseBlockOccurrence } from '../lib/bases/document';

function resolveLink(target: string, files: VaultFile[], from: string) {
  return sharedLinkResolver(files)(target, from);
}

function remarkPlugins(firstLine: number) {
  // Keep the source position even when inline Markdown changes the visible heading text.
  function remarkOutlineLines() {
    return (tree: Root) => {
      visit(tree, 'heading', (node) => {
        if (!node.position) return;
        node.data ??= {};
        node.data.hProperties ??= {};
        node.data.hProperties.dataOutlineLine = firstLine + node.position.start.line - 1;
      });
    };
  }
  return [remarkGfm, remarkCallouts, remarkHighlights, remarkWikilinks, remarkBlockIds, remarkOutlineLines];
}

/** Notes above this line threshold use section-chunked progressive rendering. */
const CHUNK_LINE_THRESHOLD = 500;
/** Target lines per Markdown section chunk (~1.5–2 viewports on desktop). */
const TARGET_CHUNK_LINES = 70;
/** Chunks painted synchronously on initial mount (covers initial viewport immediately). */
const INITIAL_CHUNK_COUNT = 1;
/** Additional chunks hydrated per background transition slice. */
const HYDRATE_BATCH_SIZE = 4;

const FOOTNOTE_DEF_RE = /^[ \t]{0,3}\[\^[^\]\s]+\]:/m;
const LINK_REF_DEF_LINE_RE = /^[ \t]{0,3}\[(?!\^)[^\]\n]+\]:[ \t]*\S/;
const ATX_HEADING_LINE_RE = /^[ ]{0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/;
const FENCE_OPEN_RE = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/;

interface MarkdownSectionChunk {
  readonly index: number;
  readonly markdown: string;
  readonly startOffset: number;
  readonly startLine: number;
  readonly lineCount: number;
}

function exceedsLineCount(text: string, limit: number): boolean {
  let lines = 1;
  let pos = text.indexOf('\n');
  while (pos >= 0) {
    lines += 1;
    if (lines > limit) return true;
    pos = text.indexOf('\n', pos + 1);
  }
  return false;
}

/**
 * Splits a long Markdown body (>500 lines) cleanly at top-level blank/heading boundaries outside
 * fenced code blocks, math blocks, HTML comments, blockquotes, and GFM tables. Returns `null`
 * for short notes or notes with cross-document GFM footnote definitions so single-pass renders unchanged.
 */
function splitMarkdownSections(body: string, targetLines = TARGET_CHUNK_LINES): MarkdownSectionChunk[] | null {
  if (!exceedsLineCount(body, CHUNK_LINE_THRESHOLD)) return null;
  if (FOOTNOTE_DEF_RE.test(body)) return null;

  const len = body.length;
  const lineStarts: number[] = [];
  const lineEnds: number[] = [];
  const rawLines: string[] = [];
  let pos = 0;
  while (pos <= len) {
    const nl = body.indexOf('\n', pos);
    const end = nl < 0 ? len : nl;
    const contentEnd = end > pos && body.charCodeAt(end - 1) === 13 ? end - 1 : end;
    lineStarts.push(pos);
    lineEnds.push(nl < 0 ? len : nl + 1);
    rawLines.push(body.slice(pos, contentEnd));
    if (nl < 0) break;
    pos = nl + 1;
  }

  const refDefs: string[] = [];
  const splitIndices: number[] = [0];
  let chunkStartLine = 0;
  let fenceChar = '';
  let fenceLen = 0;
  let inMathBlock = false;
  let inHtmlComment = false;
  const minHeadingSplitLines = Math.max(30, Math.floor(targetLines * 0.5));

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i]!;
    const trimmed = line.trim();

    if (fenceChar) {
      const close = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close && close[1]![0] === fenceChar && close[1]!.length >= fenceLen) {
        fenceChar = '';
        fenceLen = 0;
      }
      continue;
    }

    if (inHtmlComment) {
      if (line.includes('-->')) inHtmlComment = false;
      continue;
    }

    if (inMathBlock) {
      if (/^[ ]{0,3}\$\$[ \t]*$/.test(line)) inMathBlock = false;
      continue;
    }

    const fenceOpen = FENCE_OPEN_RE.exec(line);
    if (fenceOpen && !(fenceOpen[1]![0] === '`' && fenceOpen[2]!.includes('`'))) {
      fenceChar = fenceOpen[1]![0]!;
      fenceLen = fenceOpen[1]!.length;
      continue;
    }

    if (line.includes('<!--') && !line.includes('-->')) {
      inHtmlComment = true;
      continue;
    }

    if (/^[ ]{0,3}\$\$[ \t]*$/.test(line)) {
      inMathBlock = true;
      continue;
    }

    if (LINK_REF_DEF_LINE_RE.test(line)) {
      refDefs.push(line);
    }

    const linesInChunk = i - chunkStartLine;
    if (linesInChunk === 0) continue;

    // Prefer splitting cleanly right before a top-level ATX heading once past half-chunk size.
    if (linesInChunk >= minHeadingSplitLines && ATX_HEADING_LINE_RE.test(line)) {
      splitIndices.push(i);
      chunkStartLine = i;
      continue;
    }

    // Otherwise split right after a blank line once chunk reaches target size (never mid-table/blockquote).
    if (linesInChunk >= targetLines && trimmed === '' && i + 1 < rawLines.length) {
      const nextTrimmed = rawLines[i + 1]!.trim();
      if (nextTrimmed && !nextTrimmed.startsWith('>') && !nextTrimmed.startsWith('|')) {
        splitIndices.push(i + 1);
        chunkStartLine = i + 1;
      }
    }
  }

  if (splitIndices.length <= 1) return null;

  const refBlock = refDefs.length > 0 ? `\n\n${refDefs.join('\n')}` : '';
  const chunks: MarkdownSectionChunk[] = [];
  for (let c = 0; c < splitIndices.length; c += 1) {
    const startLine = splitIndices[c]!;
    const endLine = c + 1 < splitIndices.length ? splitIndices[c + 1]! : rawLines.length;
    const startOffset = lineStarts[startLine]!;
    const endOffset = endLine < rawLines.length ? lineStarts[endLine]! : len;
    const slice = body.slice(startOffset, endOffset);
    chunks.push({
      index: c,
      markdown: refBlock ? `${slice}${refBlock}` : slice,
      startOffset,
      startLine,
      lineCount: endLine - startLine,
    });
  }
  return chunks;
}

function findJumpTargetChunk(chunks: readonly MarkdownSectionChunk[] | null, jump: HeadingJump | undefined, firstLine: number): number {
  if (!chunks || !jump) return -1;
  if (jump.line !== undefined) {
    const line = jump.line - firstLine;
    return chunks.findIndex(({ startLine, lineCount }) => line >= startLine && line < startLine + lineCount);
  }
  if (jump.blockId) {
    const needle = `^${jump.blockId.trim().toLowerCase()}`;
    if (needle.length <= 1) return -1;
    for (let i = 0; i < chunks.length; i += 1) {
      const lower = chunks[i]!.markdown.toLowerCase();
      let at = lower.indexOf(needle);
      while (at >= 0) {
        const after = lower[at + needle.length];
        if (!after || /[\s\r\n]/.test(after)) return i;
        at = lower.indexOf(needle, at + needle.length);
      }
    }
    return -1;
  }
  if (jump.heading) {
    const wantedText = jump.heading.trim().toLowerCase();
    const wantedKey = headingLinkKey(jump.heading);
    let looseMatch = -1;
    for (let i = 0; i < chunks.length; i += 1) {
      const text = chunks[i]!.markdown;
      if (!text.includes('#')) continue;
      let pos = 0;
      while (pos < text.length) {
        const nl = text.indexOf('\n', pos);
        const end = nl < 0 ? text.length : nl;
        const line = text.slice(pos, end > pos && text.charCodeAt(end - 1) === 13 ? end - 1 : end);
        const match = ATX_HEADING_LINE_RE.exec(line);
        if (match) {
          const headingText = match[2]!.replace(/[ \t]+\^[A-Za-z0-9-]+$/, '').trim();
          if (headingText.toLowerCase() === wantedText) return i;
          if (looseMatch < 0 && wantedKey && headingLinkKey(headingText) === wantedKey) looseMatch = i;
        }
        if (nl < 0) break;
        pos = nl + 1;
      }
    }
    return looseMatch;
  }
  return -1;
}

export interface HeadingJump {
  /** Exact outline target in the full document, including frontmatter (1-based). */
  line?: number;
  heading?: string;
  blockId?: string;
  token: number;
}

interface Props {
  path: string; body: string; files: VaultFile[];
  /** Full document line on which the rendered Markdown body begins. */
  firstLine?: number;
  /** Presence enables editing. Convert body positions back to the full Markdown source. */
  imageOffset?: number;
  vaultRoot?: string;
  headings?: HeadingIndex;
  texts?: ReadonlyMap<string, string>;
  scrollToHeading?: HeadingJump;
  onOpenLink: (target: string, fromPath: string, newTab?: boolean) => void;
  onChangeBase?: (before: string, after: string, occurrence: number) => Promise<void>;
  onRecoverBase?: (path: string, draft: string, problem: string) => void;
}
const Context = createContext<Props | undefined>(undefined);
const ChunkOffsetContext = createContext<number>(0);
const useNote = () => useContext(Context)!;
// Stable component types are essential: metadata refreshes must not remount an unsaved Base editor.
const components: Components = {
  pre: function MarkdownPre({ node, children }) {
    const { path, body, onOpenLink, onChangeBase, onRecoverBase } = useNote();
    const chunkOffset = useContext(ChunkOffsetContext);
    const bases = useBases();
    const enabled = bases?.enabled !== false;
    const searchVault = useContext(SearchVaultContext);
    const code = node?.children[0], languages = code?.type === 'element' ? code.properties.className : undefined;
    if (searchVault && Array.isArray(languages) && languages.includes('language-query') && code?.type === 'element') {
      const query = code.children.filter((child) => child.type === 'text').map((child) => child.value).join('').trim();
      return <ErrorBoundary label="Embedded search"><EmbeddedSearch vault={searchVault} query={query} onOpen={(target, newTab) => onOpenLink('/' + target, path, newTab)} /></ErrorBoundary>;
    }
    if (Array.isArray(languages) && languages.includes('language-mermaid') && code?.type === 'element') {
      const source = code.children.filter((child) => child.type === 'text').map((child) => child.value).join('').replace(/\n$/, '');
      return <ErrorBoundary label="Mermaid diagram"><MermaidBlock source={source} /></ErrorBoundary>;
    }
    const language = Array.isArray(languages) && languages.includes('language-base') ? 'base' : Array.isArray(languages) && languages.includes('language-dataview') ? 'dataview' : undefined;
    if (language && (enabled || language === 'base') && code?.type === 'element') {
      const source = code.children.filter((child) => child.type === 'text').map((child) => child.value).join('').replace(/\n$/, '');
      // epiBase's legacy compatibility is for TABLE queries; other Dataview blocks stay inert.
      if (language === 'dataview' && !/^\s*table\s/i.test(source)) return <pre>{children}</pre>;
      const occurrence = baseBlockOccurrence(body, source, chunkOffset + (node?.position?.start.offset ?? 0));
      return <ErrorBoundary label="This table"><BaseBlock source={source} language={language} path={path} onOpenLink={onOpenLink} onSaveSource={language === 'base' && onChangeBase ? (before, after) => onChangeBase(before, after, occurrence) : undefined} onRecover={(draft, problem) => (onRecoverBase ?? bases?.onRecover)?.(path, draft, `Unsaved embedded Base YAML. ${problem}`)} /></ErrorBoundary>;
    }
    return <pre>{children}</pre>;
  },
  p: function MarkdownParagraph({ node, children }) {
    const hasBase = node?.children.some((child) => child.type === 'element' && child.tagName === 'img' && /\.base$/i.test(parseVaultUrl(String(child.properties.src))?.target ?? ''));
    const blockId = typeof node?.properties?.dataBlockId === 'string' ? node.properties.dataBlockId : undefined;
    return hasBase ? <div className="note-base-embed" data-block-id={blockId}>{children}</div> : <p data-block-id={blockId}>{children}</p>;
  },
  mark({ node, children }) { const color = node?.properties?.dataHighlightColor; const hex = typeof color === 'string' ? color : undefined; return <mark className="note-highlight" style={hex ? { '--mark-color': hex, backgroundColor: hex, color: highlightInk(hex) } as React.CSSProperties : undefined}>{children}</mark>; },
  span({ node, children, className }) { const color = node?.properties?.dataHighlightColor; return <span className={typeof color === 'string' ? 'note-colored-text' : className} style={typeof color === 'string' ? { color } : undefined}>{children}</span>; },
  a: function MarkdownLink({ href, children, node }) {
    const { path, body, vaultRoot, files, headings, texts, onOpenLink } = useNote();
    const link = parseVaultUrl(href);
    const markdown = markdownLinkTarget(href, path);
    const local = markdown ? resolveLink(markdown, files, path) : undefined;
    if (link?.kind === 'link' || local || /\.(md|base)$/i.test(markdown ?? '')) {
      const target = link?.target ?? markdown!;
      if (link?.kind === 'link') {
        const resolved = resolveHeadingWikilink(target, sharedLinkResolver(files), path);
        const found = resolved.file;
        if (found?.kind === 'image') return <span className="wikilink-file">{children}</span>;
        const missingHeading = Boolean(
          found &&
          found.kind === 'note' &&
          resolved.heading &&
          headings &&
          !findHeadingMatch(headings.get(found.path), resolved.heading),
        );
        let missingBlock = false;
        let duplicateBlock = false;
        if (found && found.kind === 'note' && resolved.fragmentKind === 'block' && resolved.blockId) {
          const targetText = found.path === path ? (texts?.get(path) ?? body) : texts?.get(found.path);
          if (targetText !== undefined) {
            const match = findBlockMatch(getCachedNoteBlocks(vaultRoot, found.path, targetText), resolved.blockId);
            if (match.status === 'missing') missingBlock = true;
            else if (match.status === 'duplicate') duplicateBlock = true;
          }
        }
        const hasAlias = node?.properties?.dataWikilinkAlias === '1';
        const label = hasAlias ? children : formatHeadingWikilinkLabel(resolved);
        const missingFragment = missingHeading || missingBlock || duplicateBlock;
        const className = !found ? 'wikilink is-missing' : missingFragment ? 'wikilink is-missing-heading' : 'wikilink';
        const title = duplicateBlock
          ? `Duplicate block ID ^${resolved.blockId} — opens note`
          : missingBlock
            ? `Block ^${resolved.blockId} not found yet — opens note`
            : missingHeading
              ? 'Heading not found yet — opens note'
              : undefined;
        return (
          <a
            href="#"
            className={className}
            data-wikilink={target}
            data-missing-heading={missingFragment ? 'true' : undefined}
            title={title}
            {...openClicks((newTab) => onOpenLink(target, path, newTab))}
          >
            {label}
          </a>
        );
      }
      if (local?.kind === 'image') return <span className="wikilink-file">{children}</span>;
      return <a href="#" className={local ? 'wikilink' : 'wikilink is-missing'} data-wikilink={target} {...openClicks((newTab) => onOpenLink(target, path, newTab))}>{children}</a>;
    }
    return <a href={href} className="external" title={href} onClick={(event) => event.preventDefault()}>{children}</a>;
  },
  img: function MarkdownImage({ src, alt, width, node }) {
    const { path, files, onOpenLink, onRecoverBase, body, imageOffset } = useNote();
    const chunk = useContext(ChunkOffsetContext);
    const bases = useBases();
    const embed = parseVaultUrl(typeof src === 'string' ? src : undefined);
    const renderImage = (file: VaultFile, label: string, pixels?: number) => {
      const wiki = embed?.kind === 'embed';
      const start = wiki ? node?.properties.dataEmbedOffset : node?.position?.start.offset;
      const end = wiki ? Number(start) + Number(node?.properties.dataEmbedLength) : node?.position?.end.offset;
      if (imageOffset !== undefined && typeof start === 'number' && end !== undefined && Number.isFinite(end)) {
        const from = chunk + start, to = chunk + end;
        const source = body.slice(from, to);
        if (wiki ? /^!\[\[[^\r\n[\]]+\]\]$/.test(source) : source.startsWith('![') && source.endsWith(')')) {
          return <ImageControls path={file.path} from={imageOffset + from} to={imageOffset + to}>
            <VaultImage path={file.path} alt={label} width={pixels} lazy />
          </ImageControls>;
        }
      }
      return <VaultImage path={file.path} alt={label} width={pixels} thumbWidth={pixels ? Math.min(2048, pixels * 2) : undefined} lazy />;
    };
    if (embed?.kind !== 'embed') {
      const target = markdownLinkTarget(typeof src === 'string' ? src : undefined, path);
      const local = target && resolveLink(target, files, path);
      const size = imageSize(alt, 'markdown');
      return local && local.kind === 'image' ? renderImage(local, size.alt || local.path, size.width) : <span className="embed-missing">{alt}</span>;
    }
    const file = resolveLink(embed.target, files, path);
    if (file?.kind === 'image') return renderImage(file, alt ?? embed.target, width ? Number(width) : undefined);
    if (file?.kind === 'base') return <ErrorBoundary label="This base"><Suspense fallback={null}><BaseDocument key={file.path} embedded path={file.path} from={path} defaultView={typeof node?.properties.dataBaseView === 'string' ? node.properties.dataBaseView : undefined} onOpenLink={onOpenLink} onRecover={onRecoverBase ?? bases?.onRecover} /></Suspense></ErrorBoundary>;
    return <EmbedLink target={embed.target} found={Boolean(file)} onOpen={(newTab) => onOpenLink(embed.target, path, newTab)} />;
  },
};

const MarkdownChunk = memo(function MarkdownChunk({ markdown, startOffset, firstLine }: { markdown: string; startOffset: number; firstLine: number }) {
  return (
    <div className="note-md-chunk">
      <ChunkOffsetContext.Provider value={startOffset}>
        <Markdown remarkPlugins={remarkPlugins(firstLine)} urlTransform={urlTransform} components={components}>
          {markdown}
        </Markdown>
      </ChunkOffsetContext.Provider>
    </div>
  );
});

export const NoteMarkdown = memo(function NoteMarkdown({ path, body, firstLine = 1, imageOffset, vaultRoot, files, headings, texts, scrollToHeading, onOpenLink, onChangeBase, onRecoverBase }: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const consumedJumpRef = useRef<number | undefined>(undefined);
  const ctx = useMemo(
    (): Props => ({ path, body, imageOffset, vaultRoot, files, headings, texts, scrollToHeading, onOpenLink, onChangeBase, onRecoverBase }),
    [path, body, imageOffset, vaultRoot, files, headings, texts, scrollToHeading, onOpenLink, onChangeBase, onRecoverBase],
  );
  const chunks = useMemo(() => splitMarkdownSections(body), [body]);
  const jumpChunkIndex = useMemo(() => findJumpTargetChunk(chunks, scrollToHeading, firstLine), [chunks, scrollToHeading, firstLine]);

  const [hydration, setHydration] = useState(() => ({ body, count: INITIAL_CHUNK_COUNT }));
  if (hydration.body !== body) {
    setHydration({ body, count: INITIAL_CHUNK_COUNT });
  }
  const hydratedCount = hydration.body === body ? hydration.count : INITIAL_CHUNK_COUNT;
  const totalChunks = chunks?.length ?? 0;

  // Progressively hydrate remaining section chunks off the initial paint via startTransition.
  useEffect(() => {
    if (!chunks || hydratedCount >= chunks.length) return;
    let cancelled = false;
    const schedule = typeof requestAnimationFrame === 'function'
      ? (cb: () => void) => {
        const id = requestAnimationFrame(cb);
        return () => cancelAnimationFrame(id);
      }
      : (cb: () => void) => {
        const id = setTimeout(cb, 0);
        return () => clearTimeout(id);
      };
    const cancel = schedule(() => {
      if (cancelled) return;
      startTransition(() => {
        setHydration((prev) => (prev.body === body
          ? { body, count: Math.min(chunks.length, prev.count + HYDRATE_BATCH_SIZE) }
          : prev));
      });
    });
    return () => {
      cancelled = true;
      cancel();
    };
  }, [body, chunks, hydratedCount]);

  const rendered = useMemo(() => {
    if (!chunks) {
      return <Markdown remarkPlugins={remarkPlugins(firstLine)} urlTransform={urlTransform} components={components}>{body}</Markdown>;
    }
    return chunks.map((chunk) => {
      const shouldRender = chunk.index < hydratedCount || chunk.index === jumpChunkIndex;
      if (shouldRender) {
        return <MarkdownChunk key={chunk.index} markdown={chunk.markdown} startOffset={chunk.startOffset} firstLine={firstLine + chunk.startLine} />;
      }
      return (
        <div
          key={chunk.index}
          className="note-md-chunk is-pending"
          style={{ minHeight: `${Math.max(160, chunk.lineCount * 22)}px` }}
          aria-hidden="true"
        />
      );
    });
  }, [body, chunks, hydratedCount, jumpChunkIndex, firstLine]);

  useEffect(() => {
    if (!scrollToHeading || !containerRef.current) return;
    if (consumedJumpRef.current === scrollToHeading.token) return;
    let target: HTMLElement | undefined;
    if (scrollToHeading.line !== undefined) {
      target = containerRef.current.querySelector<HTMLElement>(`[data-outline-line="${scrollToHeading.line}"]`) ?? undefined;
    } else if (scrollToHeading.blockId) {
      const wantedId = scrollToHeading.blockId.trim().toLowerCase();
      const candidates = [...containerRef.current.querySelectorAll<HTMLElement>('[data-block-id]')];
      const matches = candidates.filter((el) => (el.dataset.blockId ?? '').trim().toLowerCase() === wantedId);
      if (matches.length === 1) target = matches[0];
    } else if (scrollToHeading.heading) {
      const wantedText = scrollToHeading.heading.trim().toLowerCase();
      const wantedKey = headingLinkKey(scrollToHeading.heading);
      const elements = [...containerRef.current.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')];
      target =
        elements.find((el) => (el.textContent ?? '').trim().toLowerCase() === wantedText)
        ?? (wantedKey ? elements.find((el) => headingLinkKey(el.textContent ?? '') === wantedKey) : undefined);
    }
    if (!target) return;
    consumedJumpRef.current = scrollToHeading.token;
    target.scrollIntoView?.({ behavior: scrollToHeading.line !== undefined ? 'instant' : 'smooth', block: 'start' });
    target.classList.add('is-heading-target');
    const timer = setTimeout(() => target.classList.remove('is-heading-target'), 1600);
    return () => {
      clearTimeout(timer);
      target.classList.remove('is-heading-target');
    };
  }, [scrollToHeading, body, firstLine, hydratedCount, totalChunks]);
  const { style } = usePluginDisplay('editingToolbar');
  return <Context.Provider value={ctx}><div ref={containerRef} className="note-body" data-highlighter={style} data-from-path={path}>{rendered}</div></Context.Provider>;
});
function EmbedLink({ target, found, onOpen }: { target: string; found: boolean; onOpen: (newTab: boolean) => void }): ReactNode {
  return <a href="#" className={found ? 'wikilink' : 'wikilink is-missing'} data-wikilink={target} {...openClicks(onOpen)}>{target}</a>;
}
