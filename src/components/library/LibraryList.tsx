import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { formatDate } from '../../lib/dates';
import { kindSpec, type KindSpec, type ListColumn, type MediaEntry, type SortOrder } from '../../lib/library';
import { order } from '../periodic/effects';
import { VaultImage } from '../VaultImage';
import { KindMark } from './marks';
import { sortDirection, type SortDirection } from '../../lib/libraryViews';

interface Props {
  /** What is in view, sorted, filtered and searched already. */
  entries: MediaEntry[];
  /** The tab's kind; none on All, where each row says its kind. */
  spec?: KindSpec;
  sort: SortOrder;
  direction?: SortDirection;
  onSort: (sort: SortOrder) => void;
  /** The columns hidden from Properties. */
  hidden: readonly ListColumn[];
  onOpen: (path: string, newTab?: boolean) => void;
  /** How many rows rise into place as it opens: those on its first screen. */
  rising: number;
}

type Column = ListColumn | 'title';

interface ColumnSpec {
  column: Column;
  label: string;
  /** Its track in the rows' grid. */
  track: string;
  sort?: SortOrder;
  /** Below this width of list the column goes, the least needed first. */
  from?: number;
}

const VIRTUAL_THRESHOLD = 60;
const ROW_HEIGHT = 56;
const OVERSCAN = 10;

/** Quantizes list width to the 5 discrete column breakpoints so intermediate pixel resizes trigger 0 re-renders. */
function widthBucket(width: number): number {
  if (width < 600) return 0;
  if (width < 640) return 600;
  if (width < 760) return 640;
  if (width < 860) return 760;
  return 860;
}

/** A day as the list shows it: "27 Sep 2026". */
function day(date: string): string {
  const [year, month, dayOfMonth] = date.split('-').map(Number);
  return formatDate(new Date(year ?? 0, (month ?? 1) - 1, dayOfMonth ?? 1), 'D MMM YYYY');
}

/** The list's quantized width bucket, wide until observed. */
function useWidthBucket() {
  const ref = useRef<HTMLDivElement>(null);
  const [bucket, setBucket] = useState(Infinity);
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([seen]) => {
      if (!seen) return;
      const next = widthBucket(seen.contentRect.width);
      setBucket((prev) => (prev === next ? prev : next));
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return { ref, width: bucket };
}

const dash = <span className="faint">—</span>;

/**
 * The library as a virtualized list, after the table of Obsidian's bases.
 * Keeps DOM node count bounded to viewport + overscan for 600+ entries while preserving full ↑/↓/Home/End/PageUp/PageDown keyboard navigation.
 */
export function LibraryList({ entries, spec, sort, direction = sortDirection(sort), onSort, hidden, onOpen, rising }: Props) {
  const { ref, width } = useWidthBucket();
  const virtualized = entries.length > VIRTUAL_THRESHOLD;
  const [windowRange, setWindowRange] = useState<{ start: number; end: number }>({ start: 0, end: 40 });
  const pendingFocusIndex = useRef<number | undefined>(undefined);

  const recomputeWindow = useCallback(() => {
    const el = ref.current;
    if (!el || !virtualized) return;
    const scroller = el.closest('.main');
    const viewportHeight = scroller ? scroller.clientHeight || 800 : window.innerHeight || 800;
    const scrollerTop = scroller ? scroller.getBoundingClientRect().top : 0;
    const offsetTop = el.getBoundingClientRect().top - scrollerTop;
    const scrolledPast = Math.max(0, -offsetTop);
    const start = Math.max(0, Math.floor(scrolledPast / ROW_HEIGHT) - OVERSCAN);
    const visibleCount = Math.ceil(viewportHeight / ROW_HEIGHT) + OVERSCAN * 2;
    const end = Math.min(entries.length, start + Math.max(24, visibleCount));
    setWindowRange((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, [entries.length, ref, virtualized]);

  useEffect(() => {
    if (!virtualized) return;
    const el = ref.current;
    const scroller = el?.closest('.main') ?? window;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        recomputeWindow();
      });
    };
    const initial = requestAnimationFrame(recomputeWindow);
    scroller.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(initial);
      if (raf) cancelAnimationFrame(raf);
      scroller.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [virtualized, recomputeWindow, ref]);

  const start = virtualized ? Math.min(windowRange.start, Math.max(0, entries.length - 1)) : 0;
  const end = virtualized ? Math.min(entries.length, Math.max(start + 1, windowRange.end)) : entries.length;
  const topSpacer = virtualized ? start * ROW_HEIGHT : 0;
  const bottomSpacer = virtualized ? Math.max(0, (entries.length - end) * ROW_HEIGHT) : 0;

  useEffect(() => {
    const target = pendingFocusIndex.current;
    if (target === undefined) return;
    const button = ref.current?.querySelector<HTMLButtonElement>(`.row-open[data-index="${target}"]`);
    if (button) {
      pendingFocusIndex.current = undefined;
      button.focus();
    }
  }, [start, end, ref]);

  // In a narrow pane the rating is its number alone.
  const slim = width < 640;
  const columns = useMemo(() => {
    const all: ColumnSpec[] = [
      { column: 'cover', label: 'Cover', track: '44px' },
      { column: 'title', label: 'Title', track: 'minmax(0, 2.2fr)', sort: 'title' },
      { column: 'maker', label: spec?.makerLabel ?? 'By', track: 'minmax(0, 1.4fr)', sort: 'maker' },
      { column: 'year', label: 'Year', track: '48px', sort: 'year', from: 600 },
      ...(spec ? [] : [{ column: 'kind', label: 'Kind', track: '84px', from: 760 } satisfies ColumnSpec]),
      { column: 'genres', label: 'Genres', track: 'minmax(0, 1.5fr)', from: 860 },
      { column: 'rating', label: 'Rating', track: slim ? '48px' : '112px', sort: 'rating' },
      { column: 'date', label: spec?.dateLabel ?? 'Date', track: '96px', sort: 'recent' },
    ];
    return all.filter((column) => column.column === 'title' || (!hidden.includes(column.column) && width >= (column.from ?? 0)));
  }, [spec, slim, hidden, width]);
  // Use the same height in layout and spacer math so the visible window can't drift.
  const template = useMemo(() => ({
    '--list-columns': columns.map((column) => column.track).join(' '),
    '--library-row-height': `${ROW_HEIGHT}px`,
  }) as CSSProperties, [columns]);

  // ↑ and ↓ go from row to row, Home and End to the first and the last, Page Up and Down by ten.
  const move = (event: KeyboardEvent<HTMLButtonElement>, at: number) => {
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: entries.length - 1, PageDown: at + 10, PageUp: at - 10 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const clamped = Math.max(0, Math.min(entries.length - 1, to));
    const immediate = ref.current?.querySelector<HTMLButtonElement>(`.row-open[data-index="${clamped}"]`);
    if (immediate) {
      immediate.focus();
      return;
    }
    if (virtualized) {
      pendingFocusIndex.current = clamped;
      const nextStart = Math.max(0, clamped - OVERSCAN);
      const nextEnd = Math.min(entries.length, clamped + OVERSCAN + 20);
      setWindowRange({ start: nextStart, end: nextEnd });
      const scroller = ref.current?.closest('.main');
      if (scroller) scroller.scrollTop = Math.max(0, clamped * ROW_HEIGHT);
    }
  };

  const cell = (column: Column, entry: MediaEntry, kind: KindSpec, index: number): ReactNode => {
    switch (column) {
      case 'cover':
        return entry.cover ? (
          <VaultImage path={entry.cover} alt={entry.title} thumbWidth={128} className="row-cover-image" lazy />
        ) : (
          <span className="row-cover-blank" aria-hidden="true">
            {[...entry.title][0]}
          </span>
        );
      case 'title':
        // Enter or a click on it opens the page; the row takes the click.
        return (
          <button type="button" className="row-open" data-index={index} onKeyDown={(e) => move(e, index)} title={entry.title} data-testid="row-open">
            {entry.title}
          </button>
        );
      case 'maker':
        return entry.maker ?? dash;
      case 'year':
        return entry.year ?? dash;
      case 'kind':
        return (
          <>
            <KindMark kind={entry.kind} />
            {kind.one}
          </>
        );
      case 'genres':
        // The first genre whole, as a chip, and how many more.
        return entry.genres.length ? (
          <>
            <span className="row-genre">{entry.genres[0]}</span>
            {entry.genres.length > 1 && <span className="row-genre-more">+{entry.genres.length - 1}</span>}
          </>
        ) : (
          dash
        );
      case 'rating':
        return entry.rating === undefined ? (
          <span className="faint" aria-label="not rated">
            —
          </span>
        ) : (
          <>
            {!slim && (
              <span className="row-meter" aria-hidden="true">
                <span style={{ '--r': Math.max(0, Math.min(100, entry.rating)) / 100 } as CSSProperties} />
              </span>
            )}
            <span className="row-rating-number">{entry.rating}</span>
          </>
        );
      case 'date':
        return entry.date ? day(entry.date) : dash;
    }
  };

  const visible = entries.slice(start, end);

  return (
    <div ref={ref} className="library-list" style={template} role="table" aria-label={spec ? spec.tab : 'Library'} aria-rowcount={entries.length + 1} data-testid="library-list">
      <div role="rowgroup" className="library-list-head">
        <div role="row" className="library-list-row">
          {columns.map((column) => {
            const on = column.sort === sort;
            const ascending = (on ? direction : column.sort ? sortDirection(column.sort) : 'desc') === 'asc';
            return (
              <div
                key={column.column}
                role="columnheader"
                className={`list-head is-${column.column}${on ? ' is-on' : ''}`}
                aria-sort={on ? (ascending ? 'ascending' : 'descending') : undefined}
                aria-label={column.column === 'cover' ? column.label : undefined}
                data-testid="list-head"
                data-column={column.column}
              >
                {column.column === 'cover' ? null : column.sort ? (
                  <button type="button" className="list-sort" onClick={() => column.sort && onSort(column.sort)} data-testid="list-sort" data-sort={column.sort}>
                    {column.label}
                    <svg className={ascending ? 'list-arrow is-up' : 'list-arrow'} viewBox="0 0 10 10" aria-hidden="true">
                      <path d="M2.5 4l2.5 2.5L7.5 4" />
                    </svg>
                  </button>
                ) : (
                  column.label
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div role="rowgroup">
        {topSpacer > 0 && <div role="presentation" aria-hidden="true" style={{ height: topSpacer }} />}
        {visible.map((entry, offset) => {
          const i = start + offset;
          const kind = kindSpec(entry.kind);
          const style = { '--aspect': kind.aspect, ...(i < rising ? order(Math.min(i + 1, 16)) : {}) } as CSSProperties;
          return (
            <div
              key={entry.path}
              role="row"
              aria-rowindex={i + 2}
              className={i < rising ? 'library-list-row library-row rise' : 'library-list-row library-row'}
              style={style}
              onClick={(event) => (event.metaKey || event.ctrlKey) ? onOpen(entry.path, true) : onOpen(entry.path)}
              data-testid="library-row"
              data-path={entry.path}
              data-kind={entry.kind}
            >
              {columns.map(({ column }) => (
                <div key={column} role="cell" className={`row-${column}`} data-testid={`row-${column}`} title={column === 'genres' && entry.genres.length > 1 ? entry.genres.join(', ') : undefined}>
                  {cell(column, entry, kind, i)}
                </div>
              ))}
            </div>
          );
        })}
        {bottomSpacer > 0 && <div role="presentation" aria-hidden="true" style={{ height: bottomSpacer }} />}
      </div>
    </div>
  );
}
