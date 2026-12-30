import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  calendarAccess,
  calendarEvents,
  createEvent,
  deleteEvent,
  listCalendars,
  updateEvent,
  type CalendarEventChange,
  type CalendarAccess,
  type CalendarEvent,
  type CalendarInfo,
  type NewCalendarEvent,
  type Occurrence,
} from '../../lib/api';
import { useCalendarChanges } from './useCalendarChanges';
import { reason } from './useNoteWriter';

export interface PlansApi {
  /** `undefined` until Epizen knows. */
  access?: CalendarAccess;
  calendars: CalendarInfo[];
  /** The events of the days on show. */
  events: CalendarEvent[];
  /** True while the current range has not settled its initial read yet. */
  loading: boolean;
  /** Why the last read or change of Calendar didn't happen, if it didn't. */
  error?: string;
  refresh: () => void;
  create: (event: NewCalendarEvent) => Promise<boolean>;
  move: (at: Occurrence, start: number, end: number) => Promise<boolean>;
  edit: (at: Occurrence, fields: CalendarEventChange, future?: boolean) => Promise<CalendarEvent>;
  remove: (at: Occurrence, future?: boolean) => Promise<boolean>;
}

/** How often the events on show are read again while the window is open: Calendar changes them too. */
const REFRESH_MS = 60_000;
const same = (at: Occurrence) => (event: CalendarEvent) => event.id === at.id && event.start === at.start && (at.calendar === undefined || event.calendar === at.calendar) && (at.originalStart === undefined || event.originalStart === at.originalStart);

/**
 * Apple Calendar's events between `from` and `to`, read again when the range changes, when the
 * window comes back to the front, every minute, and after each change made here.
 */
export function usePlans(visibleFrom: number, visibleTo: number): PlansApi {
  // Drilling into a day of an already loaded week should not clear the events
  // and make another native round trip. Keep just one source interval. Day-only
  // visits still request a single day, and sync, focus and writes refresh as usual.
  const [range, setRange] = useState({ from: visibleFrom, to: visibleTo });
  const { from, to } = range;
  if (visibleFrom < from || visibleTo > to) setRange({ from: visibleFrom, to: visibleTo });
  const [access, setAccess] = useState<CalendarAccess>();
  const [calendars, setCalendars] = useState<CalendarInfo[]>([]);
  const [snapshot, setSnapshot] = useState<{ from: number; to: number; events: CalendarEvent[] }>();
  const [settled, setSettled] = useState<{ from: number; to: number }>();
  const [writeError, setWriteError] = useState<string>();
  const [error, setError] = useState<string>();
  const [reads, setReads] = useState(0);
  const revision = useRef(0);
  const reload = useCallback(() => {
    revision.current += 1;
    setReads(revision.current);
  }, []);

  useEffect(() => {
    // Only the latest read lands: one for an earlier range that answers late is dropped.
    let current = true;
    const readable = () => current && reads === revision.current;
    const readRange = (localOnly: boolean) => Promise.all([listCalendars(localOnly), calendarEvents(from, to, localOnly)]);
    const load = async () => {
      const permission = await calendarAccess();
      if (!readable()) return;
      setAccess(permission);
      let warning: string | undefined;
      const [all, found] = await readRange(permission !== 'allowed').catch((error: unknown) => {
        if (permission !== 'allowed') throw error;
        warning = `Account calendars couldn’t be read. ${reason(error)}`;
        return readRange(true);
      });
      if (!readable()) return;
      setCalendars(all);
      setSnapshot({ from, to, events: found });
      setSettled({ from, to });
      setError(warning);
    };
    void load().catch((err: unknown) => {
      if (readable()) { setSnapshot(undefined); setSettled({ from, to }); setCalendars([]); setError(`Calendar couldn’t be read: ${reason(err)}`); }
    });
    return () => {
      current = false;
    };
  }, [from, to, reads]);

  useCalendarChanges(reload);
  useEffect(() => {
    const timer = setInterval(reload, REFRESH_MS);
    return () => {
      clearInterval(timer);
    };
  }, [reload]);

  const publish = useCallback((apply: (list: CalendarEvent[]) => CalendarEvent[]) => {
    setSnapshot((current) => current?.from === from && current.to === to
      ? { ...current, events: apply(current.events).filter((event) => event.start < to && event.end > from) }
      : current);
  }, [from, to]);

  // A change shows at once (what Calendar answered), then everything on show is read again.
  const change = useCallback(
    async (work: () => Promise<(list: CalendarEvent[]) => CalendarEvent[]>, failed: string) => {
      try {
        const apply = await work();
        publish(apply);
        setWriteError(undefined);
      } catch (err) {
        setWriteError(`${failed}: ${reason(err)}`);
        reload();
        return false;
      }
      reload();
      return true;
    },
    [publish, reload],
  );
  const events = useMemo(() => {
    if (!snapshot || snapshot.from !== from || snapshot.to !== to) return EMPTY_EVENTS;
    if (visibleFrom === from && visibleTo === to) return snapshot.events;
    return snapshot.events.filter((event) => event.start < visibleTo && event.end > visibleFrom);
  }, [from, to, visibleFrom, visibleTo, snapshot]);

  return {
    access,
    calendars,
    events,
    loading: settled?.from !== from || settled.to !== to,
    error: [writeError, error].filter(Boolean).join(' ') || undefined,
    refresh: reload,
    create: (event) =>
      change(async () => {
        const made = await createEvent(event);
        return (list) => [...list.filter((event) => !same(made)(event)), made];
      }, event.url ? 'The task is saved in its note. Calendar could not confirm the plan' : 'Calendar could not confirm the event'),
    move: (at, start, end) =>
      change(async () => {
        const moved = await updateEvent(at, { start, end });
        return (list) => list.map((event) => (same(at)(event) ? moved : event));
      }, 'The plan wasn’t moved in Calendar'),
    edit: async (at, fields, future) => {
      try {
        const edited = await updateEvent(at, fields, future);
        publish((list) => list.map((event) => same(at)(event) ? edited : event));
        return edited;
      } finally {
        reload();
      }
    },
    remove: (at, future) =>
      change(async () => {
        await deleteEvent(at, future);
        return (list) => list.filter((event) => !same(at)(event));
      }, 'The plan wasn’t deleted from Calendar'),
  };
}

const EMPTY_EVENTS: CalendarEvent[] = [];
