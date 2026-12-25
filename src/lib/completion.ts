import type { Completion, CompletionSource } from '@codemirror/autocomplete';
import { extractHeadings, type NoteHeading } from './headingLinks';

export interface LinkTarget {
  label: string;
  detail?: string;
  insert?: string;
  /** When the user prefers Markdown links, inserting the choice replaces the `[[` it started with. */
  markdown?: string;
}

/**
 * Resolves headings for a target note query (`''` means the currently edited note).
 * Receives the live document text so unsaved same-note headings appear immediately.
 */
export type HeadingTargetLookup = (noteQuery: string, currentDoc: string) => readonly NoteHeading[];

/**
 * Offers note names after `[[`, and headings after `[[Note#` or `[[#`.
 * - Invalidates note suggestions immediately on `#`, `^`, or `|` so incremental typing transitions
 *   straight into heading/block completion or alias label entry without stale lists.
 * - Suppresses suggestions inside alias labels (`[[Note|...` or `[[Note\|...`).
 * - Preserves wikilink syntax when explicit fragment or alias syntax is present, even when
 *   Markdown link preference is active.
 */
export function wikilinkSource(
  targets: () => LinkTarget[],
  headingsFor?: HeadingTargetLookup,
): CompletionSource {
  return (context) => {
    // Suppress suggestions inside alias labels (`[[...|...` or `[[...\|...`).
    const aliasBefore = context.matchBefore(/\[\[[^[\]\n]*\|[^[\]\n]*$/);
    if (aliasBefore) return null;

    // Leave block links (`[[Note^...`, `[[Note#^...`, `[[#^...`) to block completion.
    const blockBefore = context.matchBefore(/\[\[[^[\]|\n]*\^[^[\]|\n]*$/);
    if (blockBefore) return null;

    const hashBefore = context.matchBefore(/\[\[([^[\]|\n]*)#([^[\]|#^\n]*)$/);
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
        const hasClosingOrAlias = following === ']]' || following.startsWith('|') || following === '\\|';
        const close = hasClosingOrAlias ? '' : ']]';
        const from = hashBefore.from + 2 + lastHash + 1;
        const options: Completion[] = resolvedHeadings.map((heading) => ({
          label: heading.text,
          detail: `H${heading.level}`,
          apply: `${heading.text}${close}`,
        }));
        return { from, options, validFor: /^[^[\]|#^\n]*$/ };
      }
    }

    const before = context.matchBefore(/\[\[[^[\]|\n]*$/);
    if (!before) return null;
    if (!headingsFor && before.text.includes('#')) return null;
    const following = context.state.sliceDoc(context.pos, context.pos + 2);
    const hasAliasFollowing = following.startsWith('|') || following === '\\|';
    const hasFragmentFollowing = following.startsWith('#') || following.startsWith('^');
    const hasClosingOrSuffix = following === ']]' || hasAliasFollowing || hasFragmentFollowing;
    const close = hasClosingOrSuffix ? '' : ']]';
    const options: Completion[] = targets().map((target) => ({
      label: target.label,
      detail: target.detail,
      apply:
        target.markdown && !hasAliasFollowing && !hasFragmentFollowing
          ? (view, _, from, to) => {
              const insert = target.markdown!;
              const start = from - 2;
              const end = view.state.sliceDoc(to, to + 2) === ']]' ? to + 2 : to;
              view.dispatch({
                changes: { from: start, to: end, insert },
                selection: { anchor: start + insert.length },
                userEvent: 'input.complete',
              });
            }
          : `${target.insert ?? target.label}${close}`,
    }));
    // Invalidate on `#`, `^`, or `|` so typing `[[ADHD` -> `#` or `^` transitions immediately!
    return { from: before.from + 2, options, validFor: /^[^[\]|#^\n]*$/ };
  };
}
