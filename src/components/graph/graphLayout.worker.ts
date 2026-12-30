import { configureLayout, graphSimulation, type LayoutFrame, type LayoutNode, type LayoutRequest } from './graphLayout';

const simulation = graphSimulation<LayoutNode>();
let pending: ReturnType<typeof setTimeout> | undefined;
let revision = 0;

function publish() {
  const nodes = simulation.nodes();
  const positions = new Float32Array(nodes.length * 2);
  nodes.forEach((node, index) => { positions[index * 2] = node.x!; positions[index * 2 + 1] = node.y!; });
  const frame: LayoutFrame = { revision, positions, settled: simulation.alpha() <= simulation.alphaMin() };
  self.postMessage(frame, { transfer: [positions.buffer] });
}

// In reduced motion the view displays the initial and settled projections. Solve
// the same physics here, yielding between batches for drag commands, without
// allocating and transferring positions that the main thread would throw away.
function advance(settleOnly: boolean) {
  simulation.tick(2);
  if (settleOnly && simulation.alpha() > simulation.alphaMin()) {
    pending = setTimeout(() => advance(true), 0);
    return;
  }
  pending = undefined;
  publish();
}

self.onmessage = (event: MessageEvent<LayoutRequest>) => {
  const request = event.data;
  if (pending !== undefined) {
    clearTimeout(pending);
    pending = undefined;
    // The gesture advanced the UI revision. Complete the old request so the
    // scene can request an interactive frame without waiting for convergence.
    if (request.type === 'move') publish();
  }
  if (request.type === 'start') {
    configureLayout(simulation, request.nodes, request.edges, request.options, request.local);
    simulation.alpha(.9);
    return;
  }
  if (request.type === 'move') {
    const node = simulation.nodes()[request.index];
    if (node) {
      node.x = request.x; node.y = request.y;
      node.fx = request.release ? null : request.x; node.fy = request.release ? null : request.y;
      simulation.alpha(Math.max(request.release ? .12 : .18, simulation.alpha()));
    }
    return;
  }
  revision = request.revision;
  advance(request.settleOnly === true);
};
