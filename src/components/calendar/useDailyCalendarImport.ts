import { useCallback, useState } from 'react';
import { calendarImportEvents, createNote } from '../../lib/api';
import { calendarQueryRange, systemCalendarZone } from '../../lib/calendarZone';
import { addCalendarTasks, dailyCalendarTasks, importSources, type DailyCalendarImport } from '../../lib/dailyCalendarImport';
import { assertPeriodicNote, builtInPeriodicText, type Period, type PeriodicRecognition, type PeriodicSettings } from '../../lib/periodic';
import { reason, type NoteChange } from './useNoteWriter';

interface MissedImport { root: string; path: string; date: Date; message: string }

export function useDailyCalendarImport(root: string | undefined, enabled: boolean, rules: DailyCalendarImport, categories: string[],
  zonePreference: string | undefined, write: NoteChange, periodic: PeriodicSettings, recognition: PeriodicRecognition, occurrenceNotes?: ReadonlyMap<string, string>) {
  const [missed, setMissed] = useState<MissedImport[]>([]);
  const [retrying, setRetrying] = useState(false);
  const readTasks = useCallback(async (date: Date) => {
    if (!enabled) return [];
    const sources = importSources(rules);
    if (!sources.length) return [];
    const zone = zonePreference ?? systemCalendarZone();
    const { from, to } = calendarQueryRange(date, 1, zone);
    const events = await calendarImportEvents(from, to, sources.map((c) => c.id));
    return dailyCalendarTasks(events, date, zone, rules, categories).filter(task => !occurrenceNotes?.has(task.focusId));
  }, [enabled, rules, categories, zonePreference, occurrenceNotes]);
  const newDayText = useCallback(async (date: Date) =>
    addCalendarTasks(builtInPeriodicText('day', date), await readTasks(date)), [readTasks]);
  const create = useCallback(async (
    period: Period,
    date: Date,
    path: string,
    edit?: (text: string) => string | undefined,
    beforeCreate?: () => boolean | Promise<boolean>,
  ) => {
    if (!root) throw new Error('No vault is open.');
    let text = builtInPeriodicText(period, date);
    let failure: string | undefined;
    if (period === 'day') {
      try { text = addCalendarTasks(text, await readTasks(date)); }
      catch (error) { failure = reason(error); }
    }
    if (beforeCreate && !(await beforeCreate())) return undefined;
    text = edit?.(text) ?? text;
    await createNote(path, text, root);
    if (failure !== undefined) {
      const item = { root, path, date, message: failure };
      setMissed((items) => [...items.filter((e) => e.root !== root || e.path !== path), item]);
    }
    return text;
  }, [root, readTasks]);
  const pending = missed.find((item) => item.root === root);
  const dismiss = () => setMissed((items) => items.filter((item) => item !== pending));
  const retry = async () => {
    if (!pending || retrying || !enabled) return;
    setRetrying(true);
    try {
      const tasks = await readTasks(pending.date);
      await write(pending.path, (text) => {
        assertPeriodicNote(pending.path, text, 'day', pending.date, periodic, recognition);
        return addCalendarTasks(text, tasks);
      });
      dismiss();
    } catch (error) { setMissed((items) => items.map((item) => item === pending ? { ...item, message: reason(error) } : item)); }
    finally { setRetrying(false); }
  };
  return { create, newDayText, pending, retry, dismiss, retrying };
}
