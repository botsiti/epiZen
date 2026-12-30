import type { GraphNode } from '../../lib/graph';

/** Undated items appear after the notes with a known creation date. */
export function graphTimeline(nodes: readonly GraphNode[]): GraphNode[] {
  return [...nodes].sort((a, b) => (a.created ?? Infinity) - (b.created ?? Infinity) || a.id.localeCompare(b.id));
}

/** One creation order shared by search and painting while time-lapse is open. */
export interface GraphPlayback {
  order: ReadonlyMap<string, number>;
  visible: number;
}

export function playbackTimeline(nodes: readonly GraphNode[]) {
  const ordered = graphTimeline(nodes);
  return { ordered, position: new Map(ordered.map((node, i) => [node.id, i])) };
}

export function replayCount(length: number, progress?: number) {
  return progress === undefined ? length : Math.ceil(length * Math.max(0, Math.min(1, progress)));
}

export interface ProjectedNode extends GraphNode {
  sx: number;
  sy: number;
  sr: number;
  order: number;
}

export interface Camera { x: number; y: number; k: number }
export interface Point { x: number; y: number }

export function zoomAt(camera: Camera, point: Point, factor: number): Camera {
  const k = Math.min(12, Math.max(.035, camera.k * factor));
  const by = k / camera.k;
  return { k, x: point.x - (point.x - camera.x) * by, y: point.y - (point.y - camera.y) * by };
}

interface Box { left: number; right: number; top: number; bottom: number }

/** Inserted labels occupy only a handful of cells even on a large canvas. */
class LabelSpace {
  private cells = new Map<number, Box[]>();
  constructor(private readonly columns: number) {}
  private cellsFor(box: Box) {
    const keys: number[] = [];
    for (let y = Math.floor(box.top / 32); y <= Math.floor(box.bottom / 32); y++) {
      for (let x = Math.floor(box.left / 32); x <= Math.floor(box.right / 32); x++) keys.push(y * this.columns + x);
    }
    return keys;
  }
  reserve(box: Box, keys = this.cellsFor(box)) {
    for (const key of keys) {
      const entries = this.cells.get(key);
      if (entries) entries.push(box);
      else this.cells.set(key, [box]);
    }
  }
  take(box: Box) {
    const cells = this.cellsFor(box);
    for (const key of cells) {
      if (this.cells.get(key)?.some((b) => b.left < box.right && b.right > box.left && b.top < box.bottom && b.bottom > box.top)) return false;
    }
    this.reserve(box, cells);
    return true;
  }
}

export interface GraphLabel { node: ProjectedNode; x: number; y: number; width: number; primary: boolean; opacity: number }

/** Nodes are already ordered by degree. At overview scale a focused hub keeps its name while
 * its children stay as dots. In a sparse or zoomed view a fixed screen-space budget admits
 * more names, with new labels yielding to previously placed higher-priority ones. */
export function graphLabels(
  nodes: readonly ProjectedNode[], active: ProjectedNode | undefined, adjacent: ReadonlySet<string> | undefined,
  visibleCount: number, width: number, height: number, zoom: number, fade: number,
  measure: (node: ProjectedNode) => number,
): GraphLabel[] {
  const labels: GraphLabel[] = [];
  const space = new LabelSpace(Math.ceil(width / 32) + 1);
  const density = visibleCount / Math.max(1, width * height / 10_000);
  const busy = density > 2.4;
  const detail = zoom / (.35 + 1.7 * fade);
  const hub = active !== undefined && (adjacent?.size ?? 0) >= 32;
  const screenBudget = Math.max(1, Math.floor(width * height / (busy ? 17_000 : 6_000)));
  const budget = hub ? Math.min(screenBudget, Math.max(1, Math.floor(detail * 5))) : screenBudget;
  const secondaryOpacity = Math.max(.34, Math.min(1, .26 + .58 * detail));
  function place(node: ProjectedNode, primary: boolean) {
    const w = Math.min(measure(node), width - 12);
    const x = Math.max(w / 2 + 4, Math.min(width - w / 2 - 4, node.sx));
    const gap = primary ? 9 : 4;
    const below = node.sy + node.sr + gap;
    const above = node.sy - node.sr - 14 - gap;
    for (const y of [below, above]) {
      const padding = primary ? 6 : 3;
      const box = { left: x - w / 2 - padding, right: x + w / 2 + padding, top: y - 3, bottom: y + 17 };
      if (box.top < 0 || box.bottom >= height || !space.take(box)) continue;
      labels.push({ node, x, y, width: w, primary, opacity: primary ? 1 : secondaryOpacity });
      break;
    }
  }
  const onScreen = (node: ProjectedNode) => node.sx >= 0 && node.sy >= 0 && node.sx <= width && node.sy <= height;
  if (active && onScreen(active)) place(active, true);
  if (hub && detail < 1.9 || busy && detail < 1.4 || density > 8 && detail < 2.7 || visibleCount > 20 && detail < .37) return labels;
  // Reserve the dots as well as earlier labels, so child names cannot obscure other nodes.
  for (const node of nodes) {
    if (onScreen(node)) space.reserve({ left: node.sx - node.sr, right: node.sx + node.sr, top: node.sy - node.sr, bottom: node.sy + node.sr });
  }
  for (const node of nodes) {
    if (labels.length >= budget) break;
    if (node === active || !onScreen(node) || (active && !adjacent?.has(node.id))) continue;
    if (!active && detail < .85 && node.degree < 3) continue;
    place(node, false);
  }
  return labels;
}

/** Screen-space buckets for a stable projection. Include each dot's full
 * pointer tolerance, even where it crosses a cell or a viewport boundary. */
export class GraphHitIndex {
  private readonly cells: ProjectedNode[][] = [];
  private readonly columns: number;
  private readonly rows: number;

  constructor(nodes: readonly ProjectedNode[], visible: number, width: number, height: number) {
    this.columns = Math.floor(width / 32) + 1;
    this.rows = Math.floor(height / 32) + 1;
    for (const node of nodes) {
      if (node.order >= visible) continue;
      const radius = node.sr + 4;
      const right = Math.min(this.columns - 1, Math.floor((node.sx + radius) / 32));
      const bottom = Math.min(this.rows - 1, Math.floor((node.sy + radius) / 32));
      for (let y = Math.max(0, Math.floor((node.sy - radius) / 32)); y <= bottom; y++) {
        for (let x = Math.max(0, Math.floor((node.sx - radius) / 32)); x <= right; x++) {
          (this.cells[y * this.columns + x] ??= []).push(node);
        }
      }
    }
  }

  candidates({ x, y }: Point): readonly ProjectedNode[] {
    const col = Math.floor(x / 32), row = Math.floor(y / 32);
    if (col < 0 || row < 0 || col >= this.columns || row >= this.rows) return [];
    return this.cells[row * this.columns + col] ?? [];
  }
}

/** A dense map lives on a separate canvas. Only the previous foreground
 * ink needs erasing. The bounding box of a link includes both endpoints. */
export function highlightBounds(active: ProjectedNode | undefined, adjacent: ReadonlySet<string> | undefined,
  byId: ReadonlyMap<string, ProjectedNode>, labels: readonly GraphLabel[]): Box | undefined {
  if (!active && !labels.length) return;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  function include(x: number, y: number, padding: number) {
    left = Math.min(left, x - padding); right = Math.max(right, x + padding);
    top = Math.min(top, y - padding); bottom = Math.max(bottom, y + padding);
  }
  // Include the selection ring, arrowheads, strokes and antialiasing.
  if (active) include(active.sx, active.sy, active.sr + 10);
  for (const id of adjacent ?? []) {
    const node = byId.get(id);
    if (node) include(node.sx, node.sy, node.sr + 10);
  }
  for (const { x, y, width } of labels) {
    include(x - width / 2, y + 7, 18);
    include(x + width / 2, y + 7, 18);
  }
  return { left: Math.floor(left), right: Math.ceil(right), top: Math.floor(top), bottom: Math.ceil(bottom) };
}
