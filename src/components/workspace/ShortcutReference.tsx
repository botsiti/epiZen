import { useEffect, useState } from 'react';
import { getGlobalCaptureShortcut, setGlobalCaptureShortcut } from '../../lib/api';
import { SHORTCUT_REFERENCE } from './shortcuts';
import { FileHotkeys } from './FileHotkeys';
import { DEFAULT_FILE_KEYS, FILE_COMMANDS, type FileKeys } from './fileShortcuts';
import './shortcuts.css';

export function ShortcutReference({ fileKeys = DEFAULT_FILE_KEYS, onSave }: { fileKeys?: FileKeys; onSave?: (keys: FileKeys) => Promise<void> }) {
  const [filter, setFilter] = useState('');
  const [globalShortcut, setGlobalShortcut] = useState('');
  const [savedShortcut, setSavedShortcut] = useState('');
  const [shortcutStatus, setShortcutStatus] = useState<string>();
  const [shortcutBusy, setShortcutBusy] = useState(false);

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
  const fileMatches = FILE_COMMANDS.filter(({ id, label }) => `files ${label} ${fileKeys[id].join(' ')}`.toLowerCase().includes(query));
  const matches = SHORTCUT_REFERENCE.filter(({ label, keys, group }) => `${label} ${keys} ${group}`.toLocaleLowerCase().includes(query));
  return <section className="workspace-shortcuts" aria-label="Keyboard shortcuts" data-testid="keyboard-shortcuts">
    <div className="shortcuts-tools"><label>Filter shortcuts<input type="search" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Find a command or key…" /></label>
      <p>⌘ Command · ⌃ Control · ⌥ Option · ⇧ Shift</p></div>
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
        {commands.map(({ label, keys }) => <div className="workspace-shortcut" key={label}><dt>{label}</dt><dd><kbd>{keys}</kbd></dd></div>)}
      </dl></section>;
    })}</div>
    {!fileMatches.length && matches.length === 0 && <p role="status">No shortcuts match “{filter}”.</p>}
    <p>Today opens your daily note, creating it if needed. Workspace shortcuts pause while a dialog is open.</p>
  </section>;
}
