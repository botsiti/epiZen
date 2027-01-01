import { metricColor, metricMean, metricStatus } from '../../lib/metricStatus';
import { useMemo } from 'react';
import { formatDate } from '../../lib/dates';
import { formatMinutes } from '../../lib/day';
import { spendingLabel } from '../../lib/monthlyReview';
import { DEFAULT_LIFETIME_YEARS, memento } from '../../lib/home';
import type { DayEntry } from '../../lib/rollup';
import { reviewMonths, type MonthLookup, type ReviewMonth } from '../../lib/yearReview';
import type { Period } from '../../lib/periodic';
import '../periodic/periodic.css';
import type { SummarySelection } from '../../lib/tabs';
import { openClicks } from '../workspace/clicks';
import './summaries.css';

export interface SummariesProps {
  today: Date;
  days: DayEntry[];
  birthDate?: Date;
  lifetimeYears?: number;
  monthOf: MonthLookup;
  onSeeYear: (year: number, newTab: boolean) => void;
  scales?: Record<string, number>;
  onOpenPeriod: (period: Period, date: Date, newTab?: boolean) => void;
  selection?: SummarySelection;
  onSelectionChange: (selection: SummarySelection) => void;
}

/** Each month has its own note and a rollup of its daily notes; nothing here writes to the vault. */
export function Summaries({
  today, days, birthDate, lifetimeYears = DEFAULT_LIFETIME_YEARS, monthOf, onOpenPeriod, scales = {},
  selection, onSelectionChange, onSeeYear,
}: SummariesProps) {
  const year = selection?.year ?? today.getFullYear();
  function setYear(next: number) {
    if (next !== year) onSelectionChange({ year: next, expandedMonths: [] });
  }
  const rows = useMemo(() => reviewMonths(year, days, monthOf), [year, days, monthOf]);
  const { spans, life } = memento(today, birthDate, lifetimeYears);

  return <div className="periodic-frame summaries" data-testid="summaries-page">
    <header className="summaries-header"><h1>Summaries</h1><p>Monthly reflections, decisions and daily averages.</p></header>
    <div className="summaries-progress" aria-label="Time in perspective">
      {spans.slice(0, 2).map((span) => <ProgressCard key={span.label} label={span.label} share={span.share} detail={`${span.daysLeft} days left`} />)}
      <ProgressCard label="Lifetime" share={life?.share} detail={life ? `${lifetimeYears}-year lifetime · ${life.daysLeft.toLocaleString()} days left` : 'Add a birth date in Homepage settings'} />
    </div>
    <div className="summaries-toolbar"><div><h2>{year}</h2></div><div className="summaries-year" aria-label="Summary year">
      <button type="button" className="shelf-all" data-testid="summary-year-review" {...openClicks((newTab) => onSeeYear(year, newTab))}>Year in review →</button>
      <button type="button" className="shelf-all" aria-label="Previous summary year" disabled={year <= 1000} onClick={() => setYear(year - 1)}>←</button>
      <button type="button" className="shelf-all" onClick={() => setYear(today.getFullYear())}>This year</button>
      <button type="button" className="shelf-all" aria-label="Next summary year" disabled={year >= 9999} onClick={() => setYear(year + 1)}>→</button>
    </div></div>
    <MonthlySummaries rows={rows} selection={selection ?? { year, expandedMonths: [] }} onSelectionChange={onSelectionChange} onOpenPeriod={onOpenPeriod} scales={scales} />
  </div>;
}

export function MonthlySummaries({ rows, selection, onSelectionChange, onOpenPeriod, scales = {} }: {
  rows: ReviewMonth[];
  selection: SummarySelection;
} & Pick<SummariesProps, 'onOpenPeriod' | 'onSelectionChange' | 'scales'>) {
  const { year, expandedMonths } = selection;
  function toggleMonth(index: number) {
    onSelectionChange({
      year,
      expandedMonths: expandedMonths.includes(index) ? expandedMonths.filter((i) => i !== index) : [...expandedMonths, index],
    });
  }
  return <div className="summaries-list">{rows.map(({ month, total, note, summary, decisions, spending }, index) => {
      const name = formatDate(month, 'MMMM');
      const key = formatDate(month, 'YYYY-MM');
      const reflection = summary?.problem ?? summary?.value.trim();
      const decisionText = decisions?.problem ?? decisions?.value.trim();
      const expanded = expandedMonths.includes(index);
      const label = summary?.problem || decisions?.problem ? 'Check month note'
        : reflection && decisionText ? 'Reflection & decisions' : decisionText ? 'Decisions' : 'Reflection';
      const open = (newTab: boolean) => onOpenPeriod('month', month, newTab);
      const focusTime = total.noted ? formatMinutes(total.totals.logged) : '—';
      const expenses = spending?.problem ? 'Check month note' : spendingLabel(spending?.value ?? '');
      const xp = total.noted ? total.totals.xp.toLocaleString('en-US') : '—';
      return <article className="summaries-month glass" id={`review-month-${key}`} tabIndex={-1} key={key} data-testid="summary-month" data-month={key}
        onClick={(event) => {
          // The buttons handle their own clicks. Only existing notes can open from the rest of the row.
          if (note.path && event.metaKey && !event.defaultPrevented) open(true);
        }}>
        <div className="summaries-month-head">
          <h3 id={`month-${key}`}><span className="summaries-month-number" aria-hidden="true">{formatDate(month, 'MM')}</span>{name}</h3>
          {reflection || decisionText ? (
            <button type="button" className="summaries-toggle" aria-label={`${name} ${label.toLowerCase()}`}
              aria-expanded={expanded} aria-controls={`review-${key}`}
              {...openClicks((newTab) => newTab && note.path ? open(true) : toggleMonth(index))}>
              <span className={expanded ? 'chevron is-open' : 'chevron'} aria-hidden="true" />
              {label}
            </button>
          ) : (
            <span className="summaries-empty" title={note.ambiguous ? 'Choose which note represents this month in Settings.' : undefined}>
              {note.path ? 'No reflection written yet.' : note.ambiguous ? 'Multiple monthly notes' : 'No monthly note yet.'}
            </span>
          )}
        </div>
        <div className="summaries-metrics" aria-label={`${name} statistics`}>
          <div className="summaries-time"><span>Focus time</span><strong title={focusTime}>{focusTime}</strong></div>
          <div className="summaries-spending"><span>Expenses</span><strong title={expenses}>{expenses}</strong></div>
          <div className="summaries-xp"><span>XP</span><strong title={xp}>{xp}</strong></div>
          {METRICS.map(([label, key]) => {
            const value = metricMean(total.days, key);
            if (value === undefined) return null;
            const scale = scales[key] ?? 5;
            return <div key={key} data-metric={key} data-status={metricStatus(key, value, scale)} style={{ gridArea: key }}>
              <span>{label}</span>
              <strong style={{ color: metricColor(key, value, scale) }}>{Number(value.toFixed(2))}{key === 'sleep' && 'h'}</strong>
            </div>;
          })}
        </div>
        <button type="button" className="shelf-all summaries-open" aria-describedby={`month-${key}`} {...openClicks(open)}
          title={note.path ? `Open ${name} · ⌘-click to open in a new tab` : undefined}>
          {note.path ? 'Open month' : note.ambiguous ? 'Choose month note' : 'Create month'}
        </button>
        {(reflection || decisionText) && <div className="summaries-review" id={`review-${key}`} hidden={!expanded}>
          {expanded && reflection && <div><h4 className="summaries-eyebrow">Reflection</h4><p>{reflection}</p></div>}
          {expanded && decisionText && <div><h4 className="summaries-eyebrow">Decisions</h4><p>{decisionText}</p></div>}
        </div>}
      </article>;
    })}</div>;
}

const METRICS = [['Mood', 'mood'], ['Energy', 'energy'], ['Focus', 'focus'], ['Social', 'soc'], ['Sleep', 'sleep']] as const;

function ProgressCard({ label, share, detail }: { label: string; share?: number; detail: string }) {
  return <div className="summaries-progress-card glass"><span className="summaries-eyebrow">{label}</span><strong>{share === undefined ? '—' : `${(share * 100).toFixed(1)}%`}</strong><div className="summaries-progress-track" aria-hidden="true"><i style={{ width: `${(share ?? 0) * 100}%` }} /></div><small>{detail}</small></div>;
}
