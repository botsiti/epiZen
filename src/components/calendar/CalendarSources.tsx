import { useCallback, useEffect, useState } from 'react';
import { calendarAccess, calendarCatalog, connectCalendar, listCalendars, openCalendarSettings, type CalendarAccess, type CalendarInfo } from '../../lib/api';
import { allowMacCalendars, calendarAccessActionLabel } from '../../lib/calendarPermission';
import { LOCAL_CALENDAR } from '../../lib/calendarSources';
import { CalendarDialog } from './CalendarDetails';
import { useCalendarChanges } from './useCalendarChanges';
import { reason } from './useNoteWriter';

interface Sources {
  access: CalendarAccess;
  catalog: CalendarInfo[];
  enabled: Set<string>;
}

export function CalendarSources({ trigger, onClose, onChange, onManageCategories, onClearPermissionDismissed }: {
  trigger: HTMLElement;
  onClose: () => void;
  onChange: () => void;
  onManageCategories?: () => void;
  onClearPermissionDismissed?: () => void;
}) {
  const [sources, setSources] = useState<Sources>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const reload = useCallback(() => setRevision((n) => n + 1), []);
  useCalendarChanges(reload);
  useEffect(() => {
    let active = true;
    Promise.all([calendarAccess(), calendarCatalog(), listCalendars()]).then(([access, catalog, selected]) => {
      if (active) { setSources({ access, catalog, enabled: new Set(selected.map((one) => one.id)) }); setError(undefined); }
    }, (err: unknown) => { if (active) setError(reason(err)); });
    return () => { active = false; };
  }, [revision]);

  const apply = async (action: () => Promise<unknown>) => {
    setBusy(true);
    try { await action(); setRevision((n) => n + 1); onChange(); }
    catch (err) { setError(reason(err)); }
    finally { setBusy(false); }
  };

  const accounts = new Map<string, CalendarInfo[]>();
  for (const calendar of sources?.catalog ?? []) {
    if (calendar.id === LOCAL_CALENDAR) continue;
    const id = calendar.sourceId ?? 'system';
    const group = accounts.get(id);
    if (group) group.push(calendar);
    else accounts.set(id, [calendar]);
  }
  return <CalendarDialog title="Calendars" returnFocus={trigger} onClose={onClose} saving={busy}>
    <section className="cal-source-local">
      <div><h3>Epizen</h3><span>On this Mac</span></div>
      <p>Personal plans use your daily task categories.</p>
      {onManageCategories && <button className="nav-chip" type="button" onClick={onManageCategories}>Edit task categories</button>}
    </section>
    <div className="cal-source-heading"><h3>Account calendars</h3>
      <button className="nav-chip" type="button" disabled={busy} onClick={() => void apply(() => openCalendarSettings(true))}>Add account…</button>
    </div>
    <p className="cal-source-hint">Add iCloud or Google in Internet Accounts and enable Calendars. Choose which calendars appear here.</p>
    {error && <p role="alert">{error} <button type="button" onClick={() => setRevision((n) => n + 1)}>Retry</button></p>}
    {!sources && !error && <p role="status">Loading calendars…</p>}
    {sources && sources.access !== 'allowed' && <button type="button" className="nav-chip is-action" disabled={busy}
      onClick={() => void apply(async () => {
        onClearPermissionDismissed?.();
        await allowMacCalendars(sources.access);
      })}>
      {calendarAccessActionLabel(sources.access)}
    </button>}
    {sources?.access === 'allowed' && !accounts.size && <p>No account calendars available.</p>}
    {Array.from(accounts, ([id, calendars]) => <fieldset className="cal-source-group" key={id} disabled={busy}>
      <legend>{calendars[0]?.source ?? 'Apple Calendar'}</legend>
      {calendars.map((one) => <label key={one.id}>
        <i aria-hidden="true" style={{ background: one.color }} />
        <span>{one.title}</span>{!one.writable && <small>Read only</small>}
        <input type="checkbox" aria-label={one.title} aria-description={one.writable ? undefined : 'Read only'} checked={sources?.enabled.has(one.id) ?? false}
          onChange={(event) => { const enabled = event.target.checked; void apply(() => connectCalendar(one.id, enabled)); }} />
      </label>)}
    </fieldset>)}
  </CalendarDialog>;
}
