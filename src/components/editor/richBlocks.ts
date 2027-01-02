import { StateEffect, StateField, type EditorState, type Range } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import { formatValue, type Properties } from '../../lib/frontmatter';
import { imageSize } from '../../lib/imageEmbeds';
import { attachImageControls } from '../imageControlsDom';
import { splitWikilinkAlias } from '../../lib/wikilinkSyntax';
import { acquireVaultImage } from '../useVaultImage';
import {
  focusAndSelectStable,
  renderCalloutCard,
  renderCodeBlockCard,
  resolveWidgetClickOffset,
} from './livePreviewRenderer';
import {
  computeActiveBlocks,
  findOwnedBlockAt,
  findOverlappingBlockRange,
  isRangeActive,
  livePreviewRefreshEffect,
  mergeSpans,
  previewConfigFacet,
  previewIndexField,
  type CalloutBlock,
  type CodeBlockInfo,
  type FrontmatterBlock,
  type ImageEmbedBlock,
  type LivePreviewConfig,
  type OwnedBlock,
  type Span,
} from './previewIndex';

/** Tracks active IME composition so preview fields defer rebuilds and preserve composition DOM. */
export const imeComposingEffect = StateEffect.define<boolean>();

export const imeComposingField = StateField.define<boolean>({
  create: () => false,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(imeComposingEffect)) return effect.value;
    }
    return value;
  },
});

/** Bumped when external link targets change so callout cards re-resolve link status cleanly. */
export const richBlockRefreshEffect = StateEffect.define<void>();

const richBlockRevisionField = StateField.define<number>({
  create: () => 0,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(richBlockRefreshEffect) || effect.is(livePreviewRefreshEffect)) return value + 1;
    }
    return value;
  },
});

class CalloutWidget extends WidgetType {
  readonly rawSource: string;
  readonly calloutType: string;
  readonly revision: number;
  readonly defaultFallbackRel: number;

  constructor(rawSource: string, calloutType: string, revision: number, defaultFallbackRel: number) {
    super();
    this.rawSource = rawSource;
    this.calloutType = calloutType;
    this.revision = revision;
    this.defaultFallbackRel = defaultFallbackRel;
  }

  override eq(other: CalloutWidget): boolean {
    return (
      this.rawSource === other.rawSource &&
      this.calloutType === other.calloutType &&
      this.revision === other.revision
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const config = view.state.facet(previewConfigFacet);
    let docText: string | undefined;
    const cleanups: (() => void)[] = [];
    const card = renderCalloutCard(
      this.rawSource,
      {
        state: view.state,
        resolveLink: config.resolveLink,
        currentDoc: () => (docText ??= view.state.doc.toString()),
        linkReferences: view.state.field(previewIndexField, false)?.linkReferences,
      },
      cleanups,
    );

    card.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return;
      // Preserve ⌘-click wikilink navigation without collapsing the card into raw text.
      if (event.metaKey && event.target instanceof Element && event.target.closest('[data-wikilink]')) {
        return;
      }
      // Verify live DOM attachment & current block ownership at event time (ignore stale detached targets).
      if (!card.isConnected || !view.dom.contains(card)) return;
      let domPos: number;
      try {
        domPos = view.posAtDOM(card);
      } catch {
        return;
      }
      const index = view.state.field(previewIndexField, false);
      const block = index ? findOwnedBlockAt(index.blocks, domPos) : undefined;
      if (!block || block.kind !== 'callout') return;
      if (view.state.sliceDoc(block.from, block.to) !== this.rawSource) return;

      event.preventDefault();
      const targetPos = resolveWidgetClickOffset(card, event, block.from, block.to, this.defaultFallbackRel);
      focusAndSelectStable(view, targetPos, { extend: event.shiftKey, anchorElement: card });
    });

    (card as HTMLElement & { __epizenCleanup?: () => void }).__epizenCleanup = () => {
      for (const fn of cleanups) fn();
    };
    return card;
  }

  override destroy(dom: HTMLElement): void {
    (dom as HTMLElement & { __epizenCleanup?: () => void }).__epizenCleanup?.();
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

/** Inline single-line widget replacing a genuine `HorizontalRule` node (never Setext or YAML). */
export class HorizontalRuleWidget extends WidgetType {
  readonly rawSource: string;

  constructor(rawSource: string) {
    super();
    this.rawSource = rawSource;
  }

  override eq(other: HorizontalRuleWidget): boolean {
    return this.rawSource === other.rawSource;
  }

  override toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('span');
    wrap.className = 'cm-hr-widget';
    wrap.dataset.testid = 'live-hr';
    wrap.setAttribute('role', 'separator');

    const line = document.createElement('span');
    line.className = 'cm-hr-line';
    line.setAttribute('aria-hidden', 'true');
    wrap.appendChild(line);

    wrap.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return;
      if (!wrap.isConnected || !view.dom.contains(wrap)) return;
      let domPos: number;
      try {
        domPos = view.posAtDOM(wrap);
      } catch {
        return;
      }
      const index = view.state.field(previewIndexField, false);
      const block = index ? findOwnedBlockAt(index.blocks, domPos) : undefined;
      if (!block || block.kind !== 'horizontalRule') return;
      if (view.state.sliceDoc(block.from, block.to) !== this.rawSource) return;

      event.preventDefault();
      focusAndSelectStable(view, block.from, { extend: event.shiftKey, anchorElement: wrap });
    });

    return wrap;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

class CodeBlockWidget extends WidgetType {
  readonly rawSource: string;
  readonly fenced: boolean;
  readonly codeStartRel: number;

  constructor(rawSource: string, fenced: boolean, codeStartRel: number) {
    super();
    this.rawSource = rawSource;
    this.fenced = fenced;
    this.codeStartRel = codeStartRel;
  }

  override eq(other: CodeBlockWidget): boolean {
    return this.rawSource === other.rawSource && this.fenced === other.fenced;
  }

  override toDOM(view: EditorView): HTMLElement {
    const pre = renderCodeBlockCard(this.rawSource, this.fenced);

    pre.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return;
      if (!pre.isConnected || !view.dom.contains(pre)) return;
      let domPos: number;
      try {
        domPos = view.posAtDOM(pre);
      } catch {
        return;
      }
      const index = view.state.field(previewIndexField, false);
      const block = index ? findOwnedBlockAt(index.blocks, domPos) : undefined;
      if (!block || block.kind !== 'codeBlock') return;
      if (view.state.sliceDoc(block.from, block.to) !== this.rawSource) return;

      event.preventDefault();
      const targetPos = resolveWidgetClickOffset(pre, event, block.from, block.to, this.codeStartRel);
      focusAndSelectStable(view, targetPos, { extend: event.shiftKey, anchorElement: pre });
    });

    return pre;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

class FrontmatterPropertiesWidget extends WidgetType {
  readonly rawSource: string;
  readonly properties: Properties;

  constructor(rawSource: string, properties: Properties) {
    super();
    this.rawSource = rawSource;
    this.properties = properties;
  }

  override eq(other: FrontmatterPropertiesWidget): boolean {
    return this.rawSource === other.rawSource;
  }

  override toDOM(view: EditorView): HTMLElement {
    const entries = Object.entries(this.properties);
    const root: HTMLElement = document.createElement(entries.length > 0 ? 'dl' : 'div');
    root.className = entries.length > 0 ? 'properties cm-lp-properties' : 'properties cm-lp-properties cm-lp-properties-empty';
    root.dataset.testid = 'live-properties';

    if (entries.length === 0) {
      root.textContent = 'Properties';
      root.dataset.srcRelFrom = '4';
    } else {
      // Find each key's relative line offset in rawSource so clicking a property jumps right to that line.
      const lines = this.rawSource.split('\n');
      const keyOffsets = new Map<string, number>();
      let off = 0;
      for (const line of lines) {
        const m = /^([^:\s][^:]*):/.exec(line);
        if (m && !keyOffsets.has(m[1]!.trim())) {
          keyOffsets.set(m[1]!.trim(), off);
        }
        off += line.length + 1;
      }

      for (const [key, value] of entries) {
        const row = document.createElement('div');
        row.className = 'property';
        const rel = keyOffsets.get(key) ?? 4;
        row.dataset.srcRelFrom = String(rel);
        const dt = document.createElement('dt');
        dt.textContent = key;
        const dd = document.createElement('dd');
        const formatted = formatValue(value);
        if (formatted === '—') dd.className = 'is-empty';
        dd.textContent = formatted;
        row.appendChild(dt);
        row.appendChild(dd);
        root.appendChild(row);
      }
    }

    root.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return;
      if (!root.isConnected || !view.dom.contains(root)) return;
      let domPos: number;
      try {
        domPos = view.posAtDOM(root);
      } catch {
        return;
      }
      const index = view.state.field(previewIndexField, false);
      const block = index ? findOwnedBlockAt(index.blocks, domPos) : undefined;
      if (!block || block.kind !== 'frontmatter') return;
      if (view.state.sliceDoc(block.from, block.to) !== this.rawSource) return;

      event.preventDefault();
      const targetPos = resolveWidgetClickOffset(root, event, block.from, block.to, 4);
      focusAndSelectStable(view, targetPos, { extend: event.shiftKey, anchorElement: root });
    });

    return root;
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

class ImageEmbedWidget extends WidgetType {
  readonly rawSource: string;
  readonly syntax: 'wiki' | 'markdown';
  readonly target: string;
  readonly alt: string;
  readonly width?: number;
  readonly height?: number;
  readonly assetKind: 'image' | 'note' | 'base' | 'missing';
  readonly assetPath?: string;
  readonly revision: number;

  constructor(options: {
    rawSource: string;
    syntax: 'wiki' | 'markdown';
    target: string;
    alt: string;
    width?: number;
    height?: number;
    assetKind: 'image' | 'note' | 'base' | 'missing';
    assetPath?: string;
    revision: number;
  }) {
    super();
    this.rawSource = options.rawSource;
    this.syntax = options.syntax;
    this.target = options.target;
    this.alt = options.alt;
    this.width = options.width;
    this.height = options.height;
    this.assetKind = options.assetKind;
    this.assetPath = options.assetPath;
    this.revision = options.revision;
  }

  override eq(other: ImageEmbedWidget): boolean {
    return (
      this.rawSource === other.rawSource &&
      this.assetKind === other.assetKind &&
      this.assetPath === other.assetPath &&
      this.revision === other.revision
    );
  }

  override toDOM(view: EditorView): HTMLElement {
    const cleanups: (() => void)[] = [];
    const wrap = document.createElement('div');
    wrap.className = 'cm-lp-image-embed';
    const currentBlock = () => {
      if (!wrap.isConnected || !view.dom.contains(wrap)) return;
      const index = view.state.field(previewIndexField, false);
      if (!index) return;
      let pos: number;
      try {
        pos = view.posAtDOM(wrap);
      } catch {
        return;
      }
      const block = findOwnedBlockAt(index.blocks, pos);
      if (block?.kind === 'imageEmbed' && view.state.sliceDoc(block.from, block.to) === this.rawSource) return block;
    };

    if (this.assetKind === 'image' && this.assetPath) {
      wrap.dataset.testid = 'live-image-embed';
      const placeholder = document.createElement('span');
      placeholder.className = 'embed embed-loading cm-lp-embed-loading';
      if (this.width) placeholder.style.width = `${this.width}px`;
      if (this.height) placeholder.style.height = `${this.height}px`;
      else placeholder.style.aspectRatio = '16 / 10';
      wrap.appendChild(placeholder);

      const imagePath = this.assetPath;
      const config = view.state.facet(previewConfigFacet);
      const editable = config.imageControls && !config.passive && !view.state.readOnly;
      // Percentage presets need the original pixel width, even on an already resized embed.
      const thumbWidth = !editable && this.width ? Math.min(2048, this.width * 2) : undefined;
      let started = false;
      const startLoad = () => {
        if (started) return;
        started = true;
        const release = acquireVaultImage(imagePath, thumbWidth, ({ url, failed }) => {
          if (!wrap.isConnected) return;
          if (failed || !url) {
            wrap.replaceChildren();
            const fb = document.createElement('span');
            fb.className = 'embed-missing cm-lp-embed-missing';
            fb.dataset.testid = 'live-image-fallback';
            fb.textContent = this.alt || this.target;
            wrap.appendChild(fb);
            view.requestMeasure();
            return;
          }
          const img = document.createElement('img');
          img.className = 'embed';
          img.src = url;
          img.alt = this.alt || this.target;
          if (this.width) img.width = this.width;
          if (this.height) img.height = this.height;
          img.decoding = 'async';
          img.setAttribute('loading', 'lazy');
          img.dataset.testid = 'vault-image';
          img.addEventListener('load', () => { view.requestMeasure(); }, { once: true });
          img.addEventListener('error', () => {
            wrap.replaceChildren();
            const fb = document.createElement('span');
            fb.className = 'embed-missing cm-lp-embed-missing';
            fb.dataset.testid = 'live-image-fallback';
            fb.textContent = this.alt || this.target;
            wrap.appendChild(fb);
            view.requestMeasure();
          }, { once: true });
          if (editable) {
            const frame = document.createElement('span');
            frame.append(img);
            cleanups.push(attachImageControls(frame, () => {
              const block = currentBlock();
              if (!block) return;
              const source = this.rawSource;
              const from = block.from + source.length - source.trimStart().length;
              return { path: imagePath, from, to: from + source.trim().length };
            }));
            wrap.replaceChildren(frame);
          } else wrap.replaceChildren(img);
          view.requestMeasure();
        });
        cleanups.push(release);
      };

      if (typeof IntersectionObserver !== 'undefined') {
        const root = wrap.closest('.main');
        const observer = new IntersectionObserver(
          (entries) => {
            if (entries.some((e) => e.isIntersecting)) {
              observer.disconnect();
              startLoad();
            }
          },
          { root, rootMargin: '600px' },
        );
        observer.observe(wrap);
        cleanups.push(() => observer.disconnect());
      } else {
        // A cache hit can deliver synchronously, before CodeMirror mounts the returned widget.
        queueMicrotask(() => { if (wrap.isConnected) startLoad(); });
      }
    } else if (this.syntax === 'wiki') {
      // Note embeds (or missing wiki targets) stay links matching Reading mode (no transclusion).
      wrap.className = 'cm-lp-embed-link';
      wrap.dataset.testid = 'live-embed-link';
      const link = document.createElement('span');
      link.className = this.assetKind === 'note' ? 'cm-note-link' : 'cm-note-link cm-note-link-missing';
      link.dataset.wikilink = this.target;
      link.title = `⌘-click to open ${this.target}`;
      link.textContent = this.target;
      wrap.appendChild(link);
    } else {
      // Remote or unresolved Markdown image falls back to alt text (zero external fetches).
      wrap.className = 'cm-lp-embed-missing';
      wrap.dataset.testid = 'live-image-fallback';
      wrap.textContent = this.alt || this.target;
    }

    wrap.addEventListener('mousedown', (event) => {
      if (event.button !== 0) return;
      if (event.metaKey && event.target instanceof Element && event.target.closest('[data-wikilink]')) {
        return;
      }
      if (event.ctrlKey) return;
      const block = currentBlock();
      if (!block) return;
      event.preventDefault();
      focusAndSelectStable(view, block.from, { extend: event.shiftKey, anchorElement: wrap });
    });

    (wrap as HTMLElement & { __epizenCleanup?: () => void }).__epizenCleanup = () => {
      for (const fn of cleanups) fn();
    };
    return wrap;
  }

  override destroy(dom: HTMLElement): void {
    (dom as HTMLElement & { __epizenCleanup?: () => void }).__epizenCleanup?.();
  }

  override ignoreEvent(): boolean {
    return true;
  }
}

const isRichBlockKind = (kind: OwnedBlock['kind']) =>
  kind === 'callout' || kind === 'codeBlock' || kind === 'frontmatter' || kind === 'imageEmbed';

function buildRichBlockRange(
  state: EditorState,
  block: OwnedBlock,
  config: LivePreviewConfig,
  revision: number,
): Range<Decoration> | null {
  if (block.kind === 'frontmatter') {
    const fm: FrontmatterBlock = block;
    // Only compact-preview valid YAML; invalid/unfinished YAML stays raw.
    if (fm.status !== 'valid') return null;
    if (isRangeActive(state, fm.from, fm.to)) return null;
    const rawSource = state.sliceDoc(fm.from, fm.to);
    return Decoration.replace({
      widget: new FrontmatterPropertiesWidget(rawSource, fm.properties ?? {}),
      block: true,
    }).range(fm.from, fm.to);
  }
  if (block.kind === 'callout') {
    const callout: CalloutBlock = block;
    if (isRangeActive(state, callout.from, callout.to)) return null;
    const rawSource = state.sliceDoc(callout.from, callout.to);
    const fallbackRel = Math.max(0, callout.markerFrom - callout.from);
    return Decoration.replace({
      widget: new CalloutWidget(rawSource, callout.type, revision, fallbackRel),
      block: true,
    }).range(callout.from, callout.to);
  }
  if (block.kind === 'codeBlock') {
    const codeBlock: CodeBlockInfo = block;
    if (isRangeActive(state, codeBlock.from, codeBlock.to)) return null;
    const rawSource = state.sliceDoc(codeBlock.from, codeBlock.to);
    const codeStartRel = Math.max(0, codeBlock.codeFrom - codeBlock.from);
    return Decoration.replace({
      widget: new CodeBlockWidget(rawSource, codeBlock.fenced, codeStartRel),
      block: true,
    }).range(codeBlock.from, codeBlock.to);
  }
  if (block.kind === 'imageEmbed') {
    const embed: ImageEmbedBlock = block;
    if (isRangeActive(state, embed.from, embed.to)) return null;
    const rawSource = state.sliceDoc(embed.from, embed.to);
    if (embed.syntax === 'wiki') {
      const split = splitWikilinkAlias(embed.rawInner);
      const target = split.rawDestination;
      const { alt, width, height } = imageSize(split.alias);
      const resolved = config.resolveAsset?.(target);
      return Decoration.replace({
        widget: new ImageEmbedWidget({
          rawSource,
          syntax: 'wiki',
          target,
          alt: alt || target,
          width,
          height,
          assetKind: resolved?.kind ?? 'missing',
          assetPath: resolved?.path,
          revision,
        }),
        block: true,
      }).range(embed.from, embed.to);
    }
    const url = embed.url ?? '';
    const isRemote = /^(?:https?:|data:|blob:)/i.test(url);
    const resolved = !isRemote && url ? config.resolveAsset?.(url) : undefined;
    return Decoration.replace({
      widget: new ImageEmbedWidget({
        rawSource,
        syntax: 'markdown',
        target: url,
        ...imageSize(embed.alt, 'markdown'),
        assetKind: resolved?.kind === 'image' ? 'image' : 'missing',
        assetPath: resolved?.kind === 'image' ? resolved.path : undefined,
        revision,
      }),
      block: true,
    }).range(embed.from, embed.to);
  }
  return null;
}

function buildRichBlockDecorations(state: EditorState): DecorationSet {
  const index = state.field(previewIndexField, false);
  if (!index) return Decoration.none;
  const config = state.facet(previewConfigFacet);
  const revision = state.field(richBlockRevisionField, false) ?? 0;
  const marks: Range<Decoration>[] = [];

  for (const block of index.blocks) {
    const mark = buildRichBlockRange(state, block, config, revision);
    if (mark) marks.push(mark);
  }

  return Decoration.set(marks, true);
}

function patchRichBlockDecorations(
  prevDecos: DecorationSet,
  state: EditorState,
  touchedSpans: readonly Span[],
): DecorationSet {
  const index = state.field(previewIndexField, false);
  if (!index) return Decoration.none;
  if (touchedSpans.length === 0) return prevDecos;
  const config = state.facet(previewConfigFacet);
  const revision = state.field(richBlockRevisionField, false) ?? 0;
  const merged = mergeSpans(touchedSpans);
  let decos = prevDecos;
  const docLen = state.doc.length;

  for (const span of merged) {
    const sFrom = Math.max(0, Math.min(docLen, span.from));
    const sTo = Math.max(sFrom, Math.min(docLen, span.to));
    let hasOld = false;
    decos.between(sFrom, sTo, () => {
      hasOld = true;
      return false;
    });
    const range = findOverlappingBlockRange(index.blocks, sFrom, sTo);
    const add: Range<Decoration>[] = [];
    for (let i = range.start; i < range.end; i += 1) {
      const block = index.blocks[i]!;
      if (!isRichBlockKind(block.kind)) continue;
      const mark = buildRichBlockRange(state, block, config, revision);
      if (mark) add.push(mark);
    }
    if (!hasOld && add.length === 0) continue;
    decos = decos.update({
      filter: (from, to) => to < sFrom || from > sTo,
      filterFrom: sFrom,
      filterTo: sTo,
      add,
      sort: true,
    });
  }
  return decos;
}

interface RichBlockFieldState {
  decorations: DecorationSet;
  activeKey: string;
  activeSpans: readonly Span[];
}

/**
 * Direct CodeMirror StateField owning block-level Live Preview cards (valid YAML properties,
 * callouts, generic code blocks, and standalone vault image embeds).
 * Uses O(log N) incremental RangeSet patching on localized edits and selection moves.
 */
export const richBlockField = StateField.define<RichBlockFieldState>({
  create(state) {
    const index = state.field(previewIndexField, false);
    const active = index ? computeActiveBlocks(state, index, isRichBlockKind) : { key: '', spans: [] };
    return {
      decorations: buildRichBlockDecorations(state),
      activeKey: active.key,
      activeSpans: active.spans,
    };
  },
  update(value, tr) {
    // Keep composition DOM intact during IME and map existing ranges through changes.
    if (tr.state.field(imeComposingField, false)) {
      return {
        decorations: value.decorations.map(tr.changes),
        activeKey: value.activeKey,
        activeSpans: value.activeSpans.map((s) => ({
          from: tr.changes.mapPos(s.from, 1),
          to: tr.changes.mapPos(s.to, -1),
        })),
      };
    }
    const index = tr.state.field(previewIndexField, false);
    const prevIndex = tr.startState.field(previewIndexField, false);
    const indexChanged = prevIndex !== index;
    const revChanged = tr.startState.field(richBlockRevisionField, false) !== tr.state.field(richBlockRevisionField, false);
    const imeSettled = tr.startState.field(imeComposingField, false) && !tr.state.field(imeComposingField, false);
    const nextActive = index ? computeActiveBlocks(tr.state, index, isRichBlockKind) : { key: '', spans: [] };
    const activeChanged = nextActive.key !== value.activeKey;

    if (!tr.docChanged && !indexChanged && !revChanged && !imeSettled && !activeChanged) {
      return value;
    }

    if (revChanged || imeSettled || !index || (indexChanged && index.lastDirtyWindow === null)) {
      return {
        decorations: buildRichBlockDecorations(tr.state),
        activeKey: nextActive.key,
        activeSpans: nextActive.spans,
      };
    }

    const mapped = tr.docChanged ? value.decorations.map(tr.changes) : value.decorations;
    const touched: Span[] = [];
    if (indexChanged && index.lastDirtyWindow) {
      touched.push(index.lastDirtyWindow);
    }
    if (activeChanged) {
      for (const s of value.activeSpans) {
        touched.push({
          from: tr.docChanged ? tr.changes.mapPos(s.from, 1) : s.from,
          to: tr.docChanged ? tr.changes.mapPos(s.to, -1) : s.to,
        });
      }
      for (const s of nextActive.spans) touched.push(s);
    }
    return {
      decorations: patchRichBlockDecorations(mapped, tr.state, touched),
      activeKey: nextActive.key,
      activeSpans: nextActive.spans,
    };
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

/** DOM event handlers installed strictly inside `createLivePreview` for IME safety and link clicks. */
export const previewEvents = [
  imeComposingField,
  richBlockRevisionField,
  EditorView.domEventHandlers({
    compositionstart(_event, view) {
      view.dispatch({ effects: imeComposingEffect.of(true) });
      return false;
    },
    compositionend(_event, view) {
      view.dispatch({ effects: imeComposingEffect.of(false) });
      return false;
    },
  }),
];
