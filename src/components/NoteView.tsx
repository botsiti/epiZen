import { replacement, useNoteImages, type ImageEdit } from './editor/useNoteImages';
import type { InlineRename } from './workspace/useInlineRename';
import type { VaultDelta } from '../lib/vaultDelta';
import { hasPeriodicDashboard } from '../lib/periodic';
import { setMediaLists } from '../lib/mediaProperties';
import { loadScreen } from './workspace/loadScreen';
import { memo, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import * as vaultApi from '../lib/api';
import { readNote, saveExpensePhoto, writeNote, type VaultFile } from '../lib/api';
import type { LinkTarget } from '../lib/completion';
import { parseDay, type DayTask } from '../lib/day';
import { parseTasks, toggleTask } from '../lib/dashboard';
import { addRecord, deleteRecord, updateRecord } from '../lib/cbt';
import { addTask, readTldrSummary, setProperty, setSummary, syncPlanDone } from '../lib/edits';
import { addQuest } from '../lib/quests';
import { readSection, writeSection } from '../lib/sections';
import { recoveryText, writeMonthlySection } from '../lib/monthlyReview';
import type { MonthlyField } from '../lib/monthlyReview';
import { replaceThoughts, splitThoughts } from '../lib/thoughts';
import { addSubtask, confirmedTaskLine, confirmedStepLine, deleteBlock, deleteSubtask, editBlock, editSubtask, editTask, focusIdOf, setMinutes } from '../lib/timeblocks';
import type { FocusHow } from './calendar/FocusMenu';
import type { DeleteDailyTask, TaskChange, TaskChoice } from './calendar/types';
import { formatValue, parseNote, type ParsedNote, type Properties } from '../lib/frontmatter';
import { isMediaNote, logMediaActivity, removeMediaActivity, setMediaMetadataField, type KindSpec } from '../lib/library';
import {
  type HeadingIndex,
  type NoteHeading,
} from '../lib/headingLinks';
import { noteFolder, noteTitle } from '../lib/links';
import { broadcastExternalSync, getLiveEditors } from '../lib/editorRegistry';
import { createBlockPickerSource, createNoteLinkAdapters } from '../lib/noteLinkAdapters';
import { isDiskConflict, serializeByPath, trackSave, whenPathSaved, whenSaved } from '../lib/saving';
import type { EditorPreferences } from '../lib/editorPreferences';
import { NoteViewToggle } from './editor/NoteViewToggle';
import { SynthesisTrigger } from './editor/SynthesisIcon';
import { useExternalPreviewRevision, useNoteEditorSession, type PendingEditorHandoff } from './editor/useNoteEditorSession';
import type { SearchLocation } from '../lib/fileSearch';
import { Editor, type EditorHandle } from './Editor';
import type { OutlineSource } from './workspace/outlineSource';

export type { PendingEditorHandoff };
import { NoteTitle } from './workspace/NoteTitle';
const MediaPage = loadScreen(async () => (await import('./library/MediaPage')).MediaPage);
import { NoteMarkdown, type HeadingJump } from './NoteMarkdown';
import { replaceBaseBlock } from '../lib/bases/document';
const PlainDailyActivity = loadScreen(async () => (await import('./periodic/PlainDailyActivity')).default);
const PeriodicPage = loadScreen(async () => (await import('./periodic/PeriodicPage')).PeriodicPage);
import type { PeriodicActions, PeriodicSpec } from './periodic/types';
import { ErrorBoundary } from './ErrorBoundary';
const LessonNotePage = loadScreen(async () => (await import('./language/LessonNotePage')).LessonNotePage);
const StudyNotePage = loadScreen(async () => (await import('./language/StudyNotePage')).StudyNotePage);
import { isLanguageLessonNote, isLanguageStudyNote } from '../lib/language/detect';
import { upsertDailyNoteLanguageLink } from '../lib/language/dailyLink';
import { editCaptureInNote, removeCaptureFromNote, restoreCaptureInNote } from '../lib/captureEdits';
import type { LanguageAiConfig } from '../lib/language/ai';
import type { LanguageSettings } from '../lib/language/types';

interface NoteProps {
  outline?: OutlineSource;
  editingToolbar?: boolean;
  searchLocation?: SearchLocation;
  editingMode?: EditorPreferences['editingMode'];
  onChangeBase?: (before: string, after: string, occurrence: number) => Promise<void>;
  path: string;
  vaultRoot?: string;
  expenseAttachmentFolder?: string;
  onImageAdded?: (path: string) => void;
  onImageRemoved?: (path: string) => void;
  editImage?: ImageEdit;
  files: VaultFile[];
  /** Per-note heading index for heading wikilink status and autocomplete. */
  headings?: HeadingIndex;
  /** Vault note texts for lazy on-demand block lookup (never eagerly parsed). */
  texts?: ReadonlyMap<string, string>;
  /** Smoothly scroll to a target heading in reading or editing mode. */
  scrollToHeading?: HeadingJump;
  /** A [[link]] was clicked; `newTab` for a ⌘-click or a middle click. */
  onOpenLink: (target: string, fromPath: string, newTab?: boolean) => void;
  /** Opens the right sidebar Relationships / Backlinks / Neighborhood panel. */
  onOpenConnections?: () => void;
  /** Notifies workspace when a closed target note receives a new ^block-id via CAS write. */
  onExternalNoteUpdated?: (path: string, text: string) => void;
  /** Quiet trigger for Inline Synthesis (⇧⌘K). */
  onOpenSynthesis?: () => void;
  synthesisActive?: boolean;
  /** Live CodeMirror editor handle for cursor-aware synthesis insertion. */
  editorRef?: Ref<EditorHandle>;
  /** Pending lossless handoff from a promoted floating hover editor (`⤢`). */
  pendingHandoff?: PendingEditorHandoff;
  /** Clears `pendingHandoff` once consumed by the target editor/view. */
  onConsumeHandoff?: () => void;
}

interface ViewProps extends NoteProps {
  basesEnabled?: boolean;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  onRename?: () => void;
  rename?: InlineRename;
  onRenameInline?: (name: string) => Promise<void>;
  /** A save reached the note. */
  onSaved: (path: string, text: string) => void;
  /** Called once when the editor settles on exit/leave so single heading rewrites can propagate safely. */
  onHeadingSettled?: (path: string, before: readonly NoteHeading[], after: readonly NoteHeading[]) => Promise<void> | void;
  /** A save failed after the editor was closed: the text that didn't reach the note. */
  onUnsaved: (path: string, text: string, message: string) => void;
  /** What `[[` offers in the editor. */
  linkTargets: LinkTarget[];
  /** For a daily, weekly or monthly note: what its page reads from the rest of the vault. */
  periodic?: PeriodicSpec;
  /** For a note in one of the library's folders: its kind. A rated one opens as a media page. */
  genreSuggestions?: string[];
  media?: { spec: KindSpec; onOpenLibrary: () => void; onCoverSaved: (delta?: VaultDelta) => Promise<void> | void };
  onOpenNote: (path: string) => void;
  /** Opens a day, week or month, creating its note from the template if it has none. */
  onOpenPeriod: PeriodicActions['onOpenPeriod'];
  /** The note's text as the app knows it, which the timer, the calendar or a quest may have just written. */
  known?: string;
  onManageHabits?: () => void;
  onMeasureHabit?: PeriodicActions['onMeasureHabit'];
  onHabitToggle?: (date: Date, id: string, expectedDone: boolean) => Promise<void>;
  onQuestToggle: PeriodicActions['onQuestToggle'];
  onQuestProgress: PeriodicActions['onQuestProgress'];
  onQuestChange: PeriodicActions['onQuestChange'];
  /** Starts the timer on a task of today's note. */
  onStartTimer: (choice: TaskChoice, how?: FocusHow) => void;
  /** The app timer's own steps, so a Daily Note task row can pause, resume or finish its running session. */
  focusControls?: { pause: () => void; resume: () => void; stop: () => void };
  /** A task of this note was edited: the timer and the task's plans follow it. */
  onTaskChanged: (change: TaskChange) => void;
  onDeleteDailyTask: DeleteDailyTask;
  onLanguageSaved?: (path: string, text: string) => void;
  onRefreshVault?: () => Promise<void>;
  onOpenSettings?: (section?: string) => void;
  onAddCapture?: (date: Date) => void;
  /** The app's note actions (rename, delete with confirmation, reveal) for notes listed in a day's Activity. */
  onNoteAction?: PeriodicActions['onNoteAction'];
  /** Optional context for rendering `language-study-note` and `language-lesson` notes richly. */
  languageNote?: {
    enabled: boolean;
    settings: LanguageSettings;
    aiConfig: LanguageAiConfig;
    texts: ReadonlyMap<string, string>;
  };
}

/** Loads a note from the vault and shows it, or edits it. */
export const NoteView = memo(function NoteView(props: ViewProps) {
  const { path, files, onOpenLink, editing, onEditingChange, onSaved, onUnsaved, linkTargets, periodic, media, onOpenNote, onOpenPeriod, known, onQuestToggle, onQuestProgress, onQuestChange, onStartTimer, onTaskChanged, vaultRoot, expenseAttachmentFolder, onImageAdded, onManageHabits, onMeasureHabit, onHabitToggle, onLanguageSaved, onRefreshVault, onOpenSettings } = props;
  const { onDeleteDailyTask, onAddCapture, focusControls, onNoteAction, pendingHandoff, onConsumeHandoff } = props;
  const matchingHandoff = pendingHandoff && pendingHandoff.path === path && (pendingHandoff.root ?? '') === (vaultRoot ?? '')
    ? pendingHandoff
    : undefined;
  // Paint immediately from matching handoff or in-memory `known` on tab switch (0ms, zero blank flash)
  // while background `readNote` reconciles any external disk edits back to App state.
  const [note, setNote] = useState<{ path: string; text?: string; error?: string }>(() => ({
    path,
    text: matchingHandoff ? matchingHandoff.draftText : known,
  }));
  // When the app learns a new text for this note (the timer wrote a block into it while it is
  // open), show that one and build the next change on it.
  const [seen, setSeen] = useState(known);
  if (known !== seen) {
    setSeen(known);
    if (known !== undefined && note.path === path && known !== note.text) setNote({ path, text: known });
  }
  const [changeError, setChangeError] = useState<string>();
  const [reviewPath, setReviewPath] = useState<string>();
  const [activityOpenPath, setActivityOpenPath] = useState<string>();
  const monthlyRecovery = useRef<{ path: string; source: string; drafts: Map<MonthlyField, { value: string; expected: string }> } | undefined>(undefined);
  const latest = useRef<string | undefined>(known);
  const knownRef = useRef(known);
  const onSavedRef = useRef(onSaved);
  useEffect(() => {
    latest.current = note.text;
    knownRef.current = known;
    onSavedRef.current = onSaved;
  }, [note.text, known, onSaved]);

  // A periodic page changes its note one change at a time (a tick, a number, a new task), each
  // over the note as it is on disk now, so a change made elsewhere is never written over. `edit`
  // returns the new text, or `undefined` when there is nothing to do. If the note changes on disk
  // between the read and the write, nothing is written: it says so and shows the note as it is.
  // `written` runs once the change is in the note. `settled` runs once either way, with why it
  // wasn't written if it wasn't. `failed` heads the page's warning; with none, the caller says it.
  const change = useCallback(
    (edit: (text: string) => string | undefined, failed: string | undefined, written?: () => void, settled?: (problem?: string) => void, options?: { retryOnConflict?: boolean }) => {
      const job = serializeByPath(vaultRoot, path, async (): Promise<string | undefined> => {
        if (latest.current === undefined) { settled?.('The note is still loading.'); return path; }
        const apply = async (base: string) => {
          const next = edit(base);
          if (next === undefined || next === base) { settled?.(); return undefined; }
          await writeNote(path, next, base, vaultRoot);
          latest.current = next;
          setNote({ path, text: next });
          onSaved(path, next);
          broadcastExternalSync(vaultRoot, path, next, undefined, { previousBaseline: base });
          setChangeError(undefined);
          written?.();
          settled?.();
          return undefined;
        };
        let current: string | undefined;
        try {
          current = await readNote(path, vaultRoot);
          return await apply(current);
        } catch (err) {
          let finalErr: unknown = err;
          if (options?.retryOnConflict && current !== undefined && isDiskConflict(err)) {
            const fresh = await readNote(path, vaultRoot).catch(() => undefined);
            if (fresh !== undefined && fresh !== current) {
              try {
                return await apply(fresh);
              } catch (retryErr) {
                finalErr = retryErr;
              }
            }
          }
          const problem = finalErr instanceof Error ? finalErr.message : String(finalErr);
          settled?.(problem);
          if (failed !== undefined) setChangeError(`${failed}: ${problem}. The note is shown as it is now.`);
          const fresh = await readNote(path, vaultRoot).catch(() => undefined);
          if (typeof fresh === 'string') {
            latest.current = fresh;
            setNote({ path, text: fresh });
            if (knownRef.current !== undefined && fresh !== knownRef.current) onSaved(path, fresh);
            broadcastExternalSync(vaultRoot, path, fresh);
          }
          return path;
        }
      });
      void trackSave(job, 'note', path);
    },
    [path, onSaved, vaultRoot],
  );
  // A line of the note as the page last showed it, to find that task again when writing.
  const seenLine = useCallback((line: number) => (latest.current ?? '').split('\n')[line]?.replace(/\r$/, '') ?? '', []);
  const actions = useMemo(
    (): PeriodicActions => ({
      focusEnabled: periodic?.features?.timer !== false,
      onOpenPeriod,
      onOpenNote,
      onEdit: () => onEditingChange(true),
      rename: props.rename,
      onOpenSynthesis: props.onOpenSynthesis,
      synthesisActive: props.synthesisActive,
      // The task is found again in the text as it is now: the same line, still ticked or not as it was shown.
      onManageHabits,
      onMeasureHabit,
      onToggle: (task) => {
        if (task.habitId && onHabitToggle && periodic) {
          void trackSave(onHabitToggle(periodic.date, task.habitId, task.done).then(() => { setChangeError(undefined); return undefined; }).catch((err: unknown) => { setChangeError(`Habit wasn't changed: ${String(err)}`); return path; }), 'note', path);
          return;
        }
        change((text) => {
          const target = parseTasks(text).find((t) => t.line === task.line && t.done === task.done && t.habit === task.habit && t.text === task.text);
          if (!target) throw new Error('That checkbox changed in the note.');
          const updated = toggleTask(text, target);
          // Plan done follows the ticks: the same write updates the day's `done`.
          return task.habit ? updated : syncPlanDone(updated);
        }, 'Nothing was ticked');
      },
      onSetProperty: (key, value) => new Promise((settled) => change((text) => setProperty(text, key, value), `${key} wasn't set`, undefined, settled)),
      onAddTask: (category, words, minutes, subtasks) =>
        change((text) => syncPlanDone(addTask(text, category, words, minutes, subtasks)), "The task wasn't added"),
      onToggleSubtask: (subtask) => {
        change((text) => {
          const target = parseTasks(text).find((t) => !t.habit && t.line === subtask.line && t.done === subtask.done && t.text === subtask.text);
          if (!target) throw new Error('That step changed in the note.');
          return toggleTask(text, target);
        }, 'Nothing was ticked');
      },
      onAddSubtask: (task, words) => new Promise((settled) => {
        change((text) => addSubtask(text, confirmedTaskLine(text, task), words), undefined, undefined, settled);
      }),
      onEditSubtask: (step, words) => new Promise((settled) => {
        change((text) => editSubtask(text, confirmedStepLine(text, step), words), undefined, undefined, settled);
      }),
      onDeleteSubtask: (step) => new Promise((settled) => {
        change((text) => deleteSubtask(text, confirmedStepLine(text, step)), undefined, undefined, settled);
      }),
      onSetSummary: (summary, expected) => new Promise((settle) => change((text) => {
        if (readTldrSummary(text) !== expected) throw new Error('The daily summary changed on disk.');
        return setSummary(text, summary);
      }, undefined, undefined, settle, { retryOnConflict: true })),
      // A task is found again by its line as the page showed it.
      onSetMinutes: (task, minutes) => {
        const seen = seenLine(task.line);
        change((text) => setMinutes(text, { line: task.line, text: seen }, minutes), "The minutes weren't saved");
      },
      onEditTask: (task, edit) => new Promise<DayTask>((resolve, reject) => {
        let updated = task;
        change((text) => {
          const ref = confirmedTaskLine(text, task);
          const next = editTask(text, ref, edit);
          const saved = parseDay(next).tasks.find((item) => item.line === ref.line);
          if (!saved) throw new Error('The edited task could not be read back.');
          updated = saved;
          return next;
        }, undefined, () => {
          if (periodic) onTaskChanged({
            path, date: periodic.date, focusId: focusIdOf(task.text),
            before: { label: task.label, category: task.category?.name },
            after: { label: updated.label, category: updated.category?.name },
          });
        }, (problem) => problem ? reject(new Error(problem)) : resolve(updated));
      }),
      onEditBlock: (task, block, start, end) => new Promise<DayTask>((resolve, reject) => {
        let updated = task;
        change((text) => {
          const ref = confirmedTaskLine(text, task);
          const next = editBlock(text, ref, block.line, start, end);
          const saved = parseDay(next).tasks.find((item) => item.line === ref.line);
          if (!saved) throw new Error('The edited task could not be read back.');
          updated = saved;
          return next;
        }, undefined, undefined, (problem) => problem ? reject(new Error(problem)) : resolve(updated));
      }),
      onDeleteBlock: (task, block) => new Promise<DayTask>((resolve, reject) => {
        let updated = task;
        change((text) => {
          const ref = confirmedTaskLine(text, task);
          const next = deleteBlock(text, ref, block.line);
          const saved = parseDay(next).tasks.find((item) => item.line === ref.line);
          if (!saved) throw new Error('The edited task could not be read back.');
          updated = saved;
          return next;
        }, undefined, undefined, (problem) => problem ? reject(new Error(problem)) : resolve(updated));
      }),
      onDeleteTask: async (task) => {
        const current = parseTasks(latest.current ?? '').find(({ line }) => line === task.line);
        if (!periodic || current?.text !== task.text || current.done !== task.done) {
          throw new Error('This task changed. Reopen it before deleting.');
        }
        await onDeleteDailyTask({ path, date: periodic.date, ref: { line: task.line, text: seenLine(task.line) } });
      },
      onFocus: (task, how) => onStartTimer({ kind: 'task', ref: { line: task.line, text: seenLine(task.line) }, label: task.label, category: task.category }, how),
      onPauseFocus: focusControls?.pause,
      onResumeFocus: focusControls?.resume,
      onFinishFocus: focusControls?.stop,
      onAddRecord: (input) => {
        const now = new Date();
        const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
        change((text) => addRecord(text, input, time), "The thought record wasn't saved");
      },
      onUpdateRecord: (record, input) => change((text) => updateRecord(text, record, input), "The thought record wasn't changed"),
      onDeleteRecord: (record) => change((text) => deleteRecord(text, record), "The thought record wasn't deleted"),
      onQuestToggle,
      onQuestProgress,
      onQuestChange,
      // A new quest goes into this note: the weekly or monthly note the page is drawn from.
      onAddQuest: (line) => new Promise((settle) => change((text) => addQuest(text, line), "The quest wasn't added", undefined, settle)),
      onSetSection: (heading, value, expected) => new Promise((settle) => change((text) => {
        if (readSection(text, heading) !== expected) throw new Error(`${heading} changed on disk. Your draft is still available.`);
        return writeSection(text, heading, value);
      }, undefined, undefined, settle, { retryOnConflict: true })),
      onRecoverWeek: (heading, draft, problem) => onUnsaved(path, `#### ${heading}\n${draft}`, problem),
      onSetMonthlySection: (field, value, expected) => new Promise((settle) => change((text) => writeMonthlySection(text, field, value, expected), undefined, undefined, settle, { retryOnConflict: true })),
      onRecoverMonthlySection: (field, value, source, expected, problem) => {
        if (!monthlyRecovery.current || monthlyRecovery.current.path !== path) monthlyRecovery.current = { path, source, drafts: new Map() };
        monthlyRecovery.current.drafts.set(field, { value, expected });
        let combined = monthlyRecovery.current.source;
        for (const [name, draft] of monthlyRecovery.current.drafts) combined = recoveryText(combined, name, draft.value, draft.expected);
        onUnsaved(path, combined, problem);
      },
      onImportExpensePhoto: async (bytes) => {
        if (!vaultRoot) throw new Error('The open vault is unavailable.');
        const saved = await saveExpensePhoto(vaultRoot, path, bytes, expenseAttachmentFolder);
        onImageAdded?.(saved);
        return saved;
      },
      onRecordLanguageActivity: (lessonPath, label) =>
        new Promise((settle) =>
          change(
            (text) => upsertDailyNoteLanguageLink(text, lessonPath, label),
            "The language session wasn't linked in this daily note",
            undefined,
            settle,
          ),
        ),
      onLanguageNoteSaved: onLanguageSaved ?? onSaved,
      onRefreshVault,
      onOpenSettings,
      onAddCapture,
      onEditCapture: (capture, edit) => new Promise((settle) => change((text) => editCaptureInNote(text, capture, edit), undefined, undefined, settle)),
      onDeleteCapture: (capture, onRemoved) => new Promise((settle) => change((text) => {
        const { text: next, removed } = removeCaptureFromNote(text, capture);
        onRemoved?.(removed);
        return next;
      }, undefined, undefined, settle)),
      onRestoreCapture: (removed) => new Promise((settle) => change((text) => restoreCaptureInNote(text, removed), undefined, undefined, settle)),
      onNoteAction,
    }),
    [change, props.rename, onEditingChange, props.onOpenSynthesis, props.synthesisActive, onOpenNote, onOpenPeriod, onQuestToggle, onQuestProgress, onQuestChange, onStartTimer, onTaskChanged, onDeleteDailyTask, onUnsaved, path, periodic, seenLine, vaultRoot, expenseAttachmentFolder, onImageAdded, onManageHabits, onMeasureHabit, onHabitToggle, onLanguageSaved, onSaved, onRefreshVault, onOpenSettings, onAddCapture, focusControls, onNoteAction],
  );

  // Read once the saves under way for this path have landed: the editor this note was last open in
  // (here, in another tab, or in a hover popover) may still be writing what was typed.
  // Order refreshes with saves. A slow read must never arrive after a newer write
  // and replace what is now a clean editor with the older text.
  useEffect(() => {
    let cancelled = false;
    whenPathSaved(vaultRoot, path)
      .then(() => serializeByPath(vaultRoot, path, () => readNote(path, vaultRoot)))
      .then((text) => {
        if (cancelled || typeof text !== 'string') return;
        if (getLiveEditors(vaultRoot, path).some((entry) => entry.isDirty() || entry.isBusyOrFailed())) return;
        latest.current = text;
        setNote((prev) => (prev.path === path && prev.text === text && prev.error === undefined ? prev : { path, text }));
        broadcastExternalSync(vaultRoot, path, text);
        if (knownRef.current !== undefined && text !== knownRef.current) onSavedRef.current(path, text);
      })
      .catch((err: unknown) => {
        if (cancelled || getLiveEditors(vaultRoot, path).some(entry => entry.isDirty() || entry.isBusyOrFailed())) return;
        setNote({ path, error: String(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [path, vaultRoot]);

  // If a clean non-editing handoff targets this note in reading mode, consume it once mounted.
  useEffect(() => {
    if (!editing && matchingHandoff && !matchingHandoff.wasEditing) {
      onConsumeHandoff?.();
    }
  }, [editing, matchingHandoff, onConsumeHandoff]);

  // Re-read the open note when the window regains focus (outside raw editing) so external edits
  // made in Obsidian or another editor immediately update rollups, stats, XP, Home, Tray and MCP.
  useEffect(() => {
    if (editing) return;
    let cancelled = false;
    const syncExternal = () => {
      if (document.visibilityState === 'hidden') return;
      if (getLiveEditors(vaultRoot, path).some((entry) => entry.isDirty() || entry.isBusyOrFailed())) return;
      void whenSaved()
        .then(() => serializeByPath(vaultRoot, path, () => readNote(path, vaultRoot)))
        .then((text) => {
          if (cancelled || typeof text !== 'string') return;
          if (getLiveEditors(vaultRoot, path).some((entry) => entry.isDirty() || entry.isBusyOrFailed())) return;
          if (text !== latest.current) {
            latest.current = text;
            setNote({ path, text });
            onSavedRef.current(path, text);
          }
          broadcastExternalSync(vaultRoot, path, text);
        })
        .catch(() => undefined);
    };
    window.addEventListener('focus', syncExternal);
    document.addEventListener('visibilitychange', syncExternal);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', syncExternal);
      document.removeEventListener('visibilitychange', syncExternal);
    };
  }, [path, vaultRoot, editing]);

  const parsedNote = useMemo(() => (note.text === undefined ? undefined : parseNote(note.text)), [note.text]);
  const dashboard = useMemo(
    () => Boolean(periodic && note.text !== undefined && hasPeriodicDashboard(note.text, periodic.period)),
    [periodic, note.text],
  );

  if (note.path !== path) return null;
  if (note.error !== undefined) {
    return (
      <section className="screen" data-testid="note-error">
        <p className="eyebrow">Couldn't read this note</p>
        <h1>{noteTitle(path)}</h1>
        <p className="muted">{note.error}</p>
      </section>
    );
  }
  if (note.text === undefined) return null;
  if (editing) {
    return (
      <NoteEditor vaultRoot={vaultRoot} editingMode={props.editingMode} editingToolbar={props.editingToolbar} searchLocation={props.searchLocation}
        path={path}
        text={note.text}
        files={files}
        headings={props.headings}
        texts={props.texts}
        scrollToHeading={props.scrollToHeading}
        onOpenLink={onOpenLink}
        onSaved={(text) => {
          latest.current = text;
          setNote({ path, text });
          onSaved(path, text);
        }}
        onHeadingSettled={props.onHeadingSettled}
        onExternalNoteUpdated={props.onExternalNoteUpdated}
        onDone={() => onEditingChange(false)}
        rename={props.rename}
        onRename={props.onRename}
        onUnsaved={(text, message) => onUnsaved(path, text, message)}
        linkTargets={linkTargets}
        onOpenSynthesis={props.onOpenSynthesis}
        synthesisActive={props.synthesisActive}
        editorRef={props.editorRef}
        outline={props.outline}
        onImageAdded={onImageAdded}
        onImageRemoved={props.onImageRemoved}
        expenseAttachmentFolder={expenseAttachmentFolder}
        pendingHandoff={matchingHandoff}
        onConsumeHandoff={onConsumeHandoff}
      />
    );
  }
  if (media && parsedNote && isMediaNote(path, parsedNote.properties)) {
    return (
      <Suspense fallback={null}>
      <MediaPage
        vaultRoot={vaultRoot}
        spec={media.spec}
        genreSuggestions={props.genreSuggestions}
        path={path}
        text={note.text}
        files={files}
        onOpenLink={onOpenLink}
        onSaveLists={(edits) => new Promise<void>((resolve, reject) => change((text) => setMediaLists(text, edits), undefined, undefined, (problem) => problem ? reject(new Error(problem)) : resolve()))}
        onSetProperty={(key, value) => { void actions.onSetProperty(key, value); }}
        onSetMetadata={(fieldKind, value, expectedCurrent) =>
          new Promise<void>((resolve, reject) =>
            change(
              (text) => setMediaMetadataField(text, media.spec, fieldKind, value, expectedCurrent),
              undefined,
              undefined,
              (problem) => (problem ? reject(new Error(problem)) : resolve()),
            ),
          )
        }
        onRenameInline={props.onRenameInline}
        onLogActivity={(input) =>
          new Promise<void>((resolve, reject) =>
            change((text) => logMediaActivity(text, media.spec, input).text, undefined, undefined, (problem) => (problem ? reject(new Error(problem)) : resolve())),
          )
        }
        onRemoveActivity={(target) =>
          new Promise<void>((resolve, reject) =>
            change((text) => removeMediaActivity(text, media.spec, target), undefined, undefined, (problem) => (problem ? reject(new Error(problem)) : resolve())),
          )
        }
        onSaveThoughts={(before, after) =>
          new Promise<void>((resolve, reject) =>
            // The card says what went wrong, beside the text it still holds.
            change((text) => replaceThoughts(text, before, after), undefined, undefined, (problem) => (problem ? reject(new Error(problem)) : resolve())),
          )
        }
        onUnsavedThoughts={(thoughts, message) => {
          // Shown to copy from: the note as it would have been, over its last known lines.
          const { properties, links, activity } = splitThoughts(latest.current ?? note.text ?? '');
          onUnsaved(path, properties + links + thoughts + (activity ?? ''), message);
        }}
        headings={props.headings}
        texts={props.texts}
        scrollToHeading={props.scrollToHeading}
        onHeadingSettled={props.onHeadingSettled}
        onOpenConnections={props.onOpenConnections}
        onExternalNoteUpdated={props.onExternalNoteUpdated}
        linkTargets={linkTargets}
        onEdit={actions.onEdit}
        onOpenSynthesis={props.onOpenSynthesis}
        synthesisActive={props.synthesisActive}
        onRename={props.onRename}
        onOpenLibrary={media.onOpenLibrary}
        onCoverSaved={media.onCoverSaved}
        warning={changeError}
      />
      </Suspense>
    );
  }
  if (periodic && (dashboard || (periodic.period === 'month' && reviewPath === path))) {
    return (
      <>
      {!dashboard && <button type="button" className="quiet-button" onClick={() => setReviewPath(undefined)}>Read note</button>}
      <Suspense fallback={null}>
      <PeriodicPage
        spec={periodic}
        path={path}
        text={note.text}
        actions={actions}
        warning={changeError}
        files={files}
      />
      </Suspense>
      </>
    );
  }
  const plainDailyActivity = periodic?.period === 'day' && !dashboard;
  const activityExpanded = plainDailyActivity && activityOpenPath === path;
  const activityCount = periodic?.activity?.counts.all ?? 0;
  const edit = (<>
    {plainDailyActivity && (
      <button
        type="button"
        className="quiet-button"
        aria-expanded={activityExpanded}
        onClick={() => setActivityOpenPath(activityExpanded ? undefined : path)}
        data-testid="plain-daily-activity-toggle"
      >
        {activityCount > 0 ? `Activity · ${activityCount}` : 'Activity'}
      </button>
    )}
    {periodic?.period === 'month' && <button type="button" className="quiet-button" onClick={() => setReviewPath(path)} data-testid="open-month-review">Monthly review</button>}
    {props.onOpenSynthesis && <SynthesisTrigger onClick={props.onOpenSynthesis} active={props.synthesisActive} />}
    <NoteViewToggle editing={false} onClick={() => onEditingChange(true)} />
  </>);
  const plainNote = (
    <NoteContent
      vaultRoot={vaultRoot}
      onImageRemoved={props.onImageRemoved}
      editImage={item => new Promise<void>((resolve, reject) => change(source => {
        if (source !== note.text || getLiveEditors(vaultRoot, path).some(view => view.isDirty() || view.isBusyOrFailed())) {
          throw new Error('The note changed. Check the image and try again.');
        }
        const { from, to } = item;
        return source.slice(0, from) + replacement(source.slice(from, to), item) + source.slice(to);
      }, undefined, undefined, problem => problem ? reject(new Error(problem)) : resolve()))}
      onChangeBase={(before, after, occurrence) => new Promise<void>((resolve, reject) => change((text) => replaceBaseBlock(text, before, after, occurrence), undefined, undefined, (problem) => problem ? reject(new Error(problem)) : resolve()))}
      path={path}
      text={note.text}
      parsed={parsedNote}
      files={files}
      headings={props.headings}
      texts={props.texts}
      scrollToHeading={props.scrollToHeading}
      onOpenLink={onOpenLink}
      actions={edit}
      rename={props.rename}
      onRename={props.onRename}
      beforeBody={
        <>
          {activityExpanded && periodic && (
            <div className="activity-plain-disclosure" data-testid="plain-daily-activity">
              <Suspense fallback={null}>
                <PlainDailyActivity
                  projection={periodic.activity}
                  vaultRoot={periodic.vaultRoot ?? vaultRoot}
                  onOpenNote={onOpenNote}
                  onAddCapture={onAddCapture ? () => onAddCapture(periodic.date) : undefined}
                  onEditCapture={actions.onEditCapture}
                  onDeleteCapture={actions.onDeleteCapture}
                  onRestoreCapture={actions.onRestoreCapture}
                  onNoteAction={onNoteAction}
                />
              </Suspense>
            </div>
          )}
        </>
      }
    />
  );
  if (props.languageNote?.enabled !== false && parsedNote) {
    const parsedMeta = parsedNote;
    if (!parsedMeta.error && isLanguageStudyNote(parsedMeta.properties)) {
      return (
        <ErrorBoundary label="Study note view" frame={() => plainNote}>
          <Suspense fallback={null}>
            <StudyNotePage
              path={path}
              text={note.text}
              files={files}
              onOpenLink={onOpenLink}
              onEdit={() => onEditingChange(true)}
              onOpenSynthesis={props.onOpenSynthesis}
              synthesisActive={props.synthesisActive}
              onRename={props.onRename}
            />
          </Suspense>
        </ErrorBoundary>
      );
    }
    if (!parsedMeta.error && isLanguageLessonNote(parsedMeta.properties)) {
      return (
        <ErrorBoundary label="Lesson note view" frame={() => plainNote}>
          <Suspense fallback={null}>
            <LessonNotePage
              path={path}
              text={note.text}
              vaultRoot={vaultRoot}
              files={files}
              texts={props.languageNote?.texts}
              settings={props.languageNote?.settings}
              aiConfig={props.languageNote?.aiConfig}
              onOpenLink={onOpenLink}
              onOpenNote={onOpenNote}
              onNoteSaved={onLanguageSaved ?? onSaved}
              onRefreshVault={onRefreshVault}
              onEdit={() => onEditingChange(true)}
              onOpenSynthesis={props.onOpenSynthesis}
              synthesisActive={props.synthesisActive}
              onRename={props.onRename}
            />
          </Suspense>
        </ErrorBoundary>
      );
    }
  }
  return plainNote;
});

interface EditorProps extends NoteProps {
  onRename?: () => void;
  rename?: InlineRename;
  text: string;
  onSaved: (text: string) => void;
  onHeadingSettled?: (path: string, before: readonly NoteHeading[], after: readonly NoteHeading[]) => Promise<void> | void;
  onDone: () => void;
  onUnsaved: (text: string, message: string) => void;
  linkTargets: LinkTarget[];
}

/**
 * The note's editable Markdown, in the configured editing mode. Edits save during typing and after a short pause, one
 * save at a time, each only over the text the last one left. If the note changed on disk
 * meanwhile, saving stops and says so; nothing is overwritten, and the text that wasn't saved
 * is never dropped without a word: Done stays put, and leaving hands it to `onUnsaved`.
 */
function NoteEditor({ outline, onImageAdded, onImageRemoved, expenseAttachmentFolder, editingMode = 'live', editingToolbar, searchLocation, scrollToHeading, path, vaultRoot, text, files, headings, texts, onOpenLink, onSaved, onHeadingSettled, onExternalNoteUpdated, onDone, onUnsaved, linkTargets, rename, onRename, onOpenSynthesis, synthesisActive, editorRef, pendingHandoff, onConsumeHandoff }: EditorProps) {
  const session = useNoteEditorSession({
    role: 'main',
    path,
    vaultRoot,
    text,
    handoff: pendingHandoff,
    onConsumeHandoff,
    onSaved,
    onUnsaved,
    onHeadingSettled,
  });
  const { initialText, separator, state, setView, markDirty, save, settleHeadings, syncSiblingsBeforeEdit, hasFailure } = session;

  // Done closes the editor only once everything typed is in the note.
  const done = () =>
    void save(true).then(async () => {
      if (!hasFailure()) {
        await settleHeadings();
        onDone();
      }
    });

  const { host, warning, setProblem } = useNoteImages(vaultRoot, async item => {
    const view = session.cmViewRef.current;
    if (!view || !view.dom.isConnected || view.state.readOnly) throw new Error('Open the note to edit this image.');
    const { from, to } = item;
    const insert = replacement(view.state.doc.sliceString(from, to), item);
    view.dispatch({ changes: { from, to, insert }, userEvent: 'input.image' });
    if (item.action === 'remove') {
      await save(true);
      if (hasFailure() || session.isDirty()) throw new Error('The note has unsaved changes. The image file was kept.');
    }
  }, onImageRemoved);
  const [blockNotice, setBlockNotice] = useState<string>();

  const { headingsFor, resolvePreviewLink, resolvePreviewAsset } = useMemo(
    () => createNoteLinkAdapters({ path, vaultRoot, files, headings, texts }),
    [path, vaultRoot, files, headings, texts],
  );
  const blockSource = useMemo(
    () =>
      separator
        ? createBlockPickerSource({
            path,
            vaultRoot,
            lineSeparator: separator,
            files,
            texts,
            io: {
              readNote: (p, r) => vaultApi.readNote(p, r),
              writeNoteScoped: (r, p, t, e) => vaultApi.writeNoteScoped(r, p, t, e),
              onExternalNoteUpdated,
            },
            onNotice: (message) => setBlockNotice(message),
          })
        : undefined,
    [path, vaultRoot, separator, files, texts, onExternalNoteUpdated],
  );

  const externalPreviewRevision = useExternalPreviewRevision(path, files, headings, texts);
  const folder = noteFolder(path);
  const label = { idle: '', pending: 'Saving…', saving: 'Saving…', saved: 'Saved', failed: 'Not saved' }[state.kind];
  return (
    <article
      ref={host}
      className="note is-editing"
      data-editing-mode={editingMode}
      data-testid="note-editor"
      data-path={path}
      onFocusCapture={() => { void syncSiblingsBeforeEdit(); }}
      onKeyDownCapture={(event) => {
        if (!event.metaKey || event.altKey || event.ctrlKey || event.shiftKey || event.nativeEvent.isComposing) return;
        if (event.code === 'KeyS' || event.key.toLowerCase() === 's') {
          event.preventDefault(); event.stopPropagation();
          if (!event.repeat) void (hasFailure() ? session.retry() : save(true));
        } else if (event.code === 'KeyE' || event.key.toLowerCase() === 'e' || event.key === 'Enter') {
          event.preventDefault(); event.stopPropagation();
          if (!event.repeat) done();
        }
      }}
    >
      <header className="note-header">
        {folder && <p className="eyebrow">{folder}</p>}
        <div className="title-row">
          <NoteTitle title={noteTitle(path)} rename={rename} onRename={onRename} />
          <span className="save-state" data-testid="save-state">
            {label}
          </span>
          {onOpenSynthesis && <SynthesisTrigger onClick={onOpenSynthesis} active={synthesisActive} />}
          <NoteViewToggle editing onClick={done} />
        </div>
      </header>
      {state.kind === 'failed' && (
        <p className="note-warning note-save-error" role="alert" data-testid="save-error">
          Couldn’t save this note. {state.message} Your text is still here.{' '}
          <button type="button" className="quiet-button" onClick={() => { void session.retry(); }}>Retry</button>
        </p>
      )}
      {blockNotice && (
        <p className="note-warning" role="status" data-testid="block-link-notice">
          {blockNotice}{' '}
          <button type="button" className="quiet-button" onClick={() => setBlockNotice(undefined)}>Dismiss</button>
        </p>
      )}
      {warning}
      {separator ? (
        <Editor path={path} outline={outline}
          images={vaultRoot && onImageAdded ? { root: vaultRoot, note: path, folder: expenseAttachmentFolder,
            onAdded: onImageAdded, onError: setProblem } : undefined} autoFocus={!rename?.failure} editorRef={editorRef} onViewReady={setView} formatting onOpenWikiLink={(target) => onOpenLink(target, path, true)} live={editingMode === 'live'} toolbar={editingToolbar}
          initial={initialText} searchLocation={searchLocation} scrollToHeading={scrollToHeading} lineSeparator={separator} onDirty={markDirty}
          linkTargets={linkTargets} headingsFor={headingsFor} blockSource={blockSource} resolvePreviewLink={resolvePreviewLink} resolvePreviewAsset={resolvePreviewAsset} previewRevision={externalPreviewRevision} />
      ) : (
        <p className="note-warning" data-testid="mixed-line-endings">
          This note mixes line endings, so Epizen won't edit it: saving would change lines you didn't touch.
        </p>
      )}
    </article>
  );
}

export function NoteContent({ path, vaultRoot, editImage, onImageRemoved, text, parsed, files, headings, texts, scrollToHeading, onOpenLink, actions, rename, onRename, beforeBody, onChangeBase }: NoteProps & { text: string; parsed?: ParsedNote; actions?: ReactNode; rename?: InlineRename; onRename?: () => void; beforeBody?: ReactNode }) {
  const folder = noteFolder(path);
  const { host, warning } = useNoteImages(vaultRoot, editImage, onImageRemoved);
  return (
    <article ref={host} className="note" data-testid="note" data-path={path}>
      {warning}
      <header className="note-header">
        {folder && <p className="eyebrow">{folder}</p>}
        <div className="title-row">
          <NoteTitle title={noteTitle(path)} rename={rename} onRename={onRename} />
          {actions}
        </div>
      </header>
      {beforeBody}
      <NoteBody path={path} editImage={editImage} vaultRoot={vaultRoot} text={text} parsed={parsed} files={files} headings={headings} texts={texts} scrollToHeading={scrollToHeading} onOpenLink={onOpenLink} onChangeBase={onChangeBase} />
    </article>
  );
}

/** A note's properties and Markdown, rendered. */
function NoteBody({ path, vaultRoot, editImage, text, parsed, files, headings, texts, scrollToHeading, onOpenLink, onChangeBase }: NoteProps & { text: string; parsed?: ParsedNote }) {
  const fallback = useMemo(() => (parsed ? undefined : parseNote(text)), [parsed, text]);
  const { properties, body, error } = parsed ?? fallback!;
  return (
    <>
      {error && <p className="note-warning">These properties aren't valid YAML, so the note is shown as written.</p>}
      <PropertyList properties={properties} />
      <NoteMarkdown path={path} vaultRoot={vaultRoot} body={body} imageOffset={editImage && vaultRoot ? text.length - body.length : undefined} firstLine={text.slice(0, text.length - body.length).split('\n').length}
        files={files} headings={headings} texts={texts} scrollToHeading={scrollToHeading} onOpenLink={onOpenLink} onChangeBase={onChangeBase} />
    </>
  );
}


function PropertyList({ properties }: { properties: Properties }) {
  const entries = Object.entries(properties);
  if (!entries.length) return null;
  return (
    <dl className="properties" data-testid="properties">
      {entries.map(([key, value]) => (
        <div className="property" key={key}>
          <dt>{key}</dt>
          <dd className={formatValue(value) === '—' ? 'is-empty' : undefined}>{formatValue(value)}</dd>
        </div>
      ))}
    </dl>
  );
}
