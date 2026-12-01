import type { VaultFile } from './api';
import { parseNote } from './frontmatter';
import { buildGraph, endOf, type Graph, type GraphNode } from './graph';
import type { GraphOptions } from './graphOptions';
import { compileGraphQuery } from './graphQueries';
import { validTag, type LinkIndex } from './linkIndex';
import { noteTitle } from './links';

const normalized = (value: string) => value.normalize('NFC').toLowerCase();
const radius = (degree: number) => Math.min(3 + Math.sqrt(degree) * 1.6, 14);
type Metadata = Pick<GraphNode, 'title' | 'kind' | 'path' | 'created' | 'search'>;

function noteTags(properties: Record<string, unknown>, inline: string[]) {
  const raw = properties.tags ?? properties.tag;
  const tags = Array.isArray(raw) ? raw as unknown[] : typeof raw === 'string' ? raw.split(/[,\s]+/) : [];
  return [...new Set([...tags.filter((tag): tag is string => typeof tag === 'string').map((tag) => tag.trim().replace(/^#/, '')).filter(validTag), ...inline])];
}

/** Files retain their vault IDs. A leading slash namespaces virtual IDs away from any real vault path. */
export function buildVaultGraph(files: VaultFile[], texts: ReadonlyMap<string, string>, index: LinkIndex): Graph {
  const metadata = new Map<string, Metadata>();
  const outgoing = new Map<string, string[]>();
  const reference = (id: string, data: Metadata) => {
    const existing = metadata.get(id);
    if (!existing) metadata.set(id, data);
    else if (data.created !== undefined && (existing.created === undefined || data.created < existing.created)) existing.created = data.created;
  };
  for (const file of files) {
    const { path, created } = file;
    const node: Metadata = { title: noteTitle(path), path, created, kind: file.kind === 'note' ? 'note' : 'attachment' };
    metadata.set(path, node);
    if (file.kind !== 'note') continue;
    const text = texts.get(path) ?? '';
    const { properties, body } = parseNote(text);
    const facts = index.graphReferences.get(path);
    const tags = noteTags(properties, facts?.tags ?? []);
    node.search = { text, properties, markdown: facts?.markdown ?? body, tags };
    const targets = [...(index.outgoing.get(path) ?? [])];
    for (const item of facts?.additional ?? []) {
      const id = item.missing ? '/missing/' + normalized(item.path) : item.path;
      if (item.missing) reference(id, { kind: 'missing', path: item.path, title: noteTitle(item.path), created });
      targets.push(id);
    }
    for (const tag of tags) {
      const id = '/tag/' + normalized(tag);
      reference(id, { kind: 'tag', title: '#' + tag, created, search: { text: '', markdown: '', tags: [tag], properties: {} } });
      targets.push(id);
    }
    outgoing.set(path, targets);
  }
  const graph = buildGraph([...metadata.keys()], outgoing);
  for (const node of graph.nodes) Object.assign(node, metadata.get(node.id));
  return graph;
}

/** Exclusions are rooted vault paths, folders (all descendants), or shell-style globs. */
function excludedPath(pattern: string): (path: string) => boolean {
  const raw = normalized(pattern.trim().replace(/^\/+|\/+$/g, ''));
  if (!raw) return () => false;
  if (!/[?*]/.test(raw)) return (path) => path === raw || path.startsWith(raw + '/');
  let source = '^';
  for (let i = 0; i < raw.length; i++) {
    if (raw.startsWith('**/', i)) { source += '(?:.*/)?'; i += 2; }
    else if (raw.startsWith('**', i)) { source += '.*'; i++; }
    else if (raw[i] === '*') source += '[^/]*';
    else if (raw[i] === '?') source += '[^/]';
    else source += raw[i]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  const compiled = new RegExp(source + '(?:/.*)?$');
  return (path) => compiled.test(path);
}

type Edge = { source: string; target: string; reverse?: boolean };

function localEdges(edges: Edge[], center: string, options: GraphOptions): { visible: Set<string>; links: Edge[] } {
  const steps = new Map<string, Set<string>>();
  const connect = (from: string, to: string) => {
    const next = steps.get(from);
    if (next) next.add(to); else steps.set(from, new Set([to]));
  };
  for (const { source, target, reverse } of edges) {
    if (options.outgoing || (options.incoming && reverse)) connect(source, target);
    if (options.incoming || (options.outgoing && reverse)) connect(target, source);
  }
  const depths = new Map([[center, 0]]);
  let ring = [center];
  for (let depth = 1; ring.length && depth <= options.depth; depth++) {
    const next: string[] = [];
    for (const from of ring) for (const to of steps.get(from) ?? []) {
      if (!depths.has(to)) { depths.set(to, depth); next.push(to); }
    }
    ring = next;
  }
  const links: Edge[] = [];
  for (const edge of edges) {
    const from = depths.get(edge.source), to = depths.get(edge.target);
    if (from === undefined || to === undefined) continue;
    if (from === to) { if (options.neighborLinks) links.push(edge); continue; }
    const forward = from < to ? options.outgoing : options.incoming;
    const backward = edge.reverse && (from < to ? options.incoming : options.outgoing);
    if (forward) links.push({ ...edge, reverse: backward || undefined });
    else if (backward) links.push({ source: edge.target, target: edge.source });
  }
  return { visible: new Set(depths.keys()), links };
}

/** Filter before calculating visible degree and local reach. Layout mutations stay in this view. */
export function filterGraph(graph: Graph, options: GraphOptions, center?: string, inheritedExclusions: readonly string[] = []): Graph {
  const matches = compileGraphQuery(options.query);
  const excluded = options.excludedPaths.map(excludedPath);
  for (const path of inheritedExclusions) {
    if (path.length > 2 && path.startsWith('/') && path.endsWith('/')) {
      try { const expression = new RegExp(path.slice(1, -1), 'i'); excluded.push((name) => expression.test(name)); }
      catch { /* Obsidian can leave an unfinished expression in its saved settings. */ }
    } else excluded.push(excludedPath(path));
  }
  const groups = options.groups.filter((group) => group.query.trim()).map((group) => ({ color: group.color, matches: compileGraphQuery(group.query) }));
  const candidates = graph.nodes.filter((node) => {
    if (node.kind === 'attachment' && !options.attachments || node.kind === 'tag' && !options.tags || node.kind === 'missing' && options.existingOnly) return false;
    const path = normalized(node.path ?? node.id);
    if (excluded.some((test) => test(path))) return false;
    return node.id === center || matches(node);
  });
  let visible = new Set(candidates.map(({ id }) => id));
  let links: Edge[] = [];
  for (const link of graph.links) {
    const source = endOf(link.source), target = endOf(link.target);
    if (visible.has(source) && visible.has(target)) links.push({ source, target, reverse: link.reverse });
  }
  if (center !== undefined) {
    if (!visible.has(center)) return { nodes: [], links: [], groups: [], neighbours: new Map() };
    ({ visible, links } = localEdges(links, center, options));
  }
  const neighbours = new Map([...visible].map((id) => [id, new Set<string>()]));
  const incomingCount = new Map<string, number>();
  for (const edge of links) {
    incomingCount.set(edge.target, (incomingCount.get(edge.target) ?? 0) + 1);
    if (edge.reverse) incomingCount.set(edge.source, (incomingCount.get(edge.source) ?? 0) + 1);
    neighbours.get(edge.source)!.add(edge.target);
    neighbours.get(edge.target)!.add(edge.source);
  }
  const counts = graph.groups.map(() => 0);
  const nodes: GraphNode[] = [];
  for (const node of candidates) {
    if (!visible.has(node.id)) continue;
    const degree = neighbours.get(node.id)!.size;
    if (!degree && node.id !== center && (!options.orphans || node.kind === 'missing' || node.kind === 'tag')) { neighbours.delete(node.id); continue; }
    counts[node.group] = (counts[node.group] ?? 0) + 1;
    nodes.push({ ...node, degree, radius: radius(incomingCount.get(node.id) ?? 0), color: groups.find((group) => group.matches(node))?.color });
  }
  return { nodes, links, neighbours, groups: graph.groups.map(({ name }, i) => ({ name, count: counts[i] ?? 0 })) };
}
