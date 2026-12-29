import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import type { CalendarEvent } from '../../lib/api';
import { useTaskColor } from '../CategoryColors';
import { Select } from '../Select';
import { clock, formatMinutes, formatTimeBlock, type DaySubtask, type DayTask, type TimeBlock } from '../../lib/day';
import { flushBeforeClose, trackSave } from '../../lib/saving';
import { focusIdOf, newTaskLabel, type TaskEdit } from '../../lib/timeblocks';
import { AutosaveRecovery } from '../useAutosave';
import { useEscape } from './useEscape';
import { reason } from './useNoteWriter';
import { Layer } from '../Layer';

const AUTOSAVE_MS = 450;
const stop = (event: MouseEvent) => event.stopPropagation();

/** Minutes typed in, or `undefined` when they aren't a whole number of a day. An empty field is 0. */
const minutesOf = (text: string) => {
  const number = Number(text.trim() || '0');
  return Number.isInteger(number) && number >= 0 && number <= 1440 ? number : undefined;
};

/** Parses `HH:MM` (00:00–23:59) into minutes since midnight, or `undefined`. */
function parseClockInput(text: string): number | undefined {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!match) return undefined;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return undefined;
  return hour * 60 + minute;
}

function validateTaskWords(words: string): { label?: string; error?: string } {
  if (!words.trim()) return { error: 'Enter a description to save.' };
  try {
    return { label: newTaskLabel(words) };
  } catch (err) {
    return { error: reason(err) };
  }
}

interface PendingWrite {
  run: () => void | Promise<unknown>;
  draft: () => string;
}

interface EditorAutosave {
  saving: boolean;
  saved: boolean;
  error?: string;
  schedule: (job: PendingWrite, immediate?: boolean) => void;
  keepInvalid: (draft: () => string) => void;
  isWriting: () => boolean;
  pauseTimer: () => void;
  clearError: () => void;
  discard: () => void;
  retry: () => void;
  hasPending: () => boolean;
  flush: () => Promise<string | undefined>;
}

/**
 * Serialized real-time autosave for calendar and task detail editors. Coalesces typing behind a
 * quiet debounce, flushes discrete toggles immediately, and registers with app-close flushes.
 */
function useEditorAutosave(recoveryName: string): EditorAutosave {
  const recover = useContext(AutosaveRecovery);
  const recoverRef = useRef(recover);
  useLayoutEffect(() => {
    recoverRef.current = recover;
  }, [recover]);

  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const queuedRef = useRef<PendingWrite | undefined>(undefined);
  const failedJobRef = useRef<PendingWrite | undefined>(undefined);
  const runningRef = useRef<Promise<string | undefined> | undefined>(undefined);
  const errorRef = useRef<string | undefined>(undefined);
  const draftRef = useRef<(() => string) | undefined>(undefined);
  const invalidRef = useRef(false);
  const discardedRef = useRef(false);
  const mountedRef = useRef(true);

  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string>();

  const flush = useCallback((): Promise<string | undefined> => {
    clearTimeout(timerRef.current);
    timerRef.current = undefined;
    if (runningRef.current) return runningRef.current;
    if (!queuedRef.current) return Promise.resolve(errorRef.current);

    const drain = async () => {
      if (mountedRef.current) {
        setSaving(true);
        setSaved(false);
        setError(undefined);
      }
      errorRef.current = undefined;
      while (queuedRef.current) {
        const job = queuedRef.current;
        queuedRef.current = undefined;
        try {
          await job.run();
          failedJobRef.current = undefined;
          errorRef.current = undefined;
        } catch (err) {
          errorRef.current = reason(err);
          failedJobRef.current = job;
        }
      }
      if (mountedRef.current) {
        setSaving(false);
        if (errorRef.current) {
          setError(errorRef.current);
          setSaved(false);
        } else {
          setError(undefined);
          setSaved(!invalidRef.current);
        }
      }
      return errorRef.current;
    };

    const promise = drain().finally(() => {
      runningRef.current = undefined;
    });
    runningRef.current = promise;
    void trackSave(
      promise.then((problem) => (problem ? recoveryName : undefined)),
      'note',
    );
    return promise;
  }, [recoveryName]);

  useEffect(() => {
    mountedRef.current = true;
    const finish = async () => {
      const problem = await flush();
      return problem || invalidRef.current ? recoveryName : undefined;
    };
    const onAppClose = () =>
      discardedRef.current
        ? Promise.resolve(undefined)
        : finish();
    const unregister = flushBeforeClose(onAppClose, 'note');
    return () => {
      mountedRef.current = false;
      unregister();
      if (discardedRef.current) {
        clearTimeout(timerRef.current);
        return;
      }
      const getDraft = draftRef.current;
      const showRecovery = recoverRef.current;
      void trackSave(
        finish().then((problem) => {
          if (problem && getDraft && showRecovery) {
            showRecovery(recoveryName, getDraft(), 'The last edit could not be saved. You can copy it here.');
          }
          return problem ? recoveryName : undefined;
        }),
        'note',
      );
    };
  }, [flush, recoveryName]);

  const schedule = useCallback(
    (job: PendingWrite, immediate = false) => {
      discardedRef.current = false;
      draftRef.current = job.draft;
      invalidRef.current = false;
      queuedRef.current = job;
      failedJobRef.current = undefined;
      errorRef.current = undefined;
      setError(undefined);
      setSaved(false);
      clearTimeout(timerRef.current);
      timerRef.current = undefined;
      if (immediate) void flush();
      else timerRef.current = setTimeout(() => { void flush(); }, AUTOSAVE_MS);
    },
    [flush],
  );

  const keepInvalid = useCallback((draft: () => string) => {
    invalidRef.current = true;
    draftRef.current = draft;
    failedJobRef.current = undefined;
    errorRef.current = undefined;
    setError(undefined);
    setSaved(false);
    clearTimeout(timerRef.current);
    timerRef.current = undefined;
    queuedRef.current = undefined;
  }, []);

  const pauseTimer = useCallback(() => {
    clearTimeout(timerRef.current);
    timerRef.current = undefined;
  }, []);

  const clearError = useCallback(() => {
    invalidRef.current = false;
    draftRef.current = undefined;
    clearTimeout(timerRef.current);
    timerRef.current = undefined;
    queuedRef.current = undefined;
    failedJobRef.current = undefined;
    errorRef.current = undefined;
    setError(undefined);
  }, []);

  const discard = useCallback(() => {
    discardedRef.current = true;
    clearTimeout(timerRef.current);
    timerRef.current = undefined;
    queuedRef.current = undefined;
    failedJobRef.current = undefined;
    errorRef.current = undefined;
    draftRef.current = undefined;
    setError(undefined);
  }, []);

  const retry = useCallback(() => {
    if (queuedRef.current) void flush();
    else if (failedJobRef.current) schedule(failedJobRef.current, true);
  }, [flush, schedule]);

  const hasPending = useCallback(() => Boolean(queuedRef.current || runningRef.current || errorRef.current), []);

  return { saving, saved, error, schedule, keepInvalid, isWriting: () => Boolean(runningRef.current), pauseTimer, clearError, discard, retry, hasPending, flush };
}

interface DeleteAction {
  label: string;
  testId: string;
  run: () => Promise<void>;
  /** Destructive deletes drop pending edits once confirmed; unlink keeps and flushes valid edits first. */
  discard?: boolean;
  primary?: boolean;
}

interface DeleteConfig {
  title: string;
  note: string;
  extra?: ReactNode;
  onOpen?: () => void;
  actions: DeleteAction[];
}

function shouldAnimateDisclosure(el: HTMLElement | null): boolean {
  if (typeof window === 'undefined') return false;
  if (document.documentElement.dataset.motion === 'off') return false;
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false;
  if (!el) return false;
  const duration = window.getComputedStyle(el).transitionDuration;
  return Boolean(duration && duration !== '0s' && duration !== '0ms');
}

function CalendarEditor({
  kind,
  when,
  onCancel,
  autosave,
  invalid,
  deleteConfig,
  closeRef,
  children,
}: {
  kind: 'task' | 'event';
  when?: string;
  onCancel: () => void;
  autosave: EditorAutosave;
  invalid: boolean;
  deleteConfig?: DeleteConfig;
  closeRef?: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
}) {
  const label = `Edit ${kind}`;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmClose, setConfirmClose] = useState<'invalid' | 'failed'>();
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string>();

  if (confirmClose === 'invalid' && !invalid) setConfirmClose(undefined);
  if (confirmClose === 'failed' && !autosave.error && !autosave.saving) setConfirmClose(undefined);

  const requestClose = useCallback(async () => {
    if (deleting) return;
    if (invalid) {
      setConfirmDelete(false);
      setConfirmClose('invalid');
      return;
    }
    if (!autosave.hasPending() && !autosave.saving && !autosave.error) {
      onCancel();
      return;
    }
    const problem = await autosave.flush();
    if (problem) {
      setConfirmDelete(false);
      setConfirmClose('failed');
      return;
    }
    onCancel();
  }, [autosave, deleting, invalid, onCancel]);

  useEscape(() => {
    if (deleting) return;
    if (confirmDelete) {
      setConfirmDelete(false);
      setDeleteError(undefined);
      return;
    }
    if (confirmClose) {
      setConfirmClose(undefined);
      return;
    }
    void requestClose();
  });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void requestClose();
  };

  const runDelete = async (action: DeleteAction) => {
    if (deleting) return;
    setDeleting(true);
    setDeleteError(undefined);
    try {
      if (action.discard) {
        autosave.pauseTimer();
      } else if (!invalid && autosave.hasPending()) {
        const problem = await autosave.flush();
        if (problem) {
          setDeleting(false);
          setConfirmDelete(false);
          return;
        }
      }
      await action.run();
      if (action.discard) autosave.discard();
      onCancel();
    } catch (err) {
      setDeleteError(reason(err));
      setDeleting(false);
    }
  };

  const discardAndClose = () => {
    if (deleting) return;
    autosave.discard();
    onCancel();
  };

  const statusText = deleting
    ? 'Deleting…'
    : autosave.saving
      ? 'Saving…'
      : autosave.error
        ? 'Not saved'
        : autosave.saved
          ? 'Saved'
          : '';

  const alertMessage = deleteError ?? autosave.error;

  return (
    <Layer>
      <div className="periodic-layer focus-menu-backdrop is-dim" onMouseDown={() => void requestClose()}>
        <form
          className="new-task glass cal-editor"
          onSubmit={handleSubmit}
          onMouseDown={stop}
          role="dialog"
          aria-modal="true"
          aria-label={label}
          data-testid={`edit-${kind}`}
        >
          <header className="cal-editor-head">
            <div className="cal-editor-title-row">
              <h2>{label}</h2>
              <span
                className={`save-state${autosave.saved && !autosave.saving && !autosave.error && !deleting ? ' is-saved' : ''}${autosave.error ? ' is-error' : ''}`}
                role="status"
                aria-live="polite"
                data-testid={`edit-${kind}-status`}
              >
                {statusText}
              </span>
            </div>
            {when && <p className="cal-editor-meta">{when}</p>}
          </header>
          <div className="cal-editor-fields">
            <fieldset disabled={deleting}>{children}</fieldset>
          </div>
          {alertMessage && (
            <p className="note-warning" role="alert">
              {alertMessage}
            </p>
          )}
          {confirmDelete && deleteConfig && (
            <div className="cal-editor-confirm" role="group" aria-label="Confirm deletion" data-testid={`edit-${kind}-delete-confirm-bar`}>
              <p className="cal-editor-confirm-title">{deleteConfig.title}</p>
              <p className="cal-editor-meta">{deleteConfig.note}</p>
              {deleteConfig.extra && <div className="cal-editor-meta">{deleteConfig.extra}</div>}
              <div className="cal-editor-confirm-actions">
                <button
                  type="button"
                  className="quiet-chip"
                  disabled={deleting}
                  onClick={() => {
                    setConfirmDelete(false);
                    setDeleteError(undefined);
                  }}
                >
                  Keep
                </button>
                {deleteConfig.actions.map((action) => (
                  <button
                    key={action.testId}
                    type="button"
                    className={action.primary ? 'primary-button' : 'quiet-chip'}
                    disabled={deleting}
                    onClick={() => void runDelete(action)}
                    data-testid={action.testId}
                  >
                    {deleting ? 'Deleting…' : action.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          {confirmClose && !confirmDelete && (
            <div className="cal-editor-confirm" role="group" aria-label="Unsaved changes" data-testid={`edit-${kind}-close-confirm`}>
              <p className="cal-editor-confirm-title">
                {confirmClose === 'invalid'
                  ? 'Changes haven’t been saved yet.'
                  : 'The last change couldn’t be saved.'}
              </p>
              <p className="cal-editor-meta">
                {confirmClose === 'invalid'
                  ? 'Fix the highlighted field to save automatically, or discard unsaved changes.'
                  : 'Retry saving, keep editing, or discard the unsaved change.'}
              </p>
              <div className="cal-editor-confirm-actions">
                <button type="button" className="quiet-chip" onClick={() => setConfirmClose(undefined)}>
                  Keep editing
                </button>
                {confirmClose === 'failed' && (
                  <button type="button" className="quiet-chip" onClick={() => autosave.retry()} data-testid={`edit-${kind}-retry`}>
                    Retry
                  </button>
                )}
                <button
                  type="button"
                  className="primary-button"
                  onClick={discardAndClose}
                  data-testid={`edit-${kind}-discard`}
                >
                  Discard &amp; close
                </button>
              </div>
            </div>
          )}
          <div className="popover-actions cal-editor-actions">
            {deleteConfig ? (
              <button
                type="button"
                className="quiet-chip cal-editor-delete"
                disabled={deleting}
                aria-expanded={confirmDelete}
                onClick={() => {
                  setConfirmClose(undefined);
                  setDeleteError(undefined);
                  if (!confirmDelete) deleteConfig.onOpen?.();
                  setConfirmDelete(!confirmDelete);
                }}
                data-testid={`edit-${kind}-delete`}
              >
                Delete
              </button>
            ) : (
              <span />
            )}
            <div className="cal-editor-actions-end">
              {autosave.error && !confirmClose && (
                <button
                  type="button"
                  className="quiet-chip"
                  disabled={deleting || autosave.saving}
                  onClick={() => autosave.retry()}
                  data-testid={`edit-${kind}-retry`}
                >
                  Retry
                </button>
              )}
              <button
                ref={closeRef}
                type="button"
                className="primary-button"
                disabled={deleting}
                onClick={() => void requestClose()}
                data-testid={`edit-${kind}-close`}
              >
                Close
              </button>
            </div>
          </div>
        </form>
      </div>
    </Layer>
  );
}

interface TaskBaseline {
  done: boolean;
  /** Last written input string (kept un-trimmed so typing spaces doesn't rewrite or jump the caret). */
  words: string;
  /** Canonical task label as stored on the line. */
  label: string;
  category: string | undefined;
  minutes: number;
}

interface TaskDraft {
  done: boolean;
  words: string;
  category: string | undefined;
  minutesText: string;
}

/** A task's description, category and logged minutes — saved automatically in real time. */
export function EditTask({
  task,
  categories,
  when,
  note,
  showCompletion,
  onCancel,
  onSave,
  onToggleSubtask,
  onAddSubtask,
  onEditSubtask,
  onDeleteSubtask,
  onEditBlock,
  onDeleteBlock,
  onDeleteTask,
  onRemoveFromCalendar,
  timing,
  calendarField,
  onCategoryChange,
  onEditSource,
}: {
  task: DayTask;
  categories: string[];
  when?: string;
  note?: string;
  showCompletion?: boolean;
  onCancel: () => void;
  onSave: (edit: TaskEdit, done?: boolean) => void | Promise<void>;
  onToggleSubtask?: (subtask: DaySubtask) => void;
  onAddSubtask?: (words: string) => Promise<string | undefined>;
  onEditSubtask?: (subtask: DaySubtask, words: string) => Promise<string | undefined>;
  onDeleteSubtask?: (subtask: DaySubtask) => Promise<string | undefined>;
  onEditBlock?: (block: TimeBlock, start: number, end: number) => Promise<string | undefined>;
  onDeleteBlock?: (block: TimeBlock) => Promise<string | undefined>;
  onDeleteTask?: () => Promise<void>;
  onRemoveFromCalendar?: () => Promise<void>;
  timing?: ReactNode;
  calendarField?: ReactNode;
  onCategoryChange?: (category: string) => void;
  onEditSource?: () => void;
}) {
  const toneOf = useTaskColor();
  const [newStep, setNewStep] = useState('');
  const [stepError, setStepError] = useState<string>();
  const [stepBusy, setStepBusy] = useState(false);
  const [sessionsOpen, setSessionsOpen] = useState(false);
  const [sessionsSettledClosed, setSessionsSettledClosed] = useState(true);
  const [sessionsVisualOpen, setSessionsVisualOpen] = useState(false);
  const sessionsPanelId = useId();
  const sessionsPanelRef = useRef<HTMLDivElement>(null);
  const blockListRef = useRef<HTMLUListElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const openFrameRef = useRef<number | undefined>(undefined);
  const pendingBlockFocusRef = useRef<
    { kind: 'edit'; line: number; index: number } | { kind: 'delete'; index: number; deletedLine: number } | undefined
  >(undefined);
  const [editingBlockLine, setEditingBlockLine] = useState<number>();
  const [blockStartText, setBlockStartText] = useState('');
  const [blockEndText, setBlockEndText] = useState('');
  const [blockError, setBlockError] = useState<string>();
  const [blockBusy, setBlockBusy] = useState(false);

  useEffect(() => {
    return () => {
      clearTimeout(closeTimerRef.current);
      if (openFrameRef.current !== undefined) cancelAnimationFrame(openFrameRef.current);
    };
  }, []);

  const toggleSessions = () => {
    clearTimeout(closeTimerRef.current);
    if (openFrameRef.current !== undefined) {
      cancelAnimationFrame(openFrameRef.current);
      openFrameRef.current = undefined;
    }
    const animate = shouldAnimateDisclosure(sessionsPanelRef.current);
    if (sessionsOpen) {
      setSessionsOpen(false);
      setSessionsVisualOpen(false);
      if (!animate) {
        setSessionsSettledClosed(true);
      } else {
        closeTimerRef.current = setTimeout(() => setSessionsSettledClosed(true), 240);
      }
    } else {
      setSessionsOpen(true);
      setSessionsSettledClosed(false);
      if (!animate) {
        setSessionsVisualOpen(true);
      } else {
        openFrameRef.current = requestAnimationFrame(() => {
          openFrameRef.current = undefined;
          setSessionsVisualOpen(true);
        });
      }
    }
  };

  useEffect(() => {
    const pending = pendingBlockFocusRef.current;
    if (!pending) return;
    if (pending.kind === 'edit') {
      if (editingBlockLine !== undefined) return;
      pendingBlockFocusRef.current = undefined;
      const list = blockListRef.current;
      if (!list) return;
      const byLine = list.querySelector<HTMLElement>(`[data-block-line="${pending.line}"]`);
      const fallback = list.children[Math.min(pending.index, Math.max(0, list.children.length - 1))] as HTMLElement | undefined;
      (byLine ?? fallback)?.querySelector<HTMLButtonElement>('[data-testid="edit-block-btn"], [data-testid="delete-block-btn"]')?.focus();
      return;
    }
    if (task.blocks.some((b) => b.line === pending.deletedLine)) return;
    pendingBlockFocusRef.current = undefined;
    if (task.blocks.length === 0) {
      closeButtonRef.current?.focus();
      return;
    }
    const list = blockListRef.current;
    const nextIndex = Math.min(pending.index, task.blocks.length - 1);
    const row = list?.children[nextIndex] as HTMLElement | undefined;
    row?.querySelector<HTMLButtonElement>('[data-testid="edit-block-btn"], [data-testid="delete-block-btn"]')?.focus();
  }, [editingBlockLine, blockBusy, task.blocks]);
  const initialBase: TaskBaseline = {
    done: task.done,
    words: task.label,
    label: task.label,
    category: task.category?.name,
    minutes: task.minutes ?? 0,
  };
  const baseRef = useRef<TaskBaseline>(initialBase);
  const [savedBase, setSavedBase] = useState<TaskBaseline>(initialBase);

  const [done, setDone] = useState(task.done);
  const [words, setWords] = useState(task.label);
  const [chosen, setChosen] = useState(task.category?.name);
  const [minutes, setMinutes] = useState(String(task.minutes ?? 0));
  const liveTaskMinutes = task.minutes ?? 0;
  const [syncedTaskMinutes, setSyncedTaskMinutes] = useState(liveTaskMinutes);
  if (liveTaskMinutes !== syncedTaskMinutes) {
    setSyncedTaskMinutes(liveTaskMinutes);
    if (minutes === String(savedBase.minutes)) {
      setSavedBase((prev) => ({ ...prev, minutes: liveTaskMinutes }));
      setMinutes(String(liveTaskMinutes));
    }
  }
  useEffect(() => {
    baseRef.current = savedBase;
  }, [savedBase]);

  const [recoveryName] = useState(() => note ?? `task:${task.label || 'untitled'}`);
  const autosave = useEditorAutosave(recoveryName);

  const commit = (next: TaskDraft, immediate: boolean) => {
    const base = baseRef.current;
    const parsedMinutes = minutesOf(next.minutesText);
    const doneChanged = Boolean(showCompletion) && next.done !== base.done;
    const fieldsChanged = next.words !== base.words || next.category !== base.category || parsedMinutes !== base.minutes;

    const draft = () => `- [${next.done ? 'x' : ' '}] ${next.category ? `#daily/${next.category} — ` : ''}${next.words} [minutes::${next.minutesText}]`;
    if (parsedMinutes === undefined) {
      autosave.keepInvalid(draft);
      return;
    }
    if (!doneChanged && !fieldsChanged && !autosave.isWriting()) {
      autosave.clearError();
      return;
    }
    const wordCheck = fieldsChanged ? validateTaskWords(next.words) : { label: base.label };
    if (wordCheck.error || wordCheck.label === undefined) {
      autosave.keepInvalid(draft);
      return;
    }

    autosave.schedule(
      {
        run: async () => {
          const liveBase = baseRef.current;
          const liveDoneChanged = Boolean(showCompletion) && next.done !== liveBase.done;
          const liveFieldsChanged =
            next.words !== liveBase.words || next.category !== liveBase.category || parsedMinutes !== liveBase.minutes;
          if (!liveDoneChanged && !liveFieldsChanged) return;
          const liveCheck = liveFieldsChanged ? validateTaskWords(next.words) : { label: liveBase.label };
          if (liveCheck.error || liveCheck.label === undefined) return;
          const payload: TaskEdit = {
            words: liveFieldsChanged ? next.words : liveBase.label,
            category: next.category,
            minutes: parsedMinutes,
          };
          await onSave(payload, showCompletion ? next.done : undefined);
          const updated: TaskBaseline = {
            done: showCompletion ? next.done : liveBase.done,
            words: liveFieldsChanged ? next.words : liveBase.words,
            label: liveCheck.label,
            category: next.category,
            minutes: parsedMinutes,
          };
          baseRef.current = updated;
          setSavedBase(updated);
        },
        draft,
      },
      immediate,
    );
  };

  const number = minutesOf(minutes);
  const fieldsChanged = words !== savedBase.words || chosen !== savedBase.category || number !== savedBase.minutes;
  const wordsError = fieldsChanged ? validateTaskWords(words).error : undefined;
  const invalid = number === undefined || Boolean(wordsError);
  const options = chosen && !categories.includes(chosen) ? [chosen, ...categories] : categories;

  const blocks = task.blocks.length;
  const along = [
    savedBase.minutes ? `its ${formatMinutes(savedBase.minutes)}` : '',
    blocks ? `${blocks} time block${blocks === 1 ? '' : 's'}` : '',
  ].filter(Boolean);
  const deleteConfig: DeleteConfig | undefined =
    onRemoveFromCalendar && onDeleteTask
      ? {
          title: 'Remove from Calendar or delete task?',
          note: onEditSource ? 'Remove only this event and keep its task, or delete the tracking task and keep the event.' : `Removing keeps the task and its minutes in the note. Deleting removes it from the note${along.length ? `, with ${along.join(' and ')}` : ''}, and from connected calendars.`,
          actions: [
            { label: 'Remove from Calendar', testId: 'edit-task-remove-plan', run: onRemoveFromCalendar },
            { label: 'Delete task', testId: 'edit-task-delete-confirm', run: onDeleteTask, discard: true, primary: true },
          ],
        }
      : onDeleteTask
        ? {
            title: `Delete “${savedBase.label || 'untitled'}”?`,
            note: `It goes from the note${along.length ? `, with ${along.join(' and ')}` : ''}, and so does anything written under it.`,
            extra: focusIdOf(task.text)?.startsWith('cal-') ? 'The original calendar occurrence stays on your calendar.'
              : focusIdOf(task.text) ? 'Linked events are also removed from connected calendars.' : undefined,
            actions: [{ label: 'Delete task', testId: 'edit-task-delete-confirm', run: onDeleteTask, discard: true, primary: true }],
          }
        : onRemoveFromCalendar
          ? {
              title: 'Remove this block from Calendar?',
              note: 'The task stays in its note, with its minutes.',
              actions: [{ label: 'Remove from Calendar', testId: 'edit-task-remove-plan', run: onRemoveFromCalendar, primary: true }],
            }
          : undefined;

  return (
    <CalendarEditor kind="task" when={when} onCancel={onCancel} autosave={autosave} invalid={invalid} deleteConfig={deleteConfig} closeRef={closeButtonRef}>
      {timing}
      {calendarField}
      {onEditSource && <button type="button" className="quiet-chip" disabled={autosave.saving || invalid} onClick={() => {
        void autosave.flush().then((failed) => { if (!failed) onEditSource(); });
      }}>Edit calendar event…</button>}
      {showCompletion && (
        <label className="cal-task-completed">
          <input
            type="checkbox"
            checked={done}
            onChange={(event) => {
              const nextDone = event.currentTarget.checked;
              setDone(nextDone);
              commit({ done: nextDone, words, category: chosen, minutesText: minutes }, true);
            }}
          />
          Completed
        </label>
      )}
      <label className="cal-editor-field">
        Description
        <input
          autoFocus
          value={words}
          aria-invalid={wordsError ? true : undefined}
          aria-describedby={wordsError ? 'edit-task-words-error' : undefined}
          onChange={(event) => {
            const nextWords = event.target.value;
            setWords(nextWords);
            commit({ done, words: nextWords, category: chosen, minutesText: minutes }, false);
          }}
          placeholder="What the task is"
          data-testid="edit-task-text"
        />
        {wordsError && (
          <span id="edit-task-words-error" className="cal-editor-meta is-error">
            {wordsError}
          </span>
        )}
      </label>
      {(onAddSubtask || task.subtasks.length > 0) && (
        <div className="edit-task-subtasks" style={{ '--tone': toneOf(chosen) } as CSSProperties} data-testid="edit-task-subtasks">
          <div className="edit-task-subtasks-head">
            <span>Steps</span>
            {task.subtasks.length > 0 && (
              <small>
                {task.subtasks.filter((step) => step.done).length}/{task.subtasks.length}
              </small>
            )}
          </div>
          {task.subtasks.length > 0 && (
            <ul className="edit-task-subtask-list">
              {task.subtasks.map((step) => (
                <li key={step.line} className={step.done ? 'edit-subtask-item is-done' : 'edit-subtask-item'}>
                  <input
                    type="checkbox"
                    checked={step.done}
                    aria-label={step.label}
                    disabled={!onToggleSubtask}
                    onChange={() => onToggleSubtask?.(step)}
                  />
                  {onEditSubtask ? (
                    <input
                      type="text"
                      defaultValue={step.label}
                      aria-label={`Edit step ${step.label}`}
                      onBlur={(event) => {
                        const trimmed = event.currentTarget.value.trim();
                        if (trimmed && trimmed !== step.label) {
                          void onEditSubtask(step, trimmed).then((err) => err && setStepError(err));
                        }
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          event.currentTarget.blur();
                        }
                      }}
                    />
                  ) : (
                    <span>{step.label}</span>
                  )}
                  {onDeleteSubtask && (
                    <button
                      type="button"
                      className="edit-subtask-remove"
                      aria-label={`Delete step ${step.label}`}
                      onClick={() => void onDeleteSubtask(step).then((err) => err && setStepError(err))}
                    >
                      ×
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {onAddSubtask && (
            <div className="edit-subtask-add">
              <input
                type="text"
                value={newStep}
                disabled={stepBusy}
                placeholder="+ Add a step…"
                aria-label="Add step"
                onChange={(event) => setNewStep(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    const trimmed = newStep.trim();
                    if (!trimmed || stepBusy) return;
                    setStepBusy(true);
                    setStepError(undefined);
                    void onAddSubtask(trimmed).then((err) => {
                      setStepBusy(false);
                      if (err) setStepError(err);
                      else setNewStep('');
                    });
                  }
                }}
                data-testid="edit-task-subtask-input"
              />
              <button
                type="button"
                className="step-button"
                disabled={stepBusy || !newStep.trim()}
                onClick={() => {
                  const trimmed = newStep.trim();
                  if (!trimmed || stepBusy) return;
                  setStepBusy(true);
                  setStepError(undefined);
                  void onAddSubtask(trimmed).then((err) => {
                    setStepBusy(false);
                    if (err) setStepError(err);
                    else setNewStep('');
                  });
                }}
              >
                Add
              </button>
            </div>
          )}
          {stepError && <span className="cal-editor-meta is-error">{stepError}</span>}
        </div>
      )}
      <div className="composer-categories" role="radiogroup" aria-label="Category">
        {options.map((name) => (
          <button
            key={name}
            type="button"
            role="radio"
            aria-checked={name === chosen}
            className={name === chosen ? 'chip is-chosen' : 'chip'}
            style={{ '--tone': toneOf(name) } as CSSProperties}
            onClick={() => {
              setChosen(name);
              commit({ done, words, category: name, minutesText: minutes }, true);
              onCategoryChange?.(name);
            }}
            data-testid="edit-task-category"
            data-category={name}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="edit-task-minutes">
        <label className="cal-editor-field">
          Minutes spent
          <input
            value={minutes}
            inputMode="numeric"
            aria-invalid={number === undefined || undefined}
            onChange={(event) => {
              const nextMinutes = event.target.value;
              setMinutes(nextMinutes);
              commit({ done, words, category: chosen, minutesText: nextMinutes }, false);
            }}
            data-testid="edit-task-minutes"
          />
        </label>
        <span className={`cal-editor-meta${number === undefined ? ' is-error' : ''}`}>
          {number === undefined
            ? savedBase.minutes > 1440
              ? `Exceeds 24h (${formatMinutes(savedBase.minutes)}) — enter 0 to 1440 to fix`
              : 'Enter a whole number from 0 to 1440'
            : formatMinutes(number)}
        </span>
        {savedBase.minutes > 1440 && number === undefined && (
          <button
            type="button"
            className="step-button"
            data-testid="edit-task-reset-minutes"
            onClick={() => {
              setMinutes('0');
              commit({ done, words, category: chosen, minutesText: '0' }, true);
            }}
          >
            Set 0m
          </button>
        )}
        {[15, 30, 60].map((step) => (
          <button
            key={step}
            type="button"
            className="step-button"
            onClick={() => {
              const nextMinutes = String(Math.min(1440, (number ?? 0) + step));
              setMinutes(nextMinutes);
              commit({ done, words, category: chosen, minutesText: nextMinutes }, true);
            }}
          >
            +{step}
          </button>
        ))}
      </div>
      {task.blocks.length > 0 && (
        <div className="edit-task-blocks" data-testid="edit-task-blocks">
          <button
            type="button"
            className="edit-task-blocks-toggle"
            aria-expanded={sessionsOpen}
            aria-controls={sessionsPanelId}
            data-testid="edit-task-blocks-toggle"
            onClick={toggleSessions}
          >
            <span className="edit-task-blocks-label">Logged sessions</span>
            <span className="edit-task-blocks-summary">
              <small>
                {task.blocks.length} {task.blocks.length === 1 ? 'block' : 'blocks'} · {formatMinutes(task.blocks.reduce((sum, block) => sum + (block.end - block.start), 0))}
              </small>
              <svg className="edit-task-blocks-chevron" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                <path d="M3 4.5 6 7.5 9 4.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
          </button>
          <div
            id={sessionsPanelId}
            ref={sessionsPanelRef}
            className={`edit-task-blocks-panel${sessionsVisualOpen ? ' is-open' : ''}`}
            hidden={!sessionsOpen && sessionsSettledClosed}
            inert={!sessionsOpen}
            aria-hidden={!sessionsOpen}
            data-testid="edit-task-blocks-panel"
            onTransitionEnd={(event) => {
              if (event.target !== event.currentTarget || event.propertyName !== 'grid-template-rows') return;
              if (!sessionsOpen) {
                clearTimeout(closeTimerRef.current);
                setSessionsSettledClosed(true);
              }
            }}
          >
            <div className="edit-task-blocks-panel-inner">
              <ul ref={blockListRef} className="edit-task-block-list">
                {task.blocks.map((block, blockIndex) => {
                  const isEditing = editingBlockLine === block.line;
                  const label = formatTimeBlock(block);
                  return (
                    <li key={block.line} data-block-line={block.line} className="edit-block-item" data-testid="edit-task-block">
                      {isEditing ? (
                        <div className="edit-block-editor">
                          <input
                            type="text"
                            value={blockStartText}
                            disabled={blockBusy}
                            aria-label="Session start time"
                            placeholder="HH:MM"
                            onChange={(event) => setBlockStartText(event.target.value)}
                            data-testid="edit-block-start"
                          />
                          <span aria-hidden="true">–</span>
                          <input
                            type="text"
                            value={blockEndText}
                            disabled={blockBusy}
                            aria-label="Session end time"
                            placeholder="HH:MM"
                            onChange={(event) => setBlockEndText(event.target.value)}
                            data-testid="edit-block-end"
                          />
                          <button
                            type="button"
                            className="step-button"
                            disabled={blockBusy}
                            data-testid="edit-block-save"
                            onClick={() => {
                              if (!onEditBlock || blockBusy) return;
                              const startMin = parseClockInput(blockStartText);
                              const rawEnd = parseClockInput(blockEndText);
                              if (startMin === undefined || rawEnd === undefined) {
                                setBlockError('Use 24-hour HH:MM times (e.g. 23:39 and 00:39).');
                                return;
                              }
                              if (rawEnd === startMin) {
                                setBlockError('End time must differ from start time.');
                                return;
                              }
                              const endMin = rawEnd < startMin ? rawEnd + 24 * 60 : rawEnd;
                              setBlockBusy(true);
                              setBlockError(undefined);
                              void onEditBlock(block, startMin, endMin).then((err) => {
                                setBlockBusy(false);
                                if (err) {
                                  setBlockError(err);
                                } else {
                                  pendingBlockFocusRef.current = { kind: 'edit', line: block.line, index: blockIndex };
                                  setEditingBlockLine(undefined);
                                }
                              });
                            }}
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            className="quiet-chip"
                            disabled={blockBusy}
                            onClick={() => {
                              pendingBlockFocusRef.current = { kind: 'edit', line: block.line, index: blockIndex };
                              setEditingBlockLine(undefined);
                              setBlockError(undefined);
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <>
                          <span className="edit-block-range">{label}</span>
                          <small className="edit-block-duration">{formatMinutes(block.end - block.start)}</small>
                          <div className="edit-block-actions">
                            {onEditBlock && (
                              <button
                                type="button"
                                className="quiet-chip"
                                disabled={blockBusy}
                                aria-label={`Edit time block ${label}`}
                                data-testid="edit-block-btn"
                                onClick={() => {
                                  setEditingBlockLine(block.line);
                                  setBlockStartText(clock(block.start));
                                  setBlockEndText(clock(block.end));
                                  setBlockError(undefined);
                                }}
                              >
                                Edit
                              </button>
                            )}
                            {onDeleteBlock && (
                              <button
                                type="button"
                                className="edit-subtask-remove"
                                disabled={blockBusy}
                                aria-label={`Delete time block ${label}`}
                                data-testid="delete-block-btn"
                                onClick={() => {
                                  if (blockBusy) return;
                                  setBlockBusy(true);
                                  setBlockError(undefined);
                                  void onDeleteBlock(block).then((err) => {
                                    setBlockBusy(false);
                                    if (err) {
                                      setBlockError(err);
                                    } else {
                                      pendingBlockFocusRef.current = { kind: 'delete', index: blockIndex, deletedLine: block.line };
                                      if (editingBlockLine === block.line) setEditingBlockLine(undefined);
                                    }
                                  });
                                }}
                              >
                                ×
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
              {blockError && <span className="cal-editor-meta is-error" role="alert">{blockError}</span>}
            </div>
          </div>
        </div>
      )}
      {note && (
        <p className="cal-editor-meta" title={note}>
          {note.split('/').at(-1)}
        </p>
      )}
    </CalendarEditor>
  );
}

interface EventBaseline {
  title: string;
  notes: string;
}

/** An Apple Calendar event's title and description — saved automatically in real time. */
export function EditEvent({
  event,
  when,
  onCancel,
  onSave,
  onDelete,
  timing,
  calendarField,
  tracking,
}: {
  event: CalendarEvent;
  when: string;
  onCancel: () => void;
  onSave: (fields: { title?: string; notes?: string }, future?: boolean) => Promise<unknown>;
  onDelete?: (future?: boolean) => Promise<void>;
  timing?: ReactNode;
  calendarField?: ReactNode;
  tracking?: ReactNode;
}) {
  const initialBase: EventBaseline = { title: event.title, notes: event.notes ?? '' };
  const baseRef = useRef<EventBaseline>(initialBase);
  const [savedBase, setSavedBase] = useState<EventBaseline>(initialBase);

  const [title, setTitle] = useState(initialBase.title);
  const [notes, setNotes] = useState(initialBase.notes);

  const [future, setFuture] = useState(false);
  const [deleteFuture, setDeleteFuture] = useState(false);
  const autosave = useEditorAutosave(`event:${event.id}`);

  const commit = (next: EventBaseline) => {
    const base = baseRef.current;
    const draft = () => next.notes ? `${next.title}\n\n${next.notes}` : next.title;
    const changedTitle = next.title !== base.title;
    const changedNotes = next.notes !== base.notes;
    if (!changedTitle && !changedNotes && !autosave.isWriting()) {
      autosave.clearError();
      return;
    }
    if (changedTitle && !next.title.trim()) {
      autosave.keepInvalid(draft);
      return;
    }
    autosave.schedule({
      run: async () => {
        const liveBase = baseRef.current;
        const liveTitle = next.title !== liveBase.title;
        const liveNotes = next.notes !== liveBase.notes;
        if (!liveTitle && !liveNotes) return;
        if (liveTitle && !next.title.trim()) return;
        const changes = {
          title: liveTitle ? next.title.trim() : undefined,
          notes: liveNotes ? next.notes : undefined,
        };
        if (future) await onSave(changes, true);
        else await onSave(changes);
        baseRef.current = next;
        setSavedBase(next);
      },
      draft,
    });
  };

  const titleError = title !== savedBase.title && !title.trim() ? 'Enter a title to save.' : undefined;
  const deleteConfig: DeleteConfig | undefined = onDelete
    ? {
        title: `Delete “${savedBase.title || 'untitled'}”?`,
        note: deleteFuture ? 'This removes this occurrence and all future occurrences. Earlier ones stay in Calendar.' : event.recurring ? 'Only this occurrence is removed from Calendar.' : 'It goes from Calendar on every device.',
        onOpen: () => setDeleteFuture(false),
        extra: event.canEditFuture ? <label className="cal-delete-scope"><input type="checkbox" checked={deleteFuture} onChange={(e) => setDeleteFuture(e.target.checked)} /> Include future occurrences</label> : undefined,
        actions: [{ label: deleteFuture ? 'Delete this and future occurrences' : event.recurring ? 'Delete this occurrence' : 'Delete event', testId: 'edit-event-delete-confirm', run: () => onDelete(deleteFuture), discard: true, primary: true }],
      }
    : undefined;

  return (
    <CalendarEditor kind="event" when={when} onCancel={onCancel} autosave={autosave} invalid={Boolean(titleError)} deleteConfig={deleteConfig}>
      <label className="cal-editor-field">
        Title
        <input
          autoFocus
          value={title}
          readOnly={!event.writable}
          aria-invalid={titleError ? true : undefined}
          aria-describedby={titleError ? 'edit-event-title-error' : undefined}
          onChange={(e) => {
            const nextTitle = e.target.value;
            setTitle(nextTitle);
            commit({ title: nextTitle, notes });
          }}
          data-testid="edit-event-title"
        />
        {titleError && (
          <span id="edit-event-title-error" className="cal-editor-meta is-error">
            {titleError}
          </span>
        )}
      </label>
      <label className="cal-editor-field">
        Description
        <textarea
          rows={2}
          value={notes}
          readOnly={!event.writable}
          onChange={(e) => {
            const nextNotes = e.target.value;
            setNotes(nextNotes);
            commit({ title, notes: nextNotes });
          }}
          data-testid="edit-event-notes"
        />
      </label>
      {timing}
      {calendarField}
      {event.writable && event.canEditFuture && <div className="cal-event-scope">
        <label className="cal-editor-field" htmlFor="edit-event-scope">Apply title and description to</label>
        <Select
          id="edit-event-scope"
          aria-label="Apply title and description to"
          value={future ? 'future' : 'one'}
          onChange={(next) => setFuture(next === 'future')}
          options={[
            { value: 'one', label: 'This occurrence' },
            { value: 'future', label: 'This and future occurrences' },
          ]}
        />
      </div>}
      {!event.writable && !calendarField && <p className="cal-editor-meta">Read-only calendar</p>}
      {tracking}
    </CalendarEditor>
  );
}

/** Asks before a task leaves its note, saying what goes with it. */
export function DeleteTask({ task, onCancel, onConfirm }: { task: DayTask; onCancel: () => void; onConfirm: () => Promise<void> }) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string>();
  const close = () => { if (!deleting) onCancel(); };
  useEscape(close);
  const confirm = async () => {
    if (deleting) return;
    setDeleting(true);
    setError(undefined);
    try {
      await onConfirm();
      onCancel();
    } catch (err) {
      setError(reason(err));
      setDeleting(false);
    }
  };
  const blocks = task.blocks.length;
  const along = [task.minutes ? `its ${formatMinutes(task.minutes)}` : '', blocks ? `${blocks} time block${blocks === 1 ? '' : 's'}` : ''].filter(Boolean);
  return (
    <Layer>
      <div className="periodic-layer focus-menu-backdrop is-dim" onMouseDown={close}>
        <div className="new-task glass is-small" onMouseDown={stop} role="alertdialog" aria-label="Delete the task" data-testid="delete-task">
          <p className="kicker">Delete task</p>
          <p className="popover-words">Delete “{task.label || 'untitled'}”?</p>
          <p className="popover-note">It goes from the note{along.length ? `, with ${along.join(' and ')}` : ''}, and so does anything written under it.</p>
          {focusIdOf(task.text) && <p className="popover-note">Linked events are also removed from connected calendars.</p>}
          {error && <p className="note-warning" role="alert">{error}</p>}
          <div className="popover-actions">
            <button type="button" className="quiet-chip" onClick={close} disabled={deleting} autoFocus>
              Keep
            </button>
            <button type="button" className="primary-button" onClick={() => void confirm()} disabled={deleting} data-testid="delete-task-confirm">
              {deleting ? 'Deleting…' : 'Delete'}
            </button>
          </div>
        </div>
      </div>
    </Layer>
  );
}
