import { formatDate } from '../dates';
import { periodicCatalog, periodKey } from '../periodic';
import type { AssistantContext } from './types';

/** A connected agent can send a request after the Mac has slept overnight. */
export function currentAssistantContext(context: AssistantContext, now = new Date()): AssistantContext {
  if (formatDate(context.now, 'YYYY-MM-DD') === formatDate(now, 'YYYY-MM-DD')) return { ...context, now };
  const catalog = periodicCatalog(context.files, context.periodic, context.texts, context.recognition);
  const key = periodKey('day', now);
  return { ...context, now, dailyPath: catalog.index.get(key), dailyAmbiguous: !catalog.index.has(key) && (catalog.matches.get(key)?.length ?? 0) > 1 };
}
