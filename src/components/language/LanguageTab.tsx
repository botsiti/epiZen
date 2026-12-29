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
import { buildRecallRound, starterRound } from '../../lib/language/recall';
import { Section } from '../periodic/parts';
import { usePluginDisplay } from '../workspace/PluginDisplay';
import { MistakesBoard } from './MistakesBoard';
import { PlacementWizard } from './PlacementWizard';
import { PracticeHeader } from './PracticeHeader';
import { RecallRound, type OpenRound } from './RecallRound';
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
  const { settings, onOpenSettings } = props;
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

  // Keep the round, its profile and all drafts scoped to one day in one vault.
  return <LanguageWorkspace key={JSON.stringify([props.vaultRoot, props.dailyNotePath, props.date, props.settings.folders.english])} {...props} />;
}

function LanguageWorkspace(props: LanguageTabProps): JSX.Element {
  const {
    date,
    dailyNotePath,
    dailyNoteTitle,
    vaultRoot,
    settings,
    aiConfig,
    voiceSettings,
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
  const handleNoteSaved = useCallback(
    (savedPath: string, savedText: string) => {
      setOptimisticNotes((prev) => ({ ...prev, [savedPath]: savedText }));
      onNoteSaved(savedPath, savedText);
    },
    [onNoteSaved],
  );

  // Drop acknowledged optimistic entries when the parent snapshot catches up.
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
    const overlay = Object.entries(optimisticNotes);
    if (!overlay.length) return texts;
    const merged = new Map(texts);
    for (const [path, content] of overlay) merged.set(path, content);
    return merged;
  }, [texts, optimisticNotes]);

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
    const current = buildDailyCurriculum(scan.profile, scan.lessons, scan.studyNotes, date);
    // A suggested exercise may be reused. Progress and due dates always come from live notes.
    return actions.aiPlanOverride
      ? { ...current, modeOptions: actions.aiPlanOverride.modeOptions, recommended: actions.aiPlanOverride.recommended }
      : current;
  }, [scan.profile, scan.lessons, scan.studyNotes, date, actions.aiPlanOverride]);

  const mistakes = useMemo(
    () => collectLearnerMistakes(scan.profile, scan.lessons, scan.studyNotes, date),
    [scan.profile, scan.lessons, scan.studyNotes, date],
  );

  const [round, setRound] = useState<OpenRound>();
  const patterns = useMemo(() => {
    if (!showCurriculum || !scan.profile) return [];
    const due = buildRecallRound(scan, mistakes, effectiveTexts, date);
    return due.length ? due : starterRound(scan.profile.overall.level);
  }, [showCurriculum, scan, mistakes, effectiveTexts, date]);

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

  const todaysLessons = useMemo(() => scan.lessons.filter((lesson) => lesson.date === date), [scan.lessons, date]);
  const existingTodayLesson = useMemo(
    () => todaysLessons.find((lesson) => lesson.mode === selectedMode && lesson.status === 'draft') ??
      todaysLessons.find((lesson) => lesson.mode === selectedMode),
    [todaysLessons, selectedMode],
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

  const corrections = useMemo(() => {
    if (!showCurriculum || !activeLesson.feedback || !['writing', 'speaking'].includes(activeLesson.mode)) return [];
    const examples = collectLearnerMistakes(undefined, [activeLesson], scan.studyNotes, date);
    // This is an immediate retry after seeing feedback. It cannot advance a due date.
    return buildRecallRound({ ...scan, profile: undefined, lessons: [activeLesson] }, examples, effectiveTexts, date)
      .filter((pattern) => pattern.original);
  }, [showCurriculum, activeLesson, scan, date, effectiveTexts]);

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

  const activeLessonExistsOnDisk = useMemo(() => {
    if (effectiveTexts.has(activeLesson.path)) return true;
    const target = activeLesson.path.toLowerCase();
    return effectivePaths.some((path) => path.toLowerCase() === target);
  }, [effectivePaths, effectiveTexts, activeLesson.path]);

  const hasCurriculumGuide = useMemo(() => {
    if (effectiveTexts.has(paths.curriculumGuide)) return true;
    const target = paths.curriculumGuide.toLowerCase();
    return effectivePaths.some((path) => path.toLowerCase() === target);
  }, [effectivePaths, effectiveTexts, paths.curriculumGuide]);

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

  const handlePracticeMistake = (mistake: LearnerMistakeSummary, trigger: HTMLElement) => {
    const focused = buildRecallRound(scan, mistakes, effectiveTexts, date, mistake.key);
    if (focused.length) {
      setRound({ patterns: focused, trigger, profilePath: scan.profile?.path ?? paths.profile });
      return true;
    }
    // Keep an unrelated in-progress draft intact when no real cue is available.
    return false;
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

  const profileKey = textIdentity(paths.profile);
  const profilePath = !scan.profile && effectivePaths.find((path) => textIdentity(path) === profileKey);
  if (profilePath) {
    return (
      <section className="card glass lang-day1-card" data-testid="language-profile-unavailable">
        <p className="kicker">English</p>
        <h2 className="lang-day1-title">Can’t read the practice profile</h2>
        <p className="lang-day1-copy">
          A note already exists at <code>{profilePath}</code>. Open it to check the file or choose another folder in Language settings.
        </p>
        <div className="lang-day1-actions">
          <button type="button" className="primary-button" onClick={() => onOpenNote(profilePath)}>Open note</button>
          {onOpenSettings && <button type="button" className="nav-chip" onClick={() => onOpenSettings('language')}>Language settings</button>}
        </div>
      </section>
    );
  }
  return (
    <div className="lang-tab" data-testid="language-tab">
      {!scan.profile ? (
        <div className="card glass lang-day1-card" data-testid="language-day1-card">
          <p className="kicker">English · Day 1</p>
          <h2 className="lang-day1-title">Find your starting level</h2>
          <p className="lang-day1-copy">
            Choose a level or take a short placement check to save your starting point in <code>{paths.profile}</code>.
            {showCurriculum && ' A sample lets you try a round without saving anything.'}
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
            {showCurriculum && (
              <button type="button" className="quiet-chip" data-testid="sample-recall"
                onClick={(event) => setRound({
                  patterns: starterRound(manualBand), trigger: event.currentTarget, profilePath: paths.profile,
                })}>
                Try a sample · {manualBand}
              </button>
            )}
          </div>

          {manualOpen && (
            <div className="lang-manual-picker glass" data-testid="manual-level-picker">
              <p className="kicker">Starting CEFR level</p>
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
          <PracticeHeader
            profile={scan.profile}
            settings={settings}
            curriculum={curriculum}
            patterns={patterns}
            showStudyNotes={showStudyNotes}
            canReview={showCurriculum}
            hasGuide={hasCurriculumGuide}
            busy={Boolean(actions.busyAction)}
            onStart={(trigger) => setRound({ patterns, trigger, profilePath: scan.profile?.path ?? paths.profile })}
            onCheckIn={() => setPlacementOpen(true)}
            onProfile={() => onOpenNote(scan.profile?.path ?? paths.profile)}
            onGuide={() => {
              if (hasCurriculumGuide) onOpenNote(paths.curriculumGuide);
              else void actions.createCurriculumGuide();
            }}
            onOpenNote={onOpenNote}
          />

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
              className="lang-custom-form"
              onSubmit={(event) => {
                void handleStartCustomOrSlash(event);
              }}
            >
              <input
                type="text"
                value={customRequest}
                onChange={(event) => setCustomRequest(event.target.value)}
                placeholder="Topic or /english"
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
            showStudyNotes={showStudyNotes}
            busyAction={actions.busyAction}
            aiNotice={actions.aiNotice?.lessonPath && actions.aiNotice.lessonPath !== activeLesson.path ? undefined : actions.aiNotice}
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
            onPracticeCorrections={corrections.length
              ? (trigger) => setRound({ patterns: corrections, trigger, profilePath: scan.profile?.path ?? paths.profile })
              : undefined}
            onOpenNote={onOpenNote}
            onOpenSettings={onOpenSettings}
            onOpenStudyNoteSheet={handleOpenStudyNoteSheet}
            onAppendToStudyNote={(issue, issueId) => {
              void handleAppendToStudyNote(issue, issueId);
            }}
          />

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

      {round && showCurriculum && (
        <RecallRound {...round} date={date} onClose={() => setRound(undefined)}
          onSave={(results) => actions.saveReviewDates(round.profilePath, results)} />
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
