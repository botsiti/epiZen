import { useEffect, useState } from 'react';
import { calendarEvents, listCalendars, onTrayShown } from '../../lib/api';
import { calendarDayStart, systemCalendarZone } from '../../lib/calendarZone';
import { addDays } from '../../lib/dates';
import { defaultTaskColor } from '../../lib/categories';
import { eventColor } from '../../lib/calendarSources';
import { parseTaskUrl } from '../../lib/plans';

/** On opening the panel, use the first scheduled occurrence today for each linked task. */
export function useTrayTaskColors(scope: string | undefined, vault: string | undefined, path: string | undefined, day: Date, resolve: (path: string, id: string) => string, taskColor = defaultTaskColor, zone = systemCalendarZone()) {
  const [snapshot, setSnapshot] = useState<{ key: string; colors: Map<string, string> }>();
  const key = JSON.stringify([scope, vault, path, day, zone]);
  useEffect(() => {
    if (!scope || !vault || !path) return;
    const from = calendarDayStart(day, zone);
    const to = calendarDayStart(addDays(day, 1), zone);
    let revision = 0;
    let live = true;
    const read = async () => {
      const request = ++revision;
      const colors = new Map<string, string>();
      try {
        const [calendars, events] = await Promise.all([listCalendars(), calendarEvents(from, to)]);
        for (const event of events) {
          const link = parseTaskUrl(event.url);
          if (link?.vault === vault && resolve(link.note, link.id) === path && !colors.has(link.id)) colors.set(link.id, eventColor(event, calendars, taskColor));
        }
      } finally {
        // If an account becomes unavailable, use the task's own category colour.
        if (live && request === revision) setSnapshot({ key, colors });
      }
    };
    const listener = onTrayShown(() => { if (live) void read().catch(() => undefined); });
    void listener.catch(() => undefined);
    return () => { live = false; void listener.then((stop) => stop(), () => undefined); };
  }, [scope, vault, path, key, day, zone, resolve, taskColor]);
  return snapshot?.key === key ? snapshot.colors : undefined;
}
