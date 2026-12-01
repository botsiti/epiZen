import type { CalendarEvent, CalendarInfo } from './api';
import { defaultTaskColor } from './categories';
import { parseTaskUrl } from './plans';

export const LOCAL_CALENDAR = 'epizen:personal';

export function eventColor(event: CalendarEvent, calendars: CalendarInfo[], taskColor = defaultTaskColor) {
  if (event.calendar === LOCAL_CALENDAR && parseTaskUrl(event.url)) return taskColor(event.title);
  return calendars.find((calendar) => calendar.id === event.calendar)?.color ?? 'var(--accent)';
}
