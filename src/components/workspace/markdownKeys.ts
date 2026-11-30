import { EditorSelection } from '@codemirror/state';
import type { Command } from '@codemirror/view';

export function wrap(open: string, close = open, previousOpen?: RegExp): Command {
  return (view) => {
    const { state } = view;
    view.dispatch(state.changeByRange(({ from, to }) => {
      const previous = previousOpen?.exec(state.sliceDoc(state.doc.lineAt(from).from, from))?.[0] ?? open;
      const start = from - previous.length;
      const selected = state.sliceDoc(from, to);
      if (start >= 0 && state.sliceDoc(start, from) === previous && state.sliceDoc(to, to + close.length) === close) {
        if (previous !== open) {
          const offset = open.length - previous.length;
          return { changes: { from: start, to: from, insert: open }, range: EditorSelection.range(from + offset, to + offset) };
        }
        return { changes: [{ from: start, to: from }, { from: to, to: to + close.length }], range: EditorSelection.range(start, to - open.length) };
      }
      if (selected.length >= open.length + close.length && selected.startsWith(open) && selected.endsWith(close)) {
        const insert = selected.slice(open.length, -close.length);
        return { changes: { from, to, insert }, range: EditorSelection.range(from, from + insert.length) };
      }
      return { changes: { from, to, insert: open + selected + close }, range: EditorSelection.range(from + open.length, to + open.length) };
    }), { userEvent: 'input.format' });
    return true;
  };
}

const insertLink: Command = (view) => {
  const { state } = view;
  view.dispatch(state.changeByRange(({ from, to }) => {
    const selected = state.sliceDoc(from, to);
    const url = /^(?:https?:\/\/|mailto:)\S+$/.test(selected);
    const label = url ? '' : selected.replace(/[\\[\]]/g, '\\$&');
    const address = url ? selected.replace(/\(/g, '%28').replace(/\)/g, '%29') : '';
    const insert = `[${label}](${address})`;
    return { changes: { from, to, insert }, range: EditorSelection.cursor(url || !label ? from + 1 : from + label.length + 3) };
  }), { userEvent: 'input.format' });
  return true;
};

export const MARKDOWN_KEYS = [
  { key: 'Mod-b', run: wrap('**'), label: 'Bold', keys: '⌘B' },
  { key: 'Mod-i', run: wrap('_'), label: 'Italic', keys: '⌘I' },
  { key: 'Mod-Shift-x', run: wrap('~~'), label: 'Strikethrough', keys: '⇧⌘X' },
  { key: 'Mod-Alt-c', run: wrap('`'), label: 'Inline code', keys: '⌥⌘C' },
  { key: 'Mod-Alt-Shift-h', run: wrap('=='), label: 'Highlight', keys: '⌥⇧⌘H' },
  { key: 'Mod-k', run: insertLink, label: 'Insert Markdown link', keys: '⌘K' },
];
