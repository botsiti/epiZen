/**
 * Saves that must finish before the app closes. Each open editor registers a flush, and a save
 * an editor started as it closed is tracked until it lands. Each resolves to its note's path if
 * the note couldn't be saved.
 */
type SaveKind = 'note' | 'preferences';
const flushes = new Map<() => Promise<string | undefined>, SaveKind>();
const inflight = new Map<Promise<string | undefined>, SaveKind>();

/** Registers a flush; returns a function that removes it. */
export function flushBeforeClose(flush: () => Promise<string | undefined>, kind: SaveKind = 'note'): () => void {
  flushes.set(flush, kind);
  return () => flushes.delete(flush);
}

/** Keeps a save that is already under way in what `flushAll` waits for, until it lands. */
export function trackSave(save: Promise<string | undefined>, kind: SaveKind = 'note'): Promise<string | undefined> {
  inflight.set(save, kind);
  void save.finally(() => inflight.delete(save));
  return save;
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
  await Promise.allSettled([...inflight.keys()]);
}
