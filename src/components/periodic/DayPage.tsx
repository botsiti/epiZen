import { NoteViewToggle } from '../editor/NoteViewToggle';
import { SynthesisTrigger } from '../editor/SynthesisIcon';
import { useAutosave } from '../useAutosave';
import { PluginAppearance, PluginSurface, usePluginDisplay } from '../workspace/PluginDisplay';
import { lazy, Suspense, memo, useCallback, useId, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { HabitIcon } from '../habits/HabitIcon';
import { HabitValueControl } from '../habits/HabitValueControl';
import { habitTone } from '../../lib/habitStyle';
import { habitNameKey, withHabits } from '../../lib/habits';
import { metricColor, metricStatus } from '../../lib/metricStatus';
import { useTaskColor } from '../CategoryColors';
import { habitColor, METRICS } from '../../lib/categories';
import { noteTitle } from '../../lib/links';
import { visibleTasks } from '../../lib/dailyVisibility';
import { addDays, formatDate, isoWeek, sameDay, startOfMonth, startOfWeek, today } from '../../lib/dates';
import { sessionTaskLine, type SessionTime } from '../../lib/timer';
import { formatMinutes, parseDay, type Day, type DayTask } from '../../lib/day';
import type { ThoughtRecord } from '../../lib/cbt';
import { missingFromDay } from '../../lib/rollup';
import { Donut, Ring, Segments } from './charts';
import { order } from './effects';
import { CountUp } from './motion';
import { Bar, Hero, NavButton, Section, Tabs, Tile } from './parts';
import { questsIn } from '../../lib/quests';
import { QuestBoard } from './Quests';
import { FocusMenu } from '../calendar/FocusMenu';
import { DeleteTask, EditTask } from '../calendar/TaskDialogs';
import { DailyActivitySection } from './DailyActivity';
import { DailyTasksView } from './DailyTasks';
import { TaskFocusControl } from './TaskFocusControl';
import { Tags, ThoughtWizard } from './ThoughtWizard';
import type { PeriodicActions, PeriodicSpec } from './types';
import { SleepField } from './SleepField';
import { checkInSettings, CHECK_INS, DEFAULT_LANGUAGE_SETTINGS } from '../../lib/plugins';
import type { LanguageLesson, StudyNoteProposal } from '../../lib/language';
import { DailyEssayCard } from '../language/DailyEssayCard';
import type { LanguageTabFocus } from '../language/LanguageTab';
const LazyLanguageTab = lazy(() => import('../language/LanguageTab').then((m) => ({ default: m.LanguageTab })));

const TABS = ['Overview', 'Tasks', 'Habits', 'Quests', 'CBT', 'Language'] as const;
type Tab = (typeof TABS)[number];
// The tab last shown, so the next day opens on it too. Kept for the session only.
let lastTab: Tab = 'Overview';
const EMPTY_LANGUAGE_PATHS: readonly string[] = [];
const EMPTY_LANGUAGE_TEXTS: ReadonlyMap<string, string> = new Map();
const DEFAULT_LANGUAGE_AI_CONFIG = { enabled: false, provider: 'codex', model: 'gpt-6.1-sol', effort: 'default' } as const;

interface Props {
  spec: PeriodicSpec;
  /** The note's vault path. */
  path: string;
  /** The daily note's text as it is now. */
  text: string;
  actions: PeriodicActions;
}

/** A daily note as a page: how the day went, from the note's own text. */
export function DayPage({ spec, path, text, actions }: Props) {
  const sourceDay = useMemo(() => withHabits(spec.scoredDay?.text === text ? spec.scoredDay.day : parseDay(text), spec.habits ?? [], spec.date, today()), [text, spec.scoredDay, spec.habits, spec.date]);
  const day = useMemo(() => {
    if (!spec.calendarOnlyCategories?.length) return sourceDay;
    return { ...sourceDay, tasks: visibleTasks(sourceDay.tasks, spec.calendarOnlyCategories) };
  }, [sourceDay, spec.calendarOnlyCategories]);
  const display = usePluginDisplay('periodic');
  const [tab, setTab] = useState<Tab>(display.defaultView === 'Remember last tab' ? lastTab : display.defaultView as Tab);
  const [seenThoughtRecord, setSeenThoughtRecord] = useState<number>();
  if (spec.focusThoughtRecord !== undefined && spec.focusThoughtRecord !== seenThoughtRecord) {
    setSeenThoughtRecord(spec.focusThoughtRecord);
    if (spec.features?.thoughtRecords !== false) setTab('CBT');
  }
  const language = Boolean(spec.features?.language);
  const [localLanguageFocus, setLocalLanguageFocus] = useState<LanguageTabFocus>();
  const localLanguageToken = useRef(10000);
  const [seenActivityFocus, setSeenActivityFocus] = useState(spec.focusActivity);
  if (spec.focusActivity !== undefined && spec.focusActivity !== seenActivityFocus) {
    setSeenActivityFocus(spec.focusActivity);
    setTab('Overview');
  }
  const [seenLanguageFocus, setSeenLanguageFocus] = useState<number>();
  if (spec.focusLanguage !== undefined && spec.focusLanguage.token !== seenLanguageFocus) {
    setSeenLanguageFocus(spec.focusLanguage.token);
    setLocalLanguageFocus(undefined);
    if (language) setTab('Language');
  }
  const effectiveLanguageFocus = localLanguageFocus ?? spec.focusLanguage;
  const choose = useCallback((next: Tab) => {
    lastTab = next;
    setTab(next);
  }, []);
  const openLessonInLanguageTab = useCallback((lesson: LanguageLesson, studyNoteProposal?: StudyNoteProposal) => {
    localLanguageToken.current += 1;
    setLocalLanguageFocus({
      token: localLanguageToken.current,
      mode: lesson.mode,
      lessonPath: lesson.path,
      ...(studyNoteProposal ? { studyNoteProposal } : {}),
    });
    choose('Language');
  }, [choose]);
  // The thought-record wizard: open on a record to edit it, or on nothing for a new one.
  const [wizard, setWizard] = useState<{ record?: ThoughtRecord }>();
  const [seenStart, setSeenStart] = useState<number>();
  if (spec.startThoughtRecord !== undefined && spec.startThoughtRecord !== seenStart) {
    setSeenStart(spec.startThoughtRecord);
    if (spec.features?.thoughtRecords !== false && !wizard) setWizard({});
  }
  const habits = spec.features?.habits !== false;
  const thoughtRecords = spec.features?.thoughtRecords !== false;
  const questsEnabled = spec.features?.quests !== false;
  const tabs = useMemo(
    () => TABS.filter((item) => (habits || item !== 'Habits') && (thoughtRecords || item !== 'CBT') && (questsEnabled || item !== 'Quests') && (language || item !== 'Language')),
    [habits, thoughtRecords, questsEnabled, language],
  );
  const activeTab = tabs.includes(tab) ? tab : 'Overview';
  const { date } = spec;
  const done = day.numbers.done;
  const monday = startOfWeek(date);
  const month = startOfMonth(date);
  const isToday = sameDay(date, today());
  const canFocus = spec.focusToday ? sameDay(date, spec.focusToday) : isToday;
  const session = actions.focusEnabled !== false && spec.focusSession;
  const line = session ? sessionTaskLine(session.task, sourceDay.tasks, path, date) : undefined;
  const taskActions = useMemo(
    () => (session && line !== undefined ? { ...actions, activeFocus: { line, session } } : actions),
    [actions, session, line],
  );

  return (
    <article className="periodic" data-testid="periodic" data-period="day" data-path={path}>
      <Hero
        name={noteTitle(path)} rename={actions.rename}
        kicker={`${formatDate(date, 'dddd')} · Week ${isoWeek(date).week} · ${formatDate(date, 'YYYY')}`}
        title={formatDate(date, 'D MMMM')}
        aside={
          <Ring value={done ?? 0} max={100} size={96} width={6}>
            <span className="ring-number">{done === undefined ? '—' : <CountUp value={done} format={(n) => `${Math.round(n)}%`} />}</span>
            <span className="ring-label">Plan done</span>
          </Ring>
        }
        nav={
          <>
            <NavButton label="‹" title="The day before" onClick={() => actions.onOpenPeriod('day', addDays(date, -1))} exists={spec.exists('day', addDays(date, -1))} testId="nav-prev" />
            <NavButton label="›" title="The day after" onClick={() => actions.onOpenPeriod('day', addDays(date, 1))} exists={spec.exists('day', addDays(date, 1))} testId="nav-next" />
            <NavButton label={`Week ${isoWeek(date).week}`} title="This week's note" onClick={() => actions.onOpenPeriod('week', monday)} exists={spec.exists('week', monday)} testId="nav-week" />
            <NavButton label={formatDate(date, 'MMMM')} title="This month's note" onClick={() => actions.onOpenPeriod('month', month)} exists={spec.exists('month', month)} testId="nav-month" />
            {!isToday && <NavButton label="Today" title="Today's note" onClick={() => actions.onOpenPeriod('day', today())} exists={spec.exists('day', today())} testId="nav-today" />}
            <span className="nav-space" />
            <span className="period-tools">
              {thoughtRecords && <button type="button" className="nav-chip" onClick={() => setWizard({})} data-testid="hero-record">
                Thought record
              </button>}
              {actions.onOpenSynthesis && <SynthesisTrigger onClick={actions.onOpenSynthesis} active={actions.synthesisActive} />}
              <NoteViewToggle editing={false} onClick={actions.onEdit} />
            </span>
          </>
        }
      >
        <Summary key={path} path={path} text={day.summary} onSave={actions.onSetSummary} />
        {day.important && (
          <p className="hero-important" data-testid="important">
            <span className="kicker">Important</span> {day.important}
          </p>
        )}
      </Hero>

      {isToday && <YesterdayGaps spec={spec} onOpen={() => actions.onOpenPeriod('day', addDays(date, -1))} />}

      <Tabs tabs={tabs} active={activeTab} onChange={choose} />
      <div className="tab-panel" key={activeTab}>
        {activeTab === 'Overview' && (
          <Overview
            day={day}
            spec={spec}
            actions={taskActions}
            isToday={canFocus}
            onOpenLanguageLesson={openLessonInLanguageTab}
          />
        )}
        {activeTab === 'Tasks' && <TasksTab day={day} spec={spec} actions={taskActions} isToday={canFocus} />}
        {activeTab === 'Habits' && <HabitsTab day={day} spec={spec} actions={actions} />}
        {activeTab === 'Quests' && (
          <QuestBoard presets={spec.questPresets} quests={questsIn(spec.quests, date, addDays(date, 1))} art={spec.art} today={today()} onToggle={actions.onQuestToggle} onProgress={actions.onQuestProgress} onChange={actions.onQuestChange} />
        )}
        {activeTab === 'CBT' && thoughtRecords && <StreamTab day={day} actions={actions} thoughtRecords={thoughtRecords} onOpen={(record) => setWizard({ record })} />}
        {activeTab === 'Language' && language && (
          <PluginSurface id="language">
            <Suspense fallback={null}><LazyLanguageTab
              date={formatDate(date, 'YYYY-MM-DD')}
              dailyNotePath={path}
              dailyNoteTitle={noteTitle(path)}
              vaultRoot={spec.language?.vaultRoot ?? ''}
              settings={spec.language?.settings ?? DEFAULT_LANGUAGE_SETTINGS}
              aiConfig={spec.language?.aiConfig ?? DEFAULT_LANGUAGE_AI_CONFIG}
              voiceSettings={spec.language?.voiceSettings}
              filePaths={spec.language?.filePaths ?? EMPTY_LANGUAGE_PATHS}
              texts={spec.language?.texts ?? EMPTY_LANGUAGE_TEXTS}
              focus={effectiveLanguageFocus}
              onOpenNote={actions.onOpenNote}
              onOpenSettings={actions.onOpenSettings}
              onNoteSaved={actions.onLanguageNoteSaved ?? (() => undefined)}
              onRefreshVault={actions.onRefreshVault ?? (() => Promise.resolve())}
              onRecordDailyActivity={actions.onRecordLanguageActivity}
            /></Suspense>
          </PluginSurface>
        )}
      </div>
      {thoughtRecords && wizard && (
        <ThoughtWizard
          record={wizard.record}
          onClose={() => setWizard(undefined)}
          onSave={(input) => {
            if (wizard.record) actions.onUpdateRecord(wizard.record, input);
            else actions.onAddRecord(input);
            setWizard(undefined);
          }}
        />
      )}
    </article>
  );
}

/**
 * The day's summary under its date: a few words about the day, written in place. A click opens it
 * for writing. Pausing or leaving saves it into the note's summary callout.
 */
function Summary({ path, text, onSave }: { path: string; text?: string; onSave: PeriodicActions['onSetSummary'] }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text ?? '');
  const [error, setError] = useState('');
  const [expectedText, setExpectedText] = useState(text ?? '');
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const hasOpened = useRef(false);
  const expected = useRef(text ?? '');
  const latest = useRef(text ?? '');
  const focused = useRef(false);
  const { schedule, flush } = useAutosave('note', 450, path);

  const open = () => {
    const incoming = text ?? '';
    if (!hasOpened.current || incoming !== expected.current) {
      expected.current = incoming;
      setExpectedText(incoming);
      latest.current = incoming;
      setDraft(incoming);
    }
    hasOpened.current = true;
    setEditing(true);
    queueMicrotask(() => fieldRef.current?.focus());
  };

  const change = (input: string) => {
    latest.current = input;
    setDraft(input);
    setError('');
    schedule(async () => {
      const next = input.trim();
      if (next === expected.current) return undefined;
      let problem;
      try { problem = await onSave(next, expected.current); } catch (reason) { problem = String(reason); }
      if (problem) { setError(problem); setEditing(true); setDraft(latest.current); return path; }
      expected.current = next;
      setExpectedText(next);
      if (!focused.current && latest.current === input) setEditing(false);
      return undefined;
    }, () => input);
  };

  const handleBlur = () => {
    focused.current = false;
    const snapshot = latest.current;
    if (snapshot.trim() === expected.current) {
      if (!error) setEditing(false);
      return;
    }
    void flush().then((problem) => {
      if (!problem && !focused.current && latest.current === snapshot) setEditing(false);
    });
  };

  return (
    <div>
      {editing ? (
        <>
          <textarea
            ref={fieldRef}
            className="hero-summary summary-field"
            autoFocus
            rows={Math.max(2, draft.split('\n').length)}
            value={draft}
            placeholder="A few words about the day"
            aria-label="Summary of the day"
            data-testid="summary-field"
            onChange={event => change(event.target.value)}
            onFocus={() => { focused.current = true; }}
            onBlur={handleBlur}
            onKeyDown={event => {
              if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && (event.code === 'KeyS' || event.key.toLowerCase() === 's')) {
                event.preventDefault();
                event.stopPropagation();
                void flush();
                return;
              }
              if (event.key === 'Escape' || (event.key === 'Enter' && (event.metaKey || event.ctrlKey))) {
                event.currentTarget.blur();
              }
            }}
          />
          {error && (
            <p role="alert" data-testid="summary-error">
              {error}
              {(text ?? '') !== expectedText ? (
                <>
                  {' '}
                  {text ? `On disk: “${text}”. ` : 'On disk: empty. '}
                  <button
                    type="button"
                    data-testid="summary-overwrite"
                    onClick={() => {
                      expected.current = text ?? '';
                      setExpectedText(text ?? '');
                      change(draft);
                      void flush();
                    }}
                  >
                    Overwrite with my draft
                  </button>
                </>
              ) : (
                <>
                  {' '}
                  <button type="button" onClick={() => change(draft)}>Retry</button>
                </>
              )}
            </p>
          )}
        </>
      ) : (
        <button type="button" className="summary-button" onClick={open} title="Write about the day" data-testid="summary">
          {/* The day's own words, the first thing to read on its page: there at once, never revealed word by word. */}
          {text ? <span className="hero-summary">{text}</span> : <span className="hero-summary faint">Write a few words about the day…</span>}
        </button>
      )}
    </div>
  );
}

/** On today's note: what yesterday's note never got, with a way back to it. */
function YesterdayGaps({ spec, onOpen }: { spec: PeriodicSpec; onOpen: () => void }) {
  const yesterday = spec.dayOf(addDays(spec.date, -1));
  const checks = checkInSettings(spec.features?.checkIns);
  const labels = new Set(CHECK_INS.filter(({ key }) => checks.enabled && checks.metrics.includes(key)).map(({ label }) => label.toLowerCase()));
  const missing = yesterday.day ? missingFromDay(yesterday.day).filter((item) => item === 'habits' ? spec.features?.habits !== false : labels.has(item)) : [];
  if (!missing.length) return null;
  return (
    <div className="notice glass rise" data-testid="yesterday-gaps">
      <span>
        Yesterday is missing <strong>{missing.join(', ')}</strong>.
      </span>
      <button type="button" className="nav-chip" onClick={onOpen}>
        Open yesterday
      </button>
    </div>
  );
}

const Overview = memo(function Overview({
  day,
  spec,
  actions,
  isToday,
  onOpenLanguageLesson,
}: {
  day: Day;
  spec: PeriodicSpec;
  actions: PeriodicActions;
  isToday: boolean;
  onOpenLanguageLesson: (lesson: LanguageLesson, studyNoteProposal?: StudyNoteProposal) => void;
}) {
  const { totals } = day;
  const checks = checkInSettings(spec.features?.checkIns);
  const [open, setOpen] = useState<Open>();
  const dateIso = formatDate(spec.date, 'YYYY-MM-DD');
  return (
    <>
      <div className="tiles period-totals" role="group" aria-label="Daily totals">
        <Tile label="XP" i={0} testId="tile-xp" meta={`${totals.claimed} claimed · ${totals.xp - totals.claimed} open`}>
          <CountUp value={totals.xp} />
        </Tile>
        <Tile label="Time logged" i={1} testId="tile-time" meta={<SplitBar main={totals.main} recovery={totals.recovery} />}>
          <CountUp value={totals.logged} format={formatMinutes} />
        </Tile>
        <Tile
          label="Plan done"
          i={2}
          testId="tile-plan"
          meta={
            <span className="split-bar-wrap">
              <Bar share={(day.numbers.done ?? 0) / 100} />
              <span>
                {totals.tasksDone} of {totals.tasks} tasks
              </span>
            </span>
          }
        >
          <CountUp value={day.numbers.done ?? 0} format={(n) => `${Math.round(n)}%`} />
        </Tile>
        {spec.features?.habits !== false && <Tile label="Habits" i={3} testId="tile-habits" meta={<HabitDots habits={day.habits} />}>
          <CountUp value={totals.habitsDone} />
          <span className="of"> / {totals.habits}</span>
        </Tile>}
      </div>
      <div className={checks.enabled && checks.metrics.length ? 'split day-breakdown' : 'split day-breakdown without-checkins'}>
        <CheckIn day={day} spec={spec} onSet={actions.onSetProperty} />
        <TimeCard day={day} />
      </div>
      {spec.features?.language && spec.language && (
        <DailyEssayCard
          date={dateIso}
          settings={spec.language.settings}
          filePaths={spec.language.filePaths}
          texts={spec.language.texts}
          onOpenNote={actions.onOpenNote}
          onOpenInLanguageTab={(lesson) => onOpenLanguageLesson(lesson)}
          onRequestStudyNote={(proposal, lesson) => onOpenLanguageLesson(lesson, proposal)}
        />
      )}
      {spec.features?.habits !== false && <HabitsTab day={day} spec={spec} actions={actions} />}
      {(day.tasks.length > 0 || day.gratitude) && (
        <Section title="Tasks" note={`${day.tasks.filter((task) => task.done).length} of ${day.tasks.length} done`} i={6}>
          <ul className="task-list">
            {day.tasks.map((task) => (
              <TaskRow key={task.line} task={task} focus={actions.activeFocus?.line === task.line ? actions.activeFocus.session : undefined} actions={actions} onToggle={actions.onToggle} onMenu={menuOn(task, setOpen)} />
            ))}
          </ul>
          {day.gratitude && (
            <p className="gratitude">
              <span className="kicker">Grateful for</span> {day.gratitude}
            </p>
          )}
        </Section>
      )}
      <DailyActivitySection
        projection={spec.activity}
        vaultRoot={spec.vaultRoot}
        onOpenNote={actions.onOpenNote}
        onAddCapture={actions.onAddCapture ? () => actions.onAddCapture!(spec.date) : undefined}
        onEditCapture={actions.onEditCapture}
        onDeleteCapture={actions.onDeleteCapture}
        onRestoreCapture={actions.onRestoreCapture}
        onNoteAction={actions.onNoteAction}
        focusToken={spec.focusActivity}
        sectionId="daily-activity-section"
      />
      {open && <TaskActions key={`${open.kind}-${open.task.line}`} open={open} tasks={day.tasks} isToday={isToday} categories={spec.categories} actions={actions} onOpen={setOpen} />}
    </>
  );
});

function SplitBar({ main, recovery }: { main: number; recovery: number }) {
  const total = main + recovery;
  return (
    <span className="split-bar-wrap">
      <span className="split-bar" aria-hidden="true">
        <span style={{ width: `${total ? (main / total) * 100 : 0}%` }} />
        <span className="is-recovery" style={{ width: `${total ? (recovery / total) * 100 : 0}%` }} />
      </span>
      <span>
        {formatMinutes(main)} productive · {formatMinutes(recovery)} recovery
      </span>
    </span>
  );
}

function HabitDots({ habits }: { habits: DayTask[] }) {
  return (
    <span className="habit-dots" aria-hidden="true">
      {habits.map((habit, i) => (
        <span key={habit.habitId ?? habit.line} className={habit.done ? 'habit-dot is-done' : 'habit-dot'} style={{ '--tone': habitColor(i), '--i': i } as CSSProperties} />
      ))}
    </span>
  );
}

/** The day's numbers, each set from here: a tap on a segment, or a number typed in. */
function CheckIn({ day, spec, onSet }: { day: Day; spec: PeriodicSpec; onSet: PeriodicActions['onSetProperty'] }) {
  const checks = checkInSettings(spec.features?.checkIns);
  if (!checks.enabled || !checks.metrics.length) return null;
  return (
    <PluginAppearance id="checkins"><div className="card glass rise" style={order(4)} data-testid="check-in">
      <p className="tile-label">Check-in</p>
      <ul className="check-in">
        {METRICS.filter(({ key }) => checks.metrics.some((metric) => metric === key)).map(({ key, label }) => {
          const value = day.numbers[key] || undefined;
          const max = spec.scales[key] ?? 5;
          const color = metricColor(key, value, max);
          return (
            <li key={key} className={day.keys.includes(key) ? undefined : 'is-untracked'} data-metric={key} data-status={metricStatus(key, value, max)}>
              <span className="check-label">{label}</span>
              {max <= 10 ? (
                <Segments value={value} max={max} color={color} label={label} onPick={(picked) => { void onSet(key, String(picked)); }} />
              ) : (
                <NumberField value={value} min={0} max={max} step={1} onCommit={(next) => { void onSet(key, next); }} label={label} />
              )}
              <span className="check-value" style={{ color: value === undefined ? undefined : color }}>
                {value ?? '—'}
                <span className="faint">/{max}</span>
              </span>
            </li>
          );
        })}
        {checks.metrics.includes('sleep') && <li data-metric="sleep" data-status={metricStatus('sleep', day.numbers.sleep)}>
          <span className="check-label">Sleep</span>
          <SleepField value={day.numbers.sleep} onCommit={(next) => onSet('sleep', next)} />
        </li>}
      </ul>
    </div></PluginAppearance>
  );
}

/** A number typed in and written when the field is left or Enter is pressed. A number out of range is refused, not written. */
function NumberField({ value, min, max, step, onCommit, label, suffix }: { value?: number; min: number; max: number; step: number; onCommit: (value: string) => void; label: string; suffix?: string }) {
  const [draft, setDraft] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const shown = draft ?? (value === undefined ? '' : String(value));
  const commit = () => {
    if (draft === undefined) return;
    const text = draft.trim().replace(',', '.');
    setDraft(undefined);
    if (text === (value === undefined ? '' : String(value))) return;
    const number = Number(text);
    if (!text || !Number.isFinite(number) || number < min || number > max || (step === 1 && !Number.isInteger(number))) {
      setProblem(`${label} is a ${step === 1 ? 'whole ' : ''}number from ${min} to ${max}.`);
      return;
    }
    setProblem(undefined);
    onCommit(String(number));
  };
  return (
    <span className="number-field">
      <input
        type="text"
        inputMode="decimal"
        value={shown}
        placeholder="—"
        aria-label={label}
        aria-invalid={problem ? true : undefined}
        title={problem}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') {
            setDraft(undefined);
            setProblem(undefined);
          }
        }}
        data-testid={`field-${label.toLowerCase().replace(/\s+/g, '-')}`}
      />
      {suffix && <span className="faint">{suffix}</span>}
      {problem && (
        <span className="field-problem" role="alert">
          {problem}
        </span>
      )}
    </span>
  );
}

/** Time logged by category: a ring of arcs with the total inside, and the categories beside it. */
const TimeCard = memo(function TimeCard({ day }: { day: Day }) {
  const taskColor = useTaskColor();
  const total = day.totals.logged;
  const donutParts = useMemo(
    () => day.byCategory.map(([meta, minutes]) => ({ color: taskColor(meta.name), value: minutes, label: `${meta.name} ${formatMinutes(minutes)}` })),
    [day.byCategory, taskColor],
  );
  return (
    <div className="card glass rise" style={order(5)} data-testid="time-card">
      <p className="tile-label">Time by category</p>
      {total ? (
        <div className="time-card">
          <Donut
            size={148}
            width={12}
            parts={donutParts}
            center={
              <>
                <span className="ring-number">{formatMinutes(total)}</span>
                <span className="ring-label">Logged</span>
              </>
            }
          />
          <ul className="legend">
            {day.byCategory.map(([meta, minutes]) => (
              <li key={meta.name}>
                <span className="chip-dot" style={{ background: taskColor(meta.name) }} />
                <span className="legend-name">{meta.name}</span>
                <span className="legend-value">{formatMinutes(minutes)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="empty-line">Enter minutes on a task to see its category here.</p>
      )}
    </div>
  );
});

/** What a right-click on a task opened: its menu, or the dialog one of the menu's items opened. */
type Open = { kind: 'menu'; x: number; y: number; task: DayTask } | { kind: 'edit'; task: DayTask } | { kind: 'delete'; task: DayTask };

const menuOn = (task: DayTask, open: (open: Open) => void) => (event: MouseEvent) => {
  event.preventDefault();
  open({ kind: 'menu', x: event.clientX, y: event.clientY, task });
};

/**
 * A task's right-click menu and its dialogs: focus on it (today's tasks only: the timer logs into
 * today's note), edit its words, category and minutes, or delete it.
 */
function TaskActions({ open, tasks, isToday, categories, actions, onOpen }: { open: Open; tasks: DayTask[]; isToday: boolean; categories: string[]; actions: PeriodicActions; onOpen: (open?: Open) => void }) {
  const task = open.task;
  // Pending writes always compare against the last confirmed edit, even when a conflict has
  // refreshed the page with another task at the same line. Steps still follow confirmed updates.
  const confirmed = useRef(task);
  const [savedTask, setSavedTask] = useState(task);
  const live = tasks.find((item) => item.line === savedTask.line && item.text === savedTask.text && item.done === savedTask.done);
  const close = () => onOpen(undefined);
  if (open.kind === 'edit') {
    return (
      <EditTask
        key={`day-edit-${open.task.line}`}
        task={{ ...savedTask, subtasks: live?.subtasks ?? [], blocks: live?.blocks ?? savedTask.blocks }}
        categories={categories}
        onCancel={close}
        onSave={async (edit) => {
          confirmed.current = await actions.onEditTask(confirmed.current, edit);
          setSavedTask(confirmed.current);
        }}
        onToggleSubtask={actions.onToggleSubtask}
        onAddSubtask={live && actions.onAddSubtask ? (words) => actions.onAddSubtask!(confirmed.current, words) : undefined}
        onEditSubtask={actions.onEditSubtask}
        onDeleteSubtask={actions.onDeleteSubtask}
        onEditBlock={actions.onEditBlock ? async (block, start, end) => {
          try {
            confirmed.current = await actions.onEditBlock!(confirmed.current, block, start, end);
            setSavedTask(confirmed.current);
            return undefined;
          } catch (err) {
            return err instanceof Error ? err.message : String(err);
          }
        } : undefined}
        onDeleteBlock={actions.onDeleteBlock ? async (block) => {
          try {
            confirmed.current = await actions.onDeleteBlock!(confirmed.current, block);
            setSavedTask(confirmed.current);
            return undefined;
          } catch (err) {
            return err instanceof Error ? err.message : String(err);
          }
        } : undefined}
        onDeleteTask={() => actions.onDeleteTask(confirmed.current)}
      />
    );
  }
  if (open.kind === 'delete') {
    return (
      <DeleteTask
        task={task}
        onCancel={close}
        onConfirm={() => actions.onDeleteTask(task)}
      />
    );
  }
  return (
    <FocusMenu
      focusEnabled={actions.focusEnabled}
      at={open}
      label={task.label}
      noFocus={actions.activeFocus?.line === task.line
        ? (actions.activeFocus.session.pausedAt === undefined ? 'Focus in progress' : 'Focus paused')
        : isToday ? undefined : 'Focus runs on today’s tasks: the timer logs into today’s note.'}
      onFocus={(how) => actions.onFocus({ line: task.line, label: task.label, category: task.category?.name }, how)}
      onEdit={() => onOpen({ kind: 'edit', task })}
      onDeleteTask={() => onOpen({ kind: 'delete', task })}
      onClose={close}
    />
  );
}

/**
 * A task to tick: the tick writes that one box back to the note. The active focus session's
 * controls sit outside the row's label, so pausing or finishing never ticks the box.
 */
function TaskRow({ task, focus, actions, onToggle, onMenu }: { task: DayTask; focus?: SessionTime; actions: PeriodicActions; onToggle: (task: DayTask) => void; onMenu: (event: MouseEvent) => void }) {
  const taskColor = useTaskColor();
  const color = taskColor(task.category?.name);
  const doneSteps = task.subtasks.filter((step) => step.done).length;
  const tick = (
    <label>
      <input
        type="checkbox"
        checked={task.done}
        onChange={() => onToggle(task)}
        data-testid="dash-task"
        data-line={task.line}
      />
      <span className="task-text">{task.label || <span className="faint">untitled</span>}</span>
      {task.subtasks.length > 0 && (
        <span className="task-row-steps" title={`${doneSteps} of ${task.subtasks.length} steps complete`}>
          {doneSteps}/{task.subtasks.length}
        </span>
      )}
    </label>
  );
  return (
    <li className={task.done ? 'task-row is-done' : 'task-row'} style={{ '--tone': color } as CSSProperties} onContextMenu={onMenu}>
      {focus ? (
        <div className="task-row-main">
          {tick}
          <TaskFocusControl session={focus} label={task.label} actions={actions} />
        </div>
      ) : tick}
      {task.category && <span className="chip">{task.category.name}</span>}
      <span className="task-minutes">{task.minutes ? formatMinutes(task.minutes) : ''}</span>
    </li>
  );
}

function TasksTab({ day, spec, actions, isToday }: { day: Day; spec: PeriodicSpec; actions: PeriodicActions; isToday: boolean }) {
  const [open, setOpen] = useState<Open>();
  return (
    <>
      <DailyTasksView day={day} spec={spec} actions={actions} isToday={isToday} onOpenMenu={setOpen} />
      {open && <TaskActions key={`${open.kind}-${open.task.line}`} open={open} tasks={day.tasks} isToday={isToday} categories={spec.categories} actions={actions} onOpen={setOpen} />}
    </>
  );
}

function DailyHabit({ habit, definition, stats, color, date, actions }: {
  habit: DayTask; definition?: NonNullable<PeriodicSpec['habits']>[number];
  stats: { current: number; best: number }; color: string; date: Date; actions: PeriodicActions;
}) {
  const description = useId();
  const [pointed, setPointed] = useState(false);
  const label = <><HabitIcon name={habit.label} icon={definition?.icon} kind={definition?.tracking?.kind} />
    <span className="habit-label">{habit.label}</span></>;
  const streak = <span className="daily-habit-streak" role="tooltip" id={description}>
    <span>Current streak <strong>{stats.current}d</strong></span>
    <span>Record streak <strong>{stats.best}d</strong></span>
  </span>;
  const measure = actions.onMeasureHabit;
  return <div className="daily-habit-row" style={{ '--tone': color } as CSSProperties}
    data-pointed={pointed || undefined} onPointerEnter={() => setPointed(true)}
    onPointerLeave={() => setPointed(false)} onPointerCancel={() => setPointed(false)}>
    {definition?.tracking && measure ? <div className="habit-pill" data-habit-id={definition.id}>
      <span className="daily-habit-label" tabIndex={0} aria-describedby={description}>{label}</span>
      {streak}
      <HabitValueControl habit={definition} value={habit.habitValue} onSave={(value) => measure(date, definition, habit.habitValue, value)} />
    </div> : <button type="button" className="habit-pill" aria-pressed={habit.done}
      aria-label={habit.label} aria-describedby={description} onClick={() => actions.onToggle(habit)}
      data-testid="habit-pill" data-habit-id={habit.habitId} data-line={habit.line}>
      {label}{streak}<span className="habit-check" aria-hidden="true">{habit.done ? '✓' : ''}</span>
    </button>}
  </div>;
}

const HabitsTab = memo(function HabitsTab({ day, spec, actions }: { day: Day; spec: PeriodicSpec; actions: PeriodicActions }) {
  const progress = (day.habits.length ? `${day.totals.habitsDone} of ${day.totals.habits} completed` : 'No habits scheduled for this day.') + (day.habitRewardXp ? ` · +${day.habitRewardXp} XP` : '');
  return <Section title="Daily habits" note={progress} i={6} testId="daily-habits"
    action={actions.onManageHabits && <button type="button" className="nav-chip" onClick={actions.onManageHabits}>Manage habits</button>}>
    <div className="habit-pills">{day.habits.map((habit, i) => {
      const definition = spec.habits?.find((h) => h.id === habit.habitId);
      const stats = spec.habitStats?.[habit.habitId ?? habitNameKey(habit.label)] ?? { current: Number(habit.done), best: Number(habit.done) };
      return <DailyHabit key={habit.habitId ?? habit.line} habit={habit} definition={definition} date={spec.date}
        stats={stats} color={definition ? habitTone(definition.id, definition.color) : habitColor(i)} actions={actions} />;
    })}</div>
  </Section>;
});

function StreamTab({ day, actions, onOpen, thoughtRecords }: { day: Day; actions: PeriodicActions; onOpen: (record?: ThoughtRecord) => void; thoughtRecords: boolean }) {
  const display = usePluginDisplay('cbt');
  const [deleting, setDeleting] = useState<number>();
  return (
    <PluginAppearance id="cbt">
      {(day.gratitude || day.important) && (
        <div className="split">
          {day.gratitude && (
            <div className="card glass rise">
              <p className="tile-label">Grateful for</p>
              <p className="words">{day.gratitude}</p>
            </div>
          )}
          {day.important && (
            <div className="card glass rise" style={order(1)}>
              <p className="tile-label">Important</p>
              <p className="words">{day.important}</p>
            </div>
          )}
        </div>
      )}
      {day.stream.length > 0 && (
        <Section title="Stream of consciousness" i={2}>
          <div className="stream">
            {day.stream.map((paragraph, i) => (
              <p key={i}>{paragraph}</p>
            ))}
          </div>
        </Section>
      )}
      {thoughtRecords && <Section
        title="Thought records"
        note={
          <button type="button" className="nav-chip is-action" onClick={() => onOpen()} data-testid="new-record">
            + New session
          </button>
        }
        i={3}
        testId="records"
      >
        {day.records.length ? (
          <div className="records">
            {day.records.map((record, i) => (
              <div key={record.line} className="record-card glass rise" style={order(i)} data-testid="record">
                <button type="button" className="record-open" onClick={() => onOpen(record)} title="Open this session">
                  <span className="record-top">
                    {record.time && <span className="time-chip">{record.time}</span>}
                    <span className="record-situation">{record.situation || <span className="faint">Untitled moment</span>}</span>
                  </span>
                  {display.sections.emotions && <span className="record-feelings">
                    <Tags names={record.before} />
                    <span className="done-arrow">→</span>
                    <Tags names={record.after} />
                  </span>}
                  {record.distortions.length > 0 && (
                    <span className="record-traps">
                      {record.distortions.map((name) => (
                        <span key={name} className="trap-badge">
                          {name}
                        </span>
                      ))}
                    </span>
                  )}
                  {record.balanced && <span className="record-balanced">{record.balanced}</span>}
                </button>
                <button
                  type="button"
                  className={deleting === record.line ? 'record-delete is-asking' : 'record-delete'}
                  onClick={() => {
                    if (deleting === record.line) {
                      actions.onDeleteRecord(record);
                      setDeleting(undefined);
                    } else setDeleting(record.line);
                  }}
                  onBlur={() => setDeleting(undefined)}
                  aria-label={deleting === record.line ? 'Click again to delete' : 'Delete this session'}
                  title={deleting === record.line ? 'Click again to delete' : 'Delete'}
                  data-testid="record-delete"
                >
                  {deleting === record.line ? 'Delete?' : '×'}
                </button>
              </div>
            ))}
          </div>
        ) : (
          <p className="empty-line">No sessions yet today. Start one when a thought keeps pulling at you.</p>
        )}
      </Section>}
    </PluginAppearance>
  );
}
