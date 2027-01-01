import type { CSSProperties, KeyboardEvent, MouseEventHandler, ReactNode } from 'react';
import { longestHabitRun } from '../../lib/rollup';
import type { Category } from '../../lib/categories';
import { formatMinutes } from '../../lib/day';
import type { MediaItem } from '../../lib/media';
import { EditableName } from '../workspace/NoteTitle';
import type { InlineRename } from '../workspace/useInlineRename';
import { VaultImage } from '../VaultImage';
import { CalendarGlyph } from '../calendar/CalendarGlyph';
import { order } from './effects';

/** The top of a page: a small kicker, the period's name in the display face, a line under it, and its way around. */
export function Hero({ name, rename, kicker, title, children, aside, nav }: { name: string; rename?: InlineRename; kicker: string; title: string; children?: ReactNode; aside?: ReactNode; nav: ReactNode }) {
  return (
    <header className="period-heading" data-testid="hero">
      <div className="hero-main">
        <p className="kicker">
          <span>{kicker}</span>
          {name !== title && <span className="hero-name" data-testid="note-title" title={name}>
            {rename ? <EditableName title={name} rename={rename} /> : name}
          </span>}
        </p>
        <h1 className="hero-title" data-testid="hero-title">
          {name === title ? <span data-testid="note-title">{rename ? <EditableName title={name} rename={rename} /> : title}</span> : title}
        </h1>
        {children}
      </div>
      {aside && <div className="hero-aside">{aside}</div>}
      <nav className="hero-nav" aria-label="Period navigation">{nav}</nav>
    </header>
  );
}

/** A way to the next or previous period, or up to the week or month. Faint when that note doesn't exist yet. */
export function NavButton({ label, onClick, onAuxClick, exists, testId, title }: { label: string; onClick: MouseEventHandler<HTMLButtonElement>; onAuxClick?: MouseEventHandler<HTMLButtonElement>; exists: boolean; testId: string; title: string }) {
  const arrow = label === '‹' || label === '›';
  const help = exists ? title : `${title}: no note yet; opening it creates it with built-in starting text`;
  return (
    <button
      type="button"
      className={`nav-chip${arrow ? ' period-arrow' : ''}${exists ? '' : ' is-missing'}`}
      onClick={onClick} onAuxClick={onAuxClick}
      title={help}
      aria-label={arrow ? title : undefined}
      data-testid={testId}
    >
      {arrow ? <CalendarGlyph name={label === '‹' ? 'previous' : 'next'} /> : label}
    </button>
  );
}

/** Arrows move between labels. Activating a tab is deliberate because some
 * panels move focus into a composer as soon as they open. */
export function Tabs<T extends string>({ tabs, active, onChange }: { tabs: readonly T[]; active: T; onChange: (tab: T) => void }) {
  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    let target: number;
    if (event.key === 'ArrowRight') target = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') target = (index + tabs.length - 1) % tabs.length;
    else if (event.key === 'Home') target = 0;
    else if (event.key === 'End') target = tabs.length - 1;
    else return;
    event.preventDefault();
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[target]?.focus();
  }
  return (
    <div className="tabs" role="tablist">
      {tabs.map((tab, index) => (
        <button key={tab} type="button" role="tab" aria-selected={tab === active} tabIndex={tab === active ? 0 : -1}
          className="tab" onKeyDown={(event) => navigate(event, index)} onClick={() => onChange(tab)} data-testid="tab" data-tab={tab}>
          {tab}
        </button>
      ))}
    </div>
  );
}

/** One entry in a period's totals or averages. */
export function Tile({ label, children, meta, i = 0, className, testId, tone }: { label: string; children: ReactNode; meta?: ReactNode; i?: number; className?: string; testId?: string; tone?: string }) {
  return (
    <div className={`tile${className ? ` ${className}` : ''}`} style={{ ...order(i), ...(tone ? ({ '--tone': tone } as CSSProperties) : {}) }} data-testid={testId}>
      <p className="tile-label">{label}</p>
      <div className="tile-value">{children}</div>
      {meta !== undefined && <div className="tile-meta">{meta}</div>}
    </div>
  );
}

/** A section of a page: a label, an optional faint note, and its content. */
export function Section({ title, note, action, children, i = 0, testId }: { title: string; note?: ReactNode; action?: ReactNode; children: ReactNode; i?: number; testId?: string }) {
  return (
    <section className="section rise" style={order(i)} data-testid={testId}>
      <div className="section-head">
        <h2 className="section-title">{title}</h2>
        {note && <span className="section-note">{note}</span>}
        {action && <div className="section-action">{action}</div>}
      </div>
      {children}
    </section>
  );
}

/** A thin bar filled to a share, in a colour. */
export function Bar({ share, color = 'var(--accent)' }: { share: number; color?: string }) {
  return (
    <span className="bar" aria-hidden="true">
      <span style={{ width: `${Math.round(Math.max(0, Math.min(1, share)) * 100)}%`, background: color }} />
    </span>
  );
}

/** Minutes by category: a coloured bar each, longest first, with the time and its share. */
export function CategoryBars({ rows }: { rows: [Category, number][] }) {
  const total = rows.reduce((sum, [, minutes]) => sum + minutes, 0);
  const most = Math.max(1, ...rows.map(([, minutes]) => minutes));
  return (
    <ul className="category-bars" data-testid="category-bars">
      {rows.map(([meta, minutes], i) => (
        <li key={meta.name} className="rise" style={order(i)}>
          <span className="chip-dot" style={{ background: meta.color }} />
          <span className="category-name">{meta.name}</span>
          <span className="category-bar" aria-hidden="true">
            <span style={{ width: `${(minutes / most) * 100}%`, background: meta.color }} />
          </span>
          <span className="category-time">
            {formatMinutes(minutes)}
            <span className="faint"> {total ? Math.round((minutes / total) * 100) : 0}%</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Habits down the side, days across: a lit cell for each tick, a dim one for a miss, a dot where there was no note. */
export function HabitGrid({ habits, labels, colors, month }: {
  habits: { name: string; marks: (boolean | null)[] }[];
  labels: string[];
  colors: string[];
  month?: string;
}) {
  return (
    <div className="habit-grid-frame">
      <div className="habit-grid" style={{ '--days': labels.length } as CSSProperties} data-testid="habit-grid">
        <span />
        {labels.map((label, i) => <span key={i} className="habit-day">{label}</span>)}
        {habits.map((habit, h) => {
          const { length, start } = longestHabitRun(habit.marks);
          const dates = month && length ? ` · ${month} ${labels[start]}${length > 1 ? `–${labels[start + length - 1]}` : ''}` : '';
          const record = `Longest streak · ${length} ${length === 1 ? 'day' : 'days'}${dates}`;
          return <div key={habit.name} className="habit-row" role={month ? 'group' : undefined}
            tabIndex={month ? 0 : undefined} aria-label={month ? `${habit.name} · ${record}` : undefined}>
            <span className="habit-name" title={month ? undefined : habit.name}>{habit.name}</span>
            {habit.marks.map((mark, d) => (
              <span
                key={d}
                className={mark === null ? 'habit-cell is-none' : mark ? 'habit-cell is-done' : 'habit-cell'}
                style={{ '--tone': colors[h], '--i': h * 2 + d } as CSSProperties}
                data-longest={month && d >= start && d < start + length ? '' : undefined}
                title={`${habit.name}, ${labels[d]}: ${mark === null ? 'no note' : mark ? 'done' : 'missed'}`}
              />
            ))}
            {month && <span role="tooltip" className="habit-month-streak"><strong>{habit.name}</strong>{record}</span>}
          </div>;
        })}
      </div>
    </div>
  );
}

/** Album and film covers, with their rating. */
export function Covers({ items, onOpen }: { items: { item?: MediaItem; title: string; kind: string }[]; onOpen: (path: string) => void }) {
  return (
    <ul className="mini-covers" data-testid="mini-covers">
      {items.map(({ item, title, kind }, i) => (
        <li key={`${kind}-${title}-${i}`} className="rise" style={order(i)}>
          <button type="button" className="mini-cover" disabled={!item} onClick={() => item && onOpen(item.path)} title={`${kind}: ${title}`}>
            {item?.cover ? <VaultImage path={item.cover} alt={title} thumbWidth={96} className="mini-cover-image" /> : <span className="mini-cover-blank">{title}</span>}
            <span className="mini-cover-caption">
              <span className="mini-cover-title">{title}</span>
              {item && <span className="mini-cover-rating">{item.rating}</span>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
