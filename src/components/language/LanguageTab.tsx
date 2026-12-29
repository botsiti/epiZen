import { useCallback, useEffect, useMemo, useState, type FormEvent, type JSX } from 'react';
import type { VoiceSettings } from '../../lib/assistant/voice';
import {
  buildDailyCurriculum,
  buildExerciseDraft,
  buildProposalFromMistake,
  CEFR_BAND_NAMES,
  CEFR_BANDS,
  cleanLanguageFolder,
  collectLearnerMistakes,
  isPracticeMode,
  languagePaths,
  parseCustomExerciseRequest,
  parseLanguageCommand,
  PRACTICE_MODE_LABELS,
  PRACTICE_MODES,
  scanLanguageVault,
  type CefrBand,
  type FeedbackIssue,
  type LanguageLesson,
  type LanguageSettings,
  type LearnerMistakeSummary,
  type PracticeMode,
  type StudyNoteProposal,
} from '../../lib/language';
import type { LanguageAiConfig } from '../../lib/language/ai';
import type { PluginDisplay } from '../../lib/pluginDisplay';
import { textIdentity } from '../../lib/text';
import { CountUp } from '../periodic/motion';
import { Bar, Section, Tile } from '../periodic/parts';
import { usePluginDisplay } from '../workspace/PluginDisplay';
import { MistakesBoard } from './MistakesBoard';
import { PlacementWizard } from './PlacementWizard';
import { PracticeStudio } from './PracticeStudio';
import { buildProposalFromIssue, disambiguateNewNotePath } from './proseSegments';
import { StudyNoteSheet } from './StudyNoteSheet';
import { useLanguageActions } from './useLanguageActions';
import './language.css';

const LANGUAGE_PLUGIN_KEY: string = 'language';

export interface LanguageTabFocus {
  token: number;
  intent?: 'curriculum' | 'placement' | 'check' | 'exercise';
  mode?: PracticeMode;
  topic?: string;
  lessonPath?: string;
  studyNoteProposal?: StudyNoteProposal;
}

export interface LanguageTabProps {
  date: string; // YYYY-MM-DD
  dailyNotePath: string;
  dailyNoteTitle: string;
  vaultRoot: string;
  settings: LanguageSettings;
  aiConfig: LanguageAiConfig;
  voiceSettings?: VoiceSettings;
  onAcceptVoiceConsent?: (next: VoiceSettings) => Promise<void> | void;
  filePaths: readonly string[];
  texts: ReadonlyMap<string, string>;
  focus?: LanguageTabFocus;
  onOpenNote: (path: string) => void;
  onOpenSettings?: (section?: string) => void;
  onNoteSaved: (path: string, text: string) => void;
  onRefreshVault: () => Promise<void>;
  onRecordDailyActivity?: (lessonPath: string, label: string) => Promise<string | undefined>;
  initialView?: string;
  showCurriculum?: boolean;
  showStudyNotes?: boolean;
}

function modeFromViewPreference(viewName: string | undefined): PracticeMode | undefined {
  const lower = (viewName ?? '').trim().toLowerCase();
  return isPracticeMode(lower) ? lower : undefined;
}

export function LanguageTab(props: LanguageTabProps): JSX.Element {
  const {
    date,
    dailyNotePath,
    dailyNoteTitle,
    vaultRoot,
    settings,
    aiConfig,
    voiceSettings,
    onAcceptVoiceConsent,
    filePaths,
    texts,
    focus,
    onOpenNote,
    onOpenSettings,
    onNoteSaved,
    onRefreshVault,
    onRecordDailyActivity,
  } = props;

  // Guard safely even if 'language' is not yet registered in pluginCatalog.ts.
  const pluginDisplay: PluginDisplay | undefined = usePluginDisplay(
    LANGUAGE_PLUGIN_KEY as Parameters<typeof usePluginDisplay>[0],
  );

  const preferredInitialView = props.initialView ?? pluginDisplay?.defaultView ?? 'Recommended';
  const showCurriculum =
    props.showCurriculum ?? (pluginDisplay ? pluginDisplay.sections.curriculum !== false : true);
  const showStudyNotes =
    props.showStudyNotes ?? (pluginDisplay ? pluginDisplay.sections.studyNotes !== false : true);

  const folder = cleanLanguageFolder(settings.folders.english) || 'English';
  const paths = useMemo(() => languagePaths(folder), [folder]);

  // Keep an optimistic overlay for notes written in this session so UI updates immediately
  // even before parent vault state refreshes (while always letting fresh parent `texts` win).
  const [optimisticNotes, setOptimisticNotes] = useState<Record<string, string>>({});
  const [seenRoot, setSeenRoot] = useState(vaultRoot);
  if (vaultRoot !== seenRoot) {
    setSeenRoot(vaultRoot);
    setOptimisticNotes({});
  }

  const handleNoteSaved = useCallback(
    (savedPath: string, savedText: string) => {
      setOptimisticNotes((prev) => ({ ...prev, [savedPath]: savedText }));
      onNoteSaved(savedPath, savedText);
    },
    [onNoteSaved],
  );

  const mergedTexts = useMemo(() => {
    const map = new Map<string, string>(texts);
    for (const [optPath, optText] of Object.entries(optimisticNotes)) {
      if (!texts.has(optPath)) {
        map.set(optPath, optText);
      } else {
        // Use optimistic text when parent map still holds an older pre-save snapshot
        // and we just wrote it, unless parent map already matches.
        map.set(optPath, optText);
      }
    }
    return map;
  }, [texts, optimisticNotes]);

  // Clear optimistic entries once parent `texts` catches up to another value or matches.
  const [seenParentTexts, setSeenParentTexts] = useState(texts);
  if (texts !== seenParentTexts) {
    setSeenParentTexts(texts);
    const remaining: Record<string, string> = {};
    let changed = false;
    for (const [k, v] of Object.entries(optimisticNotes)) {
      if (!texts.has(k)) {
        remaining[k] = v;
      } else {
        changed = true;
      }
    }
    if (changed) {
      setOptimisticNotes(remaining);
    }
  }

  const effectiveTexts = useMemo(() => {
    if (Object.keys(optimisticNotes).length === 0) return texts;
    return mergedTexts;
  }, [texts, optimisticNotes, mergedTexts]);

  const effectivePaths = useMemo(() => {
    const optKeys = Object.keys(optimisticNotes);
    if (optKeys.length === 0) return filePaths;
    const lowerKnown = new Set(filePaths.map((p) => p.toLowerCase()));
    const extras = optKeys.filter((p) => !lowerKnown.has(p.toLowerCase()));
    return extras.length > 0 ? [...filePaths, ...extras] : filePaths;
  }, [filePaths, optimisticNotes]);

  const scan = useMemo(
    () => scanLanguageVault(folder, effectivePaths, effectiveTexts),
    [folder, effectivePaths, effectiveTexts],
  );

  const actions = useLanguageActions({
    vaultRoot,
    folder,
    date,
    dailyNotePath,
    dailyNoteTitle,
    settings,
    aiConfig,
    filePaths: effectivePaths,
    texts: effectiveTexts,
    scan,
    onNoteSaved: handleNoteSaved,
    onRefreshVault,
    onRecordDailyActivity,
  });

  const curriculum = useMemo(() => {
    if (!scan.profile) return undefined;
    return (
      actions.aiPlanOverride ??
      buildDailyCurriculum(scan.profile, scan.lessons, scan.studyNotes, date)
    );
  }, [scan.profile, scan.lessons, scan.studyNotes, date, actions.aiPlanOverride]);

  const mistakes = useMemo(
    () => collectLearnerMistakes(scan.profile, scan.lessons, scan.studyNotes, date),
    [scan.profile, scan.lessons, scan.studyNotes, date],
  );

  const initialMode =
    modeFromViewPreference(preferredInitialView) ??
    'writing';

  const [selectedMode, setSelectedMode] = useState<PracticeMode>(initialMode);
  const [draftsByMode, setDraftsByMode] = useState<Partial<Record<PracticeMode, LanguageLesson>>>({});
  const [placementOpen, setPlacementOpen] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const [manualBand, setManualBand] = useState<CefrBand>('B1');
  const [customRequest, setCustomRequest] = useState('');
  const [studyNoteProposal, setStudyNoteProposal] = useState<StudyNoteProposal | undefined>(
    undefined,
  );
  const [appendedIssueIds, setAppendedIssueIds] = useState<Set<string>>(() => new Set());
  const [appendedMistakeKeys, setAppendedMistakeKeys] = useState<Set<string>>(() => new Set());
  const [adoptedLessonPaths, setAdoptedLessonPaths] = useState<Set<string>>(() => new Set());

  const buildFreshDisambiguatedDraft = useCallback(
    (draftOptions: Parameters<typeof buildExerciseDraft>[0]): LanguageLesson => {
      const built = buildExerciseDraft(draftOptions);
      return {
        ...built,
        path: disambiguateNewNotePath(built.path, effectivePaths, effectiveTexts),
      };
    },
    [effectivePaths, effectiveTexts],
  );

  const findStoredTextCaseInsensitive = useCallback(
    (targetPath: string): string | undefined => {
      const direct = effectiveTexts.get(targetPath);
      if (direct !== undefined) return direct;
      const lower = targetPath.toLowerCase();
      for (const [k, v] of effectiveTexts.entries()) {
        if (k.toLowerCase() === lower) return v;
      }
      return undefined;
    },
    [effectiveTexts],
  );

  // Handle incoming focus deep-links from the connector / slash commands / Daily Note Overview card.
  const [seenFocusToken, setSeenFocusToken] = useState<number | undefined>(undefined);
  if (focus && focus.token !== seenFocusToken) {
    setSeenFocusToken(focus.token);
    if (focus.studyNoteProposal) {
      setStudyNoteProposal(focus.studyNoteProposal);
    }
    if (focus.lessonPath) {
      const target = scan.lessons.find((l) => l.path === focus.lessonPath);
      if (target) {
        setAdoptedLessonPaths((prev) => new Set(prev).add(target.path));
        setSelectedMode(target.mode);
        setDraftsByMode((prev) => ({ ...prev, [target.mode]: target }));
      }
    } else if (focus.intent === 'placement') {
      setPlacementOpen(true);
    } else if (focus.intent === 'exercise') {
      const targetMode = focus.mode ?? selectedMode;
      setSelectedMode(targetMode);
      if (focus.topic?.trim()) {
        const topicKey = textIdentity(focus.topic);
        const existingMatch = scan.lessons.find(
          (l) =>
            l.date === date &&
            l.mode === targetMode &&
            l.status === 'draft' &&
            textIdentity(l.topic) === topicKey,
        );
        if (existingMatch) {
          setAdoptedLessonPaths((prev) => new Set(prev).add(existingMatch.path));
          setDraftsByMode((prev) => ({ ...prev, [targetMode]: existingMatch }));
        } else {
          const nextLesson = buildFreshDisambiguatedDraft({
            folder,
            date,
            mode: targetMode,
            ...(scan.profile ? { profile: scan.profile } : {}),
            studyNotes: scan.studyNotes,
            lessons: scan.lessons,
            topic: focus.topic,
            dailyNoteTitle,
          });
          setDraftsByMode((prev) => ({ ...prev, [targetMode]: nextLesson }));
        }
      }
    } else if (focus.mode) {
      setSelectedMode(focus.mode);
    }
  }

  const existingTodayLesson = useMemo(
    () =>
      scan.lessons.find(
        (l) => l.date === date && l.mode === selectedMode && l.status === 'draft',
      ) ??
      scan.lessons.find(
        (l) => l.date === date && l.mode === selectedMode,
      ),
    [scan.lessons, date, selectedMode],
  );

  // Resolve the active lesson for the selected mode:
  // 1. User's in-memory studio draft/lesson for this mode, or
  // 2. An existing draft or reviewed lesson from today for this mode (so feedback stays visible!), or
  // 3. A fresh disambiguated exercise draft.
  const activeLesson: LanguageLesson = useMemo(() => {
    const heldDraft = draftsByMode[selectedMode];
    if (heldDraft) {
      // Re-resolve issue ranges against live Study Notes so newly created Study Notes
      // turn "+ Create Study Note" into "Check your note -> [[...]]" immediately!
      if (heldDraft.feedback && scan.studyNotes.length > 0) {
        const refreshedIssues = heldDraft.feedback.issues.map((issue) => {
          if (issue.existingStudyNotePath) return issue;
          const match = scan.studyNotes.find(
            (n) =>
              textIdentity(n.title) === textIdentity(issue.suggestedStudyNoteTitle ?? issue.concept) ||
              textIdentity(n.concept) === textIdentity(issue.concept),
          );
          if (!match) return issue;
          return {
            ...issue,
            existingStudyNotePath: match.path,
            existingStudyNoteTitle: match.title,
          };
        });
        return {
          ...heldDraft,
          feedback: {
            ...heldDraft.feedback,
            issues: refreshedIssues,
          },
        };
      }
      return heldDraft;
    }

    if (existingTodayLesson) return existingTodayLesson;

    const modeOpt = curriculum?.modeOptions[selectedMode];
    return buildFreshDisambiguatedDraft({
      folder,
      date,
      mode: selectedMode,
      ...(scan.profile ? { profile: scan.profile } : {}),
      studyNotes: scan.studyNotes,
      lessons: scan.lessons,
      ...(modeOpt ? { topic: modeOpt.topic, cefrTarget: modeOpt.cefrTarget, strand: modeOpt.strand, targetConcepts: modeOpt.targetConcepts } : {}),
      dailyNoteTitle,
    });
  }, [
    draftsByMode,
    selectedMode,
    existingTodayLesson,
    buildFreshDisambiguatedDraft,
    scan.lessons,
    scan.profile,
    scan.studyNotes,
    curriculum,
    folder,
    date,
    dailyNoteTitle,
  ]);

  const isAdoptedExistingLesson =
    adoptedLessonPaths.has(activeLesson.path) ||
    (draftsByMode[selectedMode] === undefined &&
      existingTodayLesson !== undefined &&
      activeLesson.path === existingTodayLesson.path);

  useEffect(() => {
    if (!isAdoptedExistingLesson) return;
    actions.registerLessonBaseline(
      activeLesson.path,
      findStoredTextCaseInsensitive(activeLesson.path),
      true,
    );
  }, [
    isAdoptedExistingLesson,
    activeLesson.path,
    findStoredTextCaseInsensitive,
    actions,
  ]);

  const activeLessonExistsOnDisk = useMemo(
    () =>
      effectivePaths.some((p) => p.toLowerCase() === activeLesson.path.toLowerCase()) ||
      effectiveTexts.has(activeLesson.path),
    [effectivePaths, effectiveTexts, activeLesson.path],
  );

  const hasCurriculumGuide = useMemo(
    () =>
      effectivePaths.some((p) => p.toLowerCase() === paths.curriculumGuide.toLowerCase()) ||
      effectiveTexts.has(paths.curriculumGuide),
    [effectivePaths, effectiveTexts, paths.curriculumGuide],
  );

  const updateActiveLesson = (next: LanguageLesson) => {
    setDraftsByMode((prev) => ({
      ...prev,
      [next.mode]: next,
    }));
  };

  const handleStartCustomOrSlash = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = customRequest.trim();
    if (!trimmed) return;

    const command = parseLanguageCommand(trimmed);
    if (command) {
      setCustomRequest('');
      if (command.kind === 'placement') {
        setPlacementOpen(true);
        return;
      }
      if (command.kind === 'curriculum') {
        await actions.requestAiCurriculum({ requestedMode: selectedMode });
        return;
      }
      if (command.kind === 'check') {
        const res = await actions.finishAndCheckLesson(activeLesson, { runCheck: true });
        updateActiveLesson(res.lesson);
        return;
      }
      if (command.kind === 'exercise') {
        const built = buildFreshDisambiguatedDraft({
          folder,
          date,
          mode: command.mode,
          ...(scan.profile ? { profile: scan.profile } : {}),
          studyNotes: scan.studyNotes,
          lessons: scan.lessons,
          topic: command.topic || command.rawRequest,
          dailyNoteTitle,
        });
        setSelectedMode(command.mode);
        setDraftsByMode((prev) => ({ ...prev, [command.mode]: built }));
        return;
      }
    }

    const parsed = parseCustomExerciseRequest(trimmed);
    const hasExplicitModeWord =
      /\b(writ(?:e|ing)|essay|article|paragraph|grammar|tense|conditionals?|inversion|subjunctive|clauses?|vocab(?:ulary)?|collocations?|lexis|idioms?|speak(?:ing)?|talk(?:ing)?|oral|pronunciation)\b/i.test(
        trimmed,
      );
    const targetMode: PracticeMode = hasExplicitModeWord ? parsed.mode : selectedMode;
    const targetTopic = parsed.topic || trimmed;

    const customLesson = buildFreshDisambiguatedDraft({
      folder,
      date,
      mode: targetMode,
      ...(scan.profile ? { profile: scan.profile } : {}),
      studyNotes: scan.studyNotes,
      lessons: scan.lessons,
      topic: targetTopic,
      dailyNoteTitle,
    });

    setCustomRequest('');
    setSelectedMode(targetMode);
    setDraftsByMode((prev) => ({ ...prev, [targetMode]: customLesson }));
  };

  const handleLoadExistingLesson = (lesson: LanguageLesson) => {
    setAdoptedLessonPaths((prev) => new Set(prev).add(lesson.path));
    actions.registerLessonBaseline(lesson.path, findStoredTextCaseInsensitive(lesson.path), true);
    setSelectedMode(lesson.mode);
    setDraftsByMode((prev) => ({ ...prev, [lesson.mode]: lesson }));
  };

  const handleOpenStudyNoteSheet = (issue: FeedbackIssue) => {
    const proposals = activeLesson.feedback?.studyNoteProposals ?? [];
    const proposal = buildProposalFromIssue(
      issue,
      activeLesson.cefrTarget,
      proposals,
      activeLesson.path,
    );
    setStudyNoteProposal(proposal);
  };

  const handleAppendToStudyNote = async (issue: FeedbackIssue, issueId: string) => {
    if (!issue.existingStudyNotePath || !issue.replacement) return;
    const ok = await actions.appendSentenceToStudyNote(
      issue.existingStudyNotePath,
      issue.exactQuote,
      issue.replacement,
    );
    if (ok) {
      setAppendedIssueIds((prev) => new Set(prev).add(issueId));
    }
  };

  const handleCreateNoteFromMistake = (mistake: LearnerMistakeSummary) => {
    setStudyNoteProposal(buildProposalFromMistake(mistake));
  };

  const handleAppendMistakeExample = async (mistake: LearnerMistakeSummary) => {
    const latest = mistake.examples[0];
    if (!mistake.existingStudyNotePath || !latest?.original || !latest.replacement) return;
    const ok = await actions.appendSentenceToStudyNote(
      mistake.existingStudyNotePath,
      latest.original,
      latest.replacement,
    );
    if (ok) {
      setAppendedMistakeKeys((prev) => new Set(prev).add(mistake.key));
    }
  };

  const handlePracticeMistake = (mistake: LearnerMistakeSummary) => {
    const targetMode: PracticeMode =
      mistake.category === 'Collocation' || mistake.category === 'Lexis' || mistake.category === 'Register'
        ? 'vocabulary'
        : 'grammar';
    const nextLesson = buildFreshDisambiguatedDraft({
      folder,
      date,
      mode: targetMode,
      ...(scan.profile ? { profile: scan.profile } : {}),
      studyNotes: scan.studyNotes,
      lessons: scan.lessons,
      topic: mistake.concept,
      cefrTarget: mistake.band,
      targetConcepts: [mistake.concept],
      dailyNoteTitle,
    });
    setSelectedMode(targetMode);
    setDraftsByMode((prev) => ({ ...prev, [targetMode]: nextLesson }));
  };

  const handleStartFreshModeExercise = (mode: PracticeMode = selectedMode) => {
    const modeOpt = curriculum?.modeOptions[mode];
    const fresh = buildFreshDisambiguatedDraft({
      folder,
      date,
      mode,
      ...(scan.profile ? { profile: scan.profile } : {}),
      studyNotes: scan.studyNotes,
      lessons: scan.lessons,
      ...(modeOpt ? { cefrTarget: modeOpt.cefrTarget, strand: modeOpt.strand, targetConcepts: modeOpt.targetConcepts } : {}),
      dailyNoteTitle,
    });
    setDraftsByMode((prev) => ({ ...prev, [mode]: fresh }));
  };

  // Gentle notice when English is disabled in Language settings.
  if (settings.languages.english === false) {
    return (
      <div className="lang-tab" data-testid="language-tab-disabled">
        <div className="card glass lang-day1-card">
          <p className="kicker">Language · English</p>
          <h2 className="lang-day1-title">English practice is paused</h2>
          <p className="lang-day1-copy">
            Turn on English in Language settings for this vault to run CEFR placement checks,
            daily Writing/Speaking/Grammar/Vocabulary sessions, and Study Notes.
          </p>
          {onOpenSettings && (
            <div className="lang-day1-actions">
              <button
                type="button"
                className="primary-button"
                onClick={() => onOpenSettings('language')}
                data-testid="enable-english-button"
              >
                Enable in Language Settings
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const todaysLessons = scan.lessons.filter((l) => l.date === date);

  return (
    <div className="lang-tab" data-testid="language-tab">
      {!scan.profile ? (
        <div className="card glass lang-day1-card" data-testid="language-day1-card">
          <p className="kicker">English · Day 1</p>
          <h2 className="lang-day1-title">Find your starting level</h2>
          <p className="lang-day1-copy">
            A calm seven-minute check across grammar, vocabulary, reading, and a short writing
            sample. Saves your baseline to <code>{paths.profile}</code>.
          </p>

          <div className="lang-day1-actions">
            <button
              type="button"
              className="primary-button"
              onClick={() => setPlacementOpen(true)}
              data-testid="start-placement-button"
            >
              Start placement test
            </button>
            <button
              type="button"
              className="nav-chip"
              aria-expanded={manualOpen}
              onClick={() => setManualOpen((prev) => !prev)}
              data-testid="set-level-manually-button"
            >
              Set level manually (A1–C2)
            </button>
          </div>

          {manualOpen && (
            <div className="lang-manual-picker glass" data-testid="manual-level-picker">
              <p className="kicker">Choose Your Starting CEFR Band</p>
              <div className="lang-band-pills" role="radiogroup" aria-label="Starting CEFR level">
                {CEFR_BANDS.map((band) => (
                  <button
                    key={band}
                    type="button"
                    role="radio"
                    aria-checked={manualBand === band}
                    className={manualBand === band ? 'nav-chip is-action' : 'nav-chip'}
                    onClick={() => setManualBand(band)}
                    data-testid={`manual-band-${band}`}
                  >
                    <strong>{band}</strong> · {CEFR_BAND_NAMES[band]}
                  </button>
                ))}
              </div>
              <div className="lang-chip-row">
                <button
                  type="button"
                  className="primary-button"
                  disabled={actions.busyAction === 'saving-placement'}
                  onClick={() => {
                    void actions.saveManualLevel(manualBand);
                  }}
                  data-testid="confirm-manual-level"
                >
                  {actions.busyAction === 'saving-placement'
                    ? 'Saving…'
                    : `Start at ${manualBand}`}
                </button>
              </div>
            </div>
          )}

          {actions.actionError && (
            <p className="form-error" role="alert">
              {actions.actionError}
            </p>
          )}
        </div>
      ) : (
        <>
          <div className="tiles lang-tiles" data-testid="language-skill-strip">
            <Tile
              label="Level"
              i={0}
              testId="lang-tile-level"
              meta={
                <span className="split-bar-wrap">
                  <Bar share={scan.profile.overall.index / 100} />
                  <span>{CEFR_BAND_NAMES[scan.profile.overall.level]}</span>
                </span>
              }
            >
              <span className="lang-tile-band">{scan.profile.overall.level}</span>{' '}
              <span className="of">
                <CountUp value={scan.profile.overall.index} /> / 100
              </span>
            </Tile>

            <Tile label="Skill Balance" i={1} testId="lang-tile-skills">
              <div className="lang-mini-skills">
                {(
                  [
                    ['Grammar', scan.profile.grammar],
                    ['Vocab', scan.profile.vocabulary],
                    ['Reading', scan.profile.reading],
                    ['Writing', scan.profile.writing],
                  ] as const
                ).map(([label, score]) => (
                  <div key={label} className="lang-mini-skill-row">
                    <span className="lang-mini-skill-name">{label}</span>
                    <span className="lang-mini-skill-band">{score.level}</span>
                    <Bar share={score.index / 100} />
                    <span className="lang-mini-skill-val count">{score.index}</span>
                  </div>
                ))}
              </div>
            </Tile>

            <Tile
              label="Due to Notice"
              i={2}
              testId="lang-tile-due"
              meta={
                curriculum && curriculum.dueEntries.length > 0 ? (
                  <span className="lang-due-chips">
                    {showStudyNotes && curriculum.dueStudyNotes.length > 0
                      ? curriculum.dueStudyNotes.slice(0, 2).map((note) => (
                          <button
                            key={note.path}
                            type="button"
                            className="lang-inline-link"
                            onClick={() => onOpenNote(note.path)}
                            data-testid="due-study-note-link"
                          >
                            [[{note.title}]]
                          </button>
                        ))
                      : curriculum.dueEntries
                          .slice(0, 2)
                          .map((e) => e.concept)
                          .join(' · ')}
                  </span>
                ) : (
                  'Ledger caught up for today'
                )
              }
            >
              <CountUp value={curriculum?.dueEntries.length ?? 0} />
              <span className="of"> due</span>
            </Tile>

            <Tile
              label="Today"
              i={3}
              testId="lang-tile-today"
              meta={
                <span className="lang-today-links">
                  <button
                    type="button"
                    className="lang-inline-link"
                    onClick={() => onOpenNote(scan.profile?.path ?? paths.profile)}
                    data-testid="open-profile-link"
                  >
                    Open Profile
                  </button>
                  <span aria-hidden="true"> · </span>
                  <button
                    type="button"
                    className="lang-inline-link"
                    onClick={() => setPlacementOpen(true)}
                    data-testid="retake-checkin-button"
                  >
                    Retake Check-in
                  </button>
                  <span aria-hidden="true"> · </span>
                  {hasCurriculumGuide ? (
                    <button
                      type="button"
                      className="lang-inline-link"
                      onClick={() => onOpenNote(paths.curriculumGuide)}
                    >
                      Guide
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="lang-inline-link"
                      disabled={actions.busyAction === 'saving-guide'}
                      onClick={() => {
                        void actions.createCurriculumGuide();
                      }}
                      data-testid="create-curriculum-guide"
                    >
                      + Guide
                    </button>
                  )}
                </span>
              }
            >
              <CountUp value={curriculum?.completedToday.length ?? 0} />
              <span className="of">
                {' '}
                / {settings.dailyExercisesGoal} · {curriculum?.minutesCompletedToday ?? 0}m
              </span>
            </Tile>
          </div>

          {showCurriculum && (
            <MistakesBoard
              mistakes={mistakes}
              studyNotes={scan.studyNotes}
              showStudyNotes={showStudyNotes}
              appendedMistakeKeys={appendedMistakeKeys}
              onCreateStudyNote={handleCreateNoteFromMistake}
              onOpenNote={onOpenNote}
              onAppendExample={(mistake) => {
                void handleAppendMistakeExample(mistake);
              }}
              onPracticeMistake={handlePracticeMistake}
            />
          )}

          <div className="lang-controls-bar" data-testid="language-mode-bar">
            <div className="lang-mode-switcher" role="group" aria-label="Practice mode">
              {PRACTICE_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={selectedMode === mode ? 'lang-mode-pill is-active' : 'lang-mode-pill'}
                  aria-pressed={selectedMode === mode}
                  onClick={() => setSelectedMode(mode)}
                  data-testid={`mode-pill-${mode}`}
                >
                  {PRACTICE_MODE_LABELS[mode]}
                </button>
              ))}
            </div>

            <form
              className="composer-row lang-custom-form"
              onSubmit={(event) => {
                void handleStartCustomOrSlash(event);
              }}
            >
              <input
                type="text"
                value={customRequest}
                onChange={(event) => setCustomRequest(event.target.value)}
                placeholder="Any topic or /english — e.g. write an essay about AI…"
                aria-label="Custom topic or /english command"
                data-testid="custom-topic-input"
              />
              <button
                type="submit"
                className="nav-chip is-action"
                disabled={!customRequest.trim()}
                data-testid="create-custom-exercise-button"
              >
                Create exercise
              </button>
            </form>
          </div>

          <PracticeStudio
            lesson={activeLesson}
            existsOnDisk={activeLessonExistsOnDisk}
            settings={settings}
            aiConfig={aiConfig}
            voiceSettings={voiceSettings}
            onAcceptVoiceConsent={onAcceptVoiceConsent}
            showStudyNotes={showStudyNotes}
            busyAction={actions.busyAction}
            aiNotice={actions.aiNotice}
            conflict={actions.conflict}
            actionError={actions.actionError}
            appendedIssueIds={appendedIssueIds}
            onChangeLesson={updateActiveLesson}
            onSaveDraft={async () => {
              const res = await actions.saveLessonDraft(activeLesson);
              if (res.ok) updateActiveLesson(res.lesson);
            }}
            onFinishAndCheck={async (runCheck = true) => {
              const res = await actions.finishAndCheckLesson(activeLesson, { runCheck });
              if (res.ok) updateActiveLesson(res.lesson);
            }}
            onRetryAiCheck={async () => {
              const res = await actions.finishAndCheckLesson(activeLesson, {
                runCheck: true,
                forceAiRetry: true,
              });
              if (res.ok) updateActiveLesson(res.lesson);
            }}
            onCancelAi={actions.cancelAiRequest}
            onRecoverConflict={async () => {
              if (!actions.conflict) return;
              const res = await actions.recoverConflictAsCopy(actions.conflict.lessonSnapshot);
              if (res.ok) updateActiveLesson(res.lesson);
            }}
            onDismissConflict={actions.dismissConflict}
            onNewExercise={() => handleStartFreshModeExercise(selectedMode)}
            onOpenNote={onOpenNote}
            onOpenSettings={onOpenSettings}
            onOpenStudyNoteSheet={handleOpenStudyNoteSheet}
            onAppendToStudyNote={(issue, issueId) => {
              void handleAppendToStudyNote(issue, issueId);
            }}
          />

          {todaysLessons.length > 0 && (
            <Section
              title="Today's lessons"
              note={`${todaysLessons.length} saved in ${folder}/Lessons`}
              i={4}
              testId="todays-lessons-section"
            >
              <ul className="lang-lessons-list">
                {todaysLessons.map((item) => (
                  <li key={item.path} className="lang-lesson-row glass" data-testid="completed-lesson-row">
                    <span className="lang-lesson-mode">{PRACTICE_MODE_LABELS[item.mode]}</span>
                    <button
                      type="button"
                      className="lang-lesson-title"
                      onClick={() => handleLoadExistingLesson(item)}
                      title="Open in Language Studio"
                    >
                      {item.title}
                    </button>
                    {item.feedback ? (
                      <span className="lang-lesson-score count">
                        {item.feedback.evaluationLabel ?? item.feedback.cefrEstimate} ·{' '}
                        {Math.round(item.feedback.score)}/100
                      </span>
                    ) : (
                      <span className="lang-lesson-status faint">{item.status}</span>
                    )}
                    <button
                      type="button"
                      className="quiet-chip"
                      onClick={() => onOpenNote(item.path)}
                      data-testid="open-lesson-note-button"
                    >
                      Open note
                    </button>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      )}

      {placementOpen && (
        <PlacementWizard
          date={date}
          folder={folder}
          dailyGoalMinutes={settings.dailyGoalMinutes}
          aiEnabled={aiConfig.enabled}
          isSaving={actions.busyAction === 'saving-placement'}
          isUpgradingAi={actions.busyAction === 'upgrading-placement'}
          savedAssessmentPath={actions.lastSavedAssessmentPath}
          error={actions.actionError}
          onSaveBaseline={actions.savePlacementBaseline}
          onUpgradeWithAi={actions.upgradePlacementWithAi}
          onCancelAi={actions.cancelAiRequest}
          onOpenSettings={onOpenSettings}
          onClose={() => {
            actions.clearActionError();
            setPlacementOpen(false);
          }}
        />
      )}

      {studyNoteProposal && (
        <StudyNoteSheet
          folder={folder}
          initialProposal={studyNoteProposal}
          isSaving={actions.busyAction === 'saving-study-note'}
          isGeneratingAi={actions.busyAction === 'generating-study-note'}
          onGenerateWithAi={aiConfig.enabled ? actions.generateStudyNoteDraft : undefined}
          onSave={actions.saveStudyNote}
          onOpenCreated={onOpenNote}
          onClose={() => setStudyNoteProposal(undefined)}
        />
      )}
    </div>
  );
}
