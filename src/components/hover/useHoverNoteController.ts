import { EditorView } from '@codemirror/view';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { VaultFile } from '../../lib/api';
import { resolveHeadingWikilink } from '../../lib/headingLinks';
import { findEditorLinkAtPos, findSourceLinkAtCoords } from '../editor/editorSync';

export const HOVER_INTENT_DELAY_MS = 190;
export const HOVER_CLOSE_GRACE_MS = 240;

export interface HoverAnchorRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface HoverReturnFocus {
  element: HTMLElement | null;
  cmView?: EditorView | null;
  selection?: { anchor: number; head: number };
}

export interface HoverPopoverEntry {
  id: number;
  depth: 1 | 2;
  path: string;
  fileKind: 'note' | 'image';
  rawTarget: string;
  heading?: string;
  blockId?: string;
  jumpToken: number;
  anchorRect: HoverAnchorRect;
  placementHint: 'below' | 'side-right' | 'side-left';
  pinned: boolean;
  autoFocus: boolean;
  returnFocus: HoverReturnFocus;
  anchorElement: Element | null;
  /** True for Source-mode CodeMirror hits where anchor hit-testing must use `anchorRect` instead of `.cm-editor.contains()`. */
  anchorHitByRect?: boolean;
}

export interface PopoverFlushHandle {
  flushAndCheck: () => Promise<boolean>;
  isDirtyOrFailed: () => boolean;
  getElement: () => HTMLElement | null;
}

export interface HoverNoteControllerOptions {
  enabled: boolean;
  vaultRoot?: string;
  files: readonly VaultFile[];
  frontNote?: string;
  resolveVaultLink: (target: string, fromPath: string) => VaultFile | undefined;
}

export interface HoverNoteController {
  stack: readonly HoverPopoverEntry[];
  pinPopover: (id: number) => void;
  registerHandle: (id: number, handle: PopoverFlushHandle | null) => void;
  notifyPopoverMouseEnter: () => void;
  notifyPopoverMouseLeave: () => void;
  closeTopmost: (restoreFocus?: boolean) => Promise<boolean>;
  closeAll: (options?: { skipId?: number; restoreFocus?: boolean }) => Promise<boolean>;
  openFromKeyboard: () => boolean;
}

interface ResolvedCandidate {
  path: string;
  fileKind: 'note' | 'image';
  rawTarget: string;
  heading?: string;
  blockId?: string;
  anchorRect: HoverAnchorRect;
  placementHint: 'below' | 'side-right' | 'side-left';
  sourceDepth: 0 | 1 | 2;
  anchorElement: Element | null;
  anchorHitByRect?: boolean;
}

function normPath(path: string): string {
  return path.normalize('NFC').toLowerCase();
}

function snapshotRect(rect: DOMRect | HoverAnchorRect): HoverAnchorRect {
  return {
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
  };
}

function captureReturnFocus(): HoverReturnFocus {
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  if (!active) return { element: null };
  const cmEditor = active.closest<HTMLElement>('.cm-editor');
  const cmView = cmEditor ? EditorView.findFromDOM(cmEditor) : null;
  if (cmView) {
    const { anchor, head } = cmView.state.selection.main;
    return { element: active, cmView, selection: { anchor, head } };
  }
  return { element: active };
}

function restoreReturnFocus(target: HoverReturnFocus | undefined): void {
  if (!target) return;
  queueMicrotask(() => {
    if (target.cmView && target.cmView.dom.isConnected) {
      const len = target.cmView.state.doc.length;
      if (target.selection) {
        target.cmView.dispatch({
          selection: {
            anchor: Math.max(0, Math.min(target.selection.anchor, len)),
            head: Math.max(0, Math.min(target.selection.head, len)),
          },
        });
      }
      target.cmView.contentDOM.focus({ preventScroll: true });
      return;
    }
    if (target.element && target.element.isConnected) {
      target.element.focus({ preventScroll: true });
    }
  });
}

function isModalBlocking(): boolean {
  return document.querySelector('[aria-modal="true"], [data-recording-shortcut="true"]') !== null;
}

function fromPathForElement(el: Element, frontNote?: string): string {
  const host = el.closest<HTMLElement>('[data-from-path], [data-path], [data-note]');
  if (host) {
    return host.dataset.fromPath ?? host.dataset.path ?? host.dataset.note ?? frontNote ?? '';
  }
  return frontNote ?? '';
}

function sourceDepthForElement(el: Element): 0 | 1 | 2 {
  const pop = el.closest<HTMLElement>('[data-hover-popover-depth]');
  const depth = Number(pop?.dataset.hoverPopoverDepth);
  if (depth === 1) return 1;
  if (depth === 2) return 2;
  return 0;
}

function placementHintForElement(el: Element): 'below' | 'side-right' | 'side-left' {
  if (el.closest('.sidebar')) return 'side-right';
  if (el.closest('.right-sidebar')) return 'side-left';
  return 'below';
}

function adjustRailRect(el: Element, rect: HoverAnchorRect, hint: 'below' | 'side-right' | 'side-left'): HoverAnchorRect {
  if (hint === 'side-right') {
    const rail = el.closest<HTMLElement>('.sidebar');
    if (rail) {
      const railRect = rail.getBoundingClientRect();
      if (railRect.width > 0) return { ...rect, right: Math.max(rect.right, railRect.right) };
    }
  } else if (hint === 'side-left') {
    const rail = el.closest<HTMLElement>('.right-sidebar');
    if (rail) {
      const railRect = rail.getBoundingClientRect();
      if (railRect.width > 0) return { ...rect, left: Math.min(rect.left, railRect.left) };
    }
  }
  return rect;
}

function isPointInRect(x: number, y: number, rect: HoverAnchorRect, pad: number): boolean {
  if (rect.width <= 0 && rect.height <= 0) return false;
  return x >= rect.left - pad && x <= rect.right + pad && y >= rect.top - pad && y <= rect.bottom + pad;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * Safe pointer corridor hull between an anchor rect (e.g. a sidebar row or inline link) and its
 * open floating popover, preventing premature unpinned dismissal while gliding across the rail gap.
 */
function isPointInCorridor(x: number, y: number, anchor: HoverAnchorRect, pop: HoverAnchorRect): boolean {
  if ((anchor.width <= 0 && anchor.height <= 0) || (pop.width <= 0 && pop.height <= 0)) return false;
  const pad = 12;
  if (pop.left >= anchor.right - pad) {
    if (x < anchor.left - pad || x > pop.right + pad) return false;
    const t = clamp01((x - anchor.left) / Math.max(1, pop.left - anchor.left));
    const minY = anchor.top + (pop.top - anchor.top) * t - pad;
    const maxY = anchor.bottom + (pop.bottom - anchor.bottom) * t + pad;
    return y >= minY && y <= maxY;
  }
  if (pop.right <= anchor.left + pad) {
    if (x < pop.left - pad || x > anchor.right + pad) return false;
    const t = clamp01((anchor.right - x) / Math.max(1, anchor.right - pop.right));
    const minY = anchor.top + (pop.top - anchor.top) * t - pad;
    const maxY = anchor.bottom + (pop.bottom - anchor.bottom) * t + pad;
    return y >= minY && y <= maxY;
  }
  if (pop.top >= anchor.bottom - pad) {
    if (y < anchor.top - pad || y > pop.bottom + pad) return false;
    const t = clamp01((y - anchor.top) / Math.max(1, pop.top - anchor.top));
    const minX = anchor.left + (pop.left - anchor.left) * t - pad;
    const maxX = anchor.right + (pop.right - anchor.right) * t + pad;
    return x >= minX && x <= maxX;
  }
  if (pop.bottom <= anchor.top + pad) {
    if (y < pop.top - pad || y > anchor.bottom + pad) return false;
    const t = clamp01((anchor.bottom - y) / Math.max(1, anchor.bottom - pop.bottom));
    const minX = anchor.left + (pop.left - anchor.left) * t - pad;
    const maxX = anchor.right + (pop.right - anchor.right) * t + pad;
    return x >= minX && x <= maxX;
  }
  return false;
}

function isInsidePopoverOrTooltip(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return (
    target.closest('[data-hover-popover-depth], .cm-tooltip, [data-testid="editor-context-menu"], .editor-context-menu') !== null
  );
}

/**
 * Single workspace-level event delegation controller for `⌘+Hover` and `⌥⌘P` floating note popovers.
 * Manages the 190ms stationary intent delay, native `title` suppression while `⌘` is held,
 * 240ms unpinned grace close, max depth 2 stacking with cycle guard, and LIFO `Escape` dismissal.
 */
export function useHoverNoteController({
  enabled,
  vaultRoot,
  files,
  frontNote,
  resolveVaultLink,
}: HoverNoteControllerOptions): HoverNoteController {
  const [stackState, setStackState] = useState<{ root: string | undefined; entries: HoverPopoverEntry[] }>({
    root: vaultRoot,
    entries: [],
  });
  const [sessionGate, setSessionGate] = useState<{ enabled: boolean; root: string | undefined }>({
    enabled,
    root: vaultRoot,
  });
  if (sessionGate.enabled !== enabled || sessionGate.root !== vaultRoot) {
    setSessionGate({ enabled, root: vaultRoot });
    if (!enabled || sessionGate.root !== vaultRoot) {
      if (stackState.entries.length > 0 || stackState.root !== vaultRoot) {
        setStackState({ root: vaultRoot, entries: [] });
      }
    }
  }
  const handlesRef = useRef<Map<number, PopoverFlushHandle>>(new Map());
  const pinnedIdsRef = useRef<Set<number>>(new Set());
  const opGenRef = useRef(0);
  const nextIdRef = useRef(1);
  const jumpTokenRef = useRef(1);
  const armTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const armedKeyRef = useRef<string | undefined>(undefined);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const metaHeldRef = useRef(false);
  const lastPointerRef = useRef<{ x: number; y: number; target: Element | null } | null>(null);
  const stashedTitlesRef = useRef<Map<HTMLElement, string>>(new Map());

  const livePathSet = useMemo(() => new Set(files.map((file) => normPath(file.path))), [files]);
  const stack = useMemo<HoverPopoverEntry[]>(() => {
    if (!enabled || stackState.root !== vaultRoot) return [];
    return stackState.entries.filter((entry) => entry.pinned || livePathSet.has(normPath(entry.path)));
  }, [enabled, livePathSet, stackState, vaultRoot]);

  const setStack = useCallback(
    (updater: HoverPopoverEntry[] | ((prev: HoverPopoverEntry[]) => HoverPopoverEntry[])) => {
      setStackState((prev) => {
        const base = prev.root === vaultRoot ? prev.entries : [];
        const next = typeof updater === 'function' ? updater(base) : updater;
        const livePinned = new Set<number>();
        for (const entry of next) {
          if (entry.pinned) livePinned.add(entry.id);
        }
        pinnedIdsRef.current = livePinned;
        return { root: vaultRoot, entries: next };
      });
    },
    [vaultRoot],
  );

  const stackRef = useRef<HoverPopoverEntry[]>(stack);
  useEffect(() => {
    stackRef.current = stack;
  }, [stack]);

  const latestRef = useRef({ enabled, vaultRoot, files, frontNote, resolveVaultLink });
  useEffect(() => {
    latestRef.current = { enabled, vaultRoot, files, frontNote, resolveVaultLink };
  }, [enabled, vaultRoot, files, frontNote, resolveVaultLink]);

  const cancelArm = useCallback(() => {
    if (armTimerRef.current !== undefined) {
      clearTimeout(armTimerRef.current);
      armTimerRef.current = undefined;
    }
    armedKeyRef.current = undefined;
  }, []);

  const cancelCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== undefined) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = undefined;
    }
  }, []);

  const stashTitle = useCallback((el: Element | null) => {
    if (!(el instanceof HTMLElement)) return;
    const current = el.getAttribute('title');
    if (current !== null) {
      if (!stashedTitlesRef.current.has(el)) stashedTitlesRef.current.set(el, current);
      el.removeAttribute('title');
    }
  }, []);

  const restoreAllTitles = useCallback(() => {
    for (const [el, title] of stashedTitlesRef.current) {
      if (el.isConnected && !el.hasAttribute('title')) {
        el.setAttribute('title', title);
      }
    }
    stashedTitlesRef.current.clear();
  }, []);

  const registerHandle = useCallback((id: number, handle: PopoverFlushHandle | null) => {
    if (handle) handlesRef.current.set(id, handle);
    else handlesRef.current.delete(id);
  }, []);

  const pinPopover = useCallback((id: number) => {
    cancelCloseTimer();
    const cur = stackRef.current;
    const curIdx = cur.findIndex((entry) => entry.id === id);
    if (curIdx >= 0) {
      for (let i = 0; i <= curIdx; i += 1) {
        pinnedIdsRef.current.add(cur[i]!.id);
      }
    } else {
      pinnedIdsRef.current.add(id);
    }
    setStack((prev) => {
      const idx = prev.findIndex((entry) => entry.id === id);
      if (idx < 0) return prev;
      let changed = false;
      const next = prev.map((entry, i) => {
        if (i <= idx && !entry.pinned) {
          changed = true;
          return { ...entry, pinned: true };
        }
        return entry;
      });
      return changed ? next : prev;
    });
  }, [cancelCloseTimer, setStack]);

  const flushEntry = useCallback(async (id: number): Promise<boolean> => {
    const handle = handlesRef.current.get(id);
    if (!handle) return true;
    return handle.flushAndCheck();
  }, []);

  const closeById = useCallback(async (
    id: number,
    restoreFocus = false,
    options?: { onlyIfUnpinned?: boolean },
  ): Promise<boolean> => {
    const entry = stackRef.current.find((item) => item.id === id);
    if (!entry) return true;
    if (options?.onlyIfUnpinned && (entry.pinned || pinnedIdsRef.current.has(id))) return false;
    if (!options?.onlyIfUnpinned) opGenRef.current += 1;
    const expectedRoot = latestRef.current.vaultRoot;
    const ok = await flushEntry(id);
    if (!ok) {
      // Keep the popover pinned open with its inline error banner so unsaved text is never lost.
      pinPopover(id);
      return false;
    }
    if (options?.onlyIfUnpinned && pinnedIdsRef.current.has(id)) return false;
    setStack((prev) => {
      const current = prev.find((item) => item.id === id);
      if (!current) return prev;
      if (options?.onlyIfUnpinned && current.pinned) return prev;
      return prev.filter((item) => item.id !== id);
    });
    if (restoreFocus && latestRef.current.vaultRoot === expectedRoot) restoreReturnFocus(entry.returnFocus);
    return true;
  }, [flushEntry, pinPopover, setStack]);

  const closeTopmost = useCallback(async (restoreFocus = true): Promise<boolean> => {
    opGenRef.current += 1;
    cancelArm();
    cancelCloseTimer();
    const current = stackRef.current;
    const top = current[current.length - 1];
    if (!top) return true;
    return closeById(top.id, restoreFocus);
  }, [cancelArm, cancelCloseTimer, closeById]);

  const closeAll = useCallback(async (options?: { skipId?: number; restoreFocus?: boolean }): Promise<boolean> => {
    opGenRef.current += 1;
    cancelArm();
    cancelCloseTimer();
    const current = [...stackRef.current].reverse();
    let allClosed = true;
    for (const entry of current) {
      if (options?.skipId !== undefined && entry.id === options.skipId) {
        setStack((prev) => prev.filter((item) => item.id !== entry.id));
        continue;
      }
      const ok = await closeById(entry.id, false);
      if (!ok) allClosed = false;
    }
    if (allClosed && options?.restoreFocus && current.length > 0) {
      restoreReturnFocus(current[current.length - 1]?.returnFocus);
    }
    return allClosed;
  }, [cancelArm, cancelCloseTimer, closeById, setStack]);

  const scheduleUnpinnedClose = useCallback(() => {
    cancelCloseTimer();
    const hasUnpinned = stackRef.current.some((entry) => !entry.pinned && !pinnedIdsRef.current.has(entry.id));
    if (!hasUnpinned) return;
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = undefined;
      void (async () => {
        const current = [...stackRef.current].reverse();
        for (const entry of current) {
          if (entry.pinned || pinnedIdsRef.current.has(entry.id)) break;
          const ok = await closeById(entry.id, false, { onlyIfUnpinned: true });
          if (!ok) break;
        }
      })();
    }, HOVER_CLOSE_GRACE_MS);
  }, [cancelCloseTimer, closeById]);

  const resolveCandidate = useCallback((
    target: Element | null,
    clientX: number,
    clientY: number,
  ): ResolvedCandidate | null => {
    const { enabled: active, frontNote: activeNote, resolveVaultLink: resolveLink } = latestRef.current;
    if (!active || !target || isModalBlocking()) return null;
    if (target.closest('[data-suppress-hover="true"], [data-nav-tag]')) return null;

    const sourceDepth = sourceDepthForElement(target);
    const linkEl = target.closest<HTMLElement>('[data-wikilink], [data-hover-note]');
    let rawTarget: string | undefined;
    let fromPath = '';
    let anchorRect: HoverAnchorRect | undefined;
    let placementHint: 'below' | 'side-right' | 'side-left' = 'below';
    let anchorElement: Element | null = null;
    let anchorHitByRect = false;

    if (linkEl) {
      anchorElement = linkEl;
      placementHint = placementHintForElement(linkEl);
      if (linkEl.dataset.hoverNote) {
        rawTarget = `/${linkEl.dataset.hoverNote}`;
        fromPath = '';
      } else if (linkEl.dataset.wikilink) {
        rawTarget = linkEl.dataset.wikilink;
        fromPath = fromPathForElement(linkEl, activeNote);
      }
      anchorRect = adjustRailRect(linkEl, snapshotRect(linkEl.getBoundingClientRect()), placementHint);
    } else {
      // Source-mode CodeMirror hit-testing when Live Preview `[data-wikilink]` spans are absent.
      const cmEditor = target.closest<HTMLElement>('.cm-editor');
      if (cmEditor) {
        const view = EditorView.findFromDOM(cmEditor);
        fromPath = fromPathForElement(cmEditor, activeNote);
        const hit = view ? findSourceLinkAtCoords(view, clientX, clientY, fromPath) : null;
        if (hit) {
          rawTarget = hit.target;
          anchorRect = snapshotRect(hit.rect ?? cmEditor.getBoundingClientRect());
          placementHint = 'below';
          anchorElement = null;
          anchorHitByRect = true;
        }
      }
    }

    if (!rawTarget || !anchorRect) return null;
    const resolved = resolveHeadingWikilink(rawTarget, resolveLink, fromPath);
    const file = resolved.file;
    // Never auto-create missing notes on hover; skip bases and binary non-image attachments.
    if (!file || (file.kind !== 'note' && file.kind !== 'image')) return null;

    return {
      path: file.path,
      fileKind: file.kind,
      rawTarget,
      heading: resolved.heading,
      blockId: resolved.blockId,
      anchorRect,
      placementHint,
      sourceDepth,
      anchorElement,
      anchorHitByRect,
    };
  }, []);

  const openCandidate = useCallback(async (
    candidate: ResolvedCandidate,
    options: { pinned: boolean; autoFocus: boolean; returnFocus: HoverReturnFocus },
  ): Promise<boolean> => {
    cancelCloseTimer();
    const gen = ++opGenRef.current;
    const expectedRoot = latestRef.current.vaultRoot;
    const current = stackRef.current;

    // Cycle guard: if the target note is already open in the stack, jump/scroll in place instead of duplicating.
    const existing = current.find((entry) => normPath(entry.path) === normPath(candidate.path));
    if (existing && (candidate.sourceDepth >= 1 || existing.depth === 1)) {
      if (candidate.heading || candidate.blockId || options.pinned) {
        if (options.pinned) pinnedIdsRef.current.add(existing.id);
        jumpTokenRef.current += 1;
        const nextToken = jumpTokenRef.current;
        setStack((prev) =>
          prev.map((entry) =>
            entry.id === existing.id
              ? {
                  ...entry,
                  heading: candidate.heading ?? entry.heading,
                  blockId: candidate.blockId ?? entry.blockId,
                  jumpToken: candidate.heading || candidate.blockId ? nextToken : entry.jumpToken,
                  pinned: entry.pinned || options.pinned,
                }
              : entry,
          ),
        );
      }
      return true;
    }

    const targetDepth: 1 | 2 = candidate.sourceDepth === 0 ? 1 : 2;

    if (targetDepth === 1) {
      // Replacing L1 flushes L2 then L1 first; abort cleanly if an open editor has an unresolved save error.
      const reversed = [...current].reverse();
      for (const item of reversed) {
        const ok = await flushEntry(item.id);
        if (!ok) {
          pinPopover(item.id);
          return false;
        }
        if (
          gen !== opGenRef.current
          || !latestRef.current.enabled
          || latestRef.current.vaultRoot !== expectedRoot
        ) {
          return false;
        }
      }
      const id = nextIdRef.current++;
      jumpTokenRef.current += 1;
      const entry: HoverPopoverEntry = {
        id,
        depth: 1,
        path: candidate.path,
        fileKind: candidate.fileKind,
        rawTarget: candidate.rawTarget,
        heading: candidate.heading,
        blockId: candidate.blockId,
        jumpToken: jumpTokenRef.current,
        anchorRect: candidate.anchorRect,
        placementHint: candidate.placementHint,
        pinned: options.pinned,
        autoFocus: options.autoFocus,
        returnFocus: options.returnFocus,
        anchorElement: candidate.anchorElement,
        anchorHitByRect: candidate.anchorHitByRect,
      };
      if (options.pinned) pinnedIdsRef.current.add(id);
      setStack([entry]);
      return true;
    }

    // Depth 2: flush any existing L2 before replacing it in place (max depth = 2).
    const existingL2 = current.find((item) => item.depth === 2);
    if (existingL2) {
      const ok = await flushEntry(existingL2.id);
      if (!ok) {
        pinPopover(existingL2.id);
        return false;
      }
      if (
        gen !== opGenRef.current
        || !latestRef.current.enabled
        || latestRef.current.vaultRoot !== expectedRoot
      ) {
        return false;
      }
    }
    const id = nextIdRef.current++;
    jumpTokenRef.current += 1;
    const entry: HoverPopoverEntry = {
      id,
      depth: 2,
      path: candidate.path,
      fileKind: candidate.fileKind,
      rawTarget: candidate.rawTarget,
      heading: candidate.heading,
      blockId: candidate.blockId,
      jumpToken: jumpTokenRef.current,
      anchorRect: candidate.anchorRect,
      placementHint: candidate.placementHint,
      pinned: options.pinned,
      autoFocus: options.autoFocus,
      returnFocus: options.returnFocus,
      anchorElement: candidate.anchorElement,
      anchorHitByRect: candidate.anchorHitByRect,
    };
    if (options.pinned) pinnedIdsRef.current.add(id);
    setStack((prev) => {
      const l1 = prev.find((item) => item.depth === 1);
      return l1 ? [l1, entry] : [{ ...entry, depth: 1 }];
    });
    return true;
  }, [cancelCloseTimer, flushEntry, pinPopover, setStack]);

  const armCandidate = useCallback((candidate: ResolvedCandidate) => {
    const key = `${candidate.sourceDepth}:${normPath(candidate.path)}:${candidate.heading ?? ''}:${candidate.blockId ?? ''}`;
    const targetDepth: 1 | 2 = candidate.sourceDepth === 0 ? 1 : 2;
    const sameAlreadyOpen = stackRef.current.find(
      (entry) =>
        entry.depth === targetDepth &&
        normPath(entry.path) === normPath(candidate.path) &&
        (entry.heading ?? '') === (candidate.heading ?? '') &&
        (entry.blockId ?? '') === (candidate.blockId ?? ''),
    );
    if (sameAlreadyOpen) {
      cancelArm();
      cancelCloseTimer();
      return;
    }
    if (armedKeyRef.current === key) return;
    cancelArm();
    armedKeyRef.current = key;
    const returnFocus = captureReturnFocus();
    armTimerRef.current = setTimeout(() => {
      armTimerRef.current = undefined;
      armedKeyRef.current = undefined;
      if (!metaHeldRef.current || !latestRef.current.enabled || isModalBlocking()) return;
      void openCandidate(candidate, { pinned: false, autoFocus: false, returnFocus });
    }, HOVER_INTENT_DELAY_MS);
  }, [cancelArm, cancelCloseTimer, openCandidate]);

  const openFromKeyboard = useCallback((): boolean => {
    const { enabled: active, frontNote: activeNote, resolveVaultLink: resolveLink } = latestRef.current;
    if (!active || isModalBlocking()) return false;
    const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!activeEl || activeEl.closest('[data-suppress-hover="true"], [data-nav-tag]')) return false;

    const returnFocus = captureReturnFocus();
    const sourceDepth = sourceDepthForElement(activeEl);
    let rawTarget: string | undefined;
    let fromPath = '';
    let anchorRect: HoverAnchorRect | undefined;
    let placementHint: 'below' | 'side-right' | 'side-left' = 'below';
    let anchorElement: Element | null = activeEl;
    let anchorHitByRect = false;

    const cmEditor = activeEl.closest<HTMLElement>('.cm-editor');
    const cmView = cmEditor ? EditorView.findFromDOM(cmEditor) : null;
    if (cmView && cmEditor) {
      fromPath = fromPathForElement(cmEditor, activeNote);
      const hit = findEditorLinkAtPos(cmView, cmView.state.selection.main.head, fromPath);
      if (hit) {
        rawTarget = hit.target;
        anchorRect = snapshotRect(hit.rect ?? cmEditor.getBoundingClientRect());
        placementHint = 'below';
        anchorElement = null;
        anchorHitByRect = true;
      }
    }
    if (!rawTarget) {
      const linkEl = activeEl.closest<HTMLElement>('[data-wikilink], [data-hover-note]');
      if (linkEl) {
        anchorElement = linkEl;
        placementHint = placementHintForElement(linkEl);
        if (linkEl.dataset.hoverNote) {
          rawTarget = `/${linkEl.dataset.hoverNote}`;
          fromPath = '';
        } else if (linkEl.dataset.wikilink) {
          rawTarget = linkEl.dataset.wikilink;
          fromPath = fromPathForElement(linkEl, activeNote);
        }
        anchorRect = adjustRailRect(linkEl, snapshotRect(linkEl.getBoundingClientRect()), placementHint);
      }
    }

    if (!rawTarget || !anchorRect) return false;
    const resolved = resolveHeadingWikilink(rawTarget, resolveLink, fromPath);
    const file = resolved.file;
    if (!file || (file.kind !== 'note' && file.kind !== 'image')) return false;

    cancelArm();
    void openCandidate(
      {
        path: file.path,
        fileKind: file.kind,
        rawTarget,
        heading: resolved.heading,
        blockId: resolved.blockId,
        anchorRect,
        placementHint,
        sourceDepth,
        anchorElement,
        anchorHitByRect,
      },
      { pinned: true, autoFocus: true, returnFocus },
    );
    return true;
  }, [cancelArm, openCandidate]);

  // Cancel pending timers, invalidate in-flight async flushes, restore stashed titles, and clear
  // ref trackers whenever disabled or vault changes (stack entries are cleared via sessionGate above).
  useEffect(() => {
    opGenRef.current += 1;
    cancelArm();
    cancelCloseTimer();
    restoreAllTitles();
    lastPointerRef.current = null;
    if (!enabled) pinnedIdsRef.current.clear();
  }, [enabled, vaultRoot, cancelArm, cancelCloseTimer, restoreAllTitles]);

  // Prune clean pinned popovers whose backing note disappeared externally while enabled.
  useEffect(() => {
    if (!enabled) return;
    const hasMissingCleanPinned = stackRef.current.some(
      (entry) =>
        entry.pinned
        && !livePathSet.has(normPath(entry.path))
        && !handlesRef.current.get(entry.id)?.isDirtyOrFailed(),
    );
    if (!hasMissingCleanPinned) return;
    queueMicrotask(() => {
      setStack((prev) =>
        prev.filter(
          (entry) =>
            livePathSet.has(normPath(entry.path))
            || (entry.pinned && Boolean(handlesRef.current.get(entry.id)?.isDirtyOrFailed())),
        ),
      );
    });
  }, [enabled, livePathSet, setStack]);

  // Global event delegation: pointermove, mousedown/pointerdown, wheel, Meta keydown/keyup, Escape, blur.
  useEffect(() => {
    if (!enabled) return;

    const isOverOpenPopoverOrAnchor = (target: Element | null, x: number, y: number): boolean => {
      if (!target) return false;
      if (isInsidePopoverOrTooltip(target)) return true;
      for (const entry of stackRef.current) {
        if (entry.anchorHitByRect) {
          if (isPointInRect(x, y, entry.anchorRect, 6)) return true;
        } else if (entry.anchorElement && entry.anchorElement.isConnected && entry.anchorElement.contains(target)) {
          return true;
        }
        const popEl = handlesRef.current.get(entry.id)?.getElement();
        if (popEl) {
          const r = snapshotRect(popEl.getBoundingClientRect());
          if (isPointInRect(x, y, r, 10)) return true;
          if (isPointInCorridor(x, y, entry.anchorRect, r)) return true;
        }
      }
      return false;
    };

    const onMouseMove = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      lastPointerRef.current = { x: event.clientX, y: event.clientY, target };
      metaHeldRef.current = event.metaKey;

      if (event.metaKey) {
        const candidate = resolveCandidate(target, event.clientX, event.clientY);
        if (candidate) {
          stashTitle(candidate.anchorElement);
          armCandidate(candidate);
          return;
        }
        cancelArm();
      } else {
        cancelArm();
      }

      if (stackRef.current.some((entry) => !entry.pinned)) {
        if (isOverOpenPopoverOrAnchor(target, event.clientX, event.clientY)) {
          cancelCloseTimer();
        } else {
          scheduleUnpinnedClose();
        }
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Meta') {
        metaHeldRef.current = true;
        if (!event.repeat && lastPointerRef.current) {
          const { x, y, target } = lastPointerRef.current;
          const liveTarget = typeof document.elementFromPoint === 'function'
            ? document.elementFromPoint(x, y)
            : target;
          if (liveTarget?.isConnected) {
            const candidate = resolveCandidate(liveTarget, x, y);
            if (candidate) {
              stashTitle(candidate.anchorElement);
              armCandidate(candidate);
            }
          }
        }
        return;
      }

      if (event.key === 'Escape') {
        if (event.defaultPrevented || !stackRef.current.length) return;
        // Let CodeMirror autocomplete or EditorContextMenu consume Escape first.
        if (document.querySelector('.cm-tooltip-autocomplete, [data-testid="editor-context-menu"]')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        void closeTopmost(true);
        return;
      }

      // Any non-modifier keydown cancels a pending un-opened hover arm cleanly.
      if (!['Shift', 'Control', 'Alt'].includes(event.key)) {
        cancelArm();
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Meta') {
        metaHeldRef.current = false;
        cancelArm();
        restoreAllTitles();
      }
    };

    const onMouseDown = (event: MouseEvent) => {
      cancelArm();
      if (!stackRef.current.length) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (target.closest('.cm-tooltip, [data-testid="editor-context-menu"], .editor-context-menu')) return;

      const clickedDepth = sourceDepthForElement(target);
      if (clickedDepth === 2) return;
      if (clickedDepth === 1) {
        // Clicking inside L1 while L2 is open flushes & closes L2 while keeping L1 active.
        const l2 = stackRef.current.find((entry) => entry.depth === 2);
        if (l2) void closeById(l2.id, false);
        return;
      }
      // Clicked outside all open popovers -> flush & dismiss LIFO.
      void closeAll({ restoreFocus: false });
    };

    const onWheel = (event: WheelEvent) => {
      cancelArm();
      lastPointerRef.current = null;
      const target = event.target instanceof Element ? event.target : null;
      if (target && target.closest('[data-hover-popover-depth]')) return;
      if (stackRef.current.some((entry) => !entry.pinned)) {
        scheduleUnpinnedClose();
      }
    };

    const onDocumentMouseLeave = () => {
      lastPointerRef.current = null;
      cancelArm();
      if (stackRef.current.some((entry) => !entry.pinned)) {
        scheduleUnpinnedClose();
      }
    };

    const onWindowBlur = () => {
      metaHeldRef.current = false;
      lastPointerRef.current = null;
      cancelArm();
      restoreAllTitles();
    };

    window.addEventListener('mousemove', onMouseMove, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('wheel', onWheel, { passive: true, capture: true });
    document.addEventListener('mouseleave', onDocumentMouseLeave);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('mousemove', onMouseMove, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('wheel', onWheel, true);
      document.removeEventListener('mouseleave', onDocumentMouseLeave);
      window.removeEventListener('blur', onWindowBlur);
      cancelArm();
      cancelCloseTimer();
      restoreAllTitles();
    };
  }, [
    enabled,
    armCandidate,
    cancelArm,
    cancelCloseTimer,
    closeAll,
    closeById,
    closeTopmost,
    resolveCandidate,
    restoreAllTitles,
    scheduleUnpinnedClose,
    stashTitle,
  ]);

  return {
    stack,
    pinPopover,
    registerHandle,
    notifyPopoverMouseEnter: cancelCloseTimer,
    notifyPopoverMouseLeave: scheduleUnpinnedClose,
    closeTopmost,
    closeAll,
    openFromKeyboard,
  };
}
