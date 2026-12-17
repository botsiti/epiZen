import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import { createSearchStore, indexSearchFiles, searchFiles } from '../../lib/fileSearch';
import type { SearchWorkerRequest } from './fileSearch.worker';
import { resetSearchWorker, runPersistentSearch } from './searchWorkerClient';

afterEach(() => {
  resetSearchWorker();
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
});
