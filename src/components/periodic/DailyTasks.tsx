import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { formatMinutes, type Day, type DaySubtask, type DayTask } from '../../lib/day';
import { textIdentity } from '../../lib/text';
import { useTaskColor } from '../CategoryColors';
import { formatSeconds, shownSeconds, type SessionTime } from '../../lib/timer';
import { useNow } from '../calendar/useNow';
import { primeChime } from '../calendar/chime';
import type { PeriodicActions, PeriodicSpec } from './types';
import './dailyTasks.css';

export type TaskMenuOpen =
  | { kind: 'menu'; x: number; y: number; task: DayTask }
  | { kind: 'edit'; task: DayTask }
  | { kind: 'delete'; task: DayTask };

interface TasksTabProps {
  day: Day;
  spec: PeriodicSpec;
  actions: PeriodicActions;
  isToday: boolean;
  onOpenMenu: (open: TaskMenuOpen) => void;
}

/** Redesigned Daily Note Tasks tab: full-width progressive-disclosure composer + editorial task sheets with inline subtasks. */
export function DailyTasksView({ day, spec, actions, isToday, onOpenMenu }: TasksTabProps) {
  const [completedOpen, setCompletedOpen] = useState(true);
  const categories = spec.categories.filter((cat) => !spec.calendarOnlyCategories?.includes(textIdentity(cat)));
  const canCompose = categories.length > 0 || !spec.calendarOnlyCategories?.length;
  const openTasks = useMemo(() => day.tasks.filter((task) => !task.done), [day.tasks]);
  const completedTasks = useMemo(() => day.tasks.filter((task) => task.done), [day.tasks]);

  const openLogged = openTasks.reduce((sum, t) => sum + (t.minutes ?? 0), 0);
  const totalLogged = day.totals.logged;
  const totalXp = Math.round(day.totals.xp);
  const summaryParts = [
    totalLogged > 0 ? `${formatMinutes(totalLogged)} logged` : '',
    totalXp > 0 ? `${totalXp} XP` : '',
  ].filter(Boolean);

  return (
    <div className="tasks-tab" data-testid="tasks-tab">
      {canCompose && <TaskComposer categories={categories} onAdd={actions.onAddTask} />}

      {day.tasks.length === 0 ? (
        <div className="tasks-empty glass" data-testid="tasks-empty">
          <p className="kicker">No tasks yet</p>
          <p className="tasks-empty-copy">{canCompose ? 'Add a task above. It saves directly under the note’s Tasks heading.' : 'All configured categories are calendar only.'}</p>
        </div>
      ) : (
        <>
          {openTasks.length > 0 ? (
            <section className="tasks-group" aria-label="Open tasks">
              <div className="tasks-group-head">
                <span className="tasks-group-title">
                  <span className="kicker">Open</span>
                  <span className="tasks-group-count">{openTasks.length}</span>
                </span>
                {(summaryParts.length > 0 || openLogged > 0) && <span className="tasks-group-meta">{summaryParts.join(' · ')}</span>}
              </div>
              <ul className="tasks-sheet glass">
                {openTasks.map((task) => (
                  <TaskItem
                    key={task.line}
                    task={task}
                    isToday={isToday}
                    actions={actions}
                    onOpenMenu={onOpenMenu}
                  />
                ))}
              </ul>
            </section>
          ) : (
            <p className="tasks-all-done" data-testid="tasks-all-done">
              All tasks done for today.
            </p>
          )}

          {completedTasks.length > 0 && (
            <section className="tasks-group" aria-label="Completed tasks">
              <div className="tasks-group-head">
                <button
                  type="button"
                  className="tasks-completed-toggle"
                  aria-expanded={completedOpen}
                  onClick={() => setCompletedOpen((open) => !open)}
                  data-testid="tasks-completed-toggle"
                >
                  <svg className={completedOpen ? 'tasks-chevron is-open' : 'tasks-chevron'} width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M3.2 1.8 6.8 5 3.2 8.2" />
                  </svg>
                  <span className="kicker">Completed</span>
                  <span className="tasks-group-count">{completedTasks.length}</span>
                </button>
              </div>
              {completedOpen && (
                <ul className="tasks-sheet glass is-completed">
                  {completedTasks.map((task) => (
                    <TaskItem
                      key={task.line}
                      task={task}
                      isToday={isToday}
                      actions={actions}
                      onOpenMenu={onOpenMenu}
                    />
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}

/** Compact full-width task bar with floating Liquid Glass category popover and optional inline draft steps. */
function TaskComposer({
  categories,
  onAdd,
}: {
  categories: string[];
  onAdd: PeriodicActions['onAddTask'];
}) {
  const taskColor = useTaskColor();
  const inputRef = useRef<HTMLInputElement>(null);
  const stepInputRef = useRef<HTMLInputElement>(null);
  const pickerRef = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState(categories[0] ?? 'code');
  const [words, setWords] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [stepsOpen, setStepsOpen] = useState(false);
  const [steps, setSteps] = useState<string[]>([]);
  const [stepDraft, setStepDraft] = useState('');

  const activeCategory = categories.includes(chosen) ? chosen : (categories[0] ?? chosen);
  const tone = taskColor(activeCategory);

  useEffect(() => {
    if (!pickerOpen) return;
    const onPointer = (event: PointerEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) setPickerOpen(false);
    };
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        setPickerOpen(false);
        inputRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [pickerOpen]);

  const submitAll = () => {
    if (!words.trim()) return;
    const allSteps = [...steps, stepDraft.trim()].filter(Boolean);
    if (allSteps.length > 0) onAdd(activeCategory, words, undefined, allSteps);
    else onAdd(activeCategory, words);
    setWords('');
    setSteps([]);
    setStepDraft('');
    setStepsOpen(false);
    setPickerOpen(false);
    inputRef.current?.focus({ preventScroll: true });
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    submitAll();
  };

  const selectCategory = (name: string) => {
    setChosen(name);
    setPickerOpen(false);
    inputRef.current?.focus({ preventScroll: true });
  };

  const cycleCategory = (delta: number) => {
    if (!categories.length) return;
    const current = Math.max(0, categories.indexOf(activeCategory));
    const next = categories[(current + delta + categories.length) % categories.length]!;
    setChosen(next);
  };

  const commitDraftStep = () => {
    const trimmed = stepDraft.trim();
    if (!trimmed) return false;
    setSteps((prev) => [...prev, trimmed]);
    setStepDraft('');
    return true;
  };

  const handleStepKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submitAll();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!commitDraftStep() && words.trim()) submitAll();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      if (stepDraft) setStepDraft('');
      else {
        if (steps.length === 0) setStepsOpen(false);
        inputRef.current?.focus({ preventScroll: true });
      }
    }
  };

  const stepCount = steps.length + (stepDraft.trim() ? 1 : 0);

  return (
    <form className="tasks-composer glass" onSubmit={handleSubmit} data-testid="composer">
      <div className="tasks-composer-bar">
        <span className={words.trim() ? 'tasks-composer-plus is-active' : 'tasks-composer-plus'} aria-hidden="true">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
            <path d="M8 3.2v9.6M3.2 8h9.6" />
          </svg>
        </span>

        <input
          ref={inputRef}
          autoFocus
          value={words}
          onChange={(event) => setWords(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' && (event.altKey || !words)) {
              event.preventDefault();
              setPickerOpen(true);
            } else if (event.key === 'Enter' && event.shiftKey) {
              event.preventDefault();
              setStepsOpen(true);
              setTimeout(() => stepInputRef.current?.focus({ preventScroll: true }), 0);
            }
          }}
          placeholder="Add a task…"
          aria-label="Task"
          className="tasks-composer-input"
          data-testid="composer-text"
        />

        <div className="tasks-composer-controls">
          <div className="tasks-category-anchor" ref={pickerRef}>
            <button
              type="button"
              className="tasks-category-trigger"
              style={{ '--tone': tone } as CSSProperties}
              aria-haspopup="true"
              aria-expanded={pickerOpen}
              aria-label={`Category: ${activeCategory}`}
              onClick={() => setPickerOpen((open) => !open)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  setPickerOpen(true);
                } else if (event.key === 'ArrowRight') {
                  event.preventDefault();
                  cycleCategory(1);
                } else if (event.key === 'ArrowLeft') {
                  event.preventDefault();
                  cycleCategory(-1);
                }
              }}
              data-testid="composer-category-trigger"
            >
              <span className="tasks-category-dot" aria-hidden="true" />
              <span className="tasks-category-trigger-name">{activeCategory}</span>
              <svg className={pickerOpen ? 'tasks-trigger-chevron is-open' : 'tasks-trigger-chevron'} width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2 3.5 5 6.5 8 3.5" />
              </svg>
            </button>

            {pickerOpen && (
              <div className="composer-category-menu" data-testid="composer-category-menu">
                <div className="composer-category-menu-head">
                  <span>Category</span>
                </div>
                <div className="composer-category-options" role="radiogroup" aria-label="Category">
                  {categories.map((name, index) => {
                    const color = taskColor(name);
                    const isChosen = name === activeCategory;
                    return (
                      <button
                        key={name}
                        type="button"
                        role="radio"
                        aria-checked={isChosen}
                        tabIndex={isChosen ? 0 : -1}
                        className={isChosen ? 'composer-cat-option is-chosen' : 'composer-cat-option'}
                        style={{ '--tone': color } as CSSProperties}
                        onClick={() => selectCategory(name)}
                        onKeyDown={(event) => {
                          const dir =
                            event.key === 'ArrowRight' || event.key === 'ArrowDown'
                              ? 1
                              : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
                                ? -1
                                : 0;
                          if (!dir) return;
                          event.preventDefault();
                          const next = (index + dir + categories.length) % categories.length;
                          setChosen(categories[next]!);
                          event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
                        }}
                        data-testid="composer-category"
                        data-category={name}
                      >
                        <span className="tasks-category-dot" aria-hidden="true" />
                        <span className="composer-cat-name">{name}</span>
                        {isChosen && <span className="composer-cat-check" aria-hidden="true">✓</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            className={stepsOpen || stepCount > 0 ? 'tasks-steps-toggle is-active' : 'tasks-steps-toggle'}
            aria-expanded={stepsOpen}
            onClick={() => {
              const next = !stepsOpen;
              setStepsOpen(next);
              if (next) setTimeout(() => stepInputRef.current?.focus({ preventScroll: true }), 0);
            }}
            data-testid="composer-steps-toggle"
          >
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2.5 4.2 4 5.7l2.5-2.7M8.5 4.5h5M2.5 8.5h1.5M8.5 8.5h5M2.5 12.2h1.5M8.5 12.2h5" />
            </svg>
            <span>{stepCount > 0 ? `Steps · ${stepCount}` : 'Steps'}</span>
          </button>

          <span className="tasks-composer-sep" aria-hidden="true" />

          <button type="submit" className="tasks-composer-submit" disabled={!words.trim()} data-testid="composer-add">
            Add task
          </button>
        </div>
      </div>

      {stepsOpen && (
        <div className="tasks-composer-steps" data-testid="composer-steps">
          {steps.map((step, index) => (
            <div key={`${index}:${step}`} className="composer-step-row">
              <span className="composer-step-bullet" aria-hidden="true" />
              <input
                value={step}
                aria-label={`Step ${index + 1}`}
                className="composer-step-edit"
                onChange={(event) => setSteps((prev) => prev.map((item, i) => (i === index ? event.target.value : item)))}
                onBlur={() => setSteps((prev) => prev.filter((item) => item.trim()))}
              />
              <button
                type="button"
                className="subtask-delete"
                aria-label={`Remove step ${step}`}
                onClick={() => setSteps((prev) => prev.filter((_, i) => i !== index))}
              >
                ×
              </button>
            </div>
          ))}
          <div className="composer-step-add">
            <span className="composer-step-plus" aria-hidden="true">+</span>
            <input
              ref={stepInputRef}
              value={stepDraft}
              onChange={(event) => setStepDraft(event.target.value)}
              onKeyDown={handleStepKeyDown}
              placeholder="Add an actionable step… (Enter to add)"
              aria-label="New step"
              className="composer-step-input"
              data-testid="composer-step-input"
            />
            {stepDraft.trim() && (
              <button type="button" className="subtask-add-chip" onClick={() => commitDraftStep()}>
                Add
              </button>
            )}
          </div>
        </div>
      )}
    </form>
  );
}

export function TaskFocusTime({ session }: { session: SessionTime }) {
  const paused = session.pausedAt !== undefined;
  const now = useNow(!paused, 1000);
  const label = paused ? 'Focus paused' : session.planned ? 'Pomodoro remaining' : 'Focus elapsed';
  return <span className="task-focus-time" role="timer" aria-label={label} title={label} data-testid="task-focus-time">
    {paused && 'Paused '}{formatSeconds(shownSeconds(session, now))}
  </span>;
}

/** One full-width task row inside `.tasks-sheet`, with inline hover/focus actions and an expandable subtask tree. */
function TaskItem({
  task,
  isToday,
  actions,
  onOpenMenu,
}: {
  task: DayTask;
  isToday: boolean;
  actions: PeriodicActions;
  onOpenMenu: (open: TaskMenuOpen) => void;
}) {
  const taskColor = useTaskColor();
  const color = taskColor(task.category?.name);
  const xp = Math.round(task.earnedXp ?? (task.minutes ?? 0) * (task.category?.multiplier ?? 1));
  const [collapsed, setCollapsed] = useState(task.done);
  const [addingStep, setAddingStep] = useState(false);
  const [newStep, setNewStep] = useState('');
  const [stepError, setStepError] = useState<string>();
  const [savingStep, setSavingStep] = useState(false);
  const addInputRef = useRef<HTMLInputElement>(null);

  const subtasks = task.subtasks;
  const doneSteps = subtasks.filter((item) => item.done).length;
  const totalSteps = subtasks.length;
  const showTree = (totalSteps > 0 && !collapsed) || addingStep;
  const canSubtask = Boolean(actions.onAddSubtask);
  const focus = actions.activeFocus?.line === task.line ? actions.activeFocus.session : undefined;

  const openMenuAt = (event: MouseEvent) => {
    event.preventDefault();
    onOpenMenu({ kind: 'menu', x: event.clientX, y: event.clientY, task });
  };

  const openMenuFromButton = (event: MouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    onOpenMenu({ kind: 'menu', x: rect.left, y: rect.bottom + 6, task });
  };

  const startAddingStep = () => {
    setCollapsed(false);
    setAddingStep(true);
    setStepError(undefined);
    setTimeout(() => addInputRef.current?.focus({ preventScroll: true }), 0);
  };

  const submitNewStep = async () => {
    const trimmed = newStep.trim();
    if (!trimmed) {
      setAddingStep(false);
      setStepError(undefined);
      return;
    }
    if (!actions.onAddSubtask || savingStep) return;
    setSavingStep(true);
    setStepError(undefined);
    const problem = await actions.onAddSubtask(task, trimmed);
    setSavingStep(false);
    if (problem) {
      setStepError(problem);
      return;
    }
    setNewStep('');
    addInputRef.current?.focus({ preventScroll: true });
  };

  const progressRatio = totalSteps > 0 ? doneSteps / totalSteps : 0;
  const ringCircumference = 2 * Math.PI * 4;

  return (
    <li
      className={task.done ? 'task-item is-done' : 'task-item'}
      style={{ '--tone': color } as CSSProperties}
      onContextMenu={openMenuAt}
      data-testid="task-card"
      data-line={task.line}
    >
      <div className="task-item-main">
        <input
          type="checkbox"
          className="tick task-item-tick"
          checked={task.done}
          aria-label={task.label || 'untitled task'}
          onChange={() => actions.onToggle(task)}
          data-testid="task-card-tick"
          data-line={task.line}
        />

        <div className="task-item-body">
          <div className="task-item-title-line">
            <span className="task-item-title">{task.label || <span className="faint">untitled</span>}</span>
            {totalSteps > 0 && (
              <button
                type="button"
                className={doneSteps === totalSteps ? 'task-subtask-progress is-complete' : 'task-subtask-progress'}
                aria-expanded={!collapsed}
                aria-label={`${doneSteps} of ${totalSteps} steps complete`}
                onClick={() => setCollapsed((prev) => !prev)}
                data-testid="task-subtasks-toggle"
              >
                <svg className="task-subtask-ring" width="11" height="11" viewBox="0 0 11 11" aria-hidden="true">
                  <circle cx="5.5" cy="5.5" r="4" fill="none" stroke="currentColor" strokeOpacity="0.24" strokeWidth="1.5" />
                  <circle
                    cx="5.5"
                    cy="5.5"
                    r="4"
                    fill="none"
                    stroke="var(--tone)"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeDasharray={`${ringCircumference * progressRatio} ${ringCircumference}`}
                    transform="rotate(-90 5.5 5.5)"
                  />
                </svg>
                <span>
                  {doneSteps}/{totalSteps}
                </span>
                <svg className={collapsed ? 'tasks-chevron' : 'tasks-chevron is-open'} width="8" height="8" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M3.2 1.8 6.8 5 3.2 8.2" />
                </svg>
              </button>
            )}
          </div>
        </div>

        <div className="task-item-right">
          {focus && <TaskFocusTime session={focus} />}
          <div className="task-item-actions">
            {canSubtask && (
              <button
                type="button"
                className="task-action-btn"
                title="Add step"
                aria-label={`Add step to ${task.label || 'task'}`}
                onClick={startAddingStep}
                data-testid="task-add-subtask"
              >
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
                  <path d="M8 3.2v9.6M3.2 8h9.6" />
                </svg>
              </button>
            )}
            {isToday && actions.focusEnabled !== false && !focus && !task.done && (
              <button
                type="button"
                className="task-action-btn is-focus"
                title="Start Pomodoro focus"
                aria-label={`Focus on ${task.label || 'task'}`}
                onClick={() => {
                  primeChime();
                  actions.onFocus({ line: task.line, label: task.label, category: task.category?.name }, { mode: 'pomodoro' });
                }}
                data-testid="task-quick-focus"
              >
                <svg width="11" height="11" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                  <path d="M4.8 3.4a.85.85 0 0 1 1.32-.71l6.4 4.6a.85.85 0 0 1 0 1.42l-6.4 4.6a.85.85 0 0 1-1.32-.71z" />
                </svg>
              </button>
            )}
            <button
              type="button"
              className="task-action-btn"
              title="More actions"
              aria-label={`Actions for ${task.label || 'task'}`}
              onClick={openMenuFromButton}
              data-testid="task-more"
            >
              <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <circle cx="3.5" cy="8" r="1.25" />
                <circle cx="8" cy="8" r="1.25" />
                <circle cx="12.5" cy="8" r="1.25" />
              </svg>
            </button>
          </div>

          {task.category && (
            <span className="task-item-chip">
              <i aria-hidden="true" />
              {task.category.name}
            </span>
          )}

          <div className="task-item-minutes">
            <TaskMinutes value={task.minutes} onSet={(minutes) => actions.onSetMinutes(task, minutes)} />
          </div>

          <span className={xp > 0 ? 'task-item-xp' : 'task-item-xp is-zero'}>{xp > 0 ? `${xp} XP` : '—'}</span>
        </div>
      </div>

      {showTree && (
        <div className="task-subtasks" data-testid="task-subtasks">
          {subtasks.length > 0 && (
            <ul className="subtask-list">
              {subtasks.map((subtask) => (
                <SubtaskRow
                  key={subtask.line}
                  subtask={subtask}
                  onToggle={actions.onToggleSubtask}
                  onEdit={actions.onEditSubtask}
                  onDelete={actions.onDeleteSubtask}
                />
              ))}
            </ul>
          )}

          {addingStep ? (
            <div className="subtask-add-wrap">
              <div className="subtask-add-row">
                <span className="subtask-add-circle" aria-hidden="true" />
                <input
                  ref={addInputRef}
                  autoFocus
                  value={newStep}
                  disabled={savingStep}
                  onChange={(event) => setNewStep(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      void submitNewStep();
                    } else if (event.key === 'Escape') {
                      event.preventDefault();
                      setAddingStep(false);
                      setNewStep('');
                      setStepError(undefined);
                    }
                  }}
                  placeholder="Add a step…"
                  aria-label="New subtask"
                  className="subtask-add-input"
                  data-testid="subtask-add-input"
                />
                <button
                  type="button"
                  className="subtask-add-chip"
                  disabled={savingStep || !newStep.trim()}
                  onClick={() => void submitNewStep()}
                  data-testid="subtask-add-save"
                >
                  Add
                </button>
                <button
                  type="button"
                  className="subtask-delete is-visible"
                  aria-label="Cancel adding step"
                  onClick={() => {
                    setAddingStep(false);
                    setNewStep('');
                    setStepError(undefined);
                  }}
                >
                  ×
                </button>
              </div>
              {stepError && (
                <p className="subtask-error" role="alert">
                  {stepError}
                </p>
              )}
            </div>
          ) : (
            canSubtask &&
            !task.done && (
              <button type="button" className="subtask-inline-trigger" onClick={startAddingStep} data-testid="subtask-inline-add">
                + Add step
              </button>
            )
          )}
        </div>
      )}
    </li>
  );
}

/** One interactive checklist step inside a task's subtask tree. */
function SubtaskRow({
  subtask,
  onToggle,
  onEdit,
  onDelete,
}: {
  subtask: DaySubtask;
  onToggle?: (subtask: DaySubtask) => void;
  onEdit?: (subtask: DaySubtask, words: string) => Promise<string | undefined>;
  onDelete?: (subtask: DaySubtask) => Promise<string | undefined>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(subtask.label);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  const commit = async () => {
    const trimmed = draft.trim();
    if (!trimmed || trimmed === subtask.label) {
      setEditing(false);
      setDraft(subtask.label);
      setError(undefined);
      return;
    }
    if (!onEdit || busy) return;
    setBusy(true);
    setError(undefined);
    const problem = await onEdit(subtask, trimmed);
    setBusy(false);
    if (problem) {
      setError(problem);
      return;
    }
    setEditing(false);
  };

  const remove = async () => {
    if (!onDelete || busy) return;
    setBusy(true);
    const problem = await onDelete(subtask);
    setBusy(false);
    if (problem) setError(problem);
  };

  return (
    <li className={subtask.done ? 'subtask-row is-done' : 'subtask-row'} data-testid="subtask-row" data-line={subtask.line}>
      <input
        type="checkbox"
        className="subtask-tick"
        checked={subtask.done}
        aria-label={subtask.label}
        onChange={() => onToggle?.(subtask)}
        data-testid="subtask-tick"
      />
      {editing ? (
        <input
          autoFocus
          value={draft}
          disabled={busy}
          aria-label="Edit step"
          className="subtask-edit-input"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => void commit()}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void commit();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              setEditing(false);
              setDraft(subtask.label);
              setError(undefined);
            }
          }}
          data-testid="subtask-edit-input"
        />
      ) : (
        <button
          type="button"
          className="subtask-label"
          onClick={() => {
            if (!onEdit) return;
            setDraft(subtask.label);
            setEditing(true);
          }}
          title={onEdit ? 'Click to edit step' : undefined}
        >
          {subtask.label}
        </button>
      )}
      {onDelete && !editing && (
        <button
          type="button"
          className="subtask-delete"
          disabled={busy}
          aria-label={`Delete step ${subtask.label}`}
          onClick={() => void remove()}
          data-testid="subtask-delete"
        >
          ×
        </button>
      )}
      {error && (
        <span className="subtask-error" role="alert">
          {error}
        </span>
      )}
    </li>
  );
}

/** Inline minutes editor preserved cleanly inside the right metadata column. */
function TaskMinutes({ value, onSet }: { value?: number; onSet: (minutes: number) => void }) {
  const [draft, setDraft] = useState<string>();
  const [problem, setProblem] = useState(false);
  const current = value ?? 0;
  if (draft === undefined) {
    return (
      <button
        type="button"
        className={current ? 'minutes-button has-value' : 'minutes-button'}
        onClick={() => setDraft(current ? String(current) : '')}
        title="Set the minutes spent on this task"
        data-testid="task-minutes"
      >
        {current ? formatMinutes(current) : '+ min'}
      </button>
    );
  }
  const commit = (text: string, allowUnchangedOverMax = false) => {
    const trimmed = text.trim();
    if (allowUnchangedOverMax && current > 1440 && trimmed === String(current)) {
      setDraft(undefined);
      setProblem(false);
      return;
    }
    const number = Number(trimmed);
    if (trimmed === '' || !Number.isInteger(number) || number < 0 || number > 1440) {
      setProblem(true);
      return;
    }
    setDraft(undefined);
    setProblem(false);
    if (number !== current) onSet(number);
  };
  return (
    <span className="minutes-edit">
      <input
        autoFocus
        value={draft}
        inputMode="numeric"
        placeholder="min"
        aria-label="Minutes spent"
        aria-invalid={problem || undefined}
        title={problem ? 'Minutes are a whole number from 0 to 1440.' : undefined}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={(event) => {
          if (event.relatedTarget instanceof HTMLElement && event.relatedTarget.dataset.minutesStep) return;
          commit(draft, true);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit(draft);
          if (event.key === 'Escape') {
            setDraft(undefined);
            setProblem(false);
          }
        }}
        data-testid="task-minutes-field"
      />
      <span className="faint">min</span>
      {current > 1440 && (
        <button type="button" className="step-button" data-minutes-step="0" data-testid="task-minutes-reset" onClick={() => commit('0')}>
          0m
        </button>
      )}
      {[15, 30, 60].map((step) => (
        <button key={step} type="button" className="step-button" data-minutes-step={step} onClick={() => commit(String(Math.min(1440, (Number(draft) || Math.min(1440, current)) + step)))}>
          +{step}
        </button>
      ))}
    </span>
  );
}
