import { useEffect, useState } from 'react';
import { listCalendars, type CalendarInfo } from '../../lib/api';
import { type DailyCalendarImport, type ImportCalendar } from '../../lib/dailyCalendarImport';
import { LOCAL_CALENDAR } from '../../lib/calendarSources';
import { textIdentity } from '../../lib/text';
import { useTaskColor } from '../CategoryColors';
import './calendarImportPreferences.css';

export function CalendarImportPreferences({ value, categories, onChange }: {
  value: DailyCalendarImport; categories: string[]; onChange: (value: DailyCalendarImport) => void;
}) {
  const [calendars, setCalendars] = useState<CalendarInfo[]>();
  const [problem, setProblem] = useState<string>();
  const [revision, setRevision] = useState(0);
  const color = useTaskColor();
  useEffect(() => {
    let current = true;
    const refresh = () => setRevision((i) => i + 1);
    void listCalendars().then((items) => { if (current) { setCalendars(items); setProblem(undefined); } },
      (error: unknown) => { if (current) setProblem(String(error)); });
    window.addEventListener('focus', refresh);
    return () => { current = false; window.removeEventListener('focus', refresh); };
  }, [revision]);
  const choose = (rule: ImportCalendar) =>
    onChange({ ...value, calendars: [...value.calendars.filter((c) => c.id !== rule.id), rule] });
  const remove = (id: string) => onChange({ ...value, calendars: value.calendars.filter((c) => c.id !== id) });
  return <section className="daily-calendar-import" aria-label="Daily note tasks">
    <h3>Tasks for new daily notes</h3>
    <p>Choose calendars to copy events from on their start date. Each occurrence becomes an unchecked task.</p>
    {problem ? <div role="status">Calendars couldn’t be loaded. <button type="button" className="quiet-button" onClick={() => setRevision((i) => i + 1)}>Retry</button></div>
      : !calendars ? <p role="status">Loading calendars…</p> : !calendars.length && <p>No connected calendars.</p>}
    {calendars?.map((calendar) => {
      const rule = value.calendars.find((c) => c.id === calendar.id);
      const name = [calendar.source, calendar.title].filter(Boolean).join(' · ');
      return <div className="import-source" key={calendar.id}>
        <label className="import-source-toggle">
          <input type="checkbox" aria-label={`Import from ${name}`} checked={!!rule}
            onChange={(e) => e.target.checked ? choose({ id: calendar.id, name, category: categories.find((tag) => textIdentity(tag) === textIdentity(calendar.title)) ?? null }) : remove(calendar.id)} />
          <i style={{ background: calendar.color }} /><span>{calendar.title}</span><small>{calendar.source}</small>
        </label>
        {rule && <div className="import-rule">
          {calendar.id !== LOCAL_CALENDAR && <label className="import-recurring"><input type="checkbox" checked={!!rule.recurringOnly}
            onChange={(e) => choose({ ...rule, recurringOnly: e.target.checked })} aria-label={`Repeating events only in ${name}`} /> Repeating events only</label>}
          <label className="import-fallback">Other event titles
          <select aria-label={`Other event titles in ${name}`} value={rule.category ?? ''} onChange={(e) => choose({ ...rule, category: e.target.value || null })}>
            <option value="">Skip</option>
            {rule.category && !categories.includes(rule.category) && <option value={rule.category}>Skip · {rule.category} unavailable</option>}
            {categories.map((tag) => <option value={tag} key={tag}>Use #{tag}</option>)}
          </select></label></div>}
      </div>;
    })}
    {calendars && value.calendars.filter((rule) => !calendars.some((c) => c.id === rule.id)).map((rule) =>
      <div key={rule.id} className="import-source-toggle"><span>{rule.name || 'Unavailable calendar'}</span><button className="quiet-button" type="button" onClick={() => remove(rule.id)}>Remove</button></div>)}
    {value.calendars.length > 0 && <>
      <p className="import-help">An event titled “sport” uses the sport category when it exists. For other titles, choose a category above or skip them.</p>
      <details className="import-exclusions"><summary>Exclude categories <span>{value.excluded.length || 'None'}</span></summary>
        <div>{[...new Set([...categories, ...value.excluded])].map((tag) => <label key={tag}>
          <input type="checkbox" aria-label={`Exclude ${tag}`} checked={value.excluded.includes(tag)}
            onChange={(e) => onChange({ ...value, excluded: e.target.checked ? [...value.excluded, tag] : value.excluded.filter((t) => t !== tag) })} />
          <i style={{ background: color(tag) }} />{tag}
        </label>)}</div>
      </details>
    </>}
  </section>;
}
