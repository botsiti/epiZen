import type { VaultFile } from './api';
import { parseWikilinkDestination, splitWikilinkAlias, type FragmentDelimiter } from './wikilinkSyntax';

export interface Wikilink {
  /** Note name or path, without `#heading`, `^block`, or `|alias`. */
  target: string;
  heading?: string;
  blockId?: string;
  fragmentDelimiter?: FragmentDelimiter;
  alias?: string;
  /** True when the alias separator was GFM table-escaped (`\|`). */
  escapedPipe?: boolean;
  /** Exact trimmed destination between `[[` and `|` / `\|` / `]]`, preserving `#` in note titles. */
  rawDestination?: string;
  /** `![[...]]`: show the file in place instead of linking to it. */
  embed: boolean;
}

export interface WikilinkMatch extends Wikilink {
  index: number;
  length: number;
}

export function findWikilinks(text: string): WikilinkMatch[] {
  const out: WikilinkMatch[] = [];
  const len = text.length;
  let pos = text.indexOf('[[');
  while (pos >= 0) {
    const start = pos + 2;
    let end = start;
    let valid = false;
    while (end < len) {
      const c = text.charCodeAt(end);
      if (c === 93 && end + 1 < len && text.charCodeAt(end + 1) === 93) {
        valid = end > start;
        break;
      }
      if (c === 10 || c === 91 || c === 93) break;
      end += 1;
    }
    if (!valid) {
      pos = text.indexOf('[[', pos + 2);
      continue;
    }
    const embed = pos > 0 && text.charCodeAt(pos - 1) === 33;
    const index = embed ? pos - 1 : pos;
    const length = end + 2 - index;
    const inner = text.slice(start, end);
    // Fast path for plain `[[Target]]` with no alias `|`, heading `#`, or block `^`.
    if (!inner.includes('|') && !inner.includes('#') && !inner.includes('^')) {
      const trimmed = inner.trim();
      out.push({
        target: trimmed,
        rawDestination: trimmed,
        embed,
        index,
        length,
      });
    } else {
      const split = splitWikilinkAlias(inner);
      const dest = parseWikilinkDestination(inner.slice(split.destFrom, split.destTo));
      out.push({
        target: dest.target,
        heading: dest.fragmentKind === 'heading' ? dest.heading : undefined,
        blockId: dest.fragmentKind === 'block' ? dest.blockId : undefined,
        fragmentDelimiter: dest.fragmentDelimiter,
        alias: split.alias,
        escapedPipe: split.escapedPipe || undefined,
        rawDestination: split.rawDestination,
        embed,
        index,
        length,
      });
    }
    pos = text.indexOf('[[', end + 2);
  }
  return out;
}

const KNOWN_EXTENSION = /\.(md|base|svg|png|jpe?g|gif|webp)$/i;

function normalize(path: string): string {
  for (let i = 0; i < path.length; i += 1) {
    if (path.charCodeAt(i) >= 0x80) return path.normalize('NFC').toLowerCase();
  }
  return path.toLowerCase();
}
const folderOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);
const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** Resolve an explicit vault-root or note-relative path without escaping the vault. */
export function vaultLinkPath(target: string, fromPath: string): string | undefined {
  const parts = target.startsWith('/') ? [] : noteFolder(fromPath).split('/').filter(Boolean);
  for (const part of target.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!parts.length) return undefined;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join('/');
}

export function relativeLinkPath(fromPath: string, target: string): string {
  const from = noteFolder(fromPath).split('/').filter(Boolean);
  const to = target.split('/');
  while (from[0] && to[0] && normalize(from[0]) === normalize(to[0])) {
    from.shift();
    to.shift();
  }
  return [...from.map(() => '..'), ...to].join('/');
}

export const encodeLinkPath = (path: string) => path.split('/').map((part) =>
  encodeURIComponent(part).replace(/[!'()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)
).join('/');

const explicit = /^(?:\.{1,2}\/|\/)/;
const withExtension = (target: string, exact: boolean) => normalize(KNOWN_EXTENSION.test(target) || exact ? target : `${target}.md`);

/**
 * Finds the file a wikilink points at, the way Obsidian does: by file name anywhere in
 * the vault (or by path when the link has a `/`), case-insensitive, `.md` implied.
 * When several files match, the one in the linking note's folder wins, then the shortest path.
 */
export function resolveLink(target: string, files: VaultFile[], fromPath?: string): VaultFile | undefined {
  if (!target) {
    if (fromPath === undefined) return undefined;
    const normFrom = normalize(fromPath);
    return files.find((file) => normalize(file.path) === normFrom);
  }
  if (explicit.test(target)) {
    const path = vaultLinkPath(target, fromPath ?? '');
    if (!path) return undefined;
    return files.find((file) => normalize(file.path) === normalize(path))
      ?? files.find((file) => normalize(file.path) === withExtension(path, false));
  }

  const exactFile = files.some((file) => { const p = normalize(file.path); const t = normalize(target); return p === t || baseName(p) === t || p.endsWith(`/${t}`); });
  const wanted = normalize(KNOWN_EXTENSION.test(target) || exactFile ? target : `${target}.md`);
  const byPath = wanted.includes('/');
  const matches = files.filter((file) => {
    const path = normalize(file.path);
    return byPath ? path === wanted || path.endsWith(`/${wanted}`) : baseName(path) === wanted;
  });
  // An explicit vault path wins over an identically named suffix elsewhere.
  if (byPath) { const exact = matches.find((file) => normalize(file.path) === wanted); if (exact) return exact; }
  if (matches.length <= 1) return matches[0];

  const home = fromPath === undefined ? undefined : normalize(folderOf(fromPath));
  return matches.toSorted((a, b) => {
    const aHome = normalize(folderOf(a.path)) === home ? 0 : 1;
    const bHome = normalize(folderOf(b.path)) === home ? 0 : 1;
    return aHome - bHome || a.path.length - b.path.length || a.path.localeCompare(b.path);
  })[0];
}

/**
 * `resolveLink` for many links at once: the same rules, with notes looked up by name instead
 * of scanning every file per link. For backlinks and the graph.
 */
export function linkResolver(files: readonly VaultFile[]): (target: string, fromPath: string) => VaultFile | undefined {
  const byName = new Map<string, VaultFile | VaultFile[]>(), bySuffix = new Map<string, VaultFile | VaultFile[]>();
  const byPath = new Map<string, VaultFile>();
  const add = (index: Map<string, VaultFile | VaultFile[]>, key: string, file: VaultFile) => {
    const existing = index.get(key);
    if (!existing) index.set(key, file);
    else if (Array.isArray(existing)) existing.push(file);
    else index.set(key, [existing, file]);
  };
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i]!;
    const path = normalize(file.path);
    if (!byPath.has(path)) byPath.set(path, file);
    const slash = path.lastIndexOf('/');
    add(byName, slash < 0 ? path : path.slice(slash + 1), file);
    // Index folder suffixes too: [[2026/Plan]] should not scan the entire vault.
    let nextSlash = path.indexOf('/');
    if (nextSlash >= 0) {
      add(bySuffix, path, file);
      while (nextSlash >= 0) {
        const suffix = path.slice(nextSlash + 1);
        const deeper = suffix.indexOf('/');
        if (deeper < 0) break;
        add(bySuffix, suffix, file);
        nextSlash += 1 + deeper;
      }
    }
  }
  return (target, fromPath) => {
    if (!target) return byPath.get(normalize(fromPath));
    const first = target.charCodeAt(0);
    if (first === 47 || (first === 46 && (target.charCodeAt(1) === 47 || (target.charCodeAt(1) === 46 && target.charCodeAt(2) === 47)))) {
      const path = vaultLinkPath(target, fromPath);
      return path ? byPath.get(normalize(path)) ?? byPath.get(withExtension(path, false)) : undefined;
    }
    const normalized = normalize(target);
    const hasSlash = normalized.includes('/');
    const wanted = KNOWN_EXTENSION.test(target) || byPath.has(normalized) || byName.has(normalized) || (hasSlash && bySuffix.has(normalized)) ? normalized : `${normalized}.md`;
    if (hasSlash) {
      const direct = byPath.get(wanted);
      if (direct) return direct;
    }
    const entry = (hasSlash ? bySuffix : byName).get(wanted);
    if (!entry) return undefined;
    if (!Array.isArray(entry)) return entry;
    if (entry.length <= 1) return entry[0];
    const home = normalize(folderOf(fromPath));
    // Pick without sorting or altering the shared candidates.
    return entry.reduce((best, candidate) => {
      const order = Number(normalize(folderOf(candidate.path)) !== home) - Number(normalize(folderOf(best.path)) !== home)
        || candidate.path.length - best.path.length || candidate.path.localeCompare(best.path);
      return order < 0 ? candidate : best;
    });
  };
}

// All mounted editors, previews and note readers share the same immutable
// listing. A structural file change creates a new listing and thus a new index.
const listingResolvers = new WeakMap<readonly VaultFile[], ReturnType<typeof linkResolver>>();
export function sharedLinkResolver(files: readonly VaultFile[]) {
  let resolve = listingResolvers.get(files);
  if (!resolve) {
    resolve = linkResolver(files);
    listingResolvers.set(files, resolve);
  }
  return resolve;
}

const KNOWN_LINK_TARGET = /^(.*?\.(?:md|base|svg|png|jpe?g|gif|webp))(?=[?#]|$)/i;

function safeDecodeLinkComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value.replace(/%(?:[\da-f]{2})+/gi, (seq) => {
      try { return decodeURIComponent(seq); } catch { return seq; }
    });
  }
}

/** A regular Markdown URL is relative to the note with a leading slash for the vault root. */
export function markdownLinkTarget(href: string | undefined, fromPath: string): string | undefined {
  if (!href || /^(?:[a-z][a-z\d+.-]*:|\/\/|#|\?)/i.test(href)) return undefined;
  const known = KNOWN_LINK_TARGET.exec(href);
  const raw = known ? known[1]! : (href.split(/[?#]/, 1)[0] ?? '');
  const path = vaultLinkPath(safeDecodeLinkComponent(raw), fromPath);
  return path ? `/${path}` : undefined;
}

/** A note's title is its file name without `.md`, as in Obsidian. */
export function noteTitle(path: string): string {
  return baseName(path).replace(/\.(md|base)$/i, '');
}

export function noteFolder(path: string): string {
  return folderOf(path).replace(/\/$/, '');
}
