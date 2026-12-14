import type { VaultFile } from './api';
import { parseNote } from './frontmatter';
import { buildLinkIndex, noteTags } from './linkIndex';
import { compileVaultQuery, type SearchData, type SearchFile } from './vaultQuery';
import { excludedFromVault } from './vaultExclusions';

export type SearchSort = 'name-asc' | 'name-desc' | 'modified-desc' | 'modified-asc' | 'created-desc' | 'created-asc';
export interface SearchOptions { query: string; matchCase: boolean; sort: SearchSort; filenameOnly?: boolean; folder?: string }
export interface SearchLocation { line: number; column: number; length: number }
export interface SearchSnippet { text: string; marks: [number, number][]; location: SearchLocation }
export interface SearchMatch {
  path: string; snippet: string; context: string;
  nameMarks: [number, number][]; snippets: SearchSnippet[];
}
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
    const results = new Map<string, SearchMatch>();
    const matches = files.filter((file) => {
      if (!file.path.startsWith(prefix) || excluded(file.path)) return false;
      // Only plain terms use the path relative to this folder. Explicit path:
      // filters, exclusions, navigation and result labels keep vault paths.
      const candidate = prefix ? { ...file, relativePath: file.path.slice(prefix.length) } : file;
      const hit: SearchMatch = { path: file.path, snippet: '', context: '', nameMarks: [], snippets: [] };
      const text = file.search?.text;
      const excerpt = text && previewer(text);
      const found = query.matches(candidate, (source, offset, length, target, base) => {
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
      if (found) results.set(file.path, hit);
      return found;
    });
    return { matches: sortFiles(matches, options.sort).map(({ path }) => results.get(path)!), description: query.description };
  } catch {
    return { matches: [], error: 'Check the search expression for an unfinished operator, quote, group, property or pattern.' };
  }
}
