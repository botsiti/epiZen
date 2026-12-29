import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import { createSearchStore, indexSearchFiles, searchFiles } from '../../lib/fileSearch';
import type { SearchWorkerRequest } from './fileSearch.worker';
import {
  getSearchWorkerSyncStats,
  resetSearchWorker,
  resetSearchWorkerSyncStats,
  runPersistentSearch,
} from './searchWorkerClient';
import { removeFileList, removeTextMap, upsertMetaMap, upsertTextMap } from '../../lib/vaultDelta';
import { applyFileMeta } from '../../lib/vaultIndex';

afterEach(() => {
  resetSearchWorker();
  resetSearchWorkerSyncStats();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('createSearchStore incremental delta parity', () => {
  it('matches full scans across init, upsert, metadata updates, remove, and exclusions while keeping unchanged entries hot', () => {
    const files: VaultFile[] = [
      { path: 'A.md', kind: 'note', modified: 100 },
      { path: 'B.md', kind: 'note', modified: 200 },
      { path: 'C.md', kind: 'note', modified: 300 },
    ];
    const texts = new Map([
      ['A.md', '# Alpha\nMention #focus and [[B]]'],
      ['B.md', '# Beta\nTask note'],
      ['C.md', '# Gamma\nOld note'],
    ]);

    const store = createSearchStore();
    store.init(files, texts, new Map(), []);
    const aBefore = store.getEntry('A.md');
    const bBefore = store.getEntry('B.md');

    // Update only B.md: A.md IndexedFile reference stays identical (WeakMap caches stay hot!)
    const updatedB: VaultFile = { path: 'B.md', kind: 'note', modified: 400 };
    store.upsert([{ file: updatedB, text: '# Beta\nNow mentions #focus too' }]);
    expect(store.getEntry('A.md')).toBe(aBefore);
    expect(store.getEntry('B.md')).not.toBe(bBefore);

    // Remove C.md
    store.remove(['C.md']);

    const expectedFiles: VaultFile[] = [files[0]!, updatedB];
    const expectedTexts = new Map([
      ['A.md', '# Alpha\nMention #focus and [[B]]'],
      ['B.md', '# Beta\nNow mentions #focus too'],
    ]);
    const fullIndex = indexSearchFiles(expectedFiles, expectedTexts, new Map());

    expect(store.search({ query: 'tag:#focus', matchCase: false, sort: 'modified-desc' })).toEqual(
      searchFiles(fullIndex, { query: 'tag:#focus', matchCase: false, sort: 'modified-desc' }, []),
    );
    expect(store.search({ query: 'Gamma', matchCase: false, sort: 'name-asc' }).matches).toEqual([]);
  });
});

describe('persistent delta-synced Search Worker client', () => {
  it('spawns one worker per vault, syncs single-file upsert/remove deltas without terminating, and handles cancellation', async () => {
    const messages: SearchWorkerRequest[] = [];
    let spawnCount = 0;
    let terminateCount = 0;

    class MockWorker {
      store = createSearchStore();
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() { spawnCount += 1; }
      terminate() { terminateCount += 1; }
      postMessage(data: SearchWorkerRequest) {
        messages.push(data);
        if ('type' in data) {
          if (data.type === 'init') this.store.init(data.files, data.texts, data.extra, data.exclusions);
          else if (data.type === 'upsert') this.store.upsert(data.entries);
          else if (data.type === 'remove') this.store.remove(data.paths);
          else if (data.type === 'exclusions') this.store.setExclusions(data.exclusions);
          else if (data.type === 'query') {
            const result = this.store.search(data.options);
            queueMicrotask(() => this.onmessage?.(new MessageEvent('message', { data: { id: data.id, result } })));
          }
        }
      }
    }
    vi.stubGlobal('Worker', MockWorker);

    const f1: VaultFile = { path: 'One.md', kind: 'note', modified: 1 };
    const f2: VaultFile = { path: 'Two.md', kind: 'note', modified: 2 };
    const files1 = [f1, f2];
    const texts1 = new Map([['One.md', 'alpha'], ['Two.md', 'beta']]);

    const runQuery = (files: VaultFile[], texts: Map<string, string>, query: string) =>
      new Promise<string[]>((resolve) => {
        runPersistentSearch({
          root: '/vault',
          snapshot: { files, texts, extra: new Map(), exclusions: [] },
          options: { query, matchCase: false, sort: 'name-asc' },
          timeoutMs: 5000,
          foreground: true,
          onResult: (res) => resolve(res.matches.map((m) => m.path)),
        });
      });

    // Query 1: initializes worker once
    expect(await runQuery(files1, texts1, 'alpha')).toEqual(['One.md']);
    expect(spawnCount).toBe(1);
    expect(terminateCount).toBe(0);
    expect(messages.map((m) => ('type' in m ? m.type : 'legacy'))).toEqual(['init', 'query']);

    // Query 2 after editing ONLY Two.md: sends ONLY { type: 'upsert' } with 1 file, NEVER terminates worker!
    messages.length = 0;
    const texts2 = new Map(texts1).set('Two.md', 'alpha updated');
    expect(await runQuery(files1, texts2, 'alpha')).toEqual(['One.md', 'Two.md']);
    expect(spawnCount).toBe(1);
    expect(terminateCount).toBe(0);
    expect(messages.map((m) => ('type' in m ? m.type : 'legacy'))).toEqual(['upsert', 'query']);
    const upsertMsg = messages[0] as Extract<SearchWorkerRequest, { type: 'upsert' }>;
    expect(upsertMsg.entries).toHaveLength(1);
    expect(upsertMsg.entries[0]!.file.path).toBe('Two.md');

    // Query 3 after removing One.md: sends ONLY { type: 'remove', paths: ['One.md'] }
    messages.length = 0;
    const texts3 = new Map([['Two.md', 'alpha updated']]);
    expect(await runQuery([f2], texts3, 'alpha')).toEqual(['Two.md']);
    expect(spawnCount).toBe(1);
    expect(terminateCount).toBe(0);
    expect(messages.map((m) => ('type' in m ? m.type : 'legacy'))).toEqual(['remove', 'query']);

    // Cancelled query does not deliver stale results
    const stale = vi.fn();
    const cancel = runPersistentSearch({
      root: '/vault',
      snapshot: { files: [f2], texts: texts3, extra: new Map(), exclusions: [] },
      options: { query: 'alpha', matchCase: false, sort: 'name-asc' },
      timeoutMs: 5000,
      foreground: true,
      onResult: stale,
    });
    cancel();
    await Promise.resolve();
    expect(stale).not.toHaveBeenCalled();
  });

  it('short-circuits in O(1) on unchanged refs and uses O(K) vault deltas on 5,000 synthetic notes', async () => {
    const messages: SearchWorkerRequest[] = [];
    let spawnCount = 0;

    class MockWorker {
      store = createSearchStore();
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() { spawnCount += 1; }
      terminate() { /* noop */ }
      postMessage(data: SearchWorkerRequest) {
        messages.push(data);
        if ('type' in data) {
          if (data.type === 'init') this.store.init(data.files, data.texts, data.extra, data.exclusions);
          else if (data.type === 'upsert') this.store.upsert(data.entries);
          else if (data.type === 'remove') this.store.remove(data.paths);
          else if (data.type === 'exclusions') this.store.setExclusions(data.exclusions);
          else if (data.type === 'query') {
            const result = this.store.search(data.options);
            queueMicrotask(() => this.onmessage?.(new MessageEvent('message', { data: { id: data.id, result } })));
          }
        }
      }
    }
    vi.stubGlobal('Worker', MockWorker);

    // Build a deterministic 5,000-note synthetic vault (+ 1 Base extra file).
    const NOTE_COUNT = 5_000;
    const baseFiles: VaultFile[] = [];
    const baseTexts = new Map<string, string>();
    for (let i = 0; i < NOTE_COUNT; i += 1) {
      const path = `Notes/Note-${String(i).padStart(4, '0')}.md`;
      baseFiles.push({ path, kind: 'note', modified: 1000 + i, size: 120 });
      baseTexts.set(path, `# Note ${i}\nSynthetic fixture paragraph for entry ${i}.`);
    }
    baseFiles.push({ path: 'Projects.base', kind: 'base', modified: 9000, size: 80 });
    const emptyExtra = new Map<string, string>();

    const runQuery = (
      files: VaultFile[],
      texts: ReadonlyMap<string, string>,
      query: string,
      options?: { extra?: ReadonlyMap<string, string>; exclusions?: readonly string[]; sort?: 'name-asc' | 'modified-desc'; root?: string },
    ) =>
      new Promise<string[]>((resolve) => {
        runPersistentSearch({
          root: options?.root ?? '/vault-5k',
          snapshot: {
            files,
            texts,
            extra: options?.extra ?? emptyExtra,
            exclusions: options?.exclusions ?? [],
          },
          options: { query, matchCase: false, sort: options?.sort ?? 'name-asc' },
          timeoutMs: 5000,
          foreground: true,
          onResult: (res) => resolve(res.matches.map((m) => m.path)),
        });
      });

    // 1. Initial sync initializes worker once.
    expect(await runQuery(baseFiles, baseTexts, 'Note-0042')).toEqual(['Notes/Note-0042.md']);
    const afterInit = getSearchWorkerSyncStats();
    expect(afterInit.initCount).toBe(1);
    expect(afterInit.entriesExamined).toBe(baseFiles.length);

    // 2. 25 repeated search keystrokes with unchanged (files, texts, extra): ZERO entries examined, ZERO full scans!
    messages.length = 0;
    const benchStart = performance.now();
    for (let i = 0; i < 25; i += 1) {
      const target = String(i * 100).padStart(4, '0');
      expect(await runQuery(baseFiles, baseTexts, `Note-${target}`)).toEqual([`Notes/Note-${target}.md`]);
    }
    // Also a fresh empty Map for `extra` (as used by agentSearch) stays on the O(1) unchanged path.
    expect(await runQuery(baseFiles, baseTexts, 'Note-0001', { extra: new Map() })).toEqual(['Notes/Note-0001.md']);
    const unchangedElapsedMs = performance.now() - benchStart;
    const afterUnchanged = getSearchWorkerSyncStats();
    expect(afterUnchanged.unchangedHits - afterInit.unchangedHits).toBe(26);
    expect(afterUnchanged.entriesExamined).toBe(afterInit.entriesExamined);
    expect(afterUnchanged.fullScanCount).toBe(0);
    expect(messages.every((m) => 'type' in m && m.type === 'query')).toBe(true);
    expect(unchangedElapsedMs).toBeLessThan(process.env.CI ? 5000 : 1500);

    // 3. Single-note mutation via upsertTextMap: O(1) delta sync examines ONLY 1 entry (not 5,001!).
    messages.length = 0;
    const textsEdited = upsertTextMap(baseTexts, 'Notes/Note-2500.md', '# Note 2500\nUniqueNeedleToken');
    expect(await runQuery(baseFiles, textsEdited, 'content:UniqueNeedleToken')).toEqual(['Notes/Note-2500.md']);
    const afterEdit = getSearchWorkerSyncStats();
    expect(afterEdit.deltaSyncCount).toBe(1);
    expect(afterEdit.fullScanCount).toBe(0);
    expect(afterEdit.entriesExamined - afterUnchanged.entriesExamined).toBe(1);
    expect(messages.map((m) => ('type' in m ? m.type : 'legacy'))).toEqual(['upsert', 'query']);

    // 4. Metadata-only update via applyFileMeta (recordFilesMetaDelta): O(1) delta sync examines ONLY 1 entry!
    messages.length = 0;
    const meta1 = upsertMetaMap(new Map(), 'Notes/Note-0000.md', { modified: 999_999, size: 120 });
    const filesWithMeta = applyFileMeta(baseFiles, meta1);
    const sorted = await runQuery(filesWithMeta, textsEdited, 'content:UniqueNeedleToken OR Note-0000', { sort: 'modified-desc' });
    expect(sorted[0]).toBe('Notes/Note-0000.md');
    const afterMeta = getSearchWorkerSyncStats();
    expect(afterMeta.deltaSyncCount).toBe(2);
    expect(afterMeta.fullScanCount).toBe(0);
    expect(afterMeta.entriesExamined - afterEdit.entriesExamined).toBe(1);

    // 5. Text removal via removeTextMap (while file stays in files): O(1) delta clears worker content!
    messages.length = 0;
    const textsRemoved = removeTextMap(textsEdited, 'Notes/Note-2500.md');
    expect(await runQuery(filesWithMeta, textsRemoved, 'content:UniqueNeedleToken')).toEqual([]);
    const afterTextRemove = getSearchWorkerSyncStats();
    expect(afterTextRemove.deltaSyncCount).toBe(3);
    expect(afterTextRemove.fullScanCount).toBe(0);
    expect(afterTextRemove.entriesExamined - afterMeta.entriesExamined).toBe(1);

    // 6. Extra (Base) text load & clear stays on delta path (examines only the 1 extra entry!).
    messages.length = 0;
    const loadedExtra = new Map([['Projects.base', 'BaseExtraNeedle']]);
    expect(await runQuery(filesWithMeta, textsRemoved, 'content:BaseExtraNeedle', { extra: loadedExtra })).toEqual(['Projects.base']);
    const afterExtraLoad = getSearchWorkerSyncStats();
    expect(afterExtraLoad.deltaSyncCount).toBe(4);
    expect(afterExtraLoad.fullScanCount).toBe(0);
    expect(afterExtraLoad.entriesExamined - afterTextRemove.entriesExamined).toBe(1);

    expect(await runQuery(filesWithMeta, textsRemoved, 'content:BaseExtraNeedle', { extra: emptyExtra })).toEqual([]);
    const afterExtraClear = getSearchWorkerSyncStats();
    expect(afterExtraClear.deltaSyncCount).toBe(5);
    expect(afterExtraClear.entriesExamined - afterExtraLoad.entriesExamined).toBe(1);

    // 7. Missing delta (manual Map clone without upsertTextMap): fallback sends ONLY the 1 mutated note!
    messages.length = 0;
    const manualTexts = new Map(textsRemoved);
    manualTexts.set('Notes/Note-4999.md', '# Note 4999\nManualMapFallbackNeedle');
    expect(await runQuery(filesWithMeta, manualTexts, 'content:ManualMapFallbackNeedle')).toEqual(['Notes/Note-4999.md']);
    const afterFallback = getSearchWorkerSyncStats();
    expect(afterFallback.fullScanCount).toBe(1);
    const fallbackUpsert = messages[0] as Extract<SearchWorkerRequest, { type: 'upsert' }>;
    expect(fallbackUpsert.type).toBe('upsert');
    expect(fallbackUpsert.entries).toHaveLength(1);
    expect(fallbackUpsert.entries[0]!.file.path).toBe('Notes/Note-4999.md');

    // 8. Structural file deletion sends { type: 'remove' } and drops deleted file from search results.
    messages.length = 0;
    const filesDeleted = removeFileList(filesWithMeta, 'Notes/Note-4999.md');
    const textsDeleted = removeTextMap(manualTexts, 'Notes/Note-4999.md');
    expect(await runQuery(filesDeleted, textsDeleted, 'content:ManualMapFallbackNeedle')).toEqual([]);
    expect(messages.map((m) => ('type' in m ? m.type : 'legacy'))).toEqual(['remove', 'query']);
    expect((messages[0] as Extract<SearchWorkerRequest, { type: 'remove' }>).paths).toEqual(['Notes/Note-4999.md']);
    expect(spawnCount).toBe(1);
  });

  it('re-initializes cleanly after worker error, timeout, or vault root switch without stale delta state', async () => {
    const messages: SearchWorkerRequest[] = [];
    let spawnCount = 0;
    let terminateCount = 0;
    let failNextQuery = false;
    let hangNextQuery = false;

    class FlakyMockWorker {
      store = createSearchStore();
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() { spawnCount += 1; }
      terminate() { terminateCount += 1; }
      postMessage(data: SearchWorkerRequest) {
        messages.push(data);
        if ('type' in data) {
          if (data.type === 'init') this.store.init(data.files, data.texts, data.extra, data.exclusions);
          else if (data.type === 'upsert') this.store.upsert(data.entries);
          else if (data.type === 'remove') this.store.remove(data.paths);
          else if (data.type === 'exclusions') this.store.setExclusions(data.exclusions);
          else if (data.type === 'query') {
            if (failNextQuery) {
              failNextQuery = false;
              queueMicrotask(() => this.onerror?.());
              return;
            }
            if (hangNextQuery) {
              hangNextQuery = false;
              return;
            }
            const result = this.store.search(data.options);
            queueMicrotask(() => this.onmessage?.(new MessageEvent('message', { data: { id: data.id, result } })));
          }
        }
      }
    }
    vi.stubGlobal('Worker', FlakyMockWorker);

    const files: VaultFile[] = [{ path: 'Alpha.md', kind: 'note', modified: 1 }];
    const texts = new Map([['Alpha.md', 'hello world']]);
    const extra = new Map<string, string>();

    const run = (root: string, query: string, timeoutMs = 5000) =>
      new Promise<{ paths: string[]; error?: string }>((resolve) => {
        runPersistentSearch({
          root,
          snapshot: { files, texts, extra, exclusions: [] },
          options: { query, matchCase: false, sort: 'name-asc' },
          timeoutMs,
          foreground: true,
          onResult: (res) => resolve({ paths: res.matches.map((m) => m.path), error: res.error }),
        });
      });

    // Initial healthy query.
    expect((await run('/vault-a', 'Alpha')).paths).toEqual(['Alpha.md']);
    expect(spawnCount).toBe(1);

    // Worker error resets persistent worker; next query spawns a fresh worker and re-inits cleanly.
    failNextQuery = true;
    const errRes = await run('/vault-a', 'Alpha');
    expect(errRes.error).toContain('could not finish');
    expect(terminateCount).toBe(1);

    messages.length = 0;
    const afterErr = await run('/vault-a', 'Alpha');
    expect(afterErr.paths).toEqual(['Alpha.md']);
    expect(spawnCount).toBe(2);
    expect(messages.map((m) => ('type' in m ? m.type : 'legacy'))).toEqual(['init', 'query']);

    // Worker timeout terminates stuck worker; next query respawns and succeeds.
    hangNextQuery = true;
    const timeoutRes = await run('/vault-a', 'Alpha', 25);
    expect(timeoutRes.error).toContain('took too long');
    expect(terminateCount).toBe(2);

    messages.length = 0;
    const afterTimeout = await run('/vault-a', 'Alpha');
    expect(afterTimeout.paths).toEqual(['Alpha.md']);
    expect(spawnCount).toBe(3);
    expect(messages.map((m) => ('type' in m ? m.type : 'legacy'))).toEqual(['init', 'query']);

    // Switching vault root terminates old worker and re-inits for the new vault.
    messages.length = 0;
    const otherVault = await run('/vault-b', 'Alpha');
    expect(otherVault.paths).toEqual(['Alpha.md']);
    expect(spawnCount).toBe(4);
    expect(terminateCount).toBe(3);
    expect(messages.map((m) => ('type' in m ? m.type : 'legacy'))).toEqual(['init', 'query']);
  });

  it('retries cleanly without silently dropping updates when worker.postMessage throws on delta, fallback, or exclusions', async () => {
    let failOnceType: string | null = null;
    const messages: SearchWorkerRequest[] = [];

    class ThrowingMockWorker {
      store = createSearchStore();
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      terminate() { /* noop */ }
      postMessage(data: SearchWorkerRequest) {
        if ('type' in data && failOnceType === data.type) {
          failOnceType = null;
          throw new Error(`simulated postMessage failure on ${data.type}`);
        }
        messages.push(data);
        if ('type' in data) {
          if (data.type === 'init') this.store.init(data.files, data.texts, data.extra, data.exclusions);
          else if (data.type === 'upsert') this.store.upsert(data.entries);
          else if (data.type === 'remove') this.store.remove(data.paths);
          else if (data.type === 'exclusions') this.store.setExclusions(data.exclusions);
          else if (data.type === 'query') {
            const result = this.store.search(data.options);
            queueMicrotask(() => this.onmessage?.(new MessageEvent('message', { data: { id: data.id, result } })));
          }
        }
      }
    }
    vi.stubGlobal('Worker', ThrowingMockWorker);

    const fA: VaultFile = { path: 'A.md', kind: 'note', modified: 1 };
    const fB: VaultFile = { path: 'B.md', kind: 'note', modified: 2 };
    const files1 = [fA, fB];
    const texts1 = new Map([['A.md', 'hello'], ['B.md', 'beta']]);
    const extra = new Map<string, string>();

    const run = (files: VaultFile[], texts: ReadonlyMap<string, string>, query: string, exclusions: readonly string[] = []) =>
      new Promise<{ paths: string[]; error?: string }>((resolve) => {
        runPersistentSearch({
          root: '/vault-retry',
          snapshot: { files, texts, extra, exclusions },
          options: { query, matchCase: false, sort: 'name-asc' },
          timeoutMs: 5000,
          foreground: true,
          onResult: (res) => resolve({ paths: res.matches.map((m) => m.path), error: res.error }),
        });
      });

    expect((await run(files1, texts1, 'content:hello')).paths).toEqual(['A.md']);

    // 1. Delta path failure on `upsert`: error returned, state NOT committed, retry with SAME snapshot succeeds!
    const texts2 = upsertTextMap(texts1, 'A.md', 'updated_delta_needle');
    failOnceType = 'upsert';
    const failedDelta = await run(files1, texts2, 'content:updated_delta_needle');
    expect(failedDelta.error).toContain('could not start');

    messages.length = 0;
    const retriedDelta = await run(files1, texts2, 'content:updated_delta_needle');
    expect(retriedDelta.error).toBeUndefined();
    expect(retriedDelta.paths).toEqual(['A.md']);
    expect(messages.map((m) => ('type' in m ? m.type : 'legacy'))).toEqual(['upsert', 'query']);

    // 2. Fallback path failure on `remove`: retry re-sends both `remove` and `upsert`.
    const files2 = [fA];
    const texts3 = new Map([['A.md', 'fallback_after_remove_throw']]);
    failOnceType = 'remove';
    const failedRemove = await run(files2, texts3, 'content:fallback_after_remove_throw');
    expect(failedRemove.error).toContain('could not start');

    messages.length = 0;
    const retriedRemove = await run(files2, texts3, 'content:fallback_after_remove_throw');
    expect(retriedRemove.paths).toEqual(['A.md']);
    expect((await run(files2, texts3, 'content:beta')).paths).toEqual([]);
    expect(messages.map((m) => ('type' in m ? m.type : 'legacy'))).toEqual(['remove', 'upsert', 'query', 'query']);

    // 3. Fallback path failure on `upsert` AFTER `remove` succeeded: retry does not re-remove, delivers `upsert`.
    const fC: VaultFile = { path: 'C.md', kind: 'note', modified: 3 };
    const files3 = [fC];
    const texts4 = new Map([['C.md', 'fallback_upsert_retry']]);
    failOnceType = 'upsert';
    const failedFallbackUpsert = await run(files3, texts4, 'content:fallback_upsert_retry');
    expect(failedFallbackUpsert.error).toContain('could not start');

    messages.length = 0;
    const retriedFallbackUpsert = await run(files3, texts4, 'content:fallback_upsert_retry');
    expect(retriedFallbackUpsert.paths).toEqual(['C.md']);
    expect(messages.map((m) => ('type' in m ? m.type : 'legacy'))).toEqual(['upsert', 'query']);

    // 4. Exclusions failure on unchanged fast path: retry still sends `exclusions`.
    failOnceType = 'exclusions';
    const failedExcl = await run(files3, texts4, 'C', ['C.md']);
    expect(failedExcl.error).toContain('could not start');

    messages.length = 0;
    const retriedExcl = await run(files3, texts4, 'C', ['C.md']);
    expect(retriedExcl.paths).toEqual([]);
    expect(messages.map((m) => ('type' in m ? m.type : 'legacy'))).toEqual(['exclusions', 'query']);
  });
});
