import type { PluginId } from './pluginCatalog';
import { formatDate, parseDate } from './dates';
import { isLibraryTab, type LibraryTab } from './library';
import { noteTitle } from './links';

/** Kept in tab history for this session. A freshly opened year starts folded. */
export interface SummarySelection {
  year: number;
  expandedMonths: readonly number[];
}

export interface YearSelection extends SummarySelection {
  wheel?: { month: number; area: number; by: 'month' | 'area'; expanded: boolean; average?: boolean };
}

/** What a tab shows: one screen of the main pane. */
export type View =
  | { kind: 'home' }
  | { kind: 'note'; path: string; editing?: boolean; baseView?: string }
  | { kind: 'missing'; target: string }
  | { kind: 'new'; folder: string; name?: string; item?: 'base' }
  | { kind: 'unsaved'; path: string; text: string; message: string }
  | { kind: 'settings'; section?: PluginId | 'agents' | 'editor' | 'plugins' | 'files' | 'hotkeys' | 'appearance' }
  | { kind: 'graph'; center?: string }
  | { kind: 'calendar' }
  | { kind: 'day-creations'; date: string }
  | { kind: 'quests' }
  | { kind: 'statistics' }
  | { kind: 'habits' }
  | { kind: 'summaries'; selection?: SummarySelection }
  | ({ kind: 'year' } & YearSelection)
  | { kind: 'triage' }
  | { kind: 'library'; tab: LibraryTab }
  | { kind: 'problem'; title: string; message: string };

export const HOME: View = { kind: 'home' };

export interface Tab {
  readonly id: number;
  /** Every screen the tab has shown, oldest first; `index` is the one it shows now, and what lies past it is forward. */
  readonly history: readonly View[];
  readonly index: number;
  /** A pinned tab sits at the left, isn't closed by ⌘W, and opens a plain link click in a new tab. */
  readonly pinned: boolean;
}

/** Keep the most recently viewed files across tab switches and closes. */
export function rememberFrontFile(ws: Workspace): Workspace {
  const path = notePath(currentView(activeTab(ws)));
  if (!path || ws.recentFiles?.[0] === path) return ws;
  return { ...ws, recentFiles: [path, ...(ws.recentFiles ?? []).filter((previous) => previous !== path)].slice(0, 50) };
}

/** The open tabs, pinned ones first, and the one in front. Never empty. */
export interface Workspace {
  readonly recentSearches?: readonly string[];
  readonly recentFiles?: readonly string[];
  readonly tabs: readonly Tab[];
  /** The id of the tab in front. */
  readonly active: number;
  /** The id the next tab gets. */
  readonly next: number;
}

export function newWorkspace(view: View = HOME): Workspace {
  return { tabs: [{ id: 1, history: [view], index: 0, pinned: false }], active: 1, next: 2 };
}

export function activeTab(ws: Workspace): Tab {
  return ws.tabs.find((tab) => tab.id === ws.active) ?? (ws.tabs[0] as Tab);
}

export function currentView(tab: Tab): View {
  return tab.history[tab.index] ?? HOME;
}

export const canGoBack = (tab: Tab) => tab.index > 0;
export const canGoForward = (tab: Tab) => tab.index < tab.history.length - 1;

/** The note a view shows, if it shows one. */
export const notePath = (view: View) => (view.kind === 'note' ? view.path : undefined);

/** Whether two views are the same screen. Screens that carry a message are never the same, and neither are two new-note forms. */
export function sameView(a: View, b: View): boolean {
  switch (a.kind) {
    case 'note':
      return b.kind === 'note' && a.path === b.path && Boolean(a.editing) === Boolean(b.editing) && a.baseView === b.baseView;
    case 'missing':
      return b.kind === 'missing' && a.target === b.target;
    case 'library':
      return b.kind === 'library' && a.tab === b.tab;
    case 'settings': return b.kind === 'settings' && a.section === b.section;
    case 'graph': return b.kind === 'graph' && a.center === b.center;
    case 'day-creations': return b.kind === 'day-creations' && a.date === b.date;
    case 'year': return b.kind === 'year' && a.year === b.year;
    case 'home':
    case 'calendar':
    case 'quests':
    case 'habits':
    case 'statistics':
    case 'summaries':
    case 'triage':
      return a.kind === b.kind;
    default:
      return false;
  }
}

/** Pinned tabs first, each group in its own order. */
function ordered(tabs: readonly Tab[]): Tab[] {
  return [...tabs.filter((tab) => tab.pinned), ...tabs.filter((tab) => !tab.pinned)];
}

function updateTab(ws: Workspace, id: number, update: (tab: Tab) => Tab): Workspace {
  let changed = false;
  const tabs = ws.tabs.map((tab) => {
    if (tab.id !== id) return tab;
    const next = update(tab);
    changed ||= next !== tab;
    return next;
  });
  return changed ? { ...ws, tabs } : ws;
}

/** The tab's history with `view` after the screen it shows now; whatever was forward of it is gone. */
function push(tab: Tab, view: View): Tab {
  return { ...tab, history: [...tab.history.slice(0, tab.index + 1), view], index: tab.index + 1 };
}

/** A new tab showing `view`, just right of the one in front (after the pinned ones), and brought to the front. */
export function openTab(ws: Workspace, view: View): Workspace {
  const tab: Tab = { id: ws.next, history: [view], index: 0, pinned: false };
  const at = ws.tabs.findIndex((t) => t.id === ws.active);
  const tabs = [...ws.tabs];
  tabs.splice(at < 0 ? tabs.length : at + 1, 0, tab);
  return { ...ws, tabs: ordered(tabs), active: tab.id, next: ws.next + 1 };
}

/**
 * Opens a view as a link click does: in the tab in front, which can go back to what it showed,
 * or in a new tab when asked (⌘-click) or when the tab in front is pinned. The screen the tab
 * already shows opens nothing.
 */
export function open(ws: Workspace, view: View, options: { newTab?: boolean } = {}): Workspace {
  const tab = activeTab(ws);
  if (options.newTab) return openTab(ws, view);
  if (sameView(currentView(tab), view)) return ws;
  // Opening a link replaces forward history. Never drop or bury a recovery draft.
  if (tab.pinned || tab.history.some(entry => entry.kind === 'unsaved')) return openTab(ws, view);
  return updateTab(ws, tab.id, (t) => push(t, view));
}

/** Every open and historical view of a renamed note follows its new path. */
export function renameNoteViews(ws: Workspace, from: string, to: string): Workspace {
  return { ...ws, recentFiles: ws.recentFiles?.map((path) => path === from ? to : path), tabs: ws.tabs.map((tab) => ({ ...tab, history: tab.history.map((view) => view.kind === 'note' && view.path === from ? { ...view, path: to } : view.kind === 'graph' && view.center === from ? { ...view, center: to } : view) })) };
}

/** Changes the screen a tab shows in place, without a step in its history: the editor opening, the library's tab. */
export function replaceView(ws: Workspace, update: (view: View) => View, id = ws.active): Workspace {
  return updateTab(ws, id, (tab) => {
    const view = currentView(tab);
    const next = update(view);
    if (next === view) return tab;
    return { ...tab, history: tab.history.map((v, i) => (i === tab.index ? next : v)) };
  });
}

/**
 * Shows a view in a given tab and brings that tab to the front, even a pinned one, or in a new tab
 * if it has been closed. For what must be seen where it belongs: text an editor couldn't save.
 */
export function showIn(ws: Workspace, id: number, view: View): Workspace {
  const target = ws.tabs.find(tab => tab.id === id);
  if (!target || target.history.some(entry => entry.kind === 'unsaved')) return openTab(ws, view);
  return { ...updateTab(ws, id, (tab) => push(tab, view)), active: id };
}

export function back(ws: Workspace, id = ws.active): Workspace {
  return updateTab(ws, id, (tab) => (canGoBack(tab) ? { ...tab, index: tab.index - 1 } : tab));
}

export function forward(ws: Workspace, id = ws.active): Workspace {
  return updateTab(ws, id, (tab) => (canGoForward(tab) ? { ...tab, index: tab.index + 1 } : tab));
}

export function activate(ws: Workspace, id: number): Workspace {
  return ws.active === id || !ws.tabs.some((tab) => tab.id === id) ? ws : { ...ws, active: id };
}

/** Brings the next tab to the front (`step` 1) or the one before (-1), round the ends. */
export function cycle(ws: Workspace, step: 1 | -1): Workspace {
  const at = ws.tabs.findIndex((tab) => tab.id === ws.active);
  const next = ws.tabs[(at + step + ws.tabs.length) % ws.tabs.length];
  return next ? activate(ws, next.id) : ws;
}

/**
 * Closes a tab, pinned or not. If it was in front, the tab to its right comes forward, or the one
 * to its left. Closing the last tab leaves a new one on the home screen.
 */
export function close(ws: Workspace, id: number): Workspace {
  const at = ws.tabs.findIndex((tab) => tab.id === id);
  if (at < 0) return ws;
  const tabs = ws.tabs.filter((tab) => tab.id !== id);
  if (!tabs.length) return { ...ws, tabs: [{ id: ws.next, history: [HOME], index: 0, pinned: false }], active: ws.next, next: ws.next + 1 };
  const active = ws.active === id ? (tabs[Math.min(at, tabs.length - 1)] as Tab).id : ws.active;
  return { ...ws, tabs, active };
}

/** ⌘W: closes the tab in front, unless it is pinned. */
export function closeActive(ws: Workspace): Workspace {
  return activeTab(ws).pinned ? ws : close(ws, ws.active);
}

/** Keep the chosen tab, pinned tabs, and tabs holding unsaved recovery text. */
export function closeOtherTabs(ws: Workspace, id = ws.active): Workspace {
  if (!ws.tabs.some((tab) => tab.id === id)) return ws;
  const tabs = ws.tabs.filter((tab) => tab.id === id || tab.pinned || tab.history.some((view) => view.kind === 'unsaved'));
  return tabs.length === ws.tabs.length && ws.active === id ? ws : { ...ws, tabs, active: id };
}

/** Pins or unpins a tab; pinned tabs move to the left, in the order they were in. */
export function setPinned(ws: Workspace, id: number, pinned: boolean): Workspace {
  const next = updateTab(ws, id, (tab) => (tab.pinned === pinned ? tab : { ...tab, pinned }));
  return next === ws ? ws : { ...next, tabs: ordered(next.tabs) };
}

/** A tab's name in the tab bar. */
export function tabTitle(view: View): string {
  switch (view.kind) {
    case 'home':
      return 'Home';
    case 'note':
      return noteTitle(view.path);
    case 'missing':
      return view.target;
    case 'new':
      return view.item === 'base' ? 'New base' : 'New note';
    case 'unsaved':
      return 'Not saved';
    case 'settings':
      return 'Settings';
    case 'graph':
      return view.center ? 'Graph · ' + noteTitle(view.center) : 'Graph';
    case 'calendar':
      return 'Calendar';
    case 'day-creations': {
      const parsed = parseDate(view.date, 'YYYY-MM-DD');
      return parsed ? `Creations · ${formatDate(parsed, 'D MMM YYYY')}` : `Creations · ${view.date}`;
    }
    case 'library':
      return 'Library';
    case 'quests':
      return 'Quests';
    case 'habits':
      return 'Habits';
    case 'statistics':
      return 'Statistics';
    case 'summaries':
      return 'Summaries';
    case 'triage':
      return 'Triage Inbox';
    case 'year':
      return `${view.year} · Year in review`;
    case 'problem':
      return view.title;
  }
}

/** ⌘-click or a middle click: open in a new tab. */
export const opensInNewTab = (event: { metaKey: boolean; button: number }) => event.metaKey || event.button === 1;

// Remembering the tabs. The app's settings keep each open tab's screen (not its history) and
// whether it is pinned, and which tab was in front, for the vault they belong to.

export interface StoredTab {
  view: View;
  pinned: boolean;
}

export interface StoredWorkspace {
  recentSearches?: readonly string[];
  recentFiles?: readonly string[];
  /** The vault's folder: tabs only ever reopen in the vault they were open in. */
  vault: string;
  tabs: StoredTab[];
  /** Index into `tabs`. */
  active: number;
}

/** At most this many tabs come back. */
export const MAX_STORED_TABS = 50;

/** A screen worth reopening: a note, home, settings, the graph, the calendar or the library. Editing reopens as reading. */
function storable(view: View): View | undefined {
  switch (view.kind) {
    case 'note':
      return { kind: 'note', path: view.path };
    case 'library':
      return { kind: 'library', tab: view.tab };
    case 'graph': return view;
    case 'day-creations': return { kind: 'day-creations', date: view.date };
    case 'year': return { kind: 'year', year: view.year, expandedMonths: [] };
    case 'home':
    case 'settings':
    case 'calendar':
    case 'quests':
    case 'habits':
    case 'statistics':
    case 'summaries':
    case 'triage':
      return { kind: view.kind };
    default:
      return undefined;
  }
}

/** What the settings keep of the tabs. A screen that isn't worth reopening (a message, a form) keeps the one before it, or home. */
export function toStored(ws: Workspace, vault: string): StoredWorkspace {
  const tabs = ws.tabs.map((tab): StoredTab => {
    let view: View | undefined;
    for (let i = tab.index; i >= 0 && !view; i -= 1) view = storable(tab.history[i] ?? HOME);
    return { view: view ?? HOME, pinned: tab.pinned };
  });
  return { vault, tabs, ...(ws.recentSearches?.length ? { recentSearches: ws.recentSearches } : {}), ...(ws.recentFiles?.length ? { recentFiles: ws.recentFiles } : {}), active: Math.max(0, ws.tabs.findIndex((tab) => tab.id === ws.active)) };
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A stored screen, if it is one this vault can still show: a note only while it exists. */
export function parseView(value: unknown, notes: ReadonlySet<string>): View | undefined {
  if (!isObject(value)) return undefined;
  switch (value.kind) {
    case 'graph': return typeof value.center === 'string' && notes.has(value.center) ? { kind: 'graph', center: value.center } : { kind: 'graph' };
    case 'year':
      return typeof value.year === 'number' && Number.isInteger(value.year) && value.year >= 1000 && value.year <= 9999
        ? { kind: 'year', year: value.year, expandedMonths: [] } : undefined;
    case 'home':
    case 'settings':
    case 'calendar':
    case 'quests':
    case 'habits':
    case 'statistics':
    case 'summaries':
    case 'triage':
      return { kind: value.kind };
    case 'note':
      return typeof value.path === 'string' && notes.has(value.path) ? { kind: 'note', path: value.path, ...(typeof value.baseView === 'string' ? { baseView: value.baseView } : {}) } : undefined;
    case 'library':
      return isLibraryTab(value.tab) ? { kind: 'library', tab: value.tab } : undefined;
    case 'day-creations': {
      if (typeof value.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.date)) return undefined;
      const parsed = parseDate(value.date, 'YYYY-MM-DD');
      return parsed && formatDate(parsed, 'YYYY-MM-DD') === value.date
        ? { kind: 'day-creations', date: value.date }
        : undefined;
    }
    default:
      return undefined;
  }
}

/**
 * The tabs the settings remember for this vault. Anything that doesn't hold up is left out: tabs
 * from another vault, notes that are gone, values of the wrong shape. Nothing left is one home tab.
 */
export function fromStored(value: unknown, context: { vault: string; notes: ReadonlySet<string> }): Workspace {
  if (!isObject(value) || value.vault !== context.vault || !Array.isArray(value.tabs)) return newWorkspace();
  const wanted = typeof value.active === 'number' && Number.isInteger(value.active) ? value.active : 0;
  const kept: { tab: Tab; from: number }[] = [];
  value.tabs.slice(0, MAX_STORED_TABS).forEach((entry: unknown, from) => {
    const view = isObject(entry) ? parseView(entry.view, context.notes) : undefined;
    if (!view || !isObject(entry)) return;
    kept.push({ tab: { id: kept.length + 1, history: [view], index: 0, pinned: entry.pinned === true }, from });
  });
  const recentFiles = Array.isArray(value.recentFiles)
    ? [...new Set(value.recentFiles.filter((path): path is string => typeof path === 'string' && context.notes.has(path)))].slice(0, 50)
    : [];
  const recentSearches = Array.isArray(value.recentSearches)
    ? [...new Set(value.recentSearches.filter((q): q is string => typeof q === 'string' && !!q.trim() && q.length <= 2048))].slice(0, 10)
    : [];
  const recent = { ...(recentFiles.length ? { recentFiles } : {}), ...(recentSearches.length ? { recentSearches } : {}) };
  if (!kept.length) return { ...newWorkspace(), ...recent };
  // The tab that was in front, or the nearest one left of it that is still here.
  const front = [...kept].reverse().find((k) => k.from <= wanted) ?? kept[0];
  return { ...recent, tabs: ordered(kept.map((k) => k.tab)), active: front?.tab.id ?? 1, next: kept.length + 1 };
}

// The right sidebar: open or not, and which of its panels are folded. Kept in the settings too.

export type PanelId = 'relationships' | 'backlinks' | 'graph';
const PANELS: readonly PanelId[] = ['relationships', 'backlinks', 'graph'];

export interface RightSidebar {
  open: boolean;
  outline?: boolean;
  /** The panels folded shut. */
  closed: PanelId[];
}

/** The stored right sidebar, or a closed one with every panel open when there is none or it doesn't hold up. */
export function parseRightSidebar(value: unknown): RightSidebar {
  if (!isObject(value)) return { open: false, closed: [] };
  const closed = Array.isArray(value.closed) ? PANELS.filter((panel) => (value.closed as unknown[]).includes(panel)) : [];
  return { open: value.open === true, closed, ...(value.outline === true ? { outline: true } : {}) };
}
