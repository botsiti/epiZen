import { useEffect, useMemo, useRef, useState } from 'react';
import { readBase, readCanvasText, type VaultFile } from '../../lib/api';
import { indexSearchFiles, searchFiles, type SearchOptions, type SearchResult } from '../../lib/fileSearch';
import { compileVaultQuery } from '../../lib/vaultQuery';
import { scheduleSearch } from './searchWorkers';
import type { SearchSnapshot } from './fileSearch.worker';

export interface SearchVault {
  root: string; files: VaultFile[]; texts: ReadonlyMap<string, string>; exclusions?: readonly string[];
}
const emptyMap = new Map<string, string>();
const noExclusions: readonly string[] = [];
const empty: SearchResult = { matches: [] };

// Multiple visible query blocks may request the same Base or Canvas at once.
const pendingReads = new WeakMap<VaultFile, { root: string; text: Promise<string> }>();
function readExtra(root: string, file: VaultFile) {
  const pending = pendingReads.get(file);
  if (pending?.root === root) return pending.text;
  const text = (file.kind === 'base' ? readBase : readCanvasText)(root, file.path)
    .finally(() => { if (pendingReads.get(file)?.text === text) pendingReads.delete(file); });
  pendingReads.set(file, { root, text });
  return text;
}

export function useFileSearch({ root, files, texts, exclusions = noExclusions }: SearchVault, options: SearchOptions, embedded = false) {
  const [extras, setExtras] = useState<{ files: VaultFile[]; root: string; texts: Map<string, string>; failed: boolean }>();
  const active = Boolean(options.query.trim());
  const plan = useMemo(() => {
    try { return compileVaultQuery(options.query, false, options.filenameOnly); }
    catch { return undefined; }
  }, [options.query, options.filenameOnly]);
  const extraFiles = useMemo(() => plan?.readsExtraText ? files.filter((f) => f.kind === 'base' || /\.canvas$/i.test(f.path)) : [], [files, plan?.readsExtraText]);
  const loadExtras = !!plan?.readsExtraText && extraFiles.length > 0;
  const loaded = extras?.files === files && extras.root === root ? extras : undefined;
  useEffect(() => {
    if (!loadExtras || loaded) return;
    let live = true;
    const load = async () => {
      const loaded = new Map<string, string>();
      let failed = false;
      for (const file of extraFiles) {
        if (!live) return;
        try { loaded.set(file.path, await readExtra(root, file)); }
        catch { failed = true; }
      }
      if (live) setExtras({ files, root, texts: loaded, failed });
    };
    void load();
    return () => { live = false; };
  }, [files, loaded, loadExtras, root, extraFiles]);
  const extra = loaded?.texts ?? emptyMap;
  const optionsKey = useMemo(() => ({ query: options.query, matchCase: options.matchCase, sort: options.sort, filenameOnly: options.filenameOnly, folder: options.folder }), [options.query, options.matchCase, options.sort, options.filenameOnly, options.folder]);
  const background = !!plan && (files.length > 500 || plan.regex || exclusions.some((path) => path.startsWith('/') && path.endsWith('/')));
  const needsIndex = !!plan && !background;
  const index = useMemo(() => needsIndex ? indexSearchFiles(files, texts, extra) : [], [files, texts, extra, needsIndex]);
  const snapshot = useMemo<SearchSnapshot>(() => ({ files, texts, extra, exclusions }), [files, texts, extra, exclusions]);
  const job = useMemo(() => ({ snapshot, optionsKey }), [snapshot, optionsKey]);
  const [finished, setFinished] = useState<{ job: typeof job; result: SearchResult }>();
  const cachedWorker = useRef<Worker | undefined>(undefined);
  useEffect(() => () => { cachedWorker.current?.terminate(); cachedWorker.current = undefined; }, [snapshot, background]);
  useEffect(() => {
    if (!background) return;
    let running = false, disposed = false;
    let cancelSlot: (() => void) | undefined, timeout: ReturnType<typeof setTimeout>;
    const discard = () => { cachedWorker.current?.terminate(); cachedWorker.current = undefined; };
    const start = setTimeout(() => {
      cancelSlot = scheduleSearch((release) => {
        const finish = (result: SearchResult, keep = false) => {
          if (disposed) return;
          clearTimeout(timeout);
          if (!keep || embedded) discard();
          running = false;
          release();
          setFinished({ job, result });
        };
        timeout = setTimeout(() => finish({ matches: [], error: 'Search took too long. Narrow the query and try again.' }), plan?.regex ? 5000 : 30000);
        try {
          if (!cachedWorker.current) {
            cachedWorker.current = new Worker(new URL('./fileSearch.worker.ts', import.meta.url), { type: 'module' });
            cachedWorker.current.postMessage({ snapshot });
          }
          const worker = cachedWorker.current;
          running = true;
          worker.onmessage = (event: MessageEvent<SearchResult>) => finish(event.data, true);
          worker.onerror = () => finish({ matches: [], error: 'The search worker could not finish this query.' });
          worker.postMessage({ options: optionsKey });
        } catch { finish({ matches: [], error: 'The search worker could not start.' }); }
      }, !embedded);
    }, 75);
    return () => { disposed = true; clearTimeout(timeout); clearTimeout(start); if (running) discard(); cancelSlot?.(); };
  }, [job, background, snapshot, optionsKey, plan, embedded]);
  const result = useMemo(() => background ? (finished?.job === job ? finished.result : empty) : searchFiles(index, optionsKey, exclusions),
    [background, finished, job, index, optionsKey, exclusions]);
  return { ...result, busy: active && ((!loaded && loadExtras) || (background && finished?.job !== job)), readErrors: loadExtras && loaded?.failed };
}
