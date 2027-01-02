import { useEffect, useId, useRef, useState } from 'react';
import { SPHERES } from '../../lib/categories';
import { still } from './effects';
import './monthlyReview.css';

const point = (index: number, radius: number) => {
  const angle = index * Math.PI / 4 - Math.PI / 2;
  return [220 + Math.cos(angle) * radius, 205 + Math.sin(angle) * radius] as const;
};
const polygon = (radii: number[]) => radii.map((radius, i) => point(i, radius).join(',')).join(' ');
const labels = ['Career', 'Health', 'Growth', 'Finance', 'Spiritual', 'Love', 'Recreation', 'Social'];

/** Scores are satisfaction, not an averaged judgement of the person's life. */
export function WheelOfLife({ ratings, selected, onSelect, average }: {
  ratings: string[]; selected: string; onSelect: (name: string) => void;
  average?: { year: number; months: number };
}) {
  const values = useWheelMotion(ratings);
  const rated = ratings.filter((rating) => rating !== '').length;
  return <div className="life-wheel">
    <svg viewBox="0 0 440 410" role="group" aria-label={average ? `Wheel of Life: ${average.year} averages` : 'Wheel of Life: monthly ratings'}>
      {[2, 4, 6, 8, 10].map((score) => <circle key={score} cx="220" cy="205" r={score * 14} className="life-wheel-grid" />)}
      {SPHERES.map((item, i) => { const [x, y] = point(i, 140); return <line key={item.name} x1="220" y1="205" x2={x} y2={y} className="life-wheel-axis" />; })}
      {average && rated < SPHERES.length
        ? ratings.map((rating, i) => {
            // Leave a gap for unrated areas. A real zero is drawn at the center.
            const next = (i + 1) % ratings.length;
            if (!rating || !ratings[next]) return null;
            const [x1, y1] = point(i, values[i]! * 14);
            const [x2, y2] = point(next, values[next]! * 14);
            return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} className="life-wheel-shape" />;
          })
        : rated > 0 && <polygon points={polygon(values.map((rating) => rating * 14))} className="life-wheel-shape" />}
      {[2, 6, 10].map((score) => <text key={score} x="225" y={205 - score * 14 + 12} className="life-wheel-scale">{score}</text>)}
      {SPHERES.map((item, i) => {
        const [x, y] = point(i, 177);
        const [dx, dy] = point(i, (values[i] ?? 0) * 14);
        const [innerX, innerY] = point(i, 32);
        const active = item.name === selected;
        return <g key={item.name} role="button" tabIndex={0} aria-label={`Select ${item.name}, ${ratings[i] === '' ? 'not rated' : `${ratings[i]} out of 10`}`} aria-pressed={active} className={active ? 'life-wheel-sector is-selected' : 'life-wheel-sector'} onClick={() => onSelect(item.name)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(item.name); } }}>
          <line x1={innerX} y1={innerY} x2={x} y2={y} stroke="transparent" strokeWidth="20" />
          <rect x={x - 42} y={y - 20} width="84" height="40" rx="10" className="life-wheel-label-bg" />
          <text x={x} y={y - 2} textAnchor="middle" fill={item.color} className="life-wheel-label">{labels[i]}</text>
          <text x={x} y={y + 13} textAnchor="middle" className="life-wheel-score">{ratings[i] || '—'}</text>
          {ratings[i] !== '' && <circle cx={dx} cy={dy} r={active ? 5 : 3.5} fill={item.color} className="life-wheel-point" />}
        </g>;
      })}
    </svg>
    <p className="life-wheel-caption">{average
      ? `${average.year} · ${average.months} of 12 months rated`
      : `${rated} of ${SPHERES.length} areas rated`}</p>
  </div>;
}

/** The overview keeps the same 0–10 controls within reach without repeating them eight times. */
export function SphereRating({ title, rating, compact, onRate }: {
  title: string;
  rating: string;
  compact: boolean;
  onRate: (rating: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const control = useRef<HTMLButtonElement>(null);
  const id = useId();
  function close() {
    setEditing(false);
    control.current?.focus({ preventScroll: true });
  }
  function choose(value: string) {
    onRate(value);
    if (compact) close();
  }
  const score = <strong>{rating || '—'}<small> / 10</small></strong>;
  return <div className="wheel-rating" onKeyDown={event => {
    if (compact && editing && event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  }}>
    {compact ? <div className="wheel-comment-heading">
      <h4>{title}</h4>
      <button type="button" ref={control} className="wheel-comment-score" aria-expanded={editing} aria-controls={id}
        aria-label={`Change ${title} rating, ${rating === '' ? 'not rated' : `${rating} out of 10`}`}
        onClick={() => setEditing(!editing)}>
        <span className="wheel-score-scale" aria-hidden="true">
          {Array.from({ length: 10 }, (_, i) => <i key={i} className={i < Number(rating) ? 'filled' : undefined} />)}
        </span>
        {score}
        <span aria-hidden="true" className={editing ? 'chevron is-open' : 'chevron'} />
      </button>
    </div> : <>
      <h3>{title}</h3>
      <div className="wheel-rating-heading"><span>How fulfilled do you feel?</span>{score}</div>
    </>}
    <div id={id} hidden={compact && !editing}>
      <div className="wheel-rating-steps" role="group" aria-label={`${title} rating`}>
        {Array.from({ length: 11 }, (_, i) => <button type="button" key={i} aria-label={`Rate ${title} ${i} out of 10`}
          aria-pressed={rating === String(i)} onClick={() => choose(String(i))}>{i}</button>)}
      </div>
      <div className="wheel-rating-captions">
        <span>Needs attention</span>
        <button type="button" onClick={() => choose('')}>Clear rating</button>
        <span>Fulfilled</span>
      </div>
    </div>
  </div>;
}

/** Only a changed score moves, from the currently drawn shape; nothing animates on entry. */
function useWheelMotion(ratings: string[]): number[] {
  const target = ratings.map(Number).join(',');
  const [shown, setShown] = useState(() => target.split(',').map(Number));
  const position = useRef(shown);
  useEffect(() => {
    const next = target.split(',').map(Number);
    if (still()) { position.current = next; return; }
    const start = position.current;
    if (start.every((value, i) => value === next[i])) return;
    const began = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const time = Math.min(1, (now - began) / 220);
      const ease = 1 - Math.pow(1 - time, 3);
      const current = start.map((value, i) => value + ((next[i] ?? 0) - value) * ease);
      position.current = current;
      setShown(current);
      if (time < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return still() ? target.split(',').map(Number) : shown;
}
