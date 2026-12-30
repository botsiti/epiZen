import type { VaultFile } from './api';
import { parseNote } from './frontmatter';
import { extractSearchFacts, noteTags } from './linkIndex';
import { compileVaultQuery, type SearchData, type SearchFile } from './vaultQuery';
import { excludedFromVault } from './vaultExclusions';

export type SearchSort = 'name-asc' | 'name-desc' | 'modified-desc' | 'modified-asc' | 'created-desc' | 'created-asc';
export interface SearchOptions {
  query: string;
  matchCase: boolean;
  sort: SearchSort;
  filenameOnly?: boolean;
  folder?: string;
  /** Return marks and snippets for the first N sorted files, retaining all paths for counts and copy. */
  detailLimit?: number;
}
export interface SearchLocation { line: number; column: number; length: number }
export interface SearchSnippet { text: string; marks: [number, number][]; location: SearchLocation }
export interface SearchMatch {
  path: string; snippet: string; context: string;
  nameMarks: [number, number][]; snippets: SearchSnippet[];
}
export interface SearchResult {
  matches: SearchMatch[];
  /** Present for paged results, including path-only embedded queries. */
  allPaths?: string[];
  description?: string;
  error?: string;
}
export interface IndexedFile extends SearchFile { path: string; metadata: VaultFile }
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function indexSearchFile(metadata: VaultFile, text: string | undefined): IndexedFile {
  const { path } = metadata;
  const file: IndexedFile = { id: path, path, title: path.slice(path.lastIndexOf('/') + 1), metadata };
  if (text === undefined) return file;
  if (metadata.kind !== 'note') {
    file.search = { text, markdown: '', properties: {}, tags: [] };
    return file;
  }
  let properties: SearchData['properties'] | undefined, tags: string[] | undefined;
  let facts: { markdown: string; tags: string[] } | undefined;
  const getFacts = () => facts ??= extractSearchFacts(text);
  file.search = {
    text,
    get markdown() { return getFacts().markdown; },
    get properties() { return properties ??= parseNote(text).properties; },
    get tags() { return tags ??= noteTags(this.properties, getFacts().tags); },
  };
  return file;
}

/** Defer YAML, task and tag parsing until the query needs those fields. */
export function indexSearchFiles(files: readonly VaultFile[], texts: ReadonlyMap<string, string>, extra: ReadonlyMap<string, string>): IndexedFile[] {
  return files.map((metadata) => indexSearchFile(metadata, texts.get(metadata.path) ?? extra.get(metadata.path)));
}

export interface SearchStoreEntry {
  file: VaultFile;
  text?: string;
}

/**
 * Incremental search store used by both the persistent Search Worker and small-vault main-thread search.
 * Preserves unchanged `IndexedFile` instances across edits so `vaultQuery`'s `WeakMap<SearchData, ...>`
 * caches stay hot instead of being wiped on every note save.
 */
export function createSearchStore() {
  const byPath = new Map<string, { file: VaultFile; text: string | undefined; indexed: IndexedFile }>();
  let exclusions: readonly string[] = [];
  let cachedList: IndexedFile[] | undefined;

  const list = (): IndexedFile[] => cachedList ??= Array.from(byPath.values(), (entry) => entry.indexed);

  return {
    init(files: readonly VaultFile[], texts: ReadonlyMap<string, string>, extra?: ReadonlyMap<string, string>, nextExclusions: readonly string[] = []) {
      byPath.clear();
      for (const file of files) {
        const text = texts.get(file.path) ?? extra?.get(file.path);
        byPath.set(file.path, { file, text, indexed: indexSearchFile(file, text) });
      }
      exclusions = nextExclusions;
      cachedList = undefined;
    },
    upsert(entries: readonly SearchStoreEntry[]) {
      if (!entries.length) return;
      for (const { file, text } of entries) {
        const prev = byPath.get(file.path);
        if (prev && prev.text === text && prev.file.modified === file.modified && prev.file.created === file.created && prev.file.size === file.size && prev.file.kind === file.kind) {
          continue;
        }
        if (prev && prev.text === text && prev.file.kind === file.kind) {
          // Only file metadata (modified/size/created) changed: preserve `prev.indexed.search` so WeakMap caches stay hot!
          const indexed: IndexedFile = { ...prev.indexed, metadata: file };
          byPath.set(file.path, { file, text, indexed });
        } else {
          byPath.set(file.path, { file, text, indexed: indexSearchFile(file, text) });
        }
        cachedList = undefined;
      }
    },
    remove(paths: readonly string[]) {
      if (!paths.length) return;
      for (const path of paths) {
        if (byPath.delete(path)) cachedList = undefined;
      }
    },
    setExclusions(nextExclusions: readonly string[]) {
      exclusions = nextExclusions;
    },
    files(): IndexedFile[] {
      return list();
    },
    getEntry(path: string): IndexedFile | undefined {
      return byPath.get(path)?.indexed;
    },
    search(options: SearchOptions, overrideExclusions?: readonly string[]): SearchResult {
      return searchFiles(list(), options, overrideExclusions ?? exclusions);
    },
  };
}

/** Delta-synced local search reader (used by small vaults without re-indexing unchanged notes). */
export function createLocalSearchReader() {
  const store = createSearchStore();
  let initialized = false;
  let prevRoot: string | undefined;
  const seenFiles = new Map<string, VaultFile>();
  const seenTexts = new Map<string, string | undefined>();
  return (activeRoot: string, nextFiles: readonly VaultFile[], nextTexts: ReadonlyMap<string, string>, nextExtra: ReadonlyMap<string, string>, nextExclusions: readonly string[]) => {
    if (!initialized || prevRoot !== activeRoot) {
      initialized = true;
      prevRoot = activeRoot;
      seenFiles.clear();
      seenTexts.clear();
      for (const file of nextFiles) {
        seenFiles.set(file.path, file);
        seenTexts.set(file.path, nextTexts.get(file.path) ?? nextExtra.get(file.path));
      }
      store.init(nextFiles, nextTexts, nextExtra, nextExclusions);
      return store;
    }
    const present = new Set<string>();
    const upserts: SearchStoreEntry[] = [];
    for (const file of nextFiles) {
      present.add(file.path);
      const text = nextTexts.get(file.path) ?? nextExtra.get(file.path);
      if (seenFiles.get(file.path) !== file || seenTexts.get(file.path) !== text) {
        seenFiles.set(file.path, file);
        seenTexts.set(file.path, text);
        upserts.push({ file, text });
      }
    }
    const removed: string[] = [];
    for (const path of seenFiles.keys()) {
      if (!present.has(path)) {
        seenFiles.delete(path);
        seenTexts.delete(path);
        removed.push(path);
      }
    }
    if (removed.length) store.remove(removed);
    if (upserts.length) store.upsert(upserts);
    store.setExclusions(nextExclusions);
    return store;
  };
}

function sortFiles(files: IndexedFile[], sort: SearchSort) {
  const name = (a: IndexedFile, b: IndexedFile) => collator.compare(a.title, b.title) || collator.compare(a.path, b.path);
  const direction = sort.endsWith('desc') ? -1 : 1;
  if (sort.startsWith('name-')) return files.sort((a, b) => direction * name(a, b));
  const field = sort.startsWith('modified-') ? 'modified' : 'created';
  return files.sort((a, b) => {
    const first = a.metadata[field], second = b.metadata[field];
    if (first === undefined || second === undefined) return Number(second !== undefined) - Number(first !== undefined) || name(a, b);
    return direction * (first - second) || name(a, b);
  });
}

function previewer(source: string) {
  let cursor = 0, line = 1;
  return (offset: number, length: number, extra: number): SearchSnippet => {
    const lineStart = source.lastIndexOf('\n', offset - 1) + 1;
    const start = Math.max(0, lineStart - extra, offset - 75 - extra);
    const lineEnd = source.indexOf('\n', offset + length);
    const end = Math.min(lineEnd === -1 ? source.length : lineEnd + extra, offset + Math.max(length, 160) + extra);
    if (lineStart < cursor) { cursor = 0; line = 1; }
    while (cursor < lineStart) {
      cursor = source.indexOf('\n', cursor) + 1;
      line++;
    }
    return { text: source.slice(start, end), marks: [[offset - start, offset + length - start]], location: { line, column: offset - lineStart, length } };
  };
}

export function searchFiles(files: IndexedFile[], options: SearchOptions, exclusions: readonly string[]): SearchResult {
  if (!options.query.trim()) return { matches: [] };
  try {
    const query = compileVaultQuery(options.query, options.matchCase, options.filenameOnly);
    const excluded = excludedFromVault(exclusions);
    const prefix = options.folder ? options.folder + '/' : '';
    const eligible = (file: IndexedFile) => file.path.startsWith(prefix) && !excluded(file.path);
    // Only plain terms use a path relative to the selected folder. Explicit
    // path: filters, exclusions and navigation keep the full vault path.
    const candidate = (file: IndexedFile) => prefix ? { ...file, relativePath: file.path.slice(prefix.length) } : file;
    const details = (file: IndexedFile): SearchMatch | undefined => {
      const hit: SearchMatch = { path: file.path, snippet: '', context: '', nameMarks: [], snippets: [] };
      const text = file.search?.text;
      const excerpt = text && previewer(text);
      const found = query.matches(candidate(file), (source, offset, length, target, base) => {
        if (target) {
          const from = offset + (target === 'file' ? file.path.length - file.title.length : 0);
          hit.nameMarks.push([from, from + length]);
          return;
        }
        if (!text || !excerpt || hit.snippets.length >= 32) return;
        const start = base ?? text.indexOf(source);
        if (start < 0) return;
        const at = start + offset;
        const snippet = excerpt(at, length, 0);
        const previous = hit.snippets.find((s) => s.location.line === snippet.location.line);
        if (previous && previous.text === snippet.text) previous.marks.push(...snippet.marks);
        else hit.snippets.push(snippet);
        if (!hit.snippet) {
          hit.snippet = snippet.text.trim();
          hit.context = excerpt(at, length, 160).text.trim();
        }
      });
      return found ? hit : undefined;
    };

    if (options.detailLimit !== undefined) {
      // A broad search can match thousands of files. Skip context collection
      // while filtering, then only highlight rows the UI is about to display.
      const all = sortFiles(files.filter((file) => eligible(file) && query.matches(candidate(file))), options.sort);
      const matches: SearchMatch[] = [];
      for (const file of all.slice(0, Math.max(0, options.detailLimit))) {
        const hit = details(file);
        if (hit) matches.push(hit);
      }
      return { matches, allPaths: all.map((file) => file.path), description: query.description };
    }

    // Consumers requesting every snippet still do just one pass.
    const results = new Map<string, SearchMatch>();
    const matches = files.filter((file) => {
      if (!eligible(file)) return false;
      const hit = details(file);
      if (!hit) return false;
      results.set(file.path, hit);
      return true;
    });
    return { matches: sortFiles(matches, options.sort).map(({ path }) => results.get(path)!), description: query.description };
  } catch {
    return { matches: [], error: 'Check the search expression for an unfinished operator, quote, group, property or pattern.' };
  }
}
