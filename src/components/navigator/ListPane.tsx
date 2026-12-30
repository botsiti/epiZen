import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { GROUP_HEADER_HEIGHT } from '../../lib/navigator/grouping';
import type { NavigatorDensity, NavigatorListRow } from '../../lib/navigator/types';
import {
  buildPrefixSums,
  computeVirtualRange,
  scrollIndexSafely,
  type PrefixLayout,
  type ScrollIntentQueue,
} from '../../lib/navigator/virtualWindow';
import { NoteCard } from './NoteCard';

export interface ListPaneProps {
  rows: readonly NavigatorListRow[];
  indexVersion: number;
  selectedPath?: string;
  focusedPath?: string;
  focusRequest?: { path: string; token: number };
  density: NavigatorDensity;
  showFolderInCard: boolean;
  todayIso: string;
  timeZone?: string;
  sortByCreated: boolean;
  canMove: boolean;
  filterQuery: string;
  onClearFilter: () => void;
  onEscalateFullSearch?: (query: string) => void;
  onToggleGroup: (groupKey: string) => void;
  onOpenPeriodicDay?: (dayIso: string) => void;
  onOpenNote: (path: string, newTab: boolean) => void;
  onNoteMenu: (path: string, x: number, y: number) => void;
  onDragStart?: (event: DragEvent<HTMLElement>, path: string) => void;
  onClickTag?: (tag: string) => void;
  selectedTags: ReadonlySet<string>;
  onShowTags: (tags: readonly string[], target: HTMLElement) => void;
  onFocusCard?: (path: string) => void;
  onPeekHoverStart?: (path: string, rect: DOMRect, metaKey: boolean) => void;
  onPeekHoverEnd?: (path: string) => void;
  listScrollRef?: RefObject<HTMLDivElement | null>;
  intentQueue?: ScrollIntentQueue;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>, layout: PrefixLayout) => void;
  onFocusPane?: () => void;
}

const SCROLL_IDLE_MS = 140;

export const ListPane = memo(function ListPane({
  rows,
  indexVersion,
  selectedPath,
  focusedPath,
  focusRequest,
  density,
  showFolderInCard,
  todayIso,
  timeZone,
  sortByCreated,
  canMove,
  filterQuery,
  onClearFilter,
  onEscalateFullSearch,
  onToggleGroup,
  onOpenPeriodicDay,
  onOpenNote,
  onNoteMenu,
  onDragStart,
  onClickTag,
  selectedTags,
  onShowTags,
  onFocusCard,
  onPeekHoverStart,
  onPeekHoverEnd,
  listScrollRef,
  intentQueue,
  onKeyDown,
  onFocusPane,
}: ListPaneProps) {
  const internalRef = useRef<HTMLDivElement>(null);
  const scrollRef = listScrollRef ?? internalRef;
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(640);
  const scrollIdleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const appliedFocusTokenRef = useRef(0);

  const layout = useMemo(() => buildPrefixSums(rows.map((r) => r.height)), [rows]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (el.clientHeight > 0) setViewportHeight(el.clientHeight);
    let raf = 0;
    const onScroll = () => {
      // Mutate DOM attribute directly on scroll host — zero React re-renders per scroll start/stop.
      if (el.dataset.suppressHover !== 'true') {
        el.dataset.suppressHover = 'true';
      }
      if (scrollIdleTimer.current !== null) clearTimeout(scrollIdleTimer.current);
      scrollIdleTimer.current = setTimeout(() => {
        scrollIdleTimer.current = null;
        delete el.dataset.suppressHover;
      }, SCROLL_IDLE_MS);
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setScrollTop(el.scrollTop);
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        if (el.clientHeight > 0) setViewportHeight(el.clientHeight);
      });
      ro.observe(el);
    }
    return () => {
      el.removeEventListener('scroll', onScroll);
      ro?.disconnect();
      if (raf) cancelAnimationFrame(raf);
      if (scrollIdleTimer.current !== null) clearTimeout(scrollIdleTimer.current);
      delete el.dataset.suppressHover;
    };
  }, [scrollRef]);

  // Clamp scrollTop whenever the list shrinks (e.g. 5,000 -> 0 -> 10 notes) so topSpacer never strands blank space.
  const maxScroll = Math.max(0, layout.totalHeight - viewportHeight);
  const effectiveScrollTop = Math.min(scrollTop, maxScroll);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && el.scrollTop > maxScroll) {
      el.scrollTop = maxScroll;
    }
    if (scrollTop <= maxScroll) return;
    const raf = requestAnimationFrame(() => {
      setScrollTop((prev) => (prev > maxScroll ? maxScroll : prev));
    });
    return () => cancelAnimationFrame(raf);
  }, [maxScroll, scrollTop, scrollRef]);

  // Drain version-gated scroll intents whenever the projected row list version advances.
  useEffect(() => {
    if (!intentQueue) return;
    const el = scrollRef.current;
    if (!el) return;
    const resolved = intentQueue.consume(indexVersion, (key) => rows.findIndex((r) => r.key === key));
    if (!resolved) return;
    const viewH = el.clientHeight > 0 ? el.clientHeight : viewportHeight;
    const nextTop = scrollIndexSafely(layout, resolved.index, el.scrollTop, viewH, GROUP_HEADER_HEIGHT, resolved.align);
    el.scrollTop = nextTop;
    setScrollTop(nextTop);
  }, [intentQueue, indexVersion, layout, rows, scrollRef, viewportHeight]);

  const range = useMemo(
    () => computeVirtualRange(layout, effectiveScrollTop, viewportHeight, 6),
    [layout, effectiveScrollTop, viewportHeight],
  );
  const visibleRows = useMemo(
    () => rows.slice(range.start, range.end),
    [rows, range.start, range.end],
  );

  // Retain keyboard focus across virtual window jumps once the target card DOM node mounts.
  useEffect(() => {
    if (!focusRequest || focusRequest.token <= appliedFocusTokenRef.current) return;
    const node = scrollRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(focusRequest.path)}"]`);
    if (node) {
      appliedFocusTokenRef.current = focusRequest.token;
      node.focus({ preventScroll: true });
    }
  }, [focusRequest, range, scrollRef]);

  const activeSelection = focusedPath ?? selectedPath;

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      onKeyDown?.(event, layout);
    },
    [onKeyDown, layout],
  );

  return (
    <div
      ref={scrollRef}
      className="nav-list-scroll"
      role="listbox"
      aria-label="Notes"
      data-scroll-root="true"
      data-testid="nav-list-pane"
      tabIndex={0}
      onFocusCapture={onFocusPane}
      onKeyDown={handleKeyDown}
    >
      {rows.length === 0 ? (
        <div className="nav-empty" data-testid="nav-list-empty">
          <p>{filterQuery.trim() ? 'No notes match this filter.' : 'No notes in this view.'}</p>
          {filterQuery.trim() && (
            <>
              <button type="button" className="nav-escalate-btn" onClick={onClearFilter}>
                Clear filter
              </button>
              {onEscalateFullSearch && (
                <button
                  type="button"
                  className="nav-escalate-btn"
                  onClick={() => onEscalateFullSearch(filterQuery.trim())}
                  data-testid="nav-escalate-search"
                >
                  Search full text
                </button>
              )}
            </>
          )}
        </div>
      ) : (
        <>
          {range.topSpacer > 0 && <div style={{ height: `${range.topSpacer}px` }} aria-hidden="true" />}

          {visibleRows.map((row) => {
            if (row.kind === 'header') {
              return (
                <div
                  key={row.key}
                  className="nav-group-header"
                  role="presentation"
                  data-testid={`nav-group-${row.key}`}
                >
                  <button
                    type="button"
                    className="nav-group-toggle"
                    aria-expanded={!row.collapsed}
                    onClick={() => onToggleGroup(row.key)}
                  >
                    <span className={row.collapsed ? 'chevron' : 'chevron is-open'} aria-hidden="true" />
                    <span className="nav-group-label">{row.label}</span>
                  </button>
                  {row.periodicDayIso && onOpenPeriodicDay && (
                    <button
                      type="button"
                      className="nav-group-day-link"
                      aria-label={`Open daily note for ${row.periodicDayIso}`}
                      title={`Open daily note for ${row.periodicDayIso}`}
                      onClick={() => onOpenPeriodicDay(row.periodicDayIso!)}
                      data-testid={`nav-group-day-${row.periodicDayIso}`}
                    >
                      Daily note
                    </button>
                  )}
                  <span className="nav-group-count">{row.count}</span>
                </div>
              );
            }

            return (
              <NoteCard
                key={row.key}
                item={row.item}
                height={row.height}
                selected={row.item.path === activeSelection}
                density={density}
                showFolder={showFolderInCard}
                todayIso={todayIso}
                timeZone={timeZone}
                sortByCreated={sortByCreated}
                canMove={canMove}
                onOpenNote={onOpenNote}
                onNoteMenu={onNoteMenu}
                onDragStart={onDragStart}
                onClickTag={onClickTag}
                selectedTags={selectedTags}
                onShowTags={onShowTags}
                onFocusCard={onFocusCard}
                onPeekHoverStart={onPeekHoverStart}
                onPeekHoverEnd={onPeekHoverEnd}
              />
            );
          })}

          {range.bottomSpacer > 0 && <div style={{ height: `${range.bottomSpacer}px` }} aria-hidden="true" />}

          {filterQuery.trim() && onEscalateFullSearch && (
            <div className="nav-list-foot-search">
              <button
                type="button"
                className="nav-escalate-btn"
                onClick={() => onEscalateFullSearch(filterQuery.trim())}
                data-testid="nav-escalate-search-foot"
              >
                Search full text
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
});
