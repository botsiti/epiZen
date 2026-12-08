import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import type { FeedbackCategory, FeedbackIssue, LessonFeedback } from '../../lib/language';
import { CountUp } from '../periodic/motion';
import { Bar } from '../periodic/parts';
import { InlineEmphasis } from './inlineText';
import { buildProseSegments, feedbackIssueId } from './proseSegments';

const CATEGORY_LABELS: Readonly<Record<FeedbackCategory, string>> = {
  grammar: 'Grammar',
  collocation: 'Word pair',
  lexis: 'Word choice',
  register: 'Tone',
  strength: 'Nice touch',
};

function useNarrowPane(threshold = 860): boolean {
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth < threshold,
  );

  useEffect(() => {
    const onResize = () => {
      setNarrow(window.innerWidth > 0 && window.innerWidth < threshold);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [threshold]);

  return narrow;
}

export interface IssueDetailBodyProps {
  issue: FeedbackIssue;
  issueId: string;
  showStudyNotes: boolean;
  isAppended: boolean;
  noticingOpen: boolean;
  onToggleNoticing: () => void;
  onOpenNote: (path: string) => void;
  onOpenStudyNoteSheet: (issue: FeedbackIssue) => void;
  onAppendToStudyNote: (issue: FeedbackIssue, issueId: string) => void;
  compact?: boolean;
  indexLabel?: string;
}

export function IssueDetailBody({
  issue,
  issueId,
  showStudyNotes,
  isAppended,
  noticingOpen,
  onToggleNoticing,
  onOpenNote,
  onOpenStudyNoteSheet,
  onAppendToStudyNote,
  compact = false,
  indexLabel,
}: IssueDetailBodyProps): JSX.Element {
  const existingPath = issue.existingStudyNotePath;
  const existingTitle = issue.existingStudyNoteTitle ?? issue.concept;

  return (
    <>
      <div className="lang-issue-top">
        <p className="kicker lang-issue-kicker" data-kind={issue.category}>
          {CATEGORY_LABELS[issue.category]} · {issue.concept}
          {issue.band ? ` · ${issue.band}` : ''}
        </p>
        {indexLabel && <span className="lang-issue-index count">{indexLabel}</span>}
      </div>

      {issue.category === 'strength' ? (
        <p className="lang-strength-quote">“{issue.exactQuote}”</p>
      ) : (
        <p className="lang-diff">
          <del className="lang-before">{issue.exactQuote}</del>
          {issue.replacement !== undefined && issue.replacement.trim() !== '' && (
            <>
              <span className="lang-diff-arrow" aria-hidden="true">
                {' '}
                →{' '}
              </span>
              <ins className="lang-after">{issue.replacement}</ins>
            </>
          )}
        </p>
      )}

      {issue.explanation.trim() && (
        <p className="lang-explanation">
          <InlineEmphasis text={issue.explanation} />
        </p>
      )}

      {issue.noticingCue?.trim() && (
        <div className="lang-noticing-block">
          <button
            type="button"
            className="lang-noticing-toggle"
            aria-expanded={noticingOpen}
            onClick={(event) => {
              event.stopPropagation();
              onToggleNoticing();
            }}
          >
            {noticingOpen ? 'Hide quick trick' : 'Quick trick'}
          </button>
          {noticingOpen && (
            <p className="lang-noticing-cue">
              <InlineEmphasis text={issue.noticingCue} />
            </p>
          )}
        </div>
      )}

      {showStudyNotes && (
        <div className="lang-note-actions">
          {existingPath ? (
            <>
              <button
                type="button"
                className="lang-study-chip is-existing"
                onClick={(event) => {
                  event.stopPropagation();
                  onOpenNote(existingPath);
                }}
                data-testid={compact ? undefined : 'existing-study-note-chip'}
              >
                Check your note → [[{existingTitle}]]
              </button>
              {issue.category !== 'strength' &&
                issue.exactQuote.trim() !== '' &&
                issue.replacement !== undefined &&
                issue.replacement.trim() !== '' && (
                  <button
                    type="button"
                    className="quiet-chip lang-append-chip"
                    disabled={isAppended}
                    onClick={(event) => {
                      event.stopPropagation();
                      onAppendToStudyNote(issue, issueId);
                    }}
                    data-testid={compact ? undefined : 'append-study-note-chip'}
                  >
                    {isAppended ? 'Added to note ✓' : "+ Add today's sentence to note"}
                  </button>
                )}
            </>
          ) : issue.category !== 'strength' ? (
            <button
              type="button"
              className="nav-chip is-action lang-create-study-chip"
              onClick={(event) => {
                event.stopPropagation();
                onOpenStudyNoteSheet(issue);
              }}
              data-testid={compact ? undefined : 'create-study-note-chip'}
            >
              + Create Study Note
            </button>
          ) : null}
        </div>
      )}
    </>
  );
}

export interface HighlightedProseProps {
  text: string;
  issues: readonly FeedbackIssue[];
  selectedIssueId?: string;
  showStudyNotes: boolean;
  appendedIssueIds: ReadonlySet<string>;
  /** When true, clicking a red mark shows an inline detail bar directly below the marked copy box. */
  inlineInspector?: boolean;
  /** Optional label above the marked copy box (defaults to `MARKED COPY`). */
  label?: string;
  /** Default inline green-add visibility (defaults to true, matching the cut · add diff card). */
  defaultShowFixes?: boolean;
  onSelectIssue: (issueId: string | undefined) => void;
  onOpenNote: (path: string) => void;
  onOpenStudyNoteSheet: (issue: FeedbackIssue) => void;
  onAppendToStudyNote: (issue: FeedbackIssue, issueId: string) => void;
}

export function HighlightedProse({
  text,
  issues,
  selectedIssueId,
  showStudyNotes,
  appendedIssueIds,
  inlineInspector = false,
  label = 'Marked copy',
  defaultShowFixes = true,
  onSelectIssue,
  onOpenNote,
  onOpenStudyNoteSheet,
  onAppendToStudyNote,
}: HighlightedProseProps): JSX.Element {
  const segments = useMemo(() => buildProseSegments(text, issues), [text, issues]);
  const isNarrow = useNarrowPane(860);
  const [showFixes, setShowFixes] = useState(defaultShowFixes);
  const [popoverNoticingOpen, setPopoverNoticingOpen] = useState<Record<string, boolean>>({});

  const interactiveIssues = useMemo(
    () =>
      issues.map((issue, idx) => ({
        issue,
        issueId: feedbackIssueId(issue, idx),
      })),
    [issues],
  );

  const errorCount = useMemo(
    () => issues.filter((issue) => issue.category !== 'strength').length,
    [issues],
  );

  const selectedPos = useMemo(
    () => interactiveIssues.findIndex((item) => item.issueId === selectedIssueId),
    [interactiveIssues, selectedIssueId],
  );
  const selectedEntry = selectedPos >= 0 ? interactiveIssues[selectedPos] : undefined;

  if (!text.trim()) {
    return <p className="empty-line">No response text recorded for this lesson yet.</p>;
  }

  return (
    <div className="lang-marked-wrap">
      <div className="lang-marked-bar">
        <span className="kicker">{label}</span>
        {errorCount > 0 && (
          <div className="lang-marked-legend">
            <button
              type="button"
              className="lang-legend-toggle"
              aria-pressed={showFixes}
              onClick={() => setShowFixes((prev) => !prev)}
              title={showFixes ? 'Hide green fixes to spot mistakes first' : 'Show inline green fixes'}
            >
              <span className="lang-legend-cut">cut</span>
              <span className="faint" aria-hidden="true"> · </span>
              <span className={showFixes ? 'lang-legend-add' : 'lang-legend-add is-off'}>add</span>
            </button>
          </div>
        )}
      </div>

      <div
        className={showFixes ? 'lang-reviewed-prose is-diff' : 'lang-reviewed-prose is-spot'}
        data-testid="reviewed-prose"
      >
        {segments.map((segment) => {
          if (segment.kind === 'text') {
            return <span key={segment.key}>{segment.text}</span>;
          }

          const isSelected = selectedIssueId === segment.issueId;
          const isStrength = segment.issue.category === 'strength';
          const replacement = segment.issue.replacement?.trim();
          const noticingOpen = Boolean(popoverNoticingOpen[segment.issueId]);

          return (
            <span key={segment.key} className="lang-span-anchor">
              <button
                type="button"
                className={isSelected ? 'lang-span is-selected' : 'lang-span'}
                data-kind={segment.issue.category}
                data-issue-id={segment.issueId}
                data-testid="lang-span"
                aria-pressed={isSelected}
                onClick={() => onSelectIssue(segment.issueId)}
                onFocus={() => onSelectIssue(segment.issueId)}
              >
                {segment.text}
              </button>
              {!isStrength && showFixes && replacement && (
                <button
                  type="button"
                  tabIndex={-1}
                  className={isSelected ? 'lang-inline-add is-selected' : 'lang-inline-add'}
                  aria-label={`Suggested fix: ${replacement}`}
                  onClick={() => onSelectIssue(segment.issueId)}
                >
                  {replacement}
                </button>
              )}
              {!inlineInspector && isNarrow && isSelected && (
                <div
                  className="language-popover"
                  role="region"
                  aria-label={`Feedback popover: ${segment.issue.concept}`}
                  data-testid="lang-inline-popover"
                >
                  <IssueDetailBody
                    issue={segment.issue}
                    issueId={segment.issueId}
                    showStudyNotes={showStudyNotes}
                    isAppended={appendedIssueIds.has(segment.issueId)}
                    noticingOpen={noticingOpen}
                    onToggleNoticing={() =>
                      setPopoverNoticingOpen((prev) => ({
                        ...prev,
                        [segment.issueId]: !noticingOpen,
                      }))
                    }
                    onOpenNote={onOpenNote}
                    onOpenStudyNoteSheet={onOpenStudyNoteSheet}
                    onAppendToStudyNote={onAppendToStudyNote}
                    compact
                  />
                </div>
              )}
            </span>
          );
        })}
      </div>

      {inlineInspector && selectedEntry && (
        <div
          className="lang-inline-inspector"
          role="region"
          aria-label={`Selected feedback: ${selectedEntry.issue.concept}`}
          data-testid="lang-inline-inspector"
        >
          <div className="lang-inline-inspector-nav">
            <span className="faint count">
              {selectedPos + 1} / {interactiveIssues.length}
            </span>
            <div className="lang-chip-row">
              {interactiveIssues.length > 1 && (
                <>
                  <button
                    type="button"
                    className="quiet-chip"
                    aria-label="Previous note"
                    onClick={() => {
                      const prev =
                        interactiveIssues[
                          (selectedPos - 1 + interactiveIssues.length) % interactiveIssues.length
                        ];
                      if (prev) onSelectIssue(prev.issueId);
                    }}
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    className="quiet-chip"
                    aria-label="Next note"
                    onClick={() => {
                      const next = interactiveIssues[(selectedPos + 1) % interactiveIssues.length];
                      if (next) onSelectIssue(next.issueId);
                    }}
                  >
                    ›
                  </button>
                </>
              )}
              <button
                type="button"
                className="quiet-chip"
                aria-label="Close explanation"
                onClick={() => onSelectIssue(undefined)}
              >
                ×
              </button>
            </div>
          </div>
          <IssueDetailBody
            issue={selectedEntry.issue}
            issueId={selectedEntry.issueId}
            showStudyNotes={showStudyNotes}
            isAppended={appendedIssueIds.has(selectedEntry.issueId)}
            noticingOpen={Boolean(popoverNoticingOpen[selectedEntry.issueId])}
            onToggleNoticing={() =>
              setPopoverNoticingOpen((prev) => ({
                ...prev,
                [selectedEntry.issueId]: !prev[selectedEntry.issueId],
              }))
            }
            onOpenNote={onOpenNote}
            onOpenStudyNoteSheet={onOpenStudyNoteSheet}
            onAppendToStudyNote={onAppendToStudyNote}
            compact
          />
        </div>
      )}
    </div>
  );
}

type RailFilter = 'all' | 'errors' | 'wins';

export interface FeedbackRailProps {
  feedback: LessonFeedback;
  selectedIssueId?: string;
  showStudyNotes: boolean;
  appendedIssueIds: ReadonlySet<string>;
  onSelectIssue: (issueId: string | undefined) => void;
  onOpenNote: (path: string) => void;
  onOpenStudyNoteSheet: (issue: FeedbackIssue) => void;
  onAppendToStudyNote: (issue: FeedbackIssue, issueId: string) => void;
}

export function FeedbackRail({
  feedback,
  selectedIssueId,
  showStudyNotes,
  appendedIssueIds,
  onSelectIssue,
  onOpenNote,
  onOpenStudyNoteSheet,
  onAppendToStudyNote,
}: FeedbackRailProps): JSX.Element {
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const [openNoticing, setOpenNoticing] = useState<Record<string, boolean>>({});
  const [showReformulation, setShowReformulation] = useState(false);
  const [showRubricBars, setShowRubricBars] = useState(false);
  const [filter, setFilter] = useState<RailFilter>('all');

  useEffect(() => {
    if (!selectedIssueId) return;
    const target = cardRefs.current.get(selectedIssueId);
    target?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedIssueId]);

  const evalBadge = feedback.evaluationLabel ?? feedback.cefrEstimate;
  const reformulationText = feedback.reformulation?.trim();

  const indexedIssues = useMemo(
    () =>
      feedback.issues.map((issue, idx) => ({
        issue,
        issueId: feedbackIssueId(issue, idx),
        idx,
      })),
    [feedback.issues],
  );

  const errorEntries = useMemo(
    () => indexedIssues.filter((entry) => entry.issue.category !== 'strength'),
    [indexedIssues],
  );
  const winEntries = useMemo(
    () => indexedIssues.filter((entry) => entry.issue.category === 'strength'),
    [indexedIssues],
  );

  const visibleEntries = useMemo(() => {
    if (filter === 'errors') return errorEntries;
    if (filter === 'wins') return winEntries;
    return indexedIssues;
  }, [filter, errorEntries, winEntries, indexedIssues]);

  const activeStepIdx = visibleEntries.findIndex((entry) => entry.issueId === selectedIssueId);

  const stepIssue = (delta: number) => {
    if (visibleEntries.length === 0) return;
    const nextIdx =
      activeStepIdx < 0
        ? delta > 0
          ? 0
          : visibleEntries.length - 1
        : (activeStepIdx + delta + visibleEntries.length) % visibleEntries.length;
    const target = visibleEntries[nextIdx];
    if (target) onSelectIssue(target.issueId);
  };

  return (
    <aside className="lang-feedback-rail" aria-label="Language feedback" data-testid="feedback-rail">
      <div className="lang-rubric-card glass">
        <div className="lang-rubric-head">
          <div>
            <p className="kicker">
              {feedback.source === 'ai' ? 'AI Feedback' : 'Quick Check'}
            </p>
            <p className="lang-rubric-band">{evalBadge}</p>
          </div>
          <div className="lang-rubric-score">
            <CountUp value={feedback.score} />
            <span className="of"> / 100</span>
          </div>
        </div>

        {feedback.summary.trim() && (
          <p className="lang-rubric-summary">
            <InlineEmphasis text={feedback.summary} />
          </p>
        )}

        <div className="lang-rubric-toggles">
          <button
            type="button"
            className="lang-noticing-toggle"
            aria-expanded={showRubricBars}
            onClick={() => setShowRubricBars((prev) => !prev)}
          >
            {showRubricBars ? 'Hide breakdown' : 'Score breakdown'}
          </button>
          {reformulationText && (
            <button
              type="button"
              className="lang-noticing-toggle"
              aria-expanded={showReformulation}
              onClick={() => setShowReformulation((prev) => !prev)}
            >
              {showReformulation ? 'Hide cleaner rewrite' : 'Cleaner rewrite'}
            </button>
          )}
        </div>

        {showRubricBars && (
          <div className="lang-rubric-bars">
            {(
              [
                ['Range', feedback.rubric.range],
                ['Accuracy', feedback.rubric.accuracy],
                ['Flow', feedback.rubric.coherence],
                ['Tone', feedback.rubric.register],
              ] as const
            ).map(([label, val]) => (
              <div key={label} className="lang-rubric-row">
                <span className="lang-rubric-label">{label}</span>
                <Bar share={Math.round(val) / 100} />
                <span className="lang-rubric-val count">{Math.round(val)}</span>
              </div>
            ))}
          </div>
        )}

        {showReformulation && reformulationText && (
          <blockquote className="lang-reformulation-text">{reformulationText}</blockquote>
        )}
      </div>

      {indexedIssues.length > 0 && (
        <div className="lang-rail-toolbar">
          <div className="lang-filter-pills" role="group" aria-label="Filter feedback">
            <button
              type="button"
              className={filter === 'all' ? 'lang-filter-pill is-active' : 'lang-filter-pill'}
              aria-pressed={filter === 'all'}
              onClick={() => setFilter('all')}
            >
              All <span className="count">{indexedIssues.length}</span>
            </button>
            {errorEntries.length > 0 && winEntries.length > 0 && (
              <>
                <button
                  type="button"
                  className={filter === 'errors' ? 'lang-filter-pill is-active' : 'lang-filter-pill'}
                  aria-pressed={filter === 'errors'}
                  onClick={() => setFilter('errors')}
                >
                  Fixes <span className="count">{errorEntries.length}</span>
                </button>
                <button
                  type="button"
                  className={filter === 'wins' ? 'lang-filter-pill is-active' : 'lang-filter-pill'}
                  aria-pressed={filter === 'wins'}
                  onClick={() => setFilter('wins')}
                >
                  Wins <span className="count">{winEntries.length}</span>
                </button>
              </>
            )}
          </div>

          {visibleEntries.length > 1 && (
            <div className="lang-rail-stepper">
              <button
                type="button"
                className="lang-step-btn"
                aria-label="Previous issue"
                onClick={() => stepIssue(-1)}
              >
                ‹
              </button>
              <span className="count faint">
                {activeStepIdx >= 0 ? `${activeStepIdx + 1}/${visibleEntries.length}` : `0/${visibleEntries.length}`}
              </span>
              <button
                type="button"
                className="lang-step-btn"
                aria-label="Next issue"
                onClick={() => stepIssue(1)}
              >
                ›
              </button>
            </div>
          )}
        </div>
      )}

      {visibleEntries.length > 0 ? (
        <div className="lang-notes-stack">
          {visibleEntries.map(({ issue, issueId }, pos) => {
            const isSelected = selectedIssueId === issueId;
            const noticingOpen = Boolean(openNoticing[issueId]);

            return (
              <div
                key={issueId}
                ref={(el) => {
                  if (el) cardRefs.current.set(issueId, el);
                  else cardRefs.current.delete(issueId);
                }}
                className={isSelected ? 'lang-note glass is-selected' : 'lang-note glass'}
                data-kind={issue.category}
                data-issue-id={issueId}
                data-selected={isSelected ? 'true' : undefined}
                data-testid="feedback-card"
                onClick={() => onSelectIssue(issueId)}
              >
                <IssueDetailBody
                  issue={issue}
                  issueId={issueId}
                  showStudyNotes={showStudyNotes}
                  isAppended={appendedIssueIds.has(issueId)}
                  noticingOpen={noticingOpen}
                  indexLabel={
                    issue.category !== 'strength' ? `#${pos + 1}` : undefined
                  }
                  onToggleNoticing={() =>
                    setOpenNoticing((prev) => ({
                      ...prev,
                      [issueId]: !noticingOpen,
                    }))
                  }
                  onOpenNote={onOpenNote}
                  onOpenStudyNoteSheet={onOpenStudyNoteSheet}
                  onAppendToStudyNote={onAppendToStudyNote}
                />
              </div>
            );
          })}
        </div>
      ) : (
        <div className="lang-note glass">
          <p className="kicker">Clean pass</p>
          <p className="lang-explanation">
            No mistakes flagged here. Nice, clear writing!
          </p>
        </div>
      )}
    </aside>
  );
}
