import type { VaultFile } from '../../lib/api';
import type { SearchOptions, SearchResult, SearchStoreEntry } from '../../lib/fileSearch';
import { getFilesDelta, getTextMapDelta } from '../../lib/vaultDelta';
import type { SearchSnapshot, SearchWorkerResponse } from './fileSearch.worker';
import { scheduleSearch } from './searchWorkers';

interface TrackedFileEntry {
  file: VaultFile;
  index: number;
}

interface PersistentWorkerState {
  root: string;
  worker: Worker;
  filesByPath: Map<string, TrackedFileEntry>;
  lastFiles: readonly VaultFile[];
  lastTexts: ReadonlyMap<string, string>;
  lastExtra: ReadonlyMap<string, string>;
  exclusions: readonly string[];
}

export interface SearchWorkerSyncStats {
  initCount: number;
  unchangedHits: number;
  deltaSyncCount: number;
  fullScanCount: number;
  entriesExamined: number;
}

const syncStats: SearchWorkerSyncStats = {
  initCount: 0,
  unchangedHits: 0,
  deltaSyncCount: 0,
  fullScanCount: 0,
  entriesExamined: 0,
};

/** Returns cumulative main-thread worker sync work counters (for performance regression diagnostics). */
export function getSearchWorkerSyncStats(): Readonly<SearchWorkerSyncStats> {
  return { ...syncStats };
}

/** Resets main-thread worker sync work counters (used in tests). */
export function resetSearchWorkerSyncStats(): void {
  syncStats.initCount = 0;
  syncStats.unchangedHits = 0;
  syncStats.deltaSyncCount = 0;
  syncStats.fullScanCount = 0;
  syncStats.entriesExamined = 0;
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

function syncExclusions(state: PersistentWorkerState, exclusions: readonly string[]): void {
  if (!sameExclusions(state.exclusions, exclusions)) {
    state.exclusions = exclusions;
    state.worker.postMessage({ type: 'exclusions', exclusions });
  }
}

function ensureSyncedWorker(root: string, snapshot: SearchSnapshot): Worker {
  const { files, texts, extra, exclusions } = snapshot;
  if (!active || active.root !== root) {
    resetSearchWorker();
    const worker = new Worker(new URL('./fileSearch.worker.ts', import.meta.url), { type: 'module' });
    const filesByPath = new Map<string, TrackedFileEntry>();
    for (let i = 0; i < files.length; i += 1) {
      const file = files[i]!;
      filesByPath.set(file.path, { file, index: i });
    }
    try {
      worker.postMessage({ type: 'init', files, texts, extra, exclusions });
    } catch (err) {
      worker.terminate();
      throw err;
    }
    active = {
      root,
      worker,
      filesByPath,
      lastFiles: files,
      lastTexts: texts,
      lastExtra: extra,
      exclusions,
    };
    syncStats.initCount += 1;
    syncStats.entriesExamined += files.length;
    return worker;
  }

  // O(1) fast path: unchanged vault snapshot references across search keystrokes.
  const sameExtra = active.lastExtra === extra || (active.lastExtra.size === 0 && extra.size === 0);
  if (active.lastFiles === files && active.lastTexts === texts && sameExtra) {
    active.lastExtra = extra;
    syncStats.unchangedHits += 1;
    syncExclusions(active, exclusions);
    return active.worker;
  }

  // O(K) incremental delta sync when monotonic vault deltas are available for files and texts.
  const filesDelta = getFilesDelta(active.lastFiles, files);
  const textDelta = getTextMapDelta(active.lastTexts, texts);
  if (filesDelta !== null && textDelta !== null && !filesDelta.structuralChanged) {
    const touchedPaths = new Set<string>();
    for (const path of filesDelta.metaChangedPaths) touchedPaths.add(path);
    for (const path of textDelta.changedPaths) touchedPaths.add(path);
    for (const path of textDelta.removedPaths) touchedPaths.add(path);
    if (!sameExtra) {
      for (const [path, prevVal] of active.lastExtra) {
        if (extra.get(path) !== prevVal) touchedPaths.add(path);
      }
      for (const [path, nextVal] of extra) {
        if (active.lastExtra.get(path) !== nextVal) touchedPaths.add(path);
      }
    }

    let canUseDelta = true;
    if (files !== active.lastFiles) {
      for (const path of touchedPaths) {
        const tracked = active.filesByPath.get(path);
        if (!tracked) continue;
        const candidate = files[tracked.index];
        if (!candidate || candidate.path !== path) {
          canUseDelta = false;
          break;
        }
      }
    }

    if (canUseDelta) {
      const upserts: SearchStoreEntry[] = [];
      for (const path of touchedPaths) {
        const tracked = active.filesByPath.get(path);
        if (!tracked) continue;
        syncStats.entriesExamined += 1;
        const nextFile = files === active.lastFiles ? tracked.file : files[tracked.index]!;
        const prevText = active.lastTexts.get(path) ?? active.lastExtra.get(path);
        const nextText = texts.get(path) ?? extra.get(path);
        if (!sameFileMeta(tracked.file, nextFile) || prevText !== nextText) {
          tracked.file = nextFile;
          upserts.push({ file: nextFile, text: nextText });
        }
      }
      active.lastFiles = files;
      active.lastTexts = texts;
      active.lastExtra = extra;
      syncStats.deltaSyncCount += 1;
      if (upserts.length) active.worker.postMessage({ type: 'upsert', entries: upserts });
      syncExclusions(active, exclusions);
      return active.worker;
    }
  }

  // Fallback reconciliation for structural adds/deletes or missing delta hints (no char-by-char re-hashing).
  syncStats.fullScanCount += 1;
  const checkRemovals = files !== active.lastFiles;
  const seen = checkRemovals ? new Set<string>() : undefined;
  const upserts: SearchStoreEntry[] = [];
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i]!;
    syncStats.entriesExamined += 1;
    seen?.add(file.path);
    const nextText = texts.get(file.path) ?? extra.get(file.path);
    const prevEntry = active.filesByPath.get(file.path);
    const prevText = prevEntry ? (active.lastTexts.get(file.path) ?? active.lastExtra.get(file.path)) : undefined;
    if (!prevEntry || !sameFileMeta(prevEntry.file, file) || prevText !== nextText) {
      active.filesByPath.set(file.path, { file, index: i });
      upserts.push({ file, text: nextText });
    } else if (prevEntry.index !== i) {
      prevEntry.index = i;
    }
  }

  const removed: string[] = [];
  if (seen) {
    for (const path of active.filesByPath.keys()) {
      if (!seen.has(path)) {
        active.filesByPath.delete(path);
        removed.push(path);
      }
    }
  }

  active.lastFiles = files;
  active.lastTexts = texts;
  active.lastExtra = extra;

  if (removed.length) active.worker.postMessage({ type: 'remove', paths: removed });
  if (upserts.length) active.worker.postMessage({ type: 'upsert', entries: upserts });
  syncExclusions(active, exclusions);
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
    workerQueue = nextQueue;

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
      worker.postMessage({ type: 'query', id, options });
    });
  }, foreground);

  return () => {
    cancelled = true;
    clearTimeout(activeTimeout);
    cancelSlot?.();
    settleQueue?.();
  };
}
