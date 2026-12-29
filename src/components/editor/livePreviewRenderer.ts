import { EditorSelection, type EditorState } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { findGfmTables } from '../../lib/gfmTables';
import { highlightInk, studyTag } from '../../lib/highlights';
import { parseCalloutMarker } from '../../lib/markdown';
import { splitWikilinkAlias } from '../../lib/wikilinkSyntax';
import {
  createMermaidSvgBlobUrl,
  extractSvgLabel,
  isMermaidLanguage,
  peekCachedMermaidSvg,
  renderMermaidDiagram,
  revokeMermaidSvgBlobUrl,
} from './mermaidLoader';
import type { LivePreviewDocInput, LivePreviewLinkResolver } from './previewIndex';

export interface RelativeSpan {
  relFrom: number;
  relTo: number;
}

/**
 * Per-text-run relative UTF-16 source map keyed by DOM Text nodes.
 * Relative offsets are measured from the enclosing block's `from` offset so widgets remain
 * position-independent across edits above them, and map accurately at event time.
 */
const textRunSourceMap = new WeakMap<Text, RelativeSpan>();

export function registerTextRun(node: Text, relFrom: number, relTo: number): Text {
  textRunSourceMap.set(node, { relFrom, relTo });
  return node;
}

function appendMappedText(parent: Node, text: string, relFrom: number, relTo = relFrom + text.length): void {
  if (!text) return;
  const node = document.createTextNode(text);
  registerTextRun(node, relFrom, relTo);
  parent.appendChild(node);
}

function tagSourceSpan(el: HTMLElement, relFrom: number, relTo: number): void {
  el.dataset.srcRelFrom = String(relFrom);
  el.dataset.srcRelTo = String(relTo);
}

/** Hit-test DOM caret position inside a widget and map it to an absolute UTF-16 document offset. */
export function resolveWidgetClickOffset(
  root: HTMLElement,
  event: MouseEvent,
  blockFrom: number,
  blockTo: number,
  fallbackRel = 0,
): number {
  const clamp = (pos: number) => Math.max(blockFrom, Math.min(blockTo, pos));

  // 1. Try browser caret hit-test (standard caretPositionFromPoint, WebKit/Blink caretRangeFromPoint).
  let hitNode: Node | null = null;
  let hitOffset = 0;

  const docWithCaretPos = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  if (typeof docWithCaretPos.caretPositionFromPoint === 'function') {
    const pos = docWithCaretPos.caretPositionFromPoint(event.clientX, event.clientY);
    if (pos && root.contains(pos.offsetNode)) {
      hitNode = pos.offsetNode;
      hitOffset = pos.offset;
    }
  } else if (typeof docWithCaretPos.caretRangeFromPoint === 'function') {
    const range = docWithCaretPos.caretRangeFromPoint(event.clientX, event.clientY);
    if (range && root.contains(range.startContainer)) {
      hitNode = range.startContainer;
      hitOffset = range.startOffset;
    }
  }

  if (hitNode && hitNode.nodeType === Node.TEXT_NODE) {
    const mapped = textRunSourceMap.get(hitNode as Text);
    if (mapped) {
      const len = Math.max(0, mapped.relTo - mapped.relFrom);
      const rel = mapped.relFrom + Math.min(Math.max(0, hitOffset), len);
      return clamp(blockFrom + rel);
    }
  }

  // 2. Fallback: inspect nearest tagged element from click target (works in jsdom and on padding clicks).
  const targetEl = event.target instanceof Element
    ? event.target
    : event.target instanceof Node
      ? event.target.parentElement
      : null;

  if (targetEl && root.contains(targetEl)) {
    const tagged = targetEl.closest<HTMLElement>('[data-src-rel-from]');
    if (tagged && root.contains(tagged)) {
      const relFrom = Number(tagged.dataset.srcRelFrom);
      if (Number.isFinite(relFrom)) {
        return clamp(blockFrom + relFrom);
      }
    }
  }

  return clamp(blockFrom + fallbackRel);
}

/**
 * Focus the editor with `preventScroll` and dispatch a selection change while compensating
 * any residual vertical anchor displacement in the active scroll container (`<= 1 CSS px`).
 */
export function focusAndSelectStable(
  view: EditorView,
  anchorPos: number,
  options?: { extend?: boolean; anchorElement?: HTMLElement | null },
): void {
  const clamped = Math.max(0, Math.min(view.state.doc.length, anchorPos));
  const anchorEl = options?.anchorElement ?? null;
  const scroller = anchorEl?.closest<HTMLElement>('.main') ?? view.scrollDOM;
  const prevScrollTop = scroller?.scrollTop ?? 0;
  const prevRectTop = anchorEl && typeof anchorEl.getBoundingClientRect === 'function'
    ? anchorEl.getBoundingClientRect().top
    : undefined;

  const sel = options?.extend
    ? EditorSelection.single(view.state.selection.main.anchor, clamped)
    : EditorSelection.single(clamped);

  if (typeof view.contentDOM.focus === 'function') {
    view.contentDOM.focus({ preventScroll: true });
  }
  view.dispatch({
    selection: sel,
    userEvent: 'select.pointer',
  });

  if (!scroller || prevRectTop === undefined) return;
  view.requestMeasure({
    read() {
      const coords = view.coordsAtPos(clamped);
      if (!coords) return null;
      return { delta: coords.top - prevRectTop };
    },
    write(measured) {
      if (!measured || Math.abs(measured.delta) <= 1) return;
      const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const desired = Math.max(0, Math.min(maxScroll, prevScrollTop + measured.delta));
      if (Math.abs(scroller.scrollTop - desired) > 0.5) {
        scroller.scrollTop = desired;
      }
    },
  });
}

const SAFE_LINK_SCHEME = /^(?:https?:|mailto:)/i;

export interface InlineRenderContext {
  state: EditorState;
  resolveLink?: LivePreviewLinkResolver;
  currentDoc: LivePreviewDocInput;
  linkReferences?: ReadonlySet<string>;
}

const INLINE_PATTERN =
  '(`[^`\\n]+`|\\[\\[[^\\]\\n]+\\]\\]|\\[[^\\]\\n]+\\]\\([^)\\s\\n]+\\)|\\*\\*\\*[^*\\n]+\\*\\*\\*|\\*\\*[^*\\n]+\\*\\*|__[^_\\n]+__|~~[^~\\n]+~~|==[^=\\n]+==|\\*[^*\\n]+\\*|_[^_\\n]+_|<[^>]+>|\\\\([\\\\`*_{}[\\]()#+\\-.!|>~]))';

/**
 * Safely render inline Markdown into `parent` using DOM nodes only (zero `innerHTML`),
 * attaching relative UTF-16 source spans so clicks map back to exact raw source positions.
 */
export function renderInlineMapped(
  parent: HTMLElement,
  text: string,
  baseRel: number,
  ctx?: InlineRenderContext,
): void {
  const stack: { el: HTMLElement; closeTag: string }[] = [];
  const currentParent = () => stack.at(-1)?.el ?? parent;

  // Use a fresh RegExp per call so nested recursive spans never clobber outer `lastIndex`.
  const re = new RegExp(INLINE_PATTERN, 'g');
  let cursor = 0;
  let match: RegExpExecArray | null;

  while ((match = re.exec(text)) !== null) {
    if (match.index > cursor) {
      appendMappedText(currentParent(), text.slice(cursor, match.index), baseRel + cursor, baseRel + match.index);
    }
    const token = match[0];
    const tokenStart = baseRel + match.index;
    const tokenEnd = tokenStart + token.length;

    if (match[2] !== undefined) {
      // Backslash escape (`\*`, `\[`, etc.)
      appendMappedText(currentParent(), match[2], tokenStart + 1, tokenEnd);
    } else if (token.startsWith('<') && token.endsWith('>')) {
      const parsed = studyTag(token);
      if (parsed?.open && parsed.element) {
        const el = document.createElement(parsed.element);
        el.className = parsed.element === 'mark' ? 'cm-note-highlight' : 'cm-note-study';
        if (parsed.color) {
          if (parsed.element === 'mark') {
            el.style.backgroundColor = parsed.color;
            el.style.color = highlightInk(parsed.color);
          } else {
            el.style.color = parsed.color;
          }
        }
        tagSourceSpan(el, tokenStart, tokenEnd);
        currentParent().appendChild(el);
        stack.push({ el, closeTag: parsed.open });
      } else if (parsed?.close && stack.at(-1)?.closeTag === parsed.close) {
        stack.pop();
      } else {
        appendMappedText(currentParent(), token, tokenStart, tokenEnd);
      }
    } else if (token.startsWith('`') && token.endsWith('`')) {
      const code = document.createElement('code');
      code.className = 'cm-inline-code-pill';
      tagSourceSpan(code, tokenStart, tokenEnd);
      appendMappedText(code, token.slice(1, -1), tokenStart + 1, tokenEnd - 1);
      currentParent().appendChild(code);
    } else if (token.startsWith('[[') && token.endsWith(']]')) {
      const rawInner = token.slice(2, -2);
      const split = splitWikilinkAlias(rawInner);
      const destination = split.rawDestination;
      const info = ctx?.resolveLink?.(destination, ctx.currentDoc);
      const span = document.createElement('span');
      const classes = ['cm-note-link'];
      if (info && !info.noteExists) classes.push('cm-note-link-missing');
      else if (info?.missingHeading || info?.missingBlock || info?.duplicateBlock) {
        classes.push('cm-note-link-missing-heading');
      }
      span.className = classes.join(' ');
      span.dataset.wikilink = destination;
      span.title = info?.blockExcerpt ? `${info.blockExcerpt} · ⌘-click to open` : `⌘-click to open ${destination}`;
      tagSourceSpan(span, tokenStart, tokenEnd);

      let label: string;
      let labelRelFrom = tokenStart + 2;
      let labelRelTo = tokenEnd - 2;
      if (split.hasAliasSeparator && split.alias) {
        label = split.alias;
        labelRelFrom = tokenStart + 2 + split.sepTo;
        labelRelTo = tokenEnd - 2;
      } else if (info?.fragmentKind === 'block' && info.blockId) {
        label = info.isSameNote ? `^${info.blockId}` : `${info.target ?? destination} › ^${info.blockId}`;
      } else if (info?.heading) {
        label = info.isSameNote ? info.heading : `${info.target ?? destination} › ${info.heading}`;
      } else if (destination.includes('#')) {
        const idx = destination.lastIndexOf('#');
        const left = destination.slice(0, idx).trim();
        const right = destination.slice(idx + 1).trim();
        label = left ? `${left} › ${right}` : right;
      } else {
        label = destination;
      }
      appendMappedText(span, label, labelRelFrom, labelRelTo);
      currentParent().appendChild(span);
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]\n]+)\]\(([^)\s\n]+)\)$/.exec(token);
      if (linkMatch && SAFE_LINK_SCHEME.test(linkMatch[2]!)) {
        const a = document.createElement('a');
        a.className = 'cm-external-link';
        a.href = linkMatch[2]!;
        a.rel = 'noopener noreferrer';
        a.title = linkMatch[2]!;
        tagSourceSpan(a, tokenStart, tokenEnd);
        appendMappedText(a, linkMatch[1]!, tokenStart + 1, tokenStart + 1 + linkMatch[1]!.length);
        currentParent().appendChild(a);
      } else {
        appendMappedText(currentParent(), token, tokenStart, tokenEnd);
      }
    } else if (token.startsWith('***') && token.endsWith('***')) {
      const strong = document.createElement('strong');
      const em = document.createElement('em');
      tagSourceSpan(strong, tokenStart, tokenEnd);
      appendMappedText(em, token.slice(3, -3), tokenStart + 3, tokenEnd - 3);
      strong.appendChild(em);
      currentParent().appendChild(strong);
    } else if ((token.startsWith('**') && token.endsWith('**')) || (token.startsWith('__') && token.endsWith('__'))) {
      const strong = document.createElement('strong');
      tagSourceSpan(strong, tokenStart, tokenEnd);
      renderInlineMapped(strong, token.slice(2, -2), tokenStart + 2, ctx);
      currentParent().appendChild(strong);
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      const del = document.createElement('del');
      tagSourceSpan(del, tokenStart, tokenEnd);
      renderInlineMapped(del, token.slice(2, -2), tokenStart + 2, ctx);
      currentParent().appendChild(del);
    } else if (token.startsWith('==') && token.endsWith('==')) {
      const mark = document.createElement('mark');
      mark.className = 'cm-note-highlight';
      tagSourceSpan(mark, tokenStart, tokenEnd);
      renderInlineMapped(mark, token.slice(2, -2), tokenStart + 2, ctx);
      currentParent().appendChild(mark);
    } else if ((token.startsWith('*') && token.endsWith('*')) || (token.startsWith('_') && token.endsWith('_'))) {
      const em = document.createElement('em');
      tagSourceSpan(em, tokenStart, tokenEnd);
      renderInlineMapped(em, token.slice(1, -1), tokenStart + 1, ctx);
      currentParent().appendChild(em);
    } else {
      appendMappedText(currentParent(), token, tokenStart, tokenEnd);
    }

    cursor = match.index + token.length;
  }

  if (cursor < text.length) {
    appendMappedText(currentParent(), text.slice(cursor), baseRel + cursor, baseRel + text.length);
  }
}

interface StrippedLine {
  text: string;
  /** Offset of `text[0]` relative to the outer callout's `from`. */
  contentRel: number;
  /** Offset of the raw line start relative to the outer callout's `from`. */
  rawLineRel: number;
}

/** Strip one leading blockquote prefix (`[ ]{0,3}>[ ]?`) from each line while retaining exact relative source offsets. */
function stripQuoteLevel(lines: readonly StrippedLine[]): StrippedLine[] {
  return lines.map((line) => {
    const m = /^[ ]{0,3}>[ ]?/.exec(line.text);
    if (!m) return line;
    const cut = m[0].length;
    return {
      text: line.text.slice(cut),
      contentRel: line.contentRel + cut,
      rawLineRel: line.rawLineRel,
    };
  });
}

function splitRawLinesWithRel(rawSource: string): StrippedLine[] {
  const lines: StrippedLine[] = [];
  let offset = 0;
  for (const part of rawSource.split('\n')) {
    lines.push({ text: part, contentRel: offset, rawLineRel: offset });
    offset += part.length + 1;
  }
  return lines;
}

export interface RenderedCalloutCleanup {
  cancel(): void;
}

/**
 * Render an Obsidian callout card matching Reading mode (`styles.css:618-637`):
 * neutral `--surface`, 1px `--border`, 12px uppercase title, expanded by default,
 * with nested children (paragraphs, lists, quotes, callouts, tables, code, Mermaid) rendered safely.
 */
export function renderCalloutCard(
  rawSource: string,
  ctx: InlineRenderContext | undefined,
  cleanups: (() => void)[],
): HTMLElement {
  const rawLines = splitRawLinesWithRel(rawSource);
  return renderCalloutFromLines(rawLines, ctx, cleanups, 0);
}

function renderCalloutFromLines(
  rawLines: readonly StrippedLine[],
  ctx: InlineRenderContext | undefined,
  cleanups: (() => void)[],
  depth: number,
): HTMLElement {
  const innerLines = stripQuoteLevel(rawLines);
  const first = innerLines[0] ?? { text: '', contentRel: 0, rawLineRel: 0 };
  const parsed = parseCalloutMarker(first.text);
  const type = parsed?.type ?? 'note';
  const markerLen = parsed?.matchLength ?? 0;
  const customTitle = first.text.slice(markerLen);
  const titleRel = first.contentRel + markerLen;

  const card = document.createElement('div');
  card.className = 'callout cm-callout-card';
  card.dataset.callout = type;
  card.dataset.testid = 'live-callout';
  tagSourceSpan(card, first.contentRel, first.contentRel + first.text.length);

  const titleEl = document.createElement('div');
  titleEl.className = 'callout-title cm-callout-title';
  if (customTitle.trim().length > 0) {
    tagSourceSpan(titleEl, titleRel, titleRel + customTitle.length);
    renderInlineMapped(titleEl, customTitle, titleRel, ctx);
  } else {
    // Synthetic default title maps back to the `[!type]` marker start.
    const defaultLabel = type.length > 0 ? type[0]!.toUpperCase() + type.slice(1) : 'Note';
    tagSourceSpan(titleEl, first.contentRel, first.contentRel + markerLen);
    appendMappedText(titleEl, defaultLabel, first.contentRel, first.contentRel);
  }
  card.appendChild(titleEl);

  const bodyLines = innerLines.slice(1);
  if (bodyLines.some((l) => l.text.trim().length > 0)) {
    const bodyEl = document.createElement('div');
    bodyEl.className = 'cm-callout-body';
    renderBlocksInto(bodyEl, bodyLines, ctx, cleanups, depth + 1);
    if (bodyEl.childNodes.length > 0) {
      card.appendChild(bodyEl);
    }
  }

  return card;
}

function renderNestedMermaid(source: string, relFrom: number, relTo: number, cleanups: (() => void)[]): HTMLElement {
  const card = document.createElement('div');
  card.className = 'mermaid-card cm-callout-mermaid';
  tagSourceSpan(card, relFrom, relTo);
  const stage = document.createElement('div');
  stage.className = 'mermaid-stage';
  card.appendChild(stage);

  let active = true;
  let blobUrl: string | undefined;

  const mountSvg = (svg: string) => {
    const nextUrl = createMermaidSvgBlobUrl(svg);
    const prevUrl = blobUrl;
    blobUrl = nextUrl;
    revokeMermaidSvgBlobUrl(prevUrl);
    stage.replaceChildren();
    const img = document.createElement('img');
    img.src = nextUrl;
    img.alt = extractSvgLabel(svg);
    img.className = 'mermaid-svg-img';
    img.draggable = false;
    stage.appendChild(img);
  };

  const cached = peekCachedMermaidSvg(source);
  if (cached !== undefined) {
    mountSvg(cached);
  } else {
    const loading = document.createElement('p');
    loading.className = 'mermaid-loading';
    loading.textContent = 'Rendering diagram…';
    stage.appendChild(loading);
    void renderMermaidDiagram(source).then(
      ({ svg }) => {
        if (active) mountSvg(svg);
      },
      () => {
        if (!active) return;
        stage.replaceChildren();
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.textContent = source;
        pre.appendChild(code);
        stage.appendChild(pre);
      },
    );
  }

  cleanups.push(() => {
    active = false;
    revokeMermaidSvgBlobUrl(blobUrl);
    blobUrl = undefined;
  });

  return card;
}

function renderBlocksInto(
  container: HTMLElement,
  lines: readonly StrippedLine[],
  ctx: InlineRenderContext | undefined,
  cleanups: (() => void)[],
  depth: number,
): void {
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.text.trim().length === 0) {
      i += 1;
      continue;
    }

    // 1. Nested fenced code block (including Mermaid)
    const fenceOpen = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/.exec(line.text);
    if (fenceOpen) {
      const marker = fenceOpen[1]!;
      const fenceChar = marker[0]!;
      const fenceLen = marker.length;
      const lang = (fenceOpen[2] ?? '').trim();
      const codeLines: StrippedLine[] = [];
      let j = i + 1;
      while (j < lines.length) {
        const closeMatch = /^[ ]{0,3}(`+|~+)[ \t]*$/.exec(lines[j]!.text);
        if (closeMatch && closeMatch[1]![0] === fenceChar && closeMatch[1]!.length >= fenceLen) {
          j += 1;
          break;
        }
        codeLines.push(lines[j]!);
        j += 1;
      }
      const codeSource = codeLines.map((l) => l.text).join('\n');
      const codeStartRel = codeLines[0]?.contentRel ?? line.contentRel;
      const lastLine = lines[Math.min(j - 1, lines.length - 1)]!;
      const blockEndRel = lastLine.contentRel + lastLine.text.length;

      if (lang && isMermaidLanguage(lang)) {
        container.appendChild(renderNestedMermaid(codeSource, codeStartRel, blockEndRel, cleanups));
      } else {
        const pre = document.createElement('pre');
        pre.className = 'cm-callout-pre';
        tagSourceSpan(pre, codeStartRel, blockEndRel);
        const code = document.createElement('code');
        codeLines.forEach((cl, idx) => {
          if (idx > 0) code.appendChild(document.createTextNode('\n'));
          appendMappedText(code, cl.text, cl.contentRel, cl.contentRel + cl.text.length);
        });
        pre.appendChild(code);
        container.appendChild(pre);
      }
      i = j;
      continue;
    }

    // 2. Nested blockquote or nested callout
    if (/^[ ]{0,3}>/.test(line.text) && depth < 6) {
      const quoteLines: StrippedLine[] = [];
      let j = i;
      while (j < lines.length && /^[ ]{0,3}>/.test(lines[j]!.text)) {
        quoteLines.push(lines[j]!);
        j += 1;
      }
      const stripped = stripQuoteLevel(quoteLines);
      if (stripped[0] && parseCalloutMarker(stripped[0].text)) {
        container.appendChild(renderCalloutFromLines(quoteLines, ctx, cleanups, depth + 1));
      } else {
        const bq = document.createElement('blockquote');
        bq.className = 'cm-callout-quote';
        tagSourceSpan(bq, quoteLines[0]!.contentRel, quoteLines.at(-1)!.contentRel + quoteLines.at(-1)!.text.length);
        renderBlocksInto(bq, stripped, ctx, cleanups, depth + 1);
        container.appendChild(bq);
      }
      i = j;
      continue;
    }

    // 3. Nested horizontal rule
    if (/^[ ]{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line.text)) {
      const hr = document.createElement('hr');
      hr.className = 'cm-callout-hr';
      tagSourceSpan(hr, line.contentRel, line.contentRel + line.text.length);
      container.appendChild(hr);
      i += 1;
      continue;
    }

    // 4. Nested ATX heading
    const headingMatch = /^[ ]{0,3}(#{1,6})[ \t]+(.*)$/.exec(line.text);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const h = document.createElement(`h${level}`);
      const contentStart = line.contentRel + line.text.length - headingMatch[2]!.length;
      tagSourceSpan(h, line.contentRel, line.contentRel + line.text.length);
      renderInlineMapped(h, headingMatch[2]!, contentStart, ctx);
      container.appendChild(h);
      i += 1;
      continue;
    }

    // 5. Nested GFM table (using shared findGfmTables on remaining block slice)
    if (i + 1 < lines.length && line.text.includes('|')) {
      const sliceText = lines.slice(i).map((l) => l.text).join('\n');
      const found = findGfmTables(sliceText, { allowFrontmatter: false });
      const firstTable = found[0];
      if (firstTable && firstTable.startLine === 0) {
        const tableEl = document.createElement('table');
        tableEl.className = 'cm-callout-table';
        const lastTblLine = lines[i + firstTable.endLine]!;
        tagSourceSpan(tableEl, line.contentRel, lastTblLine.contentRel + lastTblLine.text.length);

        const thead = document.createElement('thead');
        const headTr = document.createElement('tr');
        firstTable.headers.forEach((cell, colIdx) => {
          const th = document.createElement('th');
          const align = firstTable.alignments[colIdx];
          if (align) th.style.textAlign = align;
          renderInlineMapped(th, cell, line.contentRel, ctx);
          headTr.appendChild(th);
        });
        thead.appendChild(headTr);
        tableEl.appendChild(thead);

        if (firstTable.rows.length > 0) {
          const tbody = document.createElement('tbody');
          firstTable.rows.forEach((row, rowIdx) => {
            const tr = document.createElement('tr');
            const rowLine = lines[i + 2 + rowIdx] ?? line;
            row.forEach((cell, colIdx) => {
              const td = document.createElement('td');
              const align = firstTable.alignments[colIdx];
              if (align) td.style.textAlign = align;
              renderInlineMapped(td, cell, rowLine.contentRel, ctx);
              tr.appendChild(td);
            });
            tbody.appendChild(tr);
          });
          tableEl.appendChild(tbody);
        }

        container.appendChild(tableEl);
        i += firstTable.endLine + 1;
        continue;
      }
    }

    // 6. Nested unordered or ordered list
    const ulMatch = /^[ ]{0,3}[-*+][ \t]+(.*)$/.exec(line.text);
    const olMatch = /^[ ]{0,3}(\d+)[.)][ \t]+(.*)$/.exec(line.text);
    if (ulMatch || olMatch) {
      const ordered = Boolean(olMatch);
      const listEl = document.createElement(ordered ? 'ol' : 'ul');
      if (ordered && olMatch![1] && olMatch![1] !== '1') {
        listEl.setAttribute('start', olMatch![1]);
      }
      let j = i;
      while (j < lines.length) {
        const cur = lines[j]!;
        const m = ordered
          ? /^[ ]{0,3}\d+[.)][ \t]+(.*)$/.exec(cur.text)
          : /^[ ]{0,3}[-*+][ \t]+(.*)$/.exec(cur.text);
        if (!m) break;
        const li = document.createElement('li');
        const itemText = m[1]!;
        const itemRel = cur.contentRel + cur.text.length - itemText.length;
        tagSourceSpan(li, cur.contentRel, cur.contentRel + cur.text.length);

        const taskMatch = /^\[([ xX])\][ \t]+(.*)$/.exec(itemText);
        if (taskMatch) {
          li.className = 'task-list-item';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = taskMatch[1] !== ' ';
          cb.disabled = true;
          cb.tabIndex = -1;
          li.appendChild(cb);
          const taskText = taskMatch[2]!;
          renderInlineMapped(li, taskText, itemRel + itemText.length - taskText.length, ctx);
        } else {
          renderInlineMapped(li, itemText, itemRel, ctx);
        }
        listEl.appendChild(li);
        j += 1;
      }
      container.appendChild(listEl);
      i = j;
      continue;
    }

    // 7. Ordinary paragraph
    const paraLines: StrippedLine[] = [];
    let j = i;
    while (j < lines.length) {
      const cur = lines[j]!;
      if (
        cur.text.trim().length === 0 ||
        /^[ ]{0,3}(?:>|#{1,6}[ \t]|`{3,}|~{3,}|[-*+][ \t]|\d+[.)][ \t])/.test(cur.text) ||
        /^[ ]{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(cur.text)
      ) {
        break;
      }
      paraLines.push(cur);
      j += 1;
    }
    if (paraLines.length === 0) {
      paraLines.push(line);
      j = i + 1;
    }
    const p = document.createElement('p');
    tagSourceSpan(p, paraLines[0]!.contentRel, paraLines.at(-1)!.contentRel + paraLines.at(-1)!.text.length);
    paraLines.forEach((pl, idx) => {
      if (idx > 0) p.appendChild(document.createElement('br'));
      renderInlineMapped(p, pl.text, pl.contentRel, ctx);
    });
    container.appendChild(p);
    i = j;
  }
}

/**
 * Render a generic fenced or indented code block card matching Reading mode `pre/code`
 * (`styles.css:548-563`) using text nodes only (zero `innerHTML`) with per-line relative
 * UTF-16 source mapping so clicks land at the exact clicked line and column inside code.
 */
export function renderCodeBlockCard(rawSource: string, fenced: boolean): HTMLElement {
  const pre = document.createElement('pre');
  pre.className = 'cm-code-card';
  pre.dataset.testid = 'live-code-block';

  const code = document.createElement('code');
  const rawLines = rawSource.split('\n');

  let startIdx = 0;
  let endIdx = rawLines.length;
  let offset = 0;
  const lineStarts: number[] = [];
  for (const line of rawLines) {
    lineStarts.push(offset);
    offset += line.length + 1;
  }

  if (fenced && rawLines.length >= 1) {
    // Skip opening fence line (e.g. ```ts) and closing fence line (``` or ~~~) if present.
    const openMatch = /^[ ]{0,3}(`{3,}|~{3,})/.exec(rawLines[0]!);
    if (openMatch) {
      startIdx = 1;
      const fenceChar = openMatch[1]![0]!;
      const fenceLen = openMatch[1]!.length;
      if (rawLines.length >= 2) {
        const lastLine = rawLines[rawLines.length - 1]!;
        const closeMatch = /^[ ]{0,3}(`+|~+)[ \t]*$/.exec(lastLine);
        if (closeMatch && closeMatch[1]![0] === fenceChar && closeMatch[1]!.length >= fenceLen) {
          endIdx = rawLines.length - 1;
        }
      }
    }
  }

  const firstCodeRel = lineStarts[startIdx] ?? 0;
  tagSourceSpan(pre, firstCodeRel, rawSource.length);

  if (startIdx >= endIdx) {
    // Empty code block: preserve one clickable empty line mapped to inner code start.
    const lineSpan = document.createElement('span');
    lineSpan.className = 'cm-code-line';
    tagSourceSpan(lineSpan, firstCodeRel, firstCodeRel);
    appendMappedText(lineSpan, '\u00A0', firstCodeRel, firstCodeRel);
    code.appendChild(lineSpan);
  } else {
    for (let i = startIdx; i < endIdx; i += 1) {
      if (i > startIdx) {
        code.appendChild(document.createTextNode('\n'));
      }
      const rawLine = rawLines[i]!;
      const rawStart = lineStarts[i]!;
      let displayText = rawLine;
      let relFrom = rawStart;
      if (!fenced) {
        // Indented code block: strip up to 4 leading spaces or 1 tab for display while keeping exact UTF-16 offset.
        const indentMatch = /^(?: {1,4}|\t)/.exec(rawLine);
        if (indentMatch) {
          displayText = rawLine.slice(indentMatch[0].length);
          relFrom = rawStart + indentMatch[0].length;
        }
      }
      const lineSpan = document.createElement('span');
      lineSpan.className = 'cm-code-line';
      tagSourceSpan(lineSpan, relFrom, relFrom + displayText.length);
      if (displayText.length > 0) {
        appendMappedText(lineSpan, displayText, relFrom, relFrom + displayText.length);
      } else {
        appendMappedText(lineSpan, '\u00A0', relFrom, relFrom);
      }
      code.appendChild(lineSpan);
    }
  }

  pre.appendChild(code);
  return pre;
}
