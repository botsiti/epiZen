import type { InlineRename } from '../workspace/useInlineRename';
import type { Habit } from '../../lib/habits';
import type { RecordInput, ThoughtRecord } from '../../lib/cbt';
import type { DaySubtask, DayTask, TimeBlock } from '../../lib/day';
import type { FocusHow } from '../calendar/FocusMenu';
import type { MediaItem } from '../../lib/media';
import type { Period, PeriodicFeatures } from '../../lib/periodic';
import type { Quest, QuestChange, QuestEntry } from '../../lib/quests';
import type { WeekHeading } from '../../lib/sections';
import type { DayEntry } from '../../lib/rollup';
import type { Session, SessionTime } from '../../lib/timer';
import type { TaskEdit } from '../../lib/timeblocks';
import type { MonthlyField } from '../../lib/monthlyReview';
import type { VoiceSettings } from '../../lib/assistant/voice';
import type { LanguageAiConfig } from '../../lib/language/ai';
import type { LanguageSettings } from '../../lib/language/types';
import type { LanguageTabFocus } from '../language/LanguageTab';
import type { DailyActivityProjection } from '../../lib/dailyActivity';
import type { CaptureEdit, CaptureRef, RemovedCapture } from '../../lib/captureEdits';

/** What a periodic page reads besides its own note. Built by App from the vault; nothing in the note is code. */
export interface PeriodicSpec {
  /** A new assistant save can reveal the CBT tab without owning its local navigation state. */
  focusThoughtRecord?: number;
  focusToday?: Date;
  focusSession?: Session;
  /** Explicit assistant request to open the form; a saved record only reveals the tab. */
  startThoughtRecord?: number;
  /** Assistant or slash-command deep-link to reveal the Language tab and optional mode/intent. */
  focusLanguage?: LanguageTabFocus;
  /** Incremented when a capture requests scrolling to Overview → Activity. */
  focusActivity?: number;
  /** Projected daily Activity rows for this civil day. */
  activity?: DailyActivityProjection;
  vaultRoot?: string;
  language?: {
    settings: LanguageSettings;
    vaultRoot: string;
    filePaths: readonly string[];
    texts: ReadonlyMap<string, string>;
    aiConfig: LanguageAiConfig;
    voiceSettings?: VoiceSettings;
  };
  period: Period;
  features?: PeriodicFeatures;
  habits?: Habit[];
  habitStats?: Record<string, { current: number; best: number }>;
  /** The day, the week's Monday or the month's first day. */
  date: Date;
  /** The day behind a date: its note, if it has one, and what the note holds. */
  dayOf: (date: Date) => DayEntry;
  /** The weekly note of the week that starts that Monday, and its text. */
  weekOf: (monday: Date) => { path?: string; text?: string };
  exists: (period: Period, date: Date) => boolean;
  /** What each daily number is out of (5, 10 or 100), read from every day that logged it. */
  scales: Record<string, number>;
  /** Rated albums and films by title, for their covers. */
  media: ReadonlyMap<string, MediaItem>;
  /** The task categories the vault uses, most used first. */
  categories: string[];
  calendarOnlyCategories?: string[];
  questPresets?: Record<import('../../lib/quests').Tier, number>;
  questAreas?: readonly { name: string; color: string }[];
  scoredDay?: { text: string; day: import('../../lib/day').Day };
  /** Every weekly, monthly and mythic quest in the vault. */
  quests: QuestEntry[];
  /** The art file for a quest, if the vault has one. */
  art: (quest: Quest) => string | undefined;
}

export interface PeriodicActions {
  focusEnabled?: boolean;
  activeFocus?: { line: number; session: SessionTime };
  /** Opens the note of that day, week or month, or creates it with built-in starting text. */
  onOpenPeriod: (period: Period, date: Date) => void;
  onOpenNote: (path: string) => void;
  rename?: InlineRename;
  onEdit: () => void;
  /** Quiet trigger for Synthesis (⇧⌘K), undefined when plugin or corner icon is off. */
  onOpenSynthesis?: () => void;
  synthesisActive?: boolean;
  /** Ticks or unticks the task or habit on that line, if it is still as it was shown. */
  onToggle: (task: DayTask) => void;
  onMeasureHabit?: (date: Date, habit: Habit, expected: number | undefined, value: number) => Promise<void>;
  onManageHabits?: () => void;
  /** Settles with a problem on failure, so a field can retain its unsaved draft. */
  onSetProperty: (key: string, value: string) => void | Promise<string | undefined>;
  onAddTask: (category: string, words: string, minutes?: number, subtasks?: readonly string[]) => void;
  /** Ticks or unticks one indented subtask without rewriting top-level plan done. */
  onToggleSubtask?: (subtask: DaySubtask) => void;
  /** Appends an indented checklist step under a parent task; resolves with an error on failure. */
  onAddSubtask?: (task: DayTask, words: string) => Promise<string | undefined>;
  /** Rewrites one subtask label in place; resolves with an error on failure. */
  onEditSubtask?: (subtask: DaySubtask, words: string) => Promise<string | undefined>;
  /** Removes one subtask line; resolves with an error on failure. */
  onDeleteSubtask?: (subtask: DaySubtask) => Promise<string | undefined>;
  /** The minutes spent on a task already on the day's list. */
  onSetMinutes: (task: { line: number }, minutes: number) => void;
  /** A task's words, category and minutes, rewritten on its line. */
  onEditTask: (task: DayTask, edit: TaskEdit) => Promise<DayTask>;
  /** Edits one indented time block under a task and updates `[minutes::N]` atomically. */
  onEditBlock?: (task: DayTask, block: TimeBlock, start: number, end: number) => Promise<DayTask>;
  /** Removes one indented time block under a task and updates `[minutes::N]` atomically. */
  onDeleteBlock?: (task: DayTask, block: TimeBlock) => Promise<DayTask>;
  /** A task taken out of the note, with what is written under it. */
  onDeleteTask: (task: Pick<DayTask, 'line' | 'text' | 'done'>) => Promise<void>;
  /** A focus round on one of today's tasks (the timer logs into today's note). */
  onFocus: (task: { line: number; label: string; category?: string }, how: FocusHow) => void;
  /**
   * The running session, driven from its task row through the one app timer (the same steps as
   * the Calendar card, menu bar and sidebar pill), so every surface stays in step. Finish stops
   * the session and writes its block into the note, exactly like Stop elsewhere.
   */
  onPauseFocus?: () => void;
  onResumeFocus?: () => void;
  onFinishFocus?: () => void;
  /** The day's summary, the text of its `[!tldr]` callout. */
  onSetSummary: (summary: string, expected: string) => Promise<string | undefined>;
  /** Thought records in the day's stream: a new row, a rewritten row, a row taken out. */
  onAddRecord: (input: RecordInput) => void;
  onUpdateRecord: (record: ThoughtRecord, input: RecordInput) => void;
  onDeleteRecord: (record: ThoughtRecord) => void;
  /** Quests live in their own notes; these write there. */
  onQuestToggle: (quest: Quest) => void;
  onQuestProgress: (quest: Quest, value: number) => void;
  /** A chapter or a deadline from a quest's detail. Settles with why it wasn't written, if it wasn't. */
  onQuestChange: (quest: Quest, change: QuestChange) => Promise<string | undefined>;
  /** A new quest's line, added to the open weekly or monthly note's Quest XP section. */
  onAddQuest: (line: string) => Promise<string | undefined>;
  /** The weekly note's Plus, Minus or Next, written in place. */
  onSetSection: (heading: WeekHeading, value: string, expected: string) => Promise<string | undefined>;
  onRecoverWeek?: (heading: WeekHeading, draft: string, problem: string) => void;
  /** A monthly section is saved only if the section shown to the user still matches. */
  onSetMonthlySection: (field: MonthlyField, value: string, expected: string) => Promise<string | undefined>;
  onRecoverMonthlySection: (field: MonthlyField, value: string, source: string, expected: string, problem: string) => void;
  /** Stores a user-selected image as a new vault attachment. */
  onImportExpensePhoto: (bytes: Uint8Array) => Promise<string>;
  /** Links a completed language lesson into the currently open daily note through its serialized writer. */
  onRecordLanguageActivity?: (lessonPath: string, label: string) => Promise<string | undefined>;
  onLanguageNoteSaved?: (path: string, text: string) => void;
  onRefreshVault?: () => Promise<void>;
  onOpenSettings?: (section?: string) => void;
  onAddCapture?: (date: Date) => void;
  /** Rewrites one capture under `### Captures` in place; settles with why it wasn't written, if it wasn't. */
  onEditCapture?: (capture: CaptureRef, edit: CaptureEdit) => Promise<string | undefined>;
  /**
   * Takes one capture out of `### Captures`. Its attachment files stay in the vault. `onRemoved`
   * hears what was taken, so an Undo can put it back with `onRestoreCapture`.
   */
  onDeleteCapture?: (capture: CaptureRef, onRemoved?: (removed: RemovedCapture) => void) => Promise<string | undefined>;
  /** Puts a deleted capture back where it was (Undo). */
  onRestoreCapture?: (removed: RemovedCapture) => Promise<string | undefined>;
  /** The app's own note actions for an Activity row's note: rename and delete ask first in their dialogs. */
  onNoteAction?: (path: string, action: 'rename' | 'delete' | 'reveal') => void;
}
