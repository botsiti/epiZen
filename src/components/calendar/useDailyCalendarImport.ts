import { useCallback, useEffect, useRef, useState } from 'react';
import { calendarAccess, calendarImportEvents, createNote, type CalendarAccess } from '../../lib/api';
import { allowMacCalendars, isBlockedCalendarAccess } from '../../lib/calendarPermission';
import { calendarQueryRange, systemCalendarZone } from '../../lib/calendarZone';
import { addCalendarTasks, dailyCalendarTasks, importSources, type DailyCalendarImport } from '../../lib/dailyCalendarImport';
import { assertPeriodicNote, builtInPeriodicText, type Period, type PeriodicRecognition, type PeriodicSettings } from '../../lib/periodic';
import { useCalendarChanges } from './useCalendarChanges';
import { reason, type NoteChange } from './useNoteWriter';

export interface MissedImport {
  root: string;
  path: string;
  date: Date;
  kind: 'permission' | 'error';
  access?: CalendarAccess;
  message: string;
}

export interface DailyCalendarImportOptions {
  editingPath?: string;
  permissionDismissed?: boolean;
  onDismissPermission?: () => void;
  onPermissionGranted?: () => void;
}

async function classifyFailure(error: unknown): Promise<Pick<MissedImport, 'kind' | 'access' | 'message'>> {
  const message = reason(error);
  const access = await calendarAccess().catch(() => 'allowed' as const);
  if (isBlockedCalendarAccess(access)) {
    return { kind: 'permission', access, message };
  }
  return { kind: 'error', message };
}

export function useDailyCalendarImport(
  root: string | undefined,
  enabled: boolean,
  rules: DailyCalendarImport,
  categories: string[],
  zonePreference: string | undefined,
  write: NoteChange,
  periodic: PeriodicSettings,
  recognition: PeriodicRecognition,
  occurrenceNotes?: ReadonlyMap<string, string>,
  options?: DailyCalendarImportOptions,
) {
  const editingPath = options?.editingPath;
  const permissionDismissed = options?.permissionDismissed ?? false;
  const onDismissPermission = options?.onDismissPermission;
  const onPermissionGranted = options?.onPermissionGranted;

  const [missed, setMissed] = useState<MissedImport[]>([]);
  const [retrying, setRetrying] = useState(false);
  const retryingRef = useRef(false);

  const readTasks = useCallback(async (date: Date) => {
    if (!enabled) return [];
    const sources = importSources(rules);
    if (!sources.length) return [];
    const zone = zonePreference ?? systemCalendarZone();
    const { from, to } = calendarQueryRange(date, 1, zone);
    const events = await calendarImportEvents(from, to, sources.map((c) => c.id));
    return dailyCalendarTasks(events, date, zone, rules, categories).filter((task) => !occurrenceNotes?.has(task.focusId));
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
    let failure: Pick<MissedImport, 'kind' | 'access' | 'message'> | undefined;
    if (period === 'day') {
      try { text = addCalendarTasks(text, await readTasks(date)); }
      catch (error) { failure = await classifyFailure(error); }
    }
    if (beforeCreate && !(await beforeCreate())) return undefined;
    text = edit?.(text) ?? text;
    await createNote(path, text, root);
    if (failure !== undefined) {
      const item: MissedImport = { root, path, date, ...failure };
      setMissed((items) => [...items.filter((e) => e.root !== root || e.path !== path), item]);
    }
    return text;
  }, [root, readTasks]);

  const pending = missed.find((item) => item.root === root);

  const removeItem = useCallback((target: MissedImport) => {
    setMissed((items) => items.filter((item) => item !== target));
  }, []);

  const dismiss = useCallback(() => {
    if (!pending) return;
    if (pending.kind === 'permission') {
      onDismissPermission?.();
    }
    removeItem(pending);
  }, [pending, onDismissPermission, removeItem]);

  const performRetry = useCallback(async (target: MissedImport) => {
    const tasks = await readTasks(target.date);
    await write(target.path, (text) => {
      assertPeriodicNote(target.path, text, 'day', target.date, periodic, recognition);
      return addCalendarTasks(text, tasks);
    });
    removeItem(target);
  }, [readTasks, write, periodic, recognition, removeItem]);

  const retry = useCallback(async () => {
    if (!pending || retryingRef.current || !enabled) return;
    retryingRef.current = true;
    setRetrying(true);
    try {
      await performRetry(pending);
    } catch (error) {
      const classified = await classifyFailure(error);
      setMissed((items) => items.map((item) => item === pending ? { ...item, ...classified } : item));
    } finally {
      retryingRef.current = false;
      setRetrying(false);
    }
  }, [pending, enabled, performRetry]);

  const allowCalendars = useCallback(async () => {
    if (!pending || retryingRef.current || !enabled) return;
    onPermissionGranted?.();
    retryingRef.current = true;
    setRetrying(true);
    try {
      const { access } = await allowMacCalendars(pending.access);
      if (access === 'allowed') {
        onPermissionGranted?.();
        if (editingPath !== pending.path) {
          await performRetry(pending);
        } else {
          setMissed((items) => items.map((item) => item === pending ? { ...item, access: 'allowed' } : item));
        }
      } else {
        setMissed((items) => items.map((item) => item === pending ? { ...item, kind: 'permission', access } : item));
      }
    } catch (error) {
      const classified = await classifyFailure(error);
      setMissed((items) => items.map((item) => item === pending ? { ...item, ...classified } : item));
    } finally {
      retryingRef.current = false;
      setRetrying(false);
    }
  }, [pending, enabled, editingPath, onPermissionGranted, performRetry]);

  const checkPermissionRecovery = useCallback(() => {
    if (!pending || pending.kind !== 'permission' || !enabled || retryingRef.current) return;
    void calendarAccess().then((access) => {
      if (access === 'allowed') {
        onPermissionGranted?.();
        if (editingPath !== pending.path) {
          void retry();
        } else {
          setMissed((items) => items.map((item) => item === pending ? { ...item, access: 'allowed' } : item));
        }
      } else if (isBlockedCalendarAccess(access) && pending.access !== access) {
        setMissed((items) => items.map((item) => item === pending ? { ...item, access } : item));
      }
    }, () => undefined);
  }, [pending, enabled, editingPath, onPermissionGranted, retry]);

  useCalendarChanges(checkPermissionRecovery, Boolean(enabled && pending?.kind === 'permission'));

  // If permission was granted while the daily note was open in the editor, import once editing ends.
  useEffect(() => {
    if (enabled && pending?.kind === 'permission' && pending.access === 'allowed' && editingPath !== pending.path && !retryingRef.current) {
      void retry();
    }
  }, [enabled, pending, editingPath, retry]);

  const visiblePending = pending && (pending.kind !== 'permission' || !permissionDismissed) ? pending : undefined;

  return { create, newDayText, pending: visiblePending, retry, allowCalendars, dismiss, retrying };
}
