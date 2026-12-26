import { Annotation, Transaction } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { findWikilinks, markdownLinkTarget } from '../../lib/links';

/** Annotation marking programmatic external-sync transactions so they neither dirty the buffer nor pollute undo history. */
export const externalSyncAnnotation = Annotation.define<boolean>();

/** Annotation marking programmatic unpinned-preview heading/block jumps so Live Preview syntax stays folded. */
export const previewJumpAnnotation = Annotation.define<boolean>();

/**
 * Updates a mounted CodeMirror view to match a newly persisted full-note text without triggering
 * dirty/autosave callbacks or losing scroll/cursor position.
 */
export function applyExternalSyncToView(
  view: EditorView,
  nextRawText: string,
  lineSeparator: '\n' | '\r\n',
): boolean {
  const nextCmText = lineSeparator === '\n' ? nextRawText : nextRawText.replaceAll('\r\n', '\n');
  const currentCmText = view.state.doc.toString();
  if (currentCmText === nextCmText) return true;

  let start = 0;
  const minLen = Math.min(currentCmText.length, nextCmText.length);
  while (start < minLen && currentCmText.charCodeAt(start) === nextCmText.charCodeAt(start)) start += 1;
  let oldEnd = currentCmText.length;
  let newEnd = nextCmText.length;
  while (oldEnd > start && newEnd > start && currentCmText.charCodeAt(oldEnd - 1) === nextCmText.charCodeAt(newEnd - 1)) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  const scroller = view.scrollDOM;
  const prevScrollTop = scroller.scrollTop;
  const prevScrollLeft = scroller.scrollLeft;
  view.dispatch({
    changes: { from: start, to: oldEnd, insert: nextCmText.slice(start, newEnd) },
    annotations: [externalSyncAnnotation.of(true), Transaction.addToHistory.of(false)],
  });
  scroller.scrollTop = prevScrollTop;
  scroller.scrollLeft = prevScrollLeft;
  return true;
}

export interface EditorLinkHit {
  target: string;
  from: number;
  to: number;
  rect: DOMRect | null;
}

const INLINE_MD_LINK = /(?<!!)\[[^\]\n]+\]\(([^)\s\n]+)\)/g;

function makeDomRect(left: number, top: number, width: number, height: number): DOMRect {
  if (typeof DOMRect === 'function') return new DOMRect(left, top, width, height);
  return {
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top }),
  };
}

function rectFromRange(view: EditorView, from: number, to: number, pivotPos?: number): DOMRect | null {
  try {
    const startCoords = view.coordsAtPos(from);
    const endCoords = view.coordsAtPos(Math.max(from, to - 1));
    const endRight = view.coordsAtPos(to);
    if (!startCoords) return null;
    const refEnd = endRight ?? endCoords ?? startCoords;
    // If the link wraps across two visual lines, anchor to the line segment at `pivotPos`.
    if (pivotPos !== undefined && Math.abs(startCoords.top - refEnd.top) > 4) {
      const at = view.coordsAtPos(pivotPos);
      if (at) {
        return makeDomRect(at.left, at.top, Math.max(8, at.right - at.left), Math.max(16, at.bottom - at.top));
      }
    }
    const left = Math.min(startCoords.left, refEnd.left);
    const top = Math.min(startCoords.top, refEnd.top);
    const right = Math.max(startCoords.right, refEnd.right, endCoords?.right ?? startCoords.right);
    const bottom = Math.max(startCoords.bottom, refEnd.bottom, endCoords?.bottom ?? startCoords.bottom);
    return makeDomRect(left, top, Math.max(8, right - left), Math.max(16, bottom - top));
  } catch {
    return null;
  }
}

/**
 * Finds a wikilink (`[[...]]` / `![[...]]`) or local Markdown link (`[label](Note.md)`) covering
 * `pos` in a CodeMirror view. Used for Source-mode `⌘+Hover`/`⌘+Click` and `⌥⌘P` keyboard peek.
 */
export function findEditorLinkAtPos(view: EditorView, pos: number, fromPath?: string): EditorLinkHit | null {
  const clamped = Math.max(0, Math.min(pos, view.state.doc.length));
  const line = view.state.doc.lineAt(clamped);
  const rel = clamped - line.from;

  for (const link of findWikilinks(line.text)) {
    const start = link.index;
    const end = link.index + link.length;
    if (rel >= start && rel <= end) {
      const target = link.rawDestination ?? link.target;
      if (!target) continue;
      const from = line.from + start;
      const to = line.from + end;
      return { target, from, to, rect: rectFromRange(view, from, to, clamped) };
    }
  }

  for (const match of line.text.matchAll(INLINE_MD_LINK)) {
    const start = match.index;
    const end = start + match[0].length;
    if (rel < start || rel > end) continue;
    const href = match[1];
    if (!href) continue;
    const target = fromPath !== undefined
      ? markdownLinkTarget(href, fromPath)
      : (!/^(?:[a-z][a-z\d+.-]*:|\/\/|#|\?)/i.test(href) ? href : undefined);
    if (!target) continue;
    const from = line.from + start;
    const to = line.from + end;
    return { target, from, to, rect: rectFromRange(view, from, to, clamped) };
  }

  return null;
}

/**
 * Lightweight coordinate hit-tester for Source mode (`posAtCoords` -> `findWikilinks` -> `coordsAtPos`)
 * so `⌘+Hover` and `⌘+Click` work identically when Live Preview decorations are off.
 */
export function findSourceLinkAtCoords(
  view: EditorView,
  x: number,
  y: number,
  fromPath?: string,
): EditorLinkHit | null {
  let pos: number | null;
  try {
    pos = view.posAtCoords({ x, y });
  } catch {
    return null;
  }
  if (pos === null) return null;
  const hit = findEditorLinkAtPos(view, pos, fromPath);
  if (!hit) return null;
  if (hit.rect && (hit.rect.width > 0 || hit.rect.height > 0)) {
    const pad = 4;
    if (
      x < hit.rect.left - pad ||
      x > hit.rect.right + pad ||
      y < hit.rect.top - pad ||
      y > hit.rect.bottom + pad
    ) {
      return null;
    }
  }
  return hit;
}
