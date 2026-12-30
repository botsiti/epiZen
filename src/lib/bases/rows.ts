import type { VaultFile } from '../api';
import { parseNote } from '../frontmatter';
import { stripInlineFormatting } from '../inlineFormatting';
import { findWikilinks, noteFolder, noteTitle, linkResolver } from '../links';
import { dateValue, ownValue, plainValue, type Value } from './values';

export interface BaseRow { path: string; properties: Record<string, unknown>; file: VaultFile; metadata?: Record<string, Value>; error?: string }
export interface BaseRowIndex {
  rows: BaseRow[];
  rowByPath: ReadonlyMap<string, BaseRow>;
  resolve: (target: string, fromPath: string) => VaultFile | undefined;
}
export const FILE_PROPERTIES = ['file.name', 'file.basename', 'file.fullname', 'file.path', 'file.folder', 'file.ext', 'file.ctime', 'file.cday', 'file.mtime', 'file.size', 'file.tags', 'file.links', 'file.backlinks', 'file.embeds', 'file.properties', 'file.file'] as const;
export const PROPERTY_LABELS: Record<string, string> = { 'file.name': 'Name', 'file.basename': 'Base name', 'file.fullname': 'Full name', 'file.path': 'Path', 'file.folder': 'Folder', 'file.ext': 'Extension', 'file.ctime': 'Created', 'file.cday': 'Created date', 'file.mtime': 'Modified', 'file.size': 'Size', 'file.tags': 'Tags', 'file.links': 'Links', 'file.backlinks': 'Backlinks', 'file.embeds': 'Embeds', 'file.properties': 'All properties', 'file.file': 'File' };
export const canonicalProperty = (property: string) => /^(file|formula|note)\./.test(property) ? property : `note.${property}`;
const asLink = (path: string, label?: string): Value => ({ $kind: 'link', path, label: label ?? noteTitle(path) });

function noteValue(value: unknown, resolve: ReturnType<typeof linkResolver>, path: string): Value {
  const data = plainValue(value);
  const convert = (item: Value, depth = 0): Value => {
    if (depth > 16) return null;
    if (Array.isArray(item)) return item.map((value) => convert(value, depth + 1));
    if (typeof item === 'string') {
      const link = /^\[\[([^|\]]+)(?:\|([^\]]+))?\]\]$/.exec(item);
      if (link) return asLink(resolve(link[1]!.split('#')[0]!, path)?.path ?? link[1]!, link[2]);
    }
    return item;
  };
  return convert(data);
}

const fileValueCache = new WeakMap<BaseRow, Value>();
const plainPropsCache = new WeakMap<BaseRow, Value>();
const lowerKeyCache = new WeakMap<BaseRow, Map<string, string | null>>();

function getPlainProps(row: BaseRow): Value {
  let cached = plainPropsCache.get(row);
  if (cached === undefined) {
    cached = plainValue(row.properties);
    plainPropsCache.set(row, cached);
  }
  return cached;
}

function getLowerKeyMap(row: BaseRow): Map<string, string | null> {
  let map = lowerKeyCache.get(row);
  if (!map) {
    map = new Map();
    for (const key of Object.keys(row.properties)) {
      const lower = key.toLowerCase();
      map.set(lower, map.has(lower) ? null : key);
    }
    lowerKeyCache.set(row, map);
  }
  return map;
}

export function fileValue(row: BaseRow): Value {
  let cached = fileValueCache.get(row);
  if (cached !== undefined) return cached;
  const extension = row.path.split('.').at(-1) ?? '';
  const properties = getPlainProps(row);
  const lastSlash = row.path.lastIndexOf('/');
  const fullname = lastSlash >= 0 ? row.path.slice(lastSlash + 1) : row.path;
  const created = row.file.created === undefined ? undefined : new Date(row.file.created);
  const modifiedIso = row.file.modified === undefined ? undefined : new Date(row.file.modified).toISOString();
  cached = {
    $kind: 'file',
    name: noteTitle(row.path),
    basename: fullname.replace(/\.[^.]+$/, ''),
    fullname,
    path: row.path,
    folder: noteFolder(row.path),
    ext: extension,
    ctime: created === undefined ? null : dateValue(created.toISOString()),
    // Date already uses the system zone. Avoid building a zoned calendar for every Base row.
    cday: created === undefined ? null : `${created.getFullYear()}-${String(created.getMonth() + 1).padStart(2, '0')}-${String(created.getDate()).padStart(2, '0')}`,
    mtime: modifiedIso === undefined ? null : dateValue(modifiedIso),
    size: row.file.size ?? null,
    tags: [],
    links: [],
    backlinks: [],
    embeds: [],
    properties,
    ...row.metadata,
  };
  fileValueCache.set(row, cached);
  return cached;
}

interface ParsedRowDraft {
  file: VaultFile;
  text: string | undefined;
  properties: Record<string, unknown>;
  error?: string;
  baseMeta: Record<string, Value>;
  linkTargets: string[];
  row?: BaseRow;
}

function buildRowDraft(file: VaultFile, text: string | undefined, resolve: ReturnType<typeof linkResolver>): ParsedRowDraft {
  const parsed = file.kind === 'note' ? text === undefined ? { properties: {}, body: '', error: 'This note could not be read.' } : parseNote(text) : { properties: {}, body: '' };
  const clean = (text ?? '').replace(/^\s*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\s*\1\s*$/gm, '').replace(/`[^`\n]+`/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const links = findWikilinks(clean).map((link) => ({ ...link, path: resolve(link.target, file.path)?.path ?? link.target }));
  const properties = Object.fromEntries(Object.entries(parsed.properties).map(([key, value]) => [key, noteValue(value, resolve, file.path)]));
  const rawTags = parsed.properties.tags;
  const propertyTags: readonly unknown[] = Array.isArray(rawTags) ? rawTags : typeof rawTags === 'string' ? rawTags.split(/[,\s]+/) : [];
  const foundTags = new Set(propertyTags.filter((tag): tag is string => typeof tag === 'string').map((tag) => tag.replace(/^#/, '')));
  if (parsed.body.includes('#')) {
    const body = stripInlineFormatting(parsed.body)
      .replace(/^\s*(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\s*\1\s*$/gm, '')
      .replace(/`[^`\n]+`/g, '');
    for (const match of body.matchAll(/(?:^|\s)#([\p{L}_][\p{L}\p{N}_/-]*)/gu)) foundTags.add(match[1]!);
  }
  const tags = [...foundTags];
  const linkTargets = [...new Set(links.map((link) => link.path))];
  const baseMeta: Record<string, Value> = {
    properties: plainValue(properties),
    tags,
    links: [...new Set(links.filter((link) => !link.embed).map((link) => link.path))].map((path) => asLink(path)),
    embeds: links.filter((link) => link.embed).map((link) => asLink(link.path)),
  };
  return { file, text, properties, error: parsed.error, baseMeta, linkTargets };
}

function sameStringList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function samePathStructure(prev: readonly VaultFile[] | undefined, next: readonly VaultFile[]): boolean {
  if (!prev || prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    if (prev[i]!.path !== next[i]!.path || prev[i]!.kind !== next[i]!.kind) return false;
  }
  return true;
}

/** One in-memory metadata index, derived exclusively from the vault's files. */
export function baseRows(files: VaultFile[], texts: ReadonlyMap<string, string>): BaseRow[] {
  return createBaseRowsIndex()(files, texts).rows;
}

/**
 * Incremental Bases row index: re-parses only files whose `(file, text)` changed, shares one
 * `linkResolver(files)` per structural file-set version, and maintains an O(1) `rowByPath` map.
 */
export function createBaseRowsIndex() {
  let prevFiles: VaultFile[] | undefined;
  let resolve: ReturnType<typeof linkResolver> = linkResolver([]);
  const drafts = new Map<string, ParsedRowDraft>();
  let incoming = new Map<string, Value[]>();
  let current: BaseRowIndex = { rows: [], rowByPath: new Map(), resolve };

  return (files: VaultFile[], texts: ReadonlyMap<string, string>): BaseRowIndex => {
    const structureSame = samePathStructure(prevFiles, files);
    if (!structureSame) {
      resolve = linkResolver(files);
      drafts.clear();
    }
    prevFiles = files;

    let anyChanged = !structureSame;
    let linksChanged = !structureSame;
    const changedPaths = new Set<string>();

    for (const file of files) {
      const text = texts.get(file.path);
      const cached = drafts.get(file.path);
      if (cached && cached.file === file && cached.text === text) continue;
      anyChanged = true;
      changedPaths.add(file.path);
      if (cached && cached.text === text) {
        // Only file metadata (modified/size/created) changed: reuse parsed properties & links!
        const nextDraft: ParsedRowDraft = { ...cached, file, row: undefined };
        drafts.set(file.path, nextDraft);
      } else {
        const nextDraft = buildRowDraft(file, text, resolve);
        if (!cached || !sameStringList(cached.linkTargets, nextDraft.linkTargets)) linksChanged = true;
        drafts.set(file.path, nextDraft);
      }
    }

    if (!anyChanged) return current;

    if (linksChanged) {
      incoming = new Map<string, Value[]>();
      for (const file of files) {
        const draft = drafts.get(file.path)!;
        for (const target of draft.linkTargets) {
          let list = incoming.get(target);
          if (!list) { list = []; incoming.set(target, list); }
          list.push(asLink(file.path));
        }
      }
    }

    const rowByPath = new Map<string, BaseRow>();
    const rows = files.map((file): BaseRow => {
      const draft = drafts.get(file.path)!;
      const backlinks = incoming.get(file.path) ?? [];
      if (!linksChanged && !changedPaths.has(file.path) && draft.row) {
        rowByPath.set(file.path, draft.row);
        return draft.row;
      }
      const row: BaseRow = {
        path: file.path,
        file,
        properties: draft.properties,
        error: draft.error,
        metadata: { ...draft.baseMeta, backlinks },
      };
      draft.row = row;
      rowByPath.set(file.path, row);
      return row;
    });

    current = { rows, rowByPath, resolve };
    return current;
  };
}

export function propertyValue(row: BaseRow, property: string): Value {
  if (property === 'file' || property === 'file.file') return fileValue(row);
  if (property === 'note') return getPlainProps(row);
  if (property.startsWith('file.')) return property.slice(5).split('.').reduce(ownValue, fileValue(row));
  const key = property.replace(/^note\./, '');
  if (Object.hasOwn(row.properties, key)) return plainValue(row.properties[key]);
  const matched = getLowerKeyMap(row).get(key.toLowerCase());
  if (matched) return plainValue(row.properties[matched]);
  if (key.includes('.')) { const [head, ...rest] = key.split('.'); return rest.reduce(ownValue, plainValue(row.properties[head!])); }
  return null;
}
