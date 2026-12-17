import { readBase, readCanvasText } from '../../lib/api';
import type { SearchResult } from '../../lib/fileSearch';
import { compileVaultQuery } from '../../lib/vaultQuery';
import { excludedFromVault } from '../../lib/vaultExclusions';
import { runPersistentSearch } from './searchWorkerClient';
import type { SearchVault } from './useFileSearch';

/** Structured searches share Epizen's persistent delta-synced worker and bounded queue. */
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
    const cancelRun = runPersistentSearch({
      root,
      snapshot: { files, texts, extra, exclusions },
      options: { query, matchCase: false, sort: 'modified-desc' },
      timeoutMs: plan.regex ? 5000 : 20000,
      foreground: false,
      onResult: (result) => {
        signal.removeEventListener('abort', onAbort);
        resolve(result);
      },
    });
    const onAbort = () => {
      cancelRun();
      reject(new Error('Search cancelled.'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
  if (response.error) throw new Error(response.error);
  return { skipped, matches: response.matches };
}
