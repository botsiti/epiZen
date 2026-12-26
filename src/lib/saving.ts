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

/** Whether any open editor or inline draft (excluding serialized path queues) currently owns `path`. */
export function hasActiveNoteDraft(path: string): boolean {
  for (const entry of activeDrafts.values()) if (entry.path === path) return true;
  return false;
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

/**
 * Resolves once queued and in-flight saves targeting `(root, path)` have settled, without waiting
 * on unrelated files. When `root` is omitted, matches any vault root for `path`.
 */
export async function whenPathSaved(root: string | undefined, path: string): Promise<void> {
  const norm = path.normalize('NFC').toLowerCase();
  const seen = new Set<Promise<unknown>>();
  for (;;) {
    const pending: Promise<unknown>[] = [];
    for (const [key, promise] of pathQueues) {
      if (seen.has(promise)) continue;
      const sep = key.indexOf('\0');
      if (sep < 0) continue;
      const keyRoot = key.slice(0, sep);
      const keyPath = key.slice(sep + 1);
      if (root !== undefined && keyRoot !== root) continue;
      if (keyPath.normalize('NFC').toLowerCase() === norm) {
        seen.add(promise);
        pending.push(promise);
      }
    }
    for (const [save, inflightPath] of inflightPaths) {
      if (seen.has(save)) continue;
      if (inflightPath.normalize('NFC').toLowerCase() === norm) {
        seen.add(save);
        pending.push(save);
      }
    }
    if (!pending.length) return;
    await Promise.allSettled(pending);
  }
}

/** Resolves once per-path serialized note writes currently queued (for `root` or all) have settled. */
export async function whenPathQueuesIdle(root?: string): Promise<void> {
  if (root === undefined) {
    await Promise.allSettled([...pathQueues.values()]);
    return;
  }
  const prefix = `${root}\0`;
  const pending: Promise<unknown>[] = [];
  for (const [key, promise] of pathQueues) {
    if (key.startsWith(prefix)) pending.push(promise);
  }
  if (pending.length) await Promise.allSettled(pending);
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

/**
 * Root-scoped vault operation gate shared across Git sync, vault switch/move, file management,
 * and background writes (auto daily note creation, closed-target block IDs).
 *
 * Exclusive operations stop admission of new background writes immediately, wait for active
 * background writes and queued path writes for the root to drain, run their work (including
 * post-sync refresh), and then resume admission.
 */
const GLOBAL_VAULT_SCOPE = '*';
const exclusiveOperations = new Map<string, number>();
const activeBackgroundWrites = new Map<string, Set<Promise<void>>>();

function scopeKey(root?: string): string {
  return root && root.length > 0 ? root : GLOBAL_VAULT_SCOPE;
}

/** True when an exclusive vault operation (sync, switch/move, rename/delete) holds `root` or all vaults. */
export function isVaultOperationActive(root?: string): boolean {
  if ((exclusiveOperations.get(GLOBAL_VAULT_SCOPE) ?? 0) > 0) return true;
  if (root === undefined) {
    for (const count of exclusiveOperations.values()) if (count > 0) return true;
    return false;
  }
  return (exclusiveOperations.get(root) ?? 0) > 0;
}

/**
 * Waits until all currently running background writes for `root` (or all vaults if omitted) settle.
 */
export async function whenBackgroundWritesIdle(root?: string): Promise<void> {
  const pending: Promise<void>[] = [];
  if (root === undefined) {
    for (const set of activeBackgroundWrites.values()) pending.push(...set);
  } else {
    const set = activeBackgroundWrites.get(root);
    if (set) pending.push(...set);
  }
  if (pending.length) await Promise.allSettled(pending);
}

/**
 * Runs a background write for `root` unless an exclusive vault operation is active.
 * While running, any incoming exclusive operation waits for this write to finish before mutating disk.
 */
export async function runBackgroundWrite<T>(
  root: string,
  work: () => Promise<T>,
): Promise<{ status: 'done'; value: T } | { status: 'skipped' }> {
  if (!root || isVaultOperationActive(root)) return { status: 'skipped' };
  let releaseDone!: () => void;
  const done = new Promise<void>((resolve) => {
    releaseDone = resolve;
  });
  let set = activeBackgroundWrites.get(root);
  if (!set) {
    set = new Set();
    activeBackgroundWrites.set(root, set);
  }
  set.add(done);
  try {
    const value = await work();
    return { status: 'done', value };
  } finally {
    set.delete(done);
    if (set.size === 0) activeBackgroundWrites.delete(root);
    releaseDone();
  }
}

/**
 * Acquires the exclusive vault operation gate for `root` (or globally when `root` is undefined),
 * stops new background write admission, drains in-flight background writes and path queues,
 * runs `work`, and releases the gate in `finally`.
 */
export async function runExclusiveVaultOperation<T>(
  root: string | undefined,
  work: () => Promise<T>,
  busyMessage = 'Wait for the current vault operation to finish.',
): Promise<T> {
  const key = scopeKey(root);
  const blocked =
    key === GLOBAL_VAULT_SCOPE ? isVaultOperationActive(undefined) : isVaultOperationActive(key);
  if (blocked) throw new Error(busyMessage);
  exclusiveOperations.set(key, (exclusiveOperations.get(key) ?? 0) + 1);
  try {
    await whenBackgroundWritesIdle(key === GLOBAL_VAULT_SCOPE ? undefined : key);
    await whenPathQueuesIdle(key === GLOBAL_VAULT_SCOPE ? undefined : key);
    return await work();
  } finally {
    const next = (exclusiveOperations.get(key) ?? 1) - 1;
    if (next <= 0) exclusiveOperations.delete(key);
    else exclusiveOperations.set(key, next);
  }
}

/** True when a vault create call failed because a file already exists at the destination. */
export function isAlreadyExistsError(error: unknown): boolean {
  if (typeof error === 'object' && error !== null && 'code' in error && (error as { code?: unknown }).code === 'Exists') {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return /already exists/i.test(message);
}
