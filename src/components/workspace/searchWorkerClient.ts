import type { VaultFile } from '../../lib/api';
import type { SearchOptions, SearchResult, SearchStoreEntry } from '../../lib/fileSearch';
import { getFilesDelta, getTextMapDelta } from '../../lib/vaultDelta';
import type { SearchSnapshot, SearchWorkerResponse } from './fileSearch.worker';
import { scheduleSearch } from './searchWorkers';

interface PersistentWorkerState {
  root: string;
  worker: Worker;
  // These are the app's immutable inputs, shared by reference. Keep one snapshot
  // so unchanged queries do no vault work and text comparisons are exact.
  snapshot: SearchSnapshot;
  positions: Map<string, number>;
}

let active: PersistentWorkerState | undefined;
let nextRequestId = 1;
// Serialize queries on the single persistent worker so in-flight responses always match cleanly.
let workerQueue: Promise<void> = Promise.resolve();

function sameExclusions(a: readonly string[], b: readonly string[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function sameFileMeta(a: VaultFile, b: VaultFile): boolean {
  return a === b || (a.path === b.path && a.kind === b.kind && a.modified === b.modified && a.created === b.created && a.size === b.size);
}

/** Terminates the persistent search worker and clears its synced delta state (on vault close, timeout, or tests). */
export function resetSearchWorker() {
  if (active) {
    active.worker.terminate();
    active = undefined;
  }
}

function indexPaths(files: VaultFile[]) {
  const positions = new Map<string, number>();
  for (let i = 0; i < files.length; i++) positions.set(files[i]!.path, i);
  return positions;
}

function syncEntries(state: PersistentWorkerState, next: SearchSnapshot) {
  const prev = state.snapshot;
  const files = getFilesDelta(prev.files, next.files);
  const texts = getTextMapDelta(prev.texts, next.texts);
  const sameExtra = prev.extra === next.extra || (!prev.extra.size && !next.extra.size);
  const upserts: SearchStoreEntry[] = [];

  const reconcile = (file: VaultFile, oldIndex?: number) => {
    const text = next.texts.get(file.path) ?? next.extra.get(file.path);
    if (oldIndex !== undefined && sameFileMeta(prev.files[oldIndex]!, file)
        && (prev.texts.get(file.path) ?? prev.extra.get(file.path)) === text) return;
    upserts.push({ file, text });
  };

  if (files && texts && sameExtra) {
    // Metadata overlays keep the same file order. Even several rapid saves
    // require looking at only the affected paths.
    const touched = new Set([...files.metaChangedPaths, ...texts.changedPaths, ...texts.removedPaths]);
    for (const path of touched) {
      const index = state.positions.get(path);
      if (index !== undefined) reconcile(next.files[index]!, index);
    }
  } else {
    // Structural updates, hydration and folder changes may have unrelated
    // snapshots. Compare exact values once instead of hashing all note bodies.
    for (const file of next.files) reconcile(file, state.positions.get(file.path));
    if (prev.files !== next.files) {
      const positions = indexPaths(next.files);
      const removed = Array.from(state.positions.keys()).filter((path) => !positions.has(path));
      if (removed.length) state.worker.postMessage({ type: 'remove', paths: removed });
      state.positions = positions;
    }
  }
  if (upserts.length) state.worker.postMessage({ type: 'upsert', entries: upserts });
}

function ensureSyncedWorker(root: string, snapshot: SearchSnapshot): Worker {
  const { files, texts, extra, exclusions } = snapshot;
  if (!active || active.root !== root) {
    resetSearchWorker();
    const worker = new Worker(new URL('./fileSearch.worker.ts', import.meta.url), { type: 'module' });
    active = { root, worker, snapshot, positions: indexPaths(files) };
    worker.postMessage({ type: 'init', files, texts, extra, exclusions });
    return worker;
  }

  const prev = active.snapshot;
  if (prev.files !== files || prev.texts !== texts || prev.extra !== extra) syncEntries(active, snapshot);
  if (!sameExclusions(prev.exclusions, exclusions)) active.worker.postMessage({ type: 'exclusions', exclusions });
  active.snapshot = snapshot;
  return active.worker;
}

export interface SearchRunRequest {
  root: string;
  snapshot: SearchSnapshot;
  options: SearchOptions;
  timeoutMs: number;
  foreground: boolean;
  onResult: (result: SearchResult) => void;
}

/**
 * Runs a query against the vault-scoped persistent delta-synced Search Worker.
 * Returns a cancel function that releases queued slots and suppresses stale results.
 */
export function runPersistentSearch({ root, snapshot, options, timeoutMs, foreground, onResult }: SearchRunRequest): () => void {
  let cancelled = false;
  let activeTimeout: ReturnType<typeof setTimeout> | undefined;
  let settleQueue: (() => void) | undefined;

  const cancelSlot = scheduleSearch((releaseSlot) => {
    if (cancelled) {
      releaseSlot();
      return;
    }
    const previous = workerQueue;
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
      clearTimeout(activeTimeout);
      settleQueue?.();
      releaseSlot();
    };
    const nextQueue = new Promise<void>((resolve) => { settleQueue = resolve; });
    // Cancelling a waiting query must not allow the next query to steal
    // the still-running predecessor's message handler.
    workerQueue = previous.then(() => nextQueue);

    void previous.then(() => {
      if (cancelled) {
        release();
        return;
      }
      const id = nextRequestId++;
      let worker: Worker;
      try {
        worker = ensureSyncedWorker(root, snapshot);
      } catch {
        resetSearchWorker();
        release();
        if (!cancelled) onResult({ matches: [], error: 'The search worker could not start.' });
        return;
      }

      activeTimeout = setTimeout(() => {
        if (cancelled) return;
        // Terminate stuck worker (e.g. pathological regex) so subsequent searches respawn cleanly.
        if (active?.worker === worker) resetSearchWorker();
        else worker.terminate();
        release();
        onResult({ matches: [], error: 'Search took too long. Narrow the query and try again.' });
      }, timeoutMs);

      worker.onmessage = (event: MessageEvent<SearchWorkerResponse>) => {
        const data = event.data;
        if (data && typeof data === 'object' && 'id' in data && 'result' in data) {
          if (data.id !== id) return;
          release();
          if (!cancelled) onResult(data.result);
          return;
        }
        // Compatibility with test mocks posting raw SearchResult.
        release();
        if (!cancelled) onResult(data);
      };
      worker.onerror = () => {
        if (active?.worker === worker) resetSearchWorker();
        else worker.terminate();
        release();
        if (!cancelled) onResult({ matches: [], error: 'The search worker could not finish this query.' });
      };
      try {
        worker.postMessage({ type: 'query', id, options });
      } catch {
        if (active?.worker === worker) resetSearchWorker();
        release();
        if (!cancelled) onResult({ matches: [], error: 'The search worker could not finish this query.' });
      }
    });
  }, foreground);

  return () => {
    cancelled = true;
    clearTimeout(activeTimeout);
    cancelSlot?.();
    settleQueue?.();
  };
}
