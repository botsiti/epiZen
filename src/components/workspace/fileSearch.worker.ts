import { createSearchStore, type SearchOptions, type SearchResult, type SearchStoreEntry } from '../../lib/fileSearch';
import type { VaultFile } from '../../lib/api';

export interface SearchSnapshot {
  files: VaultFile[];
  texts: ReadonlyMap<string, string>;
  extra: ReadonlyMap<string, string>;
  exclusions: readonly string[];
}

export type SearchWorkerRequest =
  | { type: 'init'; files: VaultFile[]; texts: ReadonlyMap<string, string>; extra: ReadonlyMap<string, string>; exclusions: readonly string[] }
  | { type: 'upsert'; entries: SearchStoreEntry[] }
  | { type: 'remove'; paths: string[] }
  | { type: 'exclusions'; exclusions: readonly string[] }
  | { type: 'query'; id: number; options: SearchOptions }
  | { snapshot: SearchSnapshot }
  | { options: SearchOptions };

export type SearchWorkerResponse = { id: number; result: SearchResult } | SearchResult;

const store = createSearchStore();

self.onmessage = ({ data }: MessageEvent<SearchWorkerRequest>) => {
  if ('type' in data) {
    switch (data.type) {
      case 'init':
        store.init(data.files, data.texts, data.extra, data.exclusions);
        return;
      case 'upsert':
        store.upsert(data.entries);
        return;
      case 'remove':
        store.remove(data.paths);
        return;
      case 'exclusions':
        store.setExclusions(data.exclusions);
        return;
      case 'query':
        self.postMessage({ id: data.id, result: store.search(data.options) } satisfies SearchWorkerResponse);
        return;
    }
  }
  if ('snapshot' in data) {
    store.init(data.snapshot.files, data.snapshot.texts, data.snapshot.extra, data.snapshot.exclusions);
  } else {
    self.postMessage(store.search(data.options));
  }
};
