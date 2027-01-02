import { markdownShortcuts } from '../../lib/toolbar';

/** Shared by the keyboard handler and the reference in Settings. */
export const SHORTCUTS = [
  { action: 'collapseFolders', label: 'Collapse all folders', key: '3', control: true, keys: '⌃3' },
  { action: 'toggleLeftSidebar', label: 'Toggle left sidebar', key: '7', keys: '⌘7' },
  { action: 'toggleNavigatorMode', label: 'Toggle Navigator mode', key: 'e', alt: true, keys: '⌥⌘E' },
  { action: 'focusNavigatorFilter', label: 'Focus Navigator filter', key: 'f', alt: true, keys: '⌥⌘F' },
  { action: 'toggleRightSidebar', label: 'Toggle right sidebar', key: '9', keys: '⌘9' },
  { action: 'toggleRightSidebar', label: 'Toggle right sidebar (alternate)', key: 'b', alt: true, keys: '⌥⌘B' },
  { action: 'newNote', label: 'New note', key: 'n', keys: '⌘N' },
  { action: 'commands', label: 'Show commands', key: 'p', shift: true, keys: '⇧⌘P' },
  { action: 'neighborhood', label: 'Open Neighborhood', key: 'n', shift: true, keys: '⇧⌘N' },
  { action: 'settings', label: 'Open Settings', key: ',', keys: '⌘,' },
  { action: 'home', label: 'Open Home', key: 'h', shift: true, keys: '⇧⌘H' },
  { action: 'library', label: 'Open Library', key: 'l', shift: true, keys: '⇧⌘L' },
  { action: 'today', label: 'Open today’s daily note', key: 'd', shift: true, keys: '⇧⌘D' },
  { action: 'newTab', label: 'New tab', key: 't', keys: '⌘T' },
  { action: 'closeTab', label: 'Close current tab', key: 'w', keys: '⌘W' },
  { action: 'closeOthers', label: 'Close all other unpinned tabs', key: 'o', control: true, shift: true, keys: '⌃⇧O' },
  { action: 'editNote', label: 'Switch between reading and editing', key: 'e', keys: '⌘E' },
  { action: 'peekLink', label: 'Peek link in floating editor', key: 'p', alt: true, keys: '⌥⌘P' },
  { action: 'inlineSynthesis', label: 'Inline Synthesis', key: 'k', shift: true, keys: '⇧⌘K' },
] as const satisfies readonly { action: string; label: string; key: string; keys: string; control?: boolean; alt?: boolean; shift?: boolean }[];

export type ShortcutAction = typeof SHORTCUTS[number]['action'];

export interface ShortcutReferenceItem {
  group: string;
  label: string;
  keys: string;
  /** Explicit canonical chord IDs (in `⌃⌥⇧⌘<Key>` form) matched by Hotkey capture filtering. */
  chords: readonly string[];
}

const shortcutGroup: Record<ShortcutAction, string> = {
  collapseFolders: 'Workspace', toggleLeftSidebar: 'Workspace', toggleNavigatorMode: 'Workspace', focusNavigatorFilter: 'Navigation', toggleRightSidebar: 'Workspace',
  commands: 'Workspace', neighborhood: 'Navigation', newNote: 'Workspace', settings: 'Navigation', home: 'Navigation', library: 'Navigation', today: 'Navigation',
  newTab: 'Tabs', closeTab: 'Tabs', closeOthers: 'Tabs', editNote: 'Markdown', peekLink: 'Markdown', inlineSynthesis: 'Markdown',
};

const rangeChords = (prefix: string, start: number, end: number): string[] =>
  Array.from({ length: end - start + 1 }, (_, i) => `${prefix}${start + i}`);

export const SHORTCUT_REFERENCE: readonly ShortcutReferenceItem[] = [
  ...SHORTCUTS.map((item) => ({ ...item, group: shortcutGroup[item.action], chords: [item.keys] })),
  { group: 'Workspace', label: 'Zoom in', keys: '⌘+ / ⌘=', chords: ['⇧⌘=', '⌘='] },
  { group: 'Workspace', label: 'Zoom out', keys: '⌘-', chords: ['⌘-'] },
  { group: 'Workspace', label: 'Reset interface zoom', keys: '⌘0', chords: ['⌘0'] },
  { group: 'Tabs', label: 'Previous tab', keys: '⇧⌃Tab / ⇧⌘[', chords: ['⌃⇧Tab', '⇧⌘['] },
  { group: 'Tabs', label: 'Next tab', keys: '⌃Tab / ⇧⌘]', chords: ['⌃Tab', '⇧⌘]'] },
  { group: 'Tabs', label: 'Go to tab 1–8', keys: '⌥⌘1–8', chords: rangeChords('⌥⌘', 1, 8) },
  { group: 'Tabs', label: 'Go to last tab', keys: '⌥⌘9', chords: ['⌥⌘9'] },
  { group: 'Tabs', label: 'Go to tab 1–6 (alternate)', keys: '⌘1–6', chords: rangeChords('⌘', 1, 6) },
  { group: 'Navigation', label: 'Back in tab history (outside text fields)', keys: '⌘[', chords: ['⌘['] },
  { group: 'Navigation', label: 'Forward in tab history (outside text fields)', keys: '⌘]', chords: ['⌘]'] },
  ...markdownShortcuts.map(({ label, keys }) => ({ group: 'Markdown', label, keys, chords: [keys] })),
  { group: 'Markdown', label: 'Save note now', keys: '⌘S', chords: ['⌘S'] },
  { group: 'Markdown', label: 'Save and finish editing', keys: '⌘↵', chords: ['⌘↵'] },
  { group: 'Markdown', label: 'Undo / redo', keys: '⌘Z / ⇧⌘Z', chords: ['⌘Z', '⇧⌘Z'] },
];
