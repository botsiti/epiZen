import { useEffect, useMemo, useRef, useState, type JSX } from 'react';
import type { FeedbackCategory, FeedbackIssue, LessonFeedback } from '../../lib/language';
import { CountUp } from '../periodic/motion';
import { Bar } from '../periodic/parts';
import { buildProseSegments, feedbackIssueId } from './proseSegments';

const CATEGORY_LABELS: Readonly<Record<FeedbackCategory, string>> = {
  grammar: 'Grammar',
  collocation: 'Collocation',
  lexis: 'Lexis',
  register: 'Register',
  strength: 'Strength',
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

interface IssueDetailBodyProps {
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
}

function IssueDetailBody({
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
}: IssueDetailBodyProps): JSX.Element {
  const existingPath = issue.existingStudyNotePath;
  const existingTitle = issue.existingStudyNoteTitle ?? issue.concept;

  return (
    <>
      <p className="kicker lang-issue-kicker" data-kind={issue.category}>
        {CATEGORY_LABELS[issue.category]} · {issue.concept}
        {issue.band ? ` · ${issue.band}` : ''}
      </p>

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

      {issue.explanation.trim() && <p className="lang-explanation">{issue.explanation}</p>}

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
            {noticingOpen ? 'Hide noticing cue' : 'Try noticing'}
          </button>
          {noticingOpen && <p className="lang-noticing-cue">{issue.noticingCue}</p>}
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
  onSelectIssue,
  onOpenNote,
  onOpenStudyNoteSheet,
  onAppendToStudyNote,
}: HighlightedProseProps): JSX.Element {
  const segments = useMemo(() => buildProseSegments(text, issues), [text, issues]);
  const isNarrow = useNarrowPane(860);
  const [popoverNoticingOpen, setPopoverNoticingOpen] = useState<Record<string, boolean>>({});

  if (!text.trim()) {
    return <p className="empty-line">No response text recorded for this lesson yet.</p>;
  }

  return (
    <div className="lang-reviewed-prose" data-testid="reviewed-prose">
      {segments.map((segment) => {
        if (segment.kind === 'text') {
          return <span key={segment.key}>{segment.text}</span>;
        }

        const isSelected = selectedIssueId === segment.issueId;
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
            {isNarrow && isSelected && (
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
  );
}

export interface FeedbackRailProps {
  feedback: LessonFeedback;
  selectedIssueId?: string;
  showStudyNotes: boolean;
  appendedIssueIds: ReadonlySet<string>;
  isSpeakingModel?: boolean;
  onSpeakReformulation?: (text: string) => void;
  onStopSpeaking?: () => void;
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
  isSpeakingModel = false,
  onSpeakReformulation,
  onStopSpeaking,
  onSelectIssue,
  onOpenNote,
  onOpenStudyNoteSheet,
  onAppendToStudyNote,
}: FeedbackRailProps): JSX.Element {
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const [openNoticing, setOpenNoticing] = useState<Record<string, boolean>>({});
  const [showReformulation, setShowReformulation] = useState(false);

  useEffect(() => {
    if (!selectedIssueId) return;
    const target = cardRefs.current.get(selectedIssueId);
    target?.scrollIntoView?.({ block: 'nearest' });
  }, [selectedIssueId]);

  const evalBadge = feedback.evaluationLabel ?? feedback.cefrEstimate;
  const reformulationText = feedback.reformulation?.trim();

  return (
    <aside className="lang-feedback-rail" aria-label="Language feedback" data-testid="feedback-rail">
      <div className="lang-rubric-card glass">
        <div className="lang-rubric-head">
          <div>
            <p className="kicker">
              Evaluation · {feedback.source === 'ai' ? 'AI Review' : 'Offline Check'}
            </p>
            <p className="lang-rubric-band">{evalBadge}</p>
          </div>
          <div className="lang-rubric-score">
            <CountUp value={feedback.score} />
            <span className="of"> / 100</span>
          </div>
        </div>

        {feedback.summary.trim() && <p className="lang-rubric-summary">{feedback.summary}</p>}

        <div className="lang-rubric-bars">
          {(
            [
              ['Range', feedback.rubric.range],
              ['Accuracy', feedback.rubric.accuracy],
              ['Coherence', feedback.rubric.coherence],
              ['Register', feedback.rubric.register],
            ] as const
          ).map(([label, val]) => (
            <div key={label} className="lang-rubric-row">
              <span className="lang-rubric-label">{label}</span>
              <Bar share={Math.round(val) / 100} />
              <span className="lang-rubric-val count">{Math.round(val)}</span>
            </div>
          ))}
        </div>

        {reformulationText && (
          <div className="lang-reformulation-wrap">
            <div className="lang-reformulation-bar">
              <button
                type="button"
                className="lang-noticing-toggle"
                aria-expanded={showReformulation}
                onClick={() => setShowReformulation((prev) => !prev)}
              >
                {showReformulation ? 'Hide model reformulation' : 'Model reformulation'}
              </button>
              {onSpeakReformulation && (
                <button
                  type="button"
                  className="quiet-chip"
                  onClick={() => {
                    if (isSpeakingModel) onStopSpeaking?.();
                    else onSpeakReformulation(reformulationText);
                  }}
                >
                  {isSpeakingModel ? 'Stop audio' : 'Read aloud'}
                </button>
              )}
            </div>
            {showReformulation && (
              <blockquote className="lang-reformulation-text">
                {reformulationText}
              </blockquote>
            )}
          </div>
        )}
      </div>

      {feedback.issues.length > 0 ? (
        <div className="lang-notes-stack">
          {feedback.issues.map((issue, idx) => {
            const issueId = feedbackIssueId(issue, idx);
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
          <p className="kicker">Clean Pass</p>
          <p className="lang-explanation">
            No recurring pattern errors flagged in this response.
          </p>
        </div>
      )}
    </aside>
  );
}
