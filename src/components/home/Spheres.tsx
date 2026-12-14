import { useId, useState, type CSSProperties } from 'react';
import { sphereProfile, type SphereState } from '../../lib/home';
import { order } from '../periodic/effects';
import './spheres.css';

const count = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const glyphs: Record<string, string> = {
  'Career/Work': 'M4 20h16M6 17v-4m6 4V9m6 8V5M4 10l6-5 4 1 5-4',
  'Health/Fitness': 'M20 12h-5l-2-5-3 10-2-5H3M4 9C4 3 9 2 12 6c4-5 10-2 9 3m-2 6-7 6-7-6',
  'Personal Growth': 'M12 21v-8C12 6 16 4 21 4c0 6-3 9-9 9Zm0 4C5 17 3 13 3 9c5 0 9 3 9 8ZM8 21h8',
  Finance: 'M4 10v8m5-8v8m6-8v8m5-8v8M2 21h20M2 7l10-5 10 5z',
  Spiritual: 'M12 1c1 8 3 10 10 11-7 1-9 3-10 11-1-8-3-10-10-11C9 11 11 9 12 1ZM4 4v2M3 5h2m14 13v2m-1-1h2',
  'Love/Relationship': 'M12 21C9 18 2 14 2 8.5 2 3 9 2 12 7c3-5 10-4 10 1.5C22 14 15 18 12 21Z',
  'Fun/Recreation': 'M9 5h6q4 0 5 4l2 8q0 4-4 1l-3-3H9l-3 3q-4 3-4-1l2-8q1-4 5-4ZM6 10h4M8 8v4m7-1h.5m2-2h.5',
  Social: 'M15 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM4 20c0-8 15-8 15 0M18 5q5 2 1 6m1 4q2 1 2 4',
};
function Mark({ name }: { name: string }) {
  return <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round">
    <path d={Object.hasOwn(glyphs, name) ? glyphs[name] : 'M12 2 21 8 18 19 6 19 3 8ZM3 8h18M8 8l4 11 4-11-4-6Z'} />
  </svg>;
}

const point = (index: number, length: number, radius: number) => {
  const angle = index * 2 * Math.PI / length;
  return { x: 180 + radius * Math.sin(angle), y: 180 - radius * Math.cos(angle) };
};

function ProfileChart({ rows, selected, scale, choose }: {
  rows: SphereState[]; selected: SphereState; scale: number; choose: (name: string) => void;
}) {
  const id = useId();
  const compact = rows.length < 3 || rows.length > 12;
  const coordinates = rows.map((row, i) => point(i, rows.length, 124 * (row.level + row.share) / scale));
  const points = coordinates.map(({ x, y }) => x + ',' + y).join(' ');
  const visible = rows.some(row => row.xp > 0);
  return <svg className="sphere-map" viewBox="0 0 360 360" role="img"
    aria-label={compact ? `${selected.name} progress to next level` : `Life sphere levels on a shared scale up to ${scale}. ${rows.map(r => r.name + ' ' + r.level).join(', ')}`}>
    <defs>
      <radialGradient id={id}>
        <stop stopColor="var(--accent)" stopOpacity=".04" />
        <stop offset="1" stopColor="var(--accent)" stopOpacity=".29" />
      </radialGradient>
    </defs>
    <g fill="none" stroke="var(--hairline-strong)">
      {[.25, .5, .75, 1].map(part => <circle key={part} cx="180" cy="180" r={124 * part} />)}
      <circle cx="180" cy="180" r="131" strokeDasharray="1 7" />
    </g>
    {compact ? <g style={{ color: selected.color }}>
      <circle cx="180" cy="180" r="124" transform="rotate(-90 180 180)" stroke="currentColor" fill="none" strokeWidth="4" pathLength="100" strokeDasharray={`${selected.share * 100} 100`}/>
      <circle cx="180" cy="180" r="91" fill="var(--surface-card)" />
      <text x="180" y="178" fill="currentColor" fontSize="32" textAnchor="middle">Lv {selected.level}</text>
      <text x="180" y="208" fill="var(--text)" textAnchor="middle">{Math.floor(selected.share * 100)}% to next</text>
    </g> : <>
      {rows.map((row, i) => {
        const { x, y } = point(i, rows.length, 124);
        return <path key={row.name} d={`M180 180L${x} ${y}`} stroke={selected === row ? row.color : 'var(--hairline-strong)'} opacity={selected === row ? .7 : 1} />;
      })}
      {visible && <g className="sphere-shape">
        <polygon points={points} fill={`url(#${id})`} stroke="var(--accent)" strokeWidth="1.75" strokeLinejoin="round" />
        {coordinates.map(({ x, y }, i) => {
          const row = rows[i]!;
          const next = coordinates[(i + 1) % rows.length]!;
          return <g key={row.name} fill={row.color}>
            <path d={`M180 180 L${x} ${y} L${next.x} ${next.y}Z`} fillOpacity={row === selected ? '.24' : '.08'}/>
            {selected === row && <circle cx={x} cy={y} r="9" fillOpacity=".15" stroke={row.color} />}
            <circle cx={x} cy={y} r="4" stroke="var(--surface-card)" strokeWidth="1.5"/>
            <circle cx={x} cy={y} r="10" fill="transparent" style={{ cursor: 'pointer' }}
              onPointerEnter={() => choose(row.name)} onClick={() => choose(row.name)}>
              <title>{row.name} · Level {row.level}</title>
            </circle>
          </g>;
        })}
      </g>}
      {rows.map((row, i) => {
        const { x, y } = point(i, rows.length, 155);
        return <g key={row.name} transform={`translate(${x} ${y})`} style={{ color: row.color, cursor: 'pointer' }}
          onClick={() => choose(row.name)} onPointerEnter={() => choose(row.name)}>
          <title>{row.name} · Level {row.level}</title>
          <circle r="19" fill="currentColor" fillOpacity={selected === row ? '.2' : '.055'} stroke="currentColor" strokeOpacity={selected === row ? '.9' : '.25'} />
          <g transform="translate(-9 -9)"><Mark name={row.name}/></g>
        </g>;
      })}
    </>}
  </svg>;
}

/** The radial profile keeps its orientation while the adjacent list ranks
 * exact levels. The selected detail is shared by pointer and keyboard. */
export function Spheres({ spheres, i, onEdit, embedded }: { embedded?: boolean; spheres: SphereState[]; i: number; onEdit?: () => void }) {
  const [selection, select] = useState<string>();
  const { active, ranked, archived, nearest, scale } = sphereProfile(spheres);
  const selected = active.find(s => s.name === selection) ?? nearest ?? active[0];
  const unavailable = spheres.some(s => !Number.isFinite(s.xp));
  return (
    <section className={embedded ? "sphere-profile" : "sphere-profile glass rise"} style={order(i)} data-testid="spheres" aria-label="Life spheres">
      {!embedded && <header>
        <h2>Life spheres</h2>
        {onEdit && <button type="button" className="shelf-all" aria-label="Edit life spheres" onClick={onEdit}>Edit</button>}
      </header>}
      {unavailable ? <p className="empty-line">A reward needs review before levels can be calculated.</p> : selected ? (
        <div className="sphere-layout">
          <ProfileChart rows={active} scale={scale} selected={selected} choose={select} />
          <div className="sphere-ranking">
            <ul>
              {ranked.map(row => <li key={row.name} data-sphere={row.name}>
                <button type="button" style={{ '--tone': row.color } as CSSProperties} aria-pressed={row === selected}
                  onFocus={() => select(row.name)} onPointerEnter={() => select(row.name)} onClick={() => select(row.name)}>
                  <Mark name={row.name} />
                  <span>{row.name}</span>
                  <span className="sphere-xp">{count(row.xp)} XP</span>
                  <strong>Lv {row.level}</strong>
                </button>
              </li>)}
            </ul>
            {nearest ? <div className="sphere-milestone" style={{ '--tone': selected.color } as CSSProperties}>
              <span>{nearest === selected ? 'Closest level up' : 'Next milestone'}</span>
              <strong>{selected.name}</strong>
              <span>{count(selected.left)} XP to Lv {selected.level + 1}</span>
              <meter min="0" max="1" value={selected.share} aria-label={`${selected.name} progress to level ${selected.level + 1}`} />
            </div> : <p className="empty-line">No XP yet. Log time or finish a quest to grow your first sphere.</p>}
          </div>
        </div>
      ) : <p className="empty-line">No active life spheres.</p>}
      {archived.length > 0 && <details className="sphere-history"><summary>Archived spheres ({archived.length})</summary>
        <ul>{archived.map(s => <li key={s.name}><span>{s.name}</span><span>{count(s.xp)} XP</span></li>)}</ul></details>}
    </section>
  );
}
