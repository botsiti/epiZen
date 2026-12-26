import { useId, useState } from 'react';
import type { CalendarEvent, CalendarEventChange, CalendarInfo } from '../../lib/api';
import { calendarDayStart, calendarInstant, calendarMoment, systemCalendarZone } from '../../lib/calendarZone';
import { parseDate } from '../../lib/dates';
import { trackSave } from '../../lib/saving';
import { calendarLabel } from '../../lib/plans';
import { Select, type SelectOption } from '../Select';
import { reason } from './useNoteWriter';

interface EventTimes { start: string; end: string }

function eventTimes(event: CalendarEvent, zone: string): EventTimes {
  const value = (time: number) => {
    const local = calendarMoment(time, event.allDay ? systemCalendarZone() : zone);
    return event.allDay ? local.toPlainDate().toString() : local.toPlainDateTime().toString({ smallestUnit: 'minute' });
  };
  return { start: value(event.start), end: value(event.end) };
}

function changedTimes(times: EventTimes, expected: EventTimes, event: CalendarEvent, zone: string): CalendarEventChange {
  const parse = (value: string, original: number) => {
    const day = parseDate(value.slice(0, 10), 'YYYY-MM-DD');
    if (!day) throw new Error('Choose valid start and end dates.');
    if (event.allDay) return calendarDayStart(day, systemCalendarZone());
    const time = /T(\d{2}):(\d{2})$/.exec(value);
    if (!time) throw new Error('Choose valid start and end times.');
    return calendarInstant(day, Number(time[1]) * 60 + Number(time[2]), zone, original);
  };
  const start = times.start === expected.start ? undefined : parse(times.start, event.start);
  const end = times.end === expected.end ? undefined : parse(times.end, event.end);
  if ((end ?? event.end) <= (start ?? event.start)) throw new Error(event.allDay ? 'Choose an end date after the first day.' : 'Choose an end time after the start.');
  return { start, end };
}

export function EventTimingFields({ event, zone, onSave }: { event: CalendarEvent; zone: string; onSave: (fields: CalendarEventChange) => Promise<CalendarEvent> }) {
  const [saved, setSaved] = useState(event);
  const [value, setValue] = useState(() => eventTimes(event, zone));
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string>();
  const expected = eventTimes(saved, zone);
  const save = async () => {
    setWriting(true);
    setError(undefined);
    try {
      const write = onSave(changedTimes(value, expected, saved, zone));
      void trackSave(write.then(() => undefined, () => saved.title));
      const result = await write;
      setSaved(result);
      setValue(eventTimes(result, zone));
    } catch (error) { setError(reason(error)); }
    finally { setWriting(false); }
  };
  const type = event.allDay ? 'date' : 'datetime-local';
  return <div className="cal-event-timing">
    <label className="cal-editor-field">Starts<input disabled={writing} type={type} value={value.start} onChange={(e) => setValue({ ...value, start: e.target.value })} /></label>
    <label className="cal-editor-field">{event.allDay ? 'Ends (exclusive)' : 'Ends'}<input disabled={writing} type={type} value={value.end} onChange={(e) => setValue({ ...value, end: e.target.value })} /></label>
    {(value.start !== expected.start || value.end !== expected.end) && <button type="button" className="quiet-chip" disabled={writing} onClick={() => void save()}>{writing ? 'Saving…' : 'Save dates and times'}</button>}
    {error && <p className="cal-editor-meta is-error" role="alert">{error}</p>}
  </div>;
}


export function EventCalendarField({
  event,
  calendars,
  onMove,
  suggestedCategory,
  suggestedCalendar,
}: {
  event: CalendarEvent;
  calendars: CalendarInfo[];
  onMove: (calendarId: string) => Promise<CalendarEvent>;
  suggestedCategory?: string;
  suggestedCalendar?: CalendarInfo;
}) {
  const selectId = useId();
  const [moving, setMoving] = useState(false);
  const [error, setError] = useState<string>();
  const current = calendars.find((one) => one.id === event.calendar);
  const writable = calendars.filter((one) => one.writable);
  const readOnly = !event.writable;
  const recurring = Boolean(event.recurring);
  const disabled = moving || readOnly || recurring || writable.length === 0;

  const options: SelectOption[] = writable.map((one) => ({
    value: one.id,
    label: calendarLabel(one),
    dotColor: one.color,
  }));
  if (!options.some((option) => option.value === event.calendar)) {
    options.unshift({
      value: event.calendar,
      label: current ? calendarLabel(current) : event.calendar,
      dotColor: current?.color,
      disabled: true,
    });
  }

  const moveTo = async (nextCalendar: string) => {
    if (disabled || nextCalendar === event.calendar) return;
    setMoving(true);
    setError(undefined);
    try {
      const write = onMove(nextCalendar);
      void trackSave(write.then(() => undefined, () => event.title));
      await write;
    } catch (err) {
      setError(reason(err));
    } finally {
      setMoving(false);
    }
  };

  const hint = readOnly
    ? 'Read-only calendar'
    : recurring
      ? 'Repeating events stay on their current calendar.'
      : undefined;
  const showSuggestion = !readOnly && !recurring && suggestedCategory && suggestedCalendar && suggestedCalendar.id !== event.calendar;

  return (
    <div className="cal-calendar-field" data-testid="edit-calendar-field">
      <label htmlFor={selectId}>Calendar</label>
      <Select
        id={selectId}
        aria-label="Calendar"
        value={event.calendar}
        disabled={disabled}
        options={options}
        onChange={(next) => void moveTo(next)}
        data-testid="edit-event-calendar"
      />
      {hint && <p className="cal-editor-meta" data-testid="edit-calendar-hint">{hint}</p>}
      {showSuggestion && (
        <div className="cal-calendar-suggestion" data-testid="edit-calendar-suggestion">
          <span>Default for {suggestedCategory} is {calendarLabel(suggestedCalendar)}</span>
          <button
            type="button"
            className="quiet-chip"
            disabled={moving}
            onClick={() => void moveTo(suggestedCalendar.id)}
            data-testid="edit-calendar-move-suggested"
          >
            {moving ? 'Moving…' : `Move to ${calendarLabel(suggestedCalendar)}`}
          </button>
        </div>
      )}
      {error && <p className="cal-editor-meta is-error" role="alert">{error}</p>}
    </div>
  );
}

export interface FirstCheckIn { done?: boolean; minutes?: number; step?: string }

/** Opening an event never writes. The first check-in creates or binds its note task atomically. */
export function FirstCheckInFields({ onSave }: { onSave: (change: FirstCheckIn) => Promise<void> }) {
  const [done, setDone] = useState(false);
  const [minutes, setMinutes] = useState('');
  const [step, setStep] = useState('');
  const [writing, setWriting] = useState(false);
  const [error, setError] = useState<string>();
  const valid = !minutes || /^\d+$/.test(minutes) && Number(minutes) <= 1440;
  const save = async () => {
    if (!valid || writing) return;
    setWriting(true);
    setError(undefined);
    try {
      const write = onSave({ done: done || undefined, minutes: minutes ? Number(minutes) : undefined, step: step.trim() });
      void trackSave(write.then(() => undefined, () => 'Daily task'));
      await write;
    } catch (error) { setError(reason(error)); }
    finally { setWriting(false); }
  };
  return <fieldset className="cal-event-tracking" disabled={writing}>
    <legend>Daily note</legend>
    <label className="cal-task-completed"><input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} />Completed</label>
    <label className="cal-editor-field">Minutes spent<input type="number" min={0} max={1440} value={minutes} placeholder="0" onChange={(e) => setMinutes(e.target.value)} /></label>
    <div className="cal-event-steps"><div><input aria-label="New step" placeholder="Add a step…" value={step} maxLength={256} onChange={(e) => setStep(e.target.value)} onKeyDown={(e) => {
      if (e.key === 'Enter' && !e.nativeEvent.isComposing && step.trim()) { e.preventDefault(); void save(); }
    }} /></div></div>
    {(done || minutes || step.trim()) && <button type="button" className="quiet-chip" disabled={!valid || writing} onClick={() => void save()}>{writing ? 'Saving…' : 'Save tracking'}</button>}
    {!valid && <p role="alert">Enter whole minutes from 0 to 1440.</p>}
    {error && <p className="cal-editor-meta is-error" role="alert">{error}</p>}
  </fieldset>;
}
