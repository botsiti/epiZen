import { useAutosave } from '../useAutosave';
import { useRef, useState } from 'react';
import type { ListChange } from '../../lib/mediaProperties';
import { LibraryDialog } from './LibraryDialog';
import { GenreSuggestions } from './GenreSuggestions';

export function MediaLabels({ label, property, values, onSave, suggestions = [] }: { suggestions?: string[]; label: string; property: string; values: string[]; onSave: (changes: ListChange[]) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  return <div className="media-labels" data-testid={`media-${label.toLowerCase()}`}>
    <span className="tile-label">{label}</span><div className="media-genres">{values.map((value) => <span key={value} className="media-genre">{value}</span>)}<button type="button" className="nav-chip" onClick={() => setEditing(true)} aria-label={`Edit ${label.toLowerCase()}`}>+</button></div>
    {editing && <LabelEditor suggestions={suggestions} label={label} property={property} values={values} onSave={onSave} onClose={() => setEditing(false)} />}
  </div>;
}
function LabelEditor({ label, property, values, onSave, onClose, suggestions }: { suggestions: string[]; label: string; property: string; values: string[]; onSave: (changes: ListChange[]) => Promise<void>; onClose: () => void }) {
  const before = useRef(values);
  const { schedule } = useAutosave();
  const [draft, setDraft] = useState(values);
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const withWord = () => [...new Set([...draft, ...word.split(',').map((value) => value.trim()).filter(Boolean)])];
  const persist = (next: string[]) => {
    setError('');
    schedule(async () => {
      setBusy(true);
      try { await onSave([{ key: property, before: before.current, after: next }]); before.current = next; return undefined; }
      catch (reason) { setError(String(reason)); return label; }
      finally { setBusy(false); }
    }, () => next.join(', '));
  };
  const commit = (next: string[]) => { setDraft(next); setWord(''); persist(next); };
  return <LibraryDialog title={`Edit ${label.toLowerCase()}`} onClose={() => { if (!busy) onClose(); }}><div className="add-body">
    <div className="media-genres">{draft.map((value) => <button type="button" key={value} className="media-genre is-removable" disabled={busy} onClick={() => commit(draft.filter((item) => item !== value))} aria-label={`Remove ${value}`}>{value} ×</button>)}</div>
    <form onSubmit={(event) => { event.preventDefault(); commit(withWord()); }}><label className="field"><span>Add {label.toLowerCase()}</span><input autoFocus value={word} disabled={busy} onChange={(event) => { const input = event.target.value; setWord(input); persist([...new Set([...draft, ...input.split(',').map((part) => part.trim()).filter(Boolean)])]); }} placeholder="Type a value and press Enter" /></label>{!busy && <GenreSuggestions query={word} selected={draft} suggestions={suggestions} onSelect={(value) => { commit([...draft, value]); }} />}</form>
    {error && <p className="form-error" role="alert">{error}</p>}<div className="add-actions"><button type="button" className="nav-chip" disabled={busy} onClick={onClose}>Done</button>{error && <button type="button" disabled={busy} onClick={() => persist(withWord())}>Retry</button>}</div>
  </div></LibraryDialog>;
}
