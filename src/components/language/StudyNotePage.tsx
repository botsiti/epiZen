import { useMemo, useState, type JSX } from 'react';
import type { VaultFile } from '../../lib/api';
import {
  findWikilinks,
  noteFolder,
  noteTitle,
} from '../../lib/links';
import {
  parseStudyNoteDocument,
  type StudyNoteDocument,
  type StudyNoteQuickCheck,
} from '../../lib/language';
import { NoteViewToggle } from '../editor/NoteViewToggle';
import { SynthesisTrigger } from '../editor/SynthesisIcon';
import { NoteMarkdown } from '../NoteMarkdown';
import { NoteTitle } from '../workspace/NoteTitle';
import { InlineEmphasis } from './inlineText';
import '../periodic/periodic.css';
import './language.css';

function QuickCheckCard({
  item,
  index,
  picked,
  onPick,
}: {
  item: StudyNoteQuickCheck;
  index: number;
  picked: number | undefined;
  onPick: (optIndex: number) => void;
}): JSX.Element {
  const answered = picked !== undefined;
  const isRight = answered && picked === item.correctIndex;
  const hasBlank = item.question.includes('___');
  const parts = hasBlank ? item.question.split('___') : [item.question];
  const chosenText = answered ? item.options[picked] : undefined;

  return (
    <div className="sn-check-item" data-testid={`sn-check-${index}`}>
      <p className="sn-check-question">
        {hasBlank ? (
          <>
            {parts[0]}
            <span
              className={[
                'sn-check-blank',
                answered ? (isRight ? 'is-right' : 'is-wrong') : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              {chosenText ?? '_____'}
            </span>
            {parts.slice(1).join('___')}
          </>
        ) : (
          <InlineEmphasis text={item.question} />
        )}
      </p>

      <div className="sn-check-options" role="group" aria-label={`Quick check ${index + 1}`}>
        {item.options.map((opt, optIdx) => {
          const isPicked = picked === optIdx;
          const isCorrect = optIdx === item.correctIndex;
          const state = answered
            ? isCorrect
              ? 'is-right'
              : isPicked
                ? 'is-wrong'
                : 'is-muted'
            : '';
          return (
            <button
              key={`${opt}-${optIdx}`}
              type="button"
              className={`sn-check-pill ${state}`.trim()}
              aria-pressed={isPicked}
              onClick={() => onPick(optIdx)}
              data-testid={`sn-check-${index}-opt-${optIdx}`}
            >
              {opt}
              {answered && isCorrect && <span aria-hidden="true"> ✓</span>}
              {answered && isPicked && !isCorrect && <span aria-hidden="true"> ✗</span>}
            </button>
          );
        })}
      </div>

      {answered && item.why && (
        <p className={isRight ? 'sn-check-why is-right' : 'sn-check-why is-wrong'}>
          <strong>{isRight ? 'Spot on:' : 'Remember:'}</strong>{' '}
          <InlineEmphasis text={item.why} />
        </p>
      )}
    </div>
  );
}

export interface StudyNoteCardBodyProps {
  doc: StudyNoteDocument;
  files?: VaultFile[];
  onOpenLink?: (target: string, fromPath: string, newTab?: boolean) => void;
  /** Preview mode omits interactive wikilink navigation when shown inside `StudyNoteSheet`. */
  preview?: boolean;
}

/**
 * Minimalistic, high-signal visual layout for an English Study Note rule card.
 * Designed so an ADHD learner can glance at the card and immediately recall the rule:
 * memory hook → core rule → pattern formulas → Don't/Do contrasts → personal slips →
 * watch-out traps → interactive 10-second recall check.
 */
export function StudyNoteCardBody({
  doc,
  files = [],
  onOpenLink,
  preview = false,
}: StudyNoteCardBodyProps): JSX.Element {
  const [picks, setPicks] = useState<Record<number, number>>({});
  const anyPicked = Object.keys(picks).length > 0;

  const sourceLinks = useMemo(
    () =>
      doc.sourceLessons.flatMap((raw) => {
        const links = findWikilinks(raw);
        if (links[0]?.target) {
          return [{ target: links[0].target, label: links[0].alias ?? noteTitle(links[0].target) }];
        }
        const cleaned = raw.replace(/^\[\[|\]\]$/g, '').trim();
        return cleaned ? [{ target: cleaned, label: noteTitle(cleaned) }] : [];
      }),
    [doc.sourceLessons],
  );

  return (
    <div className={preview ? 'sn-body is-preview' : 'sn-body'}>
      {doc.memoryHook && (
        <div className="sn-hook" data-testid="study-note-hook">
          <span className="sn-hook-label">Shortcut</span>
          <span className="sn-hook-formula">{doc.memoryHook}</span>
        </div>
      )}

      {doc.corePrinciple && (
        <section className="sn-principle" aria-label="Core rule" data-testid="study-note-principle">
          <p className="kicker">The rule</p>
          <p className="sn-principle-text">
            <InlineEmphasis text={doc.corePrinciple} />
          </p>
        </section>
      )}

      {doc.quickRules.length > 0 && (
        <section className="sn-section" aria-label="Quick rules" data-testid="study-note-quick-rules">
          <h2 className="sn-section-label">Pattern</h2>
          <div className="sn-rules-grid">
            {doc.quickRules.map((rule, idx) => (
              <div key={`${rule.pattern}-${idx}`} className="sn-rule-card">
                {rule.pattern && <code className="sn-rule-code">{rule.pattern}</code>}
                {rule.meaning && (
                  <p className="sn-rule-meaning">
                    <InlineEmphasis text={rule.meaning} />
                  </p>
                )}
                {rule.example && <p className="sn-rule-example">{rule.example}</p>}
              </div>
            ))}
          </div>
        </section>
      )}

      {doc.contrastPairs.length > 0 && (
        <section className="sn-section" aria-label="Contrast pairs" data-testid="study-note-contrasts">
          <div className="sn-section-head">
            <h2 className="sn-section-label">Don’t say → Say</h2>
            <span className="sn-contrast-legend">
              <span className="lang-legend-cut">skip</span>
              <span className="faint" aria-hidden="true"> · </span>
              <span className="lang-legend-add">use</span>
            </span>
          </div>
          <div className="sn-contrasts">
            {doc.contrastPairs.map((pair, idx) => (
              <div key={idx} className="sn-contrast-row">
                <div className="sn-contrast-bad">
                  {pair.incorrect ? (
                    <>
                      <span className="sn-sign is-bad" aria-hidden="true">✗</span>
                      <del className="sn-bad-text">
                        <InlineEmphasis text={pair.incorrect} />
                      </del>
                    </>
                  ) : (
                    <span className="faint">—</span>
                  )}
                </div>
                <span className="sn-contrast-arrow" aria-hidden="true">→</span>
                <div className="sn-contrast-good">
                  {pair.correct ? (
                    <>
                      <span className="sn-sign is-good" aria-hidden="true">✓</span>
                      <span className="sn-good-wrap">
                        <ins className="sn-good-text">
                          <InlineEmphasis text={pair.correct} />
                        </ins>
                        {pair.note && <span className="sn-pair-note">{pair.note}</span>}
                      </span>
                    </>
                  ) : (
                    <span className="faint">—</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {doc.watchOut.length > 0 && (
        <section className="sn-section" aria-label="Watch out" data-testid="study-note-watch-out">
          <h2 className="sn-section-label">Watch out</h2>
          <ul className="sn-traps">
            {doc.watchOut.map((item, idx) => (
              <li key={idx} className="sn-trap-row">
                <span className="sn-trap-dot" aria-hidden="true" />
                <span>
                  <InlineEmphasis text={item} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {doc.writingExamples.length > 0 && (
        <section className="sn-section" aria-label="From my writing" data-testid="study-note-examples">
          <h2 className="sn-section-label">From my writing</h2>
          <div className="sn-examples">
            {doc.writingExamples.map((ex, idx) => (
              <div key={idx} className="sn-example-card">
                {ex.original && (
                  <p className="sn-example-line is-before">
                    <span className="sn-example-tag">Before</span>
                    <del>
                      <InlineEmphasis text={ex.original} />
                    </del>
                  </p>
                )}
                {ex.revised && (
                  <p className="sn-example-line is-after">
                    <span className="sn-example-tag">After</span>
                    <ins>
                      <InlineEmphasis text={ex.revised} />
                    </ins>
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {doc.quickChecks.length > 0 && (
        <section className="sn-section" aria-label="Quick check" data-testid="study-note-quick-check">
          <div className="sn-section-head">
            <h2 className="sn-section-label">10-second check</h2>
            {anyPicked && (
              <button
                type="button"
                className="quiet-chip"
                onClick={() => setPicks({})}
                data-testid="sn-check-reset"
              >
                Reset
              </button>
            )}
          </div>
          <div className="sn-checks">
            {doc.quickChecks.map((check, idx) => (
              <QuickCheckCard
                key={`${check.question}-${idx}`}
                item={check}
                index={idx}
                picked={picks[idx]}
                onPick={(optIdx) => setPicks((prev) => ({ ...prev, [idx]: optIdx }))}
              />
            ))}
          </div>
        </section>
      )}

      {doc.practiceCues.length > 0 && (
        <section className="sn-section sn-cues-section" aria-label="Remember next time">
          <h2 className="sn-section-label">Remember next time</h2>
          <ul className="sn-cues">
            {doc.practiceCues.map((cue, idx) => (
              <li key={idx}>
                <InlineEmphasis text={cue} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {!preview && doc.extraMarkdown && (
        <section className="sn-section sn-extra-md">
          <NoteMarkdown
            path={doc.path}
            body={doc.extraMarkdown}
            files={files}
            onOpenLink={onOpenLink ?? (() => undefined)}
          />
        </section>
      )}

      {!preview && sourceLinks.length > 0 && onOpenLink && (
        <footer className="sn-sources">
          <span className="kicker">Spotted in</span>
          <div className="lang-chip-row">
            {sourceLinks.map((link) => (
              <button
                key={link.target}
                type="button"
                className="quiet-chip"
                data-wikilink={link.target}
                data-from-path={doc.path}
                onClick={(event) => onOpenLink(link.target, doc.path, event.metaKey)}
              >
                {link.label} ↗
              </button>
            ))}
          </div>
        </footer>
      )}
    </div>
  );
}

export interface StudyNotePageProps {
  path: string;
  text: string;
  files: VaultFile[];
  onOpenLink: (target: string, fromPath: string, newTab?: boolean) => void;
  onEdit: () => void;
  onOpenSynthesis?: () => void;
  synthesisActive?: boolean;
  onRename?: () => void;
}

/**
 * Full-page visual renderer for `type: language-study-note` Markdown files inside Epizen.
 * Underlying note remains 100% ordinary Obsidian Markdown; `NoteViewToggle` (⌘E) switches
 * straight to raw Live Preview / Source editing.
 */
export function StudyNotePage({
  path,
  text,
  files,
  onOpenLink,
  onEdit,
  onOpenSynthesis,
  synthesisActive,
  onRename,
}: StudyNotePageProps): JSX.Element | null {
  const doc = useMemo(() => parseStudyNoteDocument(text, path), [text, path]);
  if (!doc) return null;

  const folder = noteFolder(path);

  return (
    <article
      className="sn-page"
      data-testid="study-note-page"
      data-path={path}
    >
      <header className="sn-header">
        <div className="sn-header-top">
          <div className="sn-meta-row">
            {folder && <span className="kicker">{folder}</span>}
            <span className="sn-pill">{doc.category}</span>
            <span className="sn-pill is-band">{doc.cefr}</span>
            {doc.lastReviewed && (
              <span className="sn-date faint">Updated {doc.lastReviewed}</span>
            )}
          </div>
          <div className="sn-header-actions">
            {onOpenSynthesis && <SynthesisTrigger onClick={onOpenSynthesis} active={synthesisActive} />}
            <NoteViewToggle editing={false} onClick={onEdit} />
          </div>
        </div>

        <div className="sn-title-row">
          <NoteTitle title={doc.title} onRename={onRename} />
        </div>

        {doc.aliases.length > 0 && (
          <p className="sn-aliases faint">Also called: {doc.aliases.join(' · ')}</p>
        )}
      </header>

      <StudyNoteCardBody doc={doc} files={files} onOpenLink={onOpenLink} />
    </article>
  );
}
