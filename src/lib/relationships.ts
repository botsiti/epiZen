import { isMap, isScalar, isSeq, parseDocument } from 'yaml';
import type { VaultFile } from './api';
import { parseNote } from './frontmatter';
import { resolveHeadingWikilink } from './headingLinks';
import type { Backlink, LinkIndex } from './linkIndex';
import { findWikilinks, linkResolver, noteFolder, noteTitle } from './links';
import { lineEnding } from './text';
import { getTextMapDelta } from './vaultDelta';

export interface RelationshipEdge {
  /** Raw YAML frontmatter property name, e.g. `belongs_to`, `related_to`, `contradicts`. */
  field: string;
  /** Path of the note declaring this frontmatter relationship. */
  sourcePath: string;
  /** Resolved vault path of the target note, or `undefined` if unresolved. */
  targetPath: string | undefined;
  /** Original trimmed wikilink destination (e.g. `Stoicism` or `Meditations#On Anger`). */
  rawTarget: string;
  /** Optional heading suffix from `[[Note#Heading]]`. */
  heading?: string;
  /** Optional display alias from `[[Note|Label]]`. */
  alias?: string;
}

export interface InverseFieldMeta {
  /** Canonical inverse key, e.g. `has`, `children`, `related_to`, `influences`, or `inverse:<field>`. */
  key: string;
  /** Human-readable inverse heading label. */
  label: string;
  /** True when the relationship is bidirectional/lateral (`related_to`). */
  symmetric: boolean;
}

export interface RelationshipIndex {
  /** Outgoing frontmatter relationship edges keyed by source note path. */
  outgoing: ReadonlyMap<string, readonly RelationshipEdge[]>;
  /** Incoming frontmatter relationship edges keyed by resolved target note path. */
  incoming: ReadonlyMap<string, readonly RelationshipEdge[]>;
}

export interface NeighborhoodItem {
  /** Resolved vault path of the neighbor note (`undefined` when target note does not exist). */
  path: string | undefined;
  /** Display title for the neighbor note. */
  title: string;
  /** Folder hint for the neighbor note. */
  folder: string;
  /** Original link destination (including `#Heading` when present) for opening. */
  rawTarget: string;
  /** Optional heading target. */
  heading?: string;
  /** Source frontmatter field name when this item comes from a typed relationship. */
  field?: string;
  /** Optional context line snippet for body backlinks. */
  context?: string;
  /** True when the target note does not currently exist in the vault. */
  missing: boolean;
}

export interface RelationshipGroup {
  /** Stable group key (field key for outgoing, inverse key for incoming). */
  key: string;
  /** Raw source field name (for outgoing removal / metadata). */
  field: string;
  /** Human-readable label shown in UI. */
  label: string;
  direction: 'outgoing' | 'inverse';
  items: readonly NeighborhoodItem[];
}

export interface NoteNeighborhood {
  centerPath: string;
  outgoingGroups: readonly RelationshipGroup[];
  inverseGroups: readonly RelationshipGroup[];
  bodyBacklinks: readonly NeighborhoodItem[];
  bodyOutgoing: readonly NeighborhoodItem[];
  totalConnections: number;
}

/** Suggested quick-pick relationship fields in the `+ Link` adder. */
export const SUGGESTED_RELATIONSHIP_FIELDS = [
  'belongs_to',
  'related_to',
  'influenced_by',
  'project',
  'topic',
] as const;

const CANONICAL_INVERSES: Record<string, InverseFieldMeta> = {
  belongs_to: { key: 'has', label: 'Has', symmetric: false },
  parent: { key: 'children', label: 'Children', symmetric: false },
  related_to: { key: 'related_to', label: 'Related to', symmetric: true },
  influenced_by: { key: 'influences', label: 'Influences', symmetric: false },
};

const normalizeFieldKey = (field: string) =>
  field.trim().toLowerCase().replace(/[\s-]+/g, '_');

/** Converts `belongs_to`, `from_book`, `partOf`, or `key-idea` into a clean sentence-case label. */
export function humanizeRelationshipField(field: string): string {
  const spaced = field
    .trim()
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!spaced) return field;
  return spaced[0]!.toUpperCase() + spaced.slice(1).toLowerCase();
}

/** Resolves the automatic inverse group metadata for a frontmatter relationship field. */
export function inverseFieldMeta(field: string): InverseFieldMeta {
  const normalized = normalizeFieldKey(field);
  const known = CANONICAL_INVERSES[normalized];
  if (known) return known;
  return {
    key: `inverse:${normalized}`,
    label: `Referenced by · ${humanizeRelationshipField(field)}`,
    symmetric: false,
  };
}

const FRONTMATTER_HEAD = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

function splitBom(text: string): { bom: string; content: string } {
  return text.startsWith('\uFEFF') ? { bom: '\uFEFF', content: text.slice(1) } : { bom: '', content: text };
}

function normalizedBasename(pathOrTarget: string): string {
  const withoutHeading = pathOrTarget.split('#')[0] ?? pathOrTarget;
  return noteTitle(withoutHeading.trim()).normalize('NFC').toLowerCase();
}

/**
 * Extracts typed outgoing wikilink relationships from a single note's YAML frontmatter.
 * Reuses `parseNote` with an O(1) fast-path skip when frontmatter has no `[[` links.
 */
export function extractNoteRelationships(
  sourcePath: string,
  text: string,
  resolve: (target: string, fromPath: string) => VaultFile | undefined,
): RelationshipEdge[] {
  const { content } = splitBom(text);
  if (!content.startsWith('---\n') && !content.startsWith('---\r\n')) return [];
  const head = FRONTMATTER_HEAD.exec(content);
  if (!head || !(head[1] ?? '').includes('[[')) return [];

  const { properties, error } = parseNote(content);
  if (error) return [];

  const edges: RelationshipEdge[] = [];
  const seen = new Set<string>();

  for (const [field, value] of Object.entries(properties)) {
    if (!field || field.startsWith('_')) continue;
    const strings = typeof value === 'string'
      ? [value]
      : Array.isArray(value)
        ? value.filter((item): item is string => typeof item === 'string')
        : [];
    if (!strings.length) continue;

    for (const raw of strings) {
      if (!raw.includes('[[')) continue;
      for (const link of findWikilinks(raw)) {
        if (link.embed) continue;
        const rawDest = link.rawDestination ?? (link.heading ? `${link.target}#${link.heading}` : link.target);
        if (!rawDest) continue;
        const resolved = resolveHeadingWikilink(rawDest, resolve, sourcePath);
        const targetPath = resolved.file?.kind === 'note' ? resolved.file.path : undefined;
        // Skip self-links without headings to keep graph edges clean; keep heading self-links out of relationships too.
        if (targetPath === sourcePath) continue;
        const dedupeKey = `${field}\0${targetPath ?? resolved.rawDestination.toLowerCase()}\0${resolved.headingKey ?? ''}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        edges.push({
          field,
          sourcePath,
          targetPath,
          rawTarget: resolved.rawDestination,
          ...(resolved.heading ? { heading: resolved.heading } : {}),
          ...(link.alias ? { alias: link.alias } : {}),
        });
      }
    }
  }

  return edges;
}

function sameEdges(a: readonly RelationshipEdge[], b: readonly RelationshipEdge[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]!;
    const y = b[i]!;
    if (
      x.field !== y.field ||
      x.sourcePath !== y.sourcePath ||
      x.targetPath !== y.targetPath ||
      x.rawTarget !== y.rawTarget ||
      x.heading !== y.heading ||
      x.alias !== y.alias
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Incremental per-note frontmatter relationship index with O(1) delta updates on
 * single-note edits. Preserves exact `RelationshipIndex` reference identity when an
 * edit does not change any frontmatter wikilinks.
 */
export function createRelationshipIndex() {
  let prevFiles: readonly VaultFile[] | undefined;
  let prevTexts: ReadonlyMap<string, string> | undefined;
  let prevFilePaths = new Set<string>();
  let prevResolve: ((target: string, fromPath: string) => VaultFile | undefined) | undefined;
  const perPath = new Map<string, { text: string; edges: readonly RelationshipEdge[]; targetBasenames: ReadonlySet<string> }>();
  const outgoing = new Map<string, readonly RelationshipEdge[]>();
  // targetPath -> (sourcePath -> edges from sourcePath targeting targetPath)
  const incomingBySource = new Map<string, Map<string, RelationshipEdge[]>>();
  const incoming = new Map<string, readonly RelationshipEdge[]>();
  let current: RelationshipIndex = { outgoing: new Map(), incoming: new Map() };
  const noBasenames: ReadonlySet<string> = new Set();
  const dirtyTargets = new Set<string>();

  const basenamesFor = (edges: readonly RelationshipEdge[]): ReadonlySet<string> => {
    if (!edges.length) return noBasenames;
    const set = new Set<string>();
    for (const edge of edges) {
      const rawName = normalizedBasename(edge.rawTarget);
      if (rawName) set.add(rawName);
      if (edge.targetPath) {
        const targetName = normalizedBasename(edge.targetPath);
        if (targetName) set.add(targetName);
      }
    }
    return set;
  };

  const rebuildIncomingForTarget = (targetPath: string) => {
    const sources = incomingBySource.get(targetPath);
    if (!sources || !sources.size) {
      incomingBySource.delete(targetPath);
      incoming.delete(targetPath);
      return;
    }
    const flat: RelationshipEdge[] = [];
    for (const list of sources.values()) flat.push(...list);
    incoming.set(targetPath, flat);
  };

  const detachSource = (sourcePath: string, oldEdges: readonly RelationshipEdge[]) => {
    outgoing.delete(sourcePath);
    if (!oldEdges.length) return;
    const touchedTargets = new Set<string>();
    for (const edge of oldEdges) {
      if (edge.targetPath) touchedTargets.add(edge.targetPath);
    }
    for (const targetPath of touchedTargets) {
      const bySource = incomingBySource.get(targetPath);
      if (bySource) {
        bySource.delete(sourcePath);
        dirtyTargets.add(targetPath);
      }
    }
  };

  const attachSource = (sourcePath: string, newEdges: readonly RelationshipEdge[]) => {
    if (newEdges.length) outgoing.set(sourcePath, newEdges);
    else outgoing.delete(sourcePath);

    const grouped = new Map<string, RelationshipEdge[]>();
    for (const edge of newEdges) {
      if (!edge.targetPath) continue;
      let list = grouped.get(edge.targetPath);
      if (!list) {
        list = [];
        grouped.set(edge.targetPath, list);
      }
      list.push(edge);
    }
    for (const [targetPath, list] of grouped) {
      let bySource = incomingBySource.get(targetPath);
      if (!bySource) {
        bySource = new Map();
        incomingBySource.set(targetPath, bySource);
      }
      bySource.set(sourcePath, list);
      dirtyTargets.add(targetPath);
    }
  };

  return (
    texts: ReadonlyMap<string, string>,
    files: VaultFile[],
    resolve?: (target: string, fromPath: string) => VaultFile | undefined,
  ): RelationshipIndex => {
    let dirty = false;
    const changedBasenames = new Set<string>();

    if (prevFiles !== files) {
      const nextFilePaths = new Set<string>();
      for (const file of files) {
        if (file.kind === 'note') nextFilePaths.add(file.path);
      }
      if (prevFiles !== undefined) {
        for (const p of prevFilePaths) {
          if (!nextFilePaths.has(p)) changedBasenames.add(normalizedBasename(p));
        }
        for (const p of nextFilePaths) {
          if (!prevFilePaths.has(p)) changedBasenames.add(normalizedBasename(p));
        }
      }
      prevFiles = files;
      prevFilePaths = nextFilePaths;
      prevResolve = resolve ?? linkResolver(files);
    } else if (resolve) {
      prevResolve = resolve;
    }
    const activeResolve = prevResolve ?? linkResolver(files);
    const textDelta = changedBasenames.size === 0 ? getTextMapDelta(prevTexts, texts) : null;
    prevTexts = texts;

    if (textDelta) {
      for (const path of textDelta.removedPaths) {
        const cached = perPath.get(path);
        if (!cached) continue;
        perPath.delete(path);
        detachSource(path, cached.edges);
        if (cached.edges.length) dirty = true;
      }
      for (const path of textDelta.changedPaths) {
        const text = texts.get(path);
        if (text === undefined) continue;
        const cached = perPath.get(path);
        if (cached && cached.text === text) continue;
        const nextEdges = extractNoteRelationships(path, text, activeResolve);
        perPath.set(path, { text, edges: nextEdges, targetBasenames: basenamesFor(nextEdges) });
        if (!cached || !sameEdges(cached.edges, nextEdges)) {
          if (cached) detachSource(path, cached.edges);
          attachSource(path, nextEdges);
          dirty = true;
        }
      }
    } else {
      // Direct Map iteration supports deleting keys safely without cloning an entries array.
      for (const [path, cached] of perPath) {
        if (!texts.has(path)) {
          perPath.delete(path);
          detachSource(path, cached.edges);
          dirty = true;
        }
      }

      // O(Δ) re-resolution: only re-extract notes whose text changed OR that reference an added/removed basename.
      for (const [path, text] of texts) {
        const cached = perPath.get(path);
        let needsReindex = !cached || cached.text !== text;
        if (!needsReindex && cached && changedBasenames.size > 0 && cached.targetBasenames.size > 0) {
          for (const name of cached.targetBasenames) {
            if (changedBasenames.has(name)) {
              needsReindex = true;
              break;
            }
          }
        }
        if (!needsReindex) continue;
        const nextEdges = extractNoteRelationships(path, text, activeResolve);
        perPath.set(path, { text, edges: nextEdges, targetBasenames: basenamesFor(nextEdges) });
        if (!cached || !sameEdges(cached.edges, nextEdges)) {
          if (cached) detachSource(path, cached.edges);
          attachSource(path, nextEdges);
          dirty = true;
        }
      }
    }

    if (dirty) {
      // Many notes can reference one project. Flatten each affected incoming
      // list once after the batch, rather than copying all prior links per note.
      for (const target of dirtyTargets) rebuildIncomingForTarget(target);
      dirtyTargets.clear();
      current = {
        outgoing: new Map(outgoing),
        incoming: new Map(incoming),
      };
    }
    return current;
  };
}

/**
 * Unified local neighborhood query combining typed frontmatter relationships,
 * automatic inverses, and strictly body-level backlinks / outgoing links.
 * Preserves multi-group graph truth (a neighbor linked under multiple fields appears in each group).
 */
export function getNoteNeighborhood(
  relationships: RelationshipIndex,
  links: Pick<LinkIndex, 'outgoing' | 'backlinks' | 'bodyOutgoing' | 'bodyBacklinks'>,
  notePath: string,
): NoteNeighborhood {
  const outgoingEdges = relationships.outgoing.get(notePath) ?? [];
  const incomingEdges = relationships.incoming.get(notePath) ?? [];

  // Outgoing groups keyed by raw field name (preserving declaration order).
  const outgoingMap = new Map<string, { field: string; label: string; items: NeighborhoodItem[] }>();
  const symmetricOutgoingTargets = new Map<string, Set<string>>();
  for (const edge of outgoingEdges) {
    let group = outgoingMap.get(edge.field);
    if (!group) {
      group = { field: edge.field, label: humanizeRelationshipField(edge.field), items: [] };
      outgoingMap.set(edge.field, group);
    }
    const displayTarget = edge.targetPath ?? edge.rawTarget;
    group.items.push({
      path: edge.targetPath,
      title: edge.targetPath ? noteTitle(edge.targetPath) : edge.rawTarget,
      folder: edge.targetPath ? noteFolder(edge.targetPath) : '',
      rawTarget: edge.rawTarget,
      ...(edge.heading ? { heading: edge.heading } : {}),
      field: edge.field,
      missing: !edge.targetPath,
    });
    const inv = inverseFieldMeta(edge.field);
    if (inv.symmetric && edge.targetPath) {
      let set = symmetricOutgoingTargets.get(inv.key);
      if (!set) {
        set = new Set();
        symmetricOutgoingTargets.set(inv.key, set);
      }
      set.add(displayTarget);
    }
  }

  const outgoingGroups: RelationshipGroup[] = [...outgoingMap.entries()].map(([field, group]) => ({
    key: `out:${field}`,
    field: group.field,
    label: group.label,
    direction: 'outgoing',
    items: group.items,
  }));

  // Automatic inverse groups keyed by inverse key (e.g. `has`, `children`, `related_to`, `influences`, `inverse:<field>`).
  const inverseMap = new Map<string, { field: string; label: string; items: NeighborhoodItem[]; seen: Set<string> }>();
  for (const edge of incomingEdges) {
    const meta = inverseFieldMeta(edge.field);
    // Avoid duplicating a lateral `related_to` peer that the center note already lists in outgoing `related_to`.
    if (meta.symmetric && symmetricOutgoingTargets.get(meta.key)?.has(edge.sourcePath)) {
      continue;
    }
    let group = inverseMap.get(meta.key);
    if (!group) {
      group = { field: edge.field, label: meta.label, items: [], seen: new Set() };
      inverseMap.set(meta.key, group);
    }
    if (group.seen.has(edge.sourcePath)) continue;
    group.seen.add(edge.sourcePath);
    group.items.push({
      path: edge.sourcePath,
      title: noteTitle(edge.sourcePath),
      folder: noteFolder(edge.sourcePath),
      rawTarget: edge.sourcePath,
      field: edge.field,
      missing: false,
    });
  }

  const inverseGroups: RelationshipGroup[] = [...inverseMap.entries()].map(([key, group]) => ({
    key: `inv:${key}`,
    field: group.field,
    label: group.label,
    direction: 'inverse',
    items: group.items,
  }));

  const rawBodyBacklinks: readonly Backlink[] = links.bodyBacklinks?.get(notePath) ?? links.backlinks.get(notePath) ?? [];
  const bodyBacklinks: NeighborhoodItem[] = rawBodyBacklinks.map((item) => ({
    path: item.from,
    title: noteTitle(item.from),
    folder: noteFolder(item.from),
    rawTarget: item.from,
    context: item.context,
    missing: false,
  }));

  const rawBodyOutgoing: readonly string[] = links.bodyOutgoing?.get(notePath) ?? links.outgoing.get(notePath) ?? [];
  const bodyOutgoing: NeighborhoodItem[] = rawBodyOutgoing.map((targetPath) => ({
    path: targetPath,
    title: noteTitle(targetPath),
    folder: noteFolder(targetPath),
    rawTarget: targetPath,
    missing: false,
  }));

  const totalConnections =
    outgoingGroups.reduce((sum, g) => sum + g.items.length, 0) +
    inverseGroups.reduce((sum, g) => sum + g.items.length, 0) +
    bodyBacklinks.length +
    bodyOutgoing.length;

  return {
    centerPath: notePath,
    outgoingGroups,
    inverseGroups,
    bodyBacklinks,
    bodyOutgoing,
    totalConnections,
  };
}

const VALID_FIELD_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

export function normalizeRelationshipFieldInput(raw: string): string {
  return raw.trim().replace(/\s+/g, '_');
}

export function isValidRelationshipField(field: string): boolean {
  return VALID_FIELD_NAME.test(field) && !field.startsWith('_');
}

function formatWikilinkTarget(target: string): string {
  const clean = target.trim().replace(/^\[\[/, '').replace(/\]\]$/, '').trim();
  if (!clean) throw new Error('Choose a target note to link.');
  return `[[${clean}]]`;
}

const samePath = (a: string | undefined, b: string | undefined) =>
  a !== undefined && b !== undefined && a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();

function stringMatchesRelationshipTarget(
  rawValue: string,
  targetPathOrRaw: string,
  fromPath: string,
  resolve?: (target: string, fromPath: string) => VaultFile | undefined,
): boolean {
  const links = findWikilinks(rawValue).filter((link) => !link.embed);
  if (!links.length) return false;
  const wantedClean = targetPathOrRaw.trim().replace(/^\[\[/, '').replace(/\]\]$/, '').trim();
  const wantedResolved = resolve ? resolveHeadingWikilink(wantedClean, resolve, fromPath) : undefined;
  return links.some((link) => {
    const rawDest = link.rawDestination ?? (link.heading ? `${link.target}#${link.heading}` : link.target);
    if (rawDest.toLowerCase() === wantedClean.toLowerCase()) return true;
    if (resolve && wantedResolved) {
      const candidate = resolveHeadingWikilink(rawDest, resolve, fromPath);
      if (candidate.file && wantedResolved.file && samePath(candidate.file.path, wantedResolved.file.path)) {
        const sameKind = (candidate.fragmentKind ?? 'none') === (wantedResolved.fragmentKind ?? 'none');
        const sameHeading = (candidate.headingKey ?? '') === (wantedResolved.headingKey ?? '');
        const sameBlock = (candidate.blockId?.toLowerCase() ?? '') === (wantedResolved.blockId?.toLowerCase() ?? '');
        if (sameKind && sameHeading && sameBlock) return true;
      }
    }
    return false;
  });
}

function serializeYamlString(value: string): string {
  return JSON.stringify(value);
}

/**
 * Atomically adds a `[[Target]]` wikilink under a YAML frontmatter relationship field,
 * preserving existing frontmatter properties, comments, line endings, and note body.
 */
export function addRelationshipToFrontmatter(
  text: string,
  rawField: string,
  targetLink: string,
  options?: { fromPath?: string; resolve?: (target: string, fromPath: string) => VaultFile | undefined },
): string {
  const field = normalizeRelationshipFieldInput(rawField);
  if (!isValidRelationshipField(field)) {
    throw new Error('Relationship field names use letters, numbers, hyphens, or underscores and cannot start with "_".');
  }
  const wikilink = formatWikilinkTarget(targetLink);
  const eol = lineEnding(text);
  if (!eol) throw new Error('This note mixes line endings, so Epizen won’t edit its frontmatter.');

  const fromPath = options?.fromPath ?? '';
  const resolve = options?.resolve;
  const { bom, content } = splitBom(text);

  // Case 1: No frontmatter at all — prepend clean YAML block (preserving optional leading BOM).
  if (!content.startsWith('---\n') && !content.startsWith('---\r\n')) {
    const block = `---${eol}${field}:${eol}  - ${serializeYamlString(wikilink)}${eol}---${eol}`;
    return content.length ? `${bom}${block}${eol}${content}` : `${bom}${block}`;
  }

  const match = /^---\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(content);
  if (!match) {
    throw new Error('This note has an unclosed frontmatter block, so Epizen won’t edit it.');
  }

  const openLen = content.startsWith('---\r\n') ? 5 : 4;
  const source = match[1] ?? '';

  // Empty frontmatter (`---\n---`)
  if (!source.trim()) {
    const closeStart = content.indexOf('---', openLen);
    return `${bom}${content.slice(0, openLen)}${field}:${eol}  - ${serializeYamlString(wikilink)}${eol}${content.slice(closeStart)}`;
  }

  const doc = parseDocument(source);
  if (doc.errors.length || !isMap(doc.contents)) {
    throw new Error('This note’s frontmatter isn’t valid YAML, so Epizen leaves it to the editor.');
  }

  const pair = doc.contents.items.find((item) => isScalar(item.key) && String(item.key.value) === field);

  // Case 2: Field does not exist yet — append right before closing `---`.
  if (!pair) {
    const insertAt = openLen + source.length;
    const prefix = source.endsWith(eol) || source.endsWith('\n') ? '' : eol;
    return `${bom}${content.slice(0, insertAt)}${prefix}${field}:${eol}  - ${serializeYamlString(wikilink)}${content.slice(insertAt)}`;
  }

  // Case 3: Field exists — inspect existing value.
  const existingValues: string[] = [];
  if (isScalar(pair.value) && typeof pair.value.value === 'string' && pair.value.value.trim()) {
    existingValues.push(pair.value.value);
  } else if (isSeq(pair.value)) {
    for (const item of pair.value.items) {
      if (isScalar(item) && typeof item.value === 'string') existingValues.push(item.value);
    }
  } else if (pair.value !== null && pair.value !== undefined && !(isScalar(pair.value) && pair.value.value == null)) {
    throw new Error(`“${field}” isn’t a plain link or list, so Epizen leaves it to the editor.`);
  }

  // No-op if the link already exists in this field.
  if (existingValues.some((entry) => stringMatchesRelationshipTarget(entry, wikilink, fromPath, resolve))) {
    return text;
  }

  const keyRange = isScalar(pair.key) && pair.key.range ? pair.key.range : undefined;
  const valRange = pair.value && 'range' in pair.value ? pair.value.range : undefined;
  if (!keyRange) throw new Error(`Couldn’t locate “${field}” in frontmatter.`);

  const updated = [...existingValues, wikilink];
  const blockBody = updated.map((item) => `  - ${serializeYamlString(item)}`).join(eol);

  // Replace from just after `field:` through the end of the value range.
  const colonIdx = source.indexOf(':', keyRange[1]);
  if (colonIdx < 0) throw new Error(`Couldn’t locate “${field}” value in frontmatter.`);
  const replaceStart = openLen + colonIdx + 1;
  let rawEnd = valRange ? valRange[1] : colonIdx + 1;

  // Preserve any inline `# comment` on the `field:` line when upgrading scalar/null to block list.
  let inlineComment = '';
  const lineEndInSource = (() => {
    const nl = source.indexOf('\n', colonIdx + 1);
    if (nl < 0) return source.length;
    return nl > 0 && source[nl - 1] === '\r' ? nl - 1 : nl;
  })();
  if (!isSeq(pair.value) && rawEnd <= lineEndInSource) {
    const restOfLine = source.slice(rawEnd, lineEndInSource);
    const commentMatch = /^[ \t]*(#.*)$/.exec(restOfLine);
    if (commentMatch) {
      inlineComment = ` ${commentMatch[1]}`;
      rawEnd = lineEndInSource;
    }
  } else if (isSeq(pair.value)) {
    const keyLineTail = source.slice(colonIdx + 1, lineEndInSource);
    const commentMatch = /^[ \t]*(#.*)$/.exec(keyLineTail);
    if (commentMatch) inlineComment = ` ${commentMatch[1]}`;
  }

  const valueSlice = source.slice(colonIdx + 1, rawEnd);
  const trailingNewline = valueSlice.endsWith(eol) ? eol : valueSlice.endsWith('\n') ? '\n' : '';
  const replaceEnd = openLen + rawEnd - trailingNewline.length;

  return `${bom}${content.slice(0, replaceStart)}${inlineComment}${eol}${blockBody}${content.slice(replaceEnd)}`;
}

/**
 * Atomically removes a matching wikilink from a YAML frontmatter relationship field,
 * preserving all other entries, comments, properties, line endings, and note body.
 */
export function removeRelationshipFromFrontmatter(
  text: string,
  rawField: string,
  targetPathOrRaw: string,
  options?: { fromPath?: string; resolve?: (target: string, fromPath: string) => VaultFile | undefined },
): string {
  const field = rawField.trim();
  if (!field) return text;
  const eol = lineEnding(text);
  if (!eol) throw new Error('This note mixes line endings, so Epizen won’t edit its frontmatter.');
  const { bom, content } = splitBom(text);
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(content);
  if (!match) return text;

  const openLen = content.startsWith('---\r\n') ? 5 : 4;
  const source = match[1] ?? '';
  const doc = parseDocument(source);
  if (doc.errors.length || !isMap(doc.contents)) {
    throw new Error('This note’s frontmatter isn’t valid YAML, so Epizen leaves it to the editor.');
  }

  const pair = doc.contents.items.find((item) => isScalar(item.key) && String(item.key.value) === field);
  if (!pair || !isScalar(pair.key) || !pair.key.range) return text;

  const fromPath = options?.fromPath ?? '';
  const resolve = options?.resolve;
  const keyStart = pair.key.range[0];
  const valRange = pair.value && 'range' in pair.value ? pair.value.range : undefined;

  const removeWholeProperty = (): string => {
    // Expand to full line boundaries inside `source`
    let lineStart = keyStart;
    while (lineStart > 0 && source[lineStart - 1] !== '\n') lineStart -= 1;
    let end = valRange ? valRange[1] : pair.key.range[1];
    while (end < source.length && source[end] !== '\n') end += 1;
    if (end < source.length && source[end] === '\n') end += 1;
    else if (lineStart > 0) {
      // Removing the last line in frontmatter: trim preceding newline too
      lineStart -= source.slice(0, lineStart).endsWith('\r\n') ? 2 : 1;
    }
    const nextSource = source.slice(0, lineStart) + source.slice(end);
    // When removing the sole property in frontmatter, collapse `---\n\n---` cleanly to `---\n---`.
    if (!nextSource.trim()) {
      const afterSource = content.slice(openLen + source.length);
      const closingTrimmed = afterSource.replace(/^\r?\n/, '');
      return `${bom}${content.slice(0, openLen)}${closingTrimmed}`;
    }
    return `${bom}${content.slice(0, openLen)}${nextSource}${content.slice(openLen + source.length)}`;
  };

  if (isScalar(pair.value) && typeof pair.value.value === 'string') {
    if (!stringMatchesRelationshipTarget(pair.value.value, targetPathOrRaw, fromPath, resolve)) return text;
    return removeWholeProperty();
  }

  if (isSeq(pair.value)) {
    const items = pair.value.items;
    const kept: string[] = [];
    let removed = false;
    for (const item of items) {
      if (isScalar(item) && typeof item.value === 'string') {
        if (!removed && stringMatchesRelationshipTarget(item.value, targetPathOrRaw, fromPath, resolve)) {
          removed = true;
          continue;
        }
        kept.push(item.value);
      } else {
        // Non-string item in mixed sequence: preserve by falling back to raw YAML snippet isn't safe
        throw new Error(`“${field}” contains non-text items, so Epizen leaves it to the editor.`);
      }
    }
    if (!removed) return text;
    if (!kept.length) return removeWholeProperty();

    const colonIdx = source.indexOf(':', pair.key.range[1]);
    if (colonIdx < 0 || !valRange) return text;
    const lineEndInSource = (() => {
      const nl = source.indexOf('\n', colonIdx + 1);
      if (nl < 0) return source.length;
      return nl > 0 && source[nl - 1] === '\r' ? nl - 1 : nl;
    })();
    const keyLineTail = source.slice(colonIdx + 1, lineEndInSource);
    const commentMatch = /^[ \t]*(#.*)$/.exec(keyLineTail);
    const inlineComment = commentMatch ? ` ${commentMatch[1]}` : '';

    const replaceStart = openLen + colonIdx + 1;
    const valueSlice = source.slice(colonIdx + 1, valRange[1]);
    const trailingNewline = valueSlice.endsWith(eol) ? eol : valueSlice.endsWith('\n') ? '\n' : '';
    const replaceEnd = openLen + valRange[1] - trailingNewline.length;
    const blockBody = kept.map((entry) => `  - ${serializeYamlString(entry)}`).join(eol);
    return `${bom}${content.slice(0, replaceStart)}${inlineComment}${eol}${blockBody}${content.slice(replaceEnd)}`;
  }

  return text;
}
