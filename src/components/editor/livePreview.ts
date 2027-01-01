import { stripTerminalBlockId } from '../../lib/blockLinks';
import { markdownLinkTarget } from '../../lib/links';
import { splitWikilinkAlias } from '../../lib/wikilinkSyntax';
import { syntaxTree } from '@codemirror/language';
import { StateField, type EditorState, type Extension, type Range } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, WidgetType, type ViewUpdate } from '@codemirror/view';
import { highlightInk, studyTag } from '../../lib/highlights';
import {
  createMermaidSvgBlobUrl,
  extractSvgLabel,
  peekCachedMermaidSvg,
  renderMermaidDiagram,
  revokeMermaidSvgBlobUrl,
} from './mermaidLoader';
import './mermaidBlock.css';
import './livePreview.css';
import { tablePreviewField } from './liveTables';
import { focusAndSelectStable } from './livePreviewRenderer';
import {
  HorizontalRuleWidget,
  imeComposingField,
  previewEvents,
  richBlockField,
  richBlockRefreshEffect,
} from './richBlocks';
import {
  computeActiveBlocks,
  findOverlappingBlockRange,
  initialCaretUntouchedField,
  isPosInSpans,
  isRangeActive,
  isResolvedLinkNode,
  livePreviewRefreshEffect,
  mergeSpans,
  normalizeLinkRefLabel,
  noteMarkdown,
  overlapsAnySpan,
  previewConfigFacet,
  previewIndexField,
  type LivePreviewAssetInfo,
  type LivePreviewAssetResolver,
  type LivePreviewConfig,
  type LivePreviewDocumentMode,
  type LivePreviewLinkInfo,
  type LivePreviewLinkResolver,
  type MermaidBlock,
  type OwnedBlock,
  type Span,
} from './previewIndex';

export { livePreviewRefreshEffect, noteMarkdown, previewConfigFacet, previewIndexField };
export type {
  LivePreviewAssetInfo,
  LivePreviewAssetResolver,
  LivePreviewConfig,
  LivePreviewDocumentMode,
  LivePreviewLinkInfo,
  LivePreviewLinkResolver,
};

class HeadingSeparatorWidget extends WidgetType {
  toDOM() {
    const span = document.createElement('span');
    span.className = 'cm-note-link-sep';
    span.textContent = ' › ';
    return span;
  }
  ignoreEvent() { return false; }
}

const headingSeparator = new HeadingSeparatorWidget();

class BulletMarkerWidget extends WidgetType {
  toDOM() {
    const span = document.createElement('span');
    span.className = 'cm-lp-bullet';
    span.setAttribute('aria-hidden', 'true');
    span.textContent = '•';
    return span;
  }
  override eq() { return true; }
  override ignoreEvent() { return false; }
}

const bulletMarkerWidget = new BulletMarkerWidget();

class OrderedMarkerWidget extends WidgetType {
  readonly label: string;
  constructor(label: string) {
    super();
    this.label = label;
  }
  toDOM() {
    const span = document.createElement('span');
    span.className = 'cm-lp-ol-num';
    span.setAttribute('aria-hidden', 'true');
    span.textContent = this.label;
    return span;
  }
  override eq(other: OrderedMarkerWidget) { return this.label === other.label; }
  override ignoreEvent() { return false; }
}

function isTaskToggleAllowed(state: EditorState): boolean {
  if (state.readOnly || !state.facet(EditorView.editable)) return false;
  if (state.facet(previewConfigFacet).passive) return false;
  return true;
}

/**
 * Validate the current `TaskMarker` at event time and toggle ONLY its middle character
 * (` ` <-> `x`, `X` -> ` `) in one isolated undoable CodeMirror transaction.
 */
function toggleTaskCheckboxAtDom(view: EditorView, checkbox: HTMLInputElement): boolean {
  if (!isTaskToggleAllowed(view.state)) return false;
  if (!checkbox.isConnected || !view.dom.contains(checkbox)) return false;

  let domPos: number;
  try {
    domPos = view.posAtDOM(checkbox);
  } catch {
    return false;
  }

  const state = view.state;
  const line = state.doc.lineAt(Math.max(0, Math.min(domPos, state.doc.length)));
  // Locate the TaskMarker node on this line in the live syntax tree.
  const index = state.field(previewIndexField, false);
  const tree = index?.bodyTree ?? syntaxTree(state);
  const treeOffset = index?.bodyTree ? index.bodyTreeOffset : 0;

  let markerFrom = -1;
  let markerTo = -1;
  const iterFrom = Math.max(0, line.from - treeOffset);
  const iterTo = Math.min(tree.length, Math.max(0, line.to - treeOffset));
  if (iterTo > iterFrom) {
    tree.iterate({
      from: iterFrom,
      to: iterTo,
      enter(node) {
        if (node.name === 'TaskMarker') {
          markerFrom = node.from + treeOffset;
          markerTo = node.to + treeOffset;
          return false;
        }
      },
    });
  }

  if (markerFrom < 0 || markerTo - markerFrom !== 3) return false;
  const raw = state.sliceDoc(markerFrom, markerTo);
  if (raw !== '[ ]' && raw !== '[x]' && raw !== '[X]') return false;

  const nextChar = raw[1] === ' ' ? 'x' : ' ';
  view.dispatch({
    changes: { from: markerFrom + 1, to: markerFrom + 2, insert: nextChar },
    userEvent: 'input.task',
  });
  return true;
}

class TaskCheckboxWidget extends WidgetType {
  readonly checked: boolean;
  readonly disabled: boolean;

  constructor(checked: boolean, disabled: boolean) {
    super();
    this.checked = checked;
    this.disabled = disabled;
  }

  override eq(other: TaskCheckboxWidget): boolean {
    return this.checked === other.checked && this.disabled === other.disabled;
  }

  override toDOM(view: EditorView): HTMLElement {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'cm-lp-task-checkbox';
    input.dataset.testid = 'live-task-checkbox';
    input.checked = this.checked;
    input.disabled = this.disabled;
    input.setAttribute('aria-label', this.checked ? 'Mark task incomplete' : 'Mark task complete');

    // Prevent CodeMirror from moving the caret onto the task line on mousedown.
    input.addEventListener('mousedown', (event) => {
      if (this.disabled || !isTaskToggleAllowed(view.state)) {
        event.preventDefault();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    });

    input.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (this.disabled) return;
      toggleTaskCheckboxAtDom(view, input);
    });

    input.addEventListener('keydown', (event) => {
      if (event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      if (this.disabled) return;
      toggleTaskCheckboxAtDom(view, input);
    });

    return input;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

class FootnoteRefWidget extends WidgetType {
  readonly ordinal: number;
  readonly id: string;

  constructor(ordinal: number, id: string) {
    super();
    this.ordinal = ordinal;
    this.id = id;
  }

  override eq(other: FootnoteRefWidget): boolean {
    return this.ordinal === other.ordinal && this.id === other.id;
  }

  override toDOM(): HTMLElement {
    const sup = document.createElement('sup');
    sup.className = 'cm-lp-footnote-ref';
    sup.dataset.footnoteId = this.id;
    sup.title = `Footnote ${this.id}`;
    sup.textContent = String(this.ordinal);
    return sup;
  }

  override ignoreEvent(): boolean {
    return false;
  }
}

/** A matched wrapper decorates the editable source range. Incomplete tags stay visible. */
function decorateStudyTags(state: EditorState, tags: Span[], marks: Range<Decoration>[]) {
  const openings: { delimiter: Span; format: NonNullable<ReturnType<typeof studyTag>> }[] = [];
  for (const delimiter of tags) {
    const format = studyTag(state.sliceDoc(delimiter.from, delimiter.to));
    if (format?.open) {
      openings.push({ delimiter, format });
      continue;
    }
    const opening = openings.at(-1);
    if (!opening || !format?.close || opening.format.open !== format.close) continue;
    openings.pop();
    const from = opening.delimiter.to, to = delimiter.from;
    const { element, color } = opening.format;
    if (!element) continue;
    if (from < to) {
      const style = color && (element === 'mark' ? `--mark-color:${color};background-color:${color};color:${highlightInk(color)}` : `color:${color}`);
      marks.push(Decoration.mark({
        tagName: element,
        class: element === 'mark' ? 'cm-note-highlight' : 'cm-note-study',
        ...(style ? { attributes: { style } } : {}),
      }).range(from, to));
    }

    for (const tag of [opening.delimiter, delimiter]) {
      const inside = state.selection.ranges.some(({ head }) => head > tag.from && head < tag.to);
      if (inside) continue;
      // View plugins may hide inline text, but line breaks belong to CodeMirror's layout.
      for (let at = tag.from; at < tag.to;) {
        const end = Math.min(tag.to, state.doc.lineAt(at).to);
        if (end > at) marks.push(Decoration.replace({}).range(at, end));
        at = end + 1;
      }
    }
  }
}

function preview(
  view: EditorView,
  resolveLink?: LivePreviewLinkResolver,
  fromPath?: string,
  suppressTitle = false,
) {
  const marks: Range<Decoration>[] = [];
  const { state } = view;
  const index = state.field(previewIndexField);
  const tree = index.bodyTree ?? syntaxTree(state);
  const treeOffset = index.bodyTree ? index.bodyTreeOffset : 0;
  const edited = (from: number, to: number) => isRangeActive(state, from, to);
  const hide = (from: number, to: number) => { if (from < to) marks.push(Decoration.replace({}).range(from, to)); };
  let docText: string | undefined;
  const currentDoc = () => (docText ??= state.doc.toString());

  // The ownership index is sorted. Query only the selection and rendered
  // nodes instead of allocating a copy of every callout on every keypress.
  const activeCalloutSpans = computeActiveBlocks(state, index, (kind) => kind === 'callout').spans;
  const overlapsCallout = (from: number, to: number) => {
    if (from >= to) return false;
    const { start, end } = findOverlappingBlockRange(index.blocks, from, to);
    for (let i = start; i < end; i++) {
      const block = index.blocks[i]!;
      if (block.kind === 'callout' && block.to > from && block.from < to) return true;
    }
    return false;
  };
  const suppressed = (from: number, to: number) =>
    overlapsAnySpan(from, to, activeCalloutSpans);

  // Track decorated lines so each line gets at most one heading / quote / list line decoration.
  const decoratedHeadingLines = new Set<number>();
  const decoratedQuoteLines = new Set<number>();
  const decoratedListLines = new Set<number>();

  // Replace genuine HorizontalRule nodes visible in the viewport (never Setext headings or YAML).
  const placedRules = new Set<number>();
  for (const bounds of view.visibleRanges) {
    const { start, end } = findOverlappingBlockRange(index.blocks, bounds.from, bounds.to);
    for (let i = start; i < end; i++) {
      const block = index.blocks[i]!;
      if (block.kind !== 'horizontalRule') continue;
      if (placedRules.has(block.from)) continue;
      if (edited(block.from, block.to)) continue;
      placedRules.add(block.from);
      marks.push(
        Decoration.replace({
          widget: new HorizontalRuleWidget(state.sliceDoc(block.from, block.to)),
        }).range(block.from, block.to),
      );
    }
  }

  // Inspect complete phrasing parents so both tags can be paired even at a viewport edge.
  // Only parsed HTMLTag children participate. Code, escapes and raw HTML blocks stay literal.
  const visited = new Set<string>();
  for (const bounds of view.visibleRanges) {
    const iterFrom = Math.max(0, bounds.from - treeOffset);
    const iterTo = Math.max(0, bounds.to - treeOffset);
    if (iterTo <= iterFrom && bounds.to < treeOffset) continue;
    tree.iterate({ from: iterFrom, to: Math.min(tree.length, iterTo), enter(node) {
      const from = node.from + treeOffset;
      const to = node.to + treeOffset;
      const { name } = node;
      if (overlapsAnySpan(from, to, index.excludedRanges)) {
        if (isPosInSpans(from, index.excludedRanges) && isPosInSpans(Math.max(from, to - 1), index.excludedRanges)) {
          return false;
        }
      }
      if (suppressed(from, to)) {
        // Inside an active callout: skip all descendant replacements and dimming.
        if (isPosInSpans(from, activeCalloutSpans) && isPosInSpans(Math.max(from, to - 1), activeCalloutSpans)) {
          return false;
        }
      }

      // 1. ATX headings (H1-H6) and Setext headings (H1-H2) typography matching Reading mode (26/21/18/16.5px).
      if (name.startsWith('ATXHeading')) {
        const level = Number(name.slice('ATXHeading'.length));
        if (level >= 1 && level <= 6) {
          const line = state.doc.lineAt(from);
          if (!decoratedHeadingLines.has(line.number)) {
            decoratedHeadingLines.add(line.number);
            marks.push(Decoration.line({ class: `cm-lp-heading cm-lp-h${level}` }).range(line.from));
          }
        }
      } else if (name === 'SetextHeading1' || name === 'SetextHeading2') {
        const level = name === 'SetextHeading1' ? 1 : 2;
        const headerMark = node.node.getChild('HeaderMark');
        const underlineFrom = headerMark ? headerMark.from + treeOffset : -1;
        const underlineLine = underlineFrom >= 0 ? state.doc.lineAt(underlineFrom) : undefined;
        const startLine = state.doc.lineAt(from).number;
        const endLine = underlineLine ? underlineLine.number - 1 : state.doc.lineAt(Math.max(from, to - 1)).number;
        for (let ln = startLine; ln <= endLine; ln += 1) {
          if (!decoratedHeadingLines.has(ln)) {
            decoratedHeadingLines.add(ln);
            const line = state.doc.line(ln);
            marks.push(Decoration.line({ class: `cm-lp-heading cm-lp-h${level}` }).range(line.from));
          }
        }
        if (underlineLine && !edited(from, to) && !decoratedHeadingLines.has(underlineLine.number)) {
          decoratedHeadingLines.add(underlineLine.number);
          marks.push(Decoration.line({ class: 'cm-lp-setext-underline-hidden' }).range(underlineLine.from));
        }
      }

      // 2. Non-callout Blockquote nested rails (`, `>`, `>>`, `>>>`).
      if (name === 'Blockquote' && !overlapsCallout(from, to)) {
        const startLine = state.doc.lineAt(from).number;
        const endLine = state.doc.lineAt(Math.max(from, to - 1)).number;
        for (let ln = startLine; ln <= endLine; ln += 1) {
          if (decoratedQuoteLines.has(ln)) continue;
          const line = state.doc.line(ln);
          if (line.to < bounds.from || line.from > bounds.to) continue;
          // Count nested `>` prefix markers on this line.
          let depth = 0;
          let scan = 0;
          const text = line.text;
          while (scan < text.length) {
            let spaces = 0;
            while (scan + spaces < text.length && spaces < 3 && text[scan + spaces] === ' ') spaces += 1;
            if (text[scan + spaces] === '>') {
              depth += 1;
              scan += spaces + 1;
              if (text[scan] === ' ') scan += 1;
            } else {
              break;
            }
          }
          const clampedDepth = Math.max(1, Math.min(6, depth || 1));
          decoratedQuoteLines.add(ln);
          marks.push(
            Decoration.line({
              class: 'cm-lp-quote',
              attributes: {
                'data-quote-depth': String(clampedDepth),
                style: `--lp-quote-depth:${clampedDepth}`,
              },
            }).range(line.from),
          );
          if (scan > 0 && !edited(line.from, line.to)) {
            hide(line.from, line.from + scan);
          }
        }
      }

      // 3. Unordered (`-`, `*`, `+`) and ordered/nested list markers with hanging indents.
      if (name === 'ListItem' && !overlapsCallout(from, to)) {
        let depth = 0;
        let anc = node.node.parent;
        while (anc) {
          if (anc.name === 'BulletList' || anc.name === 'OrderedList') depth += 1;
          anc = anc.parent;
        }
        const clampedDepth = Math.max(1, Math.min(6, depth || 1));
        const isOrdered = node.node.parent?.name === 'OrderedList';
        const taskNode = node.node.getChild('Task');
        const taskMarker = taskNode?.getChild('TaskMarker') ?? null;
        const hasTask = Boolean(taskMarker);
        const listMark = node.node.getChild('ListMark');
        const firstLine = state.doc.lineAt(from);

        if (!decoratedListLines.has(firstLine.number)) {
          decoratedListLines.add(firstLine.number);
          const taskRaw = taskMarker
            ? state.sliceDoc(taskMarker.from + treeOffset, taskMarker.to + treeOffset)
            : '';
          const taskChecked = taskRaw === '[x]' || taskRaw === '[X]';
          const itemClasses = [
            'cm-lp-list-item',
            isOrdered ? 'cm-lp-ordered-item' : 'cm-lp-bullet-item',
            ...(hasTask ? ['cm-lp-task-item'] : []),
            ...(hasTask && taskChecked ? ['cm-lp-task-checked'] : []),
          ].join(' ');
          marks.push(
            Decoration.line({
              class: itemClasses,
              attributes: {
                'data-list-depth': String(clampedDepth),
                style: `--lp-list-depth:${clampedDepth}`,
              },
            }).range(firstLine.from),
          );

          if (listMark && !edited(firstLine.from, firstLine.to)) {
            const markFrom = listMark.from + treeOffset;
            const markTo = listMark.to + treeOffset;
            const afterSpace = state.sliceDoc(markTo, markTo + 1) === ' ' || state.sliceDoc(markTo, markTo + 1) === '\t'
              ? markTo + 1
              : markTo;
            // Hide leading spaces before ListMark on inactive line (indentation is rendered via CSS hanging indent).
            if (markFrom > firstLine.from) {
              const leading = state.sliceDoc(firstLine.from, markFrom);
              if (/^[ \t]+$/.test(leading)) {
                hide(firstLine.from, markFrom);
              }
            }
            if (hasTask && taskMarker) {
              const tmFrom = taskMarker.from + treeOffset;
              const tmTo = taskMarker.to + treeOffset;
              const afterTaskSpace = state.sliceDoc(tmTo, tmTo + 1) === ' ' || state.sliceDoc(tmTo, tmTo + 1) === '\t'
                ? tmTo + 1
                : tmTo;
              // Hide `- ` list prefix and replace `[ ]`/`[x]` + trailing space with a live checkbox widget.
              hide(markFrom, tmFrom);
              marks.push(
                Decoration.replace({
                  widget: new TaskCheckboxWidget(taskChecked, !isTaskToggleAllowed(state)),
                }).range(tmFrom, afterTaskSpace),
              );
            } else if (isOrdered) {
              const label = state.sliceDoc(markFrom, markTo);
              marks.push(Decoration.replace({ widget: new OrderedMarkerWidget(label) }).range(markFrom, afterSpace));
            } else {
              marks.push(Decoration.replace({ widget: bulletMarkerWidget }).range(markFrom, afterSpace));
            }
          }
        }

        // Continuation lines belonging directly to this ListItem (not nested child ListItems).
        const lastLine = state.doc.lineAt(Math.max(from, to - 1)).number;
        for (let ln = firstLine.number + 1; ln <= lastLine; ln += 1) {
          if (decoratedListLines.has(ln)) continue;
          const contLine = state.doc.line(ln);
          if (contLine.to < bounds.from || contLine.from > bounds.to) continue;
          // Only decorate lines that aren't starting a nested list item (nested items have their own ListItem node).
          if (/^[ \t]*(?:[-*+]|\d+[.)])[ \t]/.test(contLine.text)) continue;
          if (contLine.text.trim().length === 0) continue;
          decoratedListLines.add(ln);
          marks.push(
            Decoration.line({
              class: 'cm-lp-list-cont',
              attributes: {
                'data-list-depth': String(clampedDepth),
                style: `--lp-list-depth:${clampedDepth}`,
              },
            }).range(contLine.from),
          );
        }
      }
      if (name === 'Paragraph' || name === 'TableCell' || name === 'Emphasis' || name === 'StrongEmphasis' ||
          name === 'Strikethrough' || name === 'Link' || name.startsWith('ATXHeading') || name.startsWith('SetextHeading') || name === 'Task') {
        const key = from + '/' + to + '/' + name;
        if (!visited.has(key)) {
          visited.add(key);
          const htmlTags = node.node.getChildren('HTMLTag').map((t) => ({ from: t.from + treeOffset, to: t.to + treeOffset }));
          if (htmlTags.length > 0) decorateStudyTags(state, htmlTags, marks);
        }
      }
      if (name === 'Highlight') marks.push(Decoration.mark({ tagName: 'mark', class: 'cm-note-highlight' }).range(from, to));
      if (name === 'InlineCode') {
        marks.push(Decoration.mark({ class: 'cm-inline-code-pill' }).range(from, to));
      }
      if (name === 'Autolink') {
        const urlNode = node.node.getChild('URL');
        const href = urlNode ? state.sliceDoc(urlNode.from + treeOffset, urlNode.to + treeOffset) : undefined;
        marks.push(Decoration.mark({ class: 'cm-lp-link', ...(href ? { attributes: { title: href } } : {}) }).range(from, to));
        if (!edited(from, to)) {
          for (const lm of node.node.getChildren('LinkMark')) {
            hide(lm.from + treeOffset, lm.to + treeOffset);
          }
        }
      }
      if (name === 'Link') {
        // Footnote reference `[^id]` (when a matching `[^id]:` definition exists and not itself the definition opener).
        if (to - from >= 4 && state.sliceDoc(from, from + 2) === '[^' && state.sliceDoc(to, to + 1) !== ':') {
          const fnId = state.sliceDoc(from + 2, to - 1);
          const ordinal = index.footnoteDefinitions.get(fnId.toLowerCase());
          if (ordinal !== undefined && !edited(from, to)) {
            marks.push(Decoration.replace({ widget: new FootnoteRefWidget(ordinal, fnId) }).range(from, to));
            return false;
          }
        }
        // Confirmed inline links `[label](url "title")` and resolved reference links `[label][ref]` / `[ref]` / `[ref][]`.
        if (isResolvedLinkNode(state, node.node, index, treeOffset)) {
          const urlNode = node.node.getChild('URL');
          let href = urlNode ? state.sliceDoc(urlNode.from + treeOffset, urlNode.to + treeOffset) : undefined;
          if (!href) {
            const linkLabel = node.node.getChild('LinkLabel');
            if (linkLabel) {
              const rawLbl = state.sliceDoc(linkLabel.from + treeOffset, linkLabel.to + treeOffset);
              const key = rawLbl === '[]'
                ? normalizeLinkRefLabel(state.sliceDoc(from + 1, linkLabel.from + treeOffset - 1))
                : normalizeLinkRefLabel(rawLbl);
              href = index.linkReferenceUrls.get(key);
            } else {
              href = index.linkReferenceUrls.get(normalizeLinkRefLabel(state.sliceDoc(from + 1, to - 1)));
            }
          }
          const localTarget = href && fromPath !== undefined ? markdownLinkTarget(href, fromPath) : undefined;
          const isLocalNoteLink = Boolean(
            localTarget && (/\.(md|base)$/i.test(localTarget) || resolveLink?.(localTarget, currentDoc())?.noteExists),
          );
          const linkAttrs: Record<string, string> = {};
          if (isLocalNoteLink && localTarget) {
            linkAttrs['data-wikilink'] = localTarget;
            if (!suppressTitle) linkAttrs.title = '⌘-click to open ' + localTarget;
          } else if (href) {
            linkAttrs.title = href;
          }
          marks.push(
            Decoration.mark({
              class: isLocalNoteLink ? 'cm-lp-link cm-note-link' : 'cm-lp-link',
              ...(Object.keys(linkAttrs).length ? { attributes: linkAttrs } : {}),
            }).range(from, to),
          );
          if (!edited(from, to)) {
            const linkMarks = node.node.getChildren('LinkMark');
            const openBracket = linkMarks[0];
            const closeBracket = linkMarks[1];
            if (openBracket && closeBracket) {
              hide(openBracket.from + treeOffset, openBracket.to + treeOffset);
              hide(closeBracket.from + treeOffset, to);
            }
          }
        }
      }
      if (name === 'WikiLink') {
        if (isPosInSpans(from, index.excludedRanges)) return false;
        const rawInner = state.sliceDoc(from + 2, to - 2);
        const split = splitWikilinkAlias(rawInner);
        const destination = split.rawDestination;
        const info = resolveLink?.(destination, currentDoc());
        const classes = ['cm-note-link'];
        if (info && !info.noteExists) classes.push('cm-note-link-missing');
        else if (info?.missingHeading || info?.missingBlock || info?.duplicateBlock) classes.push('cm-note-link-missing-heading');
        const title = info?.duplicateBlock
          ? `Duplicate block ID ^${info.blockId} in ${info.target || 'this note'} · ⌘-click to open`
          : info?.missingBlock
            ? `Block ^${info.blockId} not found yet · ⌘-click to open ${info.target || destination}`
            : info?.missingHeading
              ? `Heading not found yet · ⌘-click to open ${info.target || destination}`
              : info?.blockExcerpt
                ? `${info.blockExcerpt} · ⌘-click to open`
                : '⌘-click to open ' + destination;
        const attributes: Record<string, string> = { 'data-wikilink': destination };
        if (!suppressTitle) attributes.title = title;
        marks.push(Decoration.mark({
          class: classes.join(' '),
          attributes,
        }).range(from, to));
        if (!edited(from, to)) {
          if (split.hasAliasSeparator && split.alias) {
            hide(from, from + 2 + split.sepTo);
            hide(to - 2, to);
          } else if (split.hasAliasSeparator) {
            // Empty alias (`[[Note|]]`): show destination rather than hiding the whole link.
            hide(from, from + 2);
            hide(from + 2 + split.sepFrom, to);
          } else {
            const hasBlock = info ? info.fragmentKind === 'block' && Boolean(info.blockId) : /(?:^|[^\\])#?\^[A-Za-z0-9-]+$/.test(rawInner.trim());
            if (hasBlock) {
              const isSameNote = info ? Boolean(info.isSameNote) : /^#?\^/.test(rawInner.trimStart());
              const hcIdx = rawInner.lastIndexOf('#^');
              const delimIdx = hcIdx >= 0 ? hcIdx : rawInner.lastIndexOf('^');
              const delimLen = hcIdx >= 0 ? 2 : 1;
              if (delimIdx >= 0) {
                if (isSameNote) {
                  // Hide `[[#` leaving `^id`, or `[[` leaving `^id`
                  hide(from, from + 2 + delimIdx + (delimLen === 2 ? 1 : 0));
                } else {
                  const beforeDelim = rawInner.slice(0, delimIdx);
                  const slash = beforeDelim.lastIndexOf('/');
                  hide(from, slash >= 0 ? from + 2 + slash + 1 : from + 2);
                  // Replace `#^` (or `^`) delimiter with ` › ` keeping `^` visible via `sepTo` before `^`
                  let sepFrom = from + 2 + delimIdx;
                  const sepTo = from + 2 + delimIdx + (delimLen === 2 ? 1 : 0);
                  while (sepFrom > from + 2 && state.sliceDoc(sepFrom - 1, sepFrom) === ' ') sepFrom -= 1;
                  marks.push(Decoration.replace({ widget: headingSeparator }).range(sepFrom, sepTo));
                }
                hide(to - 2, to);
                return;
              }
            }
            const hasHeading = info ? Boolean(info.heading) : rawInner.includes('#');
            if (hasHeading) {
              const isSameNote = info ? Boolean(info.isSameNote) : rawInner.trimStart().startsWith('#');
              const hashIdx = isSameNote
                ? rawInner.indexOf('#')
                : (() => {
                    if (info?.target) {
                      let cursor = rawInner.lastIndexOf('#');
                      while (cursor > 0) {
                        if (rawInner.slice(0, cursor).trim() === info.target) return cursor;
                        cursor = rawInner.lastIndexOf('#', cursor - 1);
                      }
                    }
                    return rawInner.lastIndexOf('#');
                  })();
              if (hashIdx >= 0) {
                if (isSameNote) {
                  hide(from, from + 2 + hashIdx + 1);
                } else {
                  // Hide opening `[[` and any leading folder prefix (`path/`) so `[[path/Note#Heading]]` renders `Note › Heading`.
                  const beforeHash = rawInner.slice(0, hashIdx);
                  const slash = beforeHash.lastIndexOf('/');
                  hide(from, slash >= 0 ? from + 2 + slash + 1 : from + 2);
                  // Replace `#` (plus adjacent single spaces around `#`) with ` › `.
                  let sepFrom = from + 2 + hashIdx;
                  let sepTo = sepFrom + 1;
                  while (sepFrom > from + 2 && state.sliceDoc(sepFrom - 1, sepFrom) === ' ') sepFrom -= 1;
                  while (sepTo < to - 2 && state.sliceDoc(sepTo, sepTo + 1) === ' ') sepTo += 1;
                  marks.push(Decoration.replace({ widget: headingSeparator }).range(sepFrom, sepTo));
                }
                hide(to - 2, to);
                return;
              }
            }
            hide(from, from + 2);
            hide(to - 2, to);
          }
        }
        return;
      }
      const parent = node.node.parent;
      if (!parent) return;
      const parentFrom = parent.from + treeOffset;
      const parentTo = parent.to + treeOffset;
      if (name === 'HighlightMark' && !state.selection.ranges.some(r => r.empty && r.from >= parentFrom && r.from <= parentTo)) {
        hide(from, to);
        return;
      }
      if (edited(parentFrom, parentTo)) return;
      if (name === 'HeaderMark') hide(from, state.sliceDoc(to, to + 1) === ' ' ? to + 1 : to);
      if (['EmphasisMark', 'HighlightMark', 'StrikethroughMark'].includes(name) || name === 'CodeMark' && parent.name === 'InlineCode') hide(from, to);
    } });
  }
  // Hide terminal ` ^block-id` and standalone `^block-id` markers outside selection, YAML, code, and comments.
  const seenLines = new Set<number>();
  for (const bounds of view.visibleRanges) {
    let pos = bounds.from;
    while (pos <= bounds.to) {
      const line = state.doc.lineAt(pos);
      if (!seenLines.has(line.number)) {
        seenLines.add(line.number);
        if (!overlapsAnySpan(line.from, Math.max(line.from + 1, line.to), index.excludedRanges) && !suppressed(line.from, Math.max(line.from + 1, line.to)) && !edited(line.from, line.to)) {
          const text = line.text;
          const standalone = /^[ \t]*(\^[A-Za-z0-9-]+)[ \t]*$/.exec(text);
          if (standalone) {
            const caretIdx = text.indexOf('^');
            const idFrom = line.from + caretIdx;
            const idTo = idFrom + standalone[1]!.length;
            if (!isPosInSpans(idFrom, index.excludedRanges)) {
              marks.push(Decoration.mark({ class: 'cm-block-id-marker' }).range(idFrom, idTo));
            }
          } else {
            const stripped = stripTerminalBlockId(text);
            if (stripped.id && stripped.idFrom !== undefined && stripped.idTo !== undefined) {
              const idFrom = line.from + stripped.idFrom;
              const idTo = line.from + stripped.idTo;
              if (!isPosInSpans(idFrom, index.excludedRanges)) {
                marks.push(Decoration.mark({ class: 'cm-block-id-marker' }).range(idFrom, idTo));
              }
            }
          }
        }
      }
      if (line.to >= bounds.to) break;
      pos = line.to + 1;
    }
  }
  return Decoration.set(marks, true);
}

const MERMAID_LIVE_DEBOUNCE_MS = 150;

class MermaidPreviewWidget extends WidgetType {
  readonly source: string;

  constructor(source: string) {
    super();
    this.source = source;
  }

  override eq(other: MermaidPreviewWidget) {
    return this.source === other.source;
  }

  override toDOM(view: EditorView) {
    const card = document.createElement('div');
    card.className = 'mermaid-card mermaid-card--interactive';
    card.title = 'Click to edit Mermaid source';
    const stage = document.createElement('div');
    stage.className = 'mermaid-stage';
    card.appendChild(stage);

    let active = true;
    let blobUrl: string | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;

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

    card.addEventListener('mousedown', (event) => {
      event.preventDefault();
      let anchor: number | undefined;
      try {
        const domPos = view.posAtDOM(card);
        const node = syntaxTree(view.state).resolveInner(domPos, 1);
        let cur: typeof node | null = node;
        while (cur && cur.name !== 'FencedCode') cur = cur.parent;
        const textNode = cur?.getChild('CodeText');
        anchor = textNode ? textNode.from : domPos;
      } catch {
        anchor = undefined;
      }
      if (anchor !== undefined) {
        focusAndSelectStable(view, anchor, { extend: event.shiftKey, anchorElement: card });
      } else {
        view.contentDOM.focus({ preventScroll: true });
      }
    });

    const cached = peekCachedMermaidSvg(this.source);
    if (cached !== undefined) {
      mountSvg(cached);
    } else {
      const loading = document.createElement('p');
      loading.className = 'mermaid-loading';
      loading.textContent = 'Rendering diagram…';
      stage.appendChild(loading);

      timer = setTimeout(() => {
        timer = undefined;
        void renderMermaidDiagram(this.source).then(
          ({ svg }) => {
            if (!active) return;
            mountSvg(svg);
          },
          (err: unknown) => {
            if (!active) return;
            card.replaceChildren();
            const box = document.createElement('div');
            box.className = 'mermaid-error';
            const note = document.createElement('p');
            note.className = 'mermaid-error-note';
            const strong = document.createElement('strong');
            strong.textContent = 'Mermaid syntax error: ';
            note.appendChild(strong);
            note.appendChild(document.createTextNode(err instanceof Error ? err.message : String(err)));
            const pre = document.createElement('pre');
            pre.className = 'mermaid-error-source';
            const code = document.createElement('code');
            code.textContent = this.source;
            pre.appendChild(code);
            box.appendChild(note);
            box.appendChild(pre);
            card.appendChild(box);
          },
        );
      }, MERMAID_LIVE_DEBOUNCE_MS);
    }

    (card as HTMLDivElement & { __epizenCancel?: () => void }).__epizenCancel = () => {
      active = false;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      revokeMermaidSvgBlobUrl(blobUrl);
      blobUrl = undefined;
    };
    return card;
  }

  override destroy(dom: HTMLElement) {
    (dom as HTMLElement & { __epizenCancel?: () => void }).__epizenCancel?.();
  }

  override ignoreEvent() {
    return true;
  }
}

function buildMermaidDecorations(state: EditorState): DecorationSet {
  const index = state.field(previewIndexField);
  const marks: Range<Decoration>[] = [];
  for (const block of index.blocks) {
    if (block.kind !== 'mermaid') continue;
    const mermaid: MermaidBlock = block;
    if (isRangeActive(state, mermaid.from, mermaid.to)) continue;
    marks.push(
      Decoration.replace({
        widget: new MermaidPreviewWidget(mermaid.source),
        block: true,
      }).range(mermaid.from, mermaid.to),
    );
  }
  return Decoration.set(marks, true);
}

function patchMermaidDecorations(
  prevDecos: DecorationSet,
  state: EditorState,
  touchedSpans: readonly Span[],
): DecorationSet {
  const index = state.field(previewIndexField, false);
  if (!index) return Decoration.none;
  if (touchedSpans.length === 0) return prevDecos;
  const merged = mergeSpans(touchedSpans);
  const docLen = state.doc.length;
  let decos = prevDecos;

  for (const span of merged) {
    const sFrom = Math.max(0, Math.min(docLen, span.from));
    const sTo = Math.max(sFrom, Math.min(docLen, span.to));
    let hasOld = false;
    decos.between(sFrom, sTo, () => {
      hasOld = true;
      return false;
    });
    const range = findOverlappingBlockRange(index.blocks, sFrom, sTo);
    const add: Range<Decoration>[] = [];
    for (let i = range.start; i < range.end; i += 1) {
      const block = index.blocks[i]!;
      if (block.kind !== 'mermaid') continue;
      if (isRangeActive(state, block.from, block.to)) continue;
      add.push(
        Decoration.replace({
          widget: new MermaidPreviewWidget(block.source),
          block: true,
        }).range(block.from, block.to),
      );
    }
    if (!hasOld && add.length === 0) continue;
    decos = decos.update({
      filter: (from, to) => to < sFrom || from > sTo,
      filterFrom: sFrom,
      filterTo: sTo,
      add,
      sort: true,
    });
  }
  return decos;
}

const isMermaidKind = (kind: OwnedBlock['kind']) => kind === 'mermaid';

interface MermaidFieldState {
  decorations: DecorationSet;
  activeKey: string;
  activeSpans: readonly Span[];
}

const mermaidPreviewField = StateField.define<MermaidFieldState>({
  create(state) {
    const index = state.field(previewIndexField, false);
    const active = index ? computeActiveBlocks(state, index, isMermaidKind) : { key: '', spans: [] };
    return {
      decorations: buildMermaidDecorations(state),
      activeKey: active.key,
      activeSpans: active.spans,
    };
  },
  update(value, tr) {
    if (tr.state.field(imeComposingField, false)) {
      return {
        decorations: value.decorations.map(tr.changes),
        activeKey: value.activeKey,
        activeSpans: value.activeSpans.map((s) => ({
          from: tr.changes.mapPos(s.from, 1),
          to: tr.changes.mapPos(s.to, -1),
        })),
      };
    }
    const index = tr.state.field(previewIndexField, false);
    const indexChanged = tr.startState.field(previewIndexField, false) !== index;
    const imeSettled = tr.startState.field(imeComposingField, false) && !tr.state.field(imeComposingField, false);
    const nextActive = index ? computeActiveBlocks(tr.state, index, isMermaidKind) : { key: '', spans: [] };
    const activeChanged = nextActive.key !== value.activeKey;
    if (!tr.docChanged && !indexChanged && !imeSettled && !activeChanged) return value;

    if (imeSettled || !index || (indexChanged && index.lastDirtyWindow === null)) {
      return {
        decorations: buildMermaidDecorations(tr.state),
        activeKey: nextActive.key,
        activeSpans: nextActive.spans,
      };
    }

    const mapped = tr.docChanged ? value.decorations.map(tr.changes) : value.decorations;
    const touched: Span[] = [];
    if (indexChanged && index.lastDirtyWindow) touched.push(index.lastDirtyWindow);
    if (activeChanged) {
      for (const s of value.activeSpans) {
        touched.push({
          from: tr.docChanged ? tr.changes.mapPos(s.from, 1) : s.from,
          to: tr.docChanged ? tr.changes.mapPos(s.to, -1) : s.to,
        });
      }
      for (const s of nextActive.spans) touched.push(s);
    }
    return {
      decorations: patchMermaidDecorations(mapped, tr.state, touched),
      activeKey: nextActive.key,
      activeSpans: nextActive.spans,
    };
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

export function createLivePreview(options?: LivePreviewLinkResolver | Partial<LivePreviewConfig>): Extension {
  const config: Partial<LivePreviewConfig> = typeof options === 'function' ? { resolveLink: options } : (options ?? {});
  const resolveLink = config.resolveLink;
  const fromPath = config.fromPath;

  const livePreviewPlugin = ViewPlugin.fromClass(class {
    decorations;
    private view: EditorView;
    private metaHeld = false;
    private stashedTitles = new Map<HTMLElement, string>();
    private onKeyDown: (event: KeyboardEvent) => void;
    private onKeyUp: (event: KeyboardEvent) => void;
    private onBlur: () => void;

    constructor(view: EditorView) {
      this.view = view;
      this.decorations = preview(view, resolveLink, fromPath, false);
      this.onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== 'Meta' || this.metaHeld) return;
        this.metaHeld = true;
        this.suppressTitles();
      };
      this.onKeyUp = (event: KeyboardEvent) => {
        if (event.key !== 'Meta' || !this.metaHeld) return;
        this.metaHeld = false;
        this.restoreTitles();
      };
      this.onBlur = () => {
        if (!this.metaHeld) return;
        this.metaHeld = false;
        this.restoreTitles();
      };
      if (typeof window !== 'undefined') {
        window.addEventListener('keydown', this.onKeyDown);
        window.addEventListener('keyup', this.onKeyUp);
        window.addEventListener('blur', this.onBlur);
      }
    }

    private suppressTitles() {
      for (const el of this.view.dom.querySelectorAll<HTMLElement>('[data-wikilink][title]')) {
        const current = el.getAttribute('title');
        if (current !== null) {
          if (!this.stashedTitles.has(el)) this.stashedTitles.set(el, current);
          el.removeAttribute('title');
        }
      }
    }

    private restoreTitles() {
      for (const [el, title] of this.stashedTitles) {
        if (el.isConnected && !el.hasAttribute('title')) el.setAttribute('title', title);
      }
      this.stashedTitles.clear();
    }

    update(update: ViewUpdate) {
      if (update.view.composing || update.state.field(imeComposingField, false)) {
        this.decorations = this.decorations.map(update.changes);
        return;
      }
      const refreshed = update.transactions.some((tr) => tr.effects.some((e) => e.is(livePreviewRefreshEffect) || e.is(richBlockRefreshEffect)));
      const indexChanged = update.startState.field(previewIndexField, false) !== update.state.field(previewIndexField, false);
      const imeSettled = update.startState.field(imeComposingField, false) && !update.state.field(imeComposingField, false);
      const editableChanged = isTaskToggleAllowed(update.startState) !== isTaskToggleAllowed(update.state);
      if (refreshed || indexChanged || imeSettled || editableChanged || update.docChanged || update.selectionSet || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) {
        this.decorations = preview(update.view, resolveLink, fromPath, this.metaHeld);
      }
    }

    destroy() {
      this.restoreTitles();
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', this.onKeyDown);
        window.removeEventListener('keyup', this.onKeyUp);
        window.removeEventListener('blur', this.onBlur);
      }
    }
  }, { decorations: plugin => plugin.decorations });

  return [
    previewConfigFacet.of(config),
    initialCaretUntouchedField,
    previewIndexField,
    livePreviewPlugin,
    mermaidPreviewField,
    tablePreviewField,
    richBlockField,
    previewEvents,
  ];
}

export const livePreview: Extension = createLivePreview();
