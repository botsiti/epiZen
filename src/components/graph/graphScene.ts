import type { SimulationLinkDatum } from 'd3-force';
import { configureLayout, graphSimulation, type LayoutFrame, type LayoutRequest } from './graphLayout';
import type { Graph, GraphNode } from '../../lib/graph';
import type { GraphOptions } from '../../lib/graphOptions';
import { opensInNewTab } from '../../lib/tabs';
import { GraphHitIndex, highlightBounds, graphLabels, zoomAt, type Camera, type GraphPlayback, type Point, type ProjectedNode } from './graphDrawing';

interface Edge extends SimulationLinkDatum<ProjectedNode> { source: ProjectedNode; target: ProjectedNode; reverse?: boolean }
interface Events {
  open: (node: GraphNode, newTab: boolean) => void;
  hover: (id: string | undefined, point?: Point) => void;
  context: (node: GraphNode, x: number, y: number) => void;
  settle: (settled: boolean) => void;
}
interface Gesture { pointer: number; start: Point; previous: Point; node?: ProjectedNode; dragged: boolean; button: number; offset: Point }

const physicsChanged = (a: GraphOptions, b: GraphOptions) =>
  a.centerForce !== b.centerForce || a.repelForce !== b.repelForce || a.linkForce !== b.linkForce || a.linkDistance !== b.linkDistance || a.nodeSize !== b.nodeSize;
const endId = (node: GraphNode | string) => typeof node === 'string' ? node : node.id;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** One scene per canvas. Simulated coordinates, gesture state and the camera stay out of React
 * so moving the pointer never rebuilds the layout or mutates a shared vault graph. */
export const GRAPH_WORKER_NODE_THRESHOLD = 300;

export class GraphScene {
  private readonly simulation = graphSimulation<ProjectedNode>();
  private readonly listeners = new AbortController();
  private readonly resizeObserver: ResizeObserver;
  private readonly themeObserver: MutationObserver;
  private readonly motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private readonly positions = new Map<string, Point>();
  private graph?: Graph;
  private nodes: ProjectedNode[] = [];
  private priority: ProjectedNode[] = [];
  private byId = new Map<string, ProjectedNode>();
  private edges: Edge[] = [];
  private readonly incidentEdges = new Map<ProjectedNode, Edge[]>();
  private onscreen: ProjectedNode[] = [];
  private options?: GraphOptions;
  private center?: string;
  private focus?: string;
  private hovered?: string;
  private visible = 0;
  private playbackOrder?: GraphPlayback['order'];
  private gesture?: Gesture;
  private camera: Camera = { x: 0, y: 0, k: 1 };
  private fitting = true;
  private width = 0;
  private height = 0;
  private dpr = 1;
  private frame = 0;
  private physics = false;
  private worker?: Worker;
  private awaitingLayout = false;
  private layoutRevision = 0;
  private dirty = true;
  private overview?: CanvasRenderingContext2D;
  private hitIndex?: GraphHitIndex;
  private foreground?: ReturnType<typeof highlightBounds>;
  private edgesDirty = true;
  private measured = new Map<string, { text: string; width: number }>();
  private colors = { dot: '#949b9c', link: '#686f71', text: '#ecece9', faint: '#a6acac', accent: '#8fbcaa', bg: '#141618', font: 'system-ui' };

  constructor(private canvas: HTMLCanvasElement, private ctx: CanvasRenderingContext2D, private events: Events) {
    this.resizeObserver = new ResizeObserver(this.resize);
    this.resizeObserver.observe(canvas);
    this.themeObserver = new MutationObserver(this.theme);
    this.themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class', 'data-theme', 'data-motion'] });
    const options = { signal: this.listeners.signal };
    this.motion.addEventListener('change', this.theme, options);
    canvas.addEventListener('pointerdown', this.down, options);
    canvas.addEventListener('pointermove', this.move, options);
    canvas.addEventListener('pointerup', this.up, options);
    canvas.addEventListener('pointercancel', this.cancel, options);
    canvas.addEventListener('lostpointercapture', this.cancel, options);
    canvas.addEventListener('pointerleave', () => { if (!this.gesture) this.hover(undefined); }, options);
    canvas.addEventListener('wheel', this.wheel, { ...options, passive: false });
    canvas.addEventListener('keydown', this.key, options);
    canvas.addEventListener('contextmenu', this.context, options);
    this.theme();
    this.resize();
  }

  dispose() {
    this.listeners.abort();
    this.resizeObserver.disconnect();
    this.themeObserver.disconnect();
    this.worker?.terminate();
    this.worker = undefined;
    this.simulation.stop();
    this.overview?.canvas.remove();
    cancelAnimationFrame(this.frame);
  }

  update(graph: Graph, center: string | undefined, options: GraphOptions, focus: string | undefined, replay: GraphPlayback | undefined) {
    const changed = this.graph !== graph || this.center !== center;
    const previous = this.options;
    this.options = options;
    let layoutChanged = false;
    if (changed) {
      this.cancel();
      this.measured.clear();
      layoutChanged = this.center !== center || this.nodes.length !== graph.nodes.length || this.edges.length !== graph.links.length ||
        graph.nodes.some((node, i) => this.nodes[i]?.id !== node.id || this.nodes[i]?.degree !== node.degree || this.nodes[i]?.radius !== node.radius) ||
        graph.links.some((link, i) => this.edges[i]?.source.id !== endId(link.source) || this.edges[i]?.target.id !== endId(link.target));
      if (this.center !== center) this.fitting = true;
      this.graph = graph;
      this.center = center;
      if (layoutChanged || !previous) {
        for (const node of this.nodes) this.positions.set(node.id, { x: node.x ?? 0, y: node.y ?? 0 });
        this.nodes = graph.nodes.map((node) => {
          const old = this.positions.get(node.id);
          this.positions.delete(node.id);
          return { ...node, x: old?.x ?? node.x, y: old?.y ?? node.y, vx: 0, vy: 0, fx: undefined, fy: undefined,
            sx: 0, sy: 0, sr: 0, order: 0 };
        });
        this.byId = new Map(this.nodes.map((node) => [node.id, node]));
        this.priority = [...this.nodes].sort((a, b) => b.degree - a.degree || a.id.localeCompare(b.id));
        this.edges = graph.links.flatMap((link) => {
          const source = this.byId.get(endId(link.source)), target = this.byId.get(endId(link.target));
          return source && target ? [{ source, target, reverse: link.reverse }] : [];
        });
        this.incidentEdges.clear();
        for (const node of this.nodes) this.incidentEdges.set(node, []);
        for (const edge of this.edges) {
          this.incidentEdges.get(edge.source)!.push(edge);
          if (edge.target !== edge.source) this.incidentEdges.get(edge.target)!.push(edge);
        }
      } else {
        // A new group colour or timestamp should reach the canvas without moving any note.
        graph.nodes.forEach((node, i) => {
          const here = this.nodes[i]!;
          here.color = node.color; here.title = node.title; here.kind = node.kind;
          here.path = node.path; here.created = node.created; here.search = node.search; here.group = node.group; here.radius = node.radius;
        });
        graph.links.forEach((link, i) => { this.edges[i]!.reverse = link.reverse; });
      }
      if (this.hovered && !this.byId.has(this.hovered)) this.hover(undefined);
    }
    if (replay && (changed || this.playbackOrder !== replay.order)) {
      for (const node of this.nodes) node.order = replay.order.get(node.id)!;
    }
    this.playbackOrder = replay?.order;
    this.visible = replay?.visible ?? this.nodes.length;
    if (this.hovered && (this.byId.get(this.hovered)?.order ?? Infinity) >= this.visible) this.hover(undefined);
    const match = focus && this.byId.get(focus);
    if (match && focus !== this.focus && !this.fitting && match.order < this.visible) {
      const x = (match.x ?? 0) * this.camera.k + this.camera.x, y = (match.y ?? 0) * this.camera.k + this.camera.y;
      if (x < 12 || y < 12 || x > this.width - 12 || y > this.height - 12) {
        this.camera.x += this.width / 2 - x; this.camera.y += this.height / 2 - y;
      }
    }
    this.focus = focus;
    if (layoutChanged || !previous || physicsChanged(options, previous)) {
      configureLayout(this.simulation, this.nodes, this.edges, options, !!center);
      this.startWorker(options);
      if (this.nodes.length) this.heat(previous ? .38 : .9);
      else { this.physics = false; this.events.settle(true); }
    }
    this.invalidate();
  }

  fit() { this.fitting = true; this.hover(undefined); this.fitBounds(); this.invalidate(); }
  zoom(factor: number, point: Point = { x: this.width / 2, y: this.height / 2 }) {
    if (factor === 1) return;
    this.fitting = false;
    this.camera = zoomAt(this.camera, point, factor);
    this.hover(undefined);
    this.invalidate();
  }

  private theme = () => {
    const css = getComputedStyle(this.canvas);
    const color = (key: string, fallback: string) => css.getPropertyValue(key).trim() || fallback;
    this.colors = {
      dot: color('--text-muted', '#949b9c'), link: color('--text-faint', '#686f71'), text: color('--text', '#ecece9'),
      faint: color('--text-muted', '#a6acac'), accent: color('--accent', '#8fbcaa'), bg: color('--bg', '#141618'),
      font: color('--font-ui', 'system-ui'),
    };
    this.measured.clear();
    this.invalidate();
  };

  private resize = () => {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (this.width === rect.width && this.height === rect.height && this.dpr === dpr) return;
    this.camera.x += (rect.width - this.width) / 2;
    this.camera.y += (rect.height - this.height) / 2;
    this.width = rect.width; this.height = rect.height; this.dpr = dpr;
    this.measured.clear();
    this.canvas.width = Math.round(rect.width * dpr); this.canvas.height = Math.round(rect.height * dpr);
    if (this.fitting) this.fitBounds();
    this.invalidate();
  };

  private fitBounds() {
    if (!this.nodes.length || !this.width || !this.height) return;
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    // Use the full timeline's bounds so playing history reveals a stationary map.
    for (const node of this.nodes) {
      const x = node.x ?? 0, y = node.y ?? 0;
      left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
    }
    const pad = this.center ? 36 : Math.min(92, this.width * .12, this.height * .14);
    const k = clamp(Math.min((this.width - 2 * pad) / Math.max(1, right - left), (this.height - 2 * pad) / Math.max(1, bottom - top)), .035, this.center ? 1.9 : 2.3);
    this.camera = { k, x: this.width / 2 - (left + right) * k / 2, y: this.height / 2 - (top + bottom) * k / 2 };
  }

  private startWorker(options: GraphOptions) {
    this.worker?.terminate();
    this.worker = undefined;
    this.awaitingLayout = false;
    if (this.nodes.length < GRAPH_WORKER_NODE_THRESHOLD || typeof Worker === 'undefined') return;
    // Pass only geometry. The UI owns the camera, hit testing and the dragged position.
    try {
      const worker = new Worker(new URL('./graphLayout.worker.ts', import.meta.url), { type: 'module' });
      this.worker = worker;
      worker.onmessage = ({ data }: MessageEvent<LayoutFrame>) => {
        if (this.worker !== worker) return;
        this.awaitingLayout = false;
        if (data.revision === this.layoutRevision) {
          if (data.settled) { this.physics = false; this.events.settle(true); }
          const reduced = this.motion.matches || document.documentElement.dataset.motion === 'off';
          if (!reduced || !this.physics || this.gesture?.dragged) {
            this.nodes.forEach((node, i) => {
              node.x = node.fx ?? data.positions[i * 2]; node.y = node.fy ?? data.positions[i * 2 + 1];
            });
            this.edgesDirty = true;
            this.dirty = true;
          }
        }
        this.queue();
      };
      worker.onerror = () => {
        if (this.worker !== worker) return;
        worker.terminate(); this.worker = undefined; this.awaitingLayout = false;
        this.heat(.38);
      };
      const { centerForce, linkForce, linkDistance, repelForce, nodeSize } = options;
      this.postLayout({
        type: 'start', local: !!this.center, options: { centerForce, linkForce, linkDistance, repelForce, nodeSize },
        nodes: this.nodes.map(({ x, y, radius }) => ({ x, y, radius })),
        edges: this.edges.map(({ source, target }) => ({ source: source.index!, target: target.index! })),
      });
    } catch {
      this.worker?.terminate(); this.worker = undefined;
    }
  }

  private postLayout(request: LayoutRequest) { this.worker?.postMessage(request); }

  private moveLayoutNode(node: ProjectedNode, release: boolean) {
    if (!this.worker) return;
    this.layoutRevision++;
    this.postLayout({ type: 'move', index: node.index!, x: node.x!, y: node.y!, release });
  }

  private heat(alpha: number) {
    if (!this.physics) this.events.settle(false);
    this.physics = true;
    this.simulation.alpha(Math.max(alpha, this.simulation.alpha()));
    this.queue();
  }
  private invalidate(links = true) { this.dirty = true; this.edgesDirty ||= links; this.queue(); }
  private queue() { if (!this.frame) this.frame = requestAnimationFrame(this.step); }
  private step = () => {
    this.frame = 0;
    if (!this.width || !this.height || !this.options) return;
    const reduced = this.motion.matches || document.documentElement.dataset.motion === 'off';
    if (this.physics && this.worker) {
      if (!this.awaitingLayout) {
        this.awaitingLayout = true;
        this.postLayout({ type: 'step', revision: this.layoutRevision, settleOnly: reduced && !this.gesture?.dragged });
      }
    } else if (this.physics) {
      this.edgesDirty = true;
      // Reduced motion solves between paints, then presents the finished positions. Yield to
      // the event loop between batches even when a 2,000-note layout needs several frames.
      const until = performance.now() + (reduced ? 8 : 0);
      do { this.simulation.tick(); } while (performance.now() < until && this.simulation.alpha() > this.simulation.alphaMin() && !this.gesture?.dragged);
      if (this.simulation.alpha() <= this.simulation.alphaMin()) {
        this.physics = false; this.events.settle(true);
      }
    }
    if (this.dirty || !this.worker && (!reduced || !this.physics || this.gesture?.dragged)) {
      if (this.fitting && this.edgesDirty) this.fitBounds();
      this.draw(); this.dirty = false;
    }
    if (this.physics && !this.worker) this.queue();
  };

  private draw() {
    const { ctx, options, camera, colors } = this;
    if (!options) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const prior = this.foreground;
    this.foreground = undefined;
    if (!this.overview || this.overview.canvas.hidden || this.edgesDirty) {
      ctx.clearRect(0, 0, this.width, this.height);
    } else if (prior) {
      ctx.clearRect(prior.left, prior.top, prior.right - prior.left, prior.bottom - prior.top);
    }
    ctx.globalAlpha = 1;
    if (!this.visible) {
      this.hitIndex = undefined;
      if (this.overview) this.overview.canvas.hidden = true;
      return;
    }
    const target = this.gesture?.dragged && this.gesture.button === 0 && this.gesture.node ? this.gesture.node : this.byId.get(this.hovered ?? this.focus ?? this.center ?? '');
    const active = target && target.order < this.visible ? target : undefined;
    const adjacent = active ? this.graph?.neighbours.get(active.id) : undefined;
    // Keep the whole map in a composited layer. Hovering changes its opacity and
    // draws just the neighbours on the transparent foreground, independent of vault size.
    const dense = this.edges.length > 1200 || this.nodes.length >= 1000;
    if (dense && !this.overview && this.canvas.parentElement) {
      const backdrop = document.createElement('canvas');
      const context = backdrop.getContext('2d');
      if (context) {
        this.overview = context;
        backdrop.className = 'graph-overview';
        backdrop.setAttribute('aria-hidden', 'true');
        this.canvas.before(backdrop);
        this.edgesDirty = true;
      }
    }
    const layer = dense ? this.overview : undefined;
    if (this.overview) this.overview.canvas.hidden = !dense;
    const dots = new Map<string, ProjectedNode[]>();
    const quiet: ProjectedNode[] = [];
    const scale = camera.k ** .72 * .57 * options.nodeSize;
    let refresh = this.edgesDirty;
    if (layer) {
      if (layer.canvas.width !== Math.ceil(this.width) || layer.canvas.height !== Math.ceil(this.height)) {
        layer.canvas.width = Math.ceil(this.width); layer.canvas.height = Math.ceil(this.height);
        refresh = true;
      }
      const opacity = active ? '0.27' : '1';
      if (layer.canvas.style.opacity !== opacity) layer.canvas.style.opacity = opacity;
    }
    // Reuse the projected viewport for hover-only paints. Geometry, replay, resize
    // and camera changes already invalidate the cached overview together.
    const project = !layer || refresh;
    if (project) {
      this.onscreen = [];
      this.hitIndex = undefined;
    }
    const onscreen = this.onscreen;
    if (project) {
      for (const node of this.priority) {
        node.sx = (node.x ?? 0) * camera.k + camera.x;
        node.sy = (node.y ?? 0) * camera.k + camera.y;
        node.sr = clamp(node.radius * scale, .8, 13 * options.nodeSize);
        if (node.order >= this.visible || node.sx + node.sr < 0 || node.sy + node.sr < 0 || node.sx - node.sr > this.width || node.sy - node.sr > this.height) continue;
        onscreen.push(node);
        if (!layer && node === active) continue;
        if (!layer && active && !adjacent?.has(node.id)) { quiet.push(node); continue; }
        const color = node.color ?? colors.dot;
        const group = dots.get(color);
        if (group) group.push(node); else dots.set(color, [node]);
      }
    }
    const density = Math.min(1, Math.sqrt(600 / Math.max(1, this.edges.length)));
    if (layer) {
      if (refresh) {
        layer.clearRect(0, 0, this.width, this.height);
        this.drawEdges(layer, colors.link, .54 * density, .7, options);
        for (const [color, nodes] of dots) this.dotBatch(layer, nodes, color, .82);
        this.edgesDirty = false;
      }
      if (active) {
        this.drawEdges(ctx, colors.accent, .76, .9, options, active);
        const neighbors = new Map<string, ProjectedNode[]>();
        for (const id of adjacent ?? []) {
          const node = this.byId.get(id);
          if (!node || node.order >= this.visible) continue;
          const color = node.color ?? colors.dot;
          const group = neighbors.get(color);
          if (group) group.push(node); else neighbors.set(color, [node]);
        }
        for (const [color, nodes] of neighbors) this.dotBatch(ctx, nodes, color, .96);
      }
    } else {
      this.drawEdges(ctx, colors.link, (active ? .2 : .54) * density, .7, options);
      if (active) this.drawEdges(ctx, colors.accent, .76, .9, options, active);
      if (quiet.length) this.dotBatch(ctx, quiet, colors.dot, .27);
      for (const [color, nodes] of dots) this.dotBatch(ctx, nodes, color, active ? .96 : .82);
    }
    if (active) {
      // Cut a clear margin around the hub where dozens of highlighted spokes converge.
      ctx.globalAlpha = 1; ctx.fillStyle = colors.bg;
      ctx.beginPath(); ctx.arc(active.sx, active.sy, active.sr + 3, 0, Math.PI * 2); ctx.fill();
      this.dotBatch(ctx, [active], colors.accent, 1);
      ctx.strokeStyle = colors.accent; ctx.globalAlpha = .55; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(active.sx, active.sy, active.sr + 3, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.font = `12px ${colors.font}`;
    const labels = graphLabels(onscreen, active, adjacent, onscreen.length, this.width, this.height, camera.k, options.textFade, (node) => {
      return this.label(node.title).width;
    });
    if (layer) this.foreground = highlightBounds(active, adjacent, this.byId, labels);
    ctx.textBaseline = 'top'; ctx.textAlign = 'center'; ctx.lineJoin = 'round'; ctx.lineWidth = 3;
    for (const { node, x, y, width, primary, opacity } of labels) {
      ctx.globalAlpha = opacity;
      const label = this.label(node.title).text;
      if (primary) {
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') ctx.roundRect(x - width / 2 - 5, y - 3, width + 10, 19, 4);
        else ctx.rect(x - width / 2 - 5, y - 3, width + 10, 19);
        ctx.fillStyle = colors.bg; ctx.fill();
        ctx.lineWidth = 1; ctx.strokeStyle = colors.link; ctx.globalAlpha = .52; ctx.stroke();
        ctx.globalAlpha = 1;
      } else {
        ctx.lineWidth = 3; ctx.strokeStyle = colors.bg; ctx.strokeText(label, x, y);
      }
      ctx.fillStyle = primary ? colors.text : colors.faint; ctx.fillText(label, x, y);
    }
  }

  private label(title: string) {
    const cached = this.measured.get(title);
    if (cached) return cached;
    const limit = Math.max(0, Math.min(240, this.width - 12));
    let text = title, width = this.ctx.measureText(text).width;
    if (width > limit) {
      const letters = Array.from(title);
      let low = 0, high = letters.length;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (this.ctx.measureText(letters.slice(0, mid).join('') + '…').width <= limit) low = mid;
        else high = mid - 1;
      }
      text = letters.slice(0, low).join('') + '…';
      width = this.ctx.measureText(text).width;
    }
    const result = { text, width };
    this.measured.set(title, result);
    return result;
  }

  private dotBatch(ctx: CanvasRenderingContext2D, nodes: ProjectedNode[], color: string, alpha: number) {
    ctx.fillStyle = color; ctx.globalAlpha = alpha; ctx.beginPath();
    const missing: ProjectedNode[] = [];
    let shapes = 0;
    for (const node of nodes) {
      const { sx: x, sy: y, sr: r, kind } = node;
      if (kind === 'missing') { missing.push(node); continue; }
      if (shapes === 96) { ctx.fill(); ctx.beginPath(); shapes = 0; }
      shapes++;
      if (kind === 'tag') {
        ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath();
      } else if (kind === 'attachment') ctx.rect(x - r * .85, y - r * .85, r * 1.7, r * 1.7);
      else { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2); }
    }
    ctx.fill();
    if (missing.length) {
      ctx.lineWidth = 1; ctx.strokeStyle = color; ctx.beginPath();
      for (const { sx, sy, sr } of missing) { ctx.moveTo(sx + sr, sy); ctx.arc(sx, sy, sr, 0, Math.PI * 2); }
      ctx.stroke();
    }
  }

  private drawEdges(ctx: CanvasRenderingContext2D, color: string, opacity: number, width: number, options: GraphOptions, active?: ProjectedNode) {
    ctx.strokeStyle = color; ctx.globalAlpha = opacity; ctx.lineWidth = width * options.linkThickness;
    ctx.beginPath();
    let segments = 0;
    // During relaxation the overview conveys density. Paint every incident edge on
    // focus and restore all of the background links on the final, cached frame.
    const stride = this.physics && !active ? Math.max(1, Math.ceil(this.edges.length / 1200)) : 1;
    const edges = active ? this.incidentEdges.get(active) ?? [] : this.edges;
    for (let i = 0; i < edges.length; i += stride) {
      const { source, target, reverse } = edges[i]!;
      if (source.order >= this.visible || target.order >= this.visible) continue;
      const x = source.sx, y = source.sy, x2 = target.sx, y2 = target.sy;
      if (Math.max(x, x2) < 0 || Math.min(x, x2) > this.width || Math.max(y, y2) < 0 || Math.min(y, y2) > this.height) continue;
      if (segments === 64) { ctx.stroke(); ctx.beginPath(); segments = 0; }
      ctx.moveTo(x, y); ctx.lineTo(x2, y2); segments++;
      if (options.arrows) {
        const dx = x2 - x, dy = y2 - y, length = Math.hypot(dx, dy);
        if (length < source.sr + target.sr + 8) continue;
        const ux = dx / length, uy = dy / length;
        this.arrow(ctx, target, ux, uy);
        if (reverse) this.arrow(ctx, source, -ux, -uy);
      }
    }
    ctx.stroke();
  }

  private arrow(ctx: CanvasRenderingContext2D, end: ProjectedNode, ux: number, uy: number) {
    const x = end.sx - ux * (end.sr + 1), y = end.sy - uy * (end.sr + 1);
    const size = clamp(end.sr + 1, 3, 6);
    ctx.moveTo(x - size * ux + .55 * size * uy, y - size * uy - .55 * size * ux);
    ctx.lineTo(x, y);
    ctx.lineTo(x - size * ux - .55 * size * uy, y - size * uy + .55 * size * ux);
  }

  private point(event: MouseEvent): Point {
    const rect = this.canvas.getBoundingClientRect(); return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
  private hit(point: Point) {
    // A moving projection is cheaper to scan once than to index on every frame.
    // Build lazily once the map is stationary, including reduced-motion layout.
    if (this.overview && !this.overview.canvas.hidden && !this.edgesDirty &&
        (!this.physics || this.motion.matches || document.documentElement.dataset.motion === 'off')) {
      this.hitIndex ??= new GraphHitIndex(this.nodes, this.visible, this.width, this.height);
    }
    let best: ProjectedNode | undefined, distance = Infinity;
    for (const node of this.hitIndex?.candidates(point) ?? this.nodes) {
      if (node.order >= this.visible) continue;
      const dx = point.x - node.sx, dy = point.y - node.sy, d = dx * dx + dy * dy;
      if (d < distance && d <= (node.sr + 4) ** 2) { best = node; distance = d; }
    }
    return best;
  }
  private hover(node: ProjectedNode | undefined) {
    if (this.hovered === node?.id) return;
    this.hovered = node?.id;
    this.events.hover(node?.id, node && { x: node.sx, y: node.sy });
    this.canvas.style.cursor = node ? 'pointer' : 'grab';
    this.invalidate(false);
  }
  private down = (event: PointerEvent) => {
    if (this.gesture || event.button > 1 || (event.ctrlKey && event.button === 0)) return;
    event.preventDefault();
    this.canvas.focus({ preventScroll: true });
    const point = this.point(event);
    const node = this.hit(point);
    this.gesture = { pointer: event.pointerId, start: point, previous: point, node, button: event.button, dragged: false,
      offset: node ? { x: node.sx - point.x, y: node.sy - point.y } : { x: 0, y: 0 } };
    // Only device-delivered pointer IDs are registered for native capture.
    if (event.isTrusted) this.canvas.setPointerCapture(event.pointerId);
  };
  private move = (event: PointerEvent) => {
    const point = this.point(event), drag = this.gesture;
    if (!drag) { this.hover(this.hit(point)); return; }
    if (drag.pointer !== event.pointerId) return;
    if (!drag.dragged && Math.hypot(point.x - drag.start.x, point.y - drag.start.y) < 4) return;
    drag.dragged = true; this.fitting = false;
    this.hover(undefined);
    this.canvas.style.cursor = 'grabbing';
    if (drag.node && drag.button === 0) {
      const node = drag.node;
      node.fx = node.x = (point.x + drag.offset.x - this.camera.x) / this.camera.k;
      node.fy = node.y = (point.y + drag.offset.y - this.camera.y) / this.camera.k;
      this.moveLayoutNode(node, false);
      this.heat(.18);
    } else {
      this.camera.x += point.x - drag.previous.x; this.camera.y += point.y - drag.previous.y;
      this.hover(undefined);
    }
    drag.previous = point;
    this.invalidate();
  };
  private up = (event: PointerEvent) => {
    const drag = this.gesture;
    if (!drag || drag.pointer !== event.pointerId) return;
    const node = drag.node;
    this.cancel();
    if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
    const point = this.point(event);
    // A layout tick can move a note between press and release. The original press identifies
    // the note, and travel of the pointer distinguishes opening from dragging.
    if (!drag.dragged && Math.hypot(point.x - drag.start.x, point.y - drag.start.y) < 4 &&
      node && this.byId.get(node.id) === node && node.order < this.visible) this.events.open(node, opensInNewTab(event));
    else this.hover(this.hit(point));
  };
  private cancel = () => {
    if (!this.gesture) return;
    if (this.gesture.node) {
      this.gesture.node.fx = null; this.gesture.node.fy = null;
      if (this.gesture.dragged && this.gesture.button === 0) {
        this.moveLayoutNode(this.gesture.node, true);
        this.heat(.12);
      }
    }
    this.gesture = undefined;
    this.canvas.style.cursor = this.hovered ? 'pointer' : 'grab';
  };
  private wheel = (event: WheelEvent) => {
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.height : 1);
    this.zoom(Math.exp(-clamp(delta, -1000, 1000) * .0018), this.point(event));
  };
  private key = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const pan = event.shiftKey ? 120 : 40;
    switch (event.key) {
      case '+': case '=': this.zoom(1.25); break;
      case '-': this.zoom(.8); break;
      case '0': case 'Home': this.fit(); break;
      case 'ArrowLeft': this.camera.x += pan; this.fitting = false; break;
      case 'ArrowRight': this.camera.x -= pan; this.fitting = false; break;
      case 'ArrowUp': this.camera.y += pan; this.fitting = false; break;
      case 'ArrowDown': this.camera.y -= pan; this.fitting = false; break;
      case 'Enter': {
        const node = this.byId.get(this.focus ?? this.hovered ?? this.center ?? '');
        if (node && node.order < this.visible) this.events.open(node, false);
        break;
      }
      default: return;
    }
    if (event.key.startsWith('Arrow')) this.hover(undefined);
    event.preventDefault(); this.invalidate();
  };
  private context = (event: MouseEvent) => {
    const node = this.hit(this.point(event));
    if (!node) return;
    event.preventDefault(); this.events.context(node, event.clientX, event.clientY);
  };
}
