import { parseTasks, toggleTask, type Task } from './dashboard';
import { blocksUnder, clock, parseDay, taskLabel, type DayTask, type TimeBlock } from './day';
import { addTask, syncPlanDone } from './edits';
import { lineEnding, textIdentity } from './text';

// The timer's, the calendar's and the task menu's writes: a time block added under a task, a
// task's minutes, a task edited, deleted, or given a focus-id for a plan. Each returns the note's new text with every other line
// byte for byte as it was, or throws and changes nothing. They write what Senioro writes
// (SenioroCore's appendBlock):
//
//   - [ ] #daily/code — project skills [minutes::100] <!-- focus-id: 20261027-02 -->
//       - 16:02–17:42
//
// A block is `<the task's indent>    - HH:MM–HH:MM` with an en dash, after the task's other
// blocks, and adds its minutes to the task's `[minutes::N]`. Only the timer writes blocks: they
// are its record, so a stretch written twice counts once. Nothing in the app shows them.

/** A line of a note as the caller saw it: where it was, and what it said (without a `\r`). */
export interface LineRef {
  line: number;
  text: string;
}

export function confirmedTaskLine(text: string, expected: DayTask) {
  const matches = parseDay(text).tasks.filter((item) => item.text === expected.text && item.done === expected.done);
  const task = matches.find((item) => item.line === expected.line) ?? (matches.length === 1 ? matches[0] : undefined);
  if (!task) throw new Error('This task changed. Reopen it before saving.');
  return { line: task.line, text: text.split(/\r?\n/)[task.line]! };
}

export function confirmedStepLine(text: string, expected: DayTask['subtasks'][number]) {
  const found = parseDay(text).tasks.some((task) => task.subtasks.some(
    (step) => step.line === expected.line && step.text === expected.text && step.done === expected.done,
  ));
  if (!found) throw new Error('This step changed. Reopen it before saving.');
  return { line: expected.line, text: text.split(/\r?\n/)[expected.line]! };
}

/** The last minute of a day (`23:59`). A block may start up to here and wrap past midnight. */
export const LAST_MINUTE = 24 * 60 - 1;
/** Maximum unambiguous duration of a single `HH:MM–HH:MM` block (23h 59m). */
export const MAX_BLOCK_MINUTES = 24 * 60 - 1;

const MINUTES = /\[[ \t]*minutes::([^\]\r\n]*)\]/gi;
const BLOCK_LINE = /^([ \t]*(?:>[ \t]*)*[-*+][ \t]+)(\d{1,2}:\d{2}[ \t]*[–—-][ \t]*\d{1,2}:\d{2})(.*)$/;

const length = (block: { start: number; end: number }) => block.end - block.start;
const range = (start: number, end: number) => `${clock(start)}–${clock(end)}`;

function replaceBlockRange(line: string, start: number, end: number): string {
  const match = BLOCK_LINE.exec(line);
  if (!match) throw new Error('That time block has changed in the note');
  return `${match[1]}${range(start, end)}${match[3]}`;
}

/**
 * Reconciles indented time blocks under a task when its `[minutes::N]` is edited:
 * - setting `0` deletes all indented time blocks so no orphan hours remain;
 * - reducing below `sum(blocks)` trims blocks from the end so `sum(blocks) <= targetMinutes`;
 * - increasing above `sum(blocks)` leaves existing blocks intact.
 */
function reconcileBlocks(lines: string[], blocks: TimeBlock[], targetMinutes: number): void {
  if (!blocks.length) return;
  if (targetMinutes === 0) {
    for (let i = blocks.length - 1; i >= 0; i -= 1) lines.splice(blocks[i]!.line, 1);
    return;
  }
  const total = blocks.reduce((sum, block) => sum + length(block), 0);
  let excess = total - targetMinutes;
  if (excess <= 0) return;
  for (let i = blocks.length - 1; i >= 0 && excess > 0; i -= 1) {
    const block = blocks[i]!;
    const duration = length(block);
    if (duration <= excess) {
      lines.splice(block.line, 1);
      excess -= duration;
    } else {
      const nextEnd = block.end - excess;
      lines[block.line] = replaceBlockRange(lines[block.line] ?? '', block.start, nextEnd);
      excess = 0;
    }
  }
}

/** The note's lines and the line ending that joins them back. Mixed line endings are refused. */
function split(text: string): { lines: string[]; eol: '\n' | '\r\n' } {
  const eol = lineEnding(text);
  if (!eol) throw new Error("This note mixes line endings, so Epizen won't change it.");
  return { lines: text.split(eol), eol };
}

/**
 * A start and end in minutes since midnight of the starting day. Uninterrupted blocks may cross
 * midnight (`end` up to `start + MAX_BLOCK_MINUTES`, <= 2878). `undefined` when under a minute.
 */
function span(start: number, end: number): { start: number; end: number } | undefined {
  if (!Number.isInteger(start) || !Number.isInteger(end)) throw new Error('A block starts and ends on a whole minute.');
  if (start < 0 || start > LAST_MINUTE || end < 0 || end > 48 * 60 || end - start > MAX_BLOCK_MINUTES) {
    throw new Error('A block starts inside its day and lasts under 24 hours.');
  }
  return end - start >= 1 ? { start, end } : undefined;
}

/**
 * Where the task the caller saw is now: on its line if that still reads the same, else on the
 * one other line that reads exactly the same (lines above it came or went). Anything else is
 * refused rather than guessed: the task was changed, or two tasks read the same.
 */
function taskAtRef(text: string, lines: string[], task: LineRef): Task {
  const matches = parseTasks(text).filter((t) => !t.habit && lines[t.line] === task.text);
  const original = matches.find((t) => t.line === task.line);
  if (original) return original;
  const [only] = matches;
  if (matches.length === 1 && only) return only;
  throw new Error(matches.length ? 'Two tasks in the note read the same, so Epizen can’t tell which one is meant' : 'That task has changed in the note');
}

/**
 * The task's minutes: an explicit `[minutes::N]` (including `0`) is always authoritative and
 * never resurrects old blocks; an absent or empty field falls back to the blocks' sum.
 */
function minutesOf(line: string, blocks: TimeBlock[]): { total: number; field: boolean; explicit?: number } {
  const found = [...line.matchAll(MINUTES)];
  if (found.length > 1) throw new Error('That task has more than one minutes field, so Epizen leaves it to the editor');
  const raw = (found[0]?.[1] ?? '').trim();
  if (raw && !/^\d+$/.test(raw)) throw new Error('That task’s minutes aren’t a whole number, so Epizen leaves it to the editor');
  const explicit = raw ? Number(raw) : undefined;
  const total = explicit !== undefined ? explicit : blocks.reduce((sum, block) => sum + length(block), 0);
  return { total, field: found.length === 1, explicit };
}

/** The task line with `[minutes::N]`: the field rewritten, or added before a trailing comment or block id. */
function withMinutes(line: string, minutes: number): string {
  const field = `[minutes::${Math.max(0, Math.round(minutes))}]`;
  if (new RegExp(MINUTES.source).test(line)) return line.replace(new RegExp(MINUTES.source), field);
  const tail = /(?:[ \t]*(?:<!--[\s\S]*?-->|\^[\w-]+))+[ \t]*$/.exec(line);
  const at = tail ? tail.index : line.length - (/[ \t]*$/.exec(line)?.[0].length ?? 0);
  return `${line.slice(0, at)} ${field}${line.slice(at)}`;
}

/**
 * Adds the block `start`–`end` (minutes since midnight) under the task, after its other blocks,
 * and adds its minutes to the task's `[minutes::N]` (writing the field if the task has none).
 * A block the task already has is not added twice, and one under a minute adds nothing.
 */
export function addBlock(text: string, task: LineRef, start: number, end: number): string {
  const block = span(start, end);
  if (!block) return text;
  const { lines, eol } = split(text);
  const at = taskAtRef(text, lines, task).line;
  const blocks = blocksUnder(lines, at);
  if (blocks.some((b) => b.start === block.start && b.end === block.end)) return text;
  const line = lines[at] ?? '';
  const { total } = minutesOf(line, blocks);
  lines[at] = withMinutes(line, total + length(block));
  const indent = /^[ \t]*/.exec(line)?.[0] ?? '';
  lines.splice((blocks.at(-1)?.line ?? at) + 1, 0, `${indent}    - ${range(block.start, block.end)}`);
  return lines.join(eol);
}

/**
 * Sets the minutes spent on a task already in the note: its `[minutes::N]` is rewritten (or added)
 * and any indented time blocks under it are reconciled (deleted when set to `0`, trimmed from the
 * end when reduced below their sum, left intact when increased).
 */
export function setMinutes(text: string, task: LineRef, minutes: number): string {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 24 * 60) throw new Error('Minutes are a whole number from 0 to 1440.');
  const { lines, eol } = split(text);
  const at = taskAtRef(text, lines, task).line;
  const line = lines[at] ?? '';
  const blocks = blocksUnder(lines, at);
  minutesOf(line, blocks);
  lines[at] = withMinutes(line, minutes);
  reconcileBlocks(lines, blocks, minutes);
  return lines.join(eol);
}

/**
 * Deletes one indented time block under a task and decrements `[minutes::N]` by that block's
 * duration (clamped to `0`), preserving every other line byte-for-byte.
 */
export function deleteBlock(text: string, task: LineRef, blockLine: number): string {
  const { lines, eol } = split(text);
  const at = taskAtRef(text, lines, task).line;
  const blocks = blocksUnder(lines, at);
  const target = blocks.find((block) => block.line === blockLine);
  if (!target) throw new Error('That time block has changed in the note');
  const line = lines[at] ?? '';
  const { total } = minutesOf(line, blocks);
  lines[at] = withMinutes(line, Math.max(0, total - length(target)));
  lines.splice(target.line, 1);
  return lines.join(eol);
}

/**
 * Edits one indented time block under a task (`start`–`end`, minutes since midnight of the day,
 * allowing cross-midnight wrap) and adjusts `[minutes::N]` by the duration delta (clamped to `0`).
 */
export function editBlock(text: string, task: LineRef, blockLine: number, start: number, end: number): string {
  const next = span(start, end);
  if (!next) throw new Error('A block must be at least 1 minute.');
  const { lines, eol } = split(text);
  const at = taskAtRef(text, lines, task).line;
  const blocks = blocksUnder(lines, at);
  const target = blocks.find((block) => block.line === blockLine);
  if (!target) throw new Error('That time block has changed in the note');
  if (target.start === next.start && target.end === next.end) return text;
  const line = lines[at] ?? '';
  const { total } = minutesOf(line, blocks);
  const delta = length(next) - length(target);
  lines[target.line] = replaceBlockRange(lines[target.line] ?? '', next.start, next.end);
  lines[at] = withMinutes(line, Math.max(0, total + delta));
  return lines.join(eol);
}

/** What an edit sets on a task. `category` undefined leaves a task without one that way. */
export interface TaskEdit {
  words: string;
  category?: string;
  minutes: number;
}

// A task line's list marker and box, and what follows them.
const TASK_HEAD = /^([ \t]*(?:>[ \t]*)*(?:[-*+]|\d+[.)])[ \t]+\[[ xX]\][ \t]+)(.*)$/;
const FIELD = /\[[\w-]+::[^\]]*\]/g;
const COMMENT = /<!--[\s\S]*?-->/g;

/** Saves task fields and completion in one conditional note write. A checkbox-only edit
 * preserves the original task line, including its formatting and inline fields. */
export function editTask(text: string, task: LineRef, edit: TaskEdit | undefined, done?: boolean): string {
  const { lines, eol } = split(text);
  const target = taskAtRef(text, lines, task);
  if (edit) {
    const blocks = blocksUnder(lines, target.line);
    lines[target.line] = editedTaskLine(lines[target.line] ?? task.text, blocks, edit);
    reconcileBlocks(lines, blocks, edit.minutes);
  }
  const next = edit ? lines.join(eol) : text;
  return done === undefined || done === target.done ? next : syncPlanDone(toggleTask(next, target));
}

function editedTaskLine(line: string, blocks: TimeBlock[], edit: TaskEdit): string {
  const label = newTaskLabel(edit.words);
  if (!label) throw new Error('Say what the task is.');
  const category = edit.category === undefined ? undefined : textIdentity(edit.category);
  if (category !== undefined && !/^[\p{L}\p{M}\p{N}_-]+$/u.test(category)) throw new Error('A category is one word, like code or sport.');
  if (!Number.isInteger(edit.minutes) || edit.minutes < 0 || edit.minutes > 24 * 60) throw new Error('Minutes are a whole number from 0 to 1440.');
  const [, head = '', body = ''] = TASK_HEAD.exec(line) ?? [];
  const { field } = minutesOf(line, blocks);
  const blockId = /[ \t](\^[\w-]+)[ \t]*$/.exec(body)?.[1];
  const fields = (body.match(FIELD) ?? []).filter((f) => !/^\[minutes::/.test(f));
  const minutes = field || edit.minutes ? [`[minutes::${edit.minutes}]`] : [];
  const parts = [category ? `#daily/${category} — ${label}` : label, ...minutes, ...fields, ...(body.match(COMMENT) ?? []), ...(blockId ? [blockId] : [])];
  return head + parts.join(' ');
}

/**
 * Takes a task out of the note with everything indented under it: its time blocks, subtasks and
 * notes. A blank line after them stays.
 */
export function deleteTask(text: string, task: LineRef): string {
  const { lines, eol } = split(text);
  const at = taskAtRef(text, lines, task).line;
  const depth = (/^[ \t]*/.exec(lines[at] ?? '')?.[0] ?? '').replace(/\t/g, '    ').length;
  let last = at;
  for (let i = at + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (!line.trim()) continue;
    if ((/^[ \t]*/.exec(line)?.[0] ?? '').replace(/\t/g, '    ').length <= depth) break;
    last = i;
  }
  lines.splice(at, last - at + 1);
  return lines.join(eol);
}

const SUBTASK_LINE = /^([ \t]*(?:>[ \t]*)*)([-*+]|\d+[.)])[ \t]+\[[ xX]\]/;

/**
 * Appends an indented Markdown checklist step under `parent`, after its existing time blocks and
 * subtasks. Preserves the note's line endings and leaves every other line byte-for-byte identical.
 */
export function addSubtask(text: string, parent: LineRef, words: string): string {
  if (/[\r\n]/.test(words)) throw new Error('A subtask is one line.');
  const label = words.trim();
  if (!label) throw new Error('Say what the step is.');
  const { lines, eol } = split(text);
  const at = taskAtRef(text, lines, parent).line;
  const parentLine = lines[at] ?? '';
  const parentPrefix = /^[ \t]*(?:>[ \t]*)*/.exec(parentLine)?.[0] ?? '';
  const parentDepth = parentPrefix.replace(/^.*>/, '').replace(/\t/g, '    ').length;
  const parentQuotes = (parentPrefix.match(/>/g) ?? []).length;

  let last = at;
  let existingIndent: string | undefined;
  for (let i = at + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (!line.trim()) continue;
    const prefix = /^[ \t]*(?:>[ \t]*)*/.exec(line)?.[0] ?? '';
    const quotes = (prefix.match(/>/g) ?? []).length;
    const depth = prefix.replace(/^.*>/, '').replace(/\t/g, '    ').length;
    if (quotes !== parentQuotes || depth <= parentDepth) break;
    last = i;
    const subMatch = SUBTASK_LINE.exec(line);
    if (subMatch && !existingIndent) existingIndent = subMatch[1];
  }

  const childPrefix = existingIndent ?? `${parentPrefix}    `;
  lines.splice(last + 1, 0, `${childPrefix}- [ ] ${label}`);
  return lines.join(eol);
}

/**
 * Rewrites only the label of an existing subtask line while preserving its indent, list marker and
 * checkbox state. Refuses if the line changed or is ambiguous.
 */
export function editSubtask(text: string, subtask: LineRef, words: string): string {
  if (/[\r\n]/.test(words)) throw new Error('A subtask is one line.');
  const label = words.trim();
  if (!label) throw new Error('Say what the step is.');
  const { lines, eol } = split(text);
  const at = taskAtRef(text, lines, subtask).line;
  const current = lines[at] ?? '';
  const match = TASK_HEAD.exec(current);
  if (!match) throw new Error('That subtask has changed in the note');
  const [, head = ''] = match;
  const updated = `${head}${label}`;
  if (updated === current) return text;
  lines[at] = updated;
  return lines.join(eol);
}

/**
 * Removes one subtask line (and any lines indented deeper under it), leaving its parent task,
 * sibling subtasks and time blocks untouched.
 */
export function deleteSubtask(text: string, subtask: LineRef): string {
  return deleteTask(text, subtask);
}

/** What the timer and the calendar remember of a task, to find it again in the note's later text. */
export interface TaskSnapshot {
  label: string;
  category?: string;
  /** Senioro's `<!-- focus-id: … -->`, when the line has one. */
  focusId?: string;
  /** Where it was, to choose between two tasks that read the same. */
  line?: number;
}

const FOCUS_ID = /<!--\s*focus-id:\s*([\w-]+)\s*-->/;
export const focusIdOf = (text: string) => FOCUS_ID.exec(text)?.[1];

/** A label as the line `#daily/<category> — <label>` reads back (`taskLabel` takes one leading dash off a line). */
const asWritten = (label: string) => taskLabel(`— ${label}`);

/**
 * The label a new task with these words will read as. Words holding a `[field::value]` or a
 * comment are refused: the line would read differently from what was typed.
 */
export function newTaskLabel(words: string): string {
  const label = asWritten(words);
  if (label !== words.trim().replace(/\s+/g, ' ')) throw new Error('A new task’s words can’t hold a [field::value], a #daily/ tag or a comment');
  return label;
}

/** The note's tasks that the snapshot describes: by focus-id when it has one, else by words and category. */
function matching(tasks: readonly DayTask[], want: TaskSnapshot) {
  const label = asWritten(want.label);
  const category = want.category === undefined ? undefined : textIdentity(want.category);
  return want.focusId
    ? tasks.filter((task) => focusIdOf(task.text) === want.focusId)
    : tasks.filter((task) => task.label === label && (task.category ? textIdentity(task.category.name) : undefined) === category);
}

function uniqueMatch(matches: DayTask[], line?: number) {
  const found = matches.length > 1 ? matches.filter((task) => task.line === line) : matches;
  return found.length === 1 ? found[0] : undefined;
}

/** Resolve the same row for read-only indicators as for the eventual time entry. */
export function taskLineFor(tasks: readonly DayTask[], want: TaskSnapshot) {
  return uniqueMatch(matching(tasks, want), want.line)?.line;
}

/**
 * The task in the note now that the snapshot describes. Throws when it is gone, or when two
 * tasks match and its line can't tell them apart.
 */
export function findTask(text: string, want: TaskSnapshot): LineRef {
  const matches = matching(parseDay(text).tasks, want);
  const task = uniqueMatch(matches, want.line);
  const label = asWritten(want.label);
  if (!task) throw new Error(matches.length ? `Two tasks read “${label}”, so Epizen can’t tell which one is meant` : `“${label}” is no longer in the note`);
  return { line: task.line, text: (text.split('\n')[task.line] ?? '').replace(/\r$/, '') };
}

/** True when the note has a task the snapshot describes, even if two do. */
export const hasTask = (text: string, want: TaskSnapshot) => matching(parseDay(text).tasks, want).length > 0;

/** Senioro's focus-id for a new one of the day's tasks: `YYYYMMDD-NN`, after the highest the note has. */
export function nextFocusId(text: string, day: Date): string {
  const prefix = `${day.getFullYear()}${String(day.getMonth() + 1).padStart(2, '0')}${String(day.getDate()).padStart(2, '0')}`;
  const taken = [...text.matchAll(new RegExp(FOCUS_ID.source, 'g'))].map((match) => new RegExp(`^${prefix}-(\\d+)$`).exec(match[1] ?? '')?.[1]);
  const last = Math.max(0, ...taken.map((n) => Number(n ?? 0)));
  return `${prefix}-${String(last + 1).padStart(2, '0')}`;
}

/**
 * The task's focus-id, as Senioro writes it: `<!-- focus-id: … -->` at the end of its line
 * (before a block id). A task without one gets one; the calendar finds a planned task by it.
 */
export function withFocusId(text: string, task: LineRef, day: Date, occurrenceId?: string): { text: string; focusId: string } {
  const { lines, eol } = split(text);
  const at = taskAtRef(text, lines, task).line;
  const line = lines[at] ?? '';
  const own = focusIdOf(line);
  if (own) return { text, focusId: own };
  const focusId = occurrenceId ?? nextFocusId(text, day);
  const blockId = /[ \t]+\^[\w-]+[ \t]*$/.exec(line);
  const end = blockId ? blockId.index : line.trimEnd().length;
  lines[at] = `${line.slice(0, end)} <!-- focus-id: ${focusId} -->${line.slice(end)}`;
  return { text: lines.join(eol), focusId };
}

/** A new task with a focus-id under the Tasks heading, or the focus-id of the one the note already has with those words. */
export function addTaskWithFocusId(text: string, category: string, words: string, day: Date): { text: string; focusId: string } {
  const want = { label: newTaskLabel(words), category };
  const added = hasTask(text, want) ? text : addTask(text, category, words);
  return withFocusId(added, findTask(added, want), day);
}

/**
 * Adds a new task `- [ ] #daily/<category> — <words> [minutes::0]` under the Tasks heading, then
 * the block under it, in one change. When the note already has that task, the block goes under it.
 */
export function addTaskWithBlock(text: string, category: string, words: string, start: number, end: number): string {
  const want = { label: newTaskLabel(words), category };
  if (hasTask(text, want)) return addBlock(text, findTask(text, want), start, end);
  const added = addTask(text, category, words, 0);
  return addBlock(added, findTask(added, want), start, end);
}
