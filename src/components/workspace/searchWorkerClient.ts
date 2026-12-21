import type { VaultFile } from '../../lib/api';
import type { SearchOptions, SearchResult, SearchStoreEntry } from '../../lib/fileSearch';
import type { SearchSnapshot, SearchWorkerResponse } from './fileSearch.worker';
import { scheduleSearch } from './searchWorkers';

interface PersistentWorkerState {
  root: string;
  worker: Worker;
  filesByPath: Map<string, VaultFile>;
  textSigByPath: Map<string, string | undefined>;
  exclusions: readonly string[];
}

/** Compact content fingerprint so main thread does not retain a duplicate copy of every note string. */
function textSignature(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b);
  }
  return `${text.length}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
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

function ensureSyncedWorker(root: string, snapshot: SearchSnapshot): Worker {
  const { files, texts, extra, exclusions } = snapshot;
  if (!active || active.root !== root) {
    resetSearchWorker();
    const worker = new Worker(new URL('./fileSearch.worker.ts', import.meta.url), { type: 'module' });
    const filesByPath = new Map<string, VaultFile>();
    const textSigByPath = new Map<string, string | undefined>();
    for (const file of files) {
      filesByPath.set(file.path, file);
      textSigByPath.set(file.path, textSignature(texts.get(file.path) ?? extra.get(file.path)));
    }
    active = { root, worker, filesByPath, textSigByPath, exclusions };
    worker.postMessage({ type: 'init', files, texts, extra, exclusions });
    return worker;
  }

  // Delta sync against the live worker: transfer only changed/removed paths!
  const seen = new Set<string>();
  const upserts: SearchStoreEntry[] = [];
  for (const file of files) {
    seen.add(file.path);
    const text = texts.get(file.path) ?? extra.get(file.path);
    const sig = textSignature(text);
    const prevFile = active.filesByPath.get(file.path);
    const prevSig = active.textSigByPath.get(file.path);
    if (!prevFile || !sameFileMeta(prevFile, file) || prevSig !== sig) {
      active.filesByPath.set(file.path, file);
      active.textSigByPath.set(file.path, sig);
      upserts.push({ file, text });
    }
  }
  const removed: string[] = [];
  for (const path of active.filesByPath.keys()) {
    if (!seen.has(path)) {
      active.filesByPath.delete(path);
      active.textSigByPath.delete(path);
      removed.push(path);
    }
  }

  if (removed.length) active.worker.postMessage({ type: 'remove', paths: removed });
  if (upserts.length) active.worker.postMessage({ type: 'upsert', entries: upserts });
  if (!sameExclusions(active.exclusions, exclusions)) {
    active.exclusions = exclusions;
    active.worker.postMessage({ type: 'exclusions', exclusions });
  }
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
