export interface GraphGroup { id: string; query: string; color: string }

export interface GraphOptions {
  query: string;
  tags: boolean;
  attachments: boolean;
  existingOnly: boolean;
  orphans: boolean;
  excludedPaths: string[];
  groups: GraphGroup[];
  depth: number;
  incoming: boolean;
  outgoing: boolean;
  neighborLinks: boolean;
  arrows: boolean;
  textFade: number;
  nodeSize: number;
  linkThickness: number;
  centerForce: number;
  repelForce: number;
  linkForce: number;
  linkDistance: number;
}

export const DEFAULT_GRAPH_OPTIONS: GraphOptions = {
  query: '', tags: false, attachments: false, existingOnly: true, orphans: true, excludedPaths: [], groups: [],
  depth: 1, incoming: true, outgoing: true, neighborLinks: true,
  arrows: false, textFade: 0.55, nodeSize: 1, linkThickness: 1,
  centerForce: 0.36, repelForce: 0.58, linkForce: 0.45, linkDistance: 72,
};

const record = (v: unknown): Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {};
export function readGraphOptions(raw: unknown): GraphOptions {
  const r = record(raw), result = { ...DEFAULT_GRAPH_OPTIONS };
  for (const key of ['tags', 'attachments', 'existingOnly', 'orphans', 'arrows', 'incoming', 'outgoing', 'neighborLinks'] as const) {
    if (typeof r[key] === 'boolean') result[key] = r[key];
  }
  for (const [key, min, max] of [
    ['depth', 1, 5], ['textFade', 0, 1], ['nodeSize', 0.5, 2], ['linkThickness', 0.25, 3],
    ['centerForce', 0, 1], ['repelForce', 0, 1], ['linkForce', 0, 1], ['linkDistance', 20, 180],
  ] as const) {
    const n = r[key];
    if (typeof n === 'number' && Number.isFinite(n)) result[key] = Math.max(min, Math.min(max, n));
  }
  result.depth = Math.round(result.depth);
  result.query = typeof r.query === 'string' ? r.query : '';
  result.excludedPaths = Array.isArray(r.excludedPaths) ? r.excludedPaths.filter((v): v is string => typeof v === 'string') : [];
  const seen = new Set<string>();
  result.groups = Array.isArray(r.groups) ? r.groups.flatMap((item: unknown) => {
    const g = record(item);
    if (typeof g.id !== 'string' || !g.id || seen.has(g.id) || typeof g.query !== 'string' ||
        typeof g.color !== 'string' || !/^#[\da-f]{6}$/i.test(g.color)) return [];
    seen.add(g.id);
    return [{ id: g.id, query: g.query, color: g.color }];
  }) : [];
  return result;
}

export interface GraphViews { global: GraphOptions; local: GraphOptions }
export function readGraphViews(raw: unknown): GraphViews {
  const r = record(raw);
  const global = readGraphOptions(r.global), local = readGraphOptions(r.local);
  return { global, local: { ...local, excludedPaths: global.excludedPaths } };
}
