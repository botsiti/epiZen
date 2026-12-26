import { useCallback, useEffect, useState } from 'react';
import { listCalendars, type CalendarInfo } from '../../lib/api';
import { LOCAL_CALENDAR } from '../../lib/calendarSources';
import type { CategoryCalendars } from '../../lib/categoryCalendars';
import { calendarFor, calendarLabel } from '../../lib/plans';
import { textIdentity } from '../../lib/text';
import { useCalendarChanges } from '../calendar/useCalendarChanges';
import { useTaskColor } from '../CategoryColors';
import { Select, type SelectOption } from '../Select';
import './categoryCalendarPreferences.css';

export interface CategoryCalendarPreferencesProps {
  value: CategoryCalendars;
  legacyPlanCalendars?: Record<string, string>;
  categories: string[];
  onChange: (value: CategoryCalendars) => void;
}

export function CategoryCalendarPreferences({
  value,
  legacyPlanCalendars = {},
  categories,
  onChange,
}: CategoryCalendarPreferencesProps) {
  const [calendars, setCalendars] = useState<CalendarInfo[]>();
  const [problem, setProblem] = useState<string>();
  const [revision, setRevision] = useState(0);
  const color = useTaskColor();

  const reload = useCallback(() => setRevision((i) => i + 1), []);
  useCalendarChanges(reload);

  useEffect(() => {
    let current = true;
    void listCalendars().then(
      (items) => {
        if (current) {
          setCalendars(items);
          setProblem(undefined);
        }
      },
      (error: unknown) => {
        if (current) setProblem(String(error));
      },
    );
    return () => {
      current = false;
    };
  }, [revision]);

  const uniqueCategories: { key: string; label: string }[] = [];
  const seen = new Set<string>();
  for (const tag of categories) {
    const key = textIdentity(tag);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    uniqueCategories.push({ key, label: tag });
  }

  const allCalendars = calendars ?? [];
  const writable = allCalendars.filter((one) => one.writable);
  const personal = writable.find((one) => one.id === LOCAL_CALENDAR);
  const orderedWritable = [
    ...(personal ? [personal] : []),
    ...writable.filter((one) => one.id !== LOCAL_CALENDAR),
  ];

  const updateCategory = (key: string, nextCalendar: string) => {
    if (!nextCalendar) {
      if (!Object.hasOwn(value, key)) return;
      const next = { ...value };
      delete next[key];
      onChange(next);
      return;
    }
    if (value[key] === nextCalendar) return;
    onChange({ ...value, [key]: nextCalendar });
  };

  return (
    <section
      className="category-calendar-preferences"
      aria-label="Task category calendars"
      data-testid="category-calendar-preferences"
    >
      <h3>Task category calendars</h3>
      <p>Choose which calendar new tasks in each category use. Multiple categories can share one calendar.</p>
      {problem ? (
        <div role="status">
          Calendars couldn’t be loaded.{' '}
          <button type="button" className="quiet-button" onClick={() => setRevision((i) => i + 1)}>
            Retry
          </button>
        </div>
      ) : !calendars ? (
        <p role="status">Loading calendars…</p>
      ) : !uniqueCategories.length ? (
        <p>No task categories yet.</p>
      ) : (
        <ul className="category-calendar-list">
          {uniqueCategories.map(({ key, label }) => {
            const savedId = Object.hasOwn(value, key) ? value[key] : undefined;
            const autoCal = calendarFor(key, allCalendars, legacyPlanCalendars);
            const knownSaved = savedId ? allCalendars.find((one) => one.id === savedId) : undefined;
            const unavailable = Boolean(savedId && !orderedWritable.some((one) => one.id === savedId));
            const options: SelectOption[] = [
              {
                value: '',
                label: autoCal ? `Automatic (${calendarLabel(autoCal)})` : 'Automatic',
                dotColor: autoCal?.color,
              },
              ...(unavailable && savedId
                ? [{
                    value: savedId,
                    label: knownSaved ? `Unavailable calendar (${calendarLabel(knownSaved)})` : 'Unavailable calendar',
                    disabled: true,
                  }]
                : []),
              ...orderedWritable.map((one) => ({
                value: one.id,
                label: calendarLabel(one),
                dotColor: one.color,
              })),
            ];
            return (
              <li key={key} className="category-calendar-row">
                <span className="category-calendar-name">
                  <i aria-hidden="true" style={{ background: color(label) }} />
                  <span>{label}</span>
                </span>
                <Select
                  compact
                  align="end"
                  aria-label={`Calendar for ${label}`}
                  data-testid={`category-calendar-${key}`}
                  value={savedId ?? ''}
                  onChange={(next) => updateCategory(key, next)}
                  options={options}
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
