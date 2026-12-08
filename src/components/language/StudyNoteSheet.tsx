import { useCallback, useEffect, useMemo, useState, type FormEvent, type JSX } from 'react';
import {
  CEFR_BANDS,
  languagePaths,
  LEDGER_CATEGORIES,
  type CefrBand,
  type ContrastPair,
  type LedgerCategory,
  type StudyNoteDocument,
  type StudyNoteProposal,
  type StudyNoteQuickCheck,
  type StudyNoteQuickRule,
} from '../../lib/language';
import { Layer } from '../Layer';
import { StudyNoteCardBody } from './StudyNotePage';

export interface StudyNoteSheetProps {
  folder: string;
  initialProposal: StudyNoteProposal;
  isSaving: boolean;
  isGeneratingAi?: boolean;
  onGenerateWithAi?: (draft: StudyNoteProposal) => Promise<StudyNoteProposal>;
  onSave: (proposal: StudyNoteProposal) => Promise<{ ok: boolean; path?: string; error?: string }>;
  onOpenCreated?: (path: string) => void;
  onClose: () => void;
}

export function StudyNoteSheet({
  folder,
  initialProposal,
  isSaving,
  isGeneratingAi = false,
  onGenerateWithAi,
  onSave,
  onOpenCreated,
  onClose,
}: StudyNoteSheetProps): JSX.Element {
  const [viewMode, setViewMode] = useState<'edit' | 'preview'>('edit');
  const [title, setTitle] = useState(initialProposal.title);
  const [category, setCategory] = useState<LedgerCategory>(initialProposal.category);
  const [cefr, setCefr] = useState<CefrBand>(initialProposal.cefr);
  const [memoryHook, setMemoryHook] = useState(initialProposal.memoryHook ?? '');
  const [corePrinciple, setCorePrinciple] = useState(initialProposal.corePrinciple);
  const [quickRules, setQuickRules] = useState<StudyNoteQuickRule[]>(() =>
    (initialProposal.quickRules ?? []).map((rule) => ({ ...rule })),
  );
  const [learnerOriginal, setLearnerOriginal] = useState(initialProposal.learnerOriginal ?? '');
  const [learnerRevised, setLearnerRevised] = useState(initialProposal.learnerRevised ?? '');
  const [contrastPairs, setContrastPairs] = useState<ContrastPair[]>(() =>
    initialProposal.contrastPairs.length > 0
      ? initialProposal.contrastPairs.map((pair) => ({ ...pair }))
      : [{ incorrect: '', correct: '' }],
  );
  const [watchOutText, setWatchOutText] = useState(() =>
    (initialProposal.watchOut ?? []).join('\n'),
  );
  const [cuesText, setCuesText] = useState(() => initialProposal.practiceCues.join('\n'));
  const [quickChecks, setQuickChecks] = useState<StudyNoteQuickCheck[]>(() =>
    (initialProposal.quickChecks ?? []).map((q) => ({ ...q, options: [...q.options] })),
  );
  const [error, setError] = useState<string | undefined>(undefined);
  const [aiStatus, setAiStatus] = useState<string | undefined>(undefined);
  const [leaving, setLeaving] = useState(false);

  const initialFingerprint = useMemo(
    () =>
      JSON.stringify({
        title: initialProposal.title,
        category: initialProposal.category,
        cefr: initialProposal.cefr,
        memoryHook: initialProposal.memoryHook ?? '',
        corePrinciple: initialProposal.corePrinciple,
        quickRules: initialProposal.quickRules ?? [],
        learnerOriginal: initialProposal.learnerOriginal ?? '',
        learnerRevised: initialProposal.learnerRevised ?? '',
        contrastPairs:
          initialProposal.contrastPairs.length > 0
            ? initialProposal.contrastPairs
            : [{ incorrect: '', correct: '' }],
        watchOutText: (initialProposal.watchOut ?? []).join('\n'),
        cuesText: initialProposal.practiceCues.join('\n'),
      }),
    [initialProposal],
  );

  const currentFingerprint = JSON.stringify({
    title,
    category,
    cefr,
    memoryHook,
    corePrinciple,
    quickRules,
    learnerOriginal,
    learnerRevised,
    contrastPairs,
    watchOutText,
    cuesText,
  });

  const dirty = currentFingerprint !== initialFingerprint;

  const requestClose = useCallback(() => {
    if (isSaving || isGeneratingAi) return;
    if (dirty && !leaving) {
      setLeaving(true);
    } else {
      onClose();
    }
  }, [isSaving, isGeneratingAi, dirty, leaving, onClose]);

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

  const updateRule = (idx: number, patch: Partial<StudyNoteQuickRule>) => {
    setQuickRules((prev) =>
      prev.map((rule, i) => (i === idx ? { ...rule, ...patch } : rule)),
    );
  };

  const buildCurrentProposal = useCallback((): StudyNoteProposal => {
    const cleanTitle = title.trim() || 'Study Note';
    const cleanedPairs = contrastPairs
      .map((pair) => ({
        incorrect: pair.incorrect.trim(),
        correct: pair.correct.trim(),
        ...(pair.note?.trim() ? { note: pair.note.trim() } : {}),
      }))
      .filter((pair) => pair.incorrect.length > 0 || pair.correct.length > 0);

    const cleanedRules = quickRules
      .map((rule) => ({
        pattern: rule.pattern.trim(),
        meaning: rule.meaning.trim(),
        ...(rule.example?.trim() ? { example: rule.example.trim() } : {}),
      }))
      .filter((rule) => rule.pattern.length > 0 || rule.meaning.length > 0);

    const cleanedWatchOut = watchOutText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    const cleanedCues = cuesText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    return {
      title: cleanTitle,
      category,
      cefr,
      ...(memoryHook.trim() ? { memoryHook: memoryHook.trim() } : {}),
      corePrinciple: corePrinciple.trim() || `Core principle for ${cleanTitle}.`,
      ...(cleanedRules.length > 0 ? { quickRules: cleanedRules } : {}),
      ...(learnerOriginal.trim() ? { learnerOriginal: learnerOriginal.trim() } : {}),
      ...(learnerRevised.trim() ? { learnerRevised: learnerRevised.trim() } : {}),
      contrastPairs: cleanedPairs,
      ...(cleanedWatchOut.length > 0 ? { watchOut: cleanedWatchOut } : {}),
      practiceCues: cleanedCues,
      ...(quickChecks.length > 0 ? { quickChecks } : {}),
      ...(initialProposal.aliases ? { aliases: initialProposal.aliases } : {}),
      ...(initialProposal.sourceLessonPath
        ? { sourceLessonPath: initialProposal.sourceLessonPath }
        : {}),
    };
  }, [
    title,
    category,
    cefr,
    memoryHook,
    corePrinciple,
    quickRules,
    learnerOriginal,
    learnerRevised,
    contrastPairs,
    watchOutText,
    cuesText,
    quickChecks,
    initialProposal.aliases,
    initialProposal.sourceLessonPath,
  ]);

  const previewDoc: StudyNoteDocument = useMemo(() => {
    const draft = buildCurrentProposal();
    return {
      path: destinationPath,
      title: draft.title,
      concept: draft.title,
      category: draft.category,
      cefr: draft.cefr,
      aliases: draft.aliases ?? [],
      sourceLessons: draft.sourceLessonPath ? [draft.sourceLessonPath] : [],
      ...(draft.memoryHook ? { memoryHook: draft.memoryHook } : {}),
      corePrinciple: draft.corePrinciple,
      quickRules: draft.quickRules ?? [],
      contrastPairs: draft.contrastPairs,
      watchOut: draft.watchOut ?? [],
      writingExamples:
        draft.learnerOriginal || draft.learnerRevised
          ? [{ original: draft.learnerOriginal, revised: draft.learnerRevised }]
          : [],
      practiceCues: draft.practiceCues,
      quickChecks: draft.quickChecks ?? [],
      examplesCount: (draft.learnerOriginal ? 1 : 0) + (draft.learnerRevised ? 1 : 0),
    };
  }, [buildCurrentProposal, destinationPath]);

  const handleGenerateAi = async () => {
    if (!onGenerateWithAi || isGeneratingAi) return;
    setError(undefined);
    setAiStatus(undefined);
    try {
      const generated = await onGenerateWithAi(buildCurrentProposal());
      setTitle(generated.title);
      setCategory(generated.category);
      setCefr(generated.cefr);
      setMemoryHook(generated.memoryHook ?? '');
      setCorePrinciple(generated.corePrinciple);
      setQuickRules(generated.quickRules ?? []);
      if (generated.contrastPairs.length > 0) setContrastPairs(generated.contrastPairs);
      setWatchOutText((generated.watchOut ?? []).join('\n'));
      setCuesText(generated.practiceCues.join('\n'));
      setQuickChecks(generated.quickChecks ?? []);
      setAiStatus('Draft filled with AI — review or preview before saving.');
      setViewMode('preview');
    } catch (err) {
      setError(
        `Couldn’t generate with AI (${err instanceof Error ? err.message : String(err)}). You can still edit and save the template below.`,
      );
    }
  };

  const commitSave = async (openAfter: boolean) => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Enter a concept title for this Study Note.');
      return;
    }
    setError(undefined);

    const result = await onSave(buildCurrentProposal());
    if (result.ok) {
      const createdPath = result.path;
      onClose();
      if (openAfter && createdPath) {
        onOpenCreated?.(createdPath);
      }
    } else {
      setError(result.error ?? 'Could not save Study Note.');
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    await commitSave(false);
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
            <p className="kicker">Visual Rule Card</p>
            <div className="lang-sheet-top-controls">
              <div className="lang-filter-pills" role="group" aria-label="Sheet view mode">
                <button
                  type="button"
                  className={viewMode === 'edit' ? 'lang-filter-pill is-active' : 'lang-filter-pill'}
                  aria-pressed={viewMode === 'edit'}
                  onClick={() => setViewMode('edit')}
                  data-testid="study-note-tab-edit"
                >
                  Edit
                </button>
                <button
                  type="button"
                  className={viewMode === 'preview' ? 'lang-filter-pill is-active' : 'lang-filter-pill'}
                  aria-pressed={viewMode === 'preview'}
                  onClick={() => setViewMode('preview')}
                  data-testid="study-note-tab-preview"
                >
                  Preview card
                </button>
              </div>
              <button
                type="button"
                className="wizard-round is-small"
                onClick={requestClose}
                disabled={isSaving || isGeneratingAi}
                aria-label="Close"
                title="Close (Esc)"
              >
                ×
              </button>
            </div>
          </div>

          <div className="wizard-body lang-sheet-body">
            <header className="wizard-head lang-sheet-head-row">
              <div>
                <h2>{viewMode === 'preview' ? title.trim() || 'Study Note' : 'Save a visual study note'}</h2>
                <p>
                  {viewMode === 'preview'
                    ? `${category} · ${cefr} — exactly how this note renders when you open it.`
                    : 'Minimalistic rule card saved as plain Obsidian Markdown. Nothing is written until you click Save.'}
                </p>
              </div>
              {onGenerateWithAi && (
                <button
                  type="button"
                  className="nav-chip is-action"
                  disabled={isSaving || isGeneratingAi || !title.trim()}
                  onClick={() => {
                    void handleGenerateAi();
                  }}
                  data-testid="generate-study-note-ai"
                >
                  {isGeneratingAi ? 'Generating…' : 'Fill with AI'}
                </button>
              )}
            </header>

            {aiStatus && <p className="lang-ai-status-line">{aiStatus}</p>}

            {viewMode === 'preview' ? (
              <div className="lang-sheet-preview" data-testid="study-note-preview">
                <StudyNoteCardBody doc={previewDoc} preview />
              </div>
            ) : (
              <>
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
                  <span>1-Line Shortcut (Memory Hook)</span>
                  <input
                    type="text"
                    value={memoryHook}
                    onChange={(event) => setMemoryHook(event.target.value)}
                    placeholder="e.g. MAKE = create a result  ·  DO = perform a task"
                    aria-label="Memory Hook"
                    data-testid="study-note-hook-input"
                  />
                </label>

                <label className="field">
                  <span>Core Rule (keep it short — **bold** works)</span>
                  <textarea
                    rows={2}
                    value={corePrinciple}
                    onChange={(event) => setCorePrinciple(event.target.value)}
                    aria-label="Core Principle"
                    data-testid="study-note-principle-input"
                  />
                </label>

                <div className="lang-sheet-contrasts">
                  <div className="lang-sheet-subhead">
                    <span className="kicker">Quick Formula Cards</span>
                    <button
                      type="button"
                      className="quiet-chip"
                      onClick={() =>
                        setQuickRules((prev) => [...prev, { pattern: '', meaning: '' }])
                      }
                    >
                      + Add formula
                    </button>
                  </div>
                  {quickRules.map((rule, idx) => (
                    <div key={idx} className="lang-sheet-pair-grid">
                      <input
                        type="text"
                        value={rule.pattern}
                        onChange={(event) => updateRule(idx, { pattern: event.target.value })}
                        placeholder="Pattern (e.g. MAKE + result)"
                        aria-label={`Formula ${idx + 1} pattern`}
                      />
                      <input
                        type="text"
                        value={rule.meaning}
                        onChange={(event) => updateRule(idx, { meaning: event.target.value })}
                        placeholder="Short plain meaning…"
                        aria-label={`Formula ${idx + 1} meaning`}
                      />
                    </div>
                  ))}
                </div>

                <div className="lang-sheet-contrasts">
                  <div className="lang-sheet-subhead">
                    <span className="kicker">Don’t say → Say</span>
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
                        placeholder="✗ Skip this form…"
                        aria-label={`Contrast ${idx + 1} incorrect`}
                      />
                      <input
                        type="text"
                        value={pair.correct}
                        onChange={(event) => updatePair(idx, { correct: event.target.value })}
                        placeholder="✓ Use this form…"
                        aria-label={`Contrast ${idx + 1} correct`}
                      />
                    </div>
                  ))}
                </div>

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
                    <span>Revised Phrasing</span>
                    <input
                      type="text"
                      value={learnerRevised}
                      onChange={(event) => setLearnerRevised(event.target.value)}
                      aria-label="Revised sentence"
                    />
                  </label>
                </div>

                <div className="lang-sheet-pair-grid">
                  <label className="field">
                    <span>Watch Out / Traps (one per line)</span>
                    <textarea
                      rows={2}
                      value={watchOutText}
                      onChange={(event) => setWatchOutText(event.target.value)}
                      placeholder="Common exceptions or traps…"
                      aria-label="Watch Out Traps"
                    />
                  </label>
                  <label className="field">
                    <span>Quick Checks / Cues (one per line)</span>
                    <textarea
                      rows={2}
                      value={cuesText}
                      onChange={(event) => setCuesText(event.target.value)}
                      aria-label="Practice Cues"
                    />
                  </label>
                </div>
              </>
            )}

            <p className="lang-destination-path faint" data-testid="study-note-destination">
              Saves to <code>{destinationPath}</code>
              {quickChecks.length > 0 && (
                <> · includes {quickChecks.length} interactive mini-check{quickChecks.length === 1 ? '' : 's'}</>
              )}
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
              disabled={isSaving || isGeneratingAi}
            >
              Skip for now
            </button>
            <div className="lang-chip-row">
              {onOpenCreated && (
                <button
                  type="button"
                  className="nav-chip"
                  disabled={isSaving || isGeneratingAi || !title.trim()}
                  onClick={() => {
                    void commitSave(true);
                  }}
                  data-testid="save-and-open-study-note"
                >
                  Save & open
                </button>
              )}
              <button
                type="submit"
                className="wizard-continue"
                disabled={isSaving || isGeneratingAi || !title.trim()}
                data-testid="save-study-note"
              >
                {isSaving ? 'Saving…' : 'Save Study Note'}
              </button>
            </div>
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
