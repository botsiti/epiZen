import { useMemo } from 'react';
import { day, formatDate } from '../../lib/dates';
import type { MediaEntry, MediaKind } from '../../lib/library';
import type { QuestEntry } from '../../lib/quests';
import type { RewardSettings } from '../../lib/rewardRules';
import type { YearSelection } from '../../lib/tabs';
import { reviewMonths, yearCompletions, yearLibrary, yearReview } from '../../lib/yearReview';
import { FocusActivity } from '../insights/FocusActivity';
import { aggregateMonthlyHabits, HabitGrid } from '../insights/Insights';
import { openClicks } from '../workspace/clicks';
import { usePluginDisplay } from '../workspace/PluginDisplay';
import { MonthlySummaries, type SummariesProps } from './Summaries';
import { AnnualChart, AnnualBreakdown, AnnualProgress } from './YearStats';
import { YearLibrary } from './YearLibrary';
import { YearWheel } from './YearWheel';
import '../periodic/periodic.css';
import './home.css';
import './yearDashboard.css';

type Props = Pick<SummariesProps, 'today' | 'days' | 'monthOf' | 'scales' | 'onOpenPeriod' | 'onSeeYear'> & {
  selection: YearSelection;
  onSelectionChange: (selection: YearSelection) => void;
  library?: ReadonlyMap<MediaKind, MediaEntry[]>;
  quests?: QuestEntry[];
  rewards?: RewardSettings;
  showHabits: boolean;
  onOpenNote: (path: string, newTab: boolean) => void;
};

function jump(id: string) {
  const section = document.getElementById(id);
  section?.focus({ preventScroll: true });
  section?.scrollIntoView({ block: 'start' });
}

export function YearDashboard({ today, selection, days, monthOf, scales = {}, library, quests, rewards,
  showHabits, onOpenNote, onOpenPeriod, onSelectionChange, onSeeYear }: Props) {
  const { year } = selection;
  const { sections } = usePluginDisplay('statistics');
  const months = useMemo(() => reviewMonths(year, days, monthOf), [year, days, monthOf]);
  const { total, best, expenses, invalidSpending, dayOf } = useMemo(() => yearReview(year, months), [year, months]);
  const media = useMemo(() => library && yearLibrary(year, library), [library, year]);
  const completed = useMemo(() => quests && yearCompletions(year, quests), [quests, year]);
  const monthCount = months.filter(row => row.note.path).length;
  const hasDays = total.noted > 0;
  const calendarMonths = useMemo(() => months.map(row => row.month), [months]);
  const yearEnd = useMemo(() => day(year, 11, 31), [year]);
  const { habitCounts } = useMemo(() => aggregateMonthlyHabits(total.days, calendarMonths, yearEnd), [total, calendarMonths, yearEnd]);
  const hasHabits = showHabits && sections.habits && total.habits.length > 0;
  function changeYear(next: number) {
    return openClicks(newTab => {
      if (newTab) onSeeYear(next, true);
      else if (year !== next) onSelectionChange({ year: next, expandedMonths: [] });
    });
  }
  return <div className="periodic-frame year-dashboard" data-testid="year-dashboard">
    <header className="year-heading" id="year-top" tabIndex={-1}>
      <div>
        <p className="kicker">Year in review</p>
        <h1>{year}</h1>
      </div>
      <nav className="summaries-year" aria-label="Review year">
        <button type="button" className="shelf-all" aria-label="Previous review year" disabled={year <= 1000} {...changeYear(year - 1)}>←</button>
        <button type="button" className="shelf-all" {...changeYear(today.getFullYear())}>This year</button>
        <button type="button" className="shelf-all" aria-label="Next review year" disabled={year >= 9999} {...changeYear(year + 1)}>→</button>
      </nav>
    </header>
    <div key={year} className="year-sections">
      <nav className="year-index" aria-label="Year sections">
        {hasDays && <button type="button" onClick={() => jump('year-statistics')}>Statistics</button>}
        <button type="button" onClick={() => jump('year-wheel')}>Wheel of Life</button>
        {media && <button type="button" onClick={() => jump('year-library')}>Library <span>{media.length}</span></button>}
        {hasDays && sections.activity && <button type="button" onClick={() => jump('year-activity')}>Activity</button>}
        {hasHabits && <button type="button" onClick={() => jump('year-habits')}>Habits</button>}
        <button type="button" onClick={() => jump('year-months')}>Monthly summaries <span>{monthCount}/12</span></button>
      </nav>
      {hasDays ? <>
        <AnnualChart months={months} total={total} best={best} onMonth={(row, newTab) => {
          if (newTab && row.note.path) onOpenPeriod('month', row.month, true);
          else jump(`review-month-${formatDate(row.month, 'YYYY-MM')}`);
        }} />
        <AnnualBreakdown total={total} months={months} scales={scales} />
      </> : <p className="glass year-empty">No daily notes recorded in {year}.</p>}
      <YearWheel months={months} value={selection.wheel} onOpen={onOpenNote}
        onChange={wheel => onSelectionChange({ ...selection, wheel })} />
      {media && <YearLibrary items={media} year={year} onOpen={onOpenNote} />}
      {completed && <AnnualProgress days={total.days} completed={completed} rewards={rewards} onOpen={onOpenNote} />}
      {hasDays && sections.activity && <FocusActivity today={today} year={year} dayOf={dayOf} onOpenNote={onOpenNote} />}
      {hasHabits && <section className="year-panel glass" id="year-habits" tabIndex={-1}>
        <div className="year-panel-head"><h2>Habits</h2><span>Days completed out of calendar days</span></div>
        <HabitGrid today={yearEnd} counts={habitCounts} months={calendarMonths} habitNames={total.habits.map(habit => habit.name)} />
      </section>}
      <section id="year-months" tabIndex={-1}>
        <div className="year-panel-head"><h2>Monthly summaries</h2>
          <button type="button" className="shelf-all" onClick={() => jump('year-top')}>Back to top ↑</button>
        </div>
        {expenses.length > 0 && <p className="year-expenses">Recorded expenses {expenses.map(({ currency, amount }) =>
          <strong key={currency}>{amount.toLocaleString('en-US', { maximumFractionDigits: 2 })} {currency || '· no currency'}</strong>)}</p>}
        {invalidSpending > 0 && <p className="year-expenses">Some spending entries could not be included. Check the marked months below.</p>}
        <MonthlySummaries rows={months} selection={selection} onSelectionChange={next => onSelectionChange({ ...selection, ...next })} onOpenPeriod={onOpenPeriod} scales={scales} />
      </section>
    </div>
  </div>;
}
