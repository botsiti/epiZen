import { useCallback, useEffect, useMemo, useState, type JSX } from 'react';
import {
  CEFR_BAND_NAMES,
  countWords,
  getStage1Items,
  languagePaths,
  PLACEMENT_WRITING_PROMPTS,
  scorePlacement,
  selectStage2Items,
  selectWritingPrompt,
  type CefrBand,
  type PlacementItem,
  type PlacementResult,
  type PlacementSkill,
} from '../../lib/language';
import { Layer } from '../Layer';
import { CountUp } from '../periodic/motion';
import { Bar } from '../periodic/parts';

const SKILL_LABELS: Readonly<Record<PlacementSkill, string>> = {
  grammar: 'Grammar & Syntax',
  vocabulary: 'Vocabulary & Collocations',
  reading: 'Reading & Pragmatics',
};

const OPTION_KEYS = ['1', '2', '3', '4'] as const;

export interface PlacementWizardProps {
  date: string;
  folder: string;
  dailyGoalMinutes: number;
  aiEnabled: boolean;
  isSaving: boolean;
  isUpgradingAi: boolean;
  savedAssessmentPath?: string;
  error?: string;
  onSaveBaseline: (result: PlacementResult) => Promise<boolean>;
  onUpgradeWithAi: (result: PlacementResult) => Promise<PlacementResult | undefined>;
  onCancelAi: () => void;
  onOpenSettings?: (section?: string) => void;
  onClose: () => void;
}

function tierForBand(band: CefrBand): 1 | 2 | 3 {
  if (band === 'A1' || band === 'A2') return 1;
  if (band === 'B1' || band === 'B2') return 2;
  return 3;
}

export function PlacementWizard({
  date,
  folder,
  dailyGoalMinutes,
  aiEnabled,
  isSaving,
  isUpgradingAi,
  savedAssessmentPath,
  error,
  onSaveBaseline,
  onUpgradeWithAi,
  onCancelAi,
  onOpenSettings,
  onClose,
}: PlacementWizardProps): JSX.Element {
  const stage1Items = useMemo(() => getStage1Items(), []);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [tierOffset, setTierOffset] = useState<-1 | 0 | 1>(0);
  const [writingResponse, setWritingResponse] = useState('');
  const [result, setResult] = useState<PlacementResult | undefined>(undefined);
  const [leaving, setLeaving] = useState(false);

  const stage2 = useMemo(() => selectStage2Items(answers), [answers]);
  const objectiveItems: readonly PlacementItem[] = useMemo(
    () => (step < stage1Items.length ? stage1Items : [...stage1Items, ...stage2.items]),
    [step, stage1Items, stage2.items],
  );

  const totalObjectiveCount = stage1Items.length + stage2.items.length;
  const totalSteps = totalObjectiveCount + 1;
  const isWritingStep = !result && step >= totalObjectiveCount;
  const currentItem = !result && !isWritingStep ? objectiveItems[step] : undefined;

  const provisionalObjective = useMemo(
    () =>
      scorePlacement({
        answers,
        date,
        dailyGoalMinutes,
        route: stage2.route,
      }),
    [answers, date, dailyGoalMinutes, stage2.route],
  );

  const recommendedTier = tierForBand(provisionalObjective.overall.level);
  const activeWritingPrompt = useMemo(
    () => selectWritingPrompt(provisionalObjective.overall.level, tierOffset),
    [provisionalObjective.overall.level, tierOffset],
  );

  const touched =
    !result && (Object.keys(answers).length > 0 || writingResponse.trim().length > 0);

  const requestClose = useCallback(() => {
    if (isSaving || isUpgradingAi) return;
    if (touched && !leaving) {
      setLeaving(true);
    } else {
      onClose();
    }
  }, [isSaving, isUpgradingAi, touched, leaving, onClose]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (leaving) {
          setLeaving(false);
        } else if (touched && !result) {
          setLeaving(true);
        } else if (!isSaving && !isUpgradingAi) {
          onClose();
        }
        return;
      }

      if (leaving || result || isWritingStep || !currentItem) return;
      const target = event.target;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      ) {
        return;
      }

      if (!event.metaKey && !event.ctrlKey && !event.altKey) {
        const keyNum = Number(event.key);
        if (keyNum >= 1 && keyNum <= 4) {
          event.preventDefault();
          const idx = keyNum - 1;
          setAnswers((prev) => ({ ...prev, [currentItem.id]: idx }));
          return;
        }
        if (event.key === 'Enter' && answers[currentItem.id] !== undefined) {
          event.preventDefault();
          setStep((prev) => prev + 1);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    leaving,
    touched,
    result,
    isWritingStep,
    currentItem,
    answers,
    isSaving,
    isUpgradingAi,
    onClose,
  ]);

  const handleFinish = async () => {
    const scored = scorePlacement({
      answers,
      writingResponse,
      writingTier: activeWritingPrompt.tier,
      date,
      dailyGoalMinutes,
      route: stage2.route,
    });
    const ok = await onSaveBaseline(scored);
    if (ok) {
      setResult(scored);
    }
  };

  const handleAiUpgrade = async () => {
    if (!result) return;
    const upgraded = await onUpgradeWithAi(result);
    if (upgraded) {
      setResult(upgraded);
    }
  };

  const paths = languagePaths(folder);
  const progressShare = result ? 1 : Math.min(1, (step + 1) / totalSteps);
  const wordCount = countWords(writingResponse);
  const currentSelected = currentItem ? answers[currentItem.id] : undefined;

  return (
    <Layer>
      <div
        className="periodic-layer wizard-backdrop"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) requestClose();
        }}
        data-testid="placement-wizard"
      >
        <div
          className="wizard lang-wizard"
          role="dialog"
          aria-modal="true"
          aria-label="English placement test"
        >
          <div className="wizard-top">
            {!result ? (
              <button
                type="button"
                className="wizard-round"
                onClick={() => (step > 0 ? setStep(step - 1) : requestClose())}
                disabled={isSaving}
                aria-label="Back"
                title="Back"
              >
                ←
              </button>
            ) : (
              <span className="lang-wizard-spacer" aria-hidden="true" />
            )}
            <span className="wizard-progress" aria-hidden="true">
              <span style={{ width: `${Math.round(progressShare * 100)}%` }} />
            </span>
            <button
              type="button"
              className="wizard-round is-small"
              onClick={requestClose}
              disabled={isSaving}
              aria-label="Close"
              title="Close (Esc)"
            >
              ×
            </button>
          </div>

          <div className="wizard-body" key={result ? 'result' : step}>
            {result ? (
              <div className="lang-placement-result" data-testid="placement-result">
                <header className="wizard-head">
                  <p className="kicker">
                    Baseline Saved · {result.evaluation === 'ai-enhanced' ? 'AI-Enhanced' : 'Deterministic Check'}
                  </p>
                  <h2>
                    {result.overall.level} · {CEFR_BAND_NAMES[result.overall.level]}
                  </h2>
                  <p>{result.summary}</p>
                </header>

                <div className="lang-result-overall glass">
                  <div className="lang-result-score-row">
                    <span className="kicker">Overall Mastery Index</span>
                    <span className="lang-score-readout">
                      <CountUp value={result.overall.index} />
                      <span className="of"> / 100</span>
                    </span>
                  </div>
                  <Bar share={result.overall.index / 100} />
                  <p className="lang-result-paths faint">
                    Saved to <code>{paths.profile}</code> and{' '}
                    <code>{savedAssessmentPath ?? paths.placement(date)}</code>
                  </p>
                </div>

                <div className="lang-result-skills">
                  {(
                    [
                      ['Grammar', result.grammar],
                      ['Vocabulary', result.vocabulary],
                      ['Reading', result.reading],
                      ['Writing', result.writing],
                    ] as const
                  ).map(([label, score]) => (
                    <div key={label} className="lang-skill-row">
                      <span className="lang-skill-name">{label}</span>
                      <span className="lang-skill-band">{score.level}</span>
                      <Bar share={score.index / 100} />
                      <span className="lang-skill-num count">{score.index}</span>
                    </div>
                  ))}
                </div>

                {result.seededLedger.length > 0 && (
                  <div className="lang-seeded-focus">
                    <p className="kicker">Initial Priority Concepts</p>
                    <div className="lang-chip-row">
                      {result.seededLedger.map((entry) => (
                        <span key={entry.concept} className="lang-concept-pill">
                          {entry.concept} <span className="faint">· {entry.band}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {result.writingResponse.trim().length > 0 && (
                  <div className="lang-result-ai-box glass">
                    {result.evaluation === 'ai-enhanced' && result.writingFeedback ? (
                      <>
                        <p className="kicker">
                          AI Writing Rubric · {result.writingFeedback.cefrEstimate} ({Math.round(result.writingFeedback.score)}/100)
                        </p>
                        <p className="lang-result-ai-summary">{result.writingFeedback.summary}</p>
                        <div className="lang-mini-rubric">
                          <span>Range {Math.round(result.writingFeedback.rubric.range)}</span>
                          <span>Accuracy {Math.round(result.writingFeedback.rubric.accuracy)}</span>
                          <span>Coherence {Math.round(result.writingFeedback.rubric.coherence)}</span>
                          <span>Register {Math.round(result.writingFeedback.rubric.register)}</span>
                        </div>
                      </>
                    ) : (
                      <div className="lang-result-ai-cta">
                        <div>
                          <p className="kicker">Optional Qualitative Writing Check</p>
                          <p className="faint">
                            Upgrade your provisional writing band with 4-scale CEFR discourse & collocation analysis.
                          </p>
                        </div>
                        <div className="lang-chip-row">
                          {isUpgradingAi ? (
                            <>
                              <span className="faint">Analyzing writing sample…</span>
                              <button type="button" className="nav-chip" onClick={onCancelAi}>
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="nav-chip is-action"
                                onClick={() => {
                                  void handleAiUpgrade();
                                }}
                                data-testid="placement-ai-analyze"
                              >
                                Analyze writing with AI
                              </button>
                              {!aiEnabled && onOpenSettings && (
                                <button
                                  type="button"
                                  className="nav-chip"
                                  onClick={() => onOpenSettings('language')}
                                >
                                  Connect AI in Language settings
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {error && (
                  <p className="form-error" role="alert">
                    {error}
                  </p>
                )}
              </div>
            ) : isWritingStep ? (
              <div className="lang-placement-writing">
                <header className="wizard-head">
                  <p className="kicker">
                    Placement · Stage 3 · Short Writing Sample ({activeWritingPrompt.bandRange})
                  </p>
                  <h2>Show how you build an argument</h2>
                  <p>
                    Write {activeWritingPrompt.minWords}–{activeWritingPrompt.maxWords} words in your own voice. Your
                    provisional objective check routed you to Tier {recommendedTier} ({provisionalObjective.overall.level}).
                  </p>
                </header>

                <div className="lang-tier-row" role="group" aria-label="Prompt difficulty tier">
                  {PLACEMENT_WRITING_PROMPTS.map((promptOption) => {
                    const offsetForOption = (promptOption.tier - recommendedTier) as -2 | -1 | 0 | 1 | 2;
                    if (offsetForOption < -1 || offsetForOption > 1) return null;
                    const active = promptOption.tier === activeWritingPrompt.tier;
                    return (
                      <button
                        key={promptOption.tier}
                        type="button"
                        className={active ? 'nav-chip is-action' : 'nav-chip'}
                        aria-pressed={active}
                        onClick={() => setTierOffset(offsetForOption as -1 | 0 | 1)}
                        data-testid={`placement-tier-${promptOption.tier}`}
                      >
                        Tier {promptOption.tier} ({promptOption.bandRange})
                        {promptOption.tier === recommendedTier ? ' · Recommended' : ''}
                      </button>
                    );
                  })}
                </div>

                <blockquote className="wizard-quote">{activeWritingPrompt.prompt}</blockquote>

                <textarea
                  autoFocus
                  value={writingResponse}
                  onChange={(event) => setWritingResponse(event.target.value)}
                  placeholder="Write naturally here—no dictionary needed…"
                  aria-label="Placement writing sample"
                  data-testid="placement-writing-input"
                />

                <div className="lang-word-bar">
                  <span className="count faint">
                    {wordCount} {wordCount === 1 ? 'word' : 'words'} · Target {activeWritingPrompt.minWords}–
                    {activeWritingPrompt.maxWords} words
                  </span>
                </div>

                {error && (
                  <p className="form-error" role="alert">
                    {error}
                  </p>
                )}
              </div>
            ) : currentItem ? (
              <div className="lang-placement-mcq" data-item-id={currentItem.id}>
                <header className="wizard-head">
                  <p className="kicker">
                    {step < stage1Items.length
                      ? `Placement · Stage 1 (${step + 1} of ${stage1Items.length}) · ${SKILL_LABELS[currentItem.skill]}`
                      : `Placement · Stage 2 (${step - stage1Items.length + 1} of ${stage2.items.length}) · ${SKILL_LABELS[currentItem.skill]}`}
                  </p>
                  <h2 className="lang-mcq-stem">{currentItem.stem}</h2>
                </header>

                <div
                  className="lang-mcq-options"
                  role="radiogroup"
                  aria-label={currentItem.stem}
                >
                  {currentItem.options.map((option, idx) => {
                    const chosen = currentSelected === idx;
                    return (
                      <button
                        key={option}
                        type="button"
                        role="radio"
                        aria-checked={chosen}
                        className={chosen ? 'lang-mcq-option is-chosen' : 'lang-mcq-option'}
                        onClick={() =>
                          setAnswers((prev) => ({
                            ...prev,
                            [currentItem.id]: idx,
                          }))
                        }
                        data-testid={`placement-option-${idx}`}
                      >
                        <span className="lang-mcq-key" aria-hidden="true">
                          {OPTION_KEYS[idx]}
                        </span>
                        <span className="lang-mcq-text">{option}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="wizard-hint">Press 1–4 to choose an option, then Enter to continue.</p>
              </div>
            ) : null}
          </div>

          <footer className="wizard-foot">
            <span className="wizard-step">
              {result
                ? 'Baseline Saved'
                : isWritingStep
                  ? `Step ${totalSteps} of ${totalSteps} · Writing`
                  : `Question ${step + 1} of ${totalObjectiveCount}`}
            </span>

            {result ? (
              <button
                type="button"
                className="wizard-continue"
                onClick={onClose}
                disabled={isUpgradingAi}
                data-testid="placement-complete"
              >
                Open Language Studio
              </button>
            ) : isWritingStep ? (
              <button
                type="button"
                className="wizard-continue"
                disabled={isSaving}
                onClick={() => {
                  void handleFinish();
                }}
                data-testid="placement-finish"
              >
                {isSaving ? 'Saving baseline…' : 'Finish & Save Baseline'}
              </button>
            ) : (
              <button
                type="button"
                className="wizard-continue"
                disabled={currentSelected === undefined}
                onClick={() => setStep(step + 1)}
                data-testid="placement-continue"
              >
                Continue
              </button>
            )}
          </footer>

          {leaving && (
            <div
              className="wizard-leave"
              role="alertdialog"
              aria-label="Discard placement progress?"
            >
              <p>Discard placement progress?</p>
              <span className="faint">Your answers haven&apos;t been saved to Profile.md yet.</span>
              <div>
                <button
                  type="button"
                  className="nav-chip"
                  onClick={() => setLeaving(false)}
                >
                  Keep going
                </button>
                <button
                  type="button"
                  className="nav-chip is-action"
                  onClick={onClose}
                  data-testid="placement-discard"
                >
                  Discard
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </Layer>
  );
}
