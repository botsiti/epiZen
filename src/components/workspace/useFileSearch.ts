import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { readBase, readCanvasText, type VaultFile } from '../../lib/api';
import { createLocalSearchReader, type SearchOptions, type SearchResult } from '../../lib/fileSearch';
import { compileVaultQuery } from '../../lib/vaultQuery';
import type { SearchSnapshot } from './fileSearch.worker';
import { runPersistentSearch } from './searchWorkerClient';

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
  const deferredQuery = useDeferredValue(options.query);
  const activeQuery = embedded ? options.query : deferredQuery;
  const active = Boolean(options.query.trim());
  const plan = useMemo(() => {
    try { return compileVaultQuery(activeQuery, false, options.filenameOnly); }
    catch { return undefined; }
  }, [activeQuery, options.filenameOnly]);
  const extraFiles = useMemo(() => plan?.readsExtraText ? files.filter((f) => f.kind === 'base' || /\.canvas$/i.test(f.path)) : [], [files, plan?.readsExtraText]);
  const loadExtras = !!plan?.readsExtraText && extraFiles.length > 0;
  // An edit to a Markdown note changes the full file listing. Only reread
  // canvas/base contents when their own files or the active vault change.
  const loaded = extras?.root === root && extras.files.length === extraFiles.length
    && extras.files.every((file, i) => file === extraFiles[i]) ? extras : undefined;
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
      if (live) setExtras({ files: extraFiles, root, texts: loaded, failed });
    };
    void load();
    return () => { live = false; };
  }, [loaded, loadExtras, root, extraFiles]);
  const extra = loaded?.texts ?? emptyMap;
  const optionsKey = useMemo(
    () => ({ query: activeQuery, matchCase: options.matchCase, sort: options.sort, filenameOnly: options.filenameOnly, folder: options.folder }),
    [activeQuery, options.matchCase, options.sort, options.filenameOnly, options.folder],
  );
  const background = !!plan && (files.length > 500 || plan.regex || exclusions.some((path) => path.startsWith('/') && path.endsWith('/')));
  const needsLocalIndex = !!plan && !background;

  const localStore = useMemo(() => createLocalSearchReader(), []);

  const snapshot = useMemo<SearchSnapshot>(() => ({ files, texts, extra, exclusions }), [files, texts, extra, exclusions]);
  const scope = useMemo(() => ({ root, snapshot, optionsKey }), [root, snapshot, optionsKey]);
  const job = useMemo(() => ({ scope, options: { ...optionsKey, detailLimit: options.detailLimit } }), [scope, optionsKey, options.detailLimit]);
  const [finished, setFinished] = useState<{ job: typeof job; result: SearchResult }>();

  useEffect(() => {
    if (!background) return;
    let disposed = false;
    let cancelRun: (() => void) | undefined;
    const start = setTimeout(() => {
      cancelRun = runPersistentSearch({
        root,
        snapshot,
        options: job.options,
        timeoutMs: plan?.regex ? 5000 : 30000,
        foreground: !embedded,
        onResult: (result) => {
          if (!disposed) setFinished({ job, result });
        },
      });
    }, embedded || plan?.regex ? 75 : 32);
    return () => {
      disposed = true;
      clearTimeout(start);
      cancelRun?.();
    };
  }, [job, root, background, snapshot, plan?.regex, embedded]);

  const result = useMemo(() => {
    // A larger page keeps the existing rows in place so scroll position and
    // keyboard focus survive. A different vault, query or snapshot never does.
    if (background) return finished?.job.scope === scope ? finished.result : empty;
    if (!needsLocalIndex) return empty;
    return localStore(root, files, texts, extra, exclusions).search(job.options, exclusions);
  }, [background, finished, job, scope, needsLocalIndex, localStore, root, files, texts, extra, exclusions]);

  return { ...result, busy: active && (activeQuery !== options.query || (!loaded && loadExtras) || (background && finished?.job !== job)), readErrors: loadExtras && loaded?.failed };
}
