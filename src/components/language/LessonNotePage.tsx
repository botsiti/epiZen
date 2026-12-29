import { useMemo, useState, type JSX } from 'react';
import { createNote, readNote, vaultStatus, writeNoteScoped, type VaultFile } from '../../lib/api';
import {
  appendExampleToStudyNote,
  cleanLanguageFolder,
  languagePaths,
  parseLesson,
  PRACTICE_MODE_LABELS,
  resolveIssueRanges,
  scanLanguageVault,
  serializeStudyNote,
  type FeedbackIssue,
  type LanguageSettings,
  type StudyNoteProposal,
} from '../../lib/language';
import { generateStudyNoteAi, type LanguageAiConfig } from '../../lib/language/ai';
import { findWikilinks, noteFolder, noteTitle } from '../../lib/links';
import { NoteViewToggle } from '../editor/NoteViewToggle';
import { SynthesisTrigger } from '../editor/SynthesisIcon';
import { NoteTitle } from '../workspace/NoteTitle';
import { FeedbackRail, HighlightedProse } from './FeedbackRail';
import { InlineEmphasis } from './inlineText';
import { buildProposalFromIssue, computeEssayStats, stripRawBackticks } from './proseSegments';
import { StudyNoteSheet } from './StudyNoteSheet';
import '../periodic/periodic.css';
import './language.css';

export interface LessonNotePageProps {
  path: string;
  text: string;
  vaultRoot?: string;
  files: VaultFile[];
  texts?: ReadonlyMap<string, string>;
  settings?: LanguageSettings;
  aiConfig?: LanguageAiConfig;
  onOpenLink: (target: string, fromPath: string, newTab?: boolean) => void;
  onOpenNote: (path: string) => void;
  onNoteSaved?: (path: string, text: string) => void;
  onRefreshVault?: () => Promise<void>;
  onEdit: () => void;
  onOpenSynthesis?: () => void;
  synthesisActive?: boolean;
  onRename?: () => void;
}

/**
 * Full-page visual renderer for `type: language-lesson` Markdown files.
 * Shows clean interactive red/green Marked Copy + ADHD-friendly feedback cards for essays
 * and speaking transcripts, or a crisp ✓/✗ results card for Grammar/Vocabulary tap sets.
 */
export function LessonNotePage({
  path,
  text,
  vaultRoot,
  files,
  texts,
  settings,
  aiConfig,
  onOpenLink,
  onOpenNote,
  onNoteSaved,
  onEdit,
  onOpenSynthesis,
  synthesisActive,
  onRename,
}: LessonNotePageProps): JSX.Element | null {
  const folder = cleanLanguageFolder(settings?.folders.english ?? '') || 'English';
  const filePaths = useMemo(() => files.map((f) => f.path), [files]);
  const [optimisticNotes, setOptimisticNotes] = useState<Record<string, string>>({});

  const mergedTexts = useMemo(() => {
    if (texts && !Object.keys(optimisticNotes).length) return texts;
    const map = new Map<string, string>(texts ?? []);
    for (const [k, v] of Object.entries(optimisticNotes)) map.set(k, v);
    return map;
  }, [texts, optimisticNotes]);

  const studyNotes = useMemo(() => {
    const optPaths = Object.keys(optimisticNotes);
    const allPaths = optPaths.length > 0 ? [...new Set([...filePaths, ...optPaths])] : filePaths;
    return scanLanguageVault(folder, allPaths, mergedTexts, 'study-notes').studyNotes;
  }, [folder, filePaths, mergedTexts, optimisticNotes]);

  const lesson = useMemo(() => {
    const parsed = parseLesson(text, path);
    if (!parsed) return undefined;
    if (!parsed.feedback) return parsed;
    return {
      ...parsed,
      feedback: {
        ...parsed.feedback,
        issues: resolveIssueRanges(
          parsed.mode === 'writing' || parsed.mode === 'speaking' ? parsed.response : '',
          parsed.feedback.issues,
          studyNotes,
        ),
      },
    };
  }, [text, path, studyNotes]);

  const [selectedIssueId, setSelectedIssueId] = useState<string | undefined>(undefined);
  const [proposal, setProposal] = useState<StudyNoteProposal | undefined>(undefined);
  const [isSavingNote, setIsSavingNote] = useState(false);
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);
  const [appendedIds, setAppendedIds] = useState<Set<string>>(() => new Set());
  const [actionError, setActionError] = useState<string | undefined>(undefined);

  if (!lesson) return null;

  const isProse = lesson.mode === 'writing' || lesson.mode === 'speaking';
  const stats =
    isProse && lesson.feedback
      ? computeEssayStats(lesson.response, lesson.feedback.issues)
      : undefined;
  const badge =
    lesson.feedback?.evaluationLabel ?? lesson.feedback?.cefrEstimate ?? lesson.cefrTarget;
  const dailyLink = lesson.dailyNoteLink ? findWikilinks(lesson.dailyNoteLink)[0] : undefined;
  const canWriteStudyNotes = Boolean(vaultRoot);

  const handleOpenProposal = (issue: FeedbackIssue) => {
    setProposal(
      buildProposalFromIssue(
        issue,
        lesson.cefrTarget,
        lesson.feedback?.studyNoteProposals ?? [],
        lesson.path,
      ),
    );
  };

  const handleSaveStudyNote = async (
    draft: StudyNoteProposal,
  ): Promise<{ ok: boolean; path?: string; error?: string }> => {
    if (!vaultRoot) return { ok: false, error: 'Open vault unavailable.' };
    setIsSavingNote(true);
    try {
      const status = await vaultStatus();
      if (status.state !== 'open' || status.root !== vaultRoot) {
        return { ok: false, error: 'The open vault changed.' };
      }
      const notePath = languagePaths(folder).studyNote(draft.title);
      const md = serializeStudyNote(draft, { folder, date: lesson.date || undefined });
      await createNote(notePath, md, vaultRoot);
      setOptimisticNotes((prev) => ({ ...prev, [notePath]: md }));
      onNoteSaved?.(notePath, md);
      return { ok: true, path: notePath };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    } finally {
      setIsSavingNote(false);
    }
  };

  const handleGenerateStudyNoteAi =
    aiConfig?.enabled
      ? async (draft: StudyNoteProposal): Promise<StudyNoteProposal> => {
          setIsGeneratingAi(true);
          try {
            return await generateStudyNoteAi({
              config: aiConfig,
              concept: draft.title,
              category: draft.category,
              cefr: draft.cefr,
              learnerOriginal: draft.learnerOriginal,
              learnerRevised: draft.learnerRevised,
              contextExplanation: draft.corePrinciple,
              sourceLessonPath: lesson.path,
              folder,
            });
          } finally {
            setIsGeneratingAi(false);
          }
        }
      : undefined;

  const handleAppendExample = async (issue: FeedbackIssue, issueId: string) => {
    if (!vaultRoot || !issue.existingStudyNotePath || !issue.replacement) return;
    setActionError(undefined);
    try {
      const source = await readNote(issue.existingStudyNotePath, vaultRoot);
      const next = appendExampleToStudyNote(source, issue.exactQuote, issue.replacement);
      if (next !== source) {
        await writeNoteScoped(vaultRoot, issue.existingStudyNotePath, next, source);
        setOptimisticNotes((prev) => ({ ...prev, [issue.existingStudyNotePath!]: next }));
        onNoteSaved?.(issue.existingStudyNotePath, next);
      }
      setAppendedIds((prev) => new Set(prev).add(issueId));
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <article
      className={isProse && lesson.feedback ? 'ln-page has-rail' : 'ln-page'}
      data-testid="lesson-note-page"
      data-path={path}
    >
      <header className="ln-header">
        <div className="sn-header-top">
          <div className="sn-meta-row">
            <span className="kicker">
              {noteFolder(path) || folder} · {PRACTICE_MODE_LABELS[lesson.mode]}
              {lesson.date ? ` · ${lesson.date}` : ''}
            </span>
            <span className="sn-pill is-band">{badge}</span>
            {dailyLink && (
              <button
                type="button"
                className="quiet-chip"
                data-wikilink={dailyLink.rawDestination ?? dailyLink.target}
                data-from-path={path}
                onClick={(event) => onOpenLink(dailyLink.target, path, event.metaKey)}
              >
                ← {dailyLink.alias ?? noteTitle(dailyLink.target)}
              </button>
            )}
          </div>
          <div className="sn-header-actions">
            {onOpenSynthesis && <SynthesisTrigger onClick={onOpenSynthesis} active={synthesisActive} />}
            <NoteViewToggle editing={false} onClick={onEdit} />
          </div>
        </div>

        <div className="sn-title-row">
          <NoteTitle
            title={lesson.topic || lesson.title}
            onRename={onRename}
          />
        </div>

        {stats && (
          <div className="lang-stat-pills">
            <span className="lang-stat-pill count">
              {stats.words} {stats.words === 1 ? 'word' : 'words'}
            </span>
            <span className="lang-stat-pill count">
              {stats.errorCount} {stats.errorCount === 1 ? 'error' : 'errors'}
            </span>
            <span className="lang-stat-pill count">{stats.errorsPer100w} / 100w</span>
            {stats.focusLabels.length > 0 && (
              <span className="lang-stat-pill">focus: {stats.focusLabels.join(', ')}</span>
            )}
          </div>
        )}
      </header>

      {actionError && (
        <p className="note-warning" role="alert">
          {actionError}
        </p>
      )}

      {isProse ? (
        <div className={lesson.feedback ? 'lang-studio-grid has-rail ln-grid' : 'ln-grid'}>
          <div className="card glass ln-main">
            {lesson.prompt.trim() && (
              <p className="ln-prompt">
                <InlineEmphasis text={lesson.prompt.trim()} />
              </p>
            )}
            <HighlightedProse
              text={lesson.response}
              issues={lesson.feedback?.issues ?? []}
              selectedIssueId={selectedIssueId}
              showStudyNotes={canWriteStudyNotes}
              appendedIssueIds={appendedIds}
              label={lesson.mode === 'speaking' ? 'Marked transcript' : 'Marked copy'}
              onSelectIssue={setSelectedIssueId}
              onOpenNote={onOpenNote}
              onOpenStudyNoteSheet={handleOpenProposal}
              onAppendToStudyNote={(issue, id) => {
                void handleAppendExample(issue, id);
              }}
            />
          </div>

          {lesson.feedback && (
            <FeedbackRail
              feedback={lesson.feedback}
              selectedIssueId={selectedIssueId}
              showStudyNotes={canWriteStudyNotes}
              appendedIssueIds={appendedIds}
              onSelectIssue={setSelectedIssueId}
              onOpenNote={onOpenNote}
              onOpenStudyNoteSheet={handleOpenProposal}
              onAppendToStudyNote={(issue, id) => {
                void handleAppendExample(issue, id);
              }}
            />
          )}
        </div>
      ) : (
        <div className="card glass ln-main">
          {lesson.feedback && (
            <div className="lang-duo-summary-head">
              <div>
                <p className="kicker">Results</p>
                <p className="lang-rubric-summary">{lesson.feedback.summary}</p>
              </div>
              <span className="lang-duo-accuracy-pill count">
                {Math.round(lesson.feedback.rubric.accuracy)}%
              </span>
            </div>
          )}

          <ul className="lang-duo-summary-list">
            {lesson.drills.map((item, idx) => {
              const right = item.correct === true;
              const wrong = item.correct === false;
              const target = item.expectedAnswers[0] ?? '';
              return (
                <li
                  key={item.id || idx}
                  className={[
                    'lang-duo-summary-row',
                    right ? 'is-right' : wrong ? 'is-wrong' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <span className="lang-duo-mark" aria-hidden="true">
                    {right ? '✓' : wrong ? '✗' : `${idx + 1}`}
                  </span>
                  <div className="lang-duo-summary-body">
                    <p className="sn-rule-meaning">
                      <strong>{item.concept}</strong> <span className="faint">· {item.band}</span>
                    </p>
                    <p className="lang-explanation">
                      {stripRawBackticks(item.blankSentence || item.prompt)}
                    </p>
                    {(item.answer || target) && (
                      <p className="lang-diff">
                        {wrong && item.answer && (
                          <>
                            <del className="lang-before">{item.answer}</del>
                            <span className="lang-diff-arrow" aria-hidden="true"> → </span>
                          </>
                        )}
                        <ins className="lang-after">{right ? item.answer : target || item.answer}</ins>
                      </p>
                    )}
                    {item.explanation && (
                      <p className="lang-explanation">
                        <InlineEmphasis text={item.explanation} />
                      </p>
                    )}
                  </div>
                  {wrong && canWriteStudyNotes && (
                    <button
                      type="button"
                      className="quiet-chip"
                      onClick={() =>
                        handleOpenProposal({
                          category: lesson.mode === 'vocabulary' ? 'collocation' : 'grammar',
                          concept: item.concept,
                          exactQuote: item.answer || item.prompt,
                          occurrence: 1,
                          ...(target ? { replacement: target } : {}),
                          explanation: item.explanation,
                          band: item.band,
                          suggestedStudyNoteTitle: item.concept,
                        })
                      }
                    >
                      + Create note
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {proposal && (
        <StudyNoteSheet
          folder={folder}
          initialProposal={proposal}
          isSaving={isSavingNote}
          isGeneratingAi={isGeneratingAi}
          onGenerateWithAi={handleGenerateStudyNoteAi}
          onSave={handleSaveStudyNote}
          onOpenCreated={onOpenNote}
          onClose={() => setProposal(undefined)}
        />
      )}
    </article>
  );
}
