import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import type { VoiceSettings } from '../../lib/assistant/voice';
import {
  cefrBandRank,
  countWords,
  isDrillAnswerCorrect,
  NATION_STRAND_LABELS,
  PRACTICE_MODE_LABELS,
  type CefrBand,
  type DrillItem,
  type FeedbackIssue,
  type LanguageLesson,
  type LanguageSettings,
} from '../../lib/language';
import type { LanguageAiConfig } from '../../lib/language/ai';
import { Bar } from '../periodic/parts';
import { useVoice } from '../useVoice';
import { FeedbackRail, HighlightedProse } from './FeedbackRail';
import type {
  LanguageAiNotice,
  LanguageBusyAction,
  LanguageConflictState,
} from './useLanguageActions';

function wordRangeForBand(band: CefrBand): { min: number; max: number } {
  const rank = cefrBandRank(band);
  if (rank <= 1) return { min: 45, max: 80 };
  if (rank <= 3) return { min: 140, max: 200 };
  return { min: 220, max: 320 };
}

function formatElapsed(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs < 10 ? `0${secs}` : String(secs)}`;
}

function cleanTargetLabel(raw: string): string {
  return raw
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1');
}

export interface PracticeStudioProps {
  lesson: LanguageLesson;
  existsOnDisk: boolean;
  settings: LanguageSettings;
  aiConfig: LanguageAiConfig;
  voiceSettings?: VoiceSettings;
  spokenReplies?: boolean;
  showStudyNotes: boolean;
  busyAction?: LanguageBusyAction;
  aiNotice?: LanguageAiNotice;
  conflict?: LanguageConflictState;
  actionError?: string;
  appendedIssueIds: ReadonlySet<string>;
  onChangeLesson: (next: LanguageLesson) => void;
  onSaveDraft: () => Promise<void>;
  onFinishAndCheck: (runCheck?: boolean) => Promise<void>;
  onRetryAiCheck: () => Promise<void>;
  onCancelAi: () => void;
  onRecoverConflict: () => Promise<void>;
  onDismissConflict: () => void;
  onOpenNote: (path: string) => void;
  onOpenSettings?: (section?: string) => void;
  onOpenStudyNoteSheet: (issue: FeedbackIssue) => void;
  onAppendToStudyNote: (issue: FeedbackIssue, issueId: string) => void;
}

export function PracticeStudio({
  lesson,
  existsOnDisk,
  settings,
  aiConfig,
  voiceSettings,
  spokenReplies = false,
  showStudyNotes,
  busyAction,
  aiNotice,
  conflict,
  actionError,
  appendedIssueIds,
  onChangeLesson,
  onSaveDraft,
  onFinishAndCheck,
  onRetryAiCheck,
  onCancelAi,
  onRecoverConflict,
  onDismissConflict,
  onOpenNote,
  onOpenSettings,
  onOpenStudyNoteSheet,
  onAppendToStudyNote,
}: PracticeStudioProps): JSX.Element {
  const feedbackSignature = lesson.feedback
    ? `${lesson.path}:${lesson.feedback.score}:${lesson.feedback.issues.length}:${lesson.feedback.source ?? ''}`
    : '';

  const [seenSignature, setSeenSignature] = useState(feedbackSignature);
  const [seenPath, setSeenPath] = useState(lesson.path);
  const [isRedrafting, setIsRedrafting] = useState(false);
  const [selectedIssueId, setSelectedIssueId] = useState<string | undefined>(undefined);
  const [targetsOpen, setTargetsOpen] = useState(true);
  const [checkedDrills, setCheckedDrills] = useState<Record<string, boolean>>({});
  const [copiedConflict, setCopiedConflict] = useState(false);

  if (lesson.path !== seenPath) {
    setSeenPath(lesson.path);
    setSelectedIssueId(undefined);
    setCheckedDrills({});
    setIsRedrafting(false);
  }

  if (feedbackSignature !== seenSignature) {
    setSeenSignature(feedbackSignature);
    if (feedbackSignature) {
      setIsRedrafting(false);
    }
  }

  const lessonRef = useRef(lesson);
  const changeRef = useRef(onChangeLesson);
  const recordedSecondsRef = useRef(0);

  useEffect(() => {
    lessonRef.current = lesson;
    changeRef.current = onChangeLesson;
  }, [lesson, onChangeLesson]);

  const handleVoiceTranscript = useCallback((transcriptText: string): Promise<void> => {
    const current = lessonRef.current;
    const prevText = current.response.trim();
    const combined = prevText ? `${prevText}\n\n${transcriptText}` : transcriptText;
    const nextSeconds = (current.durationSeconds ?? 0) + Math.max(1, recordedSecondsRef.current);
    changeRef.current({
      ...current,
      response: combined,
      wordCount: countWords(combined),
      durationSeconds: nextSeconds,
    });
    return Promise.resolve();
  }, []);

  const voice = useVoice(handleVoiceTranscript, aiConfig.provider, voiceSettings);

  useEffect(() => {
    if (voice.phase === 'recording') {
      recordedSecondsRef.current = voice.seconds;
    }
  }, [voice.phase, voice.seconds]);

  const isProseMode = lesson.mode === 'writing' || lesson.mode === 'speaking';
  const hasFeedback = Boolean(lesson.feedback);
  const showingReviewed = isProseMode && hasFeedback && !isRedrafting;
  const wordCount = countWords(lesson.response);
  const targetRange = wordRangeForBand(lesson.cefrTarget);
  const metTargetsCount = lesson.pushedOutputTargets.filter((t) => t.met).length;

  const isBusy =
    busyAction === 'saving-draft' ||
    busyAction === 'finishing' ||
    busyAction === 'checking-ai';

  const updateDrillAnswer = (drillIndex: number, nextAnswer: string) => {
    const nextDrills: DrillItem[] = lesson.drills.map((item, idx) =>
      idx === drillIndex ? { ...item, answer: nextAnswer } : item,
    );
    onChangeLesson({
      ...lesson,
      drills: nextDrills,
    });
  };

  const togglePushedTarget = (targetIndex: number) => {
    const nextTargets = lesson.pushedOutputTargets.map((target, idx) =>
      idx === targetIndex ? { ...target, met: !target.met } : target,
    );
    onChangeLesson({
      ...lesson,
      pushedOutputTargets: nextTargets,
    });
  };

  const handleCopyConflict = async () => {
    if (!conflict) return;
    try {
      await navigator.clipboard?.writeText(conflict.draftText);
      setCopiedConflict(true);
    } catch {
      setCopiedConflict(false);
    }
  };

  return (
    <section
      className={hasFeedback ? 'lang-studio-grid has-rail' : 'lang-studio-grid'}
      data-testid="practice-studio"
      data-mode={lesson.mode}
    >
      <div className="lang-studio-main card glass">
        <header className="lang-studio-head">
          <div className="lang-studio-title-wrap">
            <p className="kicker">
              {PRACTICE_MODE_LABELS[lesson.mode]} · {NATION_STRAND_LABELS[lesson.strand]} · Target{' '}
              {lesson.cefrTarget}
            </p>
            <h3 className="lang-studio-title">{lesson.title}</h3>
            <p className="lang-studio-path faint">
              <code>{lesson.path}</code>
              {existsOnDisk && (
                <>
                  {' · '}
                  <button
                    type="button"
                    className="lang-inline-link"
                    onClick={() => onOpenNote(lesson.path)}
                  >
                    Open note
                  </button>
                </>
              )}
            </p>
          </div>

          {isProseMode && hasFeedback && (
            <div className="lang-view-toggle" role="group" aria-label="Response view mode">
              <button
                type="button"
                className={showingReviewed ? 'nav-chip is-action' : 'nav-chip'}
                aria-pressed={showingReviewed}
                onClick={() => setIsRedrafting(false)}
                data-testid="toggle-reviewed-view"
              >
                Reviewed view
              </button>
              <button
                type="button"
                className={!showingReviewed ? 'nav-chip is-action' : 'nav-chip'}
                aria-pressed={!showingReviewed}
                onClick={() => setIsRedrafting(true)}
                data-testid="toggle-edit-view"
              >
                Edit / Redraft
              </button>
            </div>
          )}
        </header>

        <div className="lang-prompt-box">
          <p className="lang-prompt-text">{cleanTargetLabel(lesson.prompt)}</p>
          {lesson.mode === 'speaking' && (
            <div className="lang-prompt-audio-row">
              {lesson.talkingPoints && lesson.talkingPoints.length > 0 && (
                <ul className="lang-talking-points">
                  {lesson.talkingPoints.map((point) => (
                    <li key={point}>{point}</li>
                  ))}
                </ul>
              )}
              <div className="lang-chip-row">
                <button
                  type="button"
                  className="quiet-chip"
                  onClick={() => {
                    if (voice.phase === 'speaking') voice.cancel();
                    else void voice.speak(cleanTargetLabel(lesson.prompt));
                  }}
                >
                  {voice.phase === 'speaking' ? 'Stop audio' : 'Read prompt aloud'}
                </button>
              </div>
            </div>
          )}
        </div>

        {lesson.pushedOutputTargets.length > 0 && (
          <div className="lang-pushed-targets">
            <button
              type="button"
              className="lang-targets-toggle"
              aria-expanded={targetsOpen}
              onClick={() => setTargetsOpen((prev) => !prev)}
            >
              <span className="kicker">
                Pushed Output Targets ({metTargetsCount}/{lesson.pushedOutputTargets.length})
              </span>
              <span className="faint">{targetsOpen ? 'Hide' : 'Show'}</span>
            </button>
            {targetsOpen && (
              <div className="lang-targets-list">
                {lesson.pushedOutputTargets.map((target, idx) => {
                  const targetNotePath = target.studyNotePath;
                  return (
                    <div key={`${target.label}-${idx}`} className="lang-target-chip">
                      <label>
                        <input
                          type="checkbox"
                          checked={target.met}
                          onChange={() => togglePushedTarget(idx)}
                        />
                        <span>{cleanTargetLabel(target.label)}</span>
                      </label>
                      {showStudyNotes && targetNotePath && (
                        <button
                          type="button"
                          className="lang-inline-link"
                          onClick={() => onOpenNote(targetNotePath)}
                        >
                          [[Note]]
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {conflict && (
          <div
            className="lang-conflict-banner glass"
            role="alert"
            data-testid="language-conflict-alert"
          >
            <p className="kicker">Save Conflict · Draft Preserved</p>
            <p className="lang-conflict-msg">{conflict.message}</p>
            <pre className="unsaved-text" data-testid="conflict-preserved-draft">
              {conflict.draftText}
            </pre>
            <div className="lang-chip-row">
              <button
                type="button"
                className="nav-chip is-action"
                onClick={() => {
                  void onRecoverConflict();
                }}
                data-testid="recover-conflict-copy"
              >
                Save as recovered copy
              </button>
              <button
                type="button"
                className="nav-chip"
                onClick={() => {
                  void handleCopyConflict();
                }}
                data-testid="copy-conflict-draft"
              >
                {copiedConflict ? 'Copied ✓' : 'Copy draft'}
              </button>
              <button
                type="button"
                className="quiet-chip"
                onClick={onDismissConflict}
              >
                Keep editing
              </button>
            </div>
          </div>
        )}

        {aiNotice && (
          <div className="notice glass lang-ai-notice" data-testid="language-ai-banner">
            <span>{aiNotice.message}</span>
            <div className="lang-chip-row">
              <button
                type="button"
                className="nav-chip is-action"
                disabled={isBusy}
                onClick={() => {
                  void onRetryAiCheck();
                }}
                data-testid="retry-ai-check"
              >
                Retry AI Check
              </button>
              {onOpenSettings && (
                <button
                  type="button"
                  className="nav-chip"
                  onClick={() => onOpenSettings('spike')}
                  data-testid="connect-ai-settings"
                >
                  Connect AI in Spike Settings
                </button>
              )}
            </div>
          </div>
        )}

        {actionError && (
          <p className="form-error" role="alert">
            {actionError}
          </p>
        )}

        {lesson.mode === 'grammar' || lesson.mode === 'vocabulary' ? (
          <div className="lang-drills-list" data-testid="drills-list">
            {lesson.drills.map((drill, idx) => {
              const wasCheckedLocally = Boolean(checkedDrills[drill.id]);
              const isEvaluated = drill.correct !== undefined || wasCheckedLocally;
              const isCorrect =
                drill.correct !== undefined
                  ? drill.correct
                  : drill.expectedAnswers.length > 0
                    ? isDrillAnswerCorrect(drill.answer, drill.expectedAnswers)
                    : drill.answer.trim().length > 0;

              return (
                <div
                  key={drill.id || idx}
                  className="lang-drill-card"
                  data-testid={`drill-card-${drill.index}`}
                >
                  <div className="lang-drill-head">
                    <span className="kicker">
                      Item {drill.index} · {drill.band} · {drill.concept}
                    </span>
                    {drill.targetHint && (
                      <span className="lang-hint-pill">Hint: {drill.targetHint}</span>
                    )}
                  </div>
                  <p className="lang-drill-instruction">{drill.instruction}</p>
                  <p className="lang-drill-prompt">“{drill.prompt}”</p>
                  <div className="composer-row">
                    <input
                      type="text"
                      value={drill.answer}
                      onChange={(event) => updateDrillAnswer(idx, event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && drill.answer.trim()) {
                          event.preventDefault();
                          setCheckedDrills((prev) => ({ ...prev, [drill.id]: true }));
                        }
                      }}
                      placeholder="Write the full natural sentence…"
                      aria-label={`Item ${drill.index} answer`}
                      data-testid={`drill-input-${drill.index}`}
                    />
                    <button
                      type="button"
                      className="nav-chip"
                      disabled={!drill.answer.trim()}
                      onClick={() =>
                        setCheckedDrills((prev) => ({ ...prev, [drill.id]: true }))
                      }
                      data-testid={`drill-check-${drill.index}`}
                    >
                      Check
                    </button>
                  </div>

                  {isEvaluated && drill.answer.trim() !== '' && (
                    <p
                      className="lang-drill-feedback"
                      data-correct={isCorrect ? 'true' : 'false'}
                      data-testid={`drill-feedback-${drill.index}`}
                    >
                      {isCorrect ? (
                        <>
                          <strong>Accurate:</strong> {drill.explanation}
                        </>
                      ) : (
                        <>
                          <strong>Target:</strong>{' '}
                          {drill.expectedAnswers[0] ? `“${drill.expectedAnswers[0]}” — ` : ''}
                          {drill.explanation}
                        </>
                      )}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        ) : lesson.mode === 'speaking' ? (
          <div className="lang-speaking-studio">
            <div className="lang-voice-bar glass" data-phase={voice.phase}>
              <div className="lang-voice-meter">
                <span className="kicker">
                  {voice.phase === 'recording'
                    ? 'Listening'
                    : voice.phase === 'transcribing'
                      ? 'Transcribing'
                      : voice.phase === 'requesting'
                        ? 'Microphone'
                        : 'Voice Recorder'}
                </span>
                <Bar share={voice.phase === 'recording' ? Math.max(0.06, voice.level) : 0} />
                <span className="count lang-voice-timer">
                  {formatElapsed(voice.phase === 'recording' ? voice.seconds : lesson.durationSeconds ?? 0)}
                </span>
              </div>

              <div className="lang-chip-row">
                {voice.phase === 'idle' && (
                  <>
                    <button
                      type="button"
                      className="nav-chip is-action"
                      onClick={() => {
                        void voice.start();
                      }}
                      data-testid="speaking-record"
                    >
                      Record
                    </button>
                    {voice.canRetry && (
                      <button
                        type="button"
                        className="nav-chip"
                        onClick={voice.retry}
                        data-testid="speaking-retry"
                      >
                        Retry
                      </button>
                    )}
                  </>
                )}
                {voice.phase === 'recording' && (
                  <>
                    <button
                      type="button"
                      className="primary-button"
                      onClick={voice.stop}
                      data-testid="speaking-send"
                    >
                      Send voice
                    </button>
                    <button
                      type="button"
                      className="nav-chip"
                      onClick={voice.cancel}
                      data-testid="speaking-cancel"
                    >
                      Cancel
                    </button>
                  </>
                )}
                {(voice.phase === 'requesting' || voice.phase === 'transcribing') && (
                  <button
                    type="button"
                    className="nav-chip"
                    onClick={voice.cancel}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>

            {voice.error && (
              <p className="form-error" role="alert">
                {voice.error}
              </p>
            )}

            {showingReviewed && lesson.feedback ? (
              <HighlightedProse
                text={lesson.response}
                issues={lesson.feedback.issues}
                selectedIssueId={selectedIssueId}
                showStudyNotes={showStudyNotes}
                appendedIssueIds={appendedIssueIds}
                onSelectIssue={setSelectedIssueId}
                onOpenNote={onOpenNote}
                onOpenStudyNoteSheet={onOpenStudyNoteSheet}
                onAppendToStudyNote={onAppendToStudyNote}
              />
            ) : (
              <label className="field lang-prose-field">
                <span>Transcript (editable)</span>
                <textarea
                  rows={7}
                  value={lesson.response}
                  onChange={(event) =>
                    onChangeLesson({
                      ...lesson,
                      response: event.target.value,
                      wordCount: countWords(event.target.value),
                    })
                  }
                  placeholder="Record your spoken response above, or type/edit your verbatim transcript here…"
                  aria-label="Spoken transcript"
                  data-testid="speaking-transcript-input"
                />
              </label>
            )}

            <label className="field">
              <span>Self-Noticing Phrase (optional)</span>
              <input
                type="text"
                value={lesson.selfNoticing ?? ''}
                onChange={(event) =>
                  onChangeLesson({
                    ...lesson,
                    selfNoticing: event.target.value,
                  })
                }
                placeholder="Highlight one phrase from your transcript you want to express more naturally…"
                aria-label="Self-noticing phrase"
                data-testid="speaking-self-noticing"
              />
            </label>
          </div>
        ) : (
          <div className="lang-writing-studio">
            {showingReviewed && lesson.feedback ? (
              <HighlightedProse
                text={lesson.response}
                issues={lesson.feedback.issues}
                selectedIssueId={selectedIssueId}
                showStudyNotes={showStudyNotes}
                appendedIssueIds={appendedIssueIds}
                onSelectIssue={setSelectedIssueId}
                onOpenNote={onOpenNote}
                onOpenStudyNoteSheet={onOpenStudyNoteSheet}
                onAppendToStudyNote={onAppendToStudyNote}
              />
            ) : (
              <textarea
                className="lang-prose-composer"
                rows={10}
                value={lesson.response}
                onChange={(event) =>
                  onChangeLesson({
                    ...lesson,
                    response: event.target.value,
                    wordCount: countWords(event.target.value),
                  })
                }
                placeholder="Write in your own words. Click Finish & Check when ready…"
                aria-label="Essay response"
                data-testid="writing-prose-input"
              />
            )}
          </div>
        )}

        <footer className="lang-studio-foot">
          <div className="lang-word-readout count faint" data-testid="word-counter">
            {isProseMode ? (
              <>
                <strong className="lang-word-num">{wordCount}</strong>{' '}
                {wordCount === 1 ? 'word' : 'words'}
                {lesson.mode === 'writing'
                  ? ` · Target ${targetRange.min}–${targetRange.max}`
                  : ''}
              </>
            ) : (
              <>
                <strong className="lang-word-num">
                  {lesson.drills.filter((d) => d.answer.trim().length > 0).length}
                </strong>{' '}
                / {lesson.drills.length} items answered
              </>
            )}
          </div>

          <div className="lang-studio-actions">
            {busyAction === 'checking-ai' ? (
              <>
                <span className="lang-analyzing-label faint" data-testid="analyzing-status">
                  Analyzing patterns…
                </span>
                <button
                  type="button"
                  className="nav-chip"
                  onClick={onCancelAi}
                  data-testid="cancel-ai-check"
                >
                  Cancel
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="nav-chip"
                  disabled={isBusy}
                  onClick={() => {
                    void onSaveDraft();
                  }}
                  data-testid="save-draft-button"
                >
                  {busyAction === 'saving-draft' ? 'Saving…' : 'Save draft'}
                </button>
                {!settings.autoCheckOnFinish && (
                  <button
                    type="button"
                    className="nav-chip"
                    disabled={isBusy}
                    onClick={() => {
                      void onFinishAndCheck(false);
                    }}
                    data-testid="finish-without-check"
                  >
                    Finish
                  </button>
                )}
                <button
                  type="button"
                  className="primary-button"
                  disabled={isBusy}
                  onClick={() => {
                    void onFinishAndCheck(true);
                  }}
                  data-testid="finish-and-check-button"
                >
                  {busyAction === 'finishing' ? 'Saving…' : 'Finish & Check'}
                </button>
              </>
            )}
          </div>
        </footer>
      </div>

      {lesson.feedback && (
        <FeedbackRail
          feedback={lesson.feedback}
          selectedIssueId={selectedIssueId}
          showStudyNotes={showStudyNotes}
          appendedIssueIds={appendedIssueIds}
          isSpeakingModel={voice.phase === 'speaking'}
          onSpeakReformulation={
            spokenReplies || lesson.mode === 'speaking'
              ? (text) => {
                  void voice.speak(text);
                }
              : undefined
          }
          onStopSpeaking={voice.cancel}
          onSelectIssue={setSelectedIssueId}
          onOpenNote={onOpenNote}
          onOpenStudyNoteSheet={onOpenStudyNoteSheet}
          onAppendToStudyNote={onAppendToStudyNote}
        />
      )}
    </section>
  );
}
