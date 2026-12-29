import { useMemo, useState, type JSX } from 'react';
import type { LearnerMistakeSummary, StudyNoteSummary } from '../../lib/language';
import { InlineEmphasis } from './inlineText';

type MistakesFilter = 'all' | 'needs-note' | 'noted';

export interface MistakesBoardProps {
  mistakes: readonly LearnerMistakeSummary[];
  studyNotes: readonly StudyNoteSummary[];
  showStudyNotes: boolean;
  appendedMistakeKeys: ReadonlySet<string>;
  onCreateStudyNote: (mistake: LearnerMistakeSummary) => void;
  onOpenNote: (path: string) => void;
  onAppendExample: (mistake: LearnerMistakeSummary) => void;
  onPracticeMistake: (mistake: LearnerMistakeSummary, trigger: HTMLElement) => boolean;
}

/**
 * Replaces the old "Grammar Lab / Start recommended" banner with a clean, visual
 * list of the learner's real mistakes. Clicking any mistake shows its quick rule,
 * real slips, and recommends creating (or opening) a minimalistic visual Study Note.
 */
export function MistakesBoard({
  mistakes,
  studyNotes,
  showStudyNotes,
  appendedMistakeKeys,
  onCreateStudyNote,
  onOpenNote,
  onAppendExample,
  onPracticeMistake,
}: MistakesBoardProps): JSX.Element {
  const [filter, setFilter] = useState<MistakesFilter>('all');
  const [selectedKey, setSelectedKey] = useState<string | undefined>(undefined);
  const [expandedAll, setExpandedAll] = useState(false);
  const [noCue, setNoCue] = useState<string>();

  function start(mistake: LearnerMistakeSummary, trigger: HTMLElement) {
    setNoCue(onPracticeMistake(mistake, trigger) ? undefined : mistake.key);
  }

  function changeFilter(next: MistakesFilter) {
    setFilter(next);
    setExpandedAll(false);
    setSelectedKey(undefined);
  }

  const needsNoteCount = useMemo(
    () => mistakes.filter((m) => !m.existingStudyNotePath).length,
    [mistakes],
  );
  const notedCount = useMemo(
    () => mistakes.filter((m) => Boolean(m.existingStudyNotePath)).length,
    [mistakes],
  );

  const filtered = useMemo(() => {
    if (filter === 'needs-note') return mistakes.filter((m) => !m.existingStudyNotePath);
    if (filter === 'noted') return mistakes.filter((m) => Boolean(m.existingStudyNotePath));
    return mistakes;
  }, [mistakes, filter]);

  const visible = expandedAll ? filtered : filtered.slice(0, 6);
  const activeMistake = useMemo(
    () => mistakes.find((m) => m.key === selectedKey),
    [mistakes, selectedKey],
  );

  return (
    <section className="card glass lang-mistakes-card" data-testid="mistakes-board">
      <header className="lang-mistakes-head">
        <div>
          <p className="kicker">Review library</p>
          <h3 className="lang-mistakes-title">
            {mistakes.length > 0
              ? `${mistakes.length} pattern${mistakes.length === 1 ? '' : 's'} to practice`
              : 'No patterns yet'}
          </h3>
        </div>

        {mistakes.length > 0 && showStudyNotes && (
          <div className="lang-filter-pills" role="group" aria-label="Filter patterns">
            <button
              type="button"
              className={filter === 'all' ? 'lang-filter-pill is-active' : 'lang-filter-pill'}
              aria-pressed={filter === 'all'}
              onClick={() => changeFilter('all')}
            >
              All <span className="count">{mistakes.length}</span>
            </button>
            <button
              type="button"
              className={filter === 'needs-note' ? 'lang-filter-pill is-active' : 'lang-filter-pill'}
              aria-pressed={filter === 'needs-note'}
              onClick={() => changeFilter('needs-note')}
            >
              Needs note <span className="count">{needsNoteCount}</span>
            </button>
            <button
              type="button"
              className={filter === 'noted' ? 'lang-filter-pill is-active' : 'lang-filter-pill'}
              aria-pressed={filter === 'noted'}
              onClick={() => changeFilter('noted')}
            >
              Saved <span className="count">{notedCount}</span>
            </button>
          </div>
        )}
      </header>

      {mistakes.length === 0 ? (
        <p className="lang-mistakes-empty">
          Finish a lesson to collect patterns here. Choose a pattern to see examples or save a study note.
        </p>
      ) : filtered.length === 0 ? (
        <p className="lang-mistakes-empty">
          {filter === 'needs-note'
            ? 'Every pattern already has a study note.'
            : 'Choose a pattern in All to create a study note.'}
        </p>
      ) : (
        <>
          <div className="lang-mistakes-grid">
            {visible.map((mistake) => {
              const isSelected = selectedKey === mistake.key;
              const latest = mistake.examples[0];
              const hasNote = Boolean(mistake.existingStudyNotePath);

              return (
                <button
                  key={mistake.key}
                  title={mistake.concept}
                  type="button"
                  className={isSelected ? 'lang-mistake-row is-selected' : 'lang-mistake-row'}
                  aria-expanded={isSelected}
                  onClick={() => setSelectedKey(isSelected ? undefined : mistake.key)}
                  data-testid="mistake-row"
                  data-concept={mistake.concept}
                >
                  <div className="lang-mistake-top">
                    <span className="lang-mistake-dot" data-has-note={hasNote ? 'true' : 'false'} aria-hidden="true" />
                    <span className="lang-mistake-name">{mistake.concept}</span>
                    <span className="lang-mistake-count count">
                      {mistake.nextDue === undefined ? 'Practice' : mistake.isDue ? 'Due' : mistake.nextDue}
                    </span>
                  </div>

                  <p className="lang-mistake-hint">
                    {latest ? latest.lessonTitle : 'Level practice'}
                  </p>

                  <div className="lang-mistake-meta">
                    <span className="faint">
                      {mistake.category} · {mistake.band}
                    </span>
                    {showStudyNotes && (
                      <span className={hasNote ? 'lang-note-status is-saved' : 'lang-note-status'}>
                        {hasNote ? 'Saved note' : 'Details'}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {filtered.length > 6 && (
            <button
              type="button"
              className="quiet-chip lang-mistakes-more"
              onClick={() => { setExpandedAll((prev) => !prev); setSelectedKey(undefined); }}
            >
              {expandedAll ? 'Show fewer' : `Show all ${filtered.length} patterns`}
            </button>
          )}

          {activeMistake && (
            <div
              className="lang-mistake-detail"
              role="region"
              aria-label={`Mistake details: ${activeMistake.concept}`}
              data-testid="mistake-detail"
            >
              <div className="lang-mistake-detail-head">
                <div>
                  <p className="kicker">
                    {activeMistake.category} · {activeMistake.band} · Review stage {activeMistake.stage} of 5
                  </p>
                  <h4 className="lang-mistake-detail-title">{activeMistake.concept}</h4>
                </div>
                <button
                  type="button"
                  className="quiet-chip"
                  onClick={() => setSelectedKey(undefined)}
                  aria-label="Close mistake details"
                >
                  ×
                </button>
              </div>

              {activeMistake.memoryHook && (
                <p className="lang-hook-strip">{activeMistake.memoryHook}</p>
              )}

              <p className="lang-mistake-detail-rule">
                <InlineEmphasis text={activeMistake.summary} />
              </p>

              {activeMistake.examples.length > 0 && (
                <div className="lang-mistake-examples">
                  <p className="kicker">From your lessons</p>
                  <ul>
                    {activeMistake.examples.slice(0, 3).map((ex, idx) => (
                      <li key={`${ex.lessonPath}-${idx}`}>
                        <span className="lang-mistake-ex-diff">
                          <del className="lang-cut-chip">{ex.original}</del>
                          {ex.replacement && (
                            <>
                              <span className="lang-diff-arrow" aria-hidden="true"> → </span>
                              <ins className="lang-add-chip">{ex.replacement}</ins>
                            </>
                          )}
                        </span>
                        <button
                          type="button"
                          className="lang-inline-link lang-mistake-ex-link"
                          onClick={() => onOpenNote(ex.lessonPath)}
                        >
                          {ex.date}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {noCue === activeMistake.key && (
                <p className="lang-mistake-detail-rule" role="status">
                  This pattern needs a correction or a study note with a quick check before you can practice it.
                </p>
              )}
              <div className="lang-mistake-recommend">
                {showStudyNotes && activeMistake.existingStudyNotePath ? (
                  <>
                    <span className="lang-mistake-rec-copy">
                      Your study note has the rule and examples.
                    </span>
                    <div className="lang-chip-row">
                      <button
                        type="button"
                        className="primary-button"
                        onClick={() => onOpenNote(activeMistake.existingStudyNotePath!)}
                        data-testid="mistake-open-note-button"
                      >
                        Open note →
                      </button>
                      {activeMistake.examples[0]?.original &&
                        activeMistake.examples[0]?.replacement && (
                          <button
                            type="button"
                            className="nav-chip"
                            disabled={appendedMistakeKeys.has(activeMistake.key)}
                            onClick={() => onAppendExample(activeMistake)}
                          >
                            {appendedMistakeKeys.has(activeMistake.key)
                              ? 'Example saved ✓'
                              : '+ Add latest example'}
                          </button>
                        )}
                      <button
                        type="button"
                        className="quiet-chip"
                        onClick={(event) => start(activeMistake, event.currentTarget)}
                      >
                        Practice
                      </button>
                    </div>
                  </>
                ) : showStudyNotes ? (
                  <>
                    <span className="lang-mistake-rec-copy">
                      Recommended: keep the rule and examples in a study note.
                    </span>
                    <div className="lang-chip-row">
                      <button
                        type="button"
                        className="primary-button"
                        onClick={() => onCreateStudyNote(activeMistake)}
                        data-testid="mistake-create-note-button"
                      >
                        + Create study note
                      </button>
                      <button
                        type="button"
                        className="nav-chip"
                        onClick={(event) => start(activeMistake, event.currentTarget)}
                      >
                        Practice
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="lang-chip-row">
                    <button
                      type="button"
                      className="nav-chip is-action"
                      onClick={(event) => start(activeMistake, event.currentTarget)}
                    >
                      Practice this pattern
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {showStudyNotes && studyNotes.length > 0 && (
        <div className="lang-saved-notes-strip">
          <span className="kicker">Rule cards</span>
          <div className="lang-saved-notes-chips">
            {studyNotes.slice(0, 8).map((note) => (
              <button
                key={note.path}
                type="button"
                className="lang-saved-note-chip"
                onClick={() => onOpenNote(note.path)}
              >
                {note.title}
                <span className="faint">{note.cefr}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
