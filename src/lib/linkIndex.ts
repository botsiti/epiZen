import type { NoteText, VaultFile } from './api';
import { findWikilinks, linkResolver, markdownLinkTarget, vaultLinkPath } from './links';
import { escaped, linkSpans, type Span } from './linkSpans';

export interface Backlink {
  /** The note that links. */
  from: string;
  /** The line the link sits on, for context. */
  context: string;
}

export interface GraphReferences {
  additional: { path: string; missing: boolean }[];
  tags: string[];
  markdown: string;
}

export interface LinkIndex {
  /** Code-aware references for graph nodes outside the note-to-note backlink index. */
  graphReferences: Map<string, GraphReferences>;
  /** Each note's links to other notes that exist, each once. */
  outgoing: Map<string, string[]>;
  /** For each note, the notes that link to it, with the line they do it on. */
  backlinks: Map<string, Backlink[]>;
}

const blank = (segment: string) => segment.replace(/[^\n]/g, ' ');

function masked(text: string, spans: Span[]): string {
  if (!spans.length) return text;
  const sorted = [...spans].sort((a, b) => a.from - b.from || b.to - a.to);
  let out = '', cursor = 0;
  for (const { from, to } of sorted) {
    if (to <= cursor) continue;
    if (from > cursor) out += text.slice(cursor, from);
    out += blank(text.slice(Math.max(from, cursor), to));
    cursor = to;
  }
  return out + text.slice(cursor);
}

/** A missing name with the same implied extension and relative path rules as a vault link. */
function missingPath(target: string, from: string): string | undefined {
  if (!target || /^[a-z][a-z\d+.-]*:\/\//i.test(target)) return;
  const path = /^(?:\.{1,2}\/|\/)/.test(target) ? vaultLinkPath(target, from) : vaultLinkPath('/' + target, '');
  if (!path) return;
  return /\.[^./]+$/.test(path) ? path : path + '.md';
}

const inlineTag = /(?:^|[\s([>{,;:])#([\p{L}\p{M}\p{N}_/-]+)/gu;
export const validTag = (value: string) => /^[\p{L}\p{M}\p{N}_-]+(?:\/[\p{L}\p{M}\p{N}_-]+)*$/u.test(value) && !/^\d+$/.test(value);

export function noteTags(properties: Record<string, unknown>, inline: string[]) {
  const raw = properties.tags ?? properties.tag;
  const tags = Array.isArray(raw) ? raw as unknown[] : typeof raw === 'string' ? raw.split(/[,\s]+/) : [];
  return [...new Set([...tags.filter((tag): tag is string => typeof tag === 'string').map((tag) => tag.trim().replace(/^#/, '')).filter(validTag), ...inline])];
}

/** Lightweight markdown/tag extraction for search without linkResolver, line splitting, or backlink construction. */
export function extractSearchFacts(text: string): { markdown: string; tags: string[] } {
  const hasComplex = /[`<]|~{3}|^[ \t]*(?: {4}|\t)|\][ \t]*[:(]/m.test(text);
  const structural = hasComplex ? linkSpans(text) : { blocked: [], wikiBlocked: [], urls: [] };
  const source = (structural.blocked.length ? masked(text, structural.blocked) : text).replace(/%%[\s\S]*?(?:%%|$)/g, blank);
  const front = /^---\r?\n[\s\S]*?^---[ \t]*\r?(?:\n|$)/m.exec(source);
  const bodyStart = front?.index === 0 ? front[0].length : 0;
  const markdown = source.slice(bodyStart);
  if (!markdown.includes('#')) return { markdown, tags: [] };
  const wikiText = structural.wikiBlocked.length ? masked(source, structural.wikiBlocked) : source;
  const wikiSpans = findWikilinks(wikiText).filter((link) => !escaped(text, link.index)).map(({ index, length }) => ({ from: index, to: index + length }));
  const maskedSpans = structural.urls.length ? wikiSpans.concat(structural.urls) : wikiSpans;
  const tagText = (maskedSpans.length ? masked(source, maskedSpans) : source).slice(bodyStart);
  const tags = [...new Set(Array.from(tagText.matchAll(inlineTag), (match) => match[1]!).filter(validTag))];
  return { markdown, tags };
}

/** A line as it reads: links by their label, without Markdown's marks. */
export function plainLine(line: string): string {
  return line
    .replace(/!?\[\[([^[\]|#]*)(?:#[^[\]|]*)?(?:\|([^[\]]*))?\]\]/g, (_, target: string, alias?: string) => (alias ?? target).trim())
    .replace(/!?\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:>\s*)*(?:#{1,6}\s+|[-*+]\s+(?:\[.\]\s+)?|\d+[.)]\s+)?/, '')
    .replace(/(\*\*|__|~~|==)(.+?)\1/g, '$2')
    .replace(/\s+/g, ' ')
    .trim();
}

interface NoteLinkRecord {
  text: string;
  outgoing: string[];
  backlinks: { to: string; context: string }[];
  graphRef?: GraphReferences;
}

function extractNoteLinks(
  path: string,
  text: string,
  resolve: (target: string, fromPath: string) => VaultFile | undefined,
  includeGraph: boolean,
): NoteLinkRecord {
  const structural = /[`<]|~{3}|^[ \t]*(?: {4}|\t)|\][ \t]*[:(]/m.test(text) ? linkSpans(text) : { blocked: [], wikiBlocked: [], urls: [] };
  const source = masked(text, structural.blocked).replace(/%%[\s\S]*?(?:%%|$)/g, blank);
  const additional = new Map<string, { path: string; missing: boolean }>();
  const lines = source.split('\n');
  const originalLines = text.split('\n');
  const targets = new Set<string>();
  const noteBacklinks: { to: string; context: string }[] = [];
  // The line each link is on, found by walking line ends alongside the links.
  let line = 0;
  let lineEnd = (lines[0] ?? '').length;
  const wikiText = masked(source, structural.wikiBlocked);
  const links = findWikilinks(wikiText).filter((link) => !escaped(text, link.index));
  if (/\][ \t]*[:(]/.test(text)) {
    for (const { from, to } of structural.urls) {
      if (!source.slice(from, to).trim()) continue;
      const raw = text.slice(from, to);
      const target = markdownLinkTarget(raw.startsWith('<') && raw.endsWith('>') ? raw.slice(1, -1) : raw, path);
      if (target) links.push({ index: from, length: to - from, target, embed: false });
    }
    links.sort((a, b) => a.index - b.index);
  }
  for (const link of links) {
    while (link.index > lineEnd && line < lines.length - 1) {
      line += 1;
      lineEnd += 1 + (lines[line] ?? '').length;
    }
    const file = resolve(link.target, path);
    if (file?.kind !== 'note') {
      if (!includeGraph) continue;
      const destination = file?.path ?? missingPath(link.target, path);
      if (destination) additional.set(destination, { path: destination, missing: !file });
      continue;
    }
    if (file.path === path || targets.has(file.path)) continue;
    targets.add(file.path);
    const context = plainLine(originalLines[line] ?? '').slice(0, 160);
    noteBacklinks.push({ to: file.path, context });
  }
  let graphRef: GraphReferences | undefined;
  if (includeGraph) {
    const front = /^---\r?\n[\s\S]*?^---[ \t]*\r?(?:\n|$)/m.exec(source);
    const bodyStart = front?.index === 0 ? front[0].length : 0;
    const tagText = masked(source, links.map(({ index, length }) => ({ from: index, to: index + length })).concat(structural.urls)).slice(bodyStart);
    const tags = [...new Set(Array.from(tagText.matchAll(inlineTag), (match) => match[1]!).filter(validTag))];
    graphRef = { additional: [...additional.values()], tags, markdown: source.slice(bodyStart) };
  }
  return { text, outgoing: [...targets], backlinks: noteBacklinks, graphRef };
}

function sameRecord(a: NoteLinkRecord, b: NoteLinkRecord): boolean {
  if (a.outgoing.length !== b.outgoing.length || a.backlinks.length !== b.backlinks.length) return false;
  for (let i = 0; i < a.outgoing.length; i += 1) if (a.outgoing[i] !== b.outgoing[i]) return false;
  for (let i = 0; i < a.backlinks.length; i += 1) {
    if (a.backlinks[i]!.to !== b.backlinks[i]!.to || a.backlinks[i]!.context !== b.backlinks[i]!.context) return false;
  }
  if (!a.graphRef && !b.graphRef) return true;
  if (!a.graphRef || !b.graphRef) return false;
  if (a.graphRef.markdown !== b.graphRef.markdown) return false;
  if (a.graphRef.tags.length !== b.graphRef.tags.length || a.graphRef.additional.length !== b.graphRef.additional.length) return false;
  for (let i = 0; i < a.graphRef.tags.length; i += 1) if (a.graphRef.tags[i] !== b.graphRef.tags[i]) return false;
  for (let i = 0; i < a.graphRef.additional.length; i += 1) {
    if (a.graphRef.additional[i]!.path !== b.graphRef.additional[i]!.path || a.graphRef.additional[i]!.missing !== b.graphRef.additional[i]!.missing) return false;
  }
  return true;
}

function assembleIndex(records: ReadonlyMap<string, NoteLinkRecord>, includeGraph: boolean): LinkIndex {
  const outgoing = new Map<string, string[]>();
  const backlinks = new Map<string, Backlink[]>();
  const graphReferences = new Map<string, GraphReferences>();
  for (const [path, record] of records) {
    outgoing.set(path, record.outgoing);
    for (const item of record.backlinks) {
      let list = backlinks.get(item.to);
      if (!list) { list = []; backlinks.set(item.to, list); }
      list.push({ from: path, context: item.context });
    }
    if (includeGraph && record.graphRef) graphReferences.set(path, record.graphRef);
  }
  return { outgoing, backlinks, graphReferences };
}

/** Wikilinks and Markdown links between notes. Links to images and missing files are left out. */
export function buildLinkIndex(
  notes: NoteText[],
  files: VaultFile[],
  includeGraph = true,
  resolve: (target: string, fromPath: string) => VaultFile | undefined = linkResolver(files),
): LinkIndex {
  const records = new Map<string, NoteLinkRecord>();
  for (const { path, text } of notes) records.set(path, extractNoteLinks(path, text, resolve, includeGraph));
  return assembleIndex(records, includeGraph);
}

/**
 * Incremental per-path link index cache. Only re-parses the note(s) whose content changed;
 * returns the exact same \`LinkIndex\` reference when links/backlinks/graphRefs are unchanged.
 */
export function createLinkIndex() {
  let prevFiles: readonly VaultFile[] | undefined;
  let prevIncludeGraph: boolean | undefined;
  let prevResolve: ((target: string, fromPath: string) => VaultFile | undefined) | undefined;
  const records = new Map<string, NoteLinkRecord>();
  let current: LinkIndex = { outgoing: new Map(), backlinks: new Map(), graphReferences: new Map() };

  return (
    texts: ReadonlyMap<string, string>,
    files: VaultFile[],
    includeGraph = true,
    resolve?: (target: string, fromPath: string) => VaultFile | undefined,
  ): LinkIndex => {
    const structureChanged = prevFiles !== files || prevIncludeGraph !== includeGraph;
    if (structureChanged) {
      prevFiles = files;
      prevIncludeGraph = includeGraph;
      prevResolve = resolve ?? linkResolver(files);
      records.clear();
    } else if (resolve) {
      prevResolve = resolve;
    }
    const activeResolve = prevResolve ?? linkResolver(files);

    let indexDirty = structureChanged;
    for (const path of records.keys()) {
      if (!texts.has(path)) {
        records.delete(path);
        indexDirty = true;
      }
    }
    for (const [path, text] of texts) {
      const cached = records.get(path);
      if (cached && cached.text === text) continue;
      const next = extractNoteLinks(path, text, activeResolve, includeGraph);
      records.set(path, next);
      if (!cached || !sameRecord(cached, next)) indexDirty = true;
    }

    if (indexDirty) current = assembleIndex(records, includeGraph);
    return current;
  };
}
