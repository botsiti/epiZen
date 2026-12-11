import { useMemo, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { formatMinutes } from '../../lib/day';
import { buildPomodoroStats, type PomodoroBucket, type PomodoroPeriod } from '../../lib/pomodoroStats';
import type { DayEntry } from '../../lib/rollup';
import type { PomodoroRecord } from '../../lib/timer';
import { useTaskColor } from '../CategoryColors';
import { Donut } from '../periodic/charts';
import { CountUp } from '../periodic/motion';
import './pomodoroStats.css';

const PERIODS: readonly { id: PomodoroPeriod; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'year', label: 'Year' },
];

const pomoWord = (count: number) => (count === 1 ? 'pomodoro' : 'pomodoros');
const pomoShort = (count: number) => (count === 1 ? '1 pomo' : `${count} pomos`);

interface Props {
  days: readonly DayEntry[];
  history?: readonly PomodoroRecord[];
  today: Date;
  vault?: string;
  embedded?: boolean;
  onOpenStatistics?: () => void;
}

/** Visual Pomodoro statistics across Today, Week, Month and Year with category breakdown. */
export function PomodoroStats({ days, history, today, vault, embedded, onOpenStatistics }: Props) {
  const taskColor = useTaskColor();
  const [period, setPeriod] = useState<PomodoroPeriod>('today');
  const [inspectedKey, setInspectedKey] = useState<string>();
  const [hoveredCategory, setHoveredCategory] = useState<string>();
  const [lockedCategory, setLockedCategory] = useState<string>();
  const [showAllCategories, setShowAllCategories] = useState(false);

  const stats = useMemo(() => buildPomodoroStats(days, history, today, vault), [days, history, today, vault]);
  const active = stats.periods[period];
  const activeCategory = lockedCategory ?? hoveredCategory;

  const inspected: PomodoroBucket | undefined = useMemo(() => {
    if (inspectedKey) {
      const found = active.buckets.find((bucket) => bucket.key === inspectedKey);
      if (found) return found;
    }
    const latestWithData = [...active.buckets].reverse().find((bucket) => bucket.count > 0);
    return latestWithData ?? active.buckets.find((bucket) => bucket.isCurrent) ?? active.buckets[0];
  }, [active.buckets, inspectedKey]);

  const switchPeriod = (next: PomodoroPeriod) => {
    setPeriod(next);
    setInspectedKey(undefined);
    setLockedCategory(undefined);
    setHoveredCategory(undefined);
    setShowAllCategories(false);
  };

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = PERIODS[(index + step + PERIODS.length) % PERIODS.length]!;
    switchPeriod(next.id);
    const siblings = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    siblings?.[(index + step + PERIODS.length) % PERIODS.length]?.focus();
  };

  const secondaryRate =
    period === 'today'
      ? `${active.byCategory.length} ${active.byCategory.length === 1 ? 'category' : 'categories'}`
      : period === 'week'
        ? `avg ${active.averagePerDay}/day`
        : `${active.activeDays} active ${active.activeDays === 1 ? 'day' : 'days'}`;

  const visibleCategories = showAllCategories ? active.byCategory : active.byCategory.slice(0, 6);
  const hiddenCount = Math.max(0, active.byCategory.length - visibleCategories.length);

  // Choose clean integer Y-axis guide ticks (0, mid, max).
  const yMax = Math.max(1, active.maxBucketCount);
  const yMid = yMax >= 2 ? Math.ceil(yMax / 2) : undefined;

  const fallbackPeriod = PERIODS.find((item) => item.id !== period && stats.periods[item.id].sessions > 0);

  return (
    <section className={embedded ? "pomo-stats is-embedded" : "card glass pomo-stats"} aria-label="Pomodoro statistics" data-testid="pomodoro-stats">
      {!embedded && <div className="pomo-stats-top">
        <h2 id="pomo-stats-title">Pomodoro statistics</h2>
        {onOpenStatistics && (
          <button type="button" className="pomo-stats-link" onClick={onOpenStatistics}>
            Open Statistics
          </button>
        )}
      </div>}

      <div className="pomo-stats-head">
        <div className="pomo-hero-metric" data-testid="pomo-hero-metric">
          <span className="kicker">{active.windowLabel}</span>
          <div className="pomo-hero-count">
            <strong>
              <CountUp value={active.sessions} />
            </strong>
            <span>{pomoWord(active.sessions)}</span>
          </div>
          <p className="pomo-hero-meta">
            <span className="pomo-hero-duration">{formatMinutes(active.minutes)} focused</span>
            <span aria-hidden="true">·</span>
            <span>{secondaryRate}</span>
          </p>
          {active.byCategory.length > 0 && (
            <div className="pomo-hero-ribbon" aria-hidden="true">
              {active.byCategory.map((cat) => (
                <i key={cat.name} style={{ flexGrow: cat.count, background: taskColor(cat.name) }} />
              ))}
            </div>
          )}
        </div>

        <div className="pomo-period-rail" role="tablist" aria-label="Pomodoro statistics period">
          {PERIODS.map((item, index) => {
            const summary = stats.periods[item.id];
            const selected = period === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                className={selected ? 'pomo-period-tile is-active' : 'pomo-period-tile'}
                onClick={() => switchPeriod(item.id)}
                onKeyDown={(event) => onTabKey(event, index)}
                data-testid={`pomo-period-${item.id}`}
              >
                <span className="pomo-period-label">{item.label}</span>
                <strong className="pomo-period-value">{summary.sessions}</strong>
                <span className="pomo-period-time">{formatMinutes(summary.minutes)}</span>
              </button>
            );
          })}
        </div>
      </div>

      {stats.totalAllTime === 0 ? (
        <div className="pomo-empty-state" data-testid="pomo-stats-empty">
          <p className="pomo-empty-title">Your focus rhythm starts with your first round</p>
          <p className="pomo-empty-copy">Completed Pomodoros and logged focus blocks from your daily notes appear here by day, week, month, year and category.</p>
        </div>
      ) : (
        <>
          <div className="pomo-chart-well">
            <div className="pomo-chart-head">
              <span className="pomo-chart-caption">{active.bucketCaption}</span>
              {inspected && (
                <div className="pomo-chart-inspector" data-testid="pomo-chart-inspector">
                  <strong>{inspected.fullLabel}</strong>
                  <span>
                    {pomoShort(inspected.count)}
                    {inspected.minutes > 0 ? ` · ${formatMinutes(inspected.minutes)}` : ''}
                  </span>
                  {inspected.segments.length > 0 && (
                    <span className="pomo-inspector-cats">
                      {inspected.segments.slice(0, 3).map((seg) => (
                        <span key={seg.category} className="pomo-inspector-cat">
                          <i style={{ background: taskColor(seg.category) }} aria-hidden="true" />
                          {seg.category} {seg.count}
                        </span>
                      ))}
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="pomo-chart-area" data-period={period}>
              <div className="pomo-y-axis" aria-hidden="true">
                <span>{yMax}</span>
                <span>{yMid ?? ''}</span>
                <span>0</span>
              </div>
              <div className="pomo-bars-frame">
                <div className="pomo-gridlines" aria-hidden="true">
                  <span />
                  <span />
                  <span />
                </div>
                <div
                  className={activeCategory ? 'pomo-bars is-filtering' : 'pomo-bars'}
                  style={{ '--cols': active.buckets.length } as CSSProperties}
                  role="group"
                  aria-label={`Pomodoro sessions ${active.bucketCaption.toLowerCase()}`}
                >
                  {active.buckets.map((bucket, index) => {
                    const selected = inspected?.key === bucket.key;
                    const heightPct = bucket.count > 0 ? (bucket.count / yMax) * 100 : 0;
                    const showTopCount = (period === 'week' || period === 'year') && bucket.count > 0;
                    const catDetail = bucket.segments.map((seg) => `${seg.category} ${seg.count}`).join(', ');
                    return (
                      <button
                        key={bucket.key}
                        type="button"
                        className={`pomo-bar-col${selected ? ' is-selected' : ''}${bucket.isCurrent ? ' is-current' : ''}`}
                        aria-label={`${bucket.fullLabel}: ${pomoShort(bucket.count)}, ${formatMinutes(bucket.minutes)}${catDetail ? ` (${catDetail})` : ''}`}
                        aria-pressed={selected}
                        onMouseEnter={() => setInspectedKey(bucket.key)}
                        onFocus={() => setInspectedKey(bucket.key)}
                        onClick={() => setInspectedKey(bucket.key)}
                      >
                        <span className="pomo-bar-slot">
                          {bucket.count > 0 ? (
                            <span
                              className="pomo-bar-stack"
                              style={{ height: `${Math.max(8, heightPct)}%`, '--i': Math.min(index, 10) } as CSSProperties}
                            >
                              {showTopCount && <span className="pomo-bar-count">{bucket.count}</span>}
                              {[...bucket.segments].reverse().map((seg) => {
                                const matches = !activeCategory || activeCategory === seg.category;
                                return (
                                  <i
                                    key={seg.category}
                                    className={matches ? 'pomo-bar-seg' : 'pomo-bar-seg is-dim'}
                                    style={{ flexGrow: seg.count, background: taskColor(seg.category) }}
                                  />
                                );
                              })}
                            </span>
                          ) : (
                            <span className="pomo-bar-stub" aria-hidden="true" />
                          )}
                        </span>
                        <span className="pomo-bar-tick">{bucket.tick ?? ''}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {active.sessions === 0 ? (
            <div className="pomo-period-empty">
              <span>No Pomodoros logged in {active.windowLabel.toLowerCase()} yet.</span>
              {fallbackPeriod && (
                <button type="button" className="quiet-chip" onClick={() => switchPeriod(fallbackPeriod.id)}>
                  View {fallbackPeriod.label.toLowerCase()} ({stats.periods[fallbackPeriod.id].sessions})
                </button>
              )}
            </div>
          ) : (
            <div className="pomo-breakdown">
              <Donut
                size={146}
                width={13}
                parts={active.byCategory.map((cat) => ({
                  color: taskColor(cat.name),
                  value: cat.count,
                  label: `${cat.name}: ${pomoShort(cat.count)} (${formatMinutes(cat.minutes)})`,
                }))}
                center={
                  <>
                    <span className="pomo-donut-value">{formatMinutes(active.minutes)}</span>
                    <span className="pomo-donut-sub">
                      {active.byCategory.length} {active.byCategory.length === 1 ? 'category' : 'categories'}
                    </span>
                  </>
                }
              />

              <div className="pomo-cat-list" role="list" aria-label="Pomodoro sessions by category">
                {visibleCategories.map((cat) => {
                  const locked = lockedCategory === cat.name;
                  const dimmed = Boolean(activeCategory && activeCategory !== cat.name);
                  const pct = Math.round(cat.share * 100);
                  return (
                    <button
                      key={cat.name}
                      type="button"
                      role="listitem"
                      className={`pomo-cat-row${locked ? ' is-locked' : ''}${dimmed ? ' is-dim' : ''}`}
                      aria-pressed={locked}
                      onMouseEnter={() => setHoveredCategory(cat.name)}
                      onMouseLeave={() => setHoveredCategory(undefined)}
                      onClick={() => setLockedCategory((prev) => (prev === cat.name ? undefined : cat.name))}
                      data-testid={`pomo-cat-${cat.name}`}
                    >
                      <span className="pomo-cat-name">
                        <i style={{ background: taskColor(cat.name) }} aria-hidden="true" />
                        <span>{cat.name}</span>
                      </span>
                      <span className="pomo-cat-track" aria-hidden="true">
                        <i style={{ width: `${Math.max(4, pct)}%`, background: taskColor(cat.name) }} />
                      </span>
                      <span className="pomo-cat-meta">
                        <strong>{pomoShort(cat.count)}</strong>
                        <span>{formatMinutes(cat.minutes)}</span>
                        <small>{pct}%</small>
                      </span>
                    </button>
                  );
                })}
                {hiddenCount > 0 && (
                  <button type="button" className="pomo-cat-more" onClick={() => setShowAllCategories(true)}>
                    Show {hiddenCount} more {hiddenCount === 1 ? 'category' : 'categories'}
                  </button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
