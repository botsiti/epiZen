import { useState } from 'react';
import type { CalendarEvent, CalendarEventChange } from '../../lib/api';
import { calendarDayStart, calendarInstant, calendarMoment, systemCalendarZone } from '../../lib/calendarZone';
import { parseDate } from '../../lib/dates';
import { trackSave } from '../../lib/saving';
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
