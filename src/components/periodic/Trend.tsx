import { useId, useState, type CSSProperties } from 'react';
import { seriesPath } from '../../lib/seriesPath';

interface Series {
  label: string;
  color: string;
  values: (number | undefined)[];
  average?: number;
}

/** Axes stay still. One clip on the entire plot sweeps across all series,
 * markers and gaps at the same instant, independently of path lengths. */
export function Trend({ series, max, labels, height = 180, unit = '' }: {
  series: Series[]; max: number; labels: string[]; height?: number; unit?: string;
}) {
  const [day, setDay] = useState<number>();
  const [selected, setSelected] = useState<string>();
  const id = useId();
  const width = 640, left = 40, right = 22, top = 14, bottom = height - 25;
  const count = Math.max(1, labels.length);
  const span = width - left - right;
  const x = (i: number) => left + (count === 1 ? .5 : i / (count - 1)) * span;
  const y = (v: number) => top + (1 - Math.min(1, Math.max(0, v / max))) * (bottom - top);
  const cursor = day === undefined ? undefined : Math.min(day, count - 1);
  const every = Math.ceil(count / 10);
  const focus = (i: number) => setDay(Math.min(count - 1, Math.max(0, i)));
  const value = (s: Series, i: number) => s.values[i] === undefined ? '—' : s.values[i] + unit;
  const describe = (i: number) => [labels[i], ...series.map(s => s.label + ' ' + value(s, i))].join(', ');
  const active = series.find(s => s.label === selected);
  const single = series.length === 1;
  return <div className="card glass chart-card">
    {single || <div className="trend-key" role="group" aria-label="Highlight a series">
      {series.map(s => <button key={s.label} type="button" aria-pressed={s === active}
        onClick={() => setSelected(s === active ? undefined : s.label)} style={{ '--ink': s.color } as CSSProperties}>
        <span>{s.label}</span>{' '}<strong>{cursor === undefined ? s.average : value(s, cursor)}</strong>
      </button>)}
      <span>{cursor === undefined ? 'Average' : labels[cursor]}</span>
    </div>}
    <div className="trend-plot" role="slider" tabIndex={0} aria-label={series.map(s => s.label).join(', ')}
      aria-valuemin={1} aria-valuemax={count} aria-valuenow={(cursor ?? 0) + 1} aria-valuetext={describe(cursor ?? 0)}
      onPointerMove={e => {
        const bounds = e.currentTarget.getBoundingClientRect();
        const u = (e.clientX - bounds.left) / bounds.width * width;
        focus(Math.round((u - left) / span * (count - 1)));
      }}
      onPointerLeave={e => { if (!e.currentTarget.matches(':focus-visible')) setDay(undefined); }}
      onFocus={event => { if (event.currentTarget.matches(':focus-visible')) focus(0); }} onBlur={() => setDay(undefined)}
      onKeyDown={e => {
        if (e.key === 'Escape') { setDay(undefined); setSelected(undefined); return; }
        if (e.key === 'Home') focus(0);
        else if (e.key === 'End') focus(count - 1);
        else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') focus((cursor ?? 0) + 1);
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') focus((cursor ?? 0) - 1);
        else return;
        e.preventDefault();
      }}>
      <svg className="line-chart" viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <defs><linearGradient id={id} x2="0" y2="1">
          <stop stopColor={series[0]?.color} stopOpacity=".16" /><stop offset="1" stopColor={series[0]?.color} stopOpacity="0" />
        </linearGradient></defs>
        {[0, max / 2, max].map(tick => <g key={tick}>
          <line className="chart-grid" x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} />
          <text className="chart-tick" x={left - 8} y={y(tick)} textAnchor="end" dominantBaseline="middle">{tick}</text>
        </g>)}
        {labels.map((label, i) => (i === count - 1 || (i % every === 0 && i <= count - 1 - every / 2)) &&
          <text key={i} className="chart-tick" x={x(i)} y={height - 6} textAnchor="middle">{label}</text>)}
        <g className="chart-trace">
          {series.map(line => <g className="trend-series" key={line.label} style={{ color: line.color, opacity: active && active !== line ? .14 : 1 }}>
            {seriesPath(line.values, x, y).map(run => <g key={run.first}>
              {single && <path d={`${run.path} L${x(run.last)} ${bottom} H${x(run.first)} Z`} fill={`url(#${id})`} />}
              <path className="chart-line" d={run.path} />
            </g>)}
            {line.values.map((v, i) => v !== undefined && <circle key={i} cx={x(i)} cy={y(v)} r={i === cursor ? 4 : count > 12 ? 1.8 : 2.6} className="chart-dot" />)}
          </g>)}
        </g>
        {cursor !== undefined && <line x1={x(cursor)} x2={x(cursor)} y1={top} y2={bottom} className="trend-guide" />}
      </svg>
      {single && cursor !== undefined && <output style={{ left: Math.min(90, Math.max(11, x(cursor) * 100 / width)) + '%' }}>
        {labels[cursor]} · {value(series[0]!, cursor)}
      </output>}
    </div>
  </div>;
}
