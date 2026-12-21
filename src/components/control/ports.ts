import { taskGesture } from '../../lib/control/commands';
import { openMainWindow, writeNoteScoped } from '../../lib/api';
import { serializeByPath } from '../../lib/saving';
import { dayKey } from '../../lib/timer';
import { confirmedTaskLine, editTask, focusIdOf } from '../../lib/timeblocks';
import { controlNotes, type Notes } from './notes';
import { clockView, fresh, timerCommand, type Fields } from '../../lib/control/protocol';
import type { TimerApi } from '../calendar/useTimer';

export interface ControlHost {
  root: string;
  notes?: Notes;
  settings: () => void;
  timer: TimerApi;
  enabled: boolean;
  /** Explicit user opt-in before local control may write task completion edits to daily notes. */
  allowComplete?: boolean;
}
export interface Rights { control: boolean; complete?: boolean }

function inspect(host: ControlHost) {
  const { timer, root } = host;
  const { state, failures, saveError } = timer;
  const owner = state.session?.task.vault ?? state.pendingBreak?.task.vault ?? (state.rest ? state.lastTask?.vault : undefined);
  if (!host.enabled || (owner && owner !== root)) return undefined;
  const view = clockView(state, Date.now());
  if (view.seconds === 0 && (view.phase === 'pomodoro' || view.phase === 'rest')) {
    return undefined;
  }
  return { ...view, issue: saveError ? 'Save failed' : failures.size ? 'Write failed' : state.pending.length ? 'Saving' : undefined };
}

export function createControl(get: () => ControlHost, rights: Rights) {
  const notes = controlNotes(get);
  const seen = new Map<string, number>();
  return async (tool: string, args: Fields): Promise<Fields> => {
    if (args.version !== 1) return { error: 'Unsupported' };
    if (tool === 'hello') return { version: 1, status: 'Connected' };
    const host = get();
    const clock = inspect(host);
    if (tool === 'snapshot') {
      const page = args.tasks === true ? await notes.page(args.page).catch(() => ({ rows: [], message: 'Refresh' })) : {};
      const live = get();
      const effectiveComplete = rights.complete ?? Boolean(live.allowComplete);
      return { version: 1, clock: inspect(live), ...page, control: rights.control, complete: effectiveComplete };
    }
    if (tool !== 'press' || !rights.control) return { error: 'Locked' };
    const now = Date.now();
    for (const [id, expires] of seen) if (expires <= now) seen.delete(id);
    const id = String(args.id);
    if (!fresh(args, now) || seen.has(id) || seen.size >= 128) return { error: 'Expired' };
    seen.set(id, now + 5000);
    if (args.action === 'settings') {
      host.settings();
      await openMainWindow();
      return { ok: true };
    }
    if (args.action === 'today') return notes.open(Number(args.held) >= 650 ? 'week' : 'day', () => fresh(args, Date.now()));
    if (!clock || args.generation !== clock.generation) return { error: 'Refresh' };
    if (args.action === 'task' || args.action === 'complete') {
      const data = await notes.today();
      const live = get();
      const current = inspect(live);
      if (!data || !current || current.generation !== args.generation || !fresh(args, Date.now()) ||
          current.issue || (args.action === 'complete' && (current.phase === 'ready' || current.phase === 'rest')) ||
          typeof args.held !== 'number' || args.held < 0 || args.held > 30_000) return { error: 'Unavailable' };
      const target = data.rows.find((_, index) => args.token === data.revision + '/' + index);
      if (!target) return { error: 'Refresh' };
      const { task, active } = target;
      const ref = confirmedTaskLine(data.text, task);
      if (args.action === 'complete') {
        const effectiveComplete = rights.complete ?? Boolean(live.allowComplete);
        if (!effectiveComplete || active || args.held < 2000) return { error: 'Locked' };
        await serializeByPath(live.root, data.path, async () => {
          const next = editTask(data.text, ref, undefined, true);
          await writeNoteScoped(live.root, data.path, next, data.text);
          const notesNow = get().notes;
          if (notesNow && notesNow.editing !== data.path) notesNow.saved(data.path, next);
        });
        return { ok: true };
      }
      const gesture = taskGesture(active, current.mode, current.phase, args.held);
      if (gesture === 'pause' || gesture === 'resume' || gesture === 'stop') {
        live.timer[gesture]();
      } else {
        // The timer seals any previous stretch and clears an offer or rest atomically.
        live.timer.start({
          vault: live.root, timeZone: data.zone, day: dayKey(data.date), path: data.path,
          line: task.line, label: task.label, category: task.category?.name, focusId: focusIdOf(ref.text),
        }, gesture, current.minutes);
      }
      return { ok: true };
    }
    const command = timerCommand(args, clock.phase);
    if (!command || (clock.issue && command !== 'pause' && command !== 'stop')) return { error: 'Unavailable' };
    host.timer[command]();
    return { ok: true };
  };
}
