import { noteFolder } from '../../lib/links';
import { serializeByPath, trackSave } from '../../lib/saving';
import * as api from '../../lib/api';
import type { ToolResult } from '../../lib/assistant/types';
import { currentAssistantContext } from '../../lib/assistant/context';
import { withSavedCover } from '../../lib/assistant/changes';
import type { Ports, Review } from '../../lib/connector/session';
import { int, isPathEditing, string, type Fields, type Workspace } from '../../lib/connector/queries';
import { ConnectorError } from '../../lib/connector/errors';
import { exact } from '../../lib/connector/changes';
import { assertTimerTransition, type AppIntent } from '../../lib/control/intents';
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
  openTarget?: (intent: Extract<AppIntent, { kind: 'open' }>) => void;
  focusSearch?: (query?: string) => void;
  showCapture?: (draft: { text?: string; title?: string; url?: string }) => void;
  refresh: () => Promise<void>;
  saved: (path: string, text: string) => void;
  upsertFile?: (file: api.VaultFile, text?: string) => void;
  newDayText: (date: Date) => Promise<string>;
}

async function applyFocusIntent(
  host: Host,
  intent: Extract<AppIntent, { kind: 'focus' }>,
  active: () => Host,
) {
  const { clock, context } = host;
  if (!host.plugins.timer) throw new ConnectorError('disabled', 'Focus timer unavailable in this vault.');
  assertTimerTransition(intent, clock.state, context.root);

  if (intent.command === 'start') {
    const timeZone = context.calendarTimeZone ?? systemCalendarZone();
    const today = calendarDay(Date.now(), timeZone);
    const path = host.dayOf(today).path;
    if (!path || isPathEditing(host, path)) throw new ConnectorError('unavailable', 'Choose a saved task from today.');
    const minutes = intent.minutes ?? clock.state.prefs.minutes;
    const text = await api.assistantReadNote(context.root, path);
    const ref = findTask(text, {
      label: intent.label ?? '',
      category: intent.category,
      line: intent.line,
    });
    const task = parseDay(text).tasks.find(t => t.line === ref.line);
    if (!task || task.done) throw new ConnectorError('unavailable', 'Choose an open task.');
    const latest = active();
    if (latest.clock.state !== clock.state || !latest.plugins.timer || latest.context.root !== context.root || isPathEditing(latest, path)) {
      throw new ConnectorError('stale_rev', 'Timer or vault changed.');
    }
    clock.start(
      { path, vault: context.root, day: dayKey(today), timeZone, label: task.label, category: task.category?.name, line: task.line, focusId: focusIdOf(ref.text) },
      intent.mode ?? 'pomodoro',
      minutes,
    );
    return;
  }
  if (intent.command === 'pause') return clock.pause();
  if (intent.command === 'resume') return clock.resume();
  if (intent.command === 'stop') return clock.stop();
  if (intent.command === 'start-break') return clock.startRest();
  if (intent.command === 'skip-break') return clock.skipBreakToFocus();
  if (intent.command === 'end-break') return clock.endRest();
  if (intent.command === 'reset-cycle') return clock.resetCycle();
}

async function controlTimer(host: Host, fields: Fields, active: () => Host) {
  const { clock, context } = host;
  const { session, rest, pendingBreak } = clock.state;
  const owner = session?.task.vault ?? pendingBreak?.task.vault ?? clock.state.lastTask?.vault;
  if (!host.plugins.timer || (owner && owner !== context.root && (session || rest || pendingBreak))) throw new Error('Focus timer unavailable in this vault.');
  if (fields.command === 'start') {
    exact(fields, 'command mode label category line minutes');
    const mode = fields.mode === 'stopwatch' ? 'stopwatch' : 'pomodoro';
    const minutes = fields.minutes === undefined ? undefined : int(fields.minutes, CUSTOM_MINUTES.min, CUSTOM_MINUTES.max);
    return applyFocusIntent(
      host,
      {
        kind: 'focus',
        command: 'start',
        mode,
        label: string(fields.label, 'label'),
        category: fields.category === undefined ? undefined : string(fields.category, 'category'),
        line: fields.line === undefined ? undefined : int(fields.line, 0, 1_000_000),
        minutes,
      },
      active,
    );
  }
  if (fields.command === 'reset-cycle') {
    exact(fields, 'command confirm');
    if (fields.confirm !== true) throw new Error('reset-cycle requires confirm: true.');
    return applyFocusIntent(host, { kind: 'focus', command: 'reset-cycle', confirm: true }, active);
  }
  exact(fields, 'command');
  const cmd = string(fields.command, 'command', 32) as Exclude<Extract<AppIntent, { kind: 'focus' }>['command'], 'start' | 'reset-cycle'>;
  return applyFocusIntent(host, { kind: 'focus', command: cmd }, active);
}

export function agentPorts(get: () => Host, review: (item?: Review) => void): Ports {
  const context = () => currentAssistantContext(get().context);
  return {
    context, workspace: () => ({ ...get(), context: context() }), review,
    projectContext: (root, query) => api.projectContext(root, query),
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
    app: async (intent) => {
      const host = get();
      switch (intent.kind) {
        case 'navigate':
          host.navigate(intent.plugin);
          return;
        case 'focus':
          return applyFocusIntent(host, intent, get);
        case 'focus_search':
          if (!host.focusSearch) throw new ConnectorError('unavailable', 'Search panel control is unavailable.');
          host.focusSearch(intent.query);
          return;
        case 'show_capture':
          if (!host.showCapture) throw new ConnectorError('unavailable', 'Quick Entry composer is unavailable.');
          host.showCapture({ text: intent.text, title: intent.title, url: intent.url });
          return;
        case 'refresh':
          await host.refresh();
          return;
        case 'open':
          if (host.openTarget) {
            host.openTarget(intent);
            return;
          }
          if (intent.target === 'note' && intent.path) {
            host.open({ openPath: intent.path });
            return;
          }
          host.navigate(intent.target);
          return;
      }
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
