import { safeNotePath } from '../assistant/changes';
import { addDays, formatDate, startOfWeek } from '../dates';
import { planningDate } from '../assistant/planning';
import { isLibraryTab, type LibraryTab } from '../library';
import type { Period } from '../periodic';
import type { PluginSettings } from '../plugins';
import { CUSTOM_MINUTES, type TimerMode, type TimerState } from '../timer';
import { validateExternalUrl } from '../dailyActivity';
import { excludedFromVault } from '../vaultExclusions';
import { ConnectorError } from '../connector/errors';

export type OpenTarget =
  | 'note'
  | 'period'
  | 'base'
  | 'library'
  | 'home'
  | 'calendar'
  | 'quests'
  | 'habits'
  | 'statistics'
  | 'graph'
  | 'settings';

export type AppIntent =
  | {
      kind: 'open';
      target: OpenTarget;
      path?: string;
      period?: Period;
      dateIso?: string;
      view?: string;
      tab?: LibraryTab;
      create: false;
    }
  | { kind: 'focus_search'; query?: string }
  | { kind: 'show_capture'; text?: string; title?: string; url?: string }
  | {
      kind: 'focus';
      command: 'start' | 'pause' | 'resume' | 'stop' | 'start-break' | 'skip-break' | 'end-break' | 'reset-cycle';
      mode?: TimerMode;
      label?: string;
      category?: string;
      line?: number;
      minutes?: number;
      confirm?: boolean;
    }
  | { kind: 'refresh'; scope: 'vault' | 'index' }
  | { kind: 'navigate'; plugin: string };

const OPEN_TARGETS = new Set<OpenTarget>([
  'note', 'period', 'base', 'library', 'home', 'calendar', 'quests', 'habits', 'statistics', 'graph', 'settings',
]);
const PERIODS = new Set<Period>(['day', 'week', 'month']);
const FOCUS_COMMANDS = new Set([
  'start', 'pause', 'resume', 'stop', 'start-break', 'skip-break', 'end-break', 'reset-cycle',
] as const);

function reqString(value: unknown, name: string, max = 500): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new ConnectorError('invalid', `Expected ${name} (1–${max} characters).`);
  }
  return value.trim();
}

function resolveDateIso(value: unknown, now: Date): string {
  const local = planningDate('', now);
  if (value === undefined || value === '' || value === 'today') return formatDate(local, 'YYYY-MM-DD');
  if (value === 'yesterday') return formatDate(addDays(local, -1), 'YYYY-MM-DD');
  if (value === 'tomorrow') return formatDate(addDays(local, 1), 'YYYY-MM-DD');
  if (value === 'last-week') return formatDate(addDays(startOfWeek(local), -7), 'YYYY-MM-DD');
  return formatDate(planningDate(reqString(value, 'date', 10), now), 'YYYY-MM-DD');
}

function rejectUnknownKeys(fields: Record<string, unknown>, allowed: readonly string[]) {
  for (const key of Object.keys(fields)) {
    if (!allowed.includes(key)) throw new ConnectorError('invalid', `Unexpected field: ${key}.`);
  }
}

export interface IntentValidationContext {
  plugins: PluginSettings;
  now: Date;
  exclusions?: string[];
}

/**
 * Pure validator shared between MCP live control and workspace controllers.
 * Enforces explicit desired states, `create:false` default on `open`, plugin gates,
 * and vault path/URL safety without performing I/O or touching UI state.
 */
export function parseAppIntent(
  operation: string,
  fields: Record<string, unknown>,
  ctx: IntentValidationContext,
): AppIntent {
  const exclude = excludedFromVault(ctx.exclusions ?? []);

  if (operation === 'navigate') {
    rejectUnknownKeys(fields, ['plugin']);
    const plugin = reqString(fields.plugin, 'plugin', 64);
    return { kind: 'navigate', plugin };
  }

  if (operation === 'open') {
    rejectUnknownKeys(fields, ['target', 'path', 'period', 'date', 'view', 'tab', 'create']);
    const target = reqString(fields.target, 'target', 32) as OpenTarget;
    if (!OPEN_TARGETS.has(target)) {
      throw new ConnectorError('invalid', `Unsupported open target: ${target}.`);
    }
    if (fields.create !== undefined && typeof fields.create !== 'boolean') {
      throw new ConnectorError('invalid', 'create must be true or false.');
    }
    if (fields.create === true) {
      throw new ConnectorError('denied', 'open does not create missing notes. Use an approved write change first.');
    }

    if (target === 'note') {
      const path = safeNotePath(reqString(fields.path, 'path', 1024));
      if (exclude(path)) throw new ConnectorError('denied', 'This path is excluded from agent access.', { path });
      return { kind: 'open', target, path, create: false };
    }

    if (target === 'base') {
      if (!ctx.plugins.bases) throw new ConnectorError('disabled', 'Enable epiBase first.');
      const path = reqString(fields.path, 'path', 1024);
      if (!/\.base$/i.test(path) || path.includes('..') || path.startsWith('/') || path.includes('\\')) {
        throw new ConnectorError('invalid', 'Provide a vault-relative .base path.');
      }
      if (exclude(path)) throw new ConnectorError('denied', 'This Base is excluded from agent access.', { path });
      const view = fields.view !== undefined ? reqString(fields.view, 'view', 120) : undefined;
      return { kind: 'open', target, path, ...(view ? { view } : {}), create: false };
    }

    if (target === 'period') {
      if (!ctx.plugins.periodic) throw new ConnectorError('disabled', 'Enable Periodic notes first.');
      const period = (fields.period === undefined ? 'day' : reqString(fields.period, 'period', 16)) as Period;
      if (!PERIODS.has(period)) throw new ConnectorError('invalid', 'period must be day, week or month.');
      const dateIso = resolveDateIso(fields.date, ctx.now);
      return { kind: 'open', target, period, dateIso, create: false };
    }

    if (target === 'library') {
      if (!ctx.plugins.library) throw new ConnectorError('disabled', 'Enable Library first.');
      const rawTab = fields.tab === undefined ? 'all' : reqString(fields.tab, 'tab', 24);
      if (!isLibraryTab(rawTab)) throw new ConnectorError('invalid', 'Invalid Library tab.');
      return { kind: 'open', target, tab: rawTab, create: false };
    }

    if (target === 'calendar' && !ctx.plugins.calendar) throw new ConnectorError('disabled', 'Enable Calendar first.');
    if (target === 'quests' && !ctx.plugins.quests) throw new ConnectorError('disabled', 'Enable Quests first.');
    if (target === 'habits' && !ctx.plugins.habits) throw new ConnectorError('disabled', 'Enable Habits first.');
    if (target === 'statistics' && !ctx.plugins.statistics) throw new ConnectorError('disabled', 'Enable Statistics first.');
    if (target === 'graph' && !ctx.plugins.graph) throw new ConnectorError('disabled', 'Enable Graph first.');

    return { kind: 'open', target, create: false };
  }

  if (operation === 'focus_search') {
    rejectUnknownKeys(fields, ['query']);
    if (!ctx.plugins.search) throw new ConnectorError('disabled', 'Enable Search first.');
    const query = fields.query !== undefined ? reqString(fields.query, 'query', 300) : undefined;
    return { kind: 'focus_search', ...(query ? { query } : {}) };
  }

  if (operation === 'show_capture') {
    rejectUnknownKeys(fields, ['text', 'title', 'url']);
    const text = fields.text !== undefined ? reqString(fields.text, 'text', 2000) : undefined;
    const title = fields.title !== undefined ? reqString(fields.title, 'title', 200) : undefined;
    let url: string | undefined;
    if (fields.url !== undefined) {
      const validated = validateExternalUrl(reqString(fields.url, 'url', 2000));
      if (!validated) throw new ConnectorError('invalid', 'Only ordinary http or https links without credentials can be prefilled.');
      url = validated;
    }
    return { kind: 'show_capture', ...(text ? { text } : {}), ...(title ? { title } : {}), ...(url ? { url } : {}) };
  }

  if (operation === 'refresh') {
    rejectUnknownKeys(fields, ['scope']);
    const scope = fields.scope === undefined ? 'vault' : reqString(fields.scope, 'scope', 16);
    if (scope !== 'vault' && scope !== 'index') throw new ConnectorError('invalid', 'scope must be vault or index.');
    return { kind: 'refresh', scope };
  }

  if (operation === 'focus') {
    if (!ctx.plugins.timer) throw new ConnectorError('disabled', 'Enable Focus timer first.');
    const command = reqString(fields.command, 'command', 32);
    if (!FOCUS_COMMANDS.has(command as Extract<AppIntent, { kind: 'focus' }>['command'])) {
      throw new ConnectorError('invalid', `Unsupported focus command: ${command}.`);
    }
    if (command === 'start') {
      rejectUnknownKeys(fields, ['command', 'mode', 'label', 'category', 'line', 'minutes']);
      const mode = fields.mode === undefined ? 'pomodoro' : reqString(fields.mode, 'mode', 16);
      if (mode !== 'pomodoro' && mode !== 'stopwatch') throw new ConnectorError('invalid', 'mode must be pomodoro or stopwatch.');
      const label = reqString(fields.label, 'label', 200);
      const category = fields.category !== undefined ? reqString(fields.category, 'category', 100) : undefined;
      let line: number | undefined;
      if (fields.line !== undefined) {
        if (typeof fields.line !== 'number' || !Number.isInteger(fields.line) || fields.line < 0 || fields.line > 1_000_000) {
          throw new ConnectorError('invalid', 'line must be a non-negative integer.');
        }
        line = fields.line;
      }
      let minutes: number | undefined;
      if (fields.minutes !== undefined) {
        if (typeof fields.minutes !== 'number' || !Number.isInteger(fields.minutes) || fields.minutes < CUSTOM_MINUTES.min || fields.minutes > CUSTOM_MINUTES.max) {
          throw new ConnectorError('invalid', `minutes must be ${CUSTOM_MINUTES.min}–${CUSTOM_MINUTES.max}.`);
        }
        minutes = fields.minutes;
      }
      return { kind: 'focus', command: 'start', mode, label, ...(category ? { category } : {}), ...(line !== undefined ? { line } : {}), ...(minutes !== undefined ? { minutes } : {}) };
    }
    if (command === 'reset-cycle') {
      rejectUnknownKeys(fields, ['command', 'confirm']);
      if (fields.confirm !== true) {
        throw new ConnectorError('invalid', 'reset-cycle requires confirm: true.');
      }
      return { kind: 'focus', command: 'reset-cycle', confirm: true };
    }
    rejectUnknownKeys(fields, ['command']);
    return { kind: 'focus', command: command as Extract<AppIntent, { kind: 'focus' }>['command'] };
  }

  throw new ConnectorError('not_found', `Unknown app operation: ${operation}.`);
}

/** Validates whether an explicit focus timer intent can transition cleanly from `state`. */
export function assertTimerTransition(
  intent: Extract<AppIntent, { kind: 'focus' }>,
  state: TimerState,
  root: string,
): void {
  const { session, rest, pendingBreak } = state;
  const owner = session?.task.vault ?? pendingBreak?.task.vault ?? state.lastTask?.vault;
  if (owner && owner !== root && (session || rest || pendingBreak)) {
    throw new ConnectorError('scope_changed', 'Focus timer belongs to another vault.');
  }
  switch (intent.command) {
    case 'start':
      if (session || rest || pendingBreak) {
        throw new ConnectorError('unavailable', 'Finish the current session or break first.', { retry: 'read_timer' });
      }
      return;
    case 'pause':
      if (!session || session.pausedAt !== undefined) {
        throw new ConnectorError('unavailable', 'No active running session to pause.', { retry: 'read_timer' });
      }
      return;
    case 'resume':
      if (!session || session.pausedAt === undefined) {
        throw new ConnectorError('unavailable', 'No paused session to resume.', { retry: 'read_timer' });
      }
      return;
    case 'stop':
      if (!session) throw new ConnectorError('unavailable', 'No active session to stop.', { retry: 'read_timer' });
      return;
    case 'start-break':
    case 'skip-break':
      if (!pendingBreak) throw new ConnectorError('unavailable', 'No break is currently offered.', { retry: 'read_timer' });
      return;
    case 'end-break':
      if (!rest) throw new ConnectorError('unavailable', 'No active break to end.', { retry: 'read_timer' });
      return;
    case 'reset-cycle':
      return;
  }
}
