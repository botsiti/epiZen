/**
 * Saves that must finish before the app closes, plus per-path active draft/save
 * registration so background/agent writes never clobber open editors or in-flight mutations.
 */
type SaveKind = 'note' | 'preferences';
export type DraftState = 'editing' | 'dirty' | 'saving' | 'unsaved';

const flushes = new Map<() => Promise<string | undefined>, SaveKind>();
const inflight = new Map<Promise<string | undefined>, SaveKind>();
const pathQueues = new Map<string, Promise<unknown>>();
const inflightPaths = new Map<Promise<string | undefined>, string>();
const activeDrafts = new Map<symbol, { path: string; state: DraftState }>();

/** Registers a flush; returns a function that removes it. */
export function flushBeforeClose(flush: () => Promise<string | undefined>, kind: SaveKind = 'note'): () => void {
  flushes.set(flush, kind);
  return () => flushes.delete(flush);
}

/** Keeps a save that is already under way in what `flushAll` waits for, until it lands. */
export function trackSave(save: Promise<string | undefined>, kind: SaveKind = 'note', path?: string): Promise<string | undefined> {
  inflight.set(save, kind);
  if (path) inflightPaths.set(save, path);
  void save.finally(() => {
    inflight.delete(save);
    inflightPaths.delete(save);
  });
  return save;
}

/** Registers an open note editor or inline draft for a vault-relative path. */
export function registerNoteDraft(path: string, initial: DraftState = 'editing') {
  const token = Symbol(path);
  activeDrafts.set(token, { path, state: initial });
  return {
    update(state: DraftState) {
      if (activeDrafts.has(token)) activeDrafts.set(token, { path, state });
    },
    release() {
      activeDrafts.delete(token);
    },
  };
}

/** Returns all note paths currently open in an editor, holding unsaved edits, or saving. */
export function busyNotePaths(): Set<string> {
  const paths = new Set<string>();
  for (const entry of activeDrafts.values()) paths.add(entry.path);
  for (const path of inflightPaths.values()) paths.add(path);
  return paths;
}

/** Whether any editor, inline control, or in-flight save currently owns `path`. */
export function isNotePathBusy(path: string): boolean {
  for (const entry of activeDrafts.values()) if (entry.path === path) return true;
  for (const busy of inflightPaths.values()) if (busy === path) return true;
  for (const key of pathQueues.keys()) if (key.endsWith(`\0${path}`)) return true;
  return false;
}

const PRIORITY: Record<DraftState, number> = { editing: 1, saving: 2, dirty: 3, unsaved: 4 };

/** Highest-priority active draft state for `path`, if any. */
export function noteDraftState(path: string): DraftState | undefined {
  let state: DraftState | undefined;
  for (const entry of activeDrafts.values()) {
    if (entry.path === path && (!state || PRIORITY[entry.state] > PRIORITY[state])) state = entry.state;
  }
  if (!state) {
    for (const busy of inflightPaths.values()) if (busy === path) return 'saving';
  }
  return state;
}

/** Runs every registered save and waits for those under way. Resolves to the notes that couldn't be saved, sorted. */
export async function flushAll(kind?: SaveKind): Promise<string[]> {
  const work: Promise<string | undefined>[] = [];
  for (const [flush, owner] of flushes) if (!kind || owner === kind) work.push(flush());
  for (const [save, owner] of inflight) if (!kind || owner === kind) work.push(save);
  const results = await Promise.all(work);
  return [...new Set(results.filter((path): path is string => path !== undefined))].sort();
}

/**
 * Resolves once every save under way has landed, failed or not. A note that opens again (in
 * another tab, or back in its own) reads after its editor's last save, never the text before it.
 */
export async function whenSaved(): Promise<void> {
  await Promise.allSettled([...inflight.keys(), ...pathQueues.values()]);
}

/** Resolves once all per-path serialized note writes currently queued have settled. */
export async function whenPathQueuesIdle(): Promise<void> {
  await Promise.allSettled([...pathQueues.values()]);
}

/**
 * Serializes note writes targeting the same `(root, path)` across all frontend writers
 * (NoteView, NoteEditor, useNoteWriter, App.editNote, BasesProvider, ControlBridge) so
 * independent surfaces editing the same Daily Note never race on disk.
 */
export function serializeByPath<T>(root: string | undefined, path: string, work: () => Promise<T>): Promise<T> {
  const key = `${root ?? ''}\0${path}`;
  const previous = pathQueues.get(key) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(work);
  const tail = run.then(() => undefined, () => undefined);
  pathQueues.set(key, tail);
  void tail.finally(() => {
    if (pathQueues.get(key) === tail) pathQueues.delete(key);
  });
  return run;
}

/** True when a conditional write rejected because the file on disk moved since it was read. */
export function isDiskConflict(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /changed (?:on disk|outside epizen)/i.test(message);
}
