import type { EditorView } from '@codemirror/view';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LinkTarget } from '../../lib/completion';
import { parseTasks, toggleTask } from '../../lib/dashboard';
import { addDays, formatDate, today } from '../../lib/dates';
import { flushBeforeClose } from '../../lib/saving';
import { Editor } from '../Editor';
import { MobileEditorToolbar } from './MobileEditorToolbar';
import {
  extractPeriodicSummary,
  updatePeriodicSummary,
  type MobileHabitItem,
} from './mobileHabits';

export type MobilePeriod = 'day' | 'week' | 'month';
export type { MobileHabitItem };

const SAVE_DEBOUNCE_MS = 600;

export interface MobilePeriodicViewProps {
  period: MobilePeriod;
  date: Date;
  notePath: string;
  noteText: string;
  noteExists: boolean;
  habits: MobileHabitItem[];
  linkTargets: LinkTarget[];
  showPeriodSwitcher: boolean;
  onChangePeriod: (period: MobilePeriod) => void;
  onChangeDate: (next: Date) => void;
  onSaveText: (path: string, nextText: string, expected: string, exists: boolean) => Promise<void> | void;
  onToggleHabit?: (habitId: string) => void;
  onOpenWikiLink?: (target: string) => void;
}

function stepDate(date: Date, period: MobilePeriod, delta: number): Date {
  if (period === 'day') return addDays(date, delta);
  if (period === 'week') return addDays(date, delta * 7);
  return new Date(date.getFullYear(), date.getMonth() + delta, 1);
}

function formatPeriodHeading(date: Date, period: MobilePeriod): { title: string; subtitle: string } {
  if (period === 'day') {
    return {
      title: formatDate(date, 'dddd, D MMM'),
      subtitle: formatDate(date, 'YYYY-MM-DD'),
    };
  }
  if (period === 'week') {
    const end = addDays(date, 6);
    return {
      title: `Week of ${formatDate(date, 'D MMM')}`,
      subtitle: `${formatDate(date, 'D MMM')} – ${formatDate(end, 'D MMM YYYY')}`,
    };
  }
  return {
    title: formatDate(date, 'MMMM YYYY'),
    subtitle: 'Monthly Review',
  };
}

function isInsideHorizontalScrollable(target: EventTarget | null): boolean {
  let node = target instanceof HTMLElement ? target : null;
  while (node) {
    if (
      node.matches('pre, code, table, input, textarea, .mobile-habit-strip, .mobile-folder-pills, .cm-scroller')
    ) {
      return true;
    }
    if (node.scrollWidth > node.clientWidth + 2) {
      const style = typeof window !== 'undefined' ? window.getComputedStyle(node) : null;
      if (style && (style.overflowX === 'auto' || style.overflowX === 'scroll')) {
        return true;
      }
    }
    node = node.parentElement;
  }
  return false;
}

export function MobilePeriodicView({
  period,
  date,
  notePath,
  noteText,
  noteExists,
  habits,
  linkTargets,
  showPeriodSwitcher,
  onChangePeriod,
  onChangeDate,
  onSaveText,
  onToggleHabit,
  onOpenWikiLink,
}: MobilePeriodicViewProps) {
  const [editing, setEditing] = useState(false);
  const [editorView, setEditorView] = useState<EditorView | null>(null);
  const [draftText, setDraftText] = useState<string | null>(null);
  const [summaryDraft, setSummaryDraft] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  // Monotonic draft & save tracking refs keyed per path so navigation/unmount never drops edits
  const notePathRef = useRef(notePath);
  const savedByPathRef = useRef<Map<string, { text: string; exists: boolean }>>(
    new Map([[notePath, { text: noteText, exists: noteExists }]]),
  );
  const draftTextRef = useRef<string | null>(null);
  const summaryDraftRef = useRef<string | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const onSaveTextRef = useRef(onSaveText);
  useEffect(() => {
    onSaveTextRef.current = onSaveText;
  }, [onSaveText]);

  const enqueueSave = useCallback(
    (path: string, nextText: string): Promise<string | undefined> => {
      let failedPath: string | undefined;
      const run = saveChainRef.current.then(async () => {
        const entry = savedByPathRef.current.get(path) ?? { text: '', exists: false };
        if (nextText === entry.text && entry.exists) return;
        try {
          await onSaveTextRef.current(path, nextText, entry.text, entry.exists);
          savedByPathRef.current.set(path, { text: nextText, exists: true });
          setSaveError(null);
        } catch (error) {
          failedPath = path;
          setSaveError(error instanceof Error ? error.message : String(error));
        }
      });
      saveChainRef.current = run.catch(() => undefined);
      return run.then(() => failedPath);
    },
    [],
  );

  const flushPendingDrafts = useCallback(async (): Promise<string | undefined> => {
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const path = notePathRef.current;
    const saved = savedByPathRef.current.get(path)?.text ?? '';
    let next = draftTextRef.current ?? saved;
    let dirty = draftTextRef.current !== null && draftTextRef.current !== saved;

    if (summaryDraftRef.current !== null) {
      try {
        const withSummary = updatePeriodicSummary(next, summaryDraftRef.current);
        summaryDraftRef.current = null;
        if (withSummary !== next) {
          next = withSummary;
          dirty = true;
        }
      } catch (error) {
        setSaveError(error instanceof Error ? error.message : String(error));
        return path;
      }
    }

    if (!dirty) {
      draftTextRef.current = null;
      return undefined;
    }

    draftTextRef.current = null;
    return enqueueSave(path, next);
  }, [enqueueSave]);

  // Flush and reset local state whenever notePath switches
  useEffect(() => {
    if (notePathRef.current !== notePath) {
      void flushPendingDrafts();
      notePathRef.current = notePath;
      savedByPathRef.current.set(notePath, { text: noteText, exists: noteExists });
      draftTextRef.current = null;
      summaryDraftRef.current = null;
      setDraftText(null);
      setSummaryDraft(null);
      setSaveError(null);
    } else if (draftTextRef.current === null && saveTimerRef.current === null) {
      savedByPathRef.current.set(notePath, { text: noteText, exists: noteExists });
    }
  }, [notePath, noteText, noteExists, flushPendingDrafts]);

  // Flush on global flushBeforeClose, visibilitychange (iOS/Android app backgrounding), and unmount
  useEffect(() => {
    const unregister = flushBeforeClose(() => flushPendingDrafts(), 'note');
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushPendingDrafts();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      unregister();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      void flushPendingDrafts();
    };
  }, [flushPendingDrafts]);

  const effectiveText = draftText ?? noteText;
  const tasks = useMemo(
    () => parseTasks(effectiveText).filter((t) => !t.habit),
    [effectiveText],
  );
  const completedTasks = tasks.filter((t) => t.done).length;
  const completedHabits = habits.filter((h) => h.done).length;
  const summaryValue = summaryDraft ?? extractPeriodicSummary(effectiveText);
  const heading = formatPeriodHeading(date, period);
  const wordCount = useMemo(
    () => effectiveText.trim().split(/\s+/).filter(Boolean).length,
    [effectiveText],
  );

  const handleTouchStart = (event: React.TouchEvent) => {
    if (editing) return;
    if (isInsideHorizontalScrollable(event.target)) {
      touchStartRef.current = null;
      return;
    }
    const touch = event.touches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY ?? 0 };
  };

  const handleTouchEnd = (event: React.TouchEvent) => {
    if (!touchStartRef.current || editing) return;
    const endTouch = event.changedTouches[0];
    if (!endTouch) return;
    const dx = endTouch.clientX - touchStartRef.current.x;
    const dy = (endTouch.clientY ?? 0) - touchStartRef.current.y;
    touchStartRef.current = null;

    // Ignore if user has active text selection or vertical scroll dominates
    if (typeof window !== 'undefined' && window.getSelection()?.toString().trim()) {
      return;
    }
    if (Math.abs(dx) >= 56 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      void flushPendingDrafts();
      setDraftText(null);
      setSummaryDraft(null);
      onChangeDate(stepDate(date, period, dx < 0 ? 1 : -1));
    }
  };

  const handleToggleTask = (taskOffset: number, taskDone: boolean) => {
    try {
      const base = draftTextRef.current ?? effectiveText;
      const next = toggleTask(base, { offset: taskOffset, done: taskDone });
      draftTextRef.current = next;
      setDraftText(next);
      void flushPendingDrafts();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    }
  };

  const handleCommitSummary = () => {
    if (summaryDraftRef.current === null) return;
    try {
      const base = draftTextRef.current ?? effectiveText;
      const next = updatePeriodicSummary(base, summaryDraftRef.current);
      summaryDraftRef.current = null;
      setSummaryDraft(null);
      draftTextRef.current = next;
      setDraftText(next);
      void flushPendingDrafts();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    }
  };

  const handleBodyChange = useCallback(
    (next: string) => {
      draftTextRef.current = next;
      setDraftText(next);
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = setTimeout(() => {
        saveTimerRef.current = null;
        void flushPendingDrafts();
      }, SAVE_DEBOUNCE_MS);
    },
    [flushPendingDrafts],
  );

  const handleSaveDraft = () => {
    void flushPendingDrafts();
    setEditing(false);
  };

  const stepPrev = () => {
    void flushPendingDrafts();
    setDraftText(null);
    setSummaryDraft(null);
    onChangeDate(stepDate(date, period, -1));
  };

  const stepNext = () => {
    void flushPendingDrafts();
    setDraftText(null);
    setSummaryDraft(null);
    onChangeDate(stepDate(date, period, 1));
  };

  return (
    <section
      className="mobile-periodic"
      data-testid="mobile-periodic-view"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {showPeriodSwitcher && (
        <div className="mobile-segmented" role="tablist" aria-label="Periodic granularity" data-testid="mobile-period-switcher">
          {(['day', 'week', 'month'] as const).map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={period === item}
              className={`mobile-segmented-btn ${period === item ? 'is-active' : ''}`}
              onClick={() => {
                void flushPendingDrafts();
                setDraftText(null);
                setSummaryDraft(null);
                setEditing(false);
                onChangePeriod(item);
              }}
              data-testid={`mobile-period-${item}`}
            >
              {item === 'day' ? 'Daily' : item === 'week' ? 'Weekly' : 'Monthly'}
            </button>
          ))}
        </div>
      )}

      <div className="mobile-period-nav" data-testid="mobile-period-nav">
        <button type="button" className="mobile-icon-btn" aria-label="Previous period" onClick={stepPrev} data-testid="mobile-period-prev">
          ‹
        </button>
        <div className="mobile-period-label-wrap">
          <span className="mobile-period-label" data-testid="mobile-period-heading">
            {heading.title}
          </span>
          <span className="mobile-period-sub">{heading.subtitle}</span>
        </div>
        <button type="button" className="mobile-icon-btn" aria-label="Next period" onClick={stepNext} data-testid="mobile-period-next">
          ›
        </button>
      </div>

      {saveError && (
        <div className="vault-sync-notice is-error" role="alert" data-testid="mobile-periodic-save-error">
          <span>{saveError}</span>
        </div>
      )}

      {/* Activity Shelf */}
      <div className="mobile-card" data-testid="mobile-activity-shelf">
        <div className="mobile-card-head">
          <h3 className="mobile-card-title">Activity</h3>
          <button
            type="button"
            className="mobile-icon-btn"
            onClick={() => {
              void flushPendingDrafts();
              setDraftText(null);
              setSummaryDraft(null);
              onChangeDate(today());
            }}
          >
            Today
          </button>
        </div>
        <div className="mobile-activity-grid">
          <div className="mobile-stat-box">
            <span className="mobile-stat-value" data-testid="mobile-stat-tasks">
              {completedTasks}/{tasks.length}
            </span>
            <span className="mobile-stat-label">Tasks</span>
          </div>
          <div className="mobile-stat-box">
            <span className="mobile-stat-value">
              {completedHabits}/{habits.length}
            </span>
            <span className="mobile-stat-label">Habits</span>
          </div>
          <div className="mobile-stat-box">
            <span className="mobile-stat-value">{wordCount}</span>
            <span className="mobile-stat-label">Words</span>
          </div>
        </div>
      </div>

      {/* Instant In-Place Summary */}
      <div className="mobile-card">
        <div className="mobile-card-head">
          <h3 className="mobile-card-title">Summary</h3>
        </div>
        <input
          type="text"
          className="mobile-summary-input"
          placeholder="One-line highlight for this period…"
          aria-label="Period summary"
          value={summaryValue}
          onChange={(e) => {
            summaryDraftRef.current = e.target.value;
            setSummaryDraft(e.target.value);
          }}
          onBlur={handleCommitSummary}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleCommitSummary();
          }}
          data-testid="mobile-summary-input"
        />
      </div>

      {/* Fast Task Taps */}
      <div className="mobile-card">
        <div className="mobile-card-head">
          <h3 className="mobile-card-title">Tasks</h3>
        </div>
        {tasks.length > 0 ? (
          <ul className="mobile-task-list" data-testid="mobile-task-list">
            {tasks.map((task) => (
              <li className="mobile-task-row" key={`${task.line}-${task.offset}`}>
                <button
                  type="button"
                  className={`mobile-task-check ${task.done ? 'is-done' : ''}`}
                  aria-label={task.done ? `Mark ${task.text} incomplete` : `Complete ${task.text}`}
                  aria-pressed={task.done}
                  onClick={() => handleToggleTask(task.offset, task.done)}
                  data-testid={`mobile-task-toggle-${task.line}`}
                >
                  {task.done ? '✓' : ''}
                </button>
                <span className={`mobile-task-text ${task.done ? 'is-done' : ''}`}>{task.text}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="vault-sync-notice">No tasks in this note yet. Tap + below to capture one.</p>
        )}
      </div>

      {/* Fast Habit Taps */}
      {habits.length > 0 && (
        <div className="mobile-card">
          <div className="mobile-card-head">
            <h3 className="mobile-card-title">Habits</h3>
          </div>
          <div className="mobile-habit-strip" data-testid="mobile-habit-strip">
            {habits.map((habit) => (
              <button
                key={habit.id}
                type="button"
                className={`mobile-habit-chip ${habit.done ? 'is-done' : ''}`}
                aria-pressed={habit.done}
                onClick={() => onToggleHabit?.(habit.id)}
              >
                <span aria-hidden="true">{habit.done ? '✓' : '○'}</span>
                <span>{habit.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Markdown Note Body & Touch Editor */}
      <div className="mobile-card">
        <div className="mobile-card-head">
          <h3 className="mobile-card-title">{notePath.split('/').pop()?.replace(/\.md$/i, '') ?? 'Note'}</h3>
          <button
            type="button"
            className="mobile-icon-btn is-accent"
            onClick={() => (editing ? handleSaveDraft() : setEditing(true))}
            data-testid="mobile-periodic-edit-toggle"
          >
            {editing ? 'Done' : 'Edit'}
          </button>
        </div>

        <div
          className="mobile-editor-wrap"
          onClick={(event) => {
            if (editing) return;
            const target = event.target as HTMLElement | null;
            if (target?.closest('a, button, .cm-link, .cm-wikilink, .cm-note-link, [data-wikilink]')) {
              return;
            }
            setEditing(true);
          }}
        >
          <Editor
            key={notePath}
            initial={effectiveText}
            lineSeparator={effectiveText.includes('\r\n') ? '\r\n' : '\n'}
            live={!editing}
            passive={!editing}
            linkTargets={linkTargets}
            onOpenWikiLink={onOpenWikiLink}
            onViewReady={setEditorView}
            onChange={handleBodyChange}
            placeholder={`Write your ${period} note…`}
          />
        </div>
      </div>

      <MobileEditorToolbar view={editorView} visible={editing} onDone={handleSaveDraft} />
    </section>
  );
}
