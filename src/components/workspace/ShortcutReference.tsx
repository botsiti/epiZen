import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { getGlobalCaptureShortcut, setGlobalCaptureShortcut } from '../../lib/api';
import { SHORTCUT_REFERENCE, type ShortcutReferenceItem } from './shortcuts';
import { FileHotkeys } from './FileHotkeys';
import {
  captureChord,
  DEFAULT_FILE_KEYS,
  FILE_COMMANDS,
  formatChordDisplay,
  normalizeChordString,
  type FileKeys,
} from './fileShortcuts';
import { useNativeHotkeyCapture } from './useNativeHotkeyCapture';
import './shortcuts.css';

interface Props {
  fileKeys?: FileKeys;
  onSave?: (keys: FileKeys) => Promise<void>;
  /** Optional reference list override (defaults to `SHORTCUT_REFERENCE`, used in fixture tests). */
  shortcuts?: readonly ShortcutReferenceItem[];
}

export function ShortcutReference({
  fileKeys = DEFAULT_FILE_KEYS,
  onSave,
  shortcuts = SHORTCUT_REFERENCE,
}: Props) {
  const [filter, setFilter] = useState('');
  const [capturing, setCapturing] = useState(false);
  const [capturedChord, setCapturedChord] = useState<string | null>(null);
  const [captureAnnouncement, setCaptureAnnouncement] = useState('');
  const [globalShortcut, setGlobalShortcut] = useState('');
  const [savedShortcut, setSavedShortcut] = useState('');
  const [shortcutStatus, setShortcutStatus] = useState<string>();
  const [shortcutBusy, setShortcutBusy] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const capturePillRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    void Promise.resolve(getGlobalCaptureShortcut()).then((value) => {
      if (!active) return;
      const text = typeof value === 'string' ? value : '';
      setGlobalShortcut(text);
      setSavedShortcut(text);
    }, () => undefined);
    return () => { active = false; };
  }, []);

  const allShortcuts = useMemo<readonly ShortcutReferenceItem[]>(() => {
    const canonicalGlobal = savedShortcut ? normalizeChordString(savedShortcut) : undefined;
    if (!canonicalGlobal) return shortcuts;
    return [
      ...shortcuts,
      {
        group: 'Workspace',
        label: 'Global Quick Entry',
        keys: formatChordDisplay(canonicalGlobal),
        chords: [canonicalGlobal],
      },
    ];
  }, [savedShortcut, shortcuts]);

  const countMatchesFor = useCallback(
    (textQuery: string, chordFilter: string | null) => {
      const normalizedQuery = textQuery.trim().toLocaleLowerCase();
      const fileCount = FILE_COMMANDS.filter(({ id, label }) => {
        const textHit = !normalizedQuery || `files ${label} ${fileKeys[id].join(' ')}`.toLowerCase().includes(normalizedQuery);
        const chordHit = !chordFilter || fileKeys[id].some((raw) => normalizeChordString(raw) === chordFilter);
        return textHit && chordHit;
      }).length;
      const refCount = allShortcuts.filter(({ label, keys, group, chords }) => {
        const textHit = !normalizedQuery || `${label} ${keys} ${group}`.toLocaleLowerCase().includes(normalizedQuery);
        const chordHit = !chordFilter || chords.includes(chordFilter);
        return textHit && chordHit;
      }).length;
      return fileCount + refCount;
    },
    [allShortcuts, fileKeys],
  );

  const applyCapturedChord = useCallback(
    (chord: string) => {
      setCapturing(false);
      setCapturedChord(chord);
      const count = countMatchesFor(filter, chord);
      const display = formatChordDisplay(chord);
      setCaptureAnnouncement(
        count === 0
          ? `Filtering by ${display}. No shortcuts match.`
          : `Filtering by ${display}. ${count} ${count === 1 ? 'shortcut' : 'shortcuts'} match.`,
      );
      searchInputRef.current?.focus();
    },
    [countMatchesFor, filter],
  );

  const cancelCapture = useCallback((returnFocus = false) => {
    setCapturing(false);
    if (returnFocus) {
      searchInputRef.current?.focus();
    }
  }, []);

  const clearCapturedChord = useCallback(() => {
    setCapturedChord(null);
    setCaptureAnnouncement('Hotkey filter cleared.');
    searchInputRef.current?.focus();
  }, []);

  useNativeHotkeyCapture(capturing, applyCapturedChord);

  useEffect(() => {
    if (capturing) {
      capturePillRef.current?.focus();
    }
  }, [capturing]);

  // Consume live key events in capture phase before app handlers while the filter pill is capturing.
  useEffect(() => {
    if (!capturing) return;
    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      const hasModifier = event.ctrlKey || event.altKey || event.shiftKey || event.metaKey;
      if (event.key === 'Tab' && !hasModifier) {
        setCapturing(false);
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      if (event.key === 'Escape' && !hasModifier) {
        cancelCapture(true);
        return;
      }
      const chord = captureChord(event);
      if (chord) applyCapturedChord(chord);
    };
    const onWindowBlur = () => setCapturing(false);
    window.addEventListener('keydown', onWindowKeyDown, true);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('keydown', onWindowKeyDown, true);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [applyCapturedChord, cancelCapture, capturing]);

  const handleSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (
      event.key === 'Backspace' &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.shiftKey &&
      filter === '' &&
      capturedChord
    ) {
      event.preventDefault();
      clearCapturedChord();
    }
  };

  const saveGlobalShortcut = async (next: string) => {
    setShortcutBusy(true);
    setShortcutStatus(undefined);
    try {
      const applied = await setGlobalCaptureShortcut(next);
      setGlobalShortcut(applied);
      setSavedShortcut(applied);
      setShortcutStatus(applied ? `Saved global Quick Entry shortcut (${applied}).` : 'Global Quick Entry shortcut turned off.');
    } catch (err) {
      setShortcutStatus(err instanceof Error ? err.message : String(err));
    } finally {
      setShortcutBusy(false);
    }
  };

  const query = filter.trim().toLocaleLowerCase();
  const fileMatches = FILE_COMMANDS.filter(({ id, label }) => {
    const textHit = !query || `files ${label} ${fileKeys[id].join(' ')}`.toLowerCase().includes(query);
    const chordHit = !capturedChord || fileKeys[id].some((raw) => normalizeChordString(raw) === capturedChord);
    return textHit && chordHit;
  });
  const matches = allShortcuts.filter(({ label, keys, group, chords }) => {
    const textHit = !query || `${label} ${keys} ${group}`.toLocaleLowerCase().includes(query);
    const chordHit = !capturedChord || chords.includes(capturedChord);
    return textHit && chordHit;
  });

  const capturedDisplay = capturedChord ? formatChordDisplay(capturedChord) : '';
  const noMatchText = capturedChord
    ? filter.trim()
      ? `No shortcuts match “${filter}” with ${capturedDisplay}.`
      : `No shortcuts match ${capturedDisplay}.`
    : `No shortcuts match “${filter}”.`;

  return <section className="workspace-shortcuts" aria-label="Keyboard shortcuts" data-testid="keyboard-shortcuts">
    <div className="shortcuts-tools">
      <div className="shortcuts-filter-field">
        <span className="shortcuts-filter-label">Filter shortcuts</span>
        <div className={`shortcuts-filter-wrap${capturing ? ' is-capturing' : ''}`}>
          <svg className="shortcuts-filter-search-icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="7.2" cy="7.2" r="4.8" stroke="currentColor" strokeWidth="1.4" />
            <path d="m10.8 10.8 3.2 3.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
          <input
            ref={searchInputRef}
            type="search"
            aria-label="Filter shortcuts"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder="Find a command or key…"
          />
          {capturing ? (
            <button
              ref={capturePillRef}
              type="button"
              className="hotkey-capture-pill"
              data-recording-shortcut="true"
              data-testid="hotkey-capture-pill"
              aria-label="Press hotkey to filter"
              onBlur={() => cancelCapture(false)}
              onClick={() => cancelCapture(true)}
            >
              Press hotkey…
            </button>
          ) : capturedChord ? (
            <span className="hotkey-filter-chip" data-testid="hotkey-filter-chip">
              <kbd>{capturedDisplay}</kbd>
              <button
                type="button"
                className="hotkey-filter-clear"
                aria-label={`Remove hotkey filter ${capturedDisplay}`}
                data-testid="hotkey-filter-clear"
                onClick={clearCapturedChord}
              >
                ×
              </button>
            </span>
          ) : (
            <button
              type="button"
              className="hotkey-capture-trigger"
              aria-label="Filter by hotkey"
              title="Filter by hotkey"
              data-testid="hotkey-capture-trigger"
              onClick={() => setCapturing(true)}
            >
              <svg width="16" height="16" viewBox="0 0 18 14" fill="none" aria-hidden="true">
                <rect x="1" y="1" width="16" height="12" rx="2.2" stroke="currentColor" strokeWidth="1.35" />
                <path d="M4 4.5h1.5M7 4.5h1.5M10 4.5h1.5M13 4.5h1M4 7.5h1.5M7 7.5h1.5M10 7.5h1.5M13 7.5h1M5.5 10.5h7" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
              </svg>
            </button>
          )}
        </div>
      </div>
      <p>⌘ Command · ⌃ Control · ⌥ Option · ⇧ Shift</p>
    </div>
    {captureAnnouncement && (
      <span className="sr-only" role="status" aria-live="polite" data-testid="hotkey-filter-announcement">
        {captureAnnouncement}
      </span>
    )}
    <section className="shortcut-global" aria-label="Global Quick Entry shortcut" data-testid="global-capture-shortcut">
      <h3>Global Quick Entry</h3>
      <p>Open Quick Entry from any app while Epizen is running, e.g. <code>Cmd+Shift+Space</code>. Leave blank to disable.</p>
      <div className="shortcuts-tools">
        <label>
          Shortcut
          <input
            type="text"
            value={globalShortcut}
            placeholder="Cmd+Shift+Space"
            aria-label="Global Quick Entry shortcut"
            onChange={(event) => setGlobalShortcut(event.target.value)}
            data-testid="global-capture-shortcut-input"
          />
        </label>
        <button
          type="button"
          className="quiet-button"
          disabled={shortcutBusy || globalShortcut.trim() === savedShortcut}
          onClick={() => void saveGlobalShortcut(globalShortcut)}
          data-testid="global-capture-shortcut-save"
        >
          Save
        </button>
        {savedShortcut && (
          <button
            type="button"
            className="quiet-button"
            disabled={shortcutBusy}
            onClick={() => void saveGlobalShortcut('')}
            data-testid="global-capture-shortcut-clear"
          >
            Disable
          </button>
        )}
      </div>
      {shortcutStatus && <p role="status" data-testid="global-capture-shortcut-status">{shortcutStatus}</p>}
    </section>
    <div className="shortcut-groups"><FileHotkeys commands={fileMatches} value={fileKeys} onSave={onSave} />{['Workspace', 'Navigation', 'Tabs', 'Markdown'].map((group) => {
      const commands = matches.filter((item) => item.group === group);
      return commands.length > 0 && <section key={group}><h3>{group}</h3><dl>
        {commands.map(({ label, keys }) => <div className="workspace-shortcut" key={`${group}-${label}`}><dt>{label}</dt><dd><kbd>{keys}</kbd></dd></div>)}
      </dl></section>;
    })}</div>
    {!fileMatches.length && matches.length === 0 && <p role="status">{noMatchText}</p>}
    <p>Today opens your daily note, creating it if needed. Workspace shortcuts pause while a dialog is open.</p>
  </section>;
}
