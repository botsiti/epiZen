import { studyTag, highlightInk } from '../../lib/highlights';
import { syntaxTree } from '@codemirror/language';
import { StateField, type EditorState, type Extension, type Range } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, WidgetType, type ViewUpdate } from '@codemirror/view';
import {
  createMermaidSvgBlobUrl,
  extractSvgLabel,
  isMermaidLanguage,
  peekCachedMermaidSvg,
  renderMermaidDiagram,
  revokeMermaidSvgBlobUrl,
} from './mermaidLoader';
import './mermaidBlock.css';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';

const highlightDelimiter = { resolve: 'Highlight', mark: 'HighlightMark' };

export const noteMarkdown = markdown({ base: markdownLanguage, extensions: [{
  defineNodes: ['Highlight', 'HighlightMark', 'WikiLink'],
  parseInline: [
    { name: 'Highlight', parse(cx, next, pos) {
      if (next !== 61 || cx.char(pos + 1) !== 61) return -1;
      return cx.addDelimiter(highlightDelimiter, pos, pos + 2, !/\s/.test(cx.slice(pos + 2, pos + 3)), !/\s/.test(cx.slice(pos - 1, pos)));
    } },
    { name: 'WikiLink', before: 'Link', parse(cx, next, pos) {
      if (next !== 91 || cx.char(pos + 1) !== 91) return -1;
      const match = /^\[\[[^\]\n]+\]\]/.exec(cx.slice(pos, cx.end));
      return match ? cx.addElement(cx.elt('WikiLink', pos, pos + match[0].length)) : -1;
    } },
  ],
}] });

interface Span { from: number; to: number }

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
      const style = color && (element === 'mark' ? `background-color:${color};color:${highlightInk(color)}` : `color:${color}`);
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

function preview(view: EditorView) {
  const marks: Range<Decoration>[] = [];
  const { state } = view;
  const tree = syntaxTree(state);
  const edited = (from: number, to: number) => state.selection.ranges.some(range => range.from <= to && range.to >= from);
  const hide = (from: number, to: number) => { if (from < to) marks.push(Decoration.replace({}).range(from, to)); };
  // Inspect complete phrasing parents so both tags can be paired even at a viewport edge.
  // Only parsed HTMLTag children participate. Code, escapes and raw HTML blocks stay literal.
  const visited = new Set<string>();
  for (const bounds of view.visibleRanges) {
    tree.iterate({ ...bounds, enter(node) {
      const { from, to, name } = node;
      if (name === 'Paragraph' || name === 'TableCell' || name === 'Emphasis' || name === 'StrongEmphasis' ||
          name === 'Strikethrough' || name === 'Link' || name.startsWith('ATXHeading') || name.startsWith('SetextHeading') || name === 'Task') {
        const key = from + '/' + to + '/' + name;
        if (!visited.has(key)) {
          visited.add(key);
          decorateStudyTags(state, node.node.getChildren('HTMLTag'), marks);
        }
      }
      if (name === 'Highlight') marks.push(Decoration.mark({ tagName: 'mark', class: 'cm-note-highlight' }).range(from, to));
      if (name === 'WikiLink') {
        const target = state.sliceDoc(from + 2, to - 2).split('|')[0]!;
        marks.push(Decoration.mark({ class: 'cm-note-link', attributes: { 'data-wikilink': target, title: '⌘-click to open ' + target } }).range(from, to));
        if (!edited(from, to)) {
          const alias = state.sliceDoc(from, to).indexOf('|');
          hide(from, alias < 0 ? from + 2 : from + alias + 1);
          hide(to - 2, to);
        }
        return;
      }
      const parent = node.node.parent;
      if (!parent || edited(parent.from, parent.to)) return;
      if (name === 'HeaderMark') hide(from, state.sliceDoc(to, to + 1) === ' ' ? to + 1 : to);
      if (['EmphasisMark', 'HighlightMark', 'StrikethroughMark'].includes(name) || name === 'CodeMark' && parent.name === 'InlineCode') hide(from, to);
      if (parent.name === 'Link' && (name === 'URL' || name === 'LinkMark' || name === 'LinkTitle')) hide(from, to);
    } });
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
      view.focus();
      if (anchor !== undefined) {
        view.dispatch({
          selection: { anchor },
          scrollIntoView: true,
        });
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
  const marks: Range<Decoration>[] = [];
  const tree = syntaxTree(state);
  const edited = (from: number, to: number) =>
    state.selection.ranges.some((range) => range.from <= to && range.to >= from);

  tree.iterate({
    enter(node) {
      if (node.name !== 'FencedCode') return;
      const info = node.node.getChild('CodeInfo');
      if (!info) return;
      const lang = state.sliceDoc(info.from, info.to);
      if (!isMermaidLanguage(lang)) return;
      if (edited(node.from, node.to)) return false;

      const textNode = node.node.getChild('CodeText');
      const source = textNode ? state.sliceDoc(textNode.from, textNode.to) : '';
      marks.push(
        Decoration.replace({
          widget: new MermaidPreviewWidget(source),
          block: true,
        }).range(node.from, node.to),
      );
      return false;
    },
  });

  return Decoration.set(marks, true);
}

const mermaidPreviewField = StateField.define<DecorationSet>({
  create(state) {
    return buildMermaidDecorations(state);
  },
  update(value, tr) {
    if (tr.docChanged || tr.selection || syntaxTree(tr.startState) !== syntaxTree(tr.state)) {
      return buildMermaidDecorations(tr.state);
    }
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

const livePreviewPlugin = ViewPlugin.fromClass(class {
  decorations;
  constructor(view: EditorView) { this.decorations = preview(view); }
  update(update: ViewUpdate) {
    if (update.docChanged || update.selectionSet || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) this.decorations = preview(update.view);
  }
}, { decorations: plugin => plugin.decorations });

export const livePreview: Extension = [livePreviewPlugin, mermaidPreviewField];
