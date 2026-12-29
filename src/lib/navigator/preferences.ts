import type { Settings } from '../api';
import type {
  NavigatorDensity,
  NavigatorGroupBy,
  NavigatorPreferences,
  NavigatorShortcut,
  NavigatorSort,
  SidebarMode,
} from './types';

export const LEFT_WIDTH_LIMITS = {
  classic: { min: 240, max: 380, default: 288 },
  single: { min: 240, max: 420, default: 288 },
  dual: { min: 496, max: 760, default: 584 },
  navPane: { min: 248, max: 380, default: 288 },
} as const;

/** Reserve enough space for the result list even with old per-vault widths. */
export function navigationSplitLimits(width: number) {
  const limits = LEFT_WIDTH_LIMITS.navPane;
  const max = Math.min(limits.max, Math.max(limits.min, width - 248));
  return { ...limits, max, default: Math.min(limits.default, max) };
}

export const DEFAULT_NAVIGATOR_PREFERENCES: NavigatorPreferences = {
  mode: 'classic',
  leftWidthClassic: LEFT_WIDTH_LIMITS.classic.default,
  leftWidthSingle: LEFT_WIDTH_LIMITS.single.default,
  leftWidthDual: LEFT_WIDTH_LIMITS.dual.default,
  navPaneWidth: LEFT_WIDTH_LIMITS.navPane.default,
  includeSubfolders: true,
  sort: 'modified-desc',
  groupBy: 'date',
  density: 'comfortable',
  calendarDockedOpen: true,
  preferFrontmatterTitle: false,
  frontmatterTagsOnly: false,
  pinnedNotes: [],
  shortcuts: [],
  collapsedSections: [],
  expandedFolders: [],
  expandedTags: [],
};

const MODES = new Set<SidebarMode>(['classic', 'single', 'dual']);
const SORTS = new Set<NavigatorSort>([
  'modified-desc', 'modified-asc', 'created-desc', 'created-asc', 'title-asc', 'title-desc',
]);
const GROUPS = new Set<NavigatorGroupBy>(['date', 'folder', 'none']);
const DENSITIES = new Set<NavigatorDensity>(['comfortable', 'compact']);

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

export function clampWidth(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.round(Math.max(min, Math.min(max, value)));
}

function cleanStringList(value: unknown, max = 500): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= max) break;
  }
  return out;
}

export function shortcutKey(shortcut: NavigatorShortcut): string {
  switch (shortcut.kind) {
    case 'note': return `note:${shortcut.path}`;
    case 'folder': return `folder:${shortcut.path}`;
    case 'tag': return `tag:${shortcut.tag.toLowerCase()}`;
    case 'query': return `query:${shortcut.query}`;
  }
}

function cleanShortcuts(value: unknown): NavigatorShortcut[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: NavigatorShortcut[] = [];
  for (const raw of value) {
    const rec = asRecord(raw);
    let parsed: NavigatorShortcut | undefined;
    if (rec.kind === 'note' && typeof rec.path === 'string' && rec.path.trim()) {
      parsed = { kind: 'note', path: rec.path.trim() };
    } else if (rec.kind === 'folder' && typeof rec.path === 'string' && rec.path.trim()) {
      parsed = { kind: 'folder', path: rec.path.trim() };
    } else if (rec.kind === 'tag' && typeof rec.tag === 'string' && rec.tag.trim()) {
      parsed = { kind: 'tag', tag: rec.tag.trim().replace(/^#+/, '') };
    } else if (rec.kind === 'query' && typeof rec.query === 'string' && rec.query.trim()) {
      const label = typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : rec.query.trim();
      parsed = { kind: 'query', label, query: rec.query.trim() };
    }
    if (!parsed) continue;
    const key = shortcutKey(parsed);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(parsed);
    if (out.length >= 100) break;
  }
  return out;
}

export function normalizeNavigatorPreferences(value: unknown): NavigatorPreferences {
  const stored = asRecord(value);
  return {
    mode: MODES.has(stored.mode as SidebarMode) ? (stored.mode as SidebarMode) : DEFAULT_NAVIGATOR_PREFERENCES.mode,
    leftWidthClassic: clampWidth(stored.leftWidthClassic, LEFT_WIDTH_LIMITS.classic.min, LEFT_WIDTH_LIMITS.classic.max, LEFT_WIDTH_LIMITS.classic.default),
    leftWidthSingle: clampWidth(stored.leftWidthSingle, LEFT_WIDTH_LIMITS.single.min, LEFT_WIDTH_LIMITS.single.max, LEFT_WIDTH_LIMITS.single.default),
    leftWidthDual: clampWidth(stored.leftWidthDual, LEFT_WIDTH_LIMITS.dual.min, LEFT_WIDTH_LIMITS.dual.max, LEFT_WIDTH_LIMITS.dual.default),
    navPaneWidth: clampWidth(stored.navPaneWidth, LEFT_WIDTH_LIMITS.navPane.min, LEFT_WIDTH_LIMITS.navPane.max, LEFT_WIDTH_LIMITS.navPane.default),
    includeSubfolders: stored.includeSubfolders !== false,
    sort: SORTS.has(stored.sort as NavigatorSort) ? (stored.sort as NavigatorSort) : DEFAULT_NAVIGATOR_PREFERENCES.sort,
    groupBy: GROUPS.has(stored.groupBy as NavigatorGroupBy) ? (stored.groupBy as NavigatorGroupBy) : DEFAULT_NAVIGATOR_PREFERENCES.groupBy,
    density: DENSITIES.has(stored.density as NavigatorDensity) ? (stored.density as NavigatorDensity) : DEFAULT_NAVIGATOR_PREFERENCES.density,
    calendarDockedOpen: stored.calendarDockedOpen !== false,
    preferFrontmatterTitle: stored.preferFrontmatterTitle === true,
    frontmatterTagsOnly: stored.frontmatterTagsOnly === true,
    pinnedNotes: cleanStringList(stored.pinnedNotes, 500),
    shortcuts: cleanShortcuts(stored.shortcuts),
    collapsedSections: cleanStringList(stored.collapsedSections, 20),
    expandedFolders: cleanStringList(stored.expandedFolders, 500),
    expandedTags: cleanStringList(stored.expandedTags, 500),
  };
}

/** Reads per-vault Navigator preferences from app-owned `settings.json` (never inside the vault). */
export function navigatorPreferences(settings: Settings, root: string): NavigatorPreferences {
  const vaults = asRecord(settings.vaults);
  const vault = asRecord(vaults[root]);
  return normalizeNavigatorPreferences(vault.navigator);
}

/** Builds a top-level `updateSettings` patch storing per-vault Navigator preferences outside the vault. */
export function navigatorPreferencesPatch(
  settings: Settings,
  root: string,
  next: NavigatorPreferences,
): Settings {
  const vaults = asRecord(settings.vaults);
  return {
    vaults: {
      ...vaults,
      [root]: {
        ...asRecord(vaults[root]),
        navigator: normalizeNavigatorPreferences(next),
      },
    },
  };
}

export function sidebarWidthForMode(prefs: NavigatorPreferences, effectiveMode: SidebarMode): number {
  if (effectiveMode === 'dual') return prefs.leftWidthDual;
  if (effectiveMode === 'single') return prefs.leftWidthSingle;
  return prefs.leftWidthClassic;
}

export function togglePinnedNote(prefs: NavigatorPreferences, path: string): NavigatorPreferences {
  const exists = prefs.pinnedNotes.includes(path);
  return {
    ...prefs,
    pinnedNotes: exists
      ? prefs.pinnedNotes.filter((p) => p !== path)
      : [path, ...prefs.pinnedNotes],
  };
}

export function addNavigatorShortcut(prefs: NavigatorPreferences, shortcut: NavigatorShortcut): NavigatorPreferences {
  const key = shortcutKey(shortcut);
  if (prefs.shortcuts.some((existing) => shortcutKey(existing) === key)) return prefs;
  return { ...prefs, shortcuts: [...prefs.shortcuts, shortcut] };
}

export function removeNavigatorShortcut(prefs: NavigatorPreferences, shortcut: NavigatorShortcut): NavigatorPreferences {
  const key = shortcutKey(shortcut);
  return { ...prefs, shortcuts: prefs.shortcuts.filter((existing) => shortcutKey(existing) !== key) };
}

export function relocateNavigatorNotePath(
  prefs: NavigatorPreferences,
  fromPath: string,
  toPath: string,
): NavigatorPreferences {
  let changed = false;
  const pinnedNotes = prefs.pinnedNotes.map((p) => {
    if (p === fromPath) { changed = true; return toPath; }
    return p;
  });
  const shortcuts = prefs.shortcuts.map((s) => {
    if (s.kind === 'note' && s.path === fromPath) { changed = true; return { kind: 'note' as const, path: toPath }; }
    return s;
  });
  return changed ? { ...prefs, pinnedNotes: [...new Set(pinnedNotes)], shortcuts } : prefs;
}

export function removeNavigatorNotePath(prefs: NavigatorPreferences, path: string): NavigatorPreferences {
  const pinnedNotes = prefs.pinnedNotes.filter((p) => p !== path);
  const shortcuts = prefs.shortcuts.filter((s) => !(s.kind === 'note' && s.path === path));
  if (pinnedNotes.length === prefs.pinnedNotes.length && shortcuts.length === prefs.shortcuts.length) {
    return prefs;
  }
  return { ...prefs, pinnedNotes, shortcuts };
}
