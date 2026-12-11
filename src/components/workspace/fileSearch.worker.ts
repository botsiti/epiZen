import { indexSearchFiles, searchFiles, type SearchOptions } from '../../lib/fileSearch';
import type { VaultFile } from '../../lib/api';
export interface SearchSnapshot {
  files: VaultFile[]; texts: ReadonlyMap<string, string>; extra: ReadonlyMap<string, string>; exclusions: readonly string[];
}
let index: ReturnType<typeof indexSearchFiles> = [];
let exclusions: readonly string[] = [];
self.onmessage = ({ data }: MessageEvent<{ snapshot: SearchSnapshot } | { options: SearchOptions }>) => {
  if ('snapshot' in data) {
    const { files, texts, extra } = data.snapshot;
    index = indexSearchFiles(files, texts, extra);
    exclusions = data.snapshot.exclusions;
  } else self.postMessage(searchFiles(index, data.options, exclusions));
};
