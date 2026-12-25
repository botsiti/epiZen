import { closeCompletion, type Completion, type CompletionContext, type CompletionResult, type CompletionSource } from '@codemirror/autocomplete';
import type { EditorView } from '@codemirror/view';
import { assignOrReuseBlockId, type TargetIo } from './blockIdApply';
import { getCachedNoteBlocks, type NoteBlock } from './blockLinks';

export interface ResolvedBlockTarget {
  path: string;
  snapshot: string;
  isSameNote: boolean;
  /** For slice editors (e.g. Thoughts), byte/char bounds of the edited slice inside `snapshot`. */
  sliceStartRaw?: number;
  sliceEndRaw?: number;
}

export interface BlockCompletionOptions {
  vaultRoot: () => string | undefined;
  lineSeparator: '\n' | '\r\n';
  /** Resolves a note query (`''` for same-note) and loads ONLY that target note's text. */
  resolveTarget: (noteQuery: string, currentDoc: string) => Promise<ResolvedBlockTarget | null>;
  /** Scoped I/O for closed target writes (readNote + writeNoteScoped + state notification). */
  io?: () => TargetIo | undefined;
  /** Displays a non-modal inline status message if block ID insertion is declined or conflicted. */
  onNotice?: (message: string) => void;
  /** Optional deterministic RNG hook for unit tests. */
  randomBytes?: (n: number) => Uint8Array;
}

interface RankedBlock {
  block: NoteBlock;
  rank: number;
  order: number;
}

function fuzzyScore(needle: string, haystack: string): number | null {
  if (!needle) return 0;
  const subIdx = haystack.indexOf(needle);
  if (subIdx >= 0) return subIdx === 0 ? 1 : 2;
  // Ordered subsequence match
  let ni = 0;
  for (let hi = 0; hi < haystack.length && ni < needle.length; hi += 1) {
    if (haystack[hi] === needle[ni]) ni += 1;
  }
  return ni === needle.length ? 3 : null;
}

function rankBlocks(blocks: readonly NoteBlock[], rawQuery: string): NoteBlock[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [...blocks];
  const ranked: RankedBlock[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i]!;
    const idLower = block.id?.toLowerCase();
    // Exact block ID always ranks first (rank 0).
    if (idLower && idLower === q) {
      ranked.push({ block, rank: 0, order: i });
      continue;
    }
    if (idLower && idLower.includes(q)) {
      ranked.push({ block, rank: 1, order: i });
      continue;
    }
    const normalizedText = block.text.replace(/\s+/g, ' ').trim().toLowerCase();
    const score = fuzzyScore(q, normalizedText);
    if (score !== null) {
      ranked.push({ block, rank: 2 + score, order: i });
    }
  }
  ranked.sort((a, b) => a.rank - b.rank || a.order - b.order);
  return ranked.map((r) => r.block);
}

/** Formats a wrapping 2–3 line excerpt for the block picker row. */
function formatExcerpt(block: NoteBlock): string {
  const lines = block.text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const joined = lines.slice(0, 3).join('\n');
  if (joined.length <= 180) return joined;
  return `${joined.slice(0, 177).trimEnd()}…`;
}

/**
 * Obsidian-style `[[Note^`, `[[Note#^`, `[[#^`, `[[^` inline block picker completion source.
 * - Loads ONLY the single resolved target note on demand (never scans the vault).
 * - Browsing NEVER writes to disk.
 * - Selecting a block reuses an existing unique `^id` or safely assigns a new `^xxxxxx` ID
 *   using the full same-editor / clean open-target / closed-target CAS protocol.
 */
export function blockLinkSource(options: BlockCompletionOptions): CompletionSource {
  let latestQueryToken = 0;

  return async (context: CompletionContext): Promise<CompletionResult | null> => {
    // Suppress inside alias labels (`[[...|...` or `[[...\|...`).
    if (context.matchBefore(/\[\[[^[\]\n]*\|[^[\]\n]*$/)) return null;

    const match = context.matchBefore(/\[\[([^[\]|\n]*?)(#\^|\^)([^[\]|#^\n]*)$/);
    if (!match) return null;

    const noteQuery = (match.text.slice(2).replace(/(#\^|\^)[^[\]|#^\n]*$/, '')).trim();
    const delimMatch = /(#\^|\^)([^[\]|#^\n]*)$/.exec(match.text);
    if (!delimMatch) return null;
    const delimiter = delimMatch[1] as '#^' | '^';
    const filterQuery = delimMatch[2] ?? '';
    const delimPos = match.to - delimMatch[0].length;
    const queryFrom = delimPos + delimiter.length;

    const myToken = ++latestQueryToken;
    const currentCmDoc = context.state.doc.toString();
    const currentRawDoc =
      options.lineSeparator === '\n'
        ? currentCmDoc
        : currentCmDoc.replaceAll('\n', options.lineSeparator);

    const target = await options.resolveTarget(noteQuery, currentRawDoc);
    if (context.aborted || myToken !== latestQueryToken || !target) return null;

    const root = options.vaultRoot();
    const extracted = getCachedNoteBlocks(root, target.path, target.snapshot);
    const matchedBlocks = rankBlocks(extracted.blocks, filterQuery);

    if (!matchedBlocks.length) {
      return {
        from: queryFrom,
        filter: false,
        options: [
          {
            label: extracted.blocks.length
              ? `No blocks matching "${filterQuery}"`
              : 'No linkable blocks in this note',
            type: 'empty',
            apply: () => undefined,
          },
        ],
      };
    }

    const completionOptions: Completion[] = matchedBlocks.map((block) => {
      const badge =
        block.kind === 'heading' && block.level
          ? `H${block.level}`
          : block.id && !block.duplicateId
            ? `^${block.id}`
            : block.canInsertId
              ? 'adds ID'
              : 'read-only';

      return {
        label: formatExcerpt(block),
        detail: badge,
        type: block.kind === 'heading' ? 'heading-block' : 'block',
        apply: (view: EditorView, _completion: Completion, _from: number, to: number) => {
          closeCompletion(view);
          const sourceCmBefore = view.state.doc.toString();
          const following = view.state.sliceDoc(to, to + 2);
          const hasClosingOrAlias =
            following === ']]' || following.startsWith('|') || following === '\\|';
          const close = hasClosingOrAlias ? '' : ']]';
          // Preserve bare `^` only when editing a pre-existing block ID; emit Obsidian-standard `#^id` otherwise.
          const emitDelim =
            delimiter === '^' && filterQuery.length > 0 && block.id && !target.isSameNote ? '^' : '#^';

          const run = async () => {
            const result = await assignOrReuseBlockId({
              root: options.vaultRoot(),
              targetPath: target.path,
              targetSnapshot: target.snapshot,
              block,
              isSameEditor: target.isSameNote,
              sameEditorSeparator: options.lineSeparator,
              sameEditorSliceStartRaw: target.sliceStartRaw,
              sameEditorSliceEndRaw: target.sliceEndRaw,
              io: options.io?.(),
              randomBytes: options.randomBytes,
            });

            if (result.status === 'declined') {
              options.onNotice?.(result.message);
              return;
            }

            const linkInsert = `${emitDelim}${result.id}${close}`;

            if (result.status === 'reused') {
              if (view.state.doc.toString() !== sourceCmBefore) return;
              view.dispatch({
                changes: { from: delimPos, to, insert: linkInsert },
                selection: { anchor: delimPos + linkInsert.length },
                userEvent: 'input.complete',
              });
              return;
            }

            if (result.status === 'same-editor-patch') {
              if (view.state.doc.toString() !== sourceCmBefore) {
                options.onNotice?.('The note changed before the block link could be inserted.');
                return;
              }
              // Reject overlapping edits (e.g. trying to link a block to itself while typing inside its marker spot).
              if (
                (result.cmFrom >= delimPos && result.cmFrom <= to) ||
                (result.cmTo >= delimPos && result.cmTo <= to)
              ) {
                options.onNotice?.('Finish this paragraph or pick another block before linking to it.');
                return;
              }
              // Apply BOTH the new ^block-id and the wikilink in ONE isolated undoable transaction!
              const changes = [
                { from: result.cmFrom, to: result.cmTo, insert: result.insert },
                { from: delimPos, to, insert: linkInsert },
              ].sort((a, b) => a.from - b.from);
              const shift = result.cmFrom < delimPos ? result.insert.length : 0;
              view.dispatch({
                changes,
                selection: { anchor: delimPos + shift + linkInsert.length },
                userEvent: 'input.complete',
              });
              return;
            }

            // `written-target`: verify source editor is unchanged before inserting link; compensate if changed!
            if (view.state.doc.toString() !== sourceCmBefore) {
              await result.compensate();
              options.onNotice?.('Your current note changed while saving the block ID. Try linking again.');
              return;
            }
            view.dispatch({
              changes: { from: delimPos, to, insert: linkInsert },
              selection: { anchor: delimPos + linkInsert.length },
              userEvent: 'input.complete',
            });
          };

          void run().catch((err: unknown) => {
            options.onNotice?.(err instanceof Error ? err.message : String(err));
          });
        },
      };
    });

    return {
      from: queryFrom,
      filter: false,
      options: completionOptions,
    };
  };
}
