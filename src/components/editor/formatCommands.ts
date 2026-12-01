import { EditorSelection } from '@codemirror/state';
import type { Command } from '@codemirror/view';
import { MARKDOWN_KEYS, wrap } from '../workspace/markdownKeys';

const mathBlock: Command = (view) => {
  const { state } = view;
  view.dispatch(state.changeByRange(({ from, to }) => {
    const before = (from > state.doc.lineAt(from).from ? '\n' : '') + '$$\n';
    const after = '\n$$' + (to < state.doc.lineAt(to).to ? '\n' : '');
    return {
      changes: { from, to, insert: before + state.sliceDoc(from, to) + after },
      range: EditorSelection.range(from + before.length, to + before.length),
    };
  }), { userEvent: 'input.format' });
  return true;
};

export const formatCommands = [
  ...MARKDOWN_KEYS,
  { label: 'Underline', run: wrap('<u>', '</u>') },
  { label: 'Superscript', run: wrap('<sup>', '</sup>') },
  { label: 'Insert math block', run: mathBlock },
];

export const palettes = {
  Highlight: { Yellow: '#fff88f', Orange: '#ffc58d', Mint: '#affad1', Cyan: '#b1ffff', Blue: '#abcfff', Purple: '#dbc1ff', Pink: '#ffbdd4' },
  'Text color': { Green: '#00b050', Blue: '#0070c0', Purple: '#5f497a', Red: '#ff0000', Orange: '#e3994d', Teal: '#53bbbb', Gray: '#989da4' },
};
export type Palette = keyof typeof palettes;

export function colorCommand(palette: Palette, color: string) {
  return palette === 'Highlight'
    ? wrap(`<span style="background:${color}">`, '</span>', /<span style="background:#[\da-f]+">$/i)
    : wrap(`<font color="${color}">`, '</font>', /<font color="#[\da-f]+">$/i);
}
