/**
 * Root/path registry of mounted writable note editors (`NoteEditor`, inline `ThoughtsEditor`,
 * and floating `HoverNotePopover`). Coordinates safe `^block-id` insertion, single-active-writer
 * focus flushes, and live external-sync broadcasts so sibling editors on the same note converge
 * over exact-content CAS saves with zero phantom disk conflicts.
 */
export type EditorRole = 'main' | 'thoughts-slice' | 'hover';

export interface ExternalSyncMeta {
  /** Previous persisted baseline replaced by `nextText` on disk, when known. */
  previousBaseline?: string;
  /** Optional handoff identity so an in-flight write from a promoted popover advances the recipient's baseline cleanly. */
  handoffToken?: symbol;
}

export interface RegisteredEditor {
  root: string | undefined;
  path: string;
  /** Surface role owning this editor instance. */
  role: EditorRole;
  /** True for slice editors like `ThoughtsEditor` that do not own the entire note file. */
  isSlice: boolean;
  /** Returns the current full raw text (with original line endings) if writable. */
  getSnapshot: () => string;
  /** True when the editor has unsaved local edits. */
  isDirty: () => boolean;
  /** True when a save is currently in flight or a previous save failed. */
  isBusyOrFailed: () => boolean;
  /** True specifically when a previous save failed and an unsaved conflict draft is held in memory. */
  hasFailure?: () => boolean;
  /** Applies a minimal undoable raw-offset insertion without stealing focus. Returns false if rejected. */
  applyRawInsert: (rawFrom: number, rawTo: number, insert: string) => boolean;
  /** Syncs a clean sibling editor to a newly persisted full-note text without triggering a save loop. */
  applyExternalSync?: (nextText: string, meta?: ExternalSyncMeta) => boolean;
  /** Flushes through the editor's normal conditional save; resolves to whether persistence succeeded. */
  flushSave: () => Promise<boolean>;
}

const registry = new Map<symbol, RegisteredEditor>();

export function registerLiveEditor(entry: RegisteredEditor): () => void {
  const token = Symbol(`${entry.root ?? ''}:${entry.path}`);
  registry.set(token, entry);
  return () => {
    registry.delete(token);
  };
}

export function getLiveEditors(root: string | undefined, path: string): RegisteredEditor[] {
  const norm = path.normalize('NFC').toLowerCase();
  const out: RegisteredEditor[] = [];
  for (const entry of registry.values()) {
    if ((entry.root ?? '') === (root ?? '') && entry.path.normalize('NFC').toLowerCase() === norm) {
      out.push(entry);
    }
  }
  return out;
}

/** Recheck the live drafts after waiting for all the other close handlers. */
export function hasUnsavedEditor(): boolean {
  for (const editor of registry.values()) {
    if (editor.isDirty() || editor.isBusyOrFailed()) return true;
  }
  return false;
}

export function hasLiveEditor(root: string | undefined, path: string): boolean {
  return getLiveEditors(root, path).length > 0;
}

/**
 * Broadcasts a newly persisted full-note snapshot to all other mounted editors on `(root, path)`.
 * Returns how many sibling editors accepted the sync.
 */
export function broadcastExternalSync(
  root: string | undefined,
  path: string,
  nextText: string,
  source?: RegisteredEditor,
  meta?: ExternalSyncMeta,
): number {
  let synced = 0;
  for (const entry of getLiveEditors(root, path)) {
    if (entry === source) continue;
    if (entry.applyExternalSync?.(nextText, meta)) synced += 1;
  }
  return synced;
}

/**
 * Flushes sibling live editors on `(root, path)` that have dirty or in-flight changes before
 * another editor reads or takes write ownership. Resolves to `true` when every flushed sibling
 * persisted cleanly.
 */
export async function flushLiveEditors(
  root: string | undefined,
  path: string,
  options?: { exclude?: RegisteredEditor; dirtyOnly?: boolean },
): Promise<boolean> {
  const dirtyOnly = options?.dirtyOnly ?? true;
  const targets = getLiveEditors(root, path).filter(
    (entry) => entry !== options?.exclude && (!dirtyOnly || entry.isDirty() || entry.isBusyOrFailed()),
  );
  if (!targets.length) return true;
  const results = await Promise.all(targets.map((entry) => entry.flushSave()));
  return results.every(Boolean);
}
