import { useTaskColor } from '../CategoryColors';
import { useAutosave } from '../useAutosave';
import { createContext, useContext, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { formatMinutes } from '../../lib/day';
import type { Rollup } from '../../lib/rollup';
import { calendarHourLabel, type Hours } from '../../lib/schedule';
import { Layer } from '../Layer';
import { Select } from '../Select';

const DialogPortalContext = createContext<HTMLElement | null>(null);

interface DialogProps {
  title: string;
  onClose: () => void;
  returnFocus: HTMLElement;
  saving?: boolean;
  children: ReactNode;
}

export function CalendarDialog({ title, onClose, returnFocus, saving, children }: DialogProps) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement | null>(null);
  const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    if (node?.showModal) node.showModal();
    else node?.setAttribute('open', '');
    node?.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    return () => { node?.close?.(); returnFocus.focus({ preventScroll: true }); };
  }, [returnFocus]);
  return <Layer>
    <dialog ref={(node) => { dialog.current = node; setPortalHost(node); }} className="calendar-details" aria-modal="true" aria-labelledby={heading}
      onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }}
      onCancel={(event) => { event.preventDefault(); if (!saving) onClose(); }}
      onClick={(event) => { if (event.target === dialog.current && !saving) onClose(); }}>
      <DialogPortalContext.Provider value={portalHost}>
        <div className="calendar-details-body">
          <header>
            <h2 id={heading}>{title}</h2>
            <button type="button" className="calendar-details-close" aria-label={`Close ${title.toLowerCase()}`} disabled={saving} onClick={onClose}>×</button>
          </header>
          {children}
        </div>
      </DialogPortalContext.Provider>
    </dialog>
  </Layer>;
}

export function CalendarActivity({ mode, title, totals, events, onOpenWeek, ...dialog }: {
  mode: 'day' | 'week'; title: string; totals: Rollup; events?: number; onOpenWeek?: () => void;
} & Pick<DialogProps, 'onClose' | 'returnFocus'>) {
  const taskColor = useTaskColor();
  const { logged, main, recovery, tasksDone, tasks } = totals.totals;
  return <CalendarDialog {...dialog} title={mode === 'week' ? 'Weekly activity' : 'Daily activity'}>
    <p className="cal-activity-date">{title}</p>
    <p className="cal-activity-total">{formatMinutes(logged)} <span>logged</span></p>
    <p className="cal-activity-meta">
      {tasks > 0 && <span>{tasksDone} of {tasks} tasks done</span>}
      {events !== undefined && <span data-testid="cal-planned">{events} {events === 1 ? 'event' : 'events'} in Calendar</span>}
    </p>
    {logged > 0 ? <>
      <div className="cal-activity-bar" aria-hidden="true">
        {totals.byCategory.map(([category, minutes]) => <span key={category.name} style={{ flexGrow: minutes, backgroundColor: taskColor(category.name) }} />)}
      </div>
      <dl className="cal-activity-split">
        <div><dt>Productive</dt><dd>{formatMinutes(main)}</dd></div>
        <div><dt>Recovery</dt><dd>{formatMinutes(recovery)}</dd></div>
      </dl>
      <dl className="cal-activity-categories" aria-label="Logged time by category">
        {totals.byCategory.map(([category, minutes]) => <div key={category.name}>
          <dt><span aria-hidden="true" style={{ backgroundColor: taskColor(category.name) }} />{category.name}</dt>
          <dd>{formatMinutes(minutes)}</dd>
        </div>)}
      </dl>
    </> : <p className="cal-activity-empty">No time logged in this {mode}.</p>}
    {onOpenWeek && <button type="button" className="cal-details-link" onClick={() => { dialog.onClose(); onOpenWeek(); }}>Open weekly note <span aria-hidden="true">→</span></button>}
  </CalendarDialog>;
}

const HOURS = Array.from({ length: 25 }, (_, hour) => hour * 60);

export function CalendarDayHours({ value, focus, onSave, ...dialog }: {
  value: Hours; focus: 'start' | 'end'; onSave: (value: Hours) => Promise<void>;
} & Pick<DialogProps, 'onClose' | 'returnFocus'>) {
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { schedule } = useAutosave('preferences');
  const change = (next: Hours) => {
    setDraft(next); setError('');
    schedule(async () => {
      setSaving(true);
      try { await onSave(next); return undefined; }
      catch (reason) { setError(`Couldn’t save day hours. ${String(reason)}`); return 'Day hours'; }
      finally { setSaving(false); }
    }, () => JSON.stringify(next));
  };
  return <CalendarDialog {...dialog} title="Day hours" saving={saving}>
    <form className="cal-hours-form" onSubmit={(event) => event.preventDefault()}>
      <DayHoursFields draft={draft} focus={focus} saving={saving} onChange={change} />
      {error && <p role="alert">{error}</p>}
      {error && <button type="button" onClick={() => change(draft)}>Retry</button>}
    </form>
  </CalendarDialog>;
}

function DayHoursFields({ draft, focus, saving, onChange }: {
  draft: Hours; focus: 'start' | 'end'; saving: boolean; onChange: (next: Hours) => void;
}) {
  const portalContainer = useContext(DialogPortalContext);
  const startId = useId();
  const endId = useId();
  return (
    <fieldset disabled={saving}>
      <div className="cal-hours-field">
        <label htmlFor={startId}>Day starts</label>
        <Select
          id={startId}
          aria-label="Day starts"
          data-initial-focus={focus === 'start' ? '' : undefined}
          portalContainer={portalContainer}
          disabled={saving}
          value={String(draft.first)}
          onChange={(next) => onChange({ ...draft, first: Number(next) })}
          options={HOURS.filter((minute) => minute < draft.last).map((minute) => ({
            value: String(minute),
            label: calendarHourLabel(minute),
          }))}
        />
      </div>
      <div className="cal-hours-field">
        <label htmlFor={endId}>Day ends</label>
        <Select
          id={endId}
          aria-label="Day ends"
          data-initial-focus={focus === 'end' ? '' : undefined}
          portalContainer={portalContainer}
          disabled={saving}
          value={String(draft.last)}
          onChange={(next) => onChange({ ...draft, last: Number(next) })}
          options={HOURS.filter((minute) => minute > draft.first).map((minute) => ({
            value: String(minute),
            label: calendarHourLabel(minute),
          }))}
        />
      </div>
    </fieldset>
  );
}
