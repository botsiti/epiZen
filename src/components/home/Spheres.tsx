import { useId, useMemo, useState, type CSSProperties } from 'react';
import { sphereProfile, type SphereState } from '../../lib/home';
import { order } from '../periodic/effects';
import { SphereSymbol } from '../SphereSymbol';
import './spheres.css';

const xpFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
type Display = 'Balance' | 'Progress';
interface ChartProps {
  rows: SphereState[];
  selected: SphereState;
  choose: (name: string) => void;
}

const point = (index: number, length: number, radius: number) => {
  const angle = index * 2 * Math.PI / length;
  return { x: 180 + radius * Math.sin(angle), y: 180 - radius * Math.cos(angle) };
};

// A fixed axis per sphere keeps the shape comparable as the ranking changes.
function Balance({ rows, selected, scale, choose }: ChartProps & { scale: number }) {
  const id = useId();
  const axes = useMemo(() => rows.map((row, i) => ({
    row,
    end: point(i, rows.length, 138),
    mark: point(i, rows.length, 161),
    value: point(i, rows.length, 138 * (row.level + row.share) / scale),
  })), [rows, scale]);
  const points = axes.map(({ value }) => value.x + ',' + value.y).join(' ');
  const visible = rows.some(row => row.xp > 0);
  return <svg className="sphere-map" viewBox="0 0 360 360" role="img"
    aria-label={`Life sphere levels on a shared scale up to ${scale}. ${rows.map(r => r.name + ' ' + r.level).join(', ')}`}>
    <defs>
      <linearGradient id={id} x2="0" y2="1">
        <stop stopColor="var(--accent)" stopOpacity=".4" />
        <stop offset="1" stopColor="var(--accent)" stopOpacity=".07" />
      </linearGradient>
    </defs>
    <g fill="none" stroke="var(--hairline-strong)">
      {[.25, .5, .75, 1].map(part => <circle key={part} cx="180" cy="180" r={138 * part} opacity={part === 1 ? 1 : .65} />)}
      {axes.map(({ row, end }) => <path key={row.name} d={`M180 180L${end.x} ${end.y}`}
        stroke={selected === row ? row.color : 'var(--hairline-strong)'} opacity={selected === row ? .8 : .55} />)}
    </g>
    {visible && <polygon points={points} fill={`url(#${id})`} stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" />}
    {axes.map(({ row, mark, value }) => (
      <g key={row.name} style={{ color: row.color, cursor: 'pointer' }} onClick={() => choose(row.name)} onPointerEnter={() => choose(row.name)}>
        <title>{row.name} · Level {row.level}</title>
        {visible && <g fill="currentColor">
          {selected === row && <circle cx={value.x} cy={value.y} r="11" fillOpacity=".22" />}
          <circle cx={value.x} cy={value.y} r={selected === row ? 6 : 4.5} stroke="var(--surface-card)" strokeWidth="1.5" />
          <circle cx={value.x} cy={value.y} r="12" fill="transparent" />
        </g>}
        <g transform={`translate(${mark.x} ${mark.y})`}>
          <circle r="18" fill="currentColor" fillOpacity={selected === row ? .15 : 0} />
          <g transform="translate(-11 -11)"><SphereSymbol name={row.name} size={22} /></g>
        </g>
      </g>
    ))}
  </svg>;
}

const percent = (row: SphereState) => row.share > 0 && row.share < .01 ? '<1%' : Math.floor(row.share * 100) + '%';

// The outermost ring matches the first row. Small or very large sets get
// one readable ring for the selected sphere instead of a crowded comparison.
function ProgressRings({ rows, selected, choose }: ChartProps) {
  const width = Math.min(20, 100 / rows.length - 3);
  return <svg className="sphere-map sphere-rings" viewBox="0 0 360 360" role="img"
    aria-label={`${selected.name} progress to next level, ${percent(selected)}`}>
    {rows.map((row, i) => {
      const radius = 154 - i * (width + 3);
      return <g key={row.name} transform="rotate(-90 180 180)" fill="none" stroke={row.color}
        strokeWidth={width} style={{ cursor: 'pointer' }} onClick={() => choose(row.name)} onPointerEnter={() => choose(row.name)}>
        <title>{row.name} · {percent(row)} to level {row.level + 1}</title>
        <circle cx="180" cy="180" r={radius} strokeOpacity={selected === row ? .29 : .12} />
        {row.share > 0 && <circle cx="180" cy="180" r={radius} pathLength="100" strokeLinecap="round"
          strokeOpacity={selected === row ? 1 : .78} strokeDasharray={`${row.share * 100} 100`} />}
      </g>;
    })}
    <g transform="translate(166 140)" style={{ color: selected.color }}><SphereSymbol name={selected.name} size={28} /></g>
    <text x="180" y="204" fill="var(--text)" fontSize="30" fontWeight="600" textAnchor="middle">{percent(selected)}</text>
  </svg>;
}

export function Spheres({ spheres, i, onEdit, embedded }: { embedded?: boolean; spheres: SphereState[]; i: number; onEdit?: () => void }) {
  const [selection, select] = useState<string>();
  const [display, setDisplay] = useState<Display>('Balance');
  const { active, ranked, archived, nearest, scale } = useMemo(() => sphereProfile(spheres), [spheres]);
  const selected = active.find(s => s.name === selection) ?? nearest ?? active[0];
  const unavailable = spheres.some(s => !Number.isFinite(s.xp));
  const compare = !unavailable && active.length >= 3 && active.length <= 12;
  const balance = compare && display === 'Balance';
  return (
    <section className={embedded ? 'sphere-profile' : 'sphere-profile glass rise'} style={order(i)} data-testid="spheres" aria-label="Life spheres">
      {(!embedded || compare) && <header>
        {!embedded && <h2>Life spheres</h2>}
        {compare && <div className="sphere-views" role="group" aria-label="Life sphere chart">
          {(['Balance', 'Progress'] as const).map(mode => <button key={mode} type="button" aria-pressed={display === mode} onClick={() => setDisplay(mode)}>{mode}</button>)}
        </div>}
        {onEdit && <button type="button" className="sphere-edit" aria-label="Edit life spheres" onClick={onEdit}>Edit</button>}
      </header>}
      {unavailable ? <p className="empty-line">A reward needs review before levels can be calculated.</p> : selected ? (
        <div className="sphere-layout">
          <div className="sphere-plot">
            {balance ? <Balance rows={active} scale={scale} selected={selected} choose={select} />
              : <ProgressRings rows={compare ? ranked : [selected]} selected={selected} choose={select} />}
            {nearest ? <div className="sphere-milestone" style={{ '--tone': selected.color } as CSSProperties}>
              <strong>{selected.name}</strong>
              <span>{nearest === selected ? 'Closest level up' : 'Next milestone'}</span>
              <meter min="0" max="1" value={selected.share} aria-label={`${selected.name} progress to level ${selected.level + 1}`} />
              <span>{xpFormat.format(selected.left)} XP to Lv {selected.level + 1}</span>
            </div> : <p className="empty-line">No XP yet. Log time or finish a quest to grow your first sphere.</p>}
          </div>
          <div className="sphere-ranking" data-progress={!balance}>
            <ul>
              {ranked.map(row => <li key={row.name} data-sphere={row.name}>
                <button type="button" style={{ '--tone': row.color } as CSSProperties} aria-pressed={row === selected}
                  onFocus={() => select(row.name)} onPointerEnter={() => select(row.name)} onClick={() => select(row.name)}>
                  <SphereSymbol name={row.name} />
                  <span className="sphere-name">{row.name}</span>
                  <span className="sphere-xp">{xpFormat.format(row.xp)} XP</span>
                  <strong>Lv {row.level}</strong>
                  {!balance && <span className="sphere-percent">{percent(row)}</span>}
                </button>
              </li>)}
            </ul>
          </div>
        </div>
      ) : <p className="empty-line">No active life spheres.</p>}
      {archived.length > 0 && <details className="sphere-history"><summary>Archived spheres ({archived.length})</summary>
        <ul>{archived.map(s => <li key={s.name}><span>{s.name}</span><span>{xpFormat.format(s.xp)} XP</span></li>)}</ul></details>}
    </section>
  );
}
