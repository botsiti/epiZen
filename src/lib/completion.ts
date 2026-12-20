import type { Completion, CompletionSource } from '@codemirror/autocomplete';
import { extractHeadings, type NoteHeading } from './headingLinks';

export interface LinkTarget {
  /** What the user sees and types: the note's name. */
  label: string;
  /** Where it is, or why it's offered ("today"). */
  detail?: string;
  /** What goes between the brackets, when the name alone would be ambiguous. */
  insert?: string;
  /** Replace the opening brackets too when autocomplete inserts a Markdown link. */
  markdown?: string;
}

export type HeadingTargetLookup = (noteQuery: string, currentDoc: string) => readonly NoteHeading[];

/**
 * Suggests notes after `[[`, and headings after `[[Note#` or `[[#`, as Obsidian does.
 * Picking one completes the link and closes it with `]]` unless brackets or `|` already follow.
 * `targets` and `headingsFor` are read on every keystroke, so new notes and headings show up
 * without rebuilding the editor.
 */
export function wikilinkSource(
  targets: () => LinkTarget[],
  headingsFor?: HeadingTargetLookup,
): CompletionSource {
  return (context) => {
    const hashBefore = context.matchBefore(/\[\[([^[\]|\n]*)#([^[\]|#\n]*)$/);
    if (hashBefore && headingsFor) {
      const inner = hashBefore.text.slice(2);
      const lastHash = inner.lastIndexOf('#');
      const noteQuery = inner.slice(0, lastHash).trim();
      const docText = context.state.doc.toString();
      const headings = noteQuery ? headingsFor(noteQuery, docText) : headingsFor('', docText);
      // Same-note `[[#` always completes headings (live from current doc if lookup returns empty);
      // cross-note `[[Note#` completes headings when that note has headings, and otherwise falls
      // through to note-title completion so notes containing `#` (like `C# Notes`) still complete.
      const resolvedHeadings = !noteQuery && !headings.length ? extractHeadings(docText) : headings;
      if (resolvedHeadings.length > 0 || !noteQuery) {
        const following = context.state.sliceDoc(context.pos, context.pos + 2);
        const close = following === ']]' || following.startsWith('|') ? '' : ']]';
        const from = hashBefore.from + 2 + lastHash + 1;
        const options: Completion[] = resolvedHeadings.map((heading) => ({
          label: heading.text,
          detail: `H${heading.level}`,
          apply: `${heading.text}${close}`,
        }));
        return { from, options, validFor: /^[^[\]|#\n]*$/ };
      }
    }

    const before = context.matchBefore(/\[\[[^[\]|\n]*$/);
    if (!before) return null;
    if (!headingsFor && before.text.includes('#')) return null;
    const following = context.state.sliceDoc(context.pos, context.pos + 2);
    const close = following === ']]' || following.startsWith('|') ? '' : ']]';
    const options: Completion[] = targets().map((target) => ({
      label: target.label,
      detail: target.detail,
      apply: target.markdown ? (view, _, from, to) => {
        const insert = target.markdown!;
        const start = from - 2;
        const end = view.state.sliceDoc(to, to + 2) === ']]' ? to + 2 : to;
        view.dispatch({ changes: { from: start, to: end, insert }, selection: { anchor: start + insert.length }, userEvent: 'input.complete' });
      } : `${target.insert ?? target.label}${close}`,
    }));
    return { from: before.from + 2, options, validFor: headingsFor ? /^[^[\]|\n]*$/ : /^[^[\]|#\n]*$/ };
  };
}
