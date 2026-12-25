/**
 * Root/path registry of mounted writable note editors (`NoteEditor` and inline `ThoughtsEditor`).
 * Used by safe `^block-id` insertion so an open clean target note is updated through its owning
 * editor (without focus steal) + normal conditional save, and dirty/slice/multi-owner targets are
 * never silently clobbered behind an editor's back.
 */
export interface RegisteredEditor {
  root: string | undefined;
  path: string;
  /** True for slice editors like `ThoughtsEditor` that do not own the entire note file. */
  isSlice: boolean;
  /** Returns the current full raw text (with original line endings) if writable. */
  getSnapshot: () => string;
  /** True when the editor has unsaved local edits. */
  isDirty: () => boolean;
  /** True when a save is currently in flight or a previous save failed. */
  isBusyOrFailed: () => boolean;
  /** Applies a minimal undoable raw-offset insertion without stealing focus. Returns false if rejected. */
  applyRawInsert: (rawFrom: number, rawTo: number, insert: string) => boolean;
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

export function hasLiveEditor(root: string | undefined, path: string): boolean {
  return getLiveEditors(root, path).length > 0;
}
