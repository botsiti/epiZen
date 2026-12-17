import { useAutosave } from '../useAutosave';
import { useLayoutEffect, useRef, useState } from 'react';
import type { Habit } from '../../lib/habits';
import './habit-values.css';

export function HabitValueControl({ habit, value, onSave }: {
  habit: Habit;
  value?: number;
  onSave: (value: number) => Promise<void>;
}) {
  const [draft, setDraft] = useState<{ original?: number; input: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { schedule } = useAutosave();
  const current = useRef(value);
  useLayoutEffect(() => { current.current = value; }, [value]);
  const tracking = habit.tracking;
  if (!tracking) return null;

  const save = async (next: number, original: number | undefined) => {
    setError('');
    if (original !== current.current) {
      setError('This value changed while editing. Reopen it to use the latest entry.');
      return habit.path ?? habit.name;
    }
    setBusy(true);
    try { await onSave(next); setDraft(undefined); return undefined; }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); return habit.path ?? habit.name; }
    finally { setBusy(false); }
  };
  const edit = (input: string, original: number | undefined) => {
    setDraft({ input, original }); setError('');
    schedule(() => input.trim() && Number.isFinite(Number(input)) && (tracking.kind !== 'goal' || Number(input) >= 0)
      ? save(Number(input), original) : Promise.resolve(undefined), () => input);
  };

  return <div className="habit-value-control">
    {draft ? <form onSubmit={(event) => event.preventDefault()}>
      <label><input aria-label={`${habit.name} value`} autoFocus type="number" required step="any" min={tracking.kind === 'goal' ? 0 : undefined}
        value={draft.input} onChange={(event) => edit(event.target.value, draft.original)} disabled={busy} /> {tracking.unit}</label>
      {error && <button type="button" disabled={busy} onClick={() => edit(draft.input, draft.original)}>Retry</button>}
      <button type="button" disabled={busy} onClick={() => { setDraft(undefined); setError(''); }}>Done</button>
    </form> : <>
      <button type="button" disabled={busy} aria-label={`Log ${habit.name} value`} onClick={() => {
        setError(''); setDraft({ original: value, input: value?.toString() ?? '' });
      }}>{value ?? (tracking.kind === 'goal' ? 0 : 'Log')}{tracking.kind === 'goal' && ` / ${tracking.target}`} {tracking.unit}</button>
      {tracking.kind === 'goal' && <button type="button" className="habit-increment" disabled={busy}
        aria-label={`Add one to ${habit.name}`} onClick={() => void save((value ?? 0) + 1, value)}>+1</button>}
    </>}
    {error && <span role="alert">{error}</span>}
  </div>;
}
