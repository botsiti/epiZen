import { useId, useLayoutEffect, useRef, useState, type JSX } from 'react';
import { formatDate, parseDate } from '../../lib/dates';
import { matchesRecallAnswer, repeatsRecallError, nextReview, type RecallPattern, type RecallRating, type RecallResult } from '../../lib/language/recall';
import { Layer } from '../Layer';
import { InlineEmphasis } from './inlineText';

export interface OpenRound {
  patterns: RecallPattern[];
  trigger: HTMLElement;
  profilePath: string;
}

interface Props extends OpenRound {
  date: string;
  onSave: (results: readonly RecallResult[]) => Promise<void>;
  onClose: () => void;
}

function shortDate(iso: string): string {
  const day = parseDate(iso, 'YYYY-MM-DD');
  return day ? formatDate(day, 'D MMM YYYY') : iso;
}

export function RecallRound({ patterns, trigger, profilePath, date, onClose, onSave }: Props): JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const cueId = useId();
  const [results, setResults] = useState<RecallResult[]>(() =>
    patterns.map((pattern) => ({ pattern, recall: 'skip', use: 'skip' })));
  const [step, setStep] = useState(0);
  const [answer, setAnswer] = useState('');
  const [revealed, setRevealed] = useState<'attempt' | 'spoken' | 'shown'>();
  const [leaving, setLeaving] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const [saved, setSaved] = useState(false);

  const applying = step >= patterns.length;
  const index = applying ? step - patterns.length : step;
  const current = results[index]?.pattern;
  const matching = current && !applying && revealed === 'attempt' && matchesRecallAnswer(current, answer);
  const knownMiss = current && !applying && revealed === 'attempt' && !matching && repeatsRecallError(current, answer);
  const [left, right] = current?.cue.split('___') ?? [];
  const completed = results.filter((r) => r.recall !== 'skip' && r.use !== 'skip');
  const changes = completed.filter((r) => nextReview(r, date));
  const finished = step >= patterns.length * 2;
  const needsConfirmation = !saved && (finished ? changes.length > 0 : step > 0 || retrying || !!revealed || !!answer.trim());

  useLayoutEffect(() => {
    const node = dialog.current;
    if (node?.showModal) node.showModal();
    else node?.setAttribute('open', '');
    return () => {
      node?.close?.();
      trigger.focus({ preventScroll: true });
    };
  }, [trigger]);

  useLayoutEffect(() => {
    dialog.current?.querySelector<HTMLElement>('[data-round-focus]')?.focus();
  }, [step, revealed, leaving, saved]);

  function close() {
    if (saving) return;
    if (leaving) setLeaving(false);
    else if (needsConfirmation) setLeaving(true);
    else onClose();
  }

  function retry() {
    setRetrying(true);
    setRevealed(undefined);
    setAnswer('');
  }

  function rate(rating: RecallRating) {
    // Successful rehearsal immediately after seeing the model is useful,
    // but it is not evidence that the first attempt was independent.
    const outcome = retrying && rating === 'independent' ? 'assisted' : rating;
    const next = results.map((item, i) => i === index
      ? { ...item, [applying ? 'use' : 'recall']: outcome } : item);
    let nextStep = step + 1;
    // Skipping a recall also skips its application. Never grade an unseen question.
    while (nextStep >= patterns.length && next[nextStep - patterns.length]?.recall === 'skip') nextStep++;
    setResults(next);
    setRetrying(false);
    setAnswer('');
    setRevealed(undefined);
    setStep(nextStep);
  }

  async function save() {
    setSaving(true);
    setSaveError(undefined);
    try {
      await onSave(changes);
      setSaved(true);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Layer>
      <dialog
        ref={dialog}
        className="periodic-layer lang-round"
        data-testid="recall-round"
        aria-labelledby={title}
        aria-modal="true"
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (leaving) setLeaving(false);
            else close();
          }
        }}
        onCancel={(event) => { event.preventDefault(); close(); }}
        onClick={(event) => { if (event.target === dialog.current && !leaving) close(); }}
      >
        <div className="lang-round-body">
          <header className="lang-round-head">
            <p className="kicker">English · {applying && !finished ? '2 / 2 · Use it' : finished ? 'Review' : '1 / 2 · Recall'}</p>
            <button type="button" className="quiet-chip" onClick={close} disabled={saving} aria-label="Close review">×</button>
          </header>

          {leaving ? (
            <>
              <h2 id={title}>Leave this round?</h2>
              <p>Your practice responses will be cleared. Your review dates will stay the same.</p>
              <div className="lang-round-actions">
                <button type="button" className="nav-chip" onClick={onClose}>Leave without saving</button>
                <button type="button" className="primary-button" data-round-focus onClick={() => setLeaving(false)}>
                  Keep practicing
                </button>
              </div>
            </>
          ) : !current ? (
            <>
              <h2 id={title} tabIndex={-1} data-round-focus={(!saved && changes.length > 0) || undefined}>{saved ? 'Review dates saved' : changes.length ? 'Your next review' : completed.length ? 'Round complete' : 'No patterns completed'}</h2>
              <div className="lang-round-results" data-testid="recall-results">
                {results.map((result) => {
                  const schedule = nextReview(result, date);
                  const skipped = result.recall === 'skip' || result.use === 'skip';
                  const independent = result.recall === 'independent' && result.use === 'independent';
                  return (
                    <div className="lang-round-result" key={result.pattern.key}>
                      <div>
                        <strong>{result.pattern.concept}</strong>
                        <span>{skipped ? 'Skipped' : independent ? 'Recalled and used' : 'Needed practice'}</span>
                      </div>
                      <span>{schedule ? shortDate(schedule.nextDue) : 'Unchanged'}</span>
                    </div>
                  );
                })}
              </div>
              {changes.length ? (
                <p>
                  {saved ? 'Updated' : 'Only the review stage and dates will change in'} <code>{profilePath}</code>.
                  {' '}Your answers stay in this round.
                </p>
              ) : (
                <p>This round leaves your notes and review dates unchanged.</p>
              )}
              {saveError && <p role="alert">Couldn’t save the review dates. {saveError}</p>}
              <div className="lang-round-actions">
                {changes.length && !saved ? (
                  <>
                    <button type="button" className="nav-chip" disabled={saving} onClick={onClose}>Leave unchanged</button>
                    <button type="button" className="primary-button" data-testid="save-recall" disabled={saving} onClick={() => void save()}>
                      {saving ? 'Saving…' : saveError ? 'Try saving again' : 'Save review dates'}
                    </button>
                  </>
                ) : (
                  <button type="button" className="primary-button" data-round-focus onClick={onClose}>Done</button>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="lang-round-progress" aria-label="Practice progress" role="progressbar"
                aria-valuemin={0} aria-valuemax={patterns.length * 2} aria-valuenow={step}>
                {[...patterns, ...patterns].map((pattern, i) => (
                  <span key={pattern.key + i} data-state={i === step ? 'active' : i < step ? 'done' : undefined} />
                ))}
              </div>
              <div className="lang-round-question" aria-live="polite">
                <p className="kicker">{applying ? current.concept : current.source}</p>
                <h2 id={title}>{applying ? 'Use it in a new situation' : current.original ? 'Repair the marked phrase' : 'Fill the gap'}</h2>
                <p id={cueId} className="lang-round-cue">
                  {applying ? current.transfer : <>{left}<mark>{current.original || '_____'}</mark>{right}</>}
                </p>
              </div>
              {!revealed ? (
                <form onSubmit={(event) => {
                  event.preventDefault();
                  if (answer.trim()) setRevealed('attempt');
                }}>
                  <input
                    value={answer}
                    data-round-focus
                    data-testid="recall-answer"
                    onChange={(event) => setAnswer(event.target.value)}
                    aria-describedby={cueId}
                    aria-label={applying ? 'Your new sentence' : 'Your answer'}
                    placeholder={applying ? 'Write your own sentence or say it aloud' : current.original ? 'Write the corrected phrase' : 'Type the missing words'}
                    autoCorrect="off" autoCapitalize="off" spellCheck={false} autoComplete="off"
                  />
                  <p>{retrying
                    ? applying ? 'Keep the meaning. Say it again in fewer words without reading the model.' : 'Recall the correction without looking. The first attempt sets your review date.'
                    : applying ? 'Speaking uses no microphone here. You’ll judge your own answer.' : 'Try from memory. You’ll see an example after you answer.'}</p>
                  <div className="lang-round-actions">
                    <button type="button" className="quiet-chip" onClick={() => rate('skip')}>Skip</button>
                    <button type="button" className="nav-chip" onClick={() => setRevealed('shown')}>
                      {applying ? 'See example' : 'Show answer'}
                    </button>
                    {applying && !answer.trim() ? (
                      <button type="button" className="primary-button" onClick={() => setRevealed('spoken')}>I said it aloud</button>
                    ) : (
                      <button type="submit" className="primary-button" disabled={!answer.trim()}>Compare</button>
                    )}
                  </div>
                </form>
              ) : (
                <>
                  <div className="lang-round-feedback" role="status" data-testid="recall-feedback">
                    {answer.trim() && <p className="lang-round-own">{answer.trim()}</p>}
                    <p className="kicker">{applying ? 'One way to say it' : matching ? 'Matches the example' : knownMiss ? 'Correction' : 'Example answer'}</p>
                    <p className="lang-round-model">
                      {applying ? current.model : <>{left}<strong>{current.answers[0]}</strong>{right}</>}
                    </p>
                    <p><InlineEmphasis text={applying ? current.check : current.explanation} /></p>
                  </div>
                  {revealed === 'shown' || retrying || knownMiss ? (
                    <div className="lang-round-actions">
                      <p>{current.due ? 'This pattern will be due the next day if you save.' : 'Practice only. No dates will change.'}</p>
                      {!retrying && <button type="button" className="nav-chip" onClick={retry}>Try again</button>}
                      <button type="button" className="primary-button" data-round-focus onClick={() => rate('assisted')}>Continue</button>
                    </div>
                  ) : (
                    <>
                      <p>{applying ? 'Did you use the pattern accurately?' : matching ? 'Did you recall it without help?' : 'Other answers can work. Did yours use the same pattern?'}</p>
                      <div className="lang-round-actions">
                        {!matching && <button type="button" className="quiet-chip" onClick={retry}
                          title="Rehearse after seeing the example. This counts as assisted practice.">
                          {applying && revealed === 'spoken' ? 'Retell it' : 'Try again'}
                        </button>}
                        <button type="button" className="nav-chip" data-round-focus={!matching || undefined} onClick={() => rate('assisted')}>Needs practice</button>
                        <button type="button" className="primary-button" data-round-focus={matching || undefined} onClick={() => rate('independent')}>
                          {applying ? 'I used it' : matching ? 'I recalled it' : 'My answer also works'}
                        </button>
                      </div>
                    </>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </dialog>
    </Layer>
  );
}
