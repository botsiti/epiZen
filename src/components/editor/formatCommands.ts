import { redo, undo } from '@codemirror/commands';
import { highlighterColors, type ToolbarPreferences, type ToolId } from '../../lib/toolbar';
import { highlightSelection } from './highlighter';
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
  { id: 'underline' as const, label: 'Underline', run: wrap('<u>', '</u>') },
  { id: 'clear' as const, label: 'Remove highlight', run: highlightSelection(null) },
  { id: 'superscript' as const, label: 'Superscript', run: wrap('<sup>', '</sup>') },
  { id: 'math' as const, label: 'Insert math block', run: mathBlock },
];

export const palettes = {
  Highlight: highlighterColors,
  'Text color': { Green: '#00b050', Blue: '#0070c0', Purple: '#5f497a', Red: '#ff0000', Orange: '#e3994d', Teal: '#53bbbb', Gray: '#989da4' },
};
export type Palette = keyof typeof palettes;

export function colorCommand(palette: Palette, color: string) {
  return palette === 'Highlight'
    ? highlightSelection(color)
    : wrap(`<font color="${color}">`, '</font>', /<font color="#[\da-f]+">$/i);
}

export function primaryHighlight({ primary, colors }: ToolbarPreferences) {
  return highlightSelection(primary === 'Yellow' && colors.Yellow === highlighterColors.Yellow ? undefined : colors[primary]);
}

function prefixLines(prefix: string): Command {
  return view => {
    const { state } = view;
    const { from, to } = state.selection.main;
    const lines = [];
    for (let at = from; at <= Math.max(from, to - 1);) {
      const line = state.doc.lineAt(at);
      if (line.text.trim() || from === to) lines.push(line);
      at = line.to + 1;
    }
    const remove = lines.every(line => line.text.startsWith(prefix));
    const changes = lines.map(line => {
      const replace = prefix.startsWith('#') ? /^#{1,6} /.exec(line.text)?.[0] : undefined;
      return { from: line.from, to: line.from + (remove ? prefix.length : replace?.length ?? 0), insert: remove ? '' : prefix };
    });
    view.dispatch({ changes, userEvent: 'input.format' });
    return true;
  };
}

const extraTools = {
  undo, redo, h1: prefixLines('# '), h2: prefixLines('## '), h3: prefixLines('### '),
  bullet: prefixLines('- '), task: prefixLines('- [ ] '), quote: prefixLines('> '),
};

export function toolCommand(id: Exclude<ToolId, 'ink' | 'highlights'>, preferences: ToolbarPreferences): Command {
  if (id === 'highlight') return primaryHighlight(preferences);
  if (Object.hasOwn(extraTools, id)) return extraTools[id as keyof typeof extraTools];
  return formatCommands.find(command => command.id === id)!.run;
}
