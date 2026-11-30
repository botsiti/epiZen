import { syntaxTree } from '@codemirror/language';
import type { Range } from '@codemirror/state';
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

function preview(view: EditorView) {
  const marks: Range<Decoration>[] = [];
  const { state } = view;
  const tree = syntaxTree(state);
  const edited = (from: number, to: number) => state.selection.ranges.some(range => range.from <= to && range.to >= from);
  const hide = (from: number, to: number) => { if (from < to) marks.push(Decoration.replace({}).range(from, to)); };
  for (const bounds of view.visibleRanges) {
    tree.iterate({ ...bounds, enter(node) {
      const { from, to, name } = node;
      if (name === 'Highlight') marks.push(Decoration.mark({ class: 'cm-note-highlight' }).range(from, to));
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
