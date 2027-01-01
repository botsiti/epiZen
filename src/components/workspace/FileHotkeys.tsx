import { useCallback, useState } from 'react';
import { usePluginDisplay } from './PluginDisplay';
import { DEFAULT_KEYS, FILE_COMMANDS, HIGHLIGHT_COMMANDS, fileChord, highlightChord, shortcutProblem, type UserKeys } from './fileShortcuts';
import { useNativeHotkeyCapture } from './useNativeHotkeyCapture';

export function EditableHotkeys({ value, commands, onSave, highlights = false, global }: {
  value: UserKeys;
  commands: (typeof FILE_COMMANDS[number] | typeof HIGHLIGHT_COMMANDS[number])[];
  onSave?: (keys: UserKeys) => Promise<void>;
  highlights?: boolean;
  global?: string;
}) {
  const { colors } = usePluginDisplay('editingToolbar');
  const [recording, setRecording] = useState<keyof UserKeys>();
  const problemFor = useCallback((chord?: string) => {
    if (!chord || !(/^(?=.*[⌃⌘])⌃?⌥?⇧?⌘?[A-Z]$/.test(chord) || (highlights && /^⌥\d$/.test(chord)))) {
      return highlights ? 'Use Option with a digit, or Command or Control with a letter.' : 'Use Command or Control with a letter.';
    }
    return shortcutProblem(chord, value, highlights, global);
  }, [value, highlights, global]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const save = useCallback(async (id: keyof UserKeys, chords: string[]) => {
    if (!onSave || busy) return;
    setBusy(true); setRecording(undefined); setProblem('');
    try { await onSave({ ...value, [id]: chords }); }
    catch (error) { setProblem(`Could not save shortcut. ${String(error)}`); }
    finally { setBusy(false); }
  }, [busy, onSave, value]);

  const handleNativeChord = useCallback((chord: string) => {
    if (!recording) return;
    const conflict = problemFor(chord);
    if (conflict) {
      setRecording(undefined);
      setProblem(conflict);
    } else {
      void save(recording, [...value[recording], chord]);
    }
  }, [recording, save, value, problemFor]);

  useNativeHotkeyCapture(recording !== undefined, handleNativeChord);
  if (!commands.length) return null;
  return <section><h3>{highlights ? 'Editing toolbar · Highlighter' : 'Files'}</h3><dl>{commands.map(({ id, label }) => <div className="workspace-shortcut" key={id}><dt>{id in colors && <span className="shortcut-dot" style={{ backgroundColor: colors[id as keyof typeof colors] }} />}{label}</dt><dd className="file-hotkey-actions">
    {!value[id].length && <span>Unassigned</span>}
    {value[id].map((chord) => <kbd key={chord}>{chord}{onSave && <button type="button" disabled={busy} aria-label={`Remove ${chord} from ${label}`} onClick={() => void save(id, value[id].filter((key) => key !== chord))}>×</button>}</kbd>)}
    {onSave && <button type="button" disabled={busy} aria-label={`Add shortcut for ${label}`} data-recording-shortcut={recording === id} onClick={() => { setRecording(id); setProblem(''); }} onBlur={() => setRecording(undefined)} onKeyDown={(event) => {
      if (recording !== id || event.key === 'Tab') return;
      event.preventDefault(); event.stopPropagation();
      if (event.key === 'Escape') { setRecording(undefined); setProblem(''); return; }
      if (event.repeat || ['Shift', 'Meta', 'Control', 'Alt'].includes(event.key)) return;
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      const chord = (highlights ? highlightChord : fileChord)(event.nativeEvent);
      const conflict = problemFor(chord);
      if (conflict) setProblem(conflict);
      else if (chord) void save(id, [...value[id], chord]);
    }}>{recording === id ? 'Press keys…' : '+'}</button>}
    {onSave && value[id].join() !== DEFAULT_KEYS[id].join() && <button type="button" disabled={busy} aria-label={`Restore default for ${label}`} onClick={() => {
      const other = { ...value, [id]: [] };
      const conflict = DEFAULT_KEYS[id].map((chord) => shortcutProblem(chord, other, highlights, global)).find(Boolean);
      if (conflict) setProblem(conflict); else void save(id, DEFAULT_KEYS[id]);
    }}>↺</button>}
  </dd></div>)}</dl>{problem && <p role="alert">{problem}</p>}</section>;
}
