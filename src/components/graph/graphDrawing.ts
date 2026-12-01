import type { GraphNode } from '../../lib/graph';

/** Undated items appear after the notes with a known creation date. */
export function graphTimeline(nodes: readonly GraphNode[]): GraphNode[] {
  return [...nodes].sort((a, b) => (a.created ?? Infinity) - (b.created ?? Infinity) || a.id.localeCompare(b.id));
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
