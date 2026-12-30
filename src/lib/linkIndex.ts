import { stripInlineFormatting } from './inlineFormatting';
import type { NoteText, VaultFile } from './api';
import { resolveHeadingWikilink } from './headingLinks';
import { findWikilinks, linkResolver, sharedLinkResolver, markdownLinkTarget, vaultLinkPath } from './links';
import { escaped, frontmatterEnd, linkSpans, type Span } from './linkSpans';
import { getTextMapDelta } from './vaultDelta';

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
function extractInlineTags(text: string): string[] {
  const tagText = stripInlineFormatting(text);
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

function spanHasHash(source: string, from: number, to: number): boolean {
  const h = source.indexOf('#', from);
  return h >= 0 && h < to;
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
  let maskedSpans: Span[] | undefined;
  if (wikiText.includes('[[')) {
    const wikis = findWikilinks(wikiText);
    for (let i = 0; i < wikis.length; i += 1) {
      const link = wikis[i]!;
      if (!escaped(text, link.index) && spanHasHash(source, link.index, link.index + link.length)) {
        (maskedSpans ??= []).push({ from: link.index, to: link.index + link.length });
      }
    }
  }
  if (structural && structural.urls.length > 0) {
    for (let i = 0; i < structural.urls.length; i += 1) {
      const u = structural.urls[i]!;
      if (spanHasHash(source, u.from, u.to)) {
        (maskedSpans ??= []).push(u);
      }
    }
  }
  const tagText = maskedSpans ? masked(source, maskedSpans).slice(bodyStart) : markdown;
  return { markdown, tags: extractInlineTags(tagText) };
}

/** A line as it reads: links by their label, without Markdown's marks. */
export function plainLine(line: string): string {
  let out = stripInlineFormatting(line);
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
  const hasFrontmatterComment = rawBodyStart > 0 && spanHasHash(text, 0, rawBodyStart);
  const complex = hasMdLink || hasFrontmatterComment || hasComplexSyntax(text);
  const structural = complex ? linkSpans(text) : undefined;
  const source = structural && structural.blocked.length ? masked(text, structural.blocked) : text;
  let additional: Map<string, { path: string; missing: boolean }> | undefined;
  const bodyStart = rawBodyStart;
  let targets: string[] = [];
  let targetKeys: string[] = [];
  const noteBacklinks: { to: string; context: string }[] = [];
  let bodyTargets: string[] = [];
  const noteBodyBacklinks: { to: string; context: string }[] = [];
  const wikiText = structural && structural.wikiBlocked.length ? masked(source, structural.wikiBlocked) : source;
  const candidates = wikiText.includes('[[') ? findWikilinks(wikiText) : [];
  const links = candidates.length && text.includes('\\')
    ? candidates.filter((link) => !escaped(text, link.index))
    : candidates;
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
    const multi = links.length > 1;
    const targetSet = multi ? new Set<string>() : undefined;
    const targetKeySet = multi ? new Set<string>() : undefined;
    const bodyTargetSet = multi ? new Set<string>() : undefined;
    for (let li = 0; li < links.length; li += 1) {
      const link = links[li]!;
      const keys = pathTargetKeys(link.target);
      if (targetKeySet) {
        for (let k = 0; k < keys.length; k += 1) targetKeySet.add(keys[k]!);
      } else {
        targetKeys = keys;
      }
      const rawDest = link.rawDestination;
      if (rawDest !== undefined && rawDest !== link.target) {
        const rawKeys = pathTargetKeys(rawDest);
        if (targetKeySet) {
          for (let k = 0; k < rawKeys.length; k += 1) targetKeySet.add(rawKeys[k]!);
        } else {
          for (let k = 0; k < rawKeys.length; k += 1) {
            if (!targetKeys.includes(rawKeys[k]!)) targetKeys.push(rawKeys[k]!);
          }
        }
      }
      const file = rawDest !== undefined && (rawDest.includes('#') || rawDest.includes('^'))
        ? resolveHeadingWikilink(rawDest, resolve, path).file
        : resolve(link.target, path);
      if (file?.kind !== 'note') {
        if (!includeGraph) continue;
        const destination = file?.path ?? missingPath(link.target, path);
        if (destination) {
          additional ??= new Map();
          additional.set(destination, { path: destination, missing: !file });
        }
        continue;
      }
      if (file.path === path) continue;
      const isBody = link.index >= bodyStart;
      let context: string | undefined;
      if (!targetSet || !targetSet.has(file.path)) {
        if (targetSet) targetSet.add(file.path);
        else targets = [file.path];
        context = plainLine(lineAtOffset(text, link.index)).slice(0, 160);
        noteBacklinks.push({ to: file.path, context });
      }
      if (isBody && (!bodyTargetSet || !bodyTargetSet.has(file.path))) {
        if (bodyTargetSet) bodyTargetSet.add(file.path);
        else bodyTargets = [file.path];
        noteBodyBacklinks.push({ to: file.path, context: context ?? plainLine(lineAtOffset(text, link.index)).slice(0, 160) });
      }
    }
    if (targetSet) targets = [...targetSet];
    if (bodyTargetSet) bodyTargets = [...bodyTargetSet];
    if (targetKeySet) targetKeys = [...targetKeySet];
  }
  let graphRef: GraphReferences | undefined;
  if (includeGraph) {
    const markdown = bodyStart > 0 ? source.slice(bodyStart) : source;
    let tags: string[];
    if (!markdown.includes('#')) {
      tags = [];
    } else {
      let maskSpans: Span[] | undefined;
      for (let i = 0; i < links.length; i += 1) {
        const l = links[i]!;
        if (l.index + l.length > bodyStart && spanHasHash(source, l.index, l.index + l.length)) {
          (maskSpans ??= []).push({ from: l.index, to: l.index + l.length });
        }
      }
      if (structural && structural.urls.length > 0) {
        for (let i = 0; i < structural.urls.length; i += 1) {
          const u = structural.urls[i]!;
          if (u.to > bodyStart && spanHasHash(source, u.from, u.to)) {
            (maskSpans ??= []).push(u);
          }
        }
      }
      const tagText = maskSpans ? masked(source, maskSpans).slice(bodyStart) : markdown;
      tags = extractInlineTags(tagText);
    }
    graphRef = { additional: additional ? [...additional.values()] : [], tags, markdown };
  }
  return {
    text,
    outgoing: targets,
    backlinks: noteBacklinks,
    bodyOutgoing: bodyTargets,
    bodyBacklinks: noteBodyBacklinks,
    targetKeys,
    graphRef,
  };
}

function sameStrings(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function sameBacklinkItems(a: readonly { to: string; context: string }[], b: readonly { to: string; context: string }[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]!.to !== b[i]!.to || a[i]!.context !== b[i]!.context) return false;
  }
  return true;
}

function sameGraphRef(a: GraphReferences | undefined, b: GraphReferences | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (a.markdown !== b.markdown) return false;
  if (a.tags.length !== b.tags.length || a.additional.length !== b.additional.length) return false;
  for (let i = 0; i < a.tags.length; i += 1) if (a.tags[i] !== b.tags[i]) return false;
  for (let i = 0; i < a.additional.length; i += 1) {
    if (a.additional[i]!.path !== b.additional[i]!.path || a.additional[i]!.missing !== b.additional[i]!.missing) return false;
  }
  return true;
}

function sameRecord(a: NoteLinkRecord, b: NoteLinkRecord): boolean {
  return sameStrings(a.outgoing, b.outgoing)
    && sameBacklinkItems(a.backlinks, b.backlinks)
    && sameStrings(a.bodyOutgoing, b.bodyOutgoing)
    && sameBacklinkItems(a.bodyBacklinks, b.bodyBacklinks)
    && sameGraphRef(a.graphRef, b.graphRef);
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
  let prevTexts: ReadonlyMap<string, string> | undefined;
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
      prevResolve = resolve ?? sharedLinkResolver(files);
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
      prevResolve = resolve ?? sharedLinkResolver(files);
    } else if (resolve) {
      prevResolve = resolve;
    }
    const activeResolve = prevResolve ?? sharedLinkResolver(files);
    const textDelta = !fullReset ? getTextMapDelta(prevTexts, texts) : null;
    prevTexts = texts;

    let indexDirty = fullReset;
    const removedEntries: Array<{ path: string; prev: NoteLinkRecord }> = [];
    const changedEntries: Array<{ path: string; prev: NoteLinkRecord | undefined; next: NoteLinkRecord }> = [];

    if (textDelta) {
      for (const path of textDelta.removedPaths) {
        const cached = records.get(path);
        if (!cached) continue;
        removeKeys(path, cached.targetKeys);
        records.delete(path);
        removedEntries.push({ path, prev: cached });
        indexDirty = true;
      }
      const candidates: string[] = [];
      if (affectedPaths.size === 0) {
        for (const path of textDelta.changedPaths) candidates.push(path);
      } else {
        const union = new Set<string>(textDelta.changedPaths);
        for (const path of affectedPaths) union.add(path);
        for (const path of union) candidates.push(path);
      }
      for (const path of candidates) {
        const text = texts.get(path);
        if (text === undefined) continue;
        const cached = records.get(path);
        if (cached && cached.text === text && !affectedPaths.has(path)) continue;
        const next = extractNoteLinks(path, text, activeResolve, includeGraph);
        if (cached) removeKeys(path, cached.targetKeys);
        addKeys(path, next.targetKeys);
        records.set(path, next);
        // Large batches rebuild from records. Don't retain a second list of every change.
        if (!fullReset && changedEntries.length <= 64 && (!cached || !sameRecord(cached, next))) {
          changedEntries.push({ path, prev: cached, next });
          indexDirty = true;
        }
      }
    } else {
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
        // Large batches rebuild from records. Don't retain a second list of every change.
        if (!fullReset && changedEntries.length <= 64 && (!cached || !sameRecord(cached, next))) {
          changedEntries.push({ path, prev: cached, next });
          indexDirty = true;
        }
      }
    }

    if (indexDirty) {
      if (fullReset || removedEntries.length + changedEntries.length > 64) {
        current = assembleIndex(records, includeGraph);
      } else {
        let outgoing = current.outgoing;
        let backlinks = current.backlinks;
        let bodyOutgoing = current.bodyOutgoing ?? new Map<string, string[]>();
        let bodyBacklinks = current.bodyBacklinks ?? new Map<string, Backlink[]>();
        let graphReferences = current.graphReferences;

        let outgoingCloned = false;
        let backlinksCloned = false;
        let bodyOutgoingCloned = false;
        let bodyBacklinksCloned = false;
        let graphCloned = false;

        const ensureOutgoing = () => { if (!outgoingCloned) { outgoing = new Map(outgoing); outgoingCloned = true; } return outgoing; };
        const ensureBacklinks = () => { if (!backlinksCloned) { backlinks = new Map(backlinks); backlinksCloned = true; } return backlinks; };
        const ensureBodyOutgoing = () => { if (!bodyOutgoingCloned) { bodyOutgoing = new Map(bodyOutgoing); bodyOutgoingCloned = true; } return bodyOutgoing; };
        const ensureBodyBacklinks = () => { if (!bodyBacklinksCloned) { bodyBacklinks = new Map(bodyBacklinks); bodyBacklinksCloned = true; } return bodyBacklinks; };
        const ensureGraph = () => { if (!graphCloned) { graphReferences = new Map(graphReferences); graphCloned = true; } return graphReferences; };

        const stripBacklinks = (fromPath: string, oldItems: readonly { to: string; context: string }[]) => {
          if (!oldItems.length) return;
          const map = ensureBacklinks();
          for (const item of oldItems) {
            const list = map.get(item.to);
            if (!list) continue;
            const filtered = list.filter((entry) => entry.from !== fromPath);
            if (filtered.length) map.set(item.to, filtered);
            else map.delete(item.to);
          }
        };
        const stripBodyBacklinks = (fromPath: string, oldItems: readonly { to: string; context: string }[]) => {
          if (!oldItems.length) return;
          const map = ensureBodyBacklinks();
          for (const item of oldItems) {
            const list = map.get(item.to);
            if (!list) continue;
            const filtered = list.filter((entry) => entry.from !== fromPath);
            if (filtered.length) map.set(item.to, filtered);
            else map.delete(item.to);
          }
        };

        for (const { path, prev } of removedEntries) {
          ensureOutgoing().delete(path);
          ensureBodyOutgoing().delete(path);
          stripBacklinks(path, prev.backlinks);
          stripBodyBacklinks(path, prev.bodyBacklinks);
          if (includeGraph && prev.graphRef) ensureGraph().delete(path);
        }
        for (const { path, prev, next } of changedEntries) {
          if (!prev || !sameStrings(prev.outgoing, next.outgoing)) {
            ensureOutgoing().set(path, next.outgoing);
          }
          if (!prev || !sameStrings(prev.bodyOutgoing, next.bodyOutgoing)) {
            ensureBodyOutgoing().set(path, next.bodyOutgoing);
          }
          if (!prev || !sameBacklinkItems(prev.backlinks, next.backlinks)) {
            if (prev) stripBacklinks(path, prev.backlinks);
            if (next.backlinks.length) {
              const map = ensureBacklinks();
              for (const item of next.backlinks) {
                const existing = map.get(item.to);
                map.set(item.to, existing ? [...existing, { from: path, context: item.context }] : [{ from: path, context: item.context }]);
              }
            }
          }
          if (!prev || !sameBacklinkItems(prev.bodyBacklinks, next.bodyBacklinks)) {
            if (prev) stripBodyBacklinks(path, prev.bodyBacklinks);
            if (next.bodyBacklinks.length) {
              const map = ensureBodyBacklinks();
              for (const item of next.bodyBacklinks) {
                const existing = map.get(item.to);
                map.set(item.to, existing ? [...existing, { from: path, context: item.context }] : [{ from: path, context: item.context }]);
              }
            }
          }
          if (includeGraph && (!prev || !sameGraphRef(prev.graphRef, next.graphRef))) {
            const map = ensureGraph();
            if (next.graphRef) map.set(path, next.graphRef);
            else map.delete(path);
          }
        }
        current = { outgoing, backlinks, bodyOutgoing, bodyBacklinks, graphReferences };
      }
    }
    return current;
  };
}
