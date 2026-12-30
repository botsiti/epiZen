// Run with node --expose-gc scripts/benchmark-search.mjs from the repository root.
// Uses only generated notes. No window, vault files, network or actual Worker required.
import { strict as assert } from 'node:assert';
import { setImmediate } from 'node:timers/promises';
import { createServer } from 'vite';

const count = 10_000;
const pageSize = 50;
const iterations = 9;
const edits = 200;
const mib = 1024 ** 2;

function fixture() {
  const files = [];
  const texts = new Map();
  const folders = Array.from({ length: 40 }, (_, i) => 'Topic-' + i);
  let bytes = 0;
  for (let i = 0; i < count; i++) {
    const path = folders[i % folders.length] + '/Review ' + i + '.md';
    const text = [
      '---', 'tags: [design, project/p' + i % 20 + ']', 'status: draft', '---',
      '# Review ' + i, 'See [[Review ' + (i + 1) % count + ']].',
      i % 4 === 0 ? '## Справка' : '## Notes',
      ...Array.from({ length: 6 + i % 8 }, (_, j) =>
        'Step ' + j + ': Consider this design under a different constraint. Record two options, test the change and explain the result.'),
      '- [ ] Check the measurements again. #follow-up', '',
    ].join('\n');
    const size = Buffer.byteLength(text);
    bytes += size;
    files.push({ path, size, kind: 'note', modified: Date.UTC(2026, 0, 1) + i * 60_000 });
    texts.set(path, text);
  }
  return { files, folders, texts, bytes };
}

function median(samples) {
  return Number(samples.toSorted((a, b) => a - b)[Math.floor(samples.length / 2)].toFixed(3));
}

async function liveHeap() {
  // Permit the previous job's temporary variables and any WeakRef targets to expire.
  await setImmediate();
  global.gc();
  await setImmediate();
  global.gc();
  return process.memoryUsage().heapUsed;
}

assert.ok(global.gc, 'Use node --expose-gc scripts/benchmark-search.mjs');
const vite = await createServer({ server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom' });
const originalWorker = globalThis.Worker;
try {
  const { createSearchStore } = await vite.ssrLoadModule('/src/lib/fileSearch.ts');
  const { runPersistentSearch, resetSearchWorker } = await vite.ssrLoadModule('/src/components/workspace/searchWorkerClient.ts');
  const { upsertTextMap, upsertMetaMap } = await vite.ssrLoadModule('/src/lib/vaultDelta.ts');
  const { applyFileMeta } = await vite.ssrLoadModule('/src/lib/vaultIndex.ts');
  const { createNavMetaIndex } = await vite.ssrLoadModule('/src/lib/navigator/extractMeta.ts');
  const { createNavigatorProjection } = await vite.ssrLoadModule('/src/lib/navigator/filter.ts');
  const { createNavigatorListPipeline } = await vite.ssrLoadModule('/src/lib/navigator/grouping.ts');
  const { linkResolver } = await vite.ssrLoadModule('/src/lib/links.ts');
  const { files, folders, texts, bytes } = fixture();
  const results = { notes: count, MiB: Number((bytes / mib).toFixed(2)), pageSize, iterations, edits };

  // Run the real client and store with structured clones in-process, separating the
  // main-thread work *before* a query reaches the worker from matching and transfer.
  let sent;
  globalThis.Worker = class {
    store = createSearchStore();
    terminate() {}
    postMessage(input) {
      const msg = structuredClone(input);
      switch (msg.type) {
        case 'init': this.store.init(msg.files, msg.texts, msg.extra, msg.exclusions); break;
        case 'upsert': this.store.upsert(msg.entries); break;
        case 'remove': this.store.remove(msg.paths); break;
        case 'exclusions': this.store.setExclusions(msg.exclusions); break;
        case 'query': {
          sent = performance.now();
          const result = structuredClone(this.store.search(msg.options));
          queueMicrotask(() => this.onmessage({ data: { id: msg.id, result } }));
          break;
        }
        default: throw new Error('Unexpected worker message');
      }
    }
  };

  const snapshot = { files, texts, extra: new Map(), exclusions: [] };
  const path = files[0].path;
  async function measure(query, expected, edit = false) {
    const sync = [], total = [];
    for (let i = 0; i <= iterations; i++) {
      if (edit) snapshot.texts = upsertTextMap(snapshot.texts, path, texts.get(path) + 'Revision ' + i);
      const start = performance.now();
      const result = await new Promise((onResult) => runPersistentSearch({
        root: '/synthetic',
        snapshot: { ...snapshot },
        options: { query, sort: 'name-asc', matchCase: false, filenameOnly: true, detailLimit: pageSize },
        foreground: true,
        timeoutMs: 30_000,
        onResult,
      }));
      const end = performance.now();
      assert.equal(result.error, undefined);
      assert.equal((result.allPaths ?? result.matches).length, expected);
      assert.ok(result.matches.length >= Math.min(expected, pageSize));
      if (query.startsWith('content:')) assert.equal(result.matches[0].snippets.length, 6);
      if (i > 0) {
        sync.push(sent - start);
        total.push(end - start);
      }
    }
    return { syncMs: median(sync), queryWithClonesMs: median(total) };
  }
  results.filename = await measure('Review 9999', 1);
  results.afterEdit = await measure('Review 9999', 1, true);
  results.tagPair = await measure('tag:design tag:project/p1', 500);
  results.content = await measure('content:constraint', count);
  resetSearchWorker();

  const readNav = createNavMetaIndex();
  const project = createNavigatorProjection();
  const list = createNavigatorListPipeline();
  const projectOptions = { resolveLink: linkResolver(files), timeZone: 'UTC' };
  const listOptions = { sort: 'modified-desc', groupBy: 'date', density: 'comfortable', todayIso: '2026-01-08', includeSubfolders: true };
  let curTexts = texts, curMeta = new Map();
  function save(rev) {
    const body = texts.get(path) + 'Revision ' + rev;
    curTexts = upsertTextMap(curTexts, path, body);
    curMeta = upsertMetaMap(curMeta, path, { modified: Date.UTC(2026, 1, 1) + rev, size: Buffer.byteLength(body) });
    const updated = applyFileMeta(files, curMeta);
    const nav = readNav(updated, curTexts);
    const { items } = project(updated, nav, folders, projectOptions);
    const { filteredItems } = list(items, { kind: 'all' }, '', listOptions);
    assert.equal(filteredItems.length, count);
    assert.equal(filteredItems[0].path, path);
    assert.equal(filteredItems[0].meta.size, Buffer.byteLength(body));
  }
  save(0);
  const initial = await liveHeap();
  for (let i = 1; i <= edits; i++) save(i);
  const retained = await liveHeap();
  results.addedHeapMiB = Number(((retained - initial) / mib).toFixed(2));
  save(edits + 1); // Keep the latest live state and caches reachable at both GC points.
  console.log(JSON.stringify(results, null, 2));
} finally {
  globalThis.Worker = originalWorker;
  await vite.close();
}
