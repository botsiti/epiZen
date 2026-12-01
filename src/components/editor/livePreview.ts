import { studyTag, highlightInk } from '../../lib/highlights';
import { syntaxTree } from '@codemirror/language';
import type { EditorState, Range } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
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

export const livePreview = ViewPlugin.fromClass(class {
  decorations;
  constructor(view: EditorView) { this.decorations = preview(view); }
  update(update: ViewUpdate) {
    if (update.docChanged || update.selectionSet || update.viewportChanged || syntaxTree(update.startState) !== syntaxTree(update.state)) this.decorations = preview(update.view);
  }
}, { decorations: plugin => plugin.decorations });
