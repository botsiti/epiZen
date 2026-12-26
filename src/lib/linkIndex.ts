import type { NoteText, VaultFile } from './api';
import { resolveHeadingWikilink } from './headingLinks';
import { findWikilinks, linkResolver, markdownLinkTarget, vaultLinkPath } from './links';
import { escaped, frontmatterEnd, linkSpans, type Span } from './linkSpans';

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

function blankRange(text: string, from: number, to: number): string {
  let nl = text.indexOf('\n', from);
  if (nl < 0 || nl >= to) return ' '.repeat(to - from);
  let out = '';
  let pos = from;
  while (nl >= 0 && nl < to) {
    if (nl > pos) out += ' '.repeat(nl - pos);
    out += '\n';
    pos = nl + 1;
    nl = text.indexOf('\n', pos);
  }
  if (to > pos) out += ' '.repeat(to - pos);
  return out;
}

function masked(text: string, spans: readonly Span[]): string {
  const n = spans.length;
  if (n === 0) return text;
  if (n === 1) {
    const { from, to } = spans[0]!;
    if (to <= from) return text;
    return text.slice(0, from) + blankRange(text, from, to) + text.slice(to);
  }
  let sorted = true;
  for (let i = 1; i < n; i += 1) {
    const prev = spans[i - 1]!;
    const cur = spans[i]!;
    if (cur.from < prev.from || (cur.from === prev.from && cur.to > prev.to)) {
      sorted = false;
      break;
    }
  }
  const ordered = sorted ? spans : [...spans].sort((a, b) => a.from - b.from || b.to - a.to);
  let out = '', cursor = 0;
  for (let i = 0; i < n; i += 1) {
    const { from, to } = ordered[i]!;
    if (to <= cursor) continue;
    if (from > cursor) out += text.slice(cursor, from);
    out += blankRange(text, from > cursor ? from : cursor, to);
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

const inlineTagUnicode = /^([\p{L}\p{M}\p{N}_/-]+)/u;
export const validTag = (value: string) => /^[\p{L}\p{M}\p{N}_-]+(?:\/[\p{L}\p{M}\p{N}_-]+)*$/u.test(value) && !/^\d+$/.test(value);

function isTagBoundary(code: number): boolean {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 11 || code === 12
    || code === 40 || code === 91 || code === 62 || code === 123 || code === 44 || code === 59 || code === 58
    || code === 0xA0 || code >= 0x2000;
}

function isAsciiTagChar(code: number): boolean {
  return (code >= 97 && code <= 122) || (code >= 65 && code <= 90)
    || (code >= 48 && code <= 57) || code === 95 || code === 45 || code === 47;
}

/** Fast SIMD `indexOf('#')`-driven inline tag extractor matching `inlineTag` + `validTag`. */
function extractInlineTags(tagText: string): string[] {
  let at = tagText.indexOf('#');
  if (at < 0) return [];
  const len = tagText.length;
  let seen: Set<string> | undefined;
  const out: string[] = [];
  while (at >= 0) {
    const nextPos = at + 1;
    if (nextPos < len) {
      const nextCode = tagText.charCodeAt(nextPos);
      // Fast-reject `# Heading`, `##`, whitespace, punctuation.
      if (nextCode !== 32 && nextCode !== 35 && nextCode !== 10 && nextCode !== 13 && nextCode !== 9) {
        const boundaryOk = at === 0 || isTagBoundary(tagText.charCodeAt(at - 1));
        if (boundaryOk) {
          let p = nextPos;
          let hasNonAscii = false;
          let allDigits = true;
          let prevSlash = true; // disallows leading '/'
          let validAscii = true;
          while (p < len) {
            const c = tagText.charCodeAt(p);
            if (c >= 0x80) {
              hasNonAscii = true;
              break;
            }
            if (!isAsciiTagChar(c)) break;
            if (c === 47) {
              if (prevSlash) validAscii = false;
              prevSlash = true;
              allDigits = false;
            } else {
              prevSlash = false;
              if (c < 48 || c > 57) allDigits = false;
            }
            p += 1;
          }
          let candidate: string | undefined;
          if (hasNonAscii) {
            const match = inlineTagUnicode.exec(tagText.slice(nextPos));
            if (match && validTag(match[1]!)) candidate = match[1]!;
            if (match) p = nextPos + match[1]!.length;
          } else if (p > nextPos && validAscii && !prevSlash && !allDigits) {
            candidate = tagText.slice(nextPos, p);
          }
          if (candidate !== undefined) {
            if (out.length === 0) {
              out.push(candidate);
            } else if (out.length === 1) {
              if (out[0] !== candidate) {
                seen = new Set(out);
                seen.add(candidate);
                out.push(candidate);
              }
            } else if (!seen!.has(candidate)) {
              seen!.add(candidate);
              out.push(candidate);
            }
          }
          at = tagText.indexOf('#', p);
          continue;
        }
      }
    }
    at = tagText.indexOf('#', nextPos);
  }
  return out;
}

function isValidAsciiTag(value: string): boolean {
  const len = value.length;
  if (len === 0) return false;
  let allDigits = true;
  let prevSlash = true;
  for (let i = 0; i < len; i += 1) {
    const c = value.charCodeAt(i);
    if (c >= 0x80) return validTag(value);
    if (!isAsciiTagChar(c)) return false;
    if (c === 47) {
      if (prevSlash) return false;
      prevSlash = true;
      allDigits = false;
    } else {
      prevSlash = false;
      if (c < 48 || c > 57) allDigits = false;
    }
  }
  return !prevSlash && !allDigits;
}

export function noteTags(properties: Record<string, unknown>, inline: string[]) {
  const raw = properties.tags ?? properties.tag;
  if (raw === undefined || raw === null) return inline;
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (tag: string) => {
    let clean = tag.trim();
    if (clean.charCodeAt(0) === 35) clean = clean.slice(1);
    if (clean && isValidAsciiTag(clean) && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  };
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length; i += 1) {
      const item: unknown = raw[i];
      if (typeof item === 'string') push(item);
    }
  } else if (typeof raw === 'string') {
    const parts = raw.split(/[,\s]+/);
    for (let i = 0; i < parts.length; i += 1) push(parts[i]!);
  }
  for (let i = 0; i < inline.length; i += 1) {
    const tag = inline[i]!;
    if (!seen.has(tag)) {
      seen.add(tag);
      out.push(tag);
    }
  }
  return out;
}

function hasComplexSyntax(text: string): boolean {
  return text.includes('`')
    || text.includes('<')
    || text.includes('~~~')
    || text.includes('](')
    || text.includes(']:')
    || text.includes('%%')
    || text.includes('\t')
    || text.includes('    ');
}

/** Lightweight markdown/tag extraction for search without linkResolver, line splitting, or backlink construction. */
export function extractSearchFacts(text: string): { markdown: string; tags: string[] } {
  const complex = hasComplexSyntax(text);
  const structural = complex ? linkSpans(text) : undefined;
  const source = structural && structural.blocked.length ? masked(text, structural.blocked) : text;
  const bodyStart = frontmatterEnd(source);
  const markdown = bodyStart > 0 ? source.slice(bodyStart) : source;
  if (!markdown.includes('#')) return { markdown, tags: [] };
  const wikiText = structural && structural.wikiBlocked.length ? masked(source, structural.wikiBlocked) : source;
  const wikiSpans = wikiText.includes('[[')
    ? findWikilinks(wikiText).filter((link) => !escaped(text, link.index)).map(({ index, length }) => ({ from: index, to: index + length }))
    : [];
  const maskedSpans = structural && structural.urls.length ? wikiSpans.concat(structural.urls) : wikiSpans;
  const tagText = maskedSpans.length ? masked(source, maskedSpans).slice(bodyStart) : markdown;
  return { markdown, tags: extractInlineTags(tagText) };
}

/** A line as it reads: links by their label, without Markdown's marks. */
export function plainLine(line: string): string {
  let out = line;
  if (out.includes('[[')) {
    out = out.replace(/!?\[\[([^[\]|#]*)(?:#[^[\]|]*)?(?:\|([^[\]]*))?\]\]/g, (_, target: string, alias?: string) => (alias ?? target).trim());
  }
  if (out.includes('](')) {
    out = out.replace(/!?\[([^\]]+)\]\([^)]*\)/g, '$1');
  }
  out = out.replace(/^\s*(?:>\s*)*(?:#{1,6}\s+|[-*+]\s+(?:\[.\]\s+)?|\d+[.)]\s+)?/, '');
  if (out.includes('*') || out.includes('_') || out.includes('~') || out.includes('=')) {
    out = out.replace(/(\*\*|__|~~|==)(.+?)\1/g, '$2');
  }
  return out.replace(/\s+/g, ' ').trim();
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

function foldTargetKey(value: string): string {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) >= 0x80) return value.normalize('NFC').toLowerCase();
  }
  return value.toLowerCase();
}

/** Normalized basename / stem keys for incremental link re-resolution when vault files are added or removed. */
function pathTargetKeys(raw: string): string[] {
  const hash = raw.indexOf('#');
  const sliced = (hash < 0 ? raw : raw.slice(0, hash)).trim();
  const clean = sliced.includes('\\') ? sliced.replace(/\\/g, '/') : sliced;
  let end = clean.length;
  while (end > 0 && clean.charCodeAt(end - 1) === 47) end -= 1;
  const slash = clean.lastIndexOf('/', end - 1);
  const base = foldTargetKey(clean.slice(slash + 1, end));
  if (!base) return [];
  return base.endsWith('.md') && base.length > 3 ? [base, base.slice(0, -3)] : [base];
}

function lineAtOffset(text: string, offset: number): string {
  const start = offset > 0 ? text.lastIndexOf('\n', offset - 1) + 1 : 0;
  const nl = text.indexOf('\n', offset);
  return nl < 0 ? text.slice(start) : text.slice(start, nl);
}

function extractNoteLinks(
  path: string,
  text: string,
  resolve: (target: string, fromPath: string) => VaultFile | undefined,
  includeGraph: boolean,
): NoteLinkRecord {
  const hasMdLink = text.includes('](') || text.includes(']:');
  const rawBodyStart = frontmatterEnd(text);
  const hasFrontmatterComment = rawBodyStart > 0 && text.indexOf('#', 0) >= 0 && text.indexOf('#', 0) < rawBodyStart;
  const complex = hasMdLink || hasFrontmatterComment || hasComplexSyntax(text);
  const structural = complex ? linkSpans(text) : undefined;
  const source = structural && structural.blocked.length ? masked(text, structural.blocked) : text;
  const additional = new Map<string, { path: string; missing: boolean }>();
  const bodyStart = rawBodyStart;
  const targets = new Set<string>();
  const targetKeySet = new Set<string>();
  const noteBacklinks: { to: string; context: string }[] = [];
  const bodyTargets = new Set<string>();
  const noteBodyBacklinks: { to: string; context: string }[] = [];
  const wikiText = structural && structural.wikiBlocked.length ? masked(source, structural.wikiBlocked) : source;
  const links = wikiText.includes('[[') ? findWikilinks(wikiText).filter((link) => !escaped(text, link.index)) : [];
  if (hasMdLink && structural && structural.urls.length > 0) {
    for (const { from, to } of structural.urls) {
      if (!source.slice(from, to).trim()) continue;
      const raw = text.slice(from, to);
      const target = markdownLinkTarget(raw.startsWith('<') && raw.endsWith('>') ? raw.slice(1, -1) : raw, path);
      if (target) links.push({ index: from, length: to - from, target, embed: false });
    }
    links.sort((a, b) => a.index - b.index);
  }
  if (links.length > 0) {
    for (let li = 0; li < links.length; li += 1) {
      const link = links[li]!;
      for (const key of pathTargetKeys(link.target)) targetKeySet.add(key);
      const rawDest = link.rawDestination;
      if (rawDest !== undefined && rawDest !== link.target) {
        for (const key of pathTargetKeys(rawDest)) targetKeySet.add(key);
      }
      const file = rawDest !== undefined && (rawDest.includes('#') || rawDest.includes('^'))
        ? resolveHeadingWikilink(rawDest, resolve, path).file
        : resolve(link.target, path);
      if (file?.kind !== 'note') {
        if (!includeGraph) continue;
        const destination = file?.path ?? missingPath(link.target, path);
        if (destination) additional.set(destination, { path: destination, missing: !file });
        continue;
      }
      if (file.path === path) continue;
      const isBody = link.index >= bodyStart;
      let context: string | undefined;
      if (!targets.has(file.path)) {
        targets.add(file.path);
        context = plainLine(lineAtOffset(text, link.index)).slice(0, 160);
        noteBacklinks.push({ to: file.path, context });
      }
      if (isBody && !bodyTargets.has(file.path)) {
        bodyTargets.add(file.path);
        noteBodyBacklinks.push({ to: file.path, context: context ?? plainLine(lineAtOffset(text, link.index)).slice(0, 160) });
      }
    }
  }
  let graphRef: GraphReferences | undefined;
  if (includeGraph) {
    const markdown = bodyStart > 0 ? source.slice(bodyStart) : source;
    let tags: string[];
    if (!markdown.includes('#')) {
      tags = [];
    } else {
      const maskSpans: Span[] = [];
      for (let i = 0; i < links.length; i += 1) {
        const l = links[i]!;
        maskSpans.push({ from: l.index, to: l.index + l.length });
      }
      if (structural && structural.urls.length > 0) {
        for (let i = 0; i < structural.urls.length; i += 1) maskSpans.push(structural.urls[i]!);
      }
      const tagText = maskSpans.length ? masked(source, maskSpans).slice(bodyStart) : markdown;
      tags = extractInlineTags(tagText);
    }
    graphRef = { additional: [...additional.values()], tags, markdown };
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
  const byTargetKey = new Map<string, string | Set<string>>();
  let current: LinkIndex = { outgoing: new Map(), backlinks: new Map(), bodyOutgoing: new Map(), bodyBacklinks: new Map(), graphReferences: new Map() };

  const addKeys = (path: string, keys: readonly string[]) => {
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i]!;
      const existing = byTargetKey.get(key);
      if (existing === undefined) byTargetKey.set(key, path);
      else if (typeof existing === 'string') {
        if (existing !== path) byTargetKey.set(key, new Set([existing, path]));
      } else {
        existing.add(path);
      }
    }
  };
  const removeKeys = (path: string, keys: readonly string[]) => {
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i]!;
      const existing = byTargetKey.get(key);
      if (existing === undefined) continue;
      if (typeof existing === 'string') {
        if (existing === path) byTargetKey.delete(key);
      } else {
        existing.delete(path);
        if (existing.size === 0) byTargetKey.delete(key);
      }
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
        if (typeof watchers === 'string') affectedPaths.add(watchers);
        else if (watchers) for (const path of watchers) affectedPaths.add(path);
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
