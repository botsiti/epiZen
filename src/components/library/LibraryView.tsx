import { useMemo, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { VaultFile } from '../../lib/api';
import type { VaultDelta } from '../../lib/vaultDelta';
import { formatDate, monthGrid } from '../../lib/dates';
import {
  allEntries,
  calendarStart,
  coversCount,
  datedYears,
  filterEntries,
  genreCounts,
  kindCounts,
  kindSpec,
  LATEST,
  libraryStats,
  monthCounts,
  monthCovers,
  releaseDecades,
  searchEntries,
  SHELVED_KINDS,
  type KindSpec,
  type LibraryFilters,
  type LibraryLayout,
  type LibraryTab,
  type ListColumn,
  type MediaEntry,
  type MediaKind,
  type SortOrder,
} from '../../lib/library';
import { DEFAULT_SOURCES, DEFAULT_STOREFRONT, type AlbumStorefront, type LibrarySources } from '../../lib/librarySources';
import { order } from '../periodic/effects';
import { CountUp } from '../periodic/motion';
import { Section, Tabs } from '../periodic/parts';
import { ErrorBoundary } from '../ErrorBoundary';
import { VaultImage } from '../VaultImage';
import { AddMedia } from './AddMedia';
import { FilterBar } from './FilterBar';
import type { PodcastArtwork } from '../../lib/podcasts';
import { FindCovers } from './FindCovers';
import { LibraryList } from './LibraryList';
import { LibraryToolbar } from './LibraryToolbar';
import { LibraryActions, type LibrarySelection } from './LibraryActions';
import { LibraryDialog } from './LibraryDialog';
import { libraryYears, sortLibrary, sortDirection, LIST_PAGE_SIZE, type SortDirection, type LibrarySort } from '../../lib/libraryViews';
import { KindMark, ToolMark } from './marks';
import { KindBadge } from './KindBadge';
import '../periodic/periodic.css';
import './library.css';

interface Props {
  vaultRoot: string;
  library: ReadonlyMap<MediaKind, MediaEntry[]>;
  files: VaultFile[];
  tab: LibraryTab;
  onTab: (tab: LibraryTab) => void;
  /** Covers or the list, and the list's hidden columns: kept in the app's settings, never the vault. */
  layout: LibraryLayout;
  onLayout: (layout: LibraryLayout) => void;
  hidden: readonly ListColumn[];
  onHidden: (hidden: ListColumn[]) => void;
  filters?: LibraryFilters;
  onFilters?: (filters: LibraryFilters) => void;
  filterError?: string;
  onRetryFilters?: () => void;
  today: Date;
  podcastArtwork?: PodcastArtwork;
  sources?: LibrarySources;
  albumStorefront?: AlbumStorefront;
  onOpenNote: (path: string, newTab?: boolean) => void;
  /** A new note was created by Add: read the vault again and open it. */
  onCreated: (path: string) => Promise<void>;
  /** Notes were changed here (covers found for them): read the vault again. */
  onChanged: (delta?: VaultDelta) => Promise<void> | void;
  onDelta?: (delta: VaultDelta) => void;
  onDelete?: (path: string) => Promise<string>;
}

const NONE: MediaEntry[] = [];
const ALL = 'All';

interface Choice {
  /** The list's sort; the covers show the latest. */
  sort: SortOrder;
  direction?: SortDirection;
  secondary?: LibrarySort;
  limit?: number;
  /** What the list is searched for. */
  search?: string;
}

// The sort, the filters and the search chosen on each tab, for the session.
const chosen = new Map<LibraryTab, Choice>();

const MONTH_LETTERS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** At most this many covers fan out on one day of the calendar; the rest is "+n". */
const FAN = 3;
/**
 * The list's rows that rise into place as it opens: those on its first screen. The hundreds below
 * come in still; animating them too (with a blur) stalled the opening.
 */
const RISING = 24;

const a = (word: string) => `${/^[aeiou]/.test(word) ? 'an' : 'a'} ${word}`;
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const results = (n: number) => `${n} ${n === 1 ? 'result' : 'results'}`;

/**
 * The library, after Bookmory's: everything together on "All", where it opens, then a tab per kind
 * (albums, films, books and podcasts), each with its counts and the spread of its ratings. Under
 * the tabs a toolbar, after Obsidian's bases: the latest fifteen as covers, with a calendar of
 * covers by the day they were listened to, watched or finished, or all of them as a list to sort,
 * search and pick the columns of. Both filter by genre, and on All by kind. The hero has an Add
 * for every kind on every tab.
 */
export function LibraryView({ vaultRoot, library, files, tab, onTab, layout, onLayout, hidden, onHidden, filters, onFilters, filterError, onRetryFilters, today, podcastArtwork, sources = DEFAULT_SOURCES, albumStorefront = DEFAULT_STOREFRONT, onOpenNote, onCreated, onChanged, onDelta, onDelete }: Props) {
  // Videos are read as pages, not shelved here: the library is what is rated and added.
  const kinds = useMemo(
    () => SHELVED_KINDS.map((kind) => ({ ...kindSpec(kind), source: kind === 'video' ? undefined : sources[kind] })),
    [sources],
  );
  const tabLabels = useMemo(() => [ALL, ...kinds.map((candidate) => candidate.tab)], [kinds]);
  const spec = tab === 'all' ? undefined : kinds.find((candidate) => candidate.kind === tab);
  const shownTab: LibraryTab = spec?.kind ?? 'all';
  const [choice, setChoice] = useState<Choice>(() => chosen.get(shownTab) ?? { sort: 'recent' });
  const [lastTab, setLastTab] = useState(shownTab);
  const [selection, setSelection] = useState<LibrarySelection>();
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [adding, setAdding] = useState<MediaKind>();
  const [localFilters, setLocalFilters] = useState<LibraryFilters>({ period: 'all' });
  const activeFilters = filters ?? localFilters;
  const changeFilters = onFilters ?? setLocalFilters;
  const [more, setMore] = useState<{ key: string; count: number }>();
  // The notes that were in view without a cover when "Find covers" was pressed.
  const [finding, setFinding] = useState<MediaEntry[]>();
  // A new tab brings back what was chosen on it last.
  if (lastTab !== shownTab) {
    setLastTab(shownTab);
    setChoice(chosen.get(shownTab) ?? { sort: 'recent' });
  }
  const choose = (next: Choice) => {
    chosen.set(shownTab, { ...next, limit: undefined });
    setChoice({ ...next, limit: next.limit ?? LIST_PAGE_SIZE });
  };
  // The search is the list's: the covers have none, so going to them leaves it, on every tab, and
  // "See all N" is what the list will show.
  const showAs = (next: LibraryLayout) => {
    if (next === 'covers') {
      for (const [kept, was] of chosen) chosen.set(kept, { ...was, search: undefined });
      setChoice({ ...choice, search: undefined });
    }
    onLayout(next);
  };

  const everything = useMemo(() => allEntries(library), [library]);
  const onKinds = useMemo(() => new Set(activeFilters.kinds ?? []), [activeFilters.kinds]);
  const entries = spec ? (library.get(spec.kind) ?? NONE) : everything;
  // On All, the kinds narrow the covers, the list and the calendar, as the genre does; the hero counts everything.
  const listed = useMemo(() => (spec ? entries : allEntries(library, onKinds)), [spec, entries, library, onKinds]);
  const stats = useMemo(() => libraryStats(entries, today), [entries, today]);
  const filtered = useMemo(() => filterEntries(entries, activeFilters, shownTab, today), [entries, activeFilters, shownTab, today]);
  const selectedGenres = activeFilters.genres?.[shownTab] ?? [];
  const filterGenres = useMemo(
    () => genreCounts(filterEntries(entries, activeFilters, shownTab, today, 'genres')),
    [entries, activeFilters, shownTab, today],
  );
  const genres = useMemo(() => filterGenres.slice(0, 12), [filterGenres]);
  const list = layout === 'list';
  const search = choice.search ?? '';
  // The covers are the latest few; the list is all of them, sorted and searched.
  const direction = choice.direction ?? sortDirection(choice.sort);
  const rules = useMemo<LibrarySort[]>(
    () => [{ field: choice.sort, direction }, ...(choice.secondary ? [choice.secondary] : choice.sort === 'recent' ? [{ field: 'rating', direction: 'desc' } as LibrarySort] : [])],
    [choice.sort, direction, choice.secondary],
  );
  const searched = useMemo(() => searchEntries(filtered, search), [filtered, search]);
  const shown = useMemo(() => sortLibrary(searched, rules), [searched, rules]);
  const limit = choice.limit ?? LIST_PAGE_SIZE;
  const sortBy = (sort: SortOrder) => choose({ ...choice, sort, direction: sort === choice.sort ? (direction === 'asc' ? 'desc' : 'asc') : sortDirection(sort), limit: LIST_PAGE_SIZE });
  const coverKey = JSON.stringify([shownTab, activeFilters, choice.sort, direction, choice.secondary]);
  const covers = more?.key === coverKey ? more.count : LATEST;
  const latest = useMemo(() => (list ? NONE : shown.slice(0, covers)), [list, shown, covers]);
  const adder = adding ? kindSpec(adding) : undefined;
  // Those in view a cover can be looked up for: all that are filtered (and searched) to, not only the latest.
  const coverless = useMemo(() => shown.filter((entry) => !entry.cover && kindSpec(entry.kind).source), [shown]);
  const count = list ? (shown.length > limit ? `Showing ${limit} of ${shown.length}` : results(shown.length)) : coversCount({ by: choice.sort, reverse: direction !== sortDirection(choice.sort) }, latest.length, shown.length, spec);
  const rating = activeFilters.rating;
  const minimumRating = rating && rating !== 'unrated' ? rating.min : undefined;
  const summary = [...onKinds].map((kind) => kindSpec(kind).tab).concat(selectedGenres, activeFilters.years ?? [], minimumRating !== undefined ? [`Rating ≥ ${minimumRating}`] : [], rating === 'unrated' ? ['Not rated'] : []).join(' · ') || undefined;
  const filterKinds = useMemo<[MediaKind, number][]>(() => {
    const kindChoices = filterEntries(everything, activeFilters, 'all', today, 'kinds');
    const counts = new Map<MediaKind, number>();
    for (const entry of kindChoices) counts.set(entry.kind, (counts.get(entry.kind) ?? 0) + 1);
    return SHELVED_KINDS.map((kind) => [kind, counts.get(kind) ?? 0]);
  }, [everything, activeFilters, today]);
  const kindCountList = useMemo(() => kindCounts(library), [library]);
  const yearList = useMemo(() => libraryYears(listed), [listed]);
  const datedYearList = useMemo(() => datedYears(entries), [entries]);
  const decadeList = useMemo(() => releaseDecades(entries), [entries]);

  return (
    <div className="periodic-frame library-frame" data-testid="library" data-tab={shownTab} data-layout={layout} onContextMenu={(event) => {
      const target = (event.target as HTMLElement).closest<HTMLElement>('[data-path]');
      const entry = everything.find((entry) => entry.path === target?.dataset.path);
      if (!entry) return;
      event.preventDefault();
      const rect = target?.getBoundingClientRect();
      setSelection({ entry, x: event.clientX || rect?.left || 0, y: event.clientY || rect?.bottom || 0 });
    }}>
      <header className="hero glass library-hero rise" style={order(0)} data-testid="library-hero">
        <div className="hero-main">
          <h1 className="hero-title" data-testid="hero-title">
            {spec ? spec.tab : 'Library'}
          </h1>
          <div className="library-adds" role="group" aria-label="Add">
            {/* The tab's own kind first, in the primary button; the rest quiet beside it. */}
            {kinds.toSorted((x, y) => Number(y.kind === spec?.kind) - Number(x.kind === spec?.kind)).map((kind) => (
              <button
                key={kind.kind}
                type="button"
                className={kind.kind === spec?.kind ? 'primary-button library-add' : 'nav-chip library-add is-quiet'}
                onClick={() => setAdding(kind.kind)}
                data-testid="library-add"
                data-kind={kind.kind}
              >
                + {kind.kind === spec?.kind ? `Add ${kind.kind === 'podcast' ? 'episode' : kind.one}` : capital(kind.kind === 'podcast' ? 'episode' : kind.one)}
              </button>
            ))}
          </div>
        </div>
        <Stats stats={stats} />
      </header>

      <Tabs
        tabs={tabLabels}
        active={spec?.tab ?? ALL}
        onChange={(name) => onTab(kinds.find((candidate) => candidate.tab === name)?.kind ?? 'all')}
      />

      {entries.length === 0 ? (
        spec ? <Empty spec={spec} onAdd={() => setAdding(spec.kind)} /> : <EmptyAll onAdd={setAdding} />
      ) : (
        <div className="tab-panel">
          <LibraryToolbar
            layout={layout}
            onLayout={showAs}
            count={count}
            summary={onFilters ? undefined : summary}
            spec={spec}
            kinds={kindCountList}
            onKinds={onKinds}
            onToggleKind={(kind) => changeFilters({ ...activeFilters, kinds: onKinds.has(kind) ? [...onKinds].filter((other) => other !== kind) : [...onKinds, kind] })}
            genres={genres}
            selectedGenres={selectedGenres}
            onGenres={(next) => changeFilters({ ...activeFilters, genres: { ...activeFilters.genres, [shownTab]: next } })}
            onClear={() => { choose({ sort: choice.sort, direction, secondary: choice.secondary }); changeFilters({ period: 'all' }); }}
            years={yearList} selectedYears={activeFilters.years ?? []} onYears={(years) => changeFilters({ ...activeFilters, period: years.length ? 'all' : activeFilters.period, years })}
            minimumRating={minimumRating} ratingFilterPresent={Boolean(rating && (rating === 'unrated' || rating.min !== undefined || rating.max !== undefined))} onMinimumRating={(minimumRating) => { const next = { ...activeFilters }; if (minimumRating === undefined) delete next.rating; else next.rating = { min: minimumRating }; changeFilters(next); }}
            direction={direction} onDirection={(next) => choose({ ...choice, direction: next })}
            secondary={choice.secondary} onSecondary={(secondary) => choose({ ...choice, secondary })}
            onCalendar={() => setCalendarOpen(true)}
            sort={choice.sort}
            onSort={sortBy}
            hidden={hidden}
            onHidden={onHidden}
            search={search}
            onSearch={(next) => choose({ ...choice, search: next })}
          />

          {onFilters && <FilterBar filters={activeFilters} onFilters={changeFilters} tab={shownTab} spec={spec} years={datedYearList} decades={decadeList} kinds={filterKinds} genres={filterGenres} />}
          {filterError && <p className="library-filter-error" role="alert">Couldn't save these filters: {filterError} {onRetryFilters && <button type="button" className="quiet-button" onClick={onRetryFilters}>Retry saving</button>}</p>}

          {coverless.length > 0 && (
            <p className="library-missing" data-testid="library-missing">
              <span>{coverless.length} without a cover</span>{' '}
              <span className="faint" aria-hidden="true">
                ·
              </span>{' '}
              <button type="button" className="library-find" onClick={() => setFinding(coverless)} data-testid="find-covers-open">
                Find covers
              </button>
            </p>
          )}

          {shown.length === 0 ? (
            <p className="library-none" data-testid="library-none">
              {search.trim() ? `Nothing here matches “${search.trim()}”.` : 'No items match these filters.'}{' '}
              <button type="button" className="library-find" onClick={() => { if (search.trim()) choose({ ...choice, search: '' }); else { choose({ ...choice, limit: LIST_PAGE_SIZE }); changeFilters({ period: 'all' }); } }}>
                {search.trim() ? 'Clear the search' : 'Show everything'}
              </button>
            </p>
          ) : list ? (
              <><LibraryList entries={shown.slice(0, limit)} spec={spec} sort={choice.sort} direction={direction} onSort={sortBy} hidden={hidden} onOpen={onOpenNote} rising={RISING} />{shown.length > limit && <button type="button" className="library-more" data-testid="library-show-more" onClick={() => choose({ ...choice, limit: limit + LIST_PAGE_SIZE })}>Show {Math.min(LIST_PAGE_SIZE, shown.length - limit)} more <ToolMark name="arrow" /></button>}</>
          ) : (
            <>
              <ul className={spec ? 'library-grid' : 'library-grid is-mixed'} data-testid="library-grid">
                {latest.map((entry, i) => (
                  <li key={entry.path} className="rise" style={{ ...order(i + 1), '--aspect': kindSpec(entry.kind).aspect } as CSSProperties}>
                    <Card entry={entry} mixed={!spec} onOpen={onOpenNote} />
                  </li>
                ))}
              </ul>
              {shown.length > latest.length && (
                <p className="library-more-line"><button type="button" className="library-more" onClick={() => setMore({ key: coverKey, count: covers + LATEST })} data-testid="library-show-more">Show {Math.min(LATEST, shown.length - latest.length)} more</button><span className="faint" aria-hidden="true"> · </span><button type="button" className="library-more" onClick={() => { choose({ ...choice, limit: shown.length }); showAs('list'); }} data-testid="library-see-all">See all {shown.length} in the list <ToolMark name="arrow" /></button></p>
              )}

            </>
          )}
        </div>
      )}

      {selection && <LibraryActions selection={selection} onClose={() => setSelection(undefined)} onOpen={onOpenNote} onDelete={onDelete} />}
      {calendarOpen && <LibraryDialog title="Library calendar" className="library-calendar-dialog" onClose={() => setCalendarOpen(false)}><CoverCalendar key={shownTab} spec={spec} entries={shown} today={today} onOpen={(path, newTab) => { onOpenNote(path, newTab); if (!newTab) setCalendarOpen(false); }} /></LibraryDialog>}

      {finding &&
        createPortal(
          <ErrorBoundary label="Finding covers" frame={(message) => <div className="add-backdrop" onMouseDown={() => setFinding(undefined)}>{message}</div>}>
            <FindCovers vaultRoot={vaultRoot} entries={finding} files={files} scope={spec ? spec.tab : 'Library'} onClose={() => setFinding(undefined)} onSaved={onChanged} />
          </ErrorBoundary>,
          document.body,
        )}

      {adder?.source &&
        createPortal(
          <ErrorBoundary label={`Adding ${a(adder.one)}`} frame={(message) => <div className="add-backdrop" onMouseDown={() => setAdding(undefined)}>{message}</div>}>
            <AddMedia vaultRoot={vaultRoot} key={adder.kind} spec={{ ...adder, source: adder.kind === 'video' ? adder.source : sources[adder.kind] }} genreSuggestions={genreCounts(library.get(adder.kind) ?? []).map(([name]) => name)} files={files} today={today} podcastArtwork={podcastArtwork} storefront={albumStorefront} onClose={() => setAdding(undefined)} onCreated={onCreated} onDelta={onDelta} />
          </ErrorBoundary>,
          document.body,
        )}
    </div>
  );
}

function Stats({ stats }: { stats: ReturnType<typeof libraryStats> }) {
  const most = Math.max(1, ...stats.histogram);
  return (
    <div className="library-stats" data-testid="library-stats">
      <dl className="library-numbers">
        <div>
          <dt className="tile-label">In all</dt>
          <dd className="library-number" data-testid="library-total">
            <CountUp value={stats.total} />
          </dd>
        </div>
        <div>
          <dt className="tile-label">This year</dt>
          <dd className="library-number">
            <CountUp value={stats.thisYear} />
          </dd>
        </div>
        <div>
          <dt className="tile-label">Average</dt>
          <dd className="library-number is-accent" data-testid="library-average">
            {stats.average === undefined ? <span className="faint">—</span> : <CountUp value={stats.average} />}
          </dd>
        </div>
      </dl>
      <div className="histogram" aria-label={`${stats.rated} rated, from 0 to 100`} role="img">
        {stats.histogram.map((count, i) => (
          <span key={i} className={count ? 'histogram-bar' : 'histogram-bar is-empty'} style={{ '--h': count / most, '--i': i } as CSSProperties} title={`${i * 10}–${i === 9 ? 100 : i * 10 + 9}: ${count}`} />
        ))}
      </div>
      <p className="histogram-axis">
        <span>0</span>
        <span>{stats.rated} rated</span>
        <span>100</span>
      </p>
    </div>
  );
}

function Card({ entry, mixed, onOpen }: { entry: MediaEntry; mixed?: boolean; onOpen: (path: string, newTab?: boolean) => void }) {
  const spec = kindSpec(entry.kind);
  return (
    <button
      type="button"
      className="library-card"
      onClick={(event) => (event.metaKey || event.ctrlKey) ? onOpen(entry.path, true) : onOpen(entry.path)}
      // The whole title where the card's ends in "…"; never the file's path.
      title={entry.title}
      data-testid="library-card"
      data-path={entry.path}
      data-kind={entry.kind}
    >
      <span className="library-cover">
        {mixed && <KindBadge kind={entry.kind} />}
        {entry.cover ? <VaultImage path={entry.cover} alt={entry.title} thumbWidth={384} className="library-cover-image" lazy /> : <span className="library-cover-blank">{entry.title}</span>}
        <span className={entry.rating === undefined ? 'library-badge is-unrated' : 'library-badge'} data-testid="library-rating">
          {entry.rating ?? '—'}
        </span>
      </span>
      <span className="library-card-title">{entry.title}</span>
      <span className="library-card-meta">
        {mixed && (
          <span className="library-card-kind" data-testid="library-card-kind">
            <KindMark kind={entry.kind} />
            {spec.one}
          </span>
        )}
        {[entry.maker, entry.year].filter(Boolean).join(' · ') || ' '}
      </span>
    </button>
  );
}

function Empty({ spec, onAdd }: { spec: KindSpec; onAdd?: () => void }) {
  return (
    <section className="card glass rise library-empty" style={order(1)} data-testid="library-empty">
      <h2 className="library-empty-title">No {spec.tab.toLowerCase()} yet</h2>
      {!spec.source && <p className="muted">Add notes to Rating/{spec.folder}.</p>}
      {onAdd && spec.source && (
        <button type="button" className="primary-button" onClick={onAdd} data-testid="library-empty-add">
          + Add {spec.kind === 'podcast' ? 'episode' : spec.one}
        </button>
      )}
    </section>
  );
}

function EmptyAll({ onAdd }: { onAdd: (kind: MediaKind) => void }) {
  return (
    <section className="card glass rise library-empty" style={order(1)} data-testid="library-empty">
      <h2 className="library-empty-title">No ratings yet</h2>
      <div className="library-adds">
        {SHELVED_KINDS.map((kind) => (
          <button key={kind} type="button" className="nav-chip library-add is-quiet" onClick={() => onAdd(kind)} data-testid="library-empty-add" data-kind={kind}>
            + {capital(kind === 'podcast' ? 'episode' : kindSpec(kind).one)}
          </button>
        ))}
      </div>
    </section>
  );
}

/**
 * The covers by day, a month at a time, after Bookmory's book calendar, under a strip of the
 * year's months. Several on one day fan out like cards in a hand, the best rated in front.
 */
function CoverCalendar({ spec, entries, today, onOpen }: { spec?: KindSpec; entries: MediaEntry[]; today: Date; onOpen: (path: string, newTab?: boolean) => void }) {
  const [month, setMonth] = useState(() => calendarStart(entries, today));
  const counts = useMemo(() => monthCounts(entries, month.year), [entries, month.year]);
  const byDay = useMemo(() => monthCovers(entries, month.year, month.month), [entries, month]);
  const most = Math.max(1, ...counts);
  const first = new Date(month.year, month.month, 1);
  const step = (by: number) => {
    const next = new Date(month.year, month.month + by, 1);
    setMonth({ year: next.getFullYear(), month: next.getMonth() });
  };
  const verb = spec ? ` ${spec.dateLabel.toLowerCase()}` : '';
  return (
    <Section title="Calendar" note={`${counts[month.month] ?? 0}${verb} in ${formatDate(first, 'MMMM YYYY')}`} testId="cover-calendar">
      <div className="card glass cover-calendar">
        <div className="calendar-top">
          <h3 className="cover-calendar-month" data-testid="cover-calendar-month">
            {formatDate(first, 'MMMM')} <span className="faint">{month.year}</span>
          </h3>
          <div className="year-strip" role="group" aria-label={`${month.year} by month`}>
            {counts.map((count, i) => (
              <button
                key={i}
                type="button"
                className={i === month.month ? 'year-month is-on' : 'year-month'}
                onClick={() => setMonth({ year: month.year, month: i })}
                title={`${formatDate(new Date(month.year, i, 1), 'MMMM')}: ${count}${verb}`}
                data-testid="year-month"
              >
                <span className="year-month-bar" style={{ '--h': count / most } as CSSProperties} />
                <span className="year-month-letter">{MONTH_LETTERS[i]}</span>
              </button>
            ))}
          </div>
          <div className="calendar-steps">
            <button type="button" className="nav-chip" onClick={() => step(-1)} aria-label="Previous month" data-testid="cover-calendar-prev">
              ‹
            </button>
            <button type="button" className="nav-chip" onClick={() => step(1)} aria-label="Next month" data-testid="cover-calendar-next">
              ›
            </button>
          </div>
        </div>
        <div className="cover-month" style={spec ? ({ '--aspect': spec.aspect } as CSSProperties) : undefined}>
          {WEEKDAYS.map((name) => (
            <span key={name} className="cover-weekday">
              {name}
            </span>
          ))}
          {monthGrid(first)
            // A week wholly in the next month adds nothing.
            .filter((week) => week.some((date) => date.getMonth() === month.month))
            .flat()
            .map((date) => {
              const inside = date.getMonth() === month.month;
              const here = inside ? (byDay.get(date.getDate()) ?? []) : [];
              const fan = here.slice(0, FAN);
              return (
                <div
                  key={date.getTime()}
                  className={inside ? (here.length ? 'cover-day has-covers' : 'cover-day') : 'cover-day is-outside'}
                  data-testid={inside ? 'cover-day' : undefined}
                  data-day={inside ? date.getDate() : undefined}
                  data-count={here.length || undefined}
                >
                  <span className="cover-day-number">{date.getDate()}</span>
                  {fan.length > 0 && (
                    <div className={`cover-fan is-${fan.length}`} title={here.map((entry) => entry.title).join(', ')}>
                      {fan
                        .map((entry, i) => (
                          <button
                            key={entry.path}
                            type="button"
                            className={`cover-day-cover is-n${i}`}
                            style={{ '--aspect': kindSpec(entry.kind).aspect } as CSSProperties}
                            onClick={(event) => (event.metaKey || event.ctrlKey) ? onOpen(entry.path, true) : onOpen(entry.path)}
                            title={entry.title}
                            data-testid="cover-day-cover"
                            data-path={entry.path}
                          >
                            {entry.cover ? <VaultImage path={entry.cover} alt={entry.title} thumbWidth={192} className="cover-day-image" lazy /> : <span className="cover-day-blank">{entry.title}</span>}
                          </button>
                        ))
                        // The best rated is drawn last, on top of the others.
                        .reverse()}
                      {here.length > FAN && <span className="cover-day-more">+{here.length - FAN}</span>}
                    </div>
                  )}
                </div>
              );
            })}
        </div>
      </div>
    </Section>
  );
}
