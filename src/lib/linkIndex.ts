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
  /** The notes that link to each note, each once, with the first line that does. */
  backlinks: Map<string, Backlink[]>;
}

const blank = (match: string) => match.replace(/[^\n]/g, ' ');

function masked(text: string, spans: Span[]): string {
  let cursor = 0, result = '';
  for (const { from, to } of spans.toSorted((a, b) => a.from - b.from)) {
    if (to <= cursor) continue;
    result += text.slice(cursor, from) + blank(text.slice(Math.max(cursor, from), to));
    cursor = to;
  }
  return cursor ? result + text.slice(cursor) : text;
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

/** Wikilinks and Markdown links between notes. Links to images and missing files are left out. */
export function buildLinkIndex(notes: NoteText[], files: VaultFile[], includeGraph = true): LinkIndex {
  const resolve = linkResolver(files);
  const outgoing = new Map<string, string[]>();
  const backlinks = new Map<string, Backlink[]>();
  const graphReferences = new Map<string, GraphReferences>();
  for (const { path, text } of notes) {
    const structural = /[`<]|~{3}|^[ \t]*(?: {4}|\t)|\][ \t]*[:(]/m.test(text) ? linkSpans(text) : { blocked: [], wikiBlocked: [], urls: [] };
    const source = masked(text, structural.blocked).replace(/%%[\s\S]*?(?:%%|$)/g, blank);
    const additional = new Map<string, { path: string; missing: boolean }>();
    const lines = source.split('\n');
    const originalLines = text.split('\n');
    const targets = new Set<string>();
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
      const incoming = backlinks.get(file.path);
      if (incoming) incoming.push({ from: path, context }); else backlinks.set(file.path, [{ from: path, context }]);
    }
    if (includeGraph) {
      const front = /^---\r?\n[\s\S]*?^---[ \t]*\r?(?:\n|$)/m.exec(source);
      const bodyStart = front?.index === 0 ? front[0].length : 0;
      const tagText = masked(source, links.map(({ index, length }) => ({ from: index, to: index + length })).concat(structural.urls)).slice(bodyStart);
      const tags = [...new Set(Array.from(tagText.matchAll(inlineTag), (match) => match[1]!).filter(validTag))];
      graphReferences.set(path, { additional: [...additional.values()], tags, markdown: source.slice(bodyStart) });
    }
    outgoing.set(path, [...targets]);
  }
  return { outgoing, backlinks, graphReferences };
}
