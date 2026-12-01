import { configureLayout, graphSimulation, type LayoutFrame, type LayoutNode, type LayoutRequest } from './graphLayout';

const simulation = graphSimulation<LayoutNode>();
self.onmessage = (event: MessageEvent<LayoutRequest>) => {
  const request = event.data;
  if (request.type === 'start') {
    configureLayout(simulation, request.nodes, request.edges, request.options, request.local);
    simulation.alpha(.9);
    return;
  }
  const nodes = simulation.nodes();
  if (request.type === 'move') {
    const node = nodes[request.index];
    if (node) {
      node.x = request.x; node.y = request.y;
      node.fx = request.release ? null : request.x; node.fy = request.release ? null : request.y;
      simulation.alpha(Math.max(request.release ? .12 : .18, simulation.alpha()));
    }
    return;
  }
  simulation.tick(2);
  const positions = new Float32Array(nodes.length * 2);
  nodes.forEach((node, index) => { positions[index * 2] = node.x!; positions[index * 2 + 1] = node.y!; });
  const frame: LayoutFrame = { revision: request.revision, positions, settled: simulation.alpha() <= simulation.alphaMin() };
  self.postMessage(frame, { transfer: [positions.buffer] });
};
