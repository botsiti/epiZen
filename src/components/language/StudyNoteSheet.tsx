import { useCallback, useEffect, useMemo, useState, type FormEvent, type JSX } from 'react';
import {
  CEFR_BANDS,
  languagePaths,
  LEDGER_CATEGORIES,
  type CefrBand,
  type ContrastPair,
  type LedgerCategory,
  type StudyNoteProposal,
} from '../../lib/language';
import { Layer } from '../Layer';

export interface StudyNoteSheetProps {
  folder: string;
  initialProposal: StudyNoteProposal;
  isSaving: boolean;
  onSave: (proposal: StudyNoteProposal) => Promise<{ ok: boolean; path?: string; error?: string }>;
  onClose: () => void;
}

export function StudyNoteSheet({
  folder,
  initialProposal,
  isSaving,
  onSave,
  onClose,
}: StudyNoteSheetProps): JSX.Element {
  const [title, setTitle] = useState(initialProposal.title);
  const [category, setCategory] = useState<LedgerCategory>(initialProposal.category);
  const [cefr, setCefr] = useState<CefrBand>(initialProposal.cefr);
  const [corePrinciple, setCorePrinciple] = useState(initialProposal.corePrinciple);
  const [learnerOriginal, setLearnerOriginal] = useState(initialProposal.learnerOriginal ?? '');
  const [learnerRevised, setLearnerRevised] = useState(initialProposal.learnerRevised ?? '');
  const [contrastPairs, setContrastPairs] = useState<ContrastPair[]>(() =>
    initialProposal.contrastPairs.length > 0
      ? initialProposal.contrastPairs.map((pair) => ({ ...pair }))
      : [{ incorrect: '', correct: '' }],
  );
  const [cuesText, setCuesText] = useState(() => initialProposal.practiceCues.join('\n'));
  const [error, setError] = useState<string | undefined>(undefined);
  const [leaving, setLeaving] = useState(false);

  const initialFingerprint = useMemo(
    () =>
      JSON.stringify({
        title: initialProposal.title,
        category: initialProposal.category,
        cefr: initialProposal.cefr,
        corePrinciple: initialProposal.corePrinciple,
        learnerOriginal: initialProposal.learnerOriginal ?? '',
        learnerRevised: initialProposal.learnerRevised ?? '',
        contrastPairs:
          initialProposal.contrastPairs.length > 0
            ? initialProposal.contrastPairs
            : [{ incorrect: '', correct: '' }],
        cuesText: initialProposal.practiceCues.join('\n'),
      }),
    [initialProposal],
  );

  const currentFingerprint = JSON.stringify({
    title,
    category,
    cefr,
    corePrinciple,
    learnerOriginal,
    learnerRevised,
    contrastPairs,
    cuesText,
  });

  const dirty = currentFingerprint !== initialFingerprint;

  const requestClose = useCallback(() => {
    if (isSaving) return;
    if (dirty && !leaving) {
      setLeaving(true);
    } else {
      onClose();
    }
  }, [isSaving, dirty, leaving, onClose]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (leaving) setLeaving(false);
        else requestClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [leaving, requestClose]);

  const destinationPath = languagePaths(folder).studyNote(title.trim() || 'Study Note');

  const updatePair = (idx: number, patch: Partial<ContrastPair>) => {
    setContrastPairs((prev) =>
      prev.map((pair, i) => (i === idx ? { ...pair, ...patch } : pair)),
    );
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Enter a concept title for this Study Note.');
      return;
    }
    setError(undefined);

    const cleanedPairs = contrastPairs
      .map((pair) => ({
        incorrect: pair.incorrect.trim(),
        correct: pair.correct.trim(),
        ...(pair.note?.trim() ? { note: pair.note.trim() } : {}),
      }))
      .filter((pair) => pair.incorrect.length > 0 || pair.correct.length > 0);

    const cleanedCues = cuesText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    const proposal: StudyNoteProposal = {
      title: cleanTitle,
      category,
      cefr,
      corePrinciple: corePrinciple.trim() || `Core principle for ${cleanTitle}.`,
      ...(learnerOriginal.trim() ? { learnerOriginal: learnerOriginal.trim() } : {}),
      ...(learnerRevised.trim() ? { learnerRevised: learnerRevised.trim() } : {}),
      contrastPairs: cleanedPairs,
      practiceCues: cleanedCues,
      ...(initialProposal.aliases ? { aliases: initialProposal.aliases } : {}),
      ...(initialProposal.sourceLessonPath
        ? { sourceLessonPath: initialProposal.sourceLessonPath }
        : {}),
    };

    const result = await onSave(proposal);
    if (result.ok) {
      onClose();
    } else {
      setError(result.error ?? 'Could not save Study Note.');
    }
  };

  return (
    <Layer>
      <div
        className="periodic-layer wizard-backdrop"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) requestClose();
        }}
        data-testid="study-note-sheet"
      >
        <form
          className="wizard lang-study-sheet"
          role="dialog"
          aria-modal="true"
          aria-label="Create Study Note"
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
        >
          <div className="wizard-top">
            <p className="kicker">Conscious Study Note</p>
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

          <div className="wizard-body lang-sheet-body">
            <header className="wizard-head">
              <h2>Capture what you noticed</h2>
              <p>
                Review or refine this rule in your own words. Nothing is written until you click{' '}
                <strong>Save Study Note</strong>.
              </p>
            </header>

            <div className="lang-sheet-grid">
              <label className="field">
                <span>Concept Title</span>
                <input
                  type="text"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  aria-label="Concept Title"
                  data-testid="study-note-title-input"
                />
              </label>

              <label className="field">
                <span>Category</span>
                <select
                  value={category}
                  onChange={(event) => setCategory(event.target.value as LedgerCategory)}
                  aria-label="Category"
                >
                  {LEDGER_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>CEFR Band</span>
                <select
                  value={cefr}
                  onChange={(event) => setCefr(event.target.value as CefrBand)}
                  aria-label="CEFR Band"
                >
                  {CEFR_BANDS.map((band) => (
                    <option key={band} value={band}>
                      {band}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="field">
              <span>Core Principle</span>
              <textarea
                rows={3}
                value={corePrinciple}
                onChange={(event) => setCorePrinciple(event.target.value)}
                aria-label="Core Principle"
                data-testid="study-note-principle-input"
              />
            </label>

            <div className="lang-sheet-pair-grid">
              <label className="field">
                <span>From My Writing (Original)</span>
                <input
                  type="text"
                  value={learnerOriginal}
                  onChange={(event) => setLearnerOriginal(event.target.value)}
                  aria-label="Original sentence"
                />
              </label>
              <label className="field">
                <span>Revised Target Phrasing</span>
                <input
                  type="text"
                  value={learnerRevised}
                  onChange={(event) => setLearnerRevised(event.target.value)}
                  aria-label="Revised sentence"
                />
              </label>
            </div>

            <div className="lang-sheet-contrasts">
              <div className="lang-sheet-subhead">
                <span className="kicker">Contrast Pairs</span>
                <button
                  type="button"
                  className="quiet-chip"
                  onClick={() =>
                    setContrastPairs((prev) => [...prev, { incorrect: '', correct: '' }])
                  }
                >
                  + Add pair
                </button>
              </div>
              {contrastPairs.map((pair, idx) => (
                <div key={idx} className="lang-sheet-pair-grid">
                  <input
                    type="text"
                    value={pair.incorrect}
                    onChange={(event) => updatePair(idx, { incorrect: event.target.value })}
                    placeholder="✗ Avoided form…"
                    aria-label={`Contrast ${idx + 1} incorrect`}
                  />
                  <input
                    type="text"
                    value={pair.correct}
                    onChange={(event) => updatePair(idx, { correct: event.target.value })}
                    placeholder="✓ Target form…"
                    aria-label={`Contrast ${idx + 1} correct`}
                  />
                </div>
              ))}
            </div>

            <label className="field">
              <span>Practice Cues (one per line)</span>
              <textarea
                rows={2}
                value={cuesText}
                onChange={(event) => setCuesText(event.target.value)}
                aria-label="Practice Cues"
              />
            </label>

            <p className="lang-destination-path faint" data-testid="study-note-destination">
              Destination: <code>{destinationPath}</code>
            </p>

            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
          </div>

          <footer className="wizard-foot">
            <button
              type="button"
              className="nav-chip"
              onClick={requestClose}
              disabled={isSaving}
            >
              Skip for now
            </button>
            <button
              type="submit"
              className="wizard-continue"
              disabled={isSaving || !title.trim()}
              data-testid="save-study-note"
            >
              {isSaving ? 'Saving…' : 'Save Study Note'}
            </button>
          </footer>

          {leaving && (
            <div
              className="wizard-leave"
              role="alertdialog"
              aria-label="Discard Study Note edits?"
            >
              <p>Discard Study Note edits?</p>
              <span className="faint">No file has been created in Study Notes/ yet.</span>
              <div>
                <button
                  type="button"
                  className="nav-chip"
                  onClick={() => setLeaving(false)}
                >
                  Keep editing
                </button>
                <button
                  type="button"
                  className="nav-chip is-action"
                  onClick={onClose}
                >
                  Discard
                </button>
              </div>
            </div>
          )}
        </form>
      </div>
    </Layer>
  );
}
