import { addMediaChange, appendText, noteChange, safeNotePath } from '../assistant/changes';
import { periodDestination } from '../assistant/planning';
import type { NoteChange } from '../assistant/types';
import { systemCalendarZone } from '../calendarZone';
import { parseIsoTimestamp } from '../dailyActivity';
import { logMediaActivity, keyIn, kindOfPath, KINDS, notePath, readEntry } from '../library';
import { parseNote } from '../frontmatter';
import { setProperty } from '../edits';
import { noteFolder, noteTitle } from '../links';
import { noteNameProblem, textIdentity } from '../text';
import { setBaseProperty } from '../bases/propertyEdits';
import { addSubtask, editTask, findTask, setMinutes } from '../timeblocks';
import { builtInPeriodicText } from '../periodic';
import { habitActive, habitMatches, newHabit, setHabitCompletion, setHabitValue } from '../habits';
import { parseDay } from '../day';
import { parseQuests, setQuestProgress, toggleQuest } from '../quests';
import { int, iso, relative, string, type Fields, type Workspace } from './queries';

export function exact(args: Fields, names: string) {
  const allowed = names.split(' ');
  for (const key of Object.keys(args)) if (!allowed.includes(key)) throw new Error(`Unexpected field: ${key}.`);
}
const label = (value: unknown, name: string) => {
  const text = string(value, name, 200).trim();
  if (/[\r\n\0]/.test(text)) throw new Error(`Use a single line for ${name}.`);
  return text;
};
function flag(value: unknown) {
  if (typeof value !== 'boolean') throw new Error('Specify done as true or false.');
  return value;
}

export function logMedia(work: Workspace, args: Fields): NoteChange {
  exact(args, 'kind title maker year genres date consumed_at rating comments path');
  if (!work.plugins.library) throw new Error('Enable Library first.');
  const context = work.context;
  const spec = KINDS.find(s => s.kind === args.kind);
  if (!spec) throw new Error('Choose album, film, book, podcast or video.');
  const timeZone = context.calendarTimeZone ?? systemCalendarZone();
  const title = label(args.title, 'title');
  const maker = args.maker === undefined ? '' : label(args.maker, 'maker');
  const rating = args.rating === undefined ? '' : String(int(args.rating, 0, 100));
  const parsedAt = args.consumed_at === undefined ? undefined : parseIsoTimestamp(string(args.consumed_at, 'consumed_at', 64), timeZone);
  if (args.consumed_at !== undefined && !parsedAt) throw new Error('consumed_at must be an ISO-8601 timestamp with offset or Z.');
  const explicitDate = args.date === undefined ? '' : iso(relative(args.date, context.now, context.calendarTimeZone));
  if (parsedAt && explicitDate && explicitDate !== parsedAt.day) throw new Error('date and consumed_at refer to different days.');
  const date = parsedAt ? parsedAt.day : explicitDate;
  const thoughts = args.comments === undefined ? '' : string(args.comments, 'comments', 8000);
  const genres = args.genres ?? [];
  if (!Array.isArray(genres) || genres.length > 20) throw new Error('Expected a short list of genres.');
  const year = args.year === undefined ? '' : String(int(args.year, 1, 9999));
  const target = notePath(spec, title, context.files);
  if (args.path === undefined) {
    if (target.taken) throw new Error('A matching title exists. Query library, confirm the artist and pass its exact path to update it.');
    const created = addMediaChange(context, spec.kind, { title, maker, year, genres: genres.map(g => label(g, 'genre')), date, rating, started: '' }, thoughts);
    if (!parsedAt) return created;
    const logged = logMediaActivity(created.after, spec, { at: parsedAt.epochMs, timeZone });
    return noteChange(context, created.path, null, logged.text, created.description);
  }
  const path = safeNotePath(string(args.path, 'path', 1024));
  const before = context.texts.get(path);
  const item = before && readEntry(path, before, () => undefined);
  if (!before || !item || kindOfPath(path)?.kind !== spec.kind ||
    (item.title !== title && path !== target.path) || (maker && maker !== item.maker)) {
    throw new Error('The title, kind or creator does not match this entry. Query library before updating it.');
  }
  if (year || args.genres !== undefined) throw new Error('Existing entries accept rating, date, consumed_at and comments only.');
  const note = parseNote(before);
  if (note.error) throw new Error('Repair the entry’s frontmatter before editing it.');
  let after = before;
  function field(key: string, value: string | number) {
    const spelling = keyIn(note.properties, key);
    return spelling ? setBaseProperty(after, spelling, note.properties[spelling], value) : setProperty(after, key, String(value));
  }
  if (rating) after = field(spec.keys.rating, Number(rating));
  if (parsedAt) {
    after = logMediaActivity(after, spec, { at: parsedAt.epochMs, timeZone, ...(thoughts ? { note: thoughts } : {}) }).text;
  } else {
    if (date) after = field(spec.keys.date, date);
    if (thoughts) after = appendText(after, thoughts);
  }
  return noteChange(context, path, before, after, `Update ${item.title}`);
}

export function propertyChange(work: Workspace, args: Fields) {
  exact(args, 'path key before after');
  const path = safeNotePath(string(args.path, 'path', 1024));
  const key = label(args.key, 'key');
  const before = work.context.texts.get(path);
  if (before === undefined || !Object.hasOwn(args, 'before') || !Object.hasOwn(args, 'after')) throw new Error('Supply the current and new property values for an existing note.');
  const scalar = (value: unknown) => typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value) || typeof value === 'string' && value.length < 4000;
  if (!scalar(args.after) && !(Array.isArray(args.after) && args.after.length <= 100 && args.after.every(scalar))) throw new Error('Use a single value or a short list.');
  if (kindOfPath(path) && key.toLowerCase() === 'rating') int(args.after, 0, 100);
  return noteChange(work.context, path, before, setBaseProperty(before, key, args.before, args.after), `Set ${key}`);
}

export const editFields = {
  complete_task: 'date? label category? line? done',
  add_step: 'date? label category? line? step',
  task_minutes: 'date? label category? line? minutes',
  log_habit: 'date? id done? value?',
  create_habit: 'name date?',
  check_in: 'date? metric value',
  quest_progress: 'path title value? done?',
} as const;

export function changeDaily(work: Workspace, op: keyof typeof editFields, args: Fields, seed?: string): NoteChange {
  exact(args, editFields[op].replaceAll('?', ''));
  if (!work.plugins.periodic) throw new Error('Enable Periodic notes first.');
  const { context } = work;
  const date = relative(args.date, context.now, context.calendarTimeZone);
  if (op === 'quest_progress') {
    if (!work.plugins.quests) throw new Error('Enable Quests first.');
    const path = safeNotePath(string(args.path, 'path'));
    const before = context.texts.get(path);
    if (!before) throw new Error('Choose an existing quest note.');
    const quests = parseQuests(path, before).filter(q => q.title === args.title);
    const quest = quests[0];
    if (quests.length !== 1 || !quest) throw new Error('Choose a unique quest by path and exact title.');
    if ((args.done === undefined) === (args.value === undefined)) throw new Error('Choose done or value.');
    const after = args.done === undefined ? setQuestProgress(before, quest, int(args.value, 0, 1000000), context.now)
      : quest.done === flag(args.done) ? before : toggleQuest(before, quest, context.now);
    return noteChange(context, path, before, after, `Update quest “${quest.title}”`);
  }
  if ((op === 'create_habit' || op === 'log_habit') && !work.plugins.habits) throw new Error('Enable Habits first.');
  if (op === 'create_habit') {
    const name = label(args.name, 'name');
    if (work.habits.some(h => h.name.toLowerCase() === name.toLowerCase())) throw new Error('This habit already exists.');
    const habit = newHabit(name, iso(date), crypto.randomUUID());
    return noteChange(context, habit.path, null, habit.text, `Track ${name}`);
  }
  const path = periodDestination(context, 'day', date);
  const before = context.texts.get(path) ?? null;
  const source = before ?? seed ?? builtInPeriodicText('day', date);
  if (op === 'complete_task' || op === 'add_step' || op === 'task_minutes') {
    const ref = findTask(source, { label: label(args.label, 'label'), category: args.category === undefined ? undefined : label(args.category, 'category'),
      line: args.line === undefined ? undefined : int(args.line, 0, 1000000) });
    if (op === 'add_step') return noteChange(context, path, before, addSubtask(source, ref, label(args.step, 'step')), 'Add a task step');
    if (op === 'task_minutes') return noteChange(context, path, before, setMinutes(source, ref, int(args.minutes, 0, 1440)), 'Update logged minutes');
    return noteChange(context, path, before, editTask(source, ref, undefined, flag(args.done)), `Set task completion on ${iso(date)}`);
  }
  if (op === 'check_in') {
    if (!work.plugins.checkins) throw new Error('Enable Check-ins first.');
    const metric = string(args.metric, 'metric');
    if (!work.metrics.includes(metric)) throw new Error('Choose an enabled check-in metric.');
    const max = metric === 'sleep' ? 24 : work.scales[metric] ?? 5;
    const value = args.value;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max || (metric !== 'sleep' && !Number.isInteger(value))) throw new Error('Invalid check-in value.');
    return noteChange(context, path, before, setProperty(source, metric, String(value)), `Log ${metric} on ${iso(date)}`);
  }
  const habit = work.habits.find(h => h.id === args.id);
  if (!habit || !habitActive(habit, date)) throw new Error('Choose a scheduled habit ID from the day query.');
  const record = parseDay(source).habits.find(h => habitMatches(habit, h));
  if (date > relative('today', context.now, context.calendarTimeZone)) throw new Error('A future habit cannot be logged.');
  if (habit.tracking ? args.done !== undefined || typeof args.value !== 'number' : args.value !== undefined) throw new Error('Supply value for a measurement or done for a checkbox.');
  const after = habit.tracking ? setHabitValue(source, habit, record?.habitValue, args.value as number)
    : setHabitCompletion(source, habit, record?.done ?? false, flag(args.done));
  return noteChange(context, path, before, after, `Log ${habit.name} on ${iso(date)}`);
}

export interface FilePlan {
  action: 'rename' | 'move' | 'duplicate' | 'delete';
  path: string;
  name: string;
  before: string;
  destination?: string;
  description: string;
}

/** File operations always require a human decision, even in direct mode. */
export function organize(work: Workspace, args: Fields): FilePlan {
  exact(args, 'path command name');
  const path = safeNotePath(string(args.path, 'path', 1024));
  const before = work.context.texts.get(path);
  if (before === undefined) throw new Error('Choose a saved Markdown note.');
  const action = args.command;
  if (action === 'trash') {
    if (args.name !== undefined) throw new Error('Trash accepts only the original path.');
    return { action: 'delete', path, before, name: '', description: `Move ${path} to the vault trash` };
  }
  if (action !== 'move' && action !== 'duplicate' && action !== 'rename') throw new Error('Choose move, duplicate, rename or trash.');
  const name = action === 'move' && args.name === '' ? '' : string(args.name, 'name', 1024).trim();
  const folder = action === 'move' ? name : noteFolder(path);
  const title = action === 'move' ? noteTitle(path) : name.replace(/\.md$/i, '').trim();
  const issue = noteNameProblem(title);
  if (issue) throw new Error(issue);
  const filename = action === 'move' ? path.split('/').at(-1)! : title + '.md';
  const destination = safeNotePath(folder ? folder + '/' + filename : filename);
  if (work.context.files.some(file => textIdentity(file.path) === textIdentity(destination))) throw new Error('A file already exists at the destination.');
  const verb = action === 'duplicate' ? 'Copy' : action === 'move' ? 'Move' : 'Rename';
  return { action, before, path, name, destination, description: `${verb} ${path} → ${destination}` };
}
