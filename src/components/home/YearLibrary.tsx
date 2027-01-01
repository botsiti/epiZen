import { useMemo, useState } from 'react';
import { KINDS, libraryStats, sortEntries, type MediaEntry, type MediaKind } from '../../lib/library';
import { day } from '../../lib/dates';
import { CoverShelf } from './RecentLibrary';

const PAGE_SIZE = 12;

/** Browsing the year never changes the Library screen's saved filters. */
export function YearLibrary({ items, year, onOpen }: {
  items: MediaEntry[];
  year: number;
  onOpen: (path: string, newTab: boolean) => void;
}) {
  const [kind, setKind] = useState<MediaKind | 'all'>('all');
  const [sort, setSort] = useState<'rating' | 'recent'>('rating');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const groups = KINDS.map(spec => ({ ...spec, count: items.filter(item => item.kind === spec.kind).length })).filter(group => group.count);
  const selected = groups.some(group => group.kind === kind) ? kind : 'all';
  const entries = useMemo(() => sortEntries(items.filter(item => selected === 'all' || item.kind === selected), sort), [items, selected, sort]);
  const stats = libraryStats(entries, day(year, 0, 1));
  return <section className="year-panel year-library glass" id="year-library" tabIndex={-1} aria-label={`Library in ${year}`}>
    <div className="year-panel-head">
      <h2>Library</h2>
      {stats.average !== undefined && <span>Average rating <b>{stats.average}/100</b> · {stats.rated} rated</span>}
    </div>
    {!items.length ? <p className="year-muted">No library entries dated {year}.</p> : <>
      <div className="year-filters">
        <div role="group" aria-label="Media type">
          {[{ kind: 'all', tab: 'All', count: items.length } as const, ...groups].map(group =>
            <button type="button" key={group.kind} aria-pressed={selected === group.kind} onClick={() => { setKind(group.kind); setLimit(PAGE_SIZE); }}>
              {group.tab} <span>{group.count}</span>
            </button>)}
        </div>
        <select aria-label="Sort yearly library" value={sort} onChange={(event) => {
          setSort(event.target.value === 'recent' ? 'recent' : 'rating');
          setLimit(PAGE_SIZE);
        }}>
          <option value="rating">Highest rated</option><option value="recent">Most recent</option>
        </select>
      </div>
      <CoverShelf items={entries.slice(0, limit)} onOpen={onOpen} lazy />
      {entries.length > limit && <button type="button" className="shelf-all year-more" onClick={() => setLimit(limit + PAGE_SIZE)}>Show more · {entries.length - limit} left</button>}
    </>}
  </section>;
}
