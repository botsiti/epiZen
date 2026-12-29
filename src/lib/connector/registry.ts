import type { PluginId } from '../pluginCatalog';

export type OperationGroup = 'read' | 'change' | 'app';
export type OperationScope = 'read' | 'write' | 'review_only' | 'live';

export interface OperationDescriptor {
  name: string;
  group: OperationGroup;
  scope: OperationScope;
  plugin?: PluginId;
  /** Concise signature kept small for <=400 char help replies. */
  sig: string;
  req?: readonly string[];
  ex: Record<string, unknown>;
}

/**
 * Canonical registry of connector operations. Drives concise help replies,
 * plugin gating metadata, and compact profile dispatch.
 */
export const OPERATIONS: Readonly<Record<string, OperationDescriptor>> = {
  // Read operations
  projects: {
    name: 'projects',
    group: 'read',
    scope: 'read',
    sig: 'project?, item?, offset? (IDs from shared Business briefs and reviewed documents only)',
    ex: {},
  },
  help: {
    name: 'help',
    group: 'read',
    scope: 'read',
    sig: 'op?, full?',
    ex: { op: 'note' },
  },
  instructions: {
    name: 'instructions',
    group: 'read',
    scope: 'read',
    sig: 'if_hash?',
    ex: {},
  },
  note: {
    name: 'note',
    group: 'read',
    scope: 'read',
    sig: 'path, section?|line_range?|block_id?|offset?, max_chars?, if_rev?',
    req: ['path'],
    ex: { path: 'Plan.md', section: 'Delivery' },
  },
  find: {
    name: 'find',
    group: 'read',
    scope: 'read',
    plugin: 'search',
    sig: 'query, fields?, offset?, limit?, cursor?',
    req: ['query'],
    ex: { query: 'launch', fields: ['path'] },
  },
  search: {
    name: 'search',
    group: 'read',
    scope: 'read',
    plugin: 'search',
    sig: 'query (tag:/path:/file:/task-todo:), fields?, offset?, limit?',
    req: ['query'],
    ex: { query: 'tag:project', fields: ['path'] },
  },
  read_note: {
    name: 'read_note',
    group: 'read',
    scope: 'read',
    sig: 'path, offset?, limit? (up to 6000)',
    req: ['path'],
    ex: { path: 'Plan.md', offset: 0, limit: 1600 },
  },
  base: {
    name: 'base',
    group: 'read',
    scope: 'read',
    plugin: 'bases',
    sig: 'path, view?, filter?, fields?, format?, offset?, limit?, cursor?',
    req: ['path'],
    ex: { path: 'Demo.base', fields: ['status'] },
  },
  library: {
    name: 'library',
    group: 'read',
    scope: 'read',
    plugin: 'library',
    sig: 'kind?, query?, from?, through?, fields?, format?, offset?, limit?, cursor?',
    ex: { from: '2026-12-07', through: '2026-12-12', fields: ['kind', 'title', 'date'] },
  },
  day: {
    name: 'day',
    group: 'read',
    scope: 'read',
    plugin: 'periodic',
    sig: 'date?, offset?, limit?',
    ex: { date: 'today' },
  },
  daily_digest: {
    name: 'daily_digest',
    group: 'read',
    scope: 'read',
    plugin: 'periodic',
    sig: 'date?, include?, limit?, cursor?',
    ex: { date: 'today' },
  },
  week: {
    name: 'week',
    group: 'read',
    scope: 'read',
    plugin: 'periodic',
    sig: 'date?, image?',
    ex: { date: 'last-week' },
  },
  quests: {
    name: 'quests',
    group: 'read',
    scope: 'read',
    plugin: 'quests',
    sig: 'offset?, limit?',
    ex: { limit: 6 },
  },
  links: {
    name: 'links',
    group: 'read',
    scope: 'read',
    plugin: 'graph',
    sig: 'path, offset?, limit?',
    req: ['path'],
    ex: { path: 'Plan.md' },
  },
  timer: {
    name: 'timer',
    group: 'read',
    scope: 'read',
    plugin: 'timer',
    sig: 'No fields',
    ex: {},
  },
  list_calendars: {
    name: 'list_calendars',
    group: 'read',
    scope: 'read',
    plugin: 'calendar',
    sig: 'No fields',
    ex: {},
  },
  list_events: {
    name: 'list_events',
    group: 'read',
    scope: 'read',
    plugin: 'calendar',
    sig: 'from, to',
    req: ['from', 'to'],
    ex: { from: '2026-12-12', to: '2026-12-19' },
  },
  lookup_media: {
    name: 'lookup_media',
    group: 'read',
    scope: 'read',
    plugin: 'library',
    sig: 'kind, query',
    req: ['kind', 'query'],
    ex: { kind: 'album', query: 'Glasshouse Weather' },
  },
  status: {
    name: 'status',
    group: 'read',
    scope: 'read',
    sig: 'requestId (or id)',
    req: ['requestId'],
    ex: { requestId: 'request-1' },
  },

  // Change operations
  set_property: {
    name: 'set_property',
    group: 'change',
    scope: 'write',
    sig: 'path, key, before, after',
    req: ['path', 'key', 'before', 'after'],
    ex: { path: 'Plan.md', key: 'status', before: 'open', after: 'done' },
  },
  organize_note: {
    name: 'organize_note',
    group: 'change',
    scope: 'review_only',
    sig: 'path, command (move|duplicate|rename|trash), name?',
    req: ['path', 'command'],
    ex: { path: 'Draft.md', command: 'rename', name: 'Final' },
  },
  log_media: {
    name: 'log_media',
    group: 'change',
    scope: 'write',
    plugin: 'library',
    sig: 'kind, title, maker?, year?, genres?, date?, consumed_at?, rating?, comments?, path?',
    req: ['kind', 'title'],
    ex: { kind: 'album', title: 'Record', date: 'yesterday', rating: 75 },
  },
  complete_task: {
    name: 'complete_task',
    group: 'change',
    scope: 'write',
    plugin: 'periodic',
    sig: 'date?, label, category?, line?, done',
    req: ['label', 'done'],
    ex: { label: 'Send brief', done: true },
  },
  add_step: {
    name: 'add_step',
    group: 'change',
    scope: 'write',
    plugin: 'periodic',
    sig: 'date?, label, category?, line?, step',
    req: ['label', 'step'],
    ex: { label: 'Send brief', step: 'Review numbers' },
  },
  task_minutes: {
    name: 'task_minutes',
    group: 'change',
    scope: 'write',
    plugin: 'periodic',
    sig: 'date?, label, category?, line?, minutes',
    req: ['label', 'minutes'],
    ex: { label: 'Send brief', minutes: 25 },
  },
  create_habit: {
    name: 'create_habit',
    group: 'change',
    scope: 'write',
    plugin: 'habits',
    sig: 'name, date?',
    req: ['name'],
    ex: { name: 'Walk' },
  },
  log_habit: {
    name: 'log_habit',
    group: 'change',
    scope: 'write',
    plugin: 'habits',
    sig: 'date?, id, done|value',
    req: ['id'],
    ex: { id: 'morning-run', done: true },
  },
  check_in: {
    name: 'check_in',
    group: 'change',
    scope: 'write',
    plugin: 'checkins',
    sig: 'date?, metric, value',
    req: ['metric', 'value'],
    ex: { metric: 'mood', value: 8 },
  },
  quest_progress: {
    name: 'quest_progress',
    group: 'change',
    scope: 'write',
    plugin: 'quests',
    sig: 'path, title, done|value',
    req: ['path', 'title'],
    ex: { path: 'Quests/Q1.md', title: 'Ship', done: true },
  },
  capture_to_daily: {
    name: 'capture_to_daily',
    group: 'change',
    scope: 'write',
    plugin: 'periodic',
    sig: 'text?, title?, url?, at?, date?, tags?',
    ex: { title: 'Plan', url: 'https://example.org/p' },
  },
  patch: {
    name: 'patch',
    group: 'change',
    scope: 'write',
    sig: 'path, rev, ops? (or section?, replace_text|edit_section|append|prepend|toggle_task)',
    req: ['path', 'rev'],
    ex: { path: 'Plan.md', rev: 'rev123', section: 'Delivery', replace_text: ['Fri', 'Mon'] },
  },
  batch: {
    name: 'batch',
    group: 'change',
    scope: 'write',
    sig: 'path, rev, ops (1..8 same-note patch ops)',
    req: ['path', 'rev', 'ops'],
    ex: { path: 'Plan.md', rev: 'rev123', ops: [{ op: 'append', text: '- Note' }] },
  },
  set_row: {
    name: 'set_row',
    group: 'change',
    scope: 'write',
    sig: 'path, rev, set (key->value map), base?, view?',
    req: ['path', 'rev', 'set'],
    ex: { path: 'Projects/P1.md', rev: 'rev123', set: { status: 'done' } },
  },
  add_row: {
    name: 'add_row',
    group: 'change',
    scope: 'write',
    plugin: 'bases',
    sig: 'title, folder, set?, body?, base?, view?',
    req: ['title', 'folder'],
    ex: { title: 'Project 9', folder: 'Projects', set: { status: 'open' } },
  },

  // Live app control operations
  navigate: {
    name: 'navigate',
    group: 'app',
    scope: 'live',
    sig: 'plugin (enabled destination ID)',
    req: ['plugin'],
    ex: { plugin: 'library' },
  },
  focus: {
    name: 'focus',
    group: 'app',
    scope: 'live',
    plugin: 'timer',
    sig: 'command (start|pause|resume|stop|start-break|skip-break|end-break|reset-cycle), mode?, label?, category?, line?, minutes?',
    req: ['command'],
    ex: { command: 'pause' },
  },
  open: {
    name: 'open',
    group: 'app',
    scope: 'live',
    sig: 'target (note|period|base|library|home|calendar|quests|habits|statistics|graph|settings), path?, period?, date?, view?, tab?, create?',
    req: ['target'],
    ex: { target: 'library' },
  },
  focus_search: {
    name: 'focus_search',
    group: 'app',
    scope: 'live',
    plugin: 'search',
    sig: 'query?',
    ex: { query: 'tag:project' },
  },
  show_capture: {
    name: 'show_capture',
    group: 'app',
    scope: 'live',
    sig: 'text?, title?, url?',
    ex: { title: 'Idea' },
  },
  refresh: {
    name: 'refresh',
    group: 'app',
    scope: 'live',
    sig: 'scope? (vault|index)',
    ex: { scope: 'vault' },
  },
};

/** Returns a compact help object designed to stay <= ~400 wire chars. */
export function formatOperationHelp(name: string): Record<string, unknown> | undefined {
  const desc = Object.hasOwn(OPERATIONS, name) ? OPERATIONS[name] : undefined;
  if (!desc) return undefined;
  return {
    op: desc.name,
    sig: desc.sig,
    ...(desc.req?.length ? { req: [...desc.req] } : {}),
    scope: desc.scope,
    ex: desc.ex,
  };
}
