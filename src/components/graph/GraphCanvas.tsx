import { useLayoutEffect, useRef, useState } from 'react';
import type { Graph, GraphNode } from '../../lib/graph';
import type { GraphOptions } from '../../lib/graphOptions';
import type { GraphPlayback, Point } from './graphDrawing';
import { GraphScene } from './graphScene';
import './graphCanvas.css';

interface Props {
  graph: Graph;
  options: GraphOptions;
  center?: string;
  focus?: string;
  replay?: GraphPlayback;
  fitToken: number;
  zoomRequest?: { by: number; token: number };
  onOpen: (node: GraphNode, newTab: boolean) => void;
  onHover: (id: string | undefined, point?: Point) => void;
  onSettled: (value: boolean) => void;
  onContextMenu?: (node: GraphNode, clientX: number, clientY: number) => void;
}

export function GraphCanvas({ graph, options, center, focus, replay, fitToken, zoomRequest, onOpen, onHover, onSettled, onContextMenu }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<GraphScene>(undefined);
  const callbacks = useRef({ onOpen, onHover, onSettled, onContextMenu });
  const [settled, setSettled] = useState(false);
  useLayoutEffect(() => { callbacks.current = { onOpen, onHover, onSettled, onContextMenu }; }, [onOpen, onHover, onSettled, onContextMenu]);
  useLayoutEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext('2d');
    if (!element || !ctx) return;
    const active = new GraphScene(element, ctx, {
      open: (node, tab) => callbacks.current.onOpen(node, tab),
      hover: (id, point) => callbacks.current.onHover(id, point),
      context: (node, x, y) => callbacks.current.onContextMenu?.(node, x, y),
      settle: (value) => { setSettled(value); callbacks.current.onSettled(value); },
    });
    scene.current = active;
    return () => { active.dispose(); scene.current = undefined; };
  }, []);
  useLayoutEffect(() => { scene.current?.update(graph, center, options, focus, replay); }, [graph, center, options, focus, replay]);
  useLayoutEffect(() => { scene.current?.fit(); }, [fitToken]);
  const zoomBy = zoomRequest?.by, zoomToken = zoomRequest?.token;
  useLayoutEffect(() => { if (zoomBy !== undefined) scene.current?.zoom(zoomBy); }, [zoomToken, zoomBy]);
  return <div className="graph-stage" data-settled={settled}>
    <canvas className="graph-canvas" ref={canvas} tabIndex={0}
      aria-label={`${center ? 'Local graph' : 'Graph'} of ${graph.nodes.length} nodes and ${graph.links.length} links`}
      aria-description="Arrow keys pan, plus and minus zoom, and Home fits the graph. Enter opens the focused note." />
  </div>;
}
