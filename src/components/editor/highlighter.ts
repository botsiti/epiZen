import { syntaxTree } from '@codemirror/language';
import { EditorSelection, type ChangeSpec, type EditorState, type Line } from '@codemirror/state';
import type { Command } from '@codemirror/view';
import { buildPreviewIndex, overlapsAnySpan, previewIndexField, type PreviewIndex } from './previewIndex';
import { studyTag } from '../../lib/highlights';

interface Mark {
  start: number; end: number;
  open: string; close: string;
  color?: string;
}

/** Only parsed pairs participate. Code samples, malformed tags and escaped text stay literal. */
function lineMarks(state: EditorState, index: PreviewIndex, line: Line) {
  const marks: Mark[] = [];
  const stack: { start: number; raw: string; tag: NonNullable<ReturnType<typeof studyTag>> }[] = [];
  const tree = index.bodyTree ?? syntaxTree(state);
  const offset = index.bodyTreeOffset;
  tree.iterate({ from: line.from - offset, to: line.to - offset, enter(node) {
    const { name } = node;
    const from = node.from + offset, to = node.to + offset;
    if (from < line.from || to > line.to) return;
    if (name === 'Highlight') {
      marks.push({ start: from + 2, end: to - 2, open: '==', close: '==' });
      return false;
    }
    if (name !== 'HTMLTag') return;
    const raw = state.sliceDoc(from, to), tag = studyTag(raw);
    if (!tag) return;
    if (tag.open) stack.push({ start: to, raw, tag });
    else if (tag.close && tag.close === stack.at(-1)?.tag.open) {
      const match = stack.pop()!;
      if (match.tag.element === 'mark') marks.push({ start: match.start, end: from, open: match.raw, close: raw, color: match.tag.color });
    }
  } });
  return marks;
}

function fragment(text: string, mark?: Mark) {
  // Leave whitespace outside both delimiters when splitting a highlight.
  return mark ? text.replace(/\S(?:.*\S)?/, inner => mark.open + inner + mark.close) : text;
}

function piece(state: EditorState, index: PreviewIndex, line: Line, start: number, end: number) {
  const marks = lineMarks(state, index, line);
  const left = marks.find(m => start >= m.start - m.open.length && start <= m.end && end >= m.start);
  const right = marks.find(m => end <= m.end + m.close.length && end >= m.start && start <= m.end);
  const from = left ? left.start - left.open.length : start;
  const to = right ? right.end + right.close.length : end;
  const before = left && start > left.start ? fragment(state.sliceDoc(left.start, start), left) : '';
  const after = right && end < right.end ? fragment(state.sliceDoc(end, right.end), right) : '';
  const previous = left && left === right ? left : undefined;
  const base = Math.max(start, left?.start ?? start);
  const limit = Math.min(end, right?.end ?? end);
  let text = state.sliceDoc(base, limit);
  // Remove only complete delimiters, working backwards so offsets stay in the original
  // document. A selection can begin in one colour and end in the middle of another.
  if (!previous) {
    const delimiters = marks.flatMap(m => [
      { from: m.start - m.open.length, to: m.start },
      { from: m.end, to: m.end + m.close.length },
    ]).sort((a, b) => b.from - a.from);
    for (const token of delimiters) {
      if (token.from >= base && token.to <= limit) {
        text = text.slice(0, token.from - base) + text.slice(token.to - base);
      }
    }
  }
  return { from, to, before, text, after, previous };
}

/** A triple-click often includes a newline. Keep it, block prefixes and blank lines outside
 * the markup, and leave the visible passage selected for another colour or a single Undo. */
function pieces(state: EditorState, index: PreviewIndex, from: number, to: number) {
  const ranges = [];
  const protectedBlocks = index.blocks.filter(block => block.kind !== 'callout');
  for (let at = from; at <= to;) {
    const line = state.doc.lineAt(at);
    const end = Math.min(to, line.to);
    // Bulk formatting must never turn YAML, a table or a fenced block into prose.
    if (overlapsAnySpan(at, Math.max(at + 1, end), protectedBlocks)
      || overlapsAnySpan(at, Math.max(at + 1, end), index.excludedRanges)) {
      at = line.to + 1;
      continue;
    }
    const raw = line.text.slice(at - line.from, end - line.from);
    const prefix = at === line.from ? /^(?:\s*>\s*)*\s*(?:(?:#{1,6}|[-*+]|\d+[.)]|\[![\w-]+\][+-]?)\s+(?:\[[ xX]\]\s+)?)?/.exec(raw)![0] : '';
    const content = raw.slice(prefix.length).replace(/(?:^|\s)\^[\w-]+\s*$/, '').trim();
    if (content || from === to) {
      const start = at + raw.indexOf(content, prefix.length);
      ranges.push(piece(state, index, line, start, start + content.length));
    }
    at = line.to + 1;
  }
  return ranges;
}

/** Undefined toggles plain ==highlights==, a hex colour toggles an Obsidian span, null clears. */
export function highlightSelection(color?: string | null): Command {
  return view => {
    if (color && !/^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(color)) return false;
    const { state } = view;
    const index = state.field(previewIndexField, false) ?? buildPreviewIndex(state);
    const change = state.changeByRange(({ from, to, anchor, head }) => {
      const atCursor = from === to && color === null
        ? lineMarks(state, index, state.doc.lineAt(from)).find(m => m.start <= from && m.end >= from) : undefined;
      const parts = pieces(state, index, atCursor?.start ?? from, atCursor?.end ?? to);
      const remove = color === null || parts.every(p => p.previous && p.previous.color?.toLowerCase() === color?.toLowerCase());
      const open = remove ? '' : color ? `<span style="background:${color}">` : '==';
      const close = remove ? '' : color ? '</span>' : '==';
      const changes: ChangeSpec[] = [];
      let delta = 0, first: number | undefined, last = 0;
      for (const part of parts) {
        const insert = part.before + open + part.text + close + part.after;
        first ??= part.from + part.before.length + open.length;
        last = part.from + delta + part.before.length + open.length + part.text.length;
        if (state.doc.sliceString(part.from, part.to) !== insert) changes.push({ from: part.from, to: part.to, insert });
        delta += insert.length - (part.to - part.from);
      }
      const range = first === undefined ? EditorSelection.range(anchor, head)
        : anchor > head ? EditorSelection.range(last, first) : EditorSelection.range(first, last);
      return { changes, range };
    });
    if (!change.changes.empty) view.dispatch(change, { userEvent: 'input.format' });
    return true;
  };
}
