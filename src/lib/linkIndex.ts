import type { NoteText, VaultFile } from './api';
import { resolveHeadingWikilink } from './headingLinks';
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
  /** Each note's body-only links (excluding YAML frontmatter), each once. */
  bodyOutgoing?: Map<string, string[]>;
  /** For each note, the notes that link to it from Markdown body text (excluding YAML frontmatter). */
  bodyBacklinks?: Map<string, Backlink[]>;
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
  bodyOutgoing: string[];
  bodyBacklinks: { to: string; context: string }[];
  targetKeys: string[];
  graphRef?: GraphReferences;
}

/** Normalized basename / stem keys for incremental link re-resolution when vault files are added or removed. */
function pathTargetKeys(raw: string): string[] {
  const clean = raw.split('#')[0]!.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  const base = (clean.split('/').at(-1) ?? '').normalize('NFC').toLowerCase();
  if (!base) return [];
  return base.endsWith('.md') && base.length > 3 ? [base, base.slice(0, -3)] : [base];
}

function extractNoteLinks(
  path: string,
  text: string,
  resolve: (target: string, fromPath: string) => VaultFile | undefined,
  includeGraph: boolean,
): NoteLinkRecord {
  const hasMdLink = /\][ \t]*[:(]/.test(text);
  const hasComplex = hasMdLink || /[`<]|~{3}|^[ \t]*(?: {4}|\t)/m.test(text);
  const structural = hasComplex ? linkSpans(text) : { blocked: [], wikiBlocked: [], urls: [] };
  const source = (structural.blocked.length ? masked(text, structural.blocked) : text).replace(/%%[\s\S]*?(?:%%|$)/g, blank);
  const additional = new Map<string, { path: string; missing: boolean }>();
  const front = source.startsWith('---') || source.startsWith('\uFEFF---')
    ? /^(?:\uFEFF)?---\r?\n[\s\S]*?^---[ \t]*\r?(?:\n|$)/m.exec(source)
    : null;
  const bodyStart = front?.index === 0 ? front[0].length : 0;
  const targets = new Set<string>();
  const targetKeySet = new Set<string>();
  const noteBacklinks: { to: string; context: string }[] = [];
  const bodyTargets = new Set<string>();
  const noteBodyBacklinks: { to: string; context: string }[] = [];
  const wikiText = structural.wikiBlocked.length ? masked(source, structural.wikiBlocked) : source;
  const links = wikiText.includes('[[') ? findWikilinks(wikiText).filter((link) => !escaped(text, link.index)) : [];
  if (hasMdLink) {
    for (const { from, to } of structural.urls) {
      if (!source.slice(from, to).trim()) continue;
      const raw = text.slice(from, to);
      const target = markdownLinkTarget(raw.startsWith('<') && raw.endsWith('>') ? raw.slice(1, -1) : raw, path);
      if (target) links.push({ index: from, length: to - from, target, embed: false });
    }
    links.sort((a, b) => a.index - b.index);
  }
  if (links.length > 0) {
    const lines = source.split('\n');
    const originalLines = text.split('\n');
    // The line each link is on, found by walking line ends alongside the links.
    let line = 0;
    let lineEnd = (lines[0] ?? '').length;
    for (const link of links) {
      for (const key of pathTargetKeys(link.target)) targetKeySet.add(key);
      if (link.rawDestination !== undefined) {
        for (const key of pathTargetKeys(link.rawDestination)) targetKeySet.add(key);
      }
      while (link.index > lineEnd && line < lines.length - 1) {
        line += 1;
        lineEnd += 1 + (lines[line] ?? '').length;
      }
      const resolved = link.rawDestination !== undefined
        ? resolveHeadingWikilink(link.rawDestination, resolve, path)
        : { file: resolve(link.target, path), target: link.target };
      const file = resolved.file;
      if (file?.kind !== 'note') {
        if (!includeGraph) continue;
        const destination = file?.path ?? missingPath(link.target, path);
        if (destination) additional.set(destination, { path: destination, missing: !file });
        continue;
      }
      if (file.path === path) continue;
      const isBody = link.index >= bodyStart;
      if (!targets.has(file.path)) {
        targets.add(file.path);
        const context = plainLine(originalLines[line] ?? '').slice(0, 160);
        noteBacklinks.push({ to: file.path, context });
      }
      if (isBody && !bodyTargets.has(file.path)) {
        bodyTargets.add(file.path);
        const context = plainLine(originalLines[line] ?? '').slice(0, 160);
        noteBodyBacklinks.push({ to: file.path, context });
      }
    }
  }
  let graphRef: GraphReferences | undefined;
  if (includeGraph) {
    const tagText = masked(source, links.map(({ index, length }) => ({ from: index, to: index + length })).concat(structural.urls)).slice(bodyStart);
    const tags = [...new Set(Array.from(tagText.matchAll(inlineTag), (match) => match[1]!).filter(validTag))];
    graphRef = { additional: [...additional.values()], tags, markdown: source.slice(bodyStart) };
  }
  return {
    text,
    outgoing: [...targets],
    backlinks: noteBacklinks,
    bodyOutgoing: [...bodyTargets],
    bodyBacklinks: noteBodyBacklinks,
    targetKeys: [...targetKeySet],
    graphRef,
  };
}

function sameRecord(a: NoteLinkRecord, b: NoteLinkRecord): boolean {
  if (
    a.outgoing.length !== b.outgoing.length ||
    a.backlinks.length !== b.backlinks.length ||
    a.bodyOutgoing.length !== b.bodyOutgoing.length ||
    a.bodyBacklinks.length !== b.bodyBacklinks.length
  ) return false;
  for (let i = 0; i < a.outgoing.length; i += 1) if (a.outgoing[i] !== b.outgoing[i]) return false;
  for (let i = 0; i < a.backlinks.length; i += 1) {
    if (a.backlinks[i]!.to !== b.backlinks[i]!.to || a.backlinks[i]!.context !== b.backlinks[i]!.context) return false;
  }
  for (let i = 0; i < a.bodyOutgoing.length; i += 1) if (a.bodyOutgoing[i] !== b.bodyOutgoing[i]) return false;
  for (let i = 0; i < a.bodyBacklinks.length; i += 1) {
    if (a.bodyBacklinks[i]!.to !== b.bodyBacklinks[i]!.to || a.bodyBacklinks[i]!.context !== b.bodyBacklinks[i]!.context) return false;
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
  const bodyOutgoing = new Map<string, string[]>();
  const bodyBacklinks = new Map<string, Backlink[]>();
  const graphReferences = new Map<string, GraphReferences>();
  for (const [path, record] of records) {
    outgoing.set(path, record.outgoing);
    bodyOutgoing.set(path, record.bodyOutgoing);
    for (const item of record.backlinks) {
      let list = backlinks.get(item.to);
      if (!list) { list = []; backlinks.set(item.to, list); }
      list.push({ from: path, context: item.context });
    }
    for (const item of record.bodyBacklinks) {
      let list = bodyBacklinks.get(item.to);
      if (!list) { list = []; bodyBacklinks.set(item.to, list); }
      list.push({ from: path, context: item.context });
    }
    if (includeGraph && record.graphRef) graphReferences.set(path, record.graphRef);
  }
  return { outgoing, backlinks, bodyOutgoing, bodyBacklinks, graphReferences };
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
 * Incremental per-path link index cache. Re-parses only edited/added notes and existing notes
 * referencing added/removed/renamed basenames; returns the exact same `LinkIndex` reference
 * when links/backlinks/graphRefs are unchanged.
 */
export function createLinkIndex() {
  let prevFiles: readonly VaultFile[] | undefined;
  let prevIncludeGraph: boolean | undefined;
  let prevResolve: ((target: string, fromPath: string) => VaultFile | undefined) | undefined;
  const prevFileKinds = new Map<string, VaultFile['kind']>();
  const records = new Map<string, NoteLinkRecord>();
  const byTargetKey = new Map<string, Set<string>>();
  let current: LinkIndex = { outgoing: new Map(), backlinks: new Map(), bodyOutgoing: new Map(), bodyBacklinks: new Map(), graphReferences: new Map() };

  const addKeys = (path: string, keys: readonly string[]) => {
    for (const key of keys) {
      let set = byTargetKey.get(key);
      if (!set) { set = new Set(); byTargetKey.set(key, set); }
      set.add(path);
    }
  };
  const removeKeys = (path: string, keys: readonly string[]) => {
    for (const key of keys) {
      const set = byTargetKey.get(key);
      if (!set) continue;
      set.delete(path);
      if (set.size === 0) byTargetKey.delete(key);
    }
  };

  return (
    texts: ReadonlyMap<string, string>,
    files: VaultFile[],
    includeGraph = true,
    resolve?: (target: string, fromPath: string) => VaultFile | undefined,
  ): LinkIndex => {
    const fullReset = prevIncludeGraph !== includeGraph || prevFiles === undefined;
    const affectedPaths = new Set<string>();
    if (fullReset) {
      prevIncludeGraph = includeGraph;
      prevFiles = files;
      prevResolve = resolve ?? linkResolver(files);
      prevFileKinds.clear();
      for (const file of files) prevFileKinds.set(file.path, file.kind);
      records.clear();
      byTargetKey.clear();
    } else if (prevFiles !== files) {
      const changedKeys = new Set<string>();
      const nextKinds = new Map<string, VaultFile['kind']>();
      for (const file of files) {
        nextKinds.set(file.path, file.kind);
        const prevKind = prevFileKinds.get(file.path);
        if (prevKind !== file.kind) {
          for (const key of pathTargetKeys(file.path)) changedKeys.add(key);
        }
      }
      for (const path of prevFileKinds.keys()) {
        if (!nextKinds.has(path)) {
          for (const key of pathTargetKeys(path)) changedKeys.add(key);
        }
      }
      prevFileKinds.clear();
      for (const [path, kind] of nextKinds) prevFileKinds.set(path, kind);
      for (const key of changedKeys) {
        const watchers = byTargetKey.get(key);
        if (watchers) for (const path of watchers) affectedPaths.add(path);
      }
      prevFiles = files;
      prevResolve = resolve ?? linkResolver(files);
    } else if (resolve) {
      prevResolve = resolve;
    }
    const activeResolve = prevResolve ?? linkResolver(files);

    let indexDirty = fullReset;
    const removedEntries: Array<{ path: string; prev: NoteLinkRecord }> = [];
    const changedEntries: Array<{ path: string; prev: NoteLinkRecord | undefined; next: NoteLinkRecord }> = [];

    for (const [path, cached] of records) {
      if (!texts.has(path)) {
        removeKeys(path, cached.targetKeys);
        records.delete(path);
        removedEntries.push({ path, prev: cached });
        indexDirty = true;
      }
    }
    for (const [path, text] of texts) {
      const cached = records.get(path);
      if (cached && cached.text === text && !affectedPaths.has(path)) continue;
      const next = extractNoteLinks(path, text, activeResolve, includeGraph);
      if (cached) removeKeys(path, cached.targetKeys);
      addKeys(path, next.targetKeys);
      records.set(path, next);
      if (!cached || !sameRecord(cached, next)) {
        changedEntries.push({ path, prev: cached, next });
        indexDirty = true;
      }
    }

    if (indexDirty) {
      if (fullReset || removedEntries.length + changedEntries.length > 64) {
        current = assembleIndex(records, includeGraph);
      } else {
        const outgoing = new Map(current.outgoing);
        const backlinks = new Map(current.backlinks);
        const bodyOutgoing = new Map(current.bodyOutgoing);
        const bodyBacklinks = new Map(current.bodyBacklinks);
        const graphReferences = includeGraph ? new Map(current.graphReferences) : current.graphReferences;

        const stripFromBacklinks = (fromPath: string, oldRecord: NoteLinkRecord) => {
          for (const item of oldRecord.backlinks) {
            const list = backlinks.get(item.to);
            if (!list) continue;
            const filtered = list.filter((entry) => entry.from !== fromPath);
            if (filtered.length) backlinks.set(item.to, filtered);
            else backlinks.delete(item.to);
          }
          for (const item of oldRecord.bodyBacklinks) {
            const list = bodyBacklinks.get(item.to);
            if (!list) continue;
            const filtered = list.filter((entry) => entry.from !== fromPath);
            if (filtered.length) bodyBacklinks.set(item.to, filtered);
            else bodyBacklinks.delete(item.to);
          }
        };

        for (const { path, prev } of removedEntries) {
          outgoing.delete(path);
          bodyOutgoing.delete(path);
          stripFromBacklinks(path, prev);
          if (includeGraph) graphReferences.delete(path);
        }
        for (const { path, prev, next } of changedEntries) {
          outgoing.set(path, next.outgoing);
          bodyOutgoing.set(path, next.bodyOutgoing);
          if (prev) stripFromBacklinks(path, prev);
          for (const item of next.backlinks) {
            const existing = backlinks.get(item.to);
            backlinks.set(item.to, existing ? [...existing, { from: path, context: item.context }] : [{ from: path, context: item.context }]);
          }
          for (const item of next.bodyBacklinks) {
            const existing = bodyBacklinks.get(item.to);
            bodyBacklinks.set(item.to, existing ? [...existing, { from: path, context: item.context }] : [{ from: path, context: item.context }]);
          }
          if (includeGraph) {
            if (next.graphRef) graphReferences.set(path, next.graphRef);
            else graphReferences.delete(path);
          }
        }
        current = { outgoing, backlinks, bodyOutgoing, bodyBacklinks, graphReferences };
      }
    }
    return current;
  };
}
