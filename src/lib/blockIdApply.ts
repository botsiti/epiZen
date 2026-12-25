import { extractNoteBlocks, findBlockMatch, type NoteBlock } from './blockLinks';
import {
  buildBlockIdPatch,
  generateBlockId,
  rawOffsetToCmOffset,
  type BlockIdPatch,
} from './blockIdInsert';
import { getLiveEditors } from './editorRegistry';
import { hasActiveNoteDraft, runBackgroundWrite, serializeByPath, trackSave } from './saving';
import { lineEnding } from './text';

export interface TargetIo {
  readNote: (path: string, root?: string) => Promise<string>;
  writeNoteScoped: (root: string, path: string, text: string, expected: string) => Promise<void>;
  onExternalNoteUpdated?: (path: string, text: string) => void;
  isCurrentRoot?: () => boolean;
}

export type BlockIdAssignResult =
  | { status: 'reused'; id: string }
  | {
      status: 'same-editor-patch';
      id: string;
      cmFrom: number;
      cmTo: number;
      insert: string;
      /** Exact patched raw text if caller wants to inspect. */
      patchedRaw: string;
    }
  | {
      status: 'written-target';
      id: string;
      /** Compensates ONLY this newly created marker if the source link insertion is aborted concurrently. */
      compensate: () => Promise<void>;
    }
  | { status: 'declined'; message: string };

/**
 * Ensures `block` in `targetPath` has a unique `^block-id`:
 * 1. If `block.id` is already present and unique -> reuses it immediately (zero writes).
 * 2. If `isSameEditor` -> returns a CodeMirror change spec so caller applies BOTH the block ID
 *    and the wikilink in ONE isolated undoable CodeMirror transaction.
 * 3. If a different open editor owns `targetPath`:
 *    - Declines if multiple owners, slice editor, dirty unrelated edits, pending/failed saves, or snapshot mismatch.
 *    - If one clean full-note editor owns the exact snapshot -> dispatches minimal undoable change
 *      without stealing focus, flushes via its normal conditional save, and verifies persistence.
 * 4. If `targetPath` is closed:
 *    - Reserves via `runBackgroundWrite` + `serializeByPath` + `trackSave`.
 *    - Rechecks live editors/drafts inside the queue, re-reads exact bytes, aborts if snapshot moved,
 *      writes via `writeNoteScoped` CAS, notifies vault state for still-current root, and returns a
 *      safe postimage-CAS `compensate()` closure if the source changed concurrently.
 */
export async function assignOrReuseBlockId(options: {
  root: string | undefined;
  targetPath: string;
  targetSnapshot: string;
  block: NoteBlock;
  isSameEditor: boolean;
  sameEditorSeparator?: '\n' | '\r\n';
  /** For slice editors (like Thoughts): offset of the slice start inside the full note (`0` for full note). */
  sameEditorSliceStartRaw?: number;
  sameEditorSliceEndRaw?: number;
  io?: TargetIo;
  randomBytes?: (n: number) => Uint8Array;
}): Promise<BlockIdAssignResult> {
  const {
    root,
    targetPath,
    targetSnapshot,
    block,
    isSameEditor,
    sameEditorSeparator = '\n',
    sameEditorSliceStartRaw = 0,
    sameEditorSliceEndRaw,
    io,
    randomBytes,
  } = options;

  // 1. Reuse an existing unique block ID immediately (zero writes!).
  if (block.id && !block.duplicateId) {
    return { status: 'reused', id: block.id };
  }
  if (block.duplicateId) {
    return {
      status: 'declined',
      message: `Block ID ^${block.id} appears more than once in this note. Make it unique before linking.`,
    };
  }
  if (!block.canInsertId) {
    return {
      status: 'declined',
      message: 'Cannot safely add a block ID here (check mixed line endings or block boundaries).',
    };
  }

  // 2. Same editor: compute single-transaction CodeMirror change spec.
  if (isSameEditor) {
    const parsed = extractNoteBlocks(targetSnapshot);
    const id = generateBlockId(parsed.allIds, randomBytes);
    let patch: BlockIdPatch;
    try {
      patch = buildBlockIdPatch(targetSnapshot, block, id);
    } catch (err) {
      return { status: 'declined', message: err instanceof Error ? err.message : String(err) };
    }
    const sliceEnd = sameEditorSliceEndRaw ?? targetSnapshot.length;
    if (patch.from < sameEditorSliceStartRaw || patch.to > sliceEnd) {
      return {
        status: 'declined',
        message: 'Switch to full Markdown editing to add a block ID outside Thoughts.',
      };
    }
    const sliceRaw = targetSnapshot.slice(sameEditorSliceStartRaw, sliceEnd);
    const cmFrom = rawOffsetToCmOffset(sliceRaw, patch.from - sameEditorSliceStartRaw, sameEditorSeparator);
    const cmTo = rawOffsetToCmOffset(sliceRaw, patch.to - sameEditorSliceStartRaw, sameEditorSeparator);
    return {
      status: 'same-editor-patch',
      id,
      cmFrom,
      cmTo,
      insert: patch.insert,
      patchedRaw: patch.text,
    };
  }

  // 3. Different open target note: check live editor ownership registry.
  const owners = getLiveEditors(root, targetPath);
  if (owners.length > 1) {
    return {
      status: 'declined',
      message: `Multiple editors have ${targetPath} open. Close duplicates before adding a block ID.`,
    };
  }
  if (owners.length === 1) {
    const owner = owners[0]!;
    if (owner.isSlice) {
      return {
        status: 'declined',
        message: `Finish editing ${targetPath} in full Markdown before adding a block ID.`,
      };
    }
    if (owner.isDirty() || owner.isBusyOrFailed()) {
      return {
        status: 'declined',
        message: `Finish editing ${targetPath} first so unsaved changes aren’t saved silently.`,
      };
    }
    const liveSnapshot = owner.getSnapshot();
    if (liveSnapshot !== targetSnapshot) {
      return {
        status: 'declined',
        message: `${targetPath} changed while browsing blocks. Re-open the picker to pick again.`,
      };
    }
    const parsed = extractNoteBlocks(liveSnapshot);
    const id = generateBlockId(parsed.allIds, randomBytes);
    let patch: BlockIdPatch;
    try {
      patch = buildBlockIdPatch(liveSnapshot, block, id);
    } catch (err) {
      return { status: 'declined', message: err instanceof Error ? err.message : String(err) };
    }
    const applied = owner.applyRawInsert(patch.from, patch.to, patch.insert);
    if (!applied) {
      return { status: 'declined', message: `Couldn’t insert ^${id} into ${targetPath}.` };
    }
    const persisted = await owner.flushSave();
    if (!persisted) {
      return { status: 'declined', message: `Couldn’t save ^${id} to ${targetPath}.` };
    }
    return {
      status: 'written-target',
      id,
      compensate: async () => {
        // Only undo if owner still holds our exact postimage and is clean.
        if (owner.getSnapshot() === patch.text && !owner.isDirty() && !owner.isBusyOrFailed()) {
          owner.applyRawInsert(patch.from, patch.from + patch.insert.length, '');
          await owner.flushSave();
        }
      },
    };
  }

  // 4. Closed target note: reserve via root operation gate + serializeByPath + re-read + CAS writeNoteScoped.
  if (!root || !io) {
    return { status: 'declined', message: 'Cannot write a new block ID without an open writable vault.' };
  }

  const job = runBackgroundWrite(root, () =>
    serializeByPath(root, targetPath, async (): Promise<BlockIdAssignResult> => {
      if (io.isCurrentRoot && !io.isCurrentRoot()) {
        return { status: 'declined', message: 'The open vault changed before the block ID could be saved.' };
      }
      if (getLiveEditors(root, targetPath).length > 0 || hasActiveNoteDraft(targetPath)) {
        return {
          status: 'declined',
          message: `Finish editing ${targetPath} before adding a block ID.`,
        };
      }
      const diskBytes = await io.readNote(targetPath, root);
      if (diskBytes !== targetSnapshot) {
        return {
          status: 'declined',
          message: `${targetPath} changed on disk. Re-open the picker to pick from the latest blocks.`,
        };
      }
      if (!lineEnding(diskBytes)) {
        return {
          status: 'declined',
          message: `${targetPath} has mixed line endings, so Epizen won’t modify it.`,
        };
      }
      const parsed = extractNoteBlocks(diskBytes);
      // Re-locate the exact block in the re-read bytes.
      const latestBlock = parsed.blocks.find(
        (b) => b.from === block.from && b.to === block.to && b.kind === block.kind && b.text === block.text,
      );
      if (!latestBlock) {
        return {
          status: 'declined',
          message: `${targetPath} changed on disk. Re-open the picker to pick again.`,
        };
      }
      if (latestBlock.id && !latestBlock.duplicateId) {
        return { status: 'reused', id: latestBlock.id };
      }
      const id = generateBlockId(parsed.allIds, randomBytes);
      let patch: BlockIdPatch;
      try {
        patch = buildBlockIdPatch(diskBytes, latestBlock, id);
      } catch (err) {
        return { status: 'declined', message: err instanceof Error ? err.message : String(err) };
      }
      await io.writeNoteScoped(root, targetPath, patch.text, diskBytes);
      if (!io.isCurrentRoot || io.isCurrentRoot()) {
        io.onExternalNoteUpdated?.(targetPath, patch.text);
      }
      return {
        status: 'written-target',
        id,
        compensate: async () => {
          await runBackgroundWrite(root, () =>
            serializeByPath(root, targetPath, async () => {
              if (io.isCurrentRoot && !io.isCurrentRoot()) return;
              if (getLiveEditors(root, targetPath).length > 0 || hasActiveNoteDraft(targetPath)) return;
              try {
                const nowBytes = await io.readNote(targetPath, root);
                // Only revert if the file still holds our exact postimage and the marker is still our exact block!
                if (nowBytes !== patch.text) return;
                if (findBlockMatch(nowBytes, id).status !== 'found') return;
                await io.writeNoteScoped(root, targetPath, diskBytes, patch.text);
                if (!io.isCurrentRoot || io.isCurrentRoot()) {
                  io.onExternalNoteUpdated?.(targetPath, diskBytes);
                }
              } catch {
                // If bytes moved or CAS refused, keep the marker safely rather than risking data loss.
              }
            }),
          );
        },
      };
    }),
  );

  void trackSave(
    job.then(
      () => undefined,
      () => targetPath,
    ),
    'note',
    targetPath,
  );

  const outcome = await job;
  if (outcome.status === 'skipped') {
    return {
      status: 'declined',
      message: 'Wait for the current vault sync or file action to finish before adding a block ID.',
    };
  }
  return outcome.value;
}
