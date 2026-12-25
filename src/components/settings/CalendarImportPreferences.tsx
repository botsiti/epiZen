import { useEffect, useState } from 'react';
import { listCalendars, type CalendarInfo } from '../../lib/api';
import { calendarOnlySource, type DailyCalendarImport, type ImportCalendar } from '../../lib/dailyCalendarImport';
import { LOCAL_CALENDAR } from '../../lib/calendarSources';
import { textIdentity } from '../../lib/text';
import { useTaskColor } from '../CategoryColors';
import { Select } from '../Select';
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
    <h3>Daily note tasks</h3>
    <p>Import events as tasks when a daily note is created. Choose Calendar only to keep scheduled blocks out of daily notes.</p>
    {problem ? <div role="status">Calendars couldn’t be loaded. <button type="button" className="quiet-button" onClick={() => setRevision((i) => i + 1)}>Retry</button></div>
      : !calendars ? <p role="status">Loading calendars…</p> : !calendars.length && <p>No connected calendars.</p>}
    {calendars?.map((calendar) => {
      const rule = value.calendars.find((c) => c.id === calendar.id);
      const only = calendarOnlySource(value, calendar);
      const name = [calendar.source, calendar.title].filter(Boolean).join(' · ');
      return <div className="import-source" key={calendar.id}>
        <div className="import-source-title"><i style={{ background: calendar.color }} /><strong>{calendar.title}</strong><small>{calendar.source}</small></div>
        <div className="import-source-choices">
          <label className="import-recurring"><input type="checkbox" checked={only} aria-label={`Calendar only for ${name}`}
            onChange={(e) => onChange({ ...value, calendarOnly: { ...value.calendarOnly, [calendar.id]: e.target.checked } })} />
            Calendar only</label>
          <label className="import-recurring"><input type="checkbox" aria-label={`Import from ${name}`} checked={!!rule && !only} disabled={only}
            onChange={(e) => e.target.checked ? choose({ id: calendar.id, name, category: categories.find((tag) => textIdentity(tag) === textIdentity(calendar.title)) ?? null }) : remove(calendar.id)} />
            Import events into daily tasks</label>
        </div>
        {rule && !only && <div className="import-rule">
          {calendar.id !== LOCAL_CALENDAR && <label className="import-recurring"><input type="checkbox" checked={!!rule.recurringOnly}
            onChange={(e) => choose({ ...rule, recurringOnly: e.target.checked })} aria-label={`Repeating events only in ${name}`} /> Repeating events only</label>}
          <label className="import-fallback">Other event titles
          <Select
            aria-label={`Other event titles in ${name}`}
            value={rule.category ?? ''}
            onChange={(next) => choose({ ...rule, category: next || null })}
            options={[
              { value: '', label: 'Skip' },
              ...(rule.category && !categories.includes(rule.category)
                ? [{ value: rule.category, label: `Skip · ${rule.category} unavailable` }]
                : []),
              ...categories.map((tag) => ({ value: tag, label: `Use #${tag}` })),
            ]}
          /></label></div>}
      </div>;
    })}
    {calendars && value.calendars.filter((rule) => !calendars.some((c) => c.id === rule.id)).map((rule) =>
      <div key={rule.id} className="import-source-toggle"><span>{rule.name || 'Unavailable calendar'}</span><button className="quiet-button" type="button" onClick={() => remove(rule.id)}>Remove</button></div>)}
    <details className="import-exclusions calendar-only-categories">
      <summary>Calendar-only categories <span>{value.calendarOnlyCategories?.length || 'None'}</span></summary>
      <p>Plans in these categories stay in Calendar. Existing tasks in these categories are hidden from daily task lists.</p>
      <CategoryVisibility value={value} categories={categories} onChange={onChange} />
    </details>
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

interface VisibilityProps {
  value: DailyCalendarImport;
  categories: string[];
  onChange: (value: DailyCalendarImport) => void;
}

function CategoryVisibility({ value, categories, onChange, daily }: VisibilityProps & { daily?: boolean }) {
  const color = useTaskColor();
  return (
      <div>{[...new Set([...categories, ...(value.calendarOnlyCategories ?? [])].map(textIdentity))].sort((a, b) => Number(b === 'routine') - Number(a === 'routine')).map((tag) => {
        const id = textIdentity(tag);
        const selected = value.calendarOnlyCategories ?? [];
        return <label key={id}><input type="checkbox" checked={selected.includes(id)} aria-label={daily ? `Hide ${tag} from daily tasks` : `Calendar only for category ${tag}`}
          onChange={(e) => onChange({ ...value, calendarOnlyCategories: e.target.checked ? [...selected, id] : selected.filter((item) => item !== id) })} />
          <i style={{ background: color(tag) }} />{tag === 'routine' ? 'Routine' : tag}</label>;
      })}</div>
  );
}

export function DailyTaskVisibility(props: VisibilityProps) {
  return <section className="daily-calendar-import import-exclusions daily-task-visibility" aria-label="Daily task visibility">
    <h3>Hide from daily tasks <span>{props.value.calendarOnlyCategories?.length ?? 0} hidden</span></h3>
    <p>Check a category to hide its tasks in Overview and Tasks and stop automatic imports from every calendar. Uncheck to restore visibility and imports. Events, notes and completions stay intact.</p>
    <CategoryVisibility {...props} daily />
  </section>;
}
