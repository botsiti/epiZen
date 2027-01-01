import { colorNames, type HighlightColor } from '../../lib/toolbar';
import { SHORTCUT_REFERENCE } from './shortcuts';

export const FILE_COMMANDS = [
  { id: 'newFolder', label: 'Create new folder' },
  { id: 'revealCurrent', label: 'Reveal current file in navigation' },
  { id: 'showExplorer', label: 'Show file explorer' },
  { id: 'recentFiles', label: 'Open recent files' },
  { id: 'searchFiles', label: 'Search in all files' },
] as const;
export type FileCommand = typeof FILE_COMMANDS[number]['id'];
export type FileKeys = Record<FileCommand, string[]>;
export const DEFAULT_FILE_KEYS: FileKeys = {
  newFolder: [], revealCurrent: ['⇧⌘R'], showExplorer: [], recentFiles: [], searchFiles: ['⇧⌘F'],
};

export const HIGHLIGHT_COMMANDS = [
  ...colorNames.map(color => ({ id: color, label: `Highlighter · ${color}` })),
  { id: 'clearHighlight', label: 'Remove highlight' } as const,
];
export type HighlightAction = HighlightColor | 'clearHighlight';
export type HighlightKeys = Record<HighlightAction, string[]>;
export const DEFAULT_HIGHLIGHT_KEYS: HighlightKeys = {
  Yellow: ['⌥1'], Green: ['⌥2'], Blue: ['⌥3'], Orange: [], Pink: [], Red: ['⌥6'],
  Purple: [], Cyan: [], Mint: [], Grey: [], clearHighlight: ['⌥0'],
};
export type UserKeys = FileKeys & HighlightKeys;
export const DEFAULT_KEYS: UserKeys = { ...DEFAULT_FILE_KEYS, ...DEFAULT_HIGHLIGHT_KEYS };

const PHYSICAL_KEYS: Record<string, string> = {
  BracketLeft: '[',
  BracketRight: ']',
  Comma: ',',
  Semicolon: ';',
  Period: '.',
  Slash: '/',
  Quote: "'",
  Minus: '-',
  Equal: '=',
  Backslash: '\\',
  Backquote: '`',
};

const SHIFTED_TO_BASE: Record<string, string> = {
  '{': '[',
  '}': ']',
  '<': ',',
  '>': '.',
  ':': ';',
  '?': '/',
  '"': "'",
  '_': '-',
  '+': '=',
  '|': '\\',
  '~': '`',
  '!': '1',
  '@': '2',
  '#': '3',
  '$': '4',
  '%': '5',
  '^': '6',
  '&': '7',
  '*': '8',
  '(': '9',
  ')': '0',
};

const LONE_MODIFIERS = new Set([
  'Shift', 'Meta', 'Control', 'Alt', 'OS', 'AltGraph', 'CapsLock', 'Fn', 'Dead', 'Unidentified', 'Process',
]);

/**
 * The letter or sign a key press means for a shortcut. Under a layout that types something else
 * there (Cyrillic, say), the key's place on a US keyboard, as macOS's own menus do.
 */
export function keyOf(event: KeyboardEvent): string {
  if (event.key.length === 1 && event.key.charCodeAt(0) < 128) return event.key.toLowerCase();
  if (/^Key[A-Z]$/.test(event.code)) return event.code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(event.code)) return event.code.slice(5);
  return PHYSICAL_KEYS[event.code] ?? event.key;
}

export function fileChord(event: KeyboardEvent): string | undefined {
  const key = keyOf(event);
  if (!/^[a-z]$/.test(key) || (!event.ctrlKey && !event.metaKey)) return undefined;
  return (event.ctrlKey ? '⌃' : '') + (event.altKey ? '⌥' : '') + (event.shiftKey ? '⇧' : '') + (event.metaKey ? '⌘' : '') + key.toUpperCase();
}

function canonicalKeyToken(raw: string, shiftKey: boolean, code = ''): string | undefined {
  if (!raw || LONE_MODIFIERS.has(raw)) return undefined;
  const lower = raw.toLowerCase();
  if (lower === 'enter' || lower === 'return' || raw === '↵') return '↵';
  if (lower === 'tab') return 'Tab';
  if (raw === ' ' || lower === 'space' || lower === 'spacebar' || code === 'Space') return 'Space';
  if (lower === 'backspace' || raw === '⌫') return '⌫';
  if (lower === 'delete' || raw === '⌦') return '⌦';
  if (lower === 'arrowup' || lower === 'up' || raw === '↑') return '↑';
  if (lower === 'arrowdown' || lower === 'down' || raw === '↓') return '↓';
  if (lower === 'arrowleft' || lower === 'left' || raw === '←') return '←';
  if (lower === 'arrowright' || lower === 'right' || raw === '→') return '→';
  if (/^f(?:[1-9]|1\d|20)$/i.test(raw)) return raw.toUpperCase();

  let base = raw;
  if (shiftKey && base in SHIFTED_TO_BASE) {
    base = SHIFTED_TO_BASE[base]!;
  } else if (code && code in PHYSICAL_KEYS && (base.length !== 1 || base.charCodeAt(0) >= 128 || (shiftKey && base in SHIFTED_TO_BASE))) {
    base = PHYSICAL_KEYS[code]!;
  }
  if (/^[a-z]$/i.test(base)) return base.toUpperCase();
  if (/^[0-9]$/.test(base)) return base;
  if (base.length === 1 && base.charCodeAt(0) >= 33 && base.charCodeAt(0) < 127) return base;
  return undefined;
}

function buildCanonicalChord(mods: { ctrl: boolean; alt: boolean; shift: boolean; meta: boolean }, key: string): string {
  return (mods.ctrl ? '⌃' : '') + (mods.alt ? '⌥' : '') + (mods.shift ? '⇧' : '') + (mods.meta ? '⌘' : '') + key;
}

/**
 * Broad event-to-chord normalizer for Hotkeys capture-to-filter.
 * Reuses `keyOf` and canonical modifier order (`⌃⌥⇧⌘`) while preserving `fileChord`'s
 * stricter letter+Cmd/Ctrl rules for configurable file bindings.
 */
export function captureChord(event: KeyboardEvent): string | undefined {
  if (event.repeat || event.isComposing || event.keyCode === 229) return undefined;
  if (LONE_MODIFIERS.has(event.key)) return undefined;
  const hasModifier = event.ctrlKey || event.altKey || event.shiftKey || event.metaKey;
  if (event.key === 'Escape' && !hasModifier) return undefined;
  if (event.key === 'Tab' && !hasModifier) return undefined;

  const rawKey = keyOf(event);
  const key = canonicalKeyToken(rawKey, event.shiftKey, event.code);
  if (!key) return undefined;
  return buildCanonicalChord(
    { ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey, meta: event.metaKey },
    key,
  );
}

/**
 * Normalizes a human or symbolic chord string (e.g. `"Cmd+Shift+Space"`, `"⇧⌃Tab"`, `"⌘ ;"`)
 * into a canonical chord ID using `⌃⌥⇧⌘` modifier order.
 */
export function normalizeChordString(spec: string): string | undefined {
  const trimmed = spec.trim();
  if (!trimmed) return undefined;

  const mods = { ctrl: false, alt: false, shift: false, meta: false };

  // Plus-delimited form like "Cmd+Shift+Space" or "Ctrl+Opt+;"
  if (trimmed.includes('+') && !/^[⌃⌥⇧⌘]*\+$/.test(trimmed)) {
    const parts = trimmed.split('+').map((part) => part.trim()).filter(Boolean);
    let keyPart: string | undefined;
    for (const part of parts) {
      const lower = part.toLowerCase();
      if (lower === 'ctrl' || lower === 'control' || part === '⌃') mods.ctrl = true;
      else if (lower === 'opt' || lower === 'option' || lower === 'alt' || part === '⌥') mods.alt = true;
      else if (lower === 'shift' || part === '⇧') mods.shift = true;
      else if (lower === 'cmd' || lower === 'command' || lower === 'meta' || lower === 'super' || part === '⌘') mods.meta = true;
      else if (keyPart === undefined) keyPart = part;
      else return undefined;
    }
    if (!keyPart) return undefined;
    const key = canonicalKeyToken(keyPart, mods.shift);
    return key ? buildCanonicalChord(mods, key) : undefined;
  }

  // Symbolic form like "⇧⌃Tab", "⌘ ;", "⌥⌘B", "⌘↵"
  let rest = trimmed.replace(/\s+/g, '');
  while (rest.length > 0) {
    const ch = rest[0]!;
    if (ch === '⌃') { mods.ctrl = true; rest = rest.slice(1); }
    else if (ch === '⌥') { mods.alt = true; rest = rest.slice(1); }
    else if (ch === '⇧') { mods.shift = true; rest = rest.slice(1); }
    else if (ch === '⌘') { mods.meta = true; rest = rest.slice(1); }
    else break;
  }
  if (!rest) return undefined;
  const key = canonicalKeyToken(rest, mods.shift);
  return key ? buildCanonicalChord(mods, key) : undefined;
}

/** Formats a canonical chord ID for display inside a filter chip (e.g. `"⌘;"` -> `"⌘ ;"`). */
export function formatChordDisplay(canonical: string): string {
  const match = /^([⌃⌥⇧⌘]*)(.+)$/.exec(canonical);
  if (!match) return canonical;
  const [, mods = '', key = ''] = match;
  if (!mods) return key;
  return `${mods} ${key}`;
}

export function highlightChord(event: KeyboardEvent) {
  // Option can type a symbol on macOS, so use the physical number row.
  const key = /^Digit\d$/.test(event.code) ? event.code.slice(5) : event.key;
  return event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && /^\d$/.test(key)
    ? '⌥' + key : fileChord(event);
}

const reserved = new Set([
  ...SHORTCUT_REFERENCE.flatMap(({ keys }) => keys.split(' / ')),
  '⌘A', '⌘C', '⌘F', '⌘H', '⌘M', '⌘Q', '⌘V', '⌘X', '⇧⌘W', '⌥⌘H', '⌃⌘F',
]);
// Newly introduced workspace shortcuts that must not silently wipe existing users' saved file bindings.
const GRANDFATHERED_RESERVED = new Set(['⇧⌘P', '⇧⌘N', '⇧⌘K']);

export function fileKeyProblem(chord: string, keys: FileKeys): string | undefined {
  // Existing file bindings take priority over newly introduced workspace shortcuts.
  if (reserved.has(chord) && !GRANDFATHERED_RESERVED.has(chord)) return 'That shortcut is already used by the editor or workspace.';
  const owner = FILE_COMMANDS.find(({ id }) => keys[id].includes(chord));
  if (owner) return `That shortcut is assigned to ${owner.label}.`;
}

// Validate stored bindings before registering them, including after an app upgrade.
export function readFileKeys(value: unknown): FileKeys {
  const saved = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const result: FileKeys = { newFolder: [], revealCurrent: [], showExplorer: [], recentFiles: [], searchFiles: [] };
  for (const { id } of FILE_COMMANDS) {
    const chords = saved[id];
    for (const chord of Array.isArray(chords) ? chords : DEFAULT_FILE_KEYS[id]) {
      if (typeof chord === 'string' && /^(?=.*[⌃⌘])⌃?⌥?⇧?⌘?[A-Z]$/.test(chord) && !fileKeyProblem(chord, result)) result[id].push(chord);
    }
  }
  return result;
}

export function shortcutProblem(chord: string, keys: FileKeys & Partial<HighlightKeys>, highlight: boolean, global?: string) {
  if (highlight && global === chord) return 'That shortcut is assigned to Global Quick Entry.';
  // Existing custom file shortcuts keep their priority over newer built-ins.
  if (highlight && reserved.has(chord)) return 'That shortcut is already used by the editor or workspace.';
  const problem = fileKeyProblem(chord, keys);
  if (problem) return problem;
  const owner = HIGHLIGHT_COMMANDS.find(({ id }) => keys[id]?.includes(chord));
  if (owner) return `That shortcut is assigned to ${owner.label}.`;
}

export function readUserKeys(fileKeys: unknown, highlightKeys: unknown): UserKeys {
  const result = readFileKeys(fileKeys) as UserKeys;
  const saved = highlightKeys && typeof highlightKeys === 'object' ? highlightKeys as Record<string, unknown> : {};
  for (const { id } of HIGHLIGHT_COMMANDS) {
    const chords = saved[id];
    result[id] = [];
    for (const chord of Array.isArray(chords) ? chords : DEFAULT_HIGHLIGHT_KEYS[id]) {
      if (typeof chord !== 'string' || shortcutProblem(chord, result, true)) continue;
      if (/^(?=.*[⌃⌘])⌃?⌥?⇧?⌘?[A-Z]$/.test(chord) || /^⌥\d$/.test(chord)) result[id].push(chord);
    }
  }
  return result;
}

export function shortcutPatch(keys: UserKeys) {
  return {
    fileKeys: Object.fromEntries(FILE_COMMANDS.map(({ id }) => [id, keys[id]])),
    highlightKeys: Object.fromEntries(HIGHLIGHT_COMMANDS.map(({ id }) => [id, keys[id]])),
  };
}
