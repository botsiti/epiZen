import type { SimulationLinkDatum, SimulationNodeDatum } from 'd3-force';
import type { GraphSearchData } from './graphQueries';
import { noteTitle } from './links';

export interface GraphNode extends SimulationNodeDatum {
  /** The note's path. */
  id: string;
  title: string;
  kind?: 'note' | 'attachment' | 'tag' | 'missing';
  /** Vault path, including the suggested destination for an unresolved link. */
  path?: string;
  color?: string;
  created?: number;
  search?: GraphSearchData;
  /** Index into `Graph.groups`: the note's top-level folder. */
  group: number;
  /** Links to and from the note. */
  degree: number;
  radius: number;
}

export type GraphLink = SimulationLinkDatum<GraphNode> & { source: string | GraphNode; target: string | GraphNode; reverse?: boolean };

export interface Graph {
  nodes: GraphNode[];
  links: GraphLink[];
  /** Top-level folders, the biggest first; each gets a colour, and the ones past the palette share the last. */
  groups: { name: string; count: number }[];
  /** Each note's linked notes, both ways. */
  neighbours: Map<string, Set<string>>;
}

/** The graph's folder colours, `--graph-1` to `--graph-8` in styles.css. */
export const PALETTE_SIZE = 8;

const folderOf = (path: string) => (path.includes('/') ? path.slice(0, path.indexOf('/')) : '');

/** Every note, and one link for each pair of notes that link to each other in either direction. */
export function buildGraph(paths: string[], outgoing: ReadonlyMap<string, string[]>): Graph {
  const known = new Set(paths);
  const neighbours = new Map<string, Set<string>>(paths.map((path) => [path, new Set()]));
  const links: GraphLink[] = [];
  const directed = new Map<string, Map<string, GraphLink>>();
  for (const [from, targets] of outgoing) {
    const edges = new Map<string, GraphLink>();
    directed.set(from, edges);
    for (const to of targets) {
      if (!known.has(from) || !known.has(to) || from === to || edges.has(to)) continue;
      const opposite = directed.get(to)?.get(from);
      if (opposite) { opposite.reverse = true; continue; }
      neighbours.get(from)?.add(to);
      neighbours.get(to)?.add(from);
      const edge = { source: from, target: to };
      edges.set(to, edge);
      links.push(edge);
    }
  }
  const sizes = new Map<string, number>();
  for (const path of paths) sizes.set(folderOf(path), (sizes.get(folderOf(path)) ?? 0) + 1);
  const groups = [...sizes].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const groupOf = new Map(groups.map((group, i) => [group.name, i]));
  const nodes = paths.map((path) => {
    const degree = neighbours.get(path)?.size ?? 0;
    return { id: path, title: noteTitle(path), group: groupOf.get(folderOf(path)) ?? 0, degree, radius: Math.min(3 + Math.sqrt(degree) * 1.6, 14) };
  });
  return { nodes, links, groups, neighbours };
}

/** The note drawn under a point in graph space, if any; `slack` widens small targets. */
export function nodeAt(nodes: GraphNode[], x: number, y: number, slack: number): GraphNode | undefined {
  let best: GraphNode | undefined;
  let bestDistance = Infinity;
  for (const node of nodes) {
    const distance = Math.hypot((node.x ?? 0) - x, (node.y ?? 0) - y);
    if (distance <= node.radius + slack && distance < bestDistance) {
      best = node;
      bestDistance = distance;
    }
  }
  return best;
}

/** The note a search means: a title that starts with it, else one that contains it, the best linked first. */
export function findNodes(nodes: GraphNode[], query: string, limit = 6): GraphNode[] {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return [];
  const rank = (n: GraphNode) => {
    const title = n.title.toLowerCase();
    if (title === wanted) return 0;
    if (title.startsWith(wanted)) return 1;
    if (title.includes(wanted)) return 2;
    return n.path?.toLowerCase().includes(wanted) ? 3 : 4;
  };
  // The graph finder displays six suggestions. Once the list fills, reject
  // weaker hits without allocating or sorting a result for the entire vault.
  type Hit = { node: GraphNode; rank: number };
  const hits: Hit[] = [];
  const order = (a: GraphNode, priority: number, b: Hit) =>
    priority - b.rank || b.node.degree - a.degree || a.id.localeCompare(b.node.id);
  if (limit === 0) return [];
  // Bulk requests should not pay the quadratic cost of inserting into a
  // long sorted array. The interactive finder requests one or six matches.
  if (!Number.isInteger(limit) || limit < 0 || limit > 6) {
    return nodes.map(node => ({ node, rank: rank(node) })).filter(hit => hit.rank < 4)
      .sort((a, b) => order(a.node, a.rank, b)).slice(0, limit).map(hit => hit.node);
  }
  for (const node of nodes) {
    const priority = rank(node);
    if (priority === 4) continue;
    if (hits.length === limit && order(node, priority, hits[limit - 1]!) >= 0) continue;
    let index = hits.length;
    while (index > 0 && order(node, priority, hits[index - 1]!) < 0) index--;
    hits.splice(index, 0, { node, rank: priority });
    if (hits.length > limit) hits.pop();
  }
  return hits.map(hit => hit.node);
}

export function findNode(nodes: GraphNode[], query: string): GraphNode | undefined { return findNodes(nodes, query, 1)[0]; }

/**
 * A note and the notes within `depth` links of it, with the links among them: the local graph.
 * Its nodes are new ones, so laying it out leaves the whole graph's layout alone; each keeps its
 * folder's colour and its size from the whole graph.
 */
export function localGraph(graph: Graph, center: string, depth = 1): Graph {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  if (!byId.has(center)) return { nodes: [], links: [], groups: graph.groups, neighbours: new Map() };
  const seen = new Set([center]);
  let ring = [center];
  for (let step = 0; step < depth; step += 1) {
    const next: string[] = [];
    for (const id of ring) {
      for (const other of graph.neighbours.get(id) ?? []) {
        if (seen.has(other)) continue;
        seen.add(other);
        next.push(other);
      }
    }
    ring = next;
  }
  const ids = [...seen];
  const neighbours = new Map(ids.map((id) => [id, new Set([...(graph.neighbours.get(id) ?? [])].filter((other) => seen.has(other)))]));
  const links = graph.links.flatMap((link): GraphLink[] => {
    const source = endOf(link.source), target = endOf(link.target);
    return seen.has(source) && seen.has(target) ? [{ source, target, reverse: link.reverse }] : [];
  });
  const nodes = ids.map((id) => ({ ...byId.get(id)! }));
  return { nodes, links, groups: graph.groups, neighbours };
}

export const endOf = (end: string | GraphNode) => (typeof end === 'string' ? end : end.id);

function mixInt(h: number, v: number): number {
  return Math.imul(h ^ v, 16777619) >>> 0;
}

function mixStr(h: number, value: string | undefined): number {
  let out = mixInt(h, 0xff);
  if (!value) return out;
  for (let i = 0; i < value.length; i++) {
    out = Math.imul(out ^ value.charCodeAt(i), 16777619) >>> 0;
  }
  return out;
}

/** Changes only when the graph's notes, colours, sizes or links do, so a graph that is the same isn't laid out again. */
export function graphKey(graph: Graph): string {
  // Dual 32-bit FNV-1a (64-bit structural fingerprint) avoids allocating massive nested JSON arrays.
  let h1 = 2166136261 >>> 0;
  let h2 = 374761393 >>> 0;
  for (let i = 0; i < graph.nodes.length; i++) {
    const node = graph.nodes[i]!;
    h1 = mixStr(h1, node.id);
    h1 = mixInt(h1, node.group);
    h1 = mixInt(h1, Math.round(node.radius * 100));
    h1 = mixInt(h1, node.degree);
    h1 = mixStr(h1, node.title);
    h1 = mixStr(h1, node.color);
    h1 = mixStr(h1, node.kind);
    h1 = mixStr(h1, node.path);
    h1 = mixInt(h1, node.created ?? -1);

    h2 = mixInt(h2, i + 1);
    h2 = mixStr(h2, node.id);
    h2 = mixStr(h2, node.color);
    h2 = mixStr(h2, node.title);
    h2 = mixInt(h2, (node.group << 16) ^ node.degree ^ Math.round(node.radius * 10));
    h2 = mixInt(h2, node.created ?? 0);
  }
  h1 = mixInt(h1, 0x7fffffff);
  h2 = mixInt(h2, 0x5f3759df);
  for (let i = 0; i < graph.links.length; i++) {
    const link = graph.links[i]!;
    const s = endOf(link.source);
    const t = endOf(link.target);
    const rev = link.reverse ? 1 : 0;
    h1 = mixStr(h1, s);
    h1 = mixStr(h1, t);
    h1 = mixInt(h1, rev);
    h2 = mixInt(h2, i + 1);
    h2 = mixStr(h2, t);
    h2 = mixStr(h2, s);
    h2 = mixInt(h2, rev ^ 0x55);
  }
  return `${graph.nodes.length}:${graph.links.length}:${h1.toString(36)}:${h2.toString(36)}`;
}
