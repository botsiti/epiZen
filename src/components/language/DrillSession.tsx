import { useCallback, useEffect, useMemo, useState, type JSX } from 'react';
import {
  isDrillAnswerCorrect,
  type DrillItem,
  type FeedbackCategory,
  type FeedbackIssue,
} from '../../lib/language';
import { InlineEmphasis } from './inlineText';
import { stripRawBackticks } from './proseSegments';

function isAnswerRight(drill: DrillItem, candidate: string): boolean {
  const trimmed = candidate.trim();
  if (!trimmed) return false;
  if (drill.expectedAnswers.length === 0) return true;
  if (isDrillAnswerCorrect(trimmed, drill.expectedAnswers)) return true;
  if (drill.blankSentence?.includes('___')) {
    const filled = drill.blankSentence.replace('___', trimmed);
    if (isDrillAnswerCorrect(filled, drill.expectedAnswers)) return true;
  }
  return false;
}

function preferredTargetLabel(drill: DrillItem): string {
  if (drill.options && drill.options.length > 0) {
    const matched = drill.options.find((opt) => isAnswerRight(drill, opt));
    if (matched) return matched;
  }
  return drill.expectedAnswers[0] ?? '';
}

function resolveInteraction(drill: DrillItem): 'choice' | 'tiles' | 'text' {
  if (drill.interaction === 'choice' && drill.options && drill.options.length >= 2) return 'choice';
  if (drill.interaction === 'tiles' && drill.chunks && drill.chunks.length >= 2) return 'tiles';
  if (drill.options && drill.options.length >= 2) return 'choice';
  if (drill.chunks && drill.chunks.length >= 2) return 'tiles';
  return 'text';
}

function joinChunks(indices: readonly number[], chunks: readonly string[]): string {
  return indices.map((i) => chunks[i] ?? '').filter(Boolean).join(' ').trim();
}

export interface DrillSessionProps {
  lessonPath: string;
  mode: 'grammar' | 'vocabulary';
  drills: readonly DrillItem[];
  showStudyNotes: boolean;
  isBusy: boolean;
  onUpdateAnswer: (drillIndex: number, answer: string) => void;
  onFinishSession: () => void;
  onNewSet?: () => void;
  onCreateStudyNote: (issue: FeedbackIssue) => void;
}

/**
 * Duolingo-inspired, calm-Epizen interactive drill stepper:
 * one focused card at a time, segmented progress bar, tap-to-pick choices (keys 1–4)
 * and tap-to-order word tiles — zero answer-spoiling hints, zero forced full-sentence typing.
 */
export function DrillSession({
  lessonPath,
  mode,
  drills,
  showStudyNotes,
  isBusy,
  onUpdateAnswer,
  onFinishSession,
  onNewSet,
  onCreateStudyNote,
}: DrillSessionProps): JSX.Element {
  const [seenPath, setSeenPath] = useState(lessonPath);
  const [step, setStep] = useState(0);
  const [checkedById, setCheckedById] = useState<Record<string, boolean>>({});
  const [tileOrderById, setTileOrderById] = useState<Record<string, number[]>>({});
  const [showSummary, setShowSummary] = useState(() => drills.length > 0 && drills.every((d) => d.correct !== undefined));

  if (lessonPath !== seenPath) {
    setSeenPath(lessonPath);
    const alreadyReviewed = drills.length > 0 && drills.every((d) => d.correct !== undefined);
    setStep(0);
    setCheckedById({});
    setTileOrderById({});
    setShowSummary(alreadyReviewed);
  }

  const safeStep = drills.length > 0 ? Math.min(step, drills.length - 1) : 0;
  const drill = drills[safeStep];

  const isDrillChecked = useCallback(
    (item: DrillItem): boolean => Boolean(checkedById[item.id]) || item.correct !== undefined,
    [checkedById],
  );

  const isDrillCorrect = useCallback(
    (item: DrillItem): boolean =>
      item.correct !== undefined ? item.correct : isAnswerRight(item, item.answer),
    [],
  );

  const checkedCount = useMemo(
    () => drills.filter((item) => isDrillChecked(item)).length,
    [drills, isDrillChecked],
  );
  const correctCount = useMemo(
    () => drills.filter((item) => isDrillChecked(item) && isDrillCorrect(item)).length,
    [drills, isDrillChecked, isDrillCorrect],
  );

  const handleCheckCurrent = useCallback(() => {
    if (!drill || !drill.answer.trim()) return;
    setCheckedById((prev) => ({ ...prev, [drill.id]: true }));
  }, [drill]);

  const handleNext = useCallback(() => {
    if (safeStep + 1 < drills.length) {
      setStep(safeStep + 1);
    } else {
      setShowSummary(true);
    }
  }, [safeStep, drills.length]);

  const handlePickOption = useCallback(
    (opt: string) => {
      if (!drill || isDrillChecked(drill)) return;
      onUpdateAnswer(safeStep, opt);
    },
    [drill, isDrillChecked, onUpdateAnswer, safeStep],
  );

  const handleToggleTile = useCallback(
    (chunkIdx: number) => {
      if (!drill || !drill.chunks || isDrillChecked(drill)) return;
      const prevOrder = tileOrderById[drill.id] ?? [];
      const existingPos = prevOrder.indexOf(chunkIdx);
      const nextOrder =
        existingPos >= 0
          ? prevOrder.filter((i) => i !== chunkIdx)
          : [...prevOrder, chunkIdx];
      setTileOrderById((prev) => ({ ...prev, [drill.id]: nextOrder }));
      onUpdateAnswer(safeStep, joinChunks(nextOrder, drill.chunks));
    },
    [drill, isDrillChecked, onUpdateAnswer, safeStep, tileOrderById],
  );

  const handleClearTiles = useCallback(() => {
    if (!drill || isDrillChecked(drill)) return;
    setTileOrderById((prev) => ({ ...prev, [drill.id]: [] }));
    onUpdateAnswer(safeStep, '');
  }, [drill, isDrillChecked, onUpdateAnswer, safeStep]);

  // Tactile keyboard flow: 1–4 pick a choice, Enter checks or continues.
  useEffect(() => {
    if (showSummary || !drill) return;
    const interaction = resolveInteraction(drill);
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (event.defaultPrevented || target?.closest('[role="dialog"], dialog') || event.metaKey || event.ctrlKey || event.altKey) return;

      const checked = isDrillChecked(drill);
      if (interaction === 'choice' && !checked && drill.options) {
        const num = Number(event.key);
        if (num >= 1 && num <= drill.options.length) {
          const picked = drill.options[num - 1];
          if (picked) {
            event.preventDefault();
            handlePickOption(picked);
          }
          return;
        }
      }
      if (interaction === 'tiles' && !checked && event.key === 'Backspace' && drill.chunks) {
        const prevOrder = tileOrderById[drill.id] ?? [];
        if (prevOrder.length > 0) {
          event.preventDefault();
          const nextOrder = prevOrder.slice(0, -1);
          setTileOrderById((prev) => ({ ...prev, [drill.id]: nextOrder }));
          onUpdateAnswer(safeStep, joinChunks(nextOrder, drill.chunks));
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    showSummary,
    drill,
    isDrillChecked,
    handlePickOption,
    tileOrderById,
    onUpdateAnswer,
    safeStep,
  ]);

  const buildIssueForDrill = (item: DrillItem): FeedbackIssue => {
    const category: FeedbackCategory = mode === 'vocabulary' ? 'collocation' : 'grammar';
    const target = preferredTargetLabel(item);
    return {
      category,
      concept: item.concept,
      exactQuote: item.answer.trim() || item.prompt,
      occurrence: 1,
      ...(target ? { replacement: target } : {}),
      explanation: item.explanation,
      band: item.band,
      suggestedStudyNoteTitle: item.concept,
    };
  };

  if (drills.length === 0) {
    return <p className="empty-line">No practice items loaded yet.</p>;
  }

  return (
    <div className="lang-duo-shell" data-testid="drills-list">
      {/* Segmented Duolingo-style progress rail */}
      <div className="lang-duo-progress-row">
        <div className="lang-duo-segments" role="tablist" aria-label="Drill items">
          {drills.map((item, idx) => {
            const checked = isDrillChecked(item);
            const right = checked && isDrillCorrect(item);
            const wrong = checked && !right;
            const active = !showSummary && idx === safeStep;
            return (
              <button
                key={item.id || idx}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={`Item ${idx + 1}: ${item.concept}`}
                className={[
                  'lang-duo-seg',
                  active ? 'is-active' : '',
                  right ? 'is-right' : '',
                  wrong ? 'is-wrong' : '',
                  !checked && item.answer.trim() ? 'is-picked' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => {
                  setShowSummary(false);
                  setStep(idx);
                }}
                data-testid={`drill-step-${idx + 1}`}
              />
            );
          })}
        </div>
        <span className="lang-duo-counter count" data-testid="drill-progress-counter">
          {showSummary ? `${correctCount}/${checkedCount} right` : `${safeStep + 1} / ${drills.length}`}
        </span>
      </div>

      {showSummary ? (
        <div className="lang-duo-summary" data-testid="drill-summary">
          <div className="lang-duo-summary-head">
            <div>
              <p className="kicker">{checkedCount === drills.length ? 'Set complete' : 'Partial set'}</p>
              <h4 className="lang-duo-summary-title">
                {correctCount} of {checkedCount} checked answers correct
              </h4>
            </div>
            <span className="lang-duo-accuracy-pill count">
              {Math.round((correctCount / Math.max(1, checkedCount)) * 100)}%
            </span>
          </div>

          <ul className="lang-duo-summary-list">
            {drills.map((item, idx) => {
              const checked = isDrillChecked(item);
              const right = checked && isDrillCorrect(item);
              const target = preferredTargetLabel(item);
              return (
                <li
                  key={item.id || idx}
                  className={!checked ? 'lang-duo-summary-row' : right ? 'lang-duo-summary-row is-right' : 'lang-duo-summary-row is-wrong'}
                >
                  <span className="lang-duo-mark" aria-hidden="true">
                    {checked ? right ? '✓' : '✗' : '·'}
                  </span>
                  <div className="lang-duo-summary-body">
                    <button
                      type="button"
                      className="lang-duo-summary-concept"
                      onClick={() => {
                        setShowSummary(false);
                        setStep(idx);
                      }}
                    >
                      {item.concept} <span className="faint">· {item.band}</span>
                    </button>
                    {checked && !right && (
                      <p className="lang-diff">
                        {item.answer.trim() && (
                          <>
                            <del className="lang-before">{item.answer.trim()}</del>
                            <span className="lang-diff-arrow" aria-hidden="true"> → </span>
                          </>
                        )}
                        <ins className="lang-after">{target}</ins>
                      </p>
                    )}
                    <p className="lang-explanation">
                      {checked ? <InlineEmphasis text={item.explanation} /> : item.answer.trim() ? 'Unchecked' : 'Unanswered'}
                    </p>
                  </div>
                  {checked && !right && showStudyNotes && (
                    <button
                      type="button"
                      className="quiet-chip"
                      onClick={() => onCreateStudyNote(buildIssueForDrill(item))}
                    >
                      + Save note
                    </button>
                  )}
                </li>
              );
            })}
          </ul>

          <div className="lang-duo-summary-actions">
            <button
              type="button"
              className="primary-button"
              disabled={isBusy}
              onClick={onFinishSession}
              data-testid="drill-save-session"
            >
              {isBusy ? 'Saving…' : 'Save set'}
            </button>
            {onNewSet && (
              <button type="button" className="nav-chip" onClick={onNewSet}>
                New set
              </button>
            )}
            <button
              type="button"
              className="quiet-chip"
              onClick={() => {
                setShowSummary(false);
                setStep(0);
              }}
            >
              Review items
            </button>
          </div>
        </div>
      ) : drill ? (
        (() => {
          const interaction = resolveInteraction(drill);
          const checked = isDrillChecked(drill);
          const right = checked && isDrillCorrect(drill);
          const target = preferredTargetLabel(drill);
          const hasBlank = Boolean(drill.blankSentence?.includes('___'));
          const blankParts = hasBlank ? (drill.blankSentence ?? '').split('___') : [];
          const selectedTiles = tileOrderById[drill.id] ?? [];

          return (
            <div
              className="lang-duo-card"
              data-testid={`drill-card-${drill.index}`}
              data-interaction={interaction}
            >
              <div className="lang-duo-meta">
                <span className="kicker">
                  {drill.concept} · {drill.band}
                </span>
                <span className="lang-duo-instruction-tag">
                  {stripRawBackticks(drill.instruction)}
                </span>
              </div>

              {interaction === 'choice' && hasBlank ? (
                <p className="lang-duo-sentence" data-testid={`drill-sentence-${drill.index}`}>
                  {blankParts[0]}
                  <span
                    className={[
                      'lang-duo-blank',
                      drill.answer.trim() ? 'is-filled' : '',
                      checked ? (right ? 'is-right' : 'is-wrong') : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    {drill.answer.trim() || '_____'}
                  </span>
                  {blankParts.slice(1).join('___')}
                </p>
              ) : (
                <p className="lang-duo-sentence" data-testid={`drill-sentence-${drill.index}`}>
                  {stripRawBackticks(drill.prompt)}
                </p>
              )}

              {interaction === 'choice' && drill.options && (
                <div
                  className="lang-duo-options"
                  role="radiogroup"
                  aria-label={`Choices for item ${drill.index}`}
                >
                  {drill.options.map((opt, optIdx) => {
                    const isPicked = drill.answer.trim() === opt.trim();
                    const isTarget = isAnswerRight(drill, opt);
                    const stateClass = checked
                      ? isTarget
                        ? 'is-right'
                        : isPicked
                          ? 'is-wrong'
                          : 'is-muted'
                      : isPicked
                        ? 'is-picked'
                        : '';
                    return (
                      <button
                        key={`${opt}-${optIdx}`}
                        type="button"
                        role="radio"
                        aria-checked={isPicked}
                        disabled={checked}
                        className={`lang-duo-option ${stateClass}`.trim()}
                        onClick={() => handlePickOption(opt)}
                        data-testid={`drill-option-${drill.index}-${optIdx}`}
                      >
                        <span className="lang-duo-key" aria-hidden="true">
                          {optIdx + 1}
                        </span>
                        <span className="lang-duo-option-text">{opt}</span>
                        {checked && isTarget && (
                          <span className="lang-duo-badge-mark" aria-hidden="true">✓</span>
                        )}
                        {checked && isPicked && !isTarget && (
                          <span className="lang-duo-badge-mark" aria-hidden="true">✗</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}

              {interaction === 'tiles' && drill.chunks && (
                <div className="lang-duo-tiles-wrap">
                  <div
                    className={[
                      'lang-duo-answer-rail',
                      checked ? (right ? 'is-right' : 'is-wrong') : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    data-testid={`drill-tile-rail-${drill.index}`}
                  >
                    {selectedTiles.length > 0 ? (
                      selectedTiles.map((chunkIdx) => (
                        <button
                          key={`placed-${chunkIdx}`}
                          type="button"
                          disabled={checked}
                          className="lang-duo-tile is-placed"
                          onClick={() => handleToggleTile(chunkIdx)}
                        >
                          {drill.chunks![chunkIdx]}
                        </button>
                      ))
                    ) : drill.answer.trim() ? (
                      <span className="lang-duo-rail-text">{drill.answer}</span>
                    ) : (
                      <span className="lang-duo-rail-placeholder">
                        Tap chunks below in order…
                      </span>
                    )}
                  </div>

                  <div className="lang-duo-tile-bank">
                    {drill.chunks.map((chunk, chunkIdx) => {
                      const used = selectedTiles.includes(chunkIdx);
                      return (
                        <button
                          key={`bank-${chunkIdx}-${chunk}`}
                          type="button"
                          disabled={checked || used}
                          className={used ? 'lang-duo-tile is-used' : 'lang-duo-tile'}
                          onClick={() => handleToggleTile(chunkIdx)}
                          data-testid={`drill-tile-${drill.index}-${chunkIdx}`}
                        >
                          {chunk}
                        </button>
                      );
                    })}
                    {!checked && selectedTiles.length > 0 && (
                      <button
                        type="button"
                        className="quiet-chip lang-duo-clear"
                        onClick={handleClearTiles}
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>
              )}

              {interaction === 'text' && (
                <div className="composer-row">
                  <input
                    type="text"
                    value={drill.answer}
                    disabled={checked}
                    onChange={(event) => onUpdateAnswer(safeStep, event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && drill.answer.trim()) {
                        event.preventDefault();
                        handleCheckCurrent();
                      }
                    }}
                    placeholder="Type your answer…"
                    aria-label={`Item ${drill.index} answer`}
                    data-testid={`drill-input-${drill.index}`}
                  />
                </div>
              )}

              {checked && (
                <div
                  className={right ? 'lang-duo-feedback is-right' : 'lang-duo-feedback is-wrong'}
                  data-correct={right ? 'true' : 'false'}
                  data-testid={`drill-feedback-${drill.index}`}
                  role="status"
                >
                  <div className="lang-duo-feedback-copy">
                    <p className="lang-duo-feedback-title">
                      {right ? '✓ Spot on' : '✗ Not quite'}
                      {!right && target && (
                        <>
                          {' — '}
                          <ins className="lang-after">{target}</ins>
                        </>
                      )}
                    </p>
                    <p className="lang-duo-feedback-why">
                      <InlineEmphasis text={drill.explanation} />
                    </p>
                  </div>
                  {!right && showStudyNotes && (
                    <button
                      type="button"
                      className="nav-chip"
                      onClick={() => onCreateStudyNote(buildIssueForDrill(drill))}
                    >
                      + Create rule note
                    </button>
                  )}
                </div>
              )}

              <div className="lang-duo-controls">
                <button
                  type="button"
                  className="quiet-chip"
                  disabled={safeStep === 0}
                  onClick={() => setStep((prev) => Math.max(0, prev - 1))}
                >
                  ← Back
                </button>
                <div className="lang-chip-row">
                  {checkedCount === drills.length && !showSummary && (
                    <button
                      type="button"
                      className="quiet-chip"
                      onClick={() => setShowSummary(true)}
                    >
                      Summary
                    </button>
                  )}
                  {!checked ? (
                    <button
                      type="button"
                      className="primary-button"
                      disabled={!drill.answer.trim()}
                      onClick={handleCheckCurrent}
                      data-testid={`drill-check-${drill.index}`}
                    >
                      Check
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="primary-button"
                      onClick={handleNext}
                      data-testid={`drill-next-${drill.index}`}
                    >
                      {safeStep + 1 < drills.length ? 'Continue →' : 'See results →'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })()
      ) : null}
    </div>
  );
}
