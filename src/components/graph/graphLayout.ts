import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force';
import type { GraphOptions } from '../../lib/graphOptions';

export type LayoutNode = SimulationNodeDatum & { radius: number };
export type LayoutOptions = Pick<GraphOptions, 'linkDistance' | 'linkForce' | 'repelForce' | 'centerForce' | 'nodeSize'>;

export function graphSimulation<Node extends LayoutNode>() {
  return forceSimulation<Node>().alphaDecay(.045).velocityDecay(.36).stop();
}

export function configureLayout<Node extends LayoutNode>(
  sim: ReturnType<typeof graphSimulation<Node>>, nodes: Node[], edges: SimulationLinkDatum<Node>[], options: LayoutOptions, local: boolean,
) {
  const distance = options.linkDistance * (local ? 1.4 : 1);
  const attraction = options.centerForce * .09;
  sim.force('link', null).nodes(nodes)
    .force('link', forceLink(edges).distance(distance).strength(options.linkForce * .65))
    .force('repel', forceManyBody<Node>().strength(-options.repelForce * (local ? 330 : 180)).distanceMax(Math.max(180, distance * 6)).theta(1))
    .force('collision', forceCollide<Node>().radius(node => node.radius * .57 * options.nodeSize + 2).strength(.55))
    .force('x', forceX<Node>(0).strength(attraction)).force('y', forceY<Node>(0).strength(attraction));
}

export type LayoutRequest =
  | { type: 'start'; nodes: LayoutNode[]; edges: {source: number; target: number}[]; options: LayoutOptions; local: boolean }
  | { type: 'step'; revision: number; settleOnly?: boolean }
  | { type: 'move'; index: number; x: number; y: number; release: boolean };
export interface LayoutFrame { revision: number; positions: Float32Array; settled: boolean }
