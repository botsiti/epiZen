import { StateEffect, StateField, type EditorState, type Range } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, WidgetType } from '@codemirror/view';
import {
  focusAndSelectStable,
  renderCalloutCard,
  renderCodeBlockCard,
  resolveWidgetClickOffset,
} from './livePreviewRenderer';
import {
  findOwnedBlockAt,
  isRangeActive,
  livePreviewRefreshEffect,
  previewConfigFacet,
  previewIndexField,
  type CalloutBlock,
  type CodeBlockInfo,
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

function buildRichBlockDecorations(state: EditorState): DecorationSet {
  const index = state.field(previewIndexField, false);
  if (!index) return Decoration.none;
  const revision = state.field(richBlockRevisionField, false) ?? 0;
  const marks: Range<Decoration>[] = [];

  for (const block of index.blocks) {
    if (block.kind === 'callout') {
      const callout: CalloutBlock = block;
      if (isRangeActive(state, callout.from, callout.to)) continue;
      const rawSource = state.sliceDoc(callout.from, callout.to);
      const fallbackRel = Math.max(0, callout.markerFrom - callout.from);
      marks.push(
        Decoration.replace({
          widget: new CalloutWidget(rawSource, callout.type, revision, fallbackRel),
          block: true,
        }).range(callout.from, callout.to),
      );
    } else if (block.kind === 'codeBlock') {
      const codeBlock: CodeBlockInfo = block;
      if (isRangeActive(state, codeBlock.from, codeBlock.to)) continue;
      const rawSource = state.sliceDoc(codeBlock.from, codeBlock.to);
      const codeStartRel = Math.max(0, codeBlock.codeFrom - codeBlock.from);
      marks.push(
        Decoration.replace({
          widget: new CodeBlockWidget(rawSource, codeBlock.fenced, codeStartRel),
          block: true,
        }).range(codeBlock.from, codeBlock.to),
      );
    }
  }

  return Decoration.set(marks, true);
}

/**
 * Direct CodeMirror StateField owning block-level Live Preview cards (callouts, and in later commits
 * generic code blocks, standalone vault image embeds, and compact YAML properties).
 */
export const richBlockField = StateField.define<DecorationSet>({
  create(state) {
    return buildRichBlockDecorations(state);
  },
  update(value, tr) {
    // Keep composition DOM intact during IME and map existing ranges through changes.
    if (tr.state.field(imeComposingField, false)) {
      return value.map(tr.changes);
    }
    const indexChanged = tr.startState.field(previewIndexField, false) !== tr.state.field(previewIndexField, false);
    const revChanged = tr.startState.field(richBlockRevisionField, false) !== tr.state.field(richBlockRevisionField, false);
    const imeSettled = tr.startState.field(imeComposingField, false) && !tr.state.field(imeComposingField, false);
    if (tr.docChanged || tr.selection || indexChanged || revChanged || imeSettled) {
      return buildRichBlockDecorations(tr.state);
    }
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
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
