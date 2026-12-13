import { readBase, readCanvasText } from '../../lib/api';
import type { SearchResult } from '../../lib/fileSearch';
import { compileVaultQuery } from '../../lib/vaultQuery';
import { excludedFromVault } from '../../lib/vaultExclusions';
import { scheduleSearch } from './searchWorkers';
import type { SearchVault } from './useFileSearch';

/** Structured searches share Epizen's parser and bounded worker queue. The
 * connector's ordinary word search keeps its own incremental index instead. */
export async function searchForAgent({ root, files, texts, exclusions = [] }: SearchVault, query: string, signal: AbortSignal) {
  const plan = compileVaultQuery(query);
  const extra = new Map<string, string>();
  const exclude = excludedFromVault(exclusions);
  let skipped = 0;
  if (plan.readsExtraText) for (const file of files) {
    signal.throwIfAborted();
    if (!(file.kind === 'base' || /\.canvas$/i.test(file.path)) || exclude(file.path)) continue;
    try {
      const read = file.kind === 'base' ? readBase : readCanvasText;
      extra.set(file.path, await read(root, file.path));
    } catch { skipped++; }
  }
  signal.throwIfAborted();
  const response = await new Promise<SearchResult>((resolve, reject) => {
    let worker: Worker | undefined;
    let releaseSlot: (() => void) | undefined;
    const stop = () => {
      worker?.terminate();
      releaseSlot?.();
      clearTimeout(deadline);
      signal.removeEventListener('abort', cancel);
    };
    const cancel = () => { stop(); reject(new Error('Search cancelled.')); };
    const deadline = setTimeout(() => { stop(); reject(new Error('Search timed out. Narrow the query.')); }, plan.regex ? 5000 : 20000);
    signal.addEventListener('abort', cancel, { once: true });
    releaseSlot = scheduleSearch(release => {
      releaseSlot = release;
      try {
        worker = new Worker(new URL('./fileSearch.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (event: MessageEvent<SearchResult>) => { stop(); resolve(event.data); };
        worker.onerror = () => { stop(); reject(new Error('Search failed.')); };
        worker.postMessage({ snapshot: { files, texts, extra, exclusions } });
        worker.postMessage({ options: { query, matchCase: false, sort: 'modified-desc' } });
      } catch (e) { stop(); reject(e instanceof Error ? e : new Error('Search unavailable.')); }
    }, false);
  });
  if (response.error) throw new Error(response.error);
  return { skipped, matches: response.matches };
}
