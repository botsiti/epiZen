import { useMemo, useState, type JSX } from 'react';
import {
  cleanLanguageFolder,
  PRACTICE_MODE_LABELS,
  scanLanguageVault,
  type FeedbackIssue,
  type LanguageLesson,
  type LanguageSettings,
  type StudyNoteProposal,
} from '../../lib/language';
import { HighlightedProse, IssueDetailBody } from './FeedbackRail';
import { InlineEmphasis } from './inlineText';
import { buildProposalFromIssue, computeEssayStats, feedbackIssueId } from './proseSegments';
import './language.css';

export interface DailyEssayCardProps {
  date: string;
  settings: LanguageSettings;
  filePaths: readonly string[];
  texts: ReadonlyMap<string, string>;
  onOpenNote: (path: string) => void;
  onOpenInLanguageTab: (lesson: LanguageLesson) => void;
  onRequestStudyNote?: (proposal: StudyNoteProposal, lesson: LanguageLesson) => void;
}

/**
 * Renders today's English essay + interactive red/green marked copy and ADHD-friendly
 * feedback directly inside the Daily Note Overview tab (zero passive writes).
 */
export function DailyEssayCard({
  date,
  settings,
  filePaths,
  texts,
  onOpenNote,
  onOpenInLanguageTab,
  onRequestStudyNote,
}: DailyEssayCardProps): JSX.Element | null {
  const folder = cleanLanguageFolder(settings.folders.english) || 'English';
  const scan = useMemo(
    () => scanLanguageVault(folder, filePaths, texts),
    [folder, filePaths, texts],
  );

  const todaysLessons = useMemo(
    () => scan.lessons.filter((lesson) => lesson.date === date),
    [scan.lessons, date],
  );

  const proseLessons = useMemo(
    () =>
      todaysLessons.filter(
        (lesson) =>
          (lesson.mode === 'writing' || lesson.mode === 'speaking') &&
          lesson.response.trim().length > 0,
      ),
    [todaysLessons],
  );

  const drillLessons = useMemo(
    () =>
      todaysLessons.filter(
        (lesson) => lesson.mode === 'grammar' || lesson.mode === 'vocabulary',
      ),
    [todaysLessons],
  );

  const [selectedLessonPath, setSelectedLessonPath] = useState<string | undefined>(undefined);
  const [selectedIssueId, setSelectedIssueId] = useState<string | undefined>(undefined);
  const [showAllIssues, setShowAllIssues] = useState(false);
  const [openNoticing, setOpenNoticing] = useState<Record<string, boolean>>({});
  const emptyAppended = useMemo(() => new Set<string>(), []);

  if (settings.languages.english === false) return null;
  if (proseLessons.length === 0 && drillLessons.length === 0) return null;

  // Prefer the most recent reviewed writing/speaking lesson, or the first selected one.
  const activeEssay =
    proseLessons.find((l) => l.path === selectedLessonPath) ??
    proseLessons.find((l) => Boolean(l.feedback)) ??
    proseLessons[0];

  const handleCreateNoteFromIssue = (lesson: LanguageLesson, issue: FeedbackIssue) => {
    if (onRequestStudyNote) {
      const proposal = buildProposalFromIssue(
        issue,
        lesson.cefrTarget,
        lesson.feedback?.studyNoteProposals ?? [],
        lesson.path,
      );
      onRequestStudyNote(proposal, lesson);
    } else {
      onOpenInLanguageTab(lesson);
    }
  };

  if (!activeEssay) {
    // Only grammar/vocabulary drills completed today: render a compact, calm summary strip.
    return (
      <section className="card glass lang-daily-card is-compact" data-testid="daily-essay-card">
        <div className="lang-daily-head">
          <div>
            <p className="kicker lang-daily-kicker">Today’s English · Practice</p>
            <div className="lang-daily-drill-chips">
              {drillLessons.map((lesson) => (
                <button
                  key={lesson.path}
                  type="button"
                  className="lang-stat-pill is-interactive"
                  onClick={() => onOpenNote(lesson.path)}
                >
                  <span>{PRACTICE_MODE_LABELS[lesson.mode]}: {lesson.topic}</span>
                  {lesson.feedback && (
                    <strong className="count">{Math.round(lesson.feedback.rubric.accuracy)}%</strong>
                  )}
                </button>
              ))}
            </div>
          </div>
          <button
            type="button"
            className="nav-chip"
            onClick={() => onOpenInLanguageTab(drillLessons[0]!)}
          >
            Open Language ↗
          </button>
        </div>
      </section>
    );
  }

  const feedback = activeEssay.feedback;
  const issues = feedback?.issues ?? [];
  const stats = computeEssayStats(activeEssay.response, issues);
  const badge = feedback?.evaluationLabel ?? feedback?.cefrEstimate ?? activeEssay.cefrTarget;
  const statusLabel = feedback ? 'Checked' : activeEssay.status === 'completed' ? 'Saved' : 'Draft';
  const kindLabel = activeEssay.mode === 'speaking' ? "Today's speaking" : "Today's essay";
  const cleanTitle = activeEssay.topic || activeEssay.title.replace(/^(Writing|Speaking):\s*/i, '');
  const errorIssues = issues.filter((issue) => issue.category !== 'strength');

  return (
    <section
      className="card glass lang-daily-card"
      data-testid="daily-essay-card"
      data-lesson-path={activeEssay.path}
    >
      <header className="lang-daily-head">
        <div className="lang-daily-head-left">
          <p className="kicker lang-daily-kicker">
            {kindLabel} · {statusLabel}
          </p>
          <h3 className="lang-daily-title">{cleanTitle}</h3>
        </div>
        <span className="lang-cefr-badge" title={`CEFR level ${badge}`}>
          {badge}
        </span>
      </header>

      {proseLessons.length > 1 && (
        <div className="lang-filter-pills" role="tablist" aria-label="Today's essays">
          {proseLessons.map((lesson) => {
            const active = lesson.path === activeEssay.path;
            return (
              <button
                key={lesson.path}
                type="button"
                role="tab"
                aria-selected={active}
                className={active ? 'lang-filter-pill is-active' : 'lang-filter-pill'}
                onClick={() => {
                  setSelectedLessonPath(lesson.path);
                  setSelectedIssueId(undefined);
                  setShowAllIssues(false);
                }}
              >
                {lesson.topic}
              </button>
            );
          })}
        </div>
      )}

      <div className="lang-stat-pills" data-testid="daily-essay-stats">
        <span className="lang-stat-pill count">
          {stats.words} {stats.words === 1 ? 'word' : 'words'}
        </span>
        {feedback && (
          <>
            <span className="lang-stat-pill count">
              {stats.errorCount} {stats.errorCount === 1 ? 'error' : 'errors'}
            </span>
            <span className="lang-stat-pill count">{stats.errorsPer100w} / 100w</span>
            {stats.focusLabels.length > 0 && (
              <span className="lang-stat-pill">
                focus: {stats.focusLabels.join(', ')}
              </span>
            )}
          </>
        )}
      </div>

      <HighlightedProse
        text={activeEssay.response}
        issues={issues}
        selectedIssueId={selectedIssueId}
        showStudyNotes
        appendedIssueIds={emptyAppended}
        inlineInspector
        label={feedback ? 'Marked copy' : 'Draft text'}
        onSelectIssue={setSelectedIssueId}
        onOpenNote={onOpenNote}
        onOpenStudyNoteSheet={(issue) => handleCreateNoteFromIssue(activeEssay, issue)}
        onAppendToStudyNote={() => onOpenInLanguageTab(activeEssay)}
      />

      {feedback && errorIssues.length > 0 && (
        <div className="lang-daily-all-wrap">
          <button
            type="button"
            className="lang-noticing-toggle"
            aria-expanded={showAllIssues}
            onClick={() => setShowAllIssues((prev) => !prev)}
            data-testid="daily-essay-toggle-all"
          >
            {showAllIssues
              ? 'Hide error list'
              : `View all ${errorIssues.length} ${errorIssues.length === 1 ? 'fix' : 'fixes'}`}
          </button>

          {showAllIssues && (
            <div className="lang-daily-issues-grid" data-testid="daily-essay-issues-list">
              {issues.map((issue, idx) => {
                const id = feedbackIssueId(issue, idx);
                const selected = selectedIssueId === id;
                return (
                  <div
                    key={id}
                    className={selected ? 'lang-note is-selected' : 'lang-note'}
                    data-kind={issue.category}
                    onClick={() => setSelectedIssueId(id)}
                  >
                    <IssueDetailBody
                      issue={issue}
                      issueId={id}
                      showStudyNotes
                      isAppended={false}
                      noticingOpen={Boolean(openNoticing[id])}
                      onToggleNoticing={() =>
                        setOpenNoticing((prev) => ({ ...prev, [id]: !prev[id] }))
                      }
                      onOpenNote={onOpenNote}
                      onOpenStudyNoteSheet={(item) => handleCreateNoteFromIssue(activeEssay, item)}
                      onAppendToStudyNote={() => onOpenInLanguageTab(activeEssay)}
                      compact
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {drillLessons.length > 0 && (
        <div className="lang-daily-extra-drills">
          <span className="faint">Also today:</span>
          {drillLessons.map((lesson) => (
            <button
              key={lesson.path}
              type="button"
              className="lang-inline-link"
              onClick={() => onOpenNote(lesson.path)}
            >
              {PRACTICE_MODE_LABELS[lesson.mode]} ({lesson.feedback ? `${Math.round(lesson.feedback.rubric.accuracy)}%` : lesson.status})
            </button>
          ))}
        </div>
      )}

      <footer className="lang-daily-foot">
        <p className="lang-daily-takeaway">
          {feedback?.summary?.trim() ? (
            <InlineEmphasis text={feedback.summary} />
          ) : (
            'Click any red mark to inspect the quick fix, or open in Language to check.'
          )}
        </p>
        <div className="lang-chip-row">
          <button
            type="button"
            className="quiet-chip"
            onClick={() => onOpenInLanguageTab(activeEssay)}
            data-testid="daily-essay-open-studio"
          >
            {feedback ? 'Practice tab' : 'Finish in Language'}
          </button>
          <button
            type="button"
            className="nav-chip lang-daily-open-btn"
            onClick={() => onOpenNote(activeEssay.path)}
            data-testid="daily-essay-open-note"
          >
            Open essay + feedback ↗
          </button>
        </div>
      </footer>
    </section>
  );
}
