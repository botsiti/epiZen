import { noteFolder } from '../../lib/links';
import { serializeByPath, trackSave } from '../../lib/saving';
import * as api from '../../lib/api';
import type { ToolResult } from '../../lib/assistant/types';
import { currentAssistantContext } from '../../lib/assistant/context';
import { withSavedCover } from '../../lib/assistant/changes';
import type { Ports, Review } from '../../lib/connector/session';
import { int, isPathEditing, string, type Fields, type Workspace } from '../../lib/connector/queries';
import { exact } from '../../lib/connector/changes';
import { calendarDay, systemCalendarZone } from '../../lib/calendarZone';
import { CUSTOM_MINUTES, dayKey } from '../../lib/timer';
import { findTask, focusIdOf } from '../../lib/timeblocks';
import { parseDay } from '../../lib/day';
import type { TimerApi } from '../calendar/useTimer';
import { searchForAgent } from '../workspace/agentSearch';
import { searchCatalog } from '../library/searchCatalog';
import { weeklyImage } from './weeklyImage';

export interface Host extends Workspace {
  clock: TimerApi;
  folders: string[];
  file: Ports['file'];
  open: (result: ToolResult) => void;
  navigate: (plugin: string) => void;
  refresh: () => Promise<void>;
  saved: (path: string, text: string) => void;
  upsertFile?: (file: api.VaultFile, text?: string) => void;
  newDayText: (date: Date) => Promise<string>;
}

async function controlTimer(host: Host, fields: Fields, active: () => Host) {
  const { clock, context } = host;
  const { session, rest, pendingBreak } = clock.state;
  const owner = session?.task.vault ?? pendingBreak?.task.vault ?? clock.state.lastTask?.vault;
  if (!host.plugins.timer || (owner && owner !== context.root && (session || rest || pendingBreak))) throw new Error('Focus timer unavailable in this vault.');
  if (fields.command === 'start') {
    exact(fields, 'command label category line minutes');
    if (session || rest || pendingBreak) throw new Error('Finish the current session or break first.');
    const timeZone = context.calendarTimeZone ?? systemCalendarZone();
    const today = calendarDay(Date.now(), timeZone);
    const path = host.dayOf(today).path;
    if (!path || isPathEditing(host, path)) throw new Error('Choose a saved task from today.');
    const minutes = int(fields.minutes ?? clock.state.prefs.minutes, CUSTOM_MINUTES.min, CUSTOM_MINUTES.max);
    const text = await api.assistantReadNote(context.root, path);
    const ref = findTask(text, { label: string(fields.label, 'label'), category: fields.category === undefined ? undefined : string(fields.category, 'category'),
      line: fields.line === undefined ? undefined : int(fields.line, 0, 1_000_000) });
    const task = parseDay(text).tasks.find(t => t.line === ref.line);
    if (!task || task.done) throw new Error('Choose an open task.');
    const latest = active();
    if (latest.clock.state !== clock.state || !latest.plugins.timer || latest.context.root !== context.root || isPathEditing(latest, path)) throw new Error('Timer or vault changed.');
    clock.start({ path, vault: context.root, day: dayKey(today), timeZone, label: task.label, category: task.category?.name,
      line: task.line, focusId: focusIdOf(ref.text) }, 'pomodoro', minutes);
    return;
  }
  exact(fields, 'command');
  if (fields.command === 'pause' && session && session.pausedAt === undefined) return clock.pause();
  if (fields.command === 'resume' && session?.pausedAt !== undefined) return clock.resume();
  if (fields.command === 'stop' && session) return clock.stop();
  if (fields.command === 'start-break' && pendingBreak) return clock.startRest();
  if (fields.command === 'skip-break' && pendingBreak) return clock.skipBreakToFocus();
  if (fields.command === 'end-break' && rest) return clock.endRest();
  throw new Error('This command does not apply to the current timer.');
}

export function agentPorts(get: () => Host, review: (item?: Review) => void): Ports {
  const context = () => currentAssistantContext(get().context);
  return {
    context, workspace: () => ({ ...get(), context: context() }), review,
    search: (query, signal) => searchForAgent({ ...get().context, exclusions: get().exclusions }, query, signal),
    readNote: api.assistantReadNote, readBase: api.readBase, lookupMedia: searchCatalog,
    listCalendars: api.listCalendars, listEvents: api.calendarEvents,
    newDayText: date => get().newDayText(date),
    file: plan => {
      const host = get();
      if (plan.action === 'move' && plan.name && !host.folders.includes(plan.name)) throw new Error('Choose an existing folder in the vault.');
      return host.file(plan);
    },
    render: weeklyImage, open: result => get().open(result),
    control: async (operation, fields) => {
      if (operation === 'focus') return controlTimer(get(), fields, get);
      exact(fields, 'plugin');
      get().navigate(string(fields.plugin, 'plugin'));
    },
    save: (id, change, signal) => {
      const apply = async () => {
        signal.throwIfAborted();
        const { root } = change;
        if (root !== get().context.root) throw new Error('Vault changed.');
        let savedCover: string | undefined;
        if (change.kind === 'note') {
          const { path, before, artwork } = change;
          if (artwork) {
            savedCover = await api.assistantPrepareCover({ id, root, note: path, path: artwork.path, url: artwork.url });
          }
          const after = savedCover ? withSavedCover(change, savedCover) : change.after;
          signal.throwIfAborted();
          if (isPathEditing(get(), path) || get().context.root !== root || (artwork && !get().plugins.library)) throw new Error('Workspace changed. Review before saving.');
          await serializeByPath(root, path, () => api.assistantApplyNote({ id, root, path, before, after }));
          if (!signal.aborted) {
            get().saved(path, after);
            if (savedCover) get().upsertFile?.({ path: savedCover, kind: 'image', modified: Date.now() });
          }
        } else {
          const { calendar, title, start, end, notes, timeZone, avoidConflicts } = change;
          await api.assistantApplyCalendar({ id, root, calendar, title, start, end, notes, timeZone, avoidConflicts });
        }
        // Fallback refresh only if caller did not supply incremental file upsert and a cover/folder was added.
        if (!signal.aborted && change.kind === 'note' && !get().upsertFile && (change.artwork ||
          (change.before === null && noteFolder(change.path) && !get().folders.includes(noteFolder(change.path))))) {
          try { await get().refresh(); }
          catch { return { warning: 'Saved. Refresh Epizen to reload the workspace.' }; }
        }
        return {};
      };
      const job = apply();
      void trackSave(job.then(() => undefined, () => change.kind === 'note' ? change.path : 'Calendar event'));
      return job;
    },
  };
}
