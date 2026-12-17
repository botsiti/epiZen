import { calendarDay } from '../calendarZone';
import { formatDate } from '../dates';
import { periodicCatalog, periodKey } from '../periodic';
import type { AssistantContext } from './types';

/** A connected agent can send a request after the Mac has slept overnight. */
export function currentAssistantContext(context: AssistantContext, now = new Date()): AssistantContext {
  const civilNow = context.calendarTimeZone ? calendarDay(now.getTime(), context.calendarTimeZone) : now;
  const prevCivil = context.calendarTimeZone ? calendarDay(context.now.getTime(), context.calendarTimeZone) : context.now;
  if (formatDate(prevCivil, 'YYYY-MM-DD') === formatDate(civilNow, 'YYYY-MM-DD')) return { ...context, now };
  const catalog = periodicCatalog(context.files, context.periodic, context.texts, context.recognition);
  const key = periodKey('day', civilNow);
  return { ...context, now, dailyPath: catalog.index.get(key), dailyAmbiguous: !catalog.index.has(key) && (catalog.matches.get(key)?.length ?? 0) > 1 };
}
