import type { VaultFile } from './api';
import { parseNote } from './frontmatter';
import { buildLinkIndex, noteTags } from './linkIndex';
import { compileVaultQuery, type SearchData, type SearchFile } from './vaultQuery';
import { excludedFromVault } from './vaultExclusions';

export type SearchSort = 'name-asc' | 'name-desc' | 'modified-desc' | 'modified-asc' | 'created-desc' | 'created-asc';
export interface SearchOptions { query: string; matchCase: boolean; sort: SearchSort }
export interface SearchMatch { path: string; snippet: string; context: string }
export interface SearchResult { matches: SearchMatch[]; description?: string; error?: string }
interface IndexedFile extends SearchFile { path: string; metadata: VaultFile }
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Defer YAML, task and tag parsing until the query needs those fields. */
export function indexSearchFiles(files: readonly VaultFile[], texts: ReadonlyMap<string, string>, extra: ReadonlyMap<string, string>): IndexedFile[] {
  return files.map((metadata) => {
    const { path } = metadata;
    const file: IndexedFile = { id: path, path, title: path.slice(path.lastIndexOf('/') + 1), metadata };
    const text = texts.get(path) ?? extra.get(path);
    if (text === undefined) return file;
    if (metadata.kind !== 'note') {
      file.search = { text, markdown: '', properties: {}, tags: [] };
      return file;
    }
    let properties: SearchData['properties'] | undefined, tags: string[] | undefined;
    let facts: { markdown: string; tags: string[] } | undefined;
    const getFacts = () => facts ??= buildLinkIndex([{ path, text }], []).graphReferences.get(path)!;
    file.search = {
      text,
      get markdown() { return getFacts().markdown; },
      get properties() { return properties ??= parseNote(text).properties; },
      get tags() { return tags ??= noteTags(this.properties, getFacts().tags); },
    };
    return file;
  });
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

function excerpt(source: string, offset: number, extra: number) {
  const lineStart = source.lastIndexOf('\n', Math.max(0, offset - 1));
  const start = Math.max(0, lineStart + 1 - extra, offset - 75 - extra);
  const lineEnd = source.indexOf('\n', offset);
  const end = Math.min(lineEnd === -1 ? source.length : lineEnd + extra, offset + 160 + extra);
  return source.slice(start, end).trim();
}

export function searchFiles(files: IndexedFile[], options: SearchOptions, exclusions: readonly string[]): SearchResult {
  if (!options.query.trim()) return { matches: [] };
  try {
    const query = compileVaultQuery(options.query, options.matchCase);
    const excluded = excludedFromVault(exclusions);
    const context = new Map<string, Pick<SearchMatch, 'snippet' | 'context'>>();
    const matches = files.filter((file) => !excluded(file.path) && query.matches(file, (source, offset) => {
      if (!context.has(file.path)) context.set(file.path, { snippet: excerpt(source, offset, 0), context: excerpt(source, offset, 160) });
    }));
    return { matches: sortFiles(matches, options.sort).map(({ path }) => ({ path, snippet: '', context: '', ...context.get(path) })), description: query.description };
  } catch {
    return { matches: [], error: 'Check the search expression for an unfinished operator, quote, group, property or pattern.' };
  }
}
