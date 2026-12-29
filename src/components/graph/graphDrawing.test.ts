import { describe, expect, it } from 'vitest';
import { GraphHitIndex, highlightBounds, graphLabels, playbackTimeline, replayCount, zoomAt, type ProjectedNode } from './graphDrawing';

const node = (id: string, x: number, y: number, degree = 1): ProjectedNode =>
  ({ id, title: id, radius: 3, degree, group: 0, sx: x, sy: y, sr: 3, order: 0 });

describe('graph projection', () => {
  it('keeps only the hovered hub named in a dense overview, then allows labels as its children spread apart', () => {
    const hub = node('Hub', 200, 100, 20);
    const children = Array.from({ length: 16 }, (_, i) => node('Child ' + i, 180 + i, 130));
    const neighbors = new Set(children.map((n) => n.id));
    const overview = [hub, ...Array.from({ length: 999 }, (_, i) => node('Child ' + i, 110 + i % 180, 60 + i % 150))];
    const crowded = graphLabels(overview, hub, new Set(overview.map(n => n.id)), overview.length, 400, 300, .6, .55, () => 58);
    expect(crowded.map((label) => label.node.id)).toEqual(['Hub']);
    const sparse = graphLabels([hub, ...children], hub, neighbors, 17, 400, 300, 2, .55, () => 58);
    expect(sparse.length).toBeGreaterThan(1);
    expect(sparse.length).toBeLessThan(children.length);
    for (const [i, a] of sparse.entries()) for (const b of sparse.slice(i + 1)) {
      expect(Math.abs(a.y - b.y) >= 16 || Math.abs(a.x - b.x) >= 58).toBe(true);
    }
  });
  it('keeps a high-degree local center clear even on a wide screen, with more detail on zoom', () => {
    const hub = node('Field journal', 720, 410, 140);
    const children = Array.from({ length: 140 }, (_, i) => node('Day ' + i, 80 + (i % 14) * 90, 40 + Math.floor(i / 14) * 70));
    const nodes = [hub, ...children], neighbors = new Set(children.map(n => n.id));
    const labels = (zoom: number) => graphLabels(nodes, hub, neighbors, nodes.length, 1440, 820, zoom, .55, () => 56);
    expect(labels(1.9).map(l => l.node.id)).toEqual(['Field journal']);
    expect(labels(4).length).toBeGreaterThan(1);
    expect(labels(4).length).toBeLessThan(25);
  });
  it('fits zoom around the pointer even at the min and max zoom limits', () => {
    const at = { x: 200, y: 115 }, camera = { x: 12, y: -8, k: .75 };
    for (const factor of [.001, 1.4, 1000]) {
      const next = zoomAt(camera, at, factor);
      expect((at.x - next.x) / next.k).toBeCloseTo((at.x - camera.x) / camera.k);
      expect((at.y - next.y) / next.k).toBeCloseTo((at.y - camera.y) / camera.k);
    }
  });
  it('replays the chronological order with deterministic ties and undated items last', () => {
    const item = node('missing', 0, 0);
    const { ordered, position } = playbackTimeline([item, { ...item, id: 'b', created: 1 }, { ...item, id: 'c', created: 10 }, { ...item, id: 'a', created: 1 }]);
    expect(ordered.map((n) => n.id)).toEqual(['a', 'b', 'c', 'missing']);
    expect([position.get('c'), position.get('missing')]).toEqual([2, 3]);
    expect([replayCount(4, 0), replayCount(4, .5), replayCount(4, 1), replayCount(4)]).toEqual([0, 2, 4, 4]);
  });
});

describe('dense graph interaction', () => {
  it('retains every possible hit in input order across cell edges, zoom and replay', () => {
    const nodes = [node('Left', -3, 4), node('Overlap', 31, 32), node('Other', 31, 32),
      { ...node('Large', 60, 32), sr: 26 }, { ...node('Future', 31, 32), order: 4 }];
    const index = new GraphHitIndex(nodes, 4, 96, 64);
    expect(index.candidates({ x: 0, y: 0 })).toContain(nodes[0]);
    expect(index.candidates({ x: 32, y: 32 }).map(n => n.id)).toEqual(['Overlap', 'Other', 'Large']);
    expect(index.candidates({ x: 90, y: 32 })).toContain(nodes[3]);
    expect(index.candidates({ x: 96, y: 64 })).toEqual([]);
    const moved = new GraphHitIndex([{ ...nodes[1]!, sx: 85 }, nodes[4]!], 5, 96, 64);
    expect(moved.candidates({ x: 31, y: 32 }).map(n => n.id)).toEqual(['Future']);
  });

  it('clears the previous highlight, its links and label without invalidating the whole canvas', () => {
    const active = node('Selected', 110, 160);
    const other = node('Neighbor', 279, 39);
    const lookup = new Map([[other.id, other], ['Elsewhere', node('Elsewhere', 900, 600)]]);
    const bounds = highlightBounds(active, new Set([other.id]), lookup, [
      { node: active, primary: true, x: 75, y: 186, width: 120, opacity: 1 },
    ])!;
    expect(bounds.top).toBeLessThan(36);
    expect(bounds.left).toBeLessThan(10);
    expect(bounds.bottom).toBeGreaterThan(202);
    expect(bounds.right).toBeGreaterThan(282);
    expect(bounds.right).toBeLessThan(320);
    expect(highlightBounds(undefined, undefined, lookup, [])).toBeUndefined();
  });
});
