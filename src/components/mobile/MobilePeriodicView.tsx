import type { EditorView } from '@codemirror/view';
import { useMemo, useRef, useState } from 'react';
import { addDays, formatDate } from '../../lib/dates';
import type { LinkTarget } from '../../lib/completion';
import { Editor } from '../Editor';
import { MobileEditorToolbar } from './MobileEditorToolbar';

export type MobilePeriod = 'day' | 'week' | 'month';

export interface MobileHabitItem {
  id: string;
  name: string;
  done: boolean;
}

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

interface ParsedTask {
  lineIndex: number;
  done: boolean;
  label: string;
}

function parseChecklistTasks(markdown: string): ParsedTask[] {
  const lines = markdown.split(/\r?\n/);
  const tasks: ParsedTask[] = [];
  lines.forEach((line, index) => {
    const match = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/.exec(line);
    if (match) {
      tasks.push({
        lineIndex: index,
        done: (match[1] ?? '').toLowerCase() === 'x',
        label: (match[2] ?? '').trim(),
      });
    }
  });
  return tasks;
}

function toggleTaskLine(markdown: string, lineIndex: number): string {
  const sep = markdown.includes('\r\n') ? '\r\n' : '\n';
  const lines = markdown.split(/\r?\n/);
  const current = lines[lineIndex];
  if (current === undefined) return markdown;
  lines[lineIndex] = current.replace(/^(\s*[-*]\s+\[)([ xX])(\]\s+)/, (_, pre: string, mark: string, post: string) =>
    `${pre}${mark.toLowerCase() === 'x' ? ' ' : 'x'}${post}`,
  );
  return lines.join(sep);
}

function extractSummary(markdown: string): string {
  const match = /^summary:\s*(.*)$/m.exec(markdown);
  return match ? (match[1] ?? '').trim().replace(/^["']|["']$/g, '') : '';
}

function updateSummary(markdown: string, summary: string): string {
  const clean = summary.replace(/[\r\n]+/g, ' ').trim();
  if (/^---\r?\n/.test(markdown)) {
    if (/^summary:\s*.*$/m.test(markdown)) {
      return markdown.replace(/^summary:\s*.*$/m, `summary: ${clean}`);
    }
    return markdown.replace(/^---\r?\n/, `---\nsummary: ${clean}\n`);
  }
  return `---\nsummary: ${clean}\n---\n\n${markdown}`;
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
  const touchStartX = useRef<number | null>(null);

  const effectiveText = draftText ?? noteText;
  const tasks = useMemo(() => parseChecklistTasks(effectiveText), [effectiveText]);
  const completedTasks = tasks.filter((t) => t.done).length;
  const completedHabits = habits.filter((h) => h.done).length;
  const summaryValue = summaryDraft ?? extractSummary(effectiveText);
  const heading = formatPeriodHeading(date, period);
  const wordCount = useMemo(
    () => effectiveText.trim().split(/\s+/).filter(Boolean).length,
    [effectiveText],
  );

  const handleTouchStart = (event: React.TouchEvent) => {
    touchStartX.current = event.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (event: React.TouchEvent) => {
    if (touchStartX.current === null || editing) return;
    const endX = event.changedTouches[0]?.clientX;
    if (endX === undefined) return;
    const dx = endX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(dx) >= 56) {
      setDraftText(null);
      setSummaryDraft(null);
      onChangeDate(stepDate(date, period, dx < 0 ? 1 : -1));
    }
  };

  const handleToggleTask = (lineIndex: number) => {
    const next = toggleTaskLine(effectiveText, lineIndex);
    setDraftText(next);
    void onSaveText(notePath, next, noteText, noteExists);
  };

  const handleCommitSummary = () => {
    if (summaryDraft === null) return;
    const next = updateSummary(effectiveText, summaryDraft);
    setDraftText(next);
    setSummaryDraft(null);
    void onSaveText(notePath, next, noteText, noteExists);
  };

  const handleSaveDraft = () => {
    if (draftText !== null && draftText !== noteText) {
      void onSaveText(notePath, draftText, noteText, noteExists);
    }
    setEditing(false);
  };

  const stepPrev = () => {
    setDraftText(null);
    setSummaryDraft(null);
    onChangeDate(stepDate(date, period, -1));
  };

  const stepNext = () => {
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

      {/* Activity Shelf */}
      <div className="mobile-card" data-testid="mobile-activity-shelf">
        <div className="mobile-card-head">
          <h3 className="mobile-card-title">Activity</h3>
          <button
            type="button"
            className="mobile-icon-btn"
            onClick={() => {
              setDraftText(null);
              setSummaryDraft(null);
              onChangeDate(new Date());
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
          value={summaryValue}
          onChange={(e) => setSummaryDraft(e.target.value)}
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
              <li className="mobile-task-row" key={`${task.lineIndex}-${task.label}`}>
                <button
                  type="button"
                  className={`mobile-task-check ${task.done ? 'is-done' : ''}`}
                  aria-label={task.done ? `Mark ${task.label} incomplete` : `Complete ${task.label}`}
                  aria-pressed={task.done}
                  onClick={() => handleToggleTask(task.lineIndex)}
                  data-testid={`mobile-task-toggle-${task.lineIndex}`}
                >
                  {task.done ? '✓' : ''}
                </button>
                <span className={`mobile-task-text ${task.done ? 'is-done' : ''}`}>{task.label}</span>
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
                <span>{habit.done ? '✓' : '○'}</span>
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

        <div className="mobile-editor-wrap" onClick={() => !editing && setEditing(true)}>
          <Editor
            key={`${notePath}:${editing ? 'edit' : 'view'}`}
            initial={effectiveText}
            lineSeparator={effectiveText.includes('\r\n') ? '\r\n' : '\n'}
            live={!editing}
            linkTargets={linkTargets}
            onOpenWikiLink={onOpenWikiLink}
            onViewReady={setEditorView}
            onChange={(next) => {
              setDraftText(next);
              void onSaveText(notePath, next, noteText, noteExists);
            }}
            placeholder={`Write your ${period} note…`}
          />
        </div>
      </div>

      <MobileEditorToolbar view={editorView} visible={editing} onDone={handleSaveDraft} />
    </section>
  );
}
