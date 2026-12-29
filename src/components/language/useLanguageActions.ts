import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createNote, readNote, vaultStatus, writeNoteScoped } from '../../lib/api';
import {
  appendExampleToStudyNote,
  applyFeedbackToProfile,
  cleanLanguageFolder,
  countWords,
  createManualProfile,
  evaluateOfflineSubmission,
  gradeLessonDrills,
  languagePaths,
  resolveIssueRanges,
  serializeCurriculumGuide,
  serializeLesson,
  serializePlacementAssessment,
  serializeProfile,
  serializeStudyNote,
  updateLessonMarkdown,
  updatePlacementFeedbackMarkdown,
  updateProfileMarkdown,
  upsertDailyNoteLanguageLink,
  type CefrBand,
  type DailyCurriculumPlan,
  type ErrorLedgerEntry,
  type LanguageLesson,
  type LanguageProfile,
  type LanguageSettings,
  type LanguageVaultScan,
  type LessonFeedback,
  type PlacementResult,
  type PracticeMode,
  type StudyNoteProposal,
} from '../../lib/language';
import {
  evaluateLanguageLessonAi,
  evaluatePlacementWritingAi,
  generateLanguageCurriculumAi,
  generateStudyNoteAi,
  isLanguageAiConfigured,
  type LanguageAiConfig,
} from '../../lib/language/ai';
import { updateRecallSchedule, type RecallResult } from '../../lib/language/recall';
import { hasActiveNoteDraft, serializeByPath, trackSave } from '../../lib/saving';
import { textIdentity } from '../../lib/text';
import { disambiguateNewNotePath } from './proseSegments';

export interface LanguageConflictState {
  path: string;
  draftText: string;
  lessonSnapshot: LanguageLesson;
  message: string;
}

export interface LanguageAiNotice {
  kind: 'offline' | 'error' | 'cancelled';
  message: string;
  lessonPath?: string;
}

export type LanguageBusyAction =
  | 'saving-reviews'
  | 'saving-draft'
  | 'finishing'
  | 'checking-ai'
  | 'generating-curriculum'
  | 'saving-placement'
  | 'upgrading-placement'
  | 'saving-study-note'
  | 'generating-study-note'
  | 'appending-study-note'
  | 'saving-guide';

export interface UseLanguageActionsOptions {
  vaultRoot: string;
  folder: string;
  date: string;
  dailyNotePath: string;
  dailyNoteTitle: string;
  settings: LanguageSettings;
  aiConfig: LanguageAiConfig;
  filePaths: readonly string[];
  texts: ReadonlyMap<string, string>;
  scan: LanguageVaultScan;
  onNoteSaved: (path: string, text: string) => void;
  onRefreshVault: () => Promise<void>;
  onRecordDailyActivity?: (lessonPath: string, label: string) => Promise<string | undefined>;
}

function cleanErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/^Error:\s*/i, '').trim() || 'Unexpected error.';
}

function isVaultConflictError(error: unknown): boolean {
  const msg = cleanErrorMessage(error).toLowerCase();
  return (
    msg.includes('changed on disk') ||
    msg.includes('already exists') ||
    msg.includes('conflict')
  );
}

function formatConflictRecoveryCopy(lesson: LanguageLesson): string {
  if (lesson.mode === 'grammar' || lesson.mode === 'vocabulary') {
    return lesson.drills
      .map((d) => `${d.index}. ${d.prompt}\nAnswer: ${d.answer}`)
      .join('\n\n');
  }
  return lesson.response;
}

export function useLanguageActions(options: UseLanguageActionsOptions) {
  const {
    vaultRoot,
    folder,
    date,
    dailyNotePath,
    dailyNoteTitle,
    settings,
    aiConfig,
    filePaths,
    texts,
    scan,
    onNoteSaved,
    onRefreshVault,
    onRecordDailyActivity,
  } = options;

  const cleanFolder = cleanLanguageFolder(folder) || 'English';

  const [busyAction, setBusyAction] = useState<LanguageBusyAction | undefined>(undefined);
  const [aiNotice, setAiNotice] = useState<LanguageAiNotice | undefined>(undefined);
  const [conflict, setConflict] = useState<LanguageConflictState | undefined>(undefined);
  const [actionError, setActionError] = useState<string | undefined>(undefined);
  const [aiPlanState, setAiPlanState] = useState<{ date: string; folder: string; plan: DailyCurriculumPlan }>();
  const [lastSavedAssessmentPath, setLastSavedAssessmentPath] = useState<string | undefined>(undefined);

  const current = useRef({
    vaultRoot,
    cleanFolder,
    date,
    dailyNotePath,
    dailyNoteTitle,
    settings,
    aiConfig,
    filePaths,
    texts,
    scan,
    onNoteSaved,
    onRefreshVault,
    onRecordDailyActivity,
  });

  useLayoutEffect(() => {
    current.current = {
      vaultRoot,
      cleanFolder,
      date,
      dailyNotePath,
      dailyNoteTitle,
      settings,
      aiConfig,
      filePaths,
      texts,
      scan,
      onNoteSaved,
      onRefreshVault,
      onRecordDailyActivity,
    };
  }, [
    vaultRoot,
    cleanFolder,
    date,
    dailyNotePath,
    dailyNoteTitle,
    settings,
    aiConfig,
    filePaths,
    texts,
    scan,
    onNoteSaved,
    onRefreshVault,
    onRecordDailyActivity,
  ]);

  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const knownLessonBaselines = useRef<Map<string, string>>(new Map());
  const lastAssessmentPathRef = useRef<string | undefined>(undefined);
  const activeAbort = useRef<AbortController | undefined>(undefined);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      activeAbort.current?.abort();
    };
  }, []);

  // Reset baselines if vaultRoot changes.
  const seenRoot = useRef(vaultRoot);
  useEffect(() => {
    if (seenRoot.current !== vaultRoot) {
      seenRoot.current = vaultRoot;
      knownLessonBaselines.current.clear();
      lastAssessmentPathRef.current = undefined;
      activeAbort.current?.abort();
    }
  }, [vaultRoot]);

  const verifyOpenRoot = useCallback(async (): Promise<string> => {
    const status = await vaultStatus();
    if (
      !vaultRoot ||
      current.current.vaultRoot !== vaultRoot ||
      status.state !== 'open' ||
      status.root !== vaultRoot
    ) {
      throw new Error('The open vault changed. Reopen Language before saving.');
    }
    return vaultRoot;
  }, [vaultRoot]);

  const serializeWrite = useCallback(<T,>(targetPath: string, operation: () => Promise<T>): Promise<T> => {
    const run = queue.current.then(operation, operation);
    queue.current = run.then(
      () => undefined,
      () => undefined,
    );
    void trackSave(
      run.then(
        () => undefined,
        () => targetPath,
      ),
      'note',
      targetPath,
    );
    return run;
  }, []);

  // A review changes existing scheduling cells only. A stale round cannot write
  // through a vault, profile or date change, even if its dialog is still mounted.
  const saveReviewDates = useCallback(async (profilePath: string, results: readonly RecallResult[]) => {
    setBusyAction('saving-reviews');
    try {
      await serializeWrite(profilePath, () => serializeByPath(vaultRoot, profilePath, async () => {
        const openRoot = await verifyOpenRoot();
        const state = current.current;
        if (!state.settings.languages.english || state.date !== date || state.cleanFolder !== cleanFolder ||
            state.scan.profile?.path !== profilePath ||
            textIdentity(profilePath) !== textIdentity(languagePaths(cleanFolder).profile)) {
          throw new Error('The active practice profile changed. Open the latest profile and try again.');
        }
        const source = await readNote(profilePath, openRoot);
        if (hasActiveNoteDraft(profilePath)) throw new Error('Finish editing the profile before updating it.');
        const next = updateRecallSchedule(source, results, date);
        if (next !== source) await writeNoteScoped(openRoot, profilePath, next, source);
        if (current.current.vaultRoot === openRoot) state.onNoteSaved(profilePath, next);
      }));
    } finally {
      if (mounted.current) setBusyAction(undefined);
    }
  }, [cleanFolder, date, vaultRoot, serializeWrite, verifyOpenRoot]);

  const registerLessonBaseline = useCallback(
    (path: string, baselineText: string | undefined, onlyIfUnset = false) => {
      if (baselineText === undefined) return;
      if (onlyIfUnset && knownLessonBaselines.current.has(path)) return;
      knownLessonBaselines.current.set(path, baselineText);
    },
    [],
  );

  /**
   * Conditionally writes a lesson note to `<folder>/Lessons/...` using `createNote` when new
   * or `writeNoteScoped` ONLY when a baseline was explicitly registered for this session's
   * adopted/created lesson. Never falls back to `state.texts`, so an unexpected path collision
   * hits `createNote` -> conflict recovery banner instead of overwriting an existing note.
   */
  const writeLessonToDisk = useCallback(
    async (lesson: LanguageLesson, openRoot: string): Promise<string> => {
      const state = current.current;
      const existingBaseline = knownLessonBaselines.current.get(lesson.path);

      if (existingBaseline !== undefined) {
        const nextMarkdown = updateLessonMarkdown(existingBaseline, lesson, state.cleanFolder);
        if (nextMarkdown !== existingBaseline) {
          await writeNoteScoped(openRoot, lesson.path, nextMarkdown, existingBaseline);
        }
        knownLessonBaselines.current.set(lesson.path, nextMarkdown);
        if (current.current.vaultRoot === vaultRoot) {
          state.onNoteSaved(lesson.path, nextMarkdown);
        }
        return nextMarkdown;
      }

      const initialMarkdown = serializeLesson(lesson, state.cleanFolder);
      await createNote(lesson.path, initialMarkdown, openRoot);
      knownLessonBaselines.current.set(lesson.path, initialMarkdown);
      if (current.current.vaultRoot === vaultRoot) {
        state.onNoteSaved(lesson.path, initialMarkdown);
      }
      return initialMarkdown;
    },
    [vaultRoot],
  );

  // A file that appeared after the scan is a collision. Never adopt it as an
  // existing profile or use a freshly read body as the baseline for stale data.
  const saveProfile = useCallback(async (openRoot: string, snapshot: typeof current.current, nextProfile: LanguageProfile) => {
    const path = snapshot.scan.profile?.path ?? languagePaths(snapshot.cleanFolder).profile;
    const baseline = snapshot.texts.get(path);
    await serializeByPath(openRoot, path, async () => {
      if (hasActiveNoteDraft(path)) throw new Error('Finish editing the profile before updating it.');
      if (snapshot.scan.profile && baseline === undefined) throw new Error('The practice profile is unavailable.');
      if (!snapshot.scan.profile && (baseline !== undefined || snapshot.filePaths.some((p) => textIdentity(p) === textIdentity(path)))) {
        throw new Error('A note already exists at the profile path. Choose another Language folder.');
      }
      const next = baseline === undefined
        ? serializeProfile(nextProfile, snapshot.cleanFolder)
        : updateProfileMarkdown(baseline, nextProfile, snapshot.cleanFolder);
      if (baseline === undefined) await createNote(path, next, openRoot);
      else if (next !== baseline) await writeNoteScoped(openRoot, path, next, baseline);
      if (current.current.vaultRoot === openRoot) snapshot.onNoteSaved(path, next);
    });
  }, []);

  const linkDailyNoteActivity = useCallback(
    async (openRoot: string, lessonPath: string, lessonTitle: string): Promise<void> => {
      const state = current.current;
      if (state.onRecordDailyActivity) {
        await state.onRecordDailyActivity(lessonPath, lessonTitle).catch(() => undefined);
        return;
      }
      if (!state.dailyNotePath) return;
      const dailyKnown =
        state.texts.has(state.dailyNotePath) ||
        state.filePaths.some((p) => p.toLowerCase() === state.dailyNotePath.toLowerCase());
      if (!dailyKnown) return;
      try {
        const dailySource =
          (await readNote(state.dailyNotePath, openRoot).catch(() => undefined)) ??
          state.texts.get(state.dailyNotePath);
        if (dailySource === undefined) return;
        const nextDaily = upsertDailyNoteLanguageLink(dailySource, lessonPath, lessonTitle);
        if (nextDaily !== dailySource) {
          await writeNoteScoped(openRoot, state.dailyNotePath, nextDaily, dailySource);
          if (current.current.vaultRoot === vaultRoot) {
            state.onNoteSaved(state.dailyNotePath, nextDaily);
          }
        }
      } catch {
        // Non-fatal: the lesson file itself is already safely saved.
      }
    },
    [vaultRoot],
  );

  const saveLessonDraft = useCallback(
    async (lessonDraft: LanguageLesson): Promise<{ ok: boolean; lesson: LanguageLesson }> => {
      setActionError(undefined);
      setConflict(undefined);
      setBusyAction('saving-draft');
      const normalized: LanguageLesson = {
        ...lessonDraft,
        wordCount:
          lessonDraft.mode === 'grammar' || lessonDraft.mode === 'vocabulary'
            ? lessonDraft.drills.reduce((sum, d) => sum + countWords(d.answer), 0)
            : countWords(lessonDraft.response),
      };

      try {
        await serializeWrite(normalized.path, async () => {
          const openRoot = await verifyOpenRoot();
          await writeLessonToDisk(normalized, openRoot);
        });
        return { ok: true, lesson: normalized };
      } catch (error) {
        const msg = cleanErrorMessage(error);
        if (isVaultConflictError(error)) {
          setConflict({
            path: normalized.path,
            draftText: formatConflictRecoveryCopy(normalized),
            lessonSnapshot: normalized,
            message: `This note changed on disk while you were writing (${msg}). Your draft is preserved below.`,
          });
        } else {
          setActionError(msg);
        }
        return { ok: false, lesson: normalized };
      } finally {
        if (mounted.current) setBusyAction(undefined);
      }
    },
    [serializeWrite, verifyOpenRoot, writeLessonToDisk],
  );

  const recoverConflictAsCopy = useCallback(
    async (lessonSnapshot: LanguageLesson): Promise<{ ok: boolean; lesson: LanguageLesson }> => {
      setActionError(undefined);
      setBusyAction('saving-draft');
      const state = current.current;
      const paths = languagePaths(state.cleanFolder);
      const lowerSet = new Set(state.filePaths.map((p) => p.toLowerCase()));

      let suffix = 1;
      let candidateTopic = `${lessonSnapshot.topic} (Recovered)`;
      let candidatePath = paths.lesson(lessonSnapshot.date, lessonSnapshot.mode, candidateTopic);
      while (lowerSet.has(candidatePath.toLowerCase()) && suffix < 50) {
        suffix += 1;
        candidateTopic = `${lessonSnapshot.topic} (Recovered ${suffix})`;
        candidatePath = paths.lesson(lessonSnapshot.date, lessonSnapshot.mode, candidateTopic);
      }

      const recoveredLesson: LanguageLesson = {
        ...lessonSnapshot,
        topic: candidateTopic,
        path: candidatePath,
      };

      try {
        await serializeWrite(recoveredLesson.path, async () => {
          const openRoot = await verifyOpenRoot();
          const markdown = serializeLesson(recoveredLesson, state.cleanFolder);
          await createNote(recoveredLesson.path, markdown, openRoot);
          knownLessonBaselines.current.set(recoveredLesson.path, markdown);
          if (current.current.vaultRoot === vaultRoot) {
            state.onNoteSaved(recoveredLesson.path, markdown);
          }
        });
        if (mounted.current) setConflict(undefined);
        return { ok: true, lesson: recoveredLesson };
      } catch (error) {
        if (mounted.current) setActionError(cleanErrorMessage(error));
        return { ok: false, lesson: lessonSnapshot };
      } finally {
        if (mounted.current) setBusyAction(undefined);
      }
    },
    [serializeWrite, verifyOpenRoot, vaultRoot],
  );

  const cancelAiRequest = useCallback(() => {
    activeAbort.current?.abort();
    activeAbort.current = undefined;
  }, []);

  /**
   * Save-First Finish & Check:
   * 1. Always writes the learner's Markdown note (`<folder>/Lessons/...`) and Daily Note
   *    `**Language:** [[...]]` activity link to disk FIRST.
   * 2. Only after the disk save succeeds, invokes `evaluateLanguageLessonAi` (or falls back
   *    cleanly to `evaluateOfflineSubmission` with a retry/settings notice).
   * 3. Never creates or modifies any file in `<folder>/Study Notes/` automatically.
   */
  const finishAndCheckLesson = useCallback(
    async (
      lessonDraft: LanguageLesson,
      checkOptions: { runCheck?: boolean; forceAiRetry?: boolean } = {},
    ): Promise<{ ok: boolean; lesson: LanguageLesson }> => {
      setActionError(undefined);
      setConflict(undefined);
      setAiNotice(undefined);

      const state = current.current;
      const shouldCheck = checkOptions.runCheck ?? state.settings.autoCheckOnFinish;
      const isDrillMode = lessonDraft.mode === 'grammar' || lessonDraft.mode === 'vocabulary';
      if (isDrillMode ? !lessonDraft.drills.some((d) => d.answer.trim()) : !lessonDraft.response.trim()) {
        setActionError('Add an answer before finishing this lesson.');
        return { ok: false, lesson: lessonDraft };
      }
      const previous = state.scan.lessons.find((item) => item.path === lessonDraft.path);
      const isRecheck = previous?.status === 'reviewed';
      const changedProse = !isDrillMode && previous && previous.response !== lessonDraft.response;

      const preSaveLesson: LanguageLesson = isDrillMode
        ? (() => {
            const graded = gradeLessonDrills(lessonDraft, state.scan.studyNotes).lesson;
            return {
              ...graded,
              wordCount: graded.drills.reduce((sum, d) => sum + countWords(d.answer), 0),
            };
          })()
        : {
            ...lessonDraft,
            ...(changedProse ? { feedback: undefined, score: undefined, errorsFound: undefined } : {}),
            status: isRecheck && !changedProse ? 'reviewed' : 'completed',
            wordCount: countWords(lessonDraft.response),
          };

      setBusyAction('finishing');

      // STEP 1: Save-First Guarantee — persist lesson note & Daily Note link before any AI call.
      try {
        await serializeWrite(preSaveLesson.path, async () => {
          const openRoot = await verifyOpenRoot();
          await writeLessonToDisk(preSaveLesson, openRoot);
          await linkDailyNoteActivity(openRoot, preSaveLesson.path, preSaveLesson.title);
        });
      } catch (error) {
        if (mounted.current) {
          const msg = cleanErrorMessage(error);
          if (isVaultConflictError(error)) {
            setConflict({
              path: lessonDraft.path,
              draftText: formatConflictRecoveryCopy(lessonDraft),
              lessonSnapshot: lessonDraft,
              message: `This note changed on disk while you were writing (${msg}). Your unsaved response is preserved below.`,
            });
          } else {
            setActionError(msg);
          }
          setBusyAction(undefined);
        }
        return { ok: false, lesson: lessonDraft };
      }

      if (!shouldCheck && !checkOptions.forceAiRetry) {
        if (isDrillMode && preSaveLesson.feedback && state.scan.profile && !isRecheck) {
          const updated = applyFeedbackToProfile(state.scan.profile, preSaveLesson, preSaveLesson.feedback, state.scan.studyNotes);
          try {
            await serializeWrite(languagePaths(state.cleanFolder).profile, async () => {
              await saveProfile(await verifyOpenRoot(), state, updated);
            });
          } catch (error) {
            if (mounted.current) setActionError('Lesson saved. Couldn’t update your profile. ' + cleanErrorMessage(error));
          }
        }
        if (mounted.current) setBusyAction(undefined);
        return { ok: true, lesson: preSaveLesson };
      }

      // STEP 2: Check AI availability and evaluate (with graceful offline fallback).
      let aiReady = false;
      const latestAiConfig = current.current.aiConfig;
      if (latestAiConfig.enabled) {
        try {
          aiReady = await isLanguageAiConfigured(latestAiConfig);
        } catch {
          aiReady = false;
        }
      }

      const persistFeedbackAndProfile = async (feedback: LessonFeedback): Promise<LanguageLesson> => {
        const liveScan = current.current.scan;
        const resolvedIssues =
          preSaveLesson.mode === 'writing' || preSaveLesson.mode === 'speaking'
            ? resolveIssueRanges(preSaveLesson.response, feedback.issues, liveScan.studyNotes)
            : resolveIssueRanges('', feedback.issues, liveScan.studyNotes);

        const resolvedFeedback: LessonFeedback = {
          ...feedback,
          issues: resolvedIssues,
        };

        const reviewedLesson: LanguageLesson = {
          ...preSaveLesson,
          status: 'reviewed',
          score: Math.round(resolvedFeedback.score),
          errorsFound: resolvedFeedback.issues.filter((i) => i.category !== 'strength').length,
          feedback: resolvedFeedback,
        };

        let feedbackSaved = false;
        try {
          await serializeWrite(reviewedLesson.path, async () => {
            const openRoot = await verifyOpenRoot();
            await writeLessonToDisk(reviewedLesson, openRoot);
            feedbackSaved = true;
            if (state.scan.profile && !isRecheck) {
              const next = applyFeedbackToProfile(state.scan.profile, reviewedLesson, resolvedFeedback, state.scan.studyNotes);
              await saveProfile(openRoot, state, next);
            }
          });
        } catch (error) {
          // A storage error is not an AI failure. Keep the checked response on
          // screen and never issue a second write with different feedback.
          const message = feedbackSaved ? 'Lesson saved. Couldn’t update your profile. '
            : 'Response saved. Your feedback is visible here but could not be saved. ';
          if (mounted.current) setActionError(message + cleanErrorMessage(error));
        }

        return reviewedLesson;
      };

      if (aiReady) {
        const abort = new AbortController();
        activeAbort.current = abort;
        if (mounted.current) setBusyAction('checking-ai');

        try {
          const aiFeedback = await evaluateLanguageLessonAi({
            config: latestAiConfig,
            lesson: preSaveLesson,
            profile: current.current.scan.profile ?? null,
            studyNotes: current.current.scan.studyNotes,
            folder: current.current.cleanFolder,
            signal: abort.signal,
          });

          const reviewed = await persistFeedbackAndProfile({
            ...aiFeedback,
            source: aiFeedback.source ?? 'ai',
          });
          return { ok: true, lesson: reviewed };
        } catch (aiError) {
          if (abort.signal.aborted) {
            if (mounted.current) {
              setAiNotice({
                kind: 'cancelled',
                message: 'AI check cancelled. Your lesson is saved to your vault.',
                lessonPath: preSaveLesson.path,
              });
            }
            return { ok: true, lesson: preSaveLesson };
          }

          // Graceful fallback: keep saved lesson intact and attach deterministic offline check.
          const fallbackFeedback =
            preSaveLesson.feedback ??
            evaluateOfflineSubmission(preSaveLesson, current.current.scan.studyNotes);
          const fallbackLesson = await persistFeedbackAndProfile(fallbackFeedback);
          if (mounted.current) {
            setAiNotice({
              kind: 'error',
              message: `Lesson saved safely to vault. AI check was unavailable (${cleanErrorMessage(aiError)}) — showing offline pattern check.`,
              lessonPath: preSaveLesson.path,
            });
          }
          return { ok: true, lesson: fallbackLesson };
        } finally {
          if (activeAbort.current === abort) {
            activeAbort.current = undefined;
          }
          if (mounted.current) setBusyAction(undefined);
        }
      }

      // Offline / unconnected AI path: deterministic evaluation + calm banner.
      try {
        const offlineFeedback =
          preSaveLesson.feedback ??
          evaluateOfflineSubmission(preSaveLesson, current.current.scan.studyNotes);
        const reviewedOffline = await persistFeedbackAndProfile(offlineFeedback);
        if (mounted.current && !isDrillMode) {
          setAiNotice({
            kind: 'offline',
            message:
              'Offline check covers a few common patterns. Connect AI in Language settings for a wider review.',
            lessonPath: preSaveLesson.path,
          });
        } else if (mounted.current && checkOptions.forceAiRetry) {
          setAiNotice({
            kind: 'offline',
            message: 'Language review is not connected yet. Connect AI in Language settings to run AI review.',
            lessonPath: preSaveLesson.path,
          });
        }
        return { ok: true, lesson: reviewedOffline };
      } finally {
        if (mounted.current) setBusyAction(undefined);
      }
    },
    [
      serializeWrite,
      verifyOpenRoot,
      writeLessonToDisk,
      linkDailyNoteActivity,
      saveProfile,
    ],
  );

  const savePlacementBaseline = useCallback(
    async (placement: PlacementResult): Promise<boolean> => {
      setActionError(undefined);
      setBusyAction('saving-placement');
      const state = current.current;
      const paths = languagePaths(state.cleanFolder);

      // Preserve existing lessonsCompleted & fourStrands if retaking a check-in, and never
      // overwrite an existing placement or check-in note on disk.
      const existingProfile = state.scan.profile;
      const kind: 'placement' | 'check-in' = existingProfile ? 'check-in' : 'placement';
      const assessmentPath = disambiguateNewNotePath(
        paths.assessment(placement.date, kind),
        state.filePaths,
        state.texts,
      );
      const profileToSave: LanguageProfile = existingProfile
        ? {
            ...placement.profile,
            // A check-in only tests a subset of skills. Keep unrelated schedules.
            ledger: [
              ...existingProfile.ledger.filter((old) =>
                !placement.profile.ledger.some((fresh) => textIdentity(fresh.concept) === textIdentity(old.concept))),
              ...placement.profile.ledger,
            ],
            lessonsCompleted: existingProfile.lessonsCompleted,
            fourStrands: existingProfile.fourStrands,
            ...(existingProfile.lastPractice ? { lastPractice: existingProfile.lastPractice } : {}),
          }
        : placement.profile;

      try {
        await serializeWrite(paths.profile, async () => {
          const openRoot = await verifyOpenRoot();
          const rawAssessment = serializePlacementAssessment(placement, state.cleanFolder);
          const assessmentMarkdown =
            kind === 'check-in'
              ? rawAssessment.replace(/\nkind: placement\n/, '\nkind: check-in\n')
              : rawAssessment;
          await createNote(assessmentPath, assessmentMarkdown, openRoot);
          lastAssessmentPathRef.current = assessmentPath;
          if (current.current.vaultRoot === vaultRoot) {
            state.onNoteSaved(assessmentPath, assessmentMarkdown);
          }

          await saveProfile(openRoot, state, profileToSave);
        });
        if (mounted.current) {
          setLastSavedAssessmentPath(assessmentPath);
        }
        return true;
      } catch (error) {
        if (mounted.current) setActionError(cleanErrorMessage(error));
        return false;
      } finally {
        if (mounted.current) setBusyAction(undefined);
      }
    },
    [serializeWrite, verifyOpenRoot, saveProfile, vaultRoot],
  );

  const upgradePlacementWithAi = useCallback(
    async (placement: PlacementResult): Promise<PlacementResult | undefined> => {
      setActionError(undefined);
      const state = current.current;
      const aiReady = state.aiConfig.enabled
        ? await isLanguageAiConfigured(state.aiConfig).catch(() => false)
        : false;
      if (!aiReady) {
        setActionError('Connect AI in Language settings to run qualitative AI writing analysis.');
        return undefined;
      }

      const abort = new AbortController();
      activeAbort.current = abort;
      setBusyAction('upgrading-placement');

      try {
        const rawFeedback = await evaluatePlacementWritingAi({
          config: state.aiConfig,
          placement,
          studyNotes: state.scan.studyNotes,
          folder: state.cleanFolder,
          signal: abort.signal,
        });

        const resolvedFeedback: LessonFeedback = {
          ...rawFeedback,
          source: 'ai',
          issues: resolveIssueRanges(
            placement.writingResponse,
            rawFeedback.issues,
            current.current.scan.studyNotes,
          ),
        };

        const writingScore = {
          level: resolvedFeedback.cefrEstimate,
          index: Math.round(resolvedFeedback.score),
        };
        const blendedIndex = Math.round(placement.overall.index * 0.7 + writingScore.index * 0.3);

        // Merge any AI-detected writing issues into the seeded Error Ledger (zero Study Notes auto-created!).
        const ledgerMap = new Map<string, ErrorLedgerEntry>();
        for (const item of state.scan.profile?.ledger ?? placement.profile.ledger) {
          ledgerMap.set(textIdentity(item.concept), { ...item });
        }
        for (const issue of resolvedFeedback.issues) {
          if (issue.category === 'strength') continue;
          const concept = (issue.suggestedStudyNoteTitle ?? issue.concept).trim();
          const key = textIdentity(concept);
          if (!key) continue;
          const existing = ledgerMap.get(key);
          if (existing) {
            existing.count += 1;
          } else {
            ledgerMap.set(key, {
              concept,
              category:
                issue.category === 'collocation'
                  ? 'Collocation'
                  : issue.category === 'lexis'
                    ? 'Lexis'
                    : issue.category === 'register'
                      ? 'Register'
                      : 'Grammar',
              band: issue.band ?? writingScore.level,
              stage: 1,
              count: 1,
              lastSeen: placement.date,
              nextDue: placement.date,
            });
          }
        }

        const mergedLedger = [...ledgerMap.values()];
        const existingProfile = current.current.scan.profile;
        const upgradedProfile: LanguageProfile = {
          ...(existingProfile ?? placement.profile),
          overall: { level: placement.overall.level, index: blendedIndex },
          writing: writingScore,
          ledger: mergedLedger,
        };

        const upgradedResult: PlacementResult = {
          ...placement,
          evaluation: 'ai-enhanced',
          overall: upgradedProfile.overall,
          writing: writingScore,
          writingFeedback: resolvedFeedback,
          seededLedger: mergedLedger,
          profile: upgradedProfile,
        };

        const paths = languagePaths(current.current.cleanFolder);
        const assessmentPath =
          lastAssessmentPathRef.current ?? paths.placement(placement.date);

        await serializeWrite(assessmentPath, async () => {
          const openRoot = await verifyOpenRoot();
          const existingAssessment = await readNote(assessmentPath, openRoot);
          const updatedAssessment = updatePlacementFeedbackMarkdown(
            existingAssessment,
            resolvedFeedback,
            {
              overall: upgradedProfile.overall,
              writingLevel: writingScore.level,
              evaluation: 'ai-enhanced',
            },
          );
          if (updatedAssessment !== existingAssessment) {
            await writeNoteScoped(
              openRoot,
              assessmentPath,
              updatedAssessment,
              existingAssessment,
            );
            if (current.current.vaultRoot === vaultRoot) {
              current.current.onNoteSaved(assessmentPath, updatedAssessment);
            }
          }
          await saveProfile(openRoot, state, upgradedProfile);
        });

        return upgradedResult;
      } catch (error) {
        if (!abort.signal.aborted && mounted.current) {
          setActionError(cleanErrorMessage(error));
        }
        return undefined;
      } finally {
        if (activeAbort.current === abort) activeAbort.current = undefined;
        if (mounted.current) setBusyAction(undefined);
      }
    },
    [serializeWrite, verifyOpenRoot, saveProfile, vaultRoot],
  );

  const saveManualLevel = useCallback(
    async (band: CefrBand): Promise<boolean> => {
      setActionError(undefined);
      setBusyAction('saving-placement');
      const state = current.current;
      const paths = languagePaths(state.cleanFolder);
      const manualProfile = createManualProfile(band, state.date, state.settings.dailyGoalMinutes);

      try {
        await serializeWrite(paths.profile, async () => {
          const openRoot = await verifyOpenRoot();
          await saveProfile(openRoot, state, manualProfile);
        });
        return true;
      } catch (error) {
        if (mounted.current) setActionError(cleanErrorMessage(error));
        return false;
      } finally {
        if (mounted.current) setBusyAction(undefined);
      }
    },
    [serializeWrite, verifyOpenRoot, saveProfile],
  );

  /**
   * Conscious Study Note creation: ONLY called when the user explicitly clicks
   * "Save Study Note" in `StudyNoteSheet`. Uses `createNote` so an existing file is
   * never overwritten.
   */
  const saveStudyNote = useCallback(
    async (proposal: StudyNoteProposal): Promise<{ ok: boolean; path?: string; error?: string }> => {
      setActionError(undefined);
      setBusyAction('saving-study-note');
      const state = current.current;
      const paths = languagePaths(state.cleanFolder);
      const notePath = paths.studyNote(proposal.title);
      const markdown = serializeStudyNote(proposal, {
        folder: state.cleanFolder,
        date: state.date,
      });

      try {
        await serializeWrite(notePath, async () => {
          const openRoot = await verifyOpenRoot();
          await createNote(notePath, markdown, openRoot);
          if (current.current.vaultRoot === vaultRoot) {
            state.onNoteSaved(notePath, markdown);
          }

          // Link matching ledger entry in Profile.md if present.
          const liveProfile = state.scan.profile;
          if (liveProfile) {
            const targetKey = textIdentity(proposal.title);
            const hasMatchingEntry = liveProfile.ledger.some(
              (entry) => textIdentity(entry.concept) === targetKey && !entry.studyNotePath,
            );
            if (hasMatchingEntry) {
              const updatedProfile: LanguageProfile = {
                ...liveProfile,
                ledger: liveProfile.ledger.map((entry) =>
                  textIdentity(entry.concept) === targetKey
                    ? { ...entry, studyNotePath: notePath, studyNoteTitle: proposal.title.trim() }
                    : entry,
                ),
              };
              try {
                await saveProfile(openRoot, state, updatedProfile);
              } catch (error) {
                if (mounted.current) setActionError('Study note saved. Couldn’t update your profile. ' + cleanErrorMessage(error));
              }
            }
          }

        });
        return { ok: true, path: notePath };
      } catch (error) {
        const msg = cleanErrorMessage(error);
        return { ok: false, error: msg };
      } finally {
        if (mounted.current) setBusyAction(undefined);
      }
    },
    [serializeWrite, verifyOpenRoot, saveProfile, vaultRoot],
  );

  /**
   * Conscious Study Note update: ONLY called when the user explicitly clicks
   * "+ Add today's sentence to note" on a feedback card linked to an existing Study Note.
   */
  const appendSentenceToStudyNote = useCallback(
    async (studyNotePath: string, original: string, revised: string): Promise<boolean> => {
      setActionError(undefined);
      setBusyAction('appending-study-note');
      try {
        await serializeWrite(studyNotePath, async () => {
          const openRoot = await verifyOpenRoot();
          const source = await readNote(studyNotePath, openRoot);
          const next = appendExampleToStudyNote(source, original, revised);
          if (next !== source) {
            await writeNoteScoped(openRoot, studyNotePath, next, source);
            if (current.current.vaultRoot === vaultRoot) {
              current.current.onNoteSaved(studyNotePath, next);
            }
          }
        });
        return true;
      } catch (error) {
        if (mounted.current) setActionError(cleanErrorMessage(error));
        return false;
      } finally {
        if (mounted.current) setBusyAction(undefined);
      }
    },
    [serializeWrite, verifyOpenRoot, vaultRoot],
  );

  /**
   * Explicit user-triggered creation of `<folder>/Curriculum Guide.md`.
   */
  const createCurriculumGuide = useCallback(async (): Promise<string | undefined> => {
    setActionError(undefined);
    setBusyAction('saving-guide');
    const state = current.current;
    const paths = languagePaths(state.cleanFolder);
    const guidePath = paths.curriculumGuide;
    const markdown = serializeCurriculumGuide({
      folder: state.cleanFolder,
      ...(state.scan.profile ? { profile: state.scan.profile } : {}),
      studyNotes: state.scan.studyNotes,
    });

    try {
      await serializeWrite(guidePath, async () => {
        const openRoot = await verifyOpenRoot();
        await createNote(guidePath, markdown, openRoot);
        if (current.current.vaultRoot === vaultRoot) {
          state.onNoteSaved(guidePath, markdown);
        }
      });
      return guidePath;
    } catch (error) {
      if (mounted.current) setActionError(cleanErrorMessage(error));
      return undefined;
    } finally {
      if (mounted.current) setBusyAction(undefined);
    }
  }, [serializeWrite, verifyOpenRoot, vaultRoot]);

  const requestAiCurriculum = useCallback(
    async (request: {
      requestedMode?: PracticeMode;
      customTopic?: string;
    } = {}): Promise<{ plan?: DailyCurriculumPlan; customLesson?: LanguageLesson; usedAi: boolean }> => {
      setActionError(undefined);
      const state = current.current;
      const profile = state.scan.profile;
      if (!profile) return { usedAi: false };

      const aiReady = state.aiConfig.enabled
        ? await isLanguageAiConfigured(state.aiConfig).catch(() => false)
        : false;
      if (!aiReady) {
        return { usedAi: false };
      }

      const abort = new AbortController();
      activeAbort.current = abort;
      setBusyAction('generating-curriculum');

      try {
        const generated = await generateLanguageCurriculumAi({
          config: state.aiConfig,
          profile,
          recentLessons: state.scan.lessons.slice(0, 10),
          studyNotes: state.scan.studyNotes,
          date: state.date,
          folder: state.cleanFolder,
          ...(state.dailyNoteTitle ? { dailyNoteName: state.dailyNoteTitle } : {}),
          ...(request.requestedMode ? { requestedMode: request.requestedMode } : {}),
          ...(request.customTopic ? { customTopic: request.customTopic } : {}),
          signal: abort.signal,
        });
        if (mounted.current) {
          setAiPlanState({
            date: state.date,
            folder: state.cleanFolder,
            plan: generated.plan,
          });
        }
        return {
          plan: generated.plan,
          ...(generated.customLesson ? { customLesson: generated.customLesson } : {}),
          usedAi: true,
        };
      } catch (error) {
        if (!abort.signal.aborted && mounted.current) {
          setAiNotice({
            kind: 'error',
            message: `Using built-in curriculum (${cleanErrorMessage(error)}).`,
          });
        }
        return { usedAi: false };
      } finally {
        if (activeAbort.current === abort) activeAbort.current = undefined;
        if (mounted.current) setBusyAction(undefined);
      }
    },
    [],
  );

  const generateStudyNoteDraft = useCallback(
    async (draft: StudyNoteProposal): Promise<StudyNoteProposal> => {
      const state = current.current;
      const abort = new AbortController();
      activeAbort.current = abort;
      setBusyAction('generating-study-note');
      try {
        return await generateStudyNoteAi({
          config: state.aiConfig,
          concept: draft.title,
          category: draft.category,
          cefr: draft.cefr,
          ...(draft.learnerOriginal ? { learnerOriginal: draft.learnerOriginal } : {}),
          ...(draft.learnerRevised ? { learnerRevised: draft.learnerRevised } : {}),
          contextExplanation: draft.corePrinciple,
          ...(draft.sourceLessonPath ? { sourceLessonPath: draft.sourceLessonPath } : {}),
          folder: state.cleanFolder,
          signal: abort.signal,
        });
      } finally {
        if (activeAbort.current === abort) activeAbort.current = undefined;
        if (mounted.current) setBusyAction(undefined);
      }
    },
    [],
  );

  const aiPlanOverride =
    aiPlanState && aiPlanState.date === date && aiPlanState.folder === cleanFolder
      ? aiPlanState.plan
      : undefined;

  return {
    busyAction,
    aiNotice,
    setAiNotice,
    conflict,
    dismissConflict: () => setConflict(undefined),
    recoverConflictAsCopy,
    actionError,
    clearActionError: () => setActionError(undefined),
    aiPlanOverride,
    lastSavedAssessmentPath,
    registerLessonBaseline,
    saveReviewDates,
    saveLessonDraft,
    finishAndCheckLesson,
    cancelAiRequest,
    savePlacementBaseline,
    upgradePlacementWithAi,
    saveManualLevel,
    saveStudyNote,
    generateStudyNoteDraft,
    appendSentenceToStudyNote,
    createCurriculumGuide,
    requestAiCurriculum,
  };
}
