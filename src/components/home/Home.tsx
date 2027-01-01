import { useMemo, type ReactNode } from 'react';
import { formatMinutes } from '../../lib/day';
import { addMonths, formatDate, startOfMonth } from '../../lib/dates';
import { lifeXp, progress, rankOf, sphereXp, streak } from '../../lib/home';
import { questsIn, questSphereXp, questXp, type Quest, type QuestChange, type QuestEntry } from '../../lib/quests';
import type { MediaEntry } from '../../lib/library';
import type { Period } from '../../lib/periodic';
import type { DayEntry } from '../../lib/rollup';
import { order } from '../periodic/effects';
import { CountUp } from '../periodic/motion';
import { Bar, Section } from '../periodic/parts';
import { QuestBoard } from '../periodic/Quests';
import { openClicks } from '../workspace/clicks';
import { Memento } from './Memento';
import { RecentLibrary } from './RecentLibrary';
import { DEFAULT_HOME_SECTIONS, type HomeSections } from '../../lib/plugins';
import { Spheres } from './Spheres';
import { Averages, Focus, Today } from './Week';
import '../periodic/periodic.css';
import './home.css';

export interface HomeProps {
  sections?: HomeSections;
  statisticsEnabled?: boolean;
  vaultName: string;
  stats: { notes: number; folders: number; images: number };
  /** Today, as the app's clock reads it; everything below counts from it. */
  today: Date;
  /** Today's daily note: its name, and its path when it exists. */
  todayNote: { name: string; path?: string };
  /** Every daily note in the vault, with what it holds. */
  days: DayEntry[];
  /** The day behind a date: its note, if it has one. */
  dayOf: (date: Date) => DayEntry;
  exists: (period: Period, date: Date) => boolean;
  /** What each daily number is out of (5, 10 or 100), read from every day that logged it. */
  scales: Record<string, number>;
  library: MediaEntry[];
  /** From the app's settings; the vault doesn't hold it. */
  birthDate?: Date;
  lifetimeYears?: number;
  rewards?: import('../../lib/rewardRules').RewardSettings;
  onOpenNote: (path: string) => void;
  /** Opens the note of that day, week or month, or creates it with built-in starting text. */
  onOpenPeriod: (period: Period, date: Date, newTab?: boolean) => void;
  /** Every weekly, monthly and mythic quest, their art, and the writes back into their notes. */
  quests: QuestEntry[];
  art: (quest: Quest) => string | undefined;
  onQuestToggle: (quest: Quest) => void;
  onQuestProgress: (quest: Quest, value: number) => void;
  /** A chapter or a deadline from a quest's detail; without it, a card doesn't open its detail. */
  onQuestChange?: (quest: Quest, change: QuestChange) => Promise<string | undefined>;
  onSeeLibrary: () => void;
  onSeeQuests: () => void;
  onSeeStatistics: () => void;
  onEditSpheres?: () => void;
  onSeeSummaries: (newTab: boolean) => void;
  onSeeYear: (year: number, newTab: boolean) => void;
}

const thousands = (n: number) => Math.round(n).toLocaleString('en-US');

/**
 * The vault at a glance, shaped like the Obsidian homepage ("Kaizen cockpit"): the character's
 * level, how much time is left, the last seven days, the life spheres, and the rated shelves.
 * Everything is worked out from the daily notes; nothing here writes to the vault.
 */
export function Home(props: HomeProps) {
  const { days, today, dayOf } = props;
  const sections = props.sections ?? DEFAULT_HOME_SECTIONS;
  const spheres = useMemo(() => sections.spheres ? sphereXp(days, questSphereXp(props.quests), props.rewards) : [],
    [sections.spheres, days, props.quests, props.rewards]);
  const monthYear = today.getFullYear();
  const monthIndex = today.getMonth();
  const month = useMemo(() => startOfMonth(new Date(monthYear, monthIndex, 1)), [monthYear, monthIndex]);
  const thisMonth = useMemo(() => sections.quests ? questsIn(props.quests, month, addMonths(month, 1)) : [], [sections.quests, props.quests, month]);
  const todayEntry = useMemo(() => sections.profile || sections.today ? dayOf(today) : { date: today }, [sections.profile, sections.today, dayOf, today]);
  const shortcuts = props.statisticsEnabled !== false && (
    <nav className="home-shortcuts" aria-label="Insights">
      <button type="button" className="shelf-all" {...openClicks((newTab) => props.onSeeYear(today.getFullYear(), newTab))} data-testid="open-year">Year in review →</button>
      <button type="button" className="shelf-all" {...openClicks(props.onSeeSummaries)} data-testid="open-summaries">Summaries →</button>
      <button type="button" className="shelf-all" onClick={props.onSeeStatistics}>Statistics →</button>
    </nav>
  );
  return (
    <div className="periodic-frame home-frame" data-testid="home">
      {sections.profile ? (
        <Hero {...props} todayEntry={todayEntry} shortcuts={shortcuts} />
      ) : (
        <header className="insights-header home-fallback-head">
          <div>
            <p className="kicker">{props.vaultName}</p>
            <h1>Home</h1>
          </div>
          {shortcuts}
        </header>
      )}
      {sections.memento && <Memento today={today} birth={props.birthDate} years={props.lifetimeYears} i={1} />}
      {(sections.averages || sections.focus || sections.today) && <div className="home-row">
        {sections.averages && <Averages dayOf={dayOf} today={today} scales={props.scales} i={2} />}
        {sections.focus && <Focus dayOf={dayOf} today={today} onOpenNote={props.onOpenNote} i={3} />}
        {sections.today && <Today entry={todayEntry} today={today} todayNote={props.todayNote} exists={props.exists} onOpenPeriod={props.onOpenPeriod} i={4} />}
      </div>}
      {sections.spheres && <Spheres spheres={spheres} i={5} onEdit={props.onEditSpheres} />}
      {sections.quests && <Section
        title={`Quests · ${formatDate(month, 'MMMM')}`}
        note={`${thisMonth.filter(({ quest }) => quest.done).length}/${thisMonth.length} done`}
        action={<button type="button" className="shelf-all" onClick={props.onSeeQuests}>See all quests →</button>}
        i={7}
        testId="home-quests"
      >
        <QuestBoard presets={props.rewards?.questRewards.presets} pageSize={8} quests={thisMonth} art={props.art} today={today} onToggle={props.onQuestToggle} onProgress={props.onQuestProgress} onChange={props.onQuestChange} />
      </Section>}
      {sections.library && <RecentLibrary items={props.library} onOpen={props.onOpenNote} onSeeAll={props.onSeeLibrary} />}
    </div>
  );
}

function Hero({ vaultName, stats, days, today, quests, todayEntry, shortcuts }: HomeProps & { todayEntry: DayEntry; shortcuts?: ReactNode }) {
  const xp = useMemo(() => lifeXp(days, questXp(quests, formatDate(today, 'YYYY-MM-DD'))), [days, quests, today]);
  const run = useMemo(() => streak(days, today), [days, today]);
  const level = progress(xp);
  const totals = todayEntry.day?.totals;
  return (
    <header className="home-hero" style={order(0)} data-testid="home-hero">
      <div className="hero-main">
        <p className="kicker" data-testid="rank">
          {rankOf(level.level)}
        </p>
        <h1 className="hero-title" data-testid="hero-title">
          Level {level.level}
        </h1>
      </div>
      <dl className="hero-stats" data-testid="hero-stats">
        <Stat label="XP to next level" meta={<Bar share={level.share} />}>
          <CountUp value={level.left} format={thousands} />
        </Stat>
        <Stat label="Streak" meta={`best ${run.best}d`}>
          <CountUp value={run.current} format={(n) => `${Math.round(n)}d`} />
        </Stat>
        <Stat label="Life XP" accent>
          <CountUp value={xp} format={thousands} />
        </Stat>
        <Stat label="Today" meta={totals ? `tasks · ${formatMinutes(totals.logged)} logged` : 'no note yet'}>
          {totals ? (
            <>
              <CountUp value={totals.tasksDone} />
              <span className="of">/{totals.tasks}</span>
            </>
          ) : (
            <span className="faint">—</span>
          )}
        </Stat>
      </dl>
      <div className="hero-nav home-vault">
        <span className="home-vault-meta">
          <span data-testid="vault-name">{vaultName}</span>
          <span>
            {stats.notes} notes · {stats.folders} folders · {stats.images} images
          </span>
        </span>
        <span className="nav-space" />
        {shortcuts}
      </div>
    </header>
  );
}

function Stat({ label, meta, accent, children }: { label: string; meta?: ReactNode; accent?: boolean; children: ReactNode }) {
  return (
    <div className="hero-stat">
      <dt className="tile-label">{label}</dt>
      <dd className={accent ? 'hero-stat-value is-accent' : 'hero-stat-value'}>{children}</dd>
      {meta && <dd className="hero-stat-meta">{meta}</dd>}
    </div>
  );
}
