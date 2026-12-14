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
import { trackSave } from '../../lib/saving';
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

function isVaultNotFoundError(error: unknown): boolean {
  const msg = cleanErrorMessage(error).toLowerCase();
  return msg.includes('no such file') || msg.includes('not found');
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
    );
    return run;
  }, []);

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

  /**
   * Creates or conditionally updates a managed metadata note (`Profile.md` or `Placement.md`)
   * using `readNote` + `writeNoteScoped` when present, or `createNote` when new.
   */
  const upsertManagedNote = useCallback(
    async (
      openRoot: string,
      path: string,
      createText: () => string,
      updateText: (existing: string) => string,
    ): Promise<string> => {
      const state = current.current;
      const knownInVault =
        state.texts.has(path) ||
        state.filePaths.some((p) => p.toLowerCase() === path.toLowerCase());

      if (knownInVault) {
        try {
          const diskSource = await readNote(path, openRoot);
          const next = updateText(diskSource);
          if (next !== diskSource) {
            await writeNoteScoped(openRoot, path, next, diskSource);
          }
          if (current.current.vaultRoot === vaultRoot) {
            state.onNoteSaved(path, next);
          }
          return next;
        } catch (error) {
          if (!isVaultNotFoundError(error)) throw error;
        }
      }

      const fresh = createText();
      try {
        await createNote(path, fresh, openRoot);
        if (current.current.vaultRoot === vaultRoot) {
          state.onNoteSaved(path, fresh);
        }
        return fresh;
      } catch (error) {
        if (!isVaultConflictError(error)) throw error;
        // File appeared on disk before scan refreshed: read and conditionally update.
        const diskSource = await readNote(path, openRoot);
        const next = updateText(diskSource);
        if (next !== diskSource) {
          await writeNoteScoped(openRoot, path, next, diskSource);
        }
        if (current.current.vaultRoot === vaultRoot) {
          state.onNoteSaved(path, next);
        }
        return next;
      }
    },
    [vaultRoot],
  );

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
          if (current.current.vaultRoot === vaultRoot) {
            await current.current.onRefreshVault();
          }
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
    [serializeWrite, verifyOpenRoot, writeLessonToDisk, vaultRoot],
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
            await state.onRefreshVault();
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
            status: lessonDraft.status === 'reviewed' && checkOptions.forceAiRetry ? 'reviewed' : 'completed',
            wordCount: countWords(lessonDraft.response),
          };

      setBusyAction('finishing');

      // STEP 1: Save-First Guarantee — persist lesson note & Daily Note link before any AI call.
      try {
        await serializeWrite(preSaveLesson.path, async () => {
          const openRoot = await verifyOpenRoot();
          await writeLessonToDisk(preSaveLesson, openRoot);
          await linkDailyNoteActivity(openRoot, preSaveLesson.path, preSaveLesson.title);
          if (current.current.vaultRoot === vaultRoot) {
            await current.current.onRefreshVault();
          }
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
        if (isDrillMode && preSaveLesson.feedback && current.current.scan.profile) {
          const paths = languagePaths(current.current.cleanFolder);
          const updatedProfile = applyFeedbackToProfile(
            current.current.scan.profile,
            preSaveLesson,
            preSaveLesson.feedback,
            current.current.scan.studyNotes,
          );
          await serializeWrite(paths.profile, async () => {
            const openRoot = await verifyOpenRoot();
            await upsertManagedNote(
              openRoot,
              paths.profile,
              () => serializeProfile(updatedProfile, current.current.cleanFolder),
              (existing) => updateProfileMarkdown(existing, updatedProfile, current.current.cleanFolder),
            );
            if (current.current.vaultRoot === vaultRoot) {
              await current.current.onRefreshVault();
            }
          }).catch(() => undefined);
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

        const paths = languagePaths(current.current.cleanFolder);
        await serializeWrite(reviewedLesson.path, async () => {
          const openRoot = await verifyOpenRoot();
          await writeLessonToDisk(reviewedLesson, openRoot);
          if (current.current.scan.profile) {
            const nextProfile = applyFeedbackToProfile(
              current.current.scan.profile,
              reviewedLesson,
              resolvedFeedback,
              current.current.scan.studyNotes,
            );
            await upsertManagedNote(
              openRoot,
              paths.profile,
              () => serializeProfile(nextProfile, current.current.cleanFolder),
              (existing) => updateProfileMarkdown(existing, nextProfile, current.current.cleanFolder),
            );
          }
          if (current.current.vaultRoot === vaultRoot) {
            await current.current.onRefreshVault();
          }
        });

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
          let fallbackLesson: LanguageLesson = {
            ...preSaveLesson,
            status: 'reviewed',
            score: Math.round(fallbackFeedback.score),
            errorsFound: fallbackFeedback.issues.filter((i) => i.category !== 'strength').length,
            feedback: fallbackFeedback,
          };
          try {
            fallbackLesson = await persistFeedbackAndProfile(fallbackFeedback);
          } catch {
            // Keep preSaveLesson safely on disk even if secondary write failed.
          }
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
        let reviewedOffline: LanguageLesson = {
          ...preSaveLesson,
          status: 'reviewed',
          score: Math.round(offlineFeedback.score),
          errorsFound: offlineFeedback.issues.filter((i) => i.category !== 'strength').length,
          feedback: offlineFeedback,
        };
        try {
          reviewedOffline = await persistFeedbackAndProfile(offlineFeedback);
        } catch {
          // Keep preSaveLesson intact on disk.
        }
        if (mounted.current && !isDrillMode) {
          setAiNotice({
            kind: 'offline',
            message:
              'Saved to vault with offline pattern check. Connect AI in Language settings for full inline discourse review.',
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
      upsertManagedNote,
      vaultRoot,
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

          await upsertManagedNote(
            openRoot,
            paths.profile,
            () => serializeProfile(profileToSave, state.cleanFolder),
            (existing) => updateProfileMarkdown(existing, profileToSave, state.cleanFolder),
          );
          if (current.current.vaultRoot === vaultRoot) {
            await current.current.onRefreshVault();
          }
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
    [serializeWrite, verifyOpenRoot, upsertManagedNote, vaultRoot],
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
        for (const item of placement.profile.ledger) {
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
          await upsertManagedNote(
            openRoot,
            paths.profile,
            () => serializeProfile(upgradedProfile, current.current.cleanFolder),
            (existing) => updateProfileMarkdown(existing, upgradedProfile, current.current.cleanFolder),
          );
          if (current.current.vaultRoot === vaultRoot) {
            await current.current.onRefreshVault();
          }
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
    [serializeWrite, verifyOpenRoot, upsertManagedNote, vaultRoot],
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
          await upsertManagedNote(
            openRoot,
            paths.profile,
            () => serializeProfile(manualProfile, state.cleanFolder),
            (existing) => updateProfileMarkdown(existing, manualProfile, state.cleanFolder),
          );
          if (current.current.vaultRoot === vaultRoot) {
            await current.current.onRefreshVault();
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
    [serializeWrite, verifyOpenRoot, upsertManagedNote, vaultRoot],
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
          const liveProfile = current.current.scan.profile;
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
              await upsertManagedNote(
                openRoot,
                paths.profile,
                () => serializeProfile(updatedProfile, current.current.cleanFolder),
                (existing) => updateProfileMarkdown(existing, updatedProfile, current.current.cleanFolder),
              ).catch(() => undefined);
            }
          }

          if (current.current.vaultRoot === vaultRoot) {
            await current.current.onRefreshVault();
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
    [serializeWrite, verifyOpenRoot, upsertManagedNote, vaultRoot],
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
              await current.current.onRefreshVault();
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
          await state.onRefreshVault();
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
