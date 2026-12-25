import { extractNoteBlocks, findBlockMatch, type NoteBlock } from './blockLinks';
import { lineEnding } from './text';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

function defaultRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytes;
}

/**
 * Generates a collision-free 6-character lowercase alphanumeric Obsidian block ID,
 * avoiding all existing IDs in `existingLowerIds` (case-insensitive).
 */
export function generateBlockId(
  existingLowerIds: ReadonlySet<string>,
  randomBytes: (length: number) => Uint8Array = defaultRandomBytes,
): string {
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const raw = randomBytes(8);
    let id = '';
    for (let i = 0; i < 6; i += 1) {
      id += ALPHABET[raw[i]! % ALPHABET.length]!;
    }
    if (!existingLowerIds.has(id)) return id;
  }
  throw new Error('Could not generate a unique block ID.');
}

export interface BlockIdPatch {
  /** Exact UTF-16 start offset in the raw note text. */
  from: number;
  /** Exact UTF-16 end offset in the raw note text (equals `from` for pure insertion). */
  to: number;
  /** Exact bytes/UTF-16 string inserted. */
  insert: string;
  /** Complete patched note text. */
  text: string;
  /** The assigned block ID (without leading `^`). */
  id: string;
}

/**
 * Computes and verifies a minimal insertion patch attaching `^blockId` to `block` in `source`.
 * - Preserves UTF-8 BOM, CRLF vs LF line endings, trailing spaces/hard breaks, and final newline state.
 * - Inline blocks (paragraphs, list/task items, ATX headings): inserts ` ^id` at `block.insertAt`
 *   (before optional closing hashes and trailing horizontal whitespace / hard breaks).
 * - Unit blocks (tables, blockquotes, callouts): places unquoted `^id` on its own line AFTER the
 *   complete unit, separated by a blank line on each occupied side (reusing existing blank lines).
 * - Reparses and verifies the intended block gained `blockId` without changing block count or structure.
 */
export function buildBlockIdPatch(
  source: string,
  block: NoteBlock,
  blockId: string,
): BlockIdPatch {
  if (!block.canInsertId) {
    throw new Error('Cannot safely insert a block ID into this block (ambiguous boundaries or mixed line endings).');
  }
  const eol = lineEnding(source);
  if (!eol) {
    throw new Error('This note mixes line endings, so Epizen will not insert a block ID.');
  }
  const beforeParsed = extractNoteBlocks(source);
  if (beforeParsed.allIds.has(blockId.toLowerCase())) {
    throw new Error(`Block ID ^${blockId} already exists in this note.`);
  }

  let from: number;
  let to: number;
  let insert: string;

  if (block.placement === 'inline-end') {
    from = block.insertAt;
    to = block.insertAt;
    insert = ` ^${blockId}`;
  } else {
    // `after-unit`: place unquoted `^id` on its own blank-separated line after the unit.
    // `block.to` is the end of the unit's last content line (before its line break, if any).
    from = block.to;
    to = block.to;
    const after = source.slice(block.to);
    if (after.length === 0) {
      // Unit ends at EOF without trailing newline -> blank line + `^id` (no extra trailing newline added).
      insert = `${eol}${eol}^${blockId}`;
    } else if (after === eol) {
      // Unit ends at EOF with one trailing newline -> keep final newline state.
      insert = `${eol}${eol}^${blockId}`;
    } else {
      // Inspect what follows the unit's EOL: reuse existing blank line if present.
      const afterUnitEol = after.startsWith(eol) ? after.slice(eol.length) : after;
      const hasBlankAfter = afterUnitEol.startsWith(eol) || /^[ \t]*\r?\n/.test(afterUnitEol);
      const isOnlyWhitespaceToEof = afterUnitEol.trim().length === 0;
      if (isOnlyWhitespaceToEof || hasBlankAfter) {
        // There is already a blank line (or only trailing blank lines) after the unit -> reuse it!
        insert = `${eol}${eol}^${blockId}`;
      } else {
        // Next non-blank block starts immediately on the next line -> separate both sides with blank lines.
        insert = `${eol}${eol}^${blockId}${eol}`;
      }
    }
  }

  const patched = source.slice(0, from) + insert + source.slice(to);

  // Reparse and verify structure & exact target association (fail closed!).
  const afterParsed = extractNoteBlocks(patched);
  const verified = findBlockMatch(afterParsed, blockId);
  if (verified.status !== 'found') {
    throw new Error('Block ID verification failed: marker did not attach cleanly.');
  }
  if (afterParsed.blocks.length !== beforeParsed.blocks.length) {
    throw new Error('Block ID verification failed: block structure changed unexpectedly.');
  }
  if (verified.block.kind !== block.kind || verified.block.text !== block.text) {
    throw new Error('Block ID verification failed: marker attached to a different block.');
  }

  return { from, to, insert, text: patched, id: blockId };
}

/**
 * Converts a UTF-16 offset in a raw CRLF/LF string into a CodeMirror document offset (which always uses `\n`).
 */
export function rawOffsetToCmOffset(raw: string, rawOffset: number, separator: '\n' | '\r\n'): number {
  if (separator === '\n') return rawOffset;
  let crCount = 0;
  const limit = Math.min(rawOffset, raw.length);
  for (let i = 0; i < limit; i += 1) {
    if (raw[i] === '\r' && raw[i + 1] === '\n') crCount += 1;
  }
  return rawOffset - crCount;
}

/**
 * Converts a CodeMirror document offset (`\n`-normalized) back to a raw CRLF/LF string offset.
 */
export function cmOffsetToRawOffset(cmDoc: string, cmOffset: number, separator: '\n' | '\r\n'): number {
  if (separator === '\n') return cmOffset;
  let nlCount = 0;
  const limit = Math.min(cmOffset, cmDoc.length);
  for (let i = 0; i < limit; i += 1) {
    if (cmDoc[i] === '\n') nlCount += 1;
  }
  return cmOffset + nlCount;
}
