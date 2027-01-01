import { useLayoutEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent } from 'react';
import { SPHERES } from '../../lib/categories';
import { formatDate } from '../../lib/dates';
import type { YearSelection } from '../../lib/tabs';
import { wheelHistory, type ReviewMonth } from '../../lib/yearReview';
import { WheelOfLife } from '../periodic/WheelOfLife';
import { openClicks } from '../workspace/clicks';
import './yearWheel.css';

type Selection = NonNullable<YearSelection['wheel']>;
type History = ReturnType<typeof wheelHistory>;
interface Props {
  months: ReviewMonth[];
  value?: Selection;
  onChange: (selection: Selection) => void;
  onOpen: (path: string, newTab: boolean) => void;
}

const areaStyle = (index: number) => ({ '--area-color': SPHERES[index]!.color } as CSSProperties);
const monthName = (date: Date) => formatDate(date, 'MMMM');

function initialSelection(history: History): Selection {
  // Start with the latest meaningful entry, even when later monthly templates already exist.
  const recorded = history.findLastIndex(row => row.recorded);
  const issue = history.findIndex(row => row.problem || row.areas.some(area => area.problem));
  const month = Math.max(0, recorded >= 0 ? recorded : issue);
  const area = history[month]!.areas.findIndex(item => item.notes || item.rating);
  return { month, area: Math.max(0, area), by: 'month', expanded: false };
}

/** A read-only view over the same monthly Markdown sections used by the wheel editor. */
export function YearWheel({ months, value, onChange, onOpen }: Props) {
  const history = useMemo(() => wheelHistory(months), [months]);
  const selection = value ?? initialSelection(history);
  const { month, area, by, expanded } = selection;
  const current = history[month]!;
  const year = current.month.getFullYear();
  const available = history.some(row => row.recorded || row.problem || row.areas.some(item => item.problem));
  const choose = (change: Partial<Selection>) => onChange({ ...selection, expanded: true, ...change });
  const selectArea = (index: number) => choose({ area: index, by: 'area' });
  const selectMonth = (index: number) => choose({ month: index, by: 'month' });
  const heading = by === 'month' ? monthName(current.month) : SPHERES[area]!.name;
  const path = current.note.path;

  return <section className="year-panel year-wheel glass" id="year-wheel" aria-labelledby="year-wheel-title" tabIndex={-1}>
    <div className="year-panel-head">
      <h2 id="year-wheel-title">Wheel of Life</h2>
      {available && <div className="year-wheel-nav" role="group" aria-label="Wheel month">
        <button type="button" aria-label="Previous wheel month" disabled={month === 0} onClick={() => selectMonth(month - 1)}>‹</button>
        <strong>{formatDate(current.month, 'MMMM YYYY')}</strong>
        <button type="button" aria-label="Next wheel month" disabled={month === 11} onClick={() => selectMonth(month + 1)}>›</button>
      </div>}
    </div>
    {!available ? <p className="year-muted">No Wheel of Life ratings or comments recorded in {year}.</p> : <>
      <div className="year-wheel-view">
        <WheelOfLife ratings={current.areas.map(item => item.rating)} selected={SPHERES[area]!.name}
          onSelect={name => selectArea(SPHERES.findIndex(item => item.name === name))} />
        <RatingsTable history={history} selection={selection} choose={choose} />
      </div>
      <div className="year-wheel-controls">
        <button type="button" className="year-wheel-disclosure" aria-controls="year-wheel-comments"
          aria-expanded={expanded} onClick={() => choose({ expanded: !expanded })}>
          <span className={expanded ? 'chevron is-open' : 'chevron'} aria-hidden="true" />
          {heading} comments
        </button>
        <div className="year-wheel-switch" role="group" aria-label="Browse comments">
          <button type="button" aria-pressed={by === 'month'} onClick={() => selectMonth(month)}>By month</button>
          <button type="button" aria-pressed={by === 'area'} onClick={() => selectArea(area)}>By area</button>
        </div>
      </div>
      <div id="year-wheel-comments" hidden={!expanded}>
        {expanded && <WheelComments history={history} selection={selection} onOpen={onOpen} />}
        {by === 'month' && path && <button type="button" className="shelf-all" {...openClicks(newTab => onOpen(path, newTab))}>
          Open {monthName(current.month)} note
        </button>}
      </div>
    </>}
  </section>;
}

function RatingsTable({ history, selection, choose }: {
  history: History; selection: Selection; choose: (change: Partial<Selection>) => void;
}) {
  const { area, month } = selection;
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const host = scroller.current;
    const column = host?.querySelector('thead [aria-pressed="true"]');
    if (!host || !column) return;
    const revealMonth = () => {
      if (host.scrollWidth <= host.clientWidth) return;
      const box = column.getBoundingClientRect(), bounds = host.getBoundingClientRect();
      // The sticky area label covers part of the scroll viewport in a narrow pane.
      const left = bounds.left + (host.querySelector('thead th')?.clientWidth ?? 0) + 3;
      if (box.left < left) host.scrollLeft -= Math.ceil(left - box.left);
      else if (box.right > bounds.right) host.scrollLeft += Math.ceil(box.right - bounds.right);
    };
    revealMonth();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(revealMonth);
    observer.observe(host);
    return () => observer.disconnect();
  }, [month]);

  function navigate(event: KeyboardEvent<HTMLButtonElement>, row: number, col: number) {
    switch (event.key) {
      case 'ArrowUp': row--; break;
      case 'ArrowDown': row++; break;
      case 'ArrowLeft': col--; break;
      case 'ArrowRight': col++; break;
      default: return;
    }
    event.preventDefault();
    if (!history[col]?.areas[row]) return;
    choose({ area: row, month: col });
    scroller.current?.querySelector<HTMLButtonElement>(`[data-score="${row}-${col}"]`)?.focus({ preventScroll: true });
  }
  return <div className="year-wheel-table" ref={scroller}>
    <table aria-label="Monthly life area ratings out of 10">
      <thead><tr><th scope="col" aria-label="Life area" />
        {history.map(({ month: date }, col) => <th scope="col" key={col}>
          <button type="button" aria-label={`Show ${monthName(date)} comments`} aria-pressed={month === col}
            onClick={() => choose({ month: col, by: 'month' })}>{formatDate(date, 'MMM')}</button>
        </th>)}
      </tr></thead>
      <tbody>{SPHERES.map((sphere, row) => <tr key={sphere.name} style={areaStyle(row)}>
        <th scope="row">
          <button type="button" aria-pressed={area === row} aria-label={`Show ${sphere.name} through the year`}
            onClick={() => choose({ area: row, by: 'area' })}>{sphere.name}</button>
        </th>
        {history.map(({ month: date, areas, problem }, col) => {
          const item = areas[row]!;
          const selected = row === area && col === month;
          const issue = problem || item.problem;
          const score = issue ? 'Check month note' : item.rating ? `${item.rating} out of 10` : 'Not rated';
          const label = `${monthName(date)} · ${sphere.name} · ${score}${item.notes ? ' · Comment' : ''}`;
          return <td key={col} data-current={col === month || undefined}>
            <button type="button" className="year-wheel-cell" data-score={`${row}-${col}`}
              data-rated={item.rating !== '' || undefined}
              style={item.rating ? { '--strength': `${8 + Number(item.rating) * 3.5}%` } as CSSProperties : undefined}
              aria-pressed={selected} aria-label={label} title={label} tabIndex={selected ? 0 : -1}
              onKeyDown={event => navigate(event, row, col)}
              onClick={() => choose({ area: row, month: col })}>
              {issue ? '?' : item.rating || '—'}
            </button>
          </td>;
        })}
      </tr>)}</tbody>
    </table>
  </div>;
}

function WheelComments({ history, selection, onOpen }: { history: History; selection: Selection; onOpen: Props['onOpen'] }) {
  const { area, month, by } = selection;
  const current = history[month]!;
  const entries = by === 'month'
    ? current.areas.map((item, index) => ({ item, index, row: current }))
    : history.map(row => ({ item: row.areas[area]!, index: area, row }));
  const comments = entries.filter(({ item, row }) => row.problem || item.notes || item.problem);
  if (by === 'month' && current.problem) return <p className="year-muted">{current.problem}</p>;
  if (!comments.length) return <p className="year-muted">{by === 'month' && !current.note.path
    ? `No monthly note for ${monthName(current.month)}.` : 'No comments recorded.'}</p>;
  return <ul>{comments.map(({ item, index, row }) => {
    const sphere = SPHERES[index]!, path = row.note.path;
    return <li key={by === 'month' ? sphere.name : row.month.getTime()} style={areaStyle(index)}>
      <div className="year-wheel-label">
        {by === 'area' && path
          ? <button type="button" {...openClicks(newTab => onOpen(path, newTab))} title={`Open ${monthName(row.month)} note`}>{monthName(row.month)}</button>
          : <strong>{by === 'area' ? monthName(row.month) : sphere.name}</strong>}
        {item.rating !== '' && <span>{item.rating}<small> / 10</small></span>}
      </div>
      <p>{row.problem ?? item.problem ?? item.notes}</p>
    </li>;
  })}</ul>;
}
