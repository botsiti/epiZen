import { useEffect, useRef, useState } from 'react';
import { Item, Tool } from './menus';
import { kindSpec, LATEST, type KindSpec, type LibraryLayout, type ListColumn, type MediaKind, type SortOrder } from '../../lib/library';
import { LIST_PAGE_SIZE, type LibrarySort, type SortDirection } from '../../lib/libraryViews';
import { KindMark, ToolMark } from './marks';

interface Props {
  years: string[];
  selectedYears: string[];
  onYears: (years: string[]) => void;
  minimumRating?: number;
  ratingFilterPresent?: boolean;
  onMinimumRating: (rating?: number) => void;
  direction: SortDirection;
  onDirection: (direction: SortDirection) => void;
  secondary?: LibrarySort;
  onSecondary: (sort?: LibrarySort) => void;
  onCalendar: () => void;
  layout: LibraryLayout;
  onLayout: (layout: LibraryLayout) => void;
  /** "533 results", or "The latest 15 of 533". */
  count: string;
  /** The filters on, said in a few words. */
  summary?: string;
  /** The tab's kind; none on All, where the kinds can be filtered too. */
  spec?: KindSpec;
  kinds: [MediaKind, number][];
  onKinds: ReadonlySet<MediaKind>;
  onToggleKind: (kind: MediaKind) => void;
  genres: [string, number][];
  selectedGenres: readonly string[];
  onGenres: (genres: string[]) => void;
  onClear: () => void;
  sort: SortOrder;
  onSort: (sort: SortOrder) => void;
  hidden: readonly ListColumn[];
  onHidden: (hidden: ListColumn[]) => void;
  search: string;
  onSearch: (search: string) => void;
}

const SORTS: { sort: SortOrder; name?: string; hint: string }[] = [
  { sort: 'recent', name: 'Recent', hint: 'latest first' },
  { sort: 'rating', name: 'Rating', hint: 'best first' },
  { sort: 'title', name: 'Title', hint: 'A to Z' },
  { sort: 'maker', hint: 'A to Z' },
  { sort: 'year', name: 'Year', hint: 'newest first' },
];

/**
 * Above the covers or the list, after the toolbar of Obsidian's bases, in Epizen's look: Covers or
 * List and how many there are on the left; on the right Sort, Filter (the kinds on All, and the
 * genres), Properties (the list's columns) and Search. Covers share the sort and filter choices.
 */
export function LibraryToolbar(props: Props) {
  const { layout, onLayout, count, summary, spec, kinds, onKinds, onToggleKind, genres, selectedGenres, onGenres, onClear, sort, onSort, hidden, onHidden, search, onSearch } = props;
  const [searching, setSearching] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const list = layout === 'list';
  const filters = onKinds.size + selectedGenres.length + props.selectedYears.length + (props.ratingFilterPresent ? 1 : 0);
  const columns: { column: ListColumn; name: string }[] = [
    { column: 'cover', name: 'Cover' },
    { column: 'maker', name: spec?.makerLabel ?? 'By' },
    { column: 'year', name: 'Year' },
    ...(spec ? [] : [{ column: 'kind' as const, name: 'Kind' }]),
    { column: 'genres', name: 'Genres' },
    { column: 'rating', name: 'Rating' },
    { column: 'date', name: spec?.dateLabel ?? 'Date' },
  ];
  const names: Record<LibraryLayout, string> = { covers: 'Covers', list: 'List' };
  useEffect(() => {
    if (searching) field.current?.focus();
  }, [searching]);
  return (
    <div className="library-toolbar" data-testid="library-toolbar">
      <div className="toolbar-start">
        <Tool label={names[layout]} mark={layout} testId="library-view-menu" menuLabel="Show as" className="tool-button is-view" closes>
          {(['covers', 'list'] as const).map((name) => (
            <Item key={name} checked={layout === name} onSelect={() => onLayout(name)} testId="library-view" data={{ 'data-view': name }}>
              <ToolMark name={name} />
              <span className="tool-item-name">{names[name]}</span>
              <span className="tool-item-hint">{name === 'covers' ? `the latest ${LATEST}` : `the latest ${LIST_PAGE_SIZE}, with more on demand`}</span>
            </Item>
          ))}
        </Tool>
        <span className="toolbar-count" data-testid="library-count">
          {count}
        </span>
        {summary && (
          <span className="toolbar-summary" data-testid="library-filters">
            {summary}
          </span>
        )}
      </div>
      <div className="toolbar-end">
        <button type="button" className="tool-button" onClick={props.onCalendar} aria-label="Open library calendar" title="Calendar" data-testid="library-calendar-open"><ToolMark name="calendar" /></button>
        {
          <Tool label="Sort" mark="sort" testId="library-sort" menuLabel="Sort">
            {SORTS.map((option) => (
              <Item key={option.sort} checked={sort === option.sort} onSelect={() => onSort(option.sort)} testId="sort" data={{ 'data-sort': option.sort }}>
                <span className="tool-item-name">{option.name ?? spec?.makerLabel ?? 'By'}</span>
                <span className="tool-item-hint">{option.hint}</span>
              </Item>
            ))}
            <div className="tool-group" role="group" aria-label="Direction">
              {(['asc', 'desc'] as const).map((direction) => <Item key={direction} checked={props.direction === direction} onSelect={() => props.onDirection(direction)} testId="sort-direction" data={{ 'data-direction': direction }}><span className="tool-item-name">{direction === 'asc' ? 'Ascending' : 'Descending'}</span><span className="tool-item-hint">{sort === 'recent' || sort === 'year' ? direction === 'asc' ? 'oldest first' : 'newest first' : direction === 'asc' ? 'A–Z / low to high' : 'Z–A / high to low'}</span></Item>)}
            </div>
            <div className="tool-group library-sort-secondary">
              <label className="field"><span>Then by</span><select aria-label="Then by" value={props.secondary?.field ?? ''} onChange={(event) => props.onSecondary(event.target.value ? { field: event.target.value as SortOrder, direction: props.secondary?.direction ?? 'asc' } : undefined)}><option value="">None</option>{SORTS.filter((option) => option.sort !== sort).map((option) => <option key={option.sort} value={option.sort}>{option.name ?? spec?.makerLabel ?? 'By'}</option>)}</select></label>
              {props.secondary && <label className="field"><span>Direction</span><select aria-label="Secondary direction" value={props.secondary.direction} onChange={(event) => props.secondary && props.onSecondary({ ...props.secondary, direction: event.target.value as SortDirection })}><option value="asc">Ascending</option><option value="desc">Descending</option></select></label>}
            </div>
          </Tool>
        }
        <Tool label="Filter" mark="filter" testId="library-filter" menuLabel="Filter" badge={filters}>
          <>
            {!spec && (
              <div role="group" aria-label="Kind" className="tool-group">
                <p className="tool-label">Kind</p>
                {kinds.map(([kind, n]) => (
                  <Item key={kind} role="menuitemcheckbox" checked={onKinds.has(kind)} onSelect={() => onToggleKind(kind)} disabled={!n} testId="kind-chip" data={{ 'data-kind': kind }}>
                    <KindMark kind={kind} />
                    <span className="tool-item-name">{kindSpec(kind).tab}</span>
                    <span className="tool-item-hint">{n}</span>
                  </Item>
                ))}
              </div>
            )}
            {genres.length > 0 && (
              <div role="group" aria-label="Genre" className="tool-group">
                <p className="tool-label">Genre</p>
                <Item checked={!selectedGenres.length} onSelect={() => onGenres([])} testId="genre-chip" data={{ 'data-genre': '' }}>
                  <span className="tool-item-name">Any</span>
                </Item>
                {genres.map(([name, n]) => (
                  <Item key={name} role="menuitemcheckbox" checked={selectedGenres.includes(name)} onSelect={() => onGenres(selectedGenres.includes(name) ? selectedGenres.filter((item) => item !== name) : [...selectedGenres, name])} testId="genre-chip" data={{ 'data-genre': name }}>
                    <span className="tool-item-name">{name}</span>
                    <span className="tool-item-hint">{n}</span>
                  </Item>
                ))}
              </div>
            )}
            <div role="group" aria-label="Year listened, watched or finished" className="tool-group">
              <p className="tool-label">{spec?.dateLabel ?? 'Listened / watched / finished'} in</p>
              {props.years.map((year) => <Item key={year} role="menuitemcheckbox" checked={props.selectedYears.includes(year)} onSelect={() => props.onYears(props.selectedYears.includes(year) ? props.selectedYears.filter((value) => value !== year) : [...props.selectedYears, year])} testId="year-filter" data={{ 'data-year': year }}><span className="tool-item-name">{year}</span></Item>)}
            </div>
            <div className="tool-group" role="group" aria-label="Minimum rating"><p className="tool-label">Rating at least</p>
              {[undefined, 50, 70, 80, 90].map((rating) => <Item key={rating ?? 'any'} checked={rating === undefined ? !props.ratingFilterPresent : props.minimumRating === rating} onSelect={() => props.onMinimumRating(rating)} testId="rating-filter" data={{ 'data-rating': String(rating ?? '') }}><span className="tool-item-name">{rating ?? 'Any rating'}</span></Item>)}
            </div>
            {filters > 0 && (
              <button type="button" role="menuitem" className="tool-clear" onClick={onClear} tabIndex={-1} data-testid="filter-clear">
                Clear the filters
              </button>
            )}
          </>
        </Tool>
        {list && (
          <Tool label="Properties" mark="columns" testId="library-columns" menuLabel="Properties">
            <>
              <Item role="menuitemcheckbox" checked onSelect={() => undefined} disabled testId="column" data={{ 'data-column': 'title' }}>
                <span className="tool-item-name">Title</span>
                <span className="tool-item-hint">always</span>
              </Item>
              {columns.map(({ column, name }) => (
                <Item
                  key={column}
                  role="menuitemcheckbox"
                  checked={!hidden.includes(column)}
                  onSelect={() => onHidden(hidden.includes(column) ? hidden.filter((other) => other !== column) : [...hidden, column])}
                  testId="column"
                  data={{ 'data-column': column }}
                >
                  <span className="tool-item-name">{name}</span>
                </Item>
              ))}
            </>
          </Tool>
        )}
        {list &&
          (searching || search ? (
            <label className="tool-search">
              <ToolMark name="search" />
              <input
                ref={field}
                type="search"
                value={search}
                placeholder="Title, maker or genre"
                aria-label="Search the list"
                onChange={(event) => onSearch(event.target.value)}
                onBlur={() => setSearching(false)}
                onKeyDown={(event) => {
                  if (event.key !== 'Escape') return;
                  event.preventDefault();
                  event.stopPropagation();
                  onSearch('');
                  setSearching(false);
                }}
                data-testid="library-search"
              />
              {search && (
                <button
                  type="button"
                  className="tool-search-clear"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => onSearch('')}
                  aria-label="Clear the search"
                  data-testid="library-search-clear"
                >
                  <ToolMark name="close" />
                </button>
              )}
            </label>
          ) : (
            <button type="button" className="tool-button" onClick={() => setSearching(true)} data-testid="library-search-open">
              <ToolMark name="search" />
              Search
            </button>
          ))}
      </div>
    </div>
  );
}
