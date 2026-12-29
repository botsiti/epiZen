import { useCallback, useEffect, useId, useRef, useState, type JSX } from 'react';
import { openExternalUrl } from '../../lib/api';
import { voiceProviderDisclosure, type VoiceSettings } from '../../lib/assistant/voice';
import {
  cefrBandRank,
  countWords,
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
import { DrillSession } from './DrillSession';
import { FeedbackRail, HighlightedProse } from './FeedbackRail';
import { computeEssayStats } from './proseSegments';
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

function speakingTargetSeconds(band: CefrBand): number {
  const rank = cefrBandRank(band);
  if (rank <= 1) return 60;
  if (rank <= 3) return 90;
  return 120;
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
  onAcceptVoiceConsent?: (next: VoiceSettings) => Promise<void> | void;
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
  onNewExercise?: () => void;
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
  onAcceptVoiceConsent,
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
  onNewExercise,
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
  const [targetsOpen, setTargetsOpen] = useState(false);
  const [copiedConflict, setCopiedConflict] = useState(false);

  if (lesson.path !== seenPath) {
    setSeenPath(lesson.path);
    setSelectedIssueId(undefined);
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

  const voiceConsentTitleId = useId();
  const [voiceConsentChecked, setVoiceConsentChecked] = useState(false);
  const voice = useVoice(handleVoiceTranscript, aiConfig.provider, voiceSettings, undefined, onAcceptVoiceConsent);
  const voiceConsentKey = voice.pendingCloudConsent
    ? `${voice.pendingCloudConsent.provider}:${voice.pendingCloudConsent.model}`
    : '';
  const [seenConsentKey, setSeenConsentKey] = useState(voiceConsentKey);
  if (voiceConsentKey !== seenConsentKey) {
    setSeenConsentKey(voiceConsentKey);
    setVoiceConsentChecked(false);
  }
  useEffect(() => {
    if (!voice.pendingCloudConsent) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        voice.cancelCloudConsent();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [voice]);

  useEffect(() => {
    if (voice.phase === 'recording') {
      recordedSecondsRef.current = voice.seconds;
    }
  }, [voice.phase, voice.seconds]);

  const isProseMode = lesson.mode === 'writing' || lesson.mode === 'speaking';
  const isDrillMode = lesson.mode === 'grammar' || lesson.mode === 'vocabulary';
  const hasFeedback = Boolean(lesson.feedback);
  const showingReviewed = isProseMode && hasFeedback && !isRedrafting;
  const wordCount = countWords(lesson.response);
  const targetRange = wordRangeForBand(lesson.cefrTarget);
  const speakGoalSec = speakingTargetSeconds(lesson.cefrTarget);
  const metTargetsCount = lesson.pushedOutputTargets.filter((t) => t.met).length;
  const stats =
    isProseMode && lesson.feedback
      ? computeEssayStats(lesson.response, lesson.feedback.issues)
      : undefined;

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

  const showSideRail = isProseMode && hasFeedback;
  const evalBadge =
    lesson.feedback?.evaluationLabel ?? lesson.feedback?.cefrEstimate ?? lesson.cefrTarget;

  return (
    <section
      className={showSideRail ? 'lang-studio-grid has-rail' : 'lang-studio-grid'}
      data-testid="practice-studio"
      data-mode={lesson.mode}
    >
      <div className="lang-studio-main card glass">
        <header className="lang-studio-head">
          <div className="lang-studio-title-wrap">
            <p className="kicker">
              {PRACTICE_MODE_LABELS[lesson.mode]}
              {hasFeedback ? ' · Checked' : ''}
              {existsOnDisk ? (
                <>
                  {' · '}
                  <button
                    type="button"
                    className="lang-inline-link lang-kicker-link"
                    onClick={() => onOpenNote(lesson.path)}
                  >
                    Open full note ↗
                  </button>
                </>
              ) : null}
            </p>
            <h3 className="lang-studio-title">{lesson.title}</h3>
          </div>

          <div className="lang-studio-head-right">
            <span className="lang-cefr-badge" title={`CEFR ${evalBadge}`}>
              {evalBadge}
            </span>
          </div>
        </header>

        {showingReviewed && stats && (
          <div className="lang-reviewed-toolbar">
            <div className="lang-stat-pills">
              <span className="lang-stat-pill count">
                {stats.words} {stats.words === 1 ? 'word' : 'words'}
              </span>
              <span className="lang-stat-pill count">
                {stats.errorCount} {stats.errorCount === 1 ? 'error' : 'errors'}
              </span>
              <span className="lang-stat-pill count">{stats.errorsPer100w} / 100w</span>
              {stats.focusLabels.length > 0 && (
                <span className="lang-stat-pill">
                  focus: {stats.focusLabels.join(', ')}
                </span>
              )}
            </div>

            <div className="lang-view-toggle" role="group" aria-label="Response view mode">
              <button
                type="button"
                className={showingReviewed ? 'nav-chip is-action' : 'nav-chip'}
                aria-pressed={showingReviewed}
                onClick={() => setIsRedrafting(false)}
                data-testid="toggle-reviewed-view"
              >
                Marked copy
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
          </div>
        )}

        {isProseMode && hasFeedback && isRedrafting && (
          <div className="lang-view-toggle" role="group" aria-label="Response view mode">
            <button
              type="button"
              className="nav-chip"
              aria-pressed={false}
              onClick={() => setIsRedrafting(false)}
              data-testid="toggle-reviewed-view"
            >
              ← Back to marked copy
            </button>
            <button
              type="button"
              className="nav-chip is-action"
              aria-pressed
              onClick={() => setIsRedrafting(true)}
              data-testid="toggle-edit-view"
            >
              Editing draft
            </button>
          </div>
        )}

        {!showingReviewed && !isDrillMode && (
          <div className="lang-prompt-box">
            <p className="lang-prompt-text">{cleanTargetLabel(lesson.prompt)}</p>
            {lesson.mode === 'speaking' &&
              lesson.talkingPoints &&
              lesson.talkingPoints.length > 0 && (
                <ol className="lang-talking-points">
                  {lesson.talkingPoints.map((point) => (
                    <li key={point}>{point}</li>
                  ))}
                </ol>
              )}
          </div>
        )}

        {!showingReviewed && lesson.pushedOutputTargets.length > 0 && (
          <div className="lang-pushed-targets">
            <button
              type="button"
              className="lang-targets-toggle"
              aria-expanded={targetsOpen}
              onClick={() => setTargetsOpen((prev) => !prev)}
            >
              <span className="kicker">
                Optional goals ({metTargetsCount}/{lesson.pushedOutputTargets.length})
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
                          Open note →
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
                  onClick={() => onOpenSettings('language')}
                  data-testid="connect-ai-settings"
                >
                  Connect AI in Language settings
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

        {isDrillMode ? (
          <DrillSession
            lessonPath={lesson.path}
            mode={lesson.mode as 'grammar' | 'vocabulary'}
            drills={lesson.drills}
            showStudyNotes={showStudyNotes}
            isBusy={isBusy}
            onUpdateAnswer={updateDrillAnswer}
            onFinishSession={() => {
              void onFinishAndCheck(true);
            }}
            onNewSet={onNewExercise}
            onCreateStudyNote={onOpenStudyNoteSheet}
          />
        ) : lesson.mode === 'speaking' ? (
          <div className="lang-speaking-studio">
            <div className="lang-voice-bar glass" data-phase={voice.phase}>
              <div className="lang-voice-meter">
                <span className="lang-voice-dot" data-phase={voice.phase} aria-hidden="true" />
                <span className="kicker">
                  {voice.phase === 'recording'
                    ? 'Listening'
                    : voice.phase === 'transcribing'
                      ? 'Transcribing'
                      : voice.phase === 'requesting'
                        ? 'Starting mic'
                        : 'Ready to speak'}
                </span>
                <Bar share={voice.phase === 'recording' ? Math.max(0.06, voice.level) : 0} />
                <span className="count lang-voice-timer">
                  {formatElapsed(
                    voice.phase === 'recording' ? voice.seconds : (lesson.durationSeconds ?? 0),
                  )}
                  <span className="faint"> / {formatElapsed(speakGoalSec)}</span>
                </span>
              </div>

              <div className="lang-chip-row">
                {voice.phase === 'idle' && (
                  <>
                    <button
                      type="button"
                      className="primary-button"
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
                      Stop & transcribe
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
                label="Marked transcript"
                onSelectIssue={setSelectedIssueId}
                onOpenNote={onOpenNote}
                onOpenStudyNoteSheet={onOpenStudyNoteSheet}
                onAppendToStudyNote={onAppendToStudyNote}
              />
            ) : (
              <label className="field lang-prose-field">
                <span>Your transcript</span>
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
                  placeholder="Hit Record and talk naturally — your transcript lands here so you can check it…"
                  aria-label="Spoken transcript"
                  data-testid="speaking-transcript-input"
                />
              </label>
            )}

            <label className="field">
              <span>One phrase you want to say better (optional)</span>
              <input
                type="text"
                value={lesson.selfNoticing ?? ''}
                onChange={(event) =>
                  onChangeLesson({
                    ...lesson,
                    selfNoticing: event.target.value,
                  })
                }
                placeholder="e.g. do a mistake → make a mistake"
                aria-label="Self-noticing phrase"
                data-testid="speaking-self-noticing"
              />
            </label>
          </div>
        ) : (
          <div className="lang-writing-studio">
            {showingReviewed && lesson.feedback ? (
              <>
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
                <p className="lang-marked-hint faint">
                  Click any red mark to see the plain-English fix and turn it into a study note.
                </p>
              </>
            ) : (
              <div className="lang-composer-wrap">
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
                  placeholder="Start writing in your own words. When done, hit Finish & Check for red/green feedback…"
                  aria-label="Essay response"
                  data-testid="writing-prose-input"
                />
                <div className="lang-word-meter" aria-hidden="true">
                  <Bar share={Math.min(1, wordCount / Math.max(1, targetRange.min))} />
                </div>
              </div>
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
                  ? ` · Goal ${targetRange.min}–${targetRange.max}`
                  : ''}
              </>
            ) : (
              <>
                <strong className="lang-word-num">
                  {lesson.drills.filter((d) => d.answer.trim().length > 0).length}
                </strong>{' '}
                / {lesson.drills.length} answered
              </>
            )}
          </div>

          <div className="lang-studio-actions">
            {busyAction === 'checking-ai' ? (
              <>
                <span className="lang-analyzing-label faint" data-testid="analyzing-status">
                  Checking your writing…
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
                {hasFeedback && onNewExercise && (
                  <button
                    type="button"
                    className="quiet-chip"
                    onClick={onNewExercise}
                    data-testid="new-exercise-button"
                  >
                    + New {PRACTICE_MODE_LABELS[lesson.mode].toLowerCase()}
                  </button>
                )}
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
                  {busyAction === 'finishing'
                    ? 'Saving…'
                    : hasFeedback && isProseMode
                      ? 'Re-check'
                      : 'Finish & Check'}
                </button>
              </>
            )}
          </div>
        </footer>
      </div>

      {showSideRail && lesson.feedback && (
        <FeedbackRail
          feedback={lesson.feedback}
          selectedIssueId={selectedIssueId}
          showStudyNotes={showStudyNotes}
          appendedIssueIds={appendedIssueIds}
          onSelectIssue={setSelectedIssueId}
          onOpenNote={onOpenNote}
          onOpenStudyNoteSheet={onOpenStudyNoteSheet}
          onAppendToStudyNote={onAppendToStudyNote}
        />
      )}
      {voice.pendingCloudConsent && (() => {
        const disclosure = voiceProviderDisclosure(voice.pendingCloudConsent.provider, voice.pendingCloudConsent.model);
        return (
          <div
            className="lang-voice-consent-backdrop"
            role="presentation"
            onClick={(event) => {
              if (event.target === event.currentTarget) voice.cancelCloudConsent();
            }}
          >
            <div
              className="lang-voice-consent-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby={voiceConsentTitleId}
              data-testid="voice-cloud-consent-modal"
            >
              <h3 id={voiceConsentTitleId} className="lang-voice-consent-title">
                Upload voice recording to {disclosure.shortRecipient}?
              </h3>
              <p className="lang-voice-consent-copy">
                <strong>Recipient:</strong> {disclosure.recipientName} (<code>{disclosure.endpointLabel}</code>).
              </p>
              <p className="lang-voice-consent-copy">{disclosure.summary}</p>
              <p className="lang-voice-consent-note">
                You can keep audio on this Mac at any time by choosing On-device dictation in Settings → Language.
              </p>
              <div className="lang-voice-consent-links">
                {disclosure.privacyLinks.map((link) => (
                  <a
                    key={link.url}
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="lang-voice-consent-link"
                    onClick={(event) => {
                      event.preventDefault();
                      void openExternalUrl(link.url).catch(() => undefined);
                    }}
                  >
                    {link.label}
                  </a>
                ))}
              </div>
              <label className="lang-voice-consent-optin">
                <input
                  type="checkbox"
                  checked={voiceConsentChecked}
                  disabled={voice.consentSaving}
                  onChange={(event) => setVoiceConsentChecked(event.target.checked)}
                  data-testid="voice-consent-checkbox"
                />
                <span>
                  I consent to uploading my voice recordings to {disclosure.recipientName} for transcription.
                </span>
              </label>
              {voice.consentError && (
                <p className="form-error" role="alert" data-testid="voice-consent-error">
                  {voice.consentError}
                </p>
              )}
              <div className="lang-chip-row lang-voice-consent-actions">
                <button
                  type="button"
                  className="nav-chip"
                  disabled={voice.consentSaving}
                  onClick={voice.cancelCloudConsent}
                  data-testid="voice-consent-cancel"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="primary-button"
                  disabled={!voiceConsentChecked || voice.consentSaving}
                  onClick={() => void voice.confirmCloudConsent()}
                  data-testid="voice-consent-confirm"
                >
                  {voice.consentSaving ? 'Saving…' : `Upload & remember ${disclosure.shortRecipient}`}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </section>
  );
}
