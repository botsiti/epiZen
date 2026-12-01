import { useMemo, useState } from 'react';
import { graphKey, type Graph } from '../../lib/graph';
import { filterGraph } from '../../lib/graphData';
import { DEFAULT_GRAPH_OPTIONS, type GraphOptions } from '../../lib/graphOptions';

/** Repaint for style changes without discarding a settled layout or refiltering note bodies. */
export function useGraphProjection(graph: Graph | undefined, options: GraphOptions, center?: string, inheritedExclusions?: string[]) {
  const { query, tags, attachments, existingOnly, orphans, excludedPaths, groups, depth, incoming, outgoing, neighborLinks } = options;
  const fresh = useMemo(() => {
    if (!graph) return undefined;
    const filtered = filterGraph(graph, { ...DEFAULT_GRAPH_OPTIONS, query, tags, attachments, existingOnly, orphans, excludedPaths, groups, depth, incoming, outgoing, neighborLinks }, center, inheritedExclusions);
    return { graph: filtered, key: graphKey(filtered) };
  }, [graph, center, inheritedExclusions, query, tags, attachments, existingOnly, orphans, excludedPaths, groups, depth, incoming, outgoing, neighborLinks]);
  const [kept, setKept] = useState(fresh);
  if (fresh?.key !== kept?.key) { setKept(fresh); return fresh?.graph; }
  return kept?.graph;
}
