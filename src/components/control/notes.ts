import { openMainWindow, readNote } from '../../lib/api';
import { calendarDay, systemCalendarZone } from '../../lib/calendarZone';
import { taskRows } from '../../lib/control/snapshot';
import { dayKey } from '../../lib/timer';
import type { ControlHost } from './ports';

export interface Notes {
  zone?: string;
  hidden: readonly string[];
  editing?: string;
  path: (period: 'day' | 'week', date: Date) => string | undefined;
  validate: (period: 'day' | 'week', date: Date, path: string, text: string) => void;
  color: (category?: string) => string;
  open: (path: string) => void;
  known: ReadonlyMap<string, string>;
  saved: (path: string, text: string) => void;
  refresh: () => Promise<void>;
}

export function controlNotes(get: () => ControlHost) {
  let lastScan = 0;
  let prior: { identity: string; text: string; revision: string } | undefined;
  async function read(period: 'day' | 'week') {
    const { notes, root } = get();
    if (!notes) return;
    const zone = notes.zone ?? systemCalendarZone();
    const date = calendarDay(Date.now(), zone);
    const path = notes.path(period, date);
    // A missing or renamed note may require a catalog refresh. Never create it.
    const scan = async () => {
      if (!notes.editing && Date.now() - lastScan > 30_000) {
        lastScan = Date.now();
        await notes.refresh();
      }
    };
    if (!path) { await scan(); return; }
    if (notes.editing === path) return;
    const text = await readNote(path, root).catch(() => undefined);
    const host = get();
    const live = host.notes;
    if (!live || host.root !== root || live.editing === path || live.path(period, date) !== path ||
        (live.zone ?? systemCalendarZone()) !== zone || dayKey(calendarDay(Date.now(), zone)) !== dayKey(date)) return;
    if (text === undefined) { await scan(); return; }
    live.validate(period, date, path, text);
    if (live.known.get(path) !== notes.known.get(path)) return;
    if (text !== live.known.get(path)) live.saved(path, text);
    return { live, text, path, date, zone, host };
  }
  async function today() {
    const note = await read('day');
    if (!note) { prior = undefined; return; }
    const { live, text, path, date, zone, host } = note;
    const identity = JSON.stringify([path, dayKey(date), zone, live.hidden]);
    if (prior?.identity !== identity || prior.text !== text) prior = { identity, text, revision: crypto.randomUUID() };
    const rows = taskRows(text, live.hidden, host.enabled ? host.timer.state.session?.task : undefined, path, date, host.root);
    return { ...note, revision: prior.revision, rows };
  }
  return {
    today,
    async page(index: unknown) {
      const data = await today();
      if (!data) return { rows: [], pages: 1, page: 0, message: 'No note' };
      const pages = Math.max(1, Math.ceil(data.rows.length / 5));
      const page = typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < pages ? index : 0;
      const rows = data.rows.slice(page * 5, page * 5 + 5).map(({ task, active }, slot) => ({
        label: task.label.slice(0, 100), color: data.live.color(task.category?.name), active,
        token: data.revision + '/' + (page * 5 + slot),
      }));
      return { rows, page, pages, message: rows.length ? undefined : 'All clear' };
    },
    async open(period: 'day' | 'week', valid: () => boolean) {
      const note = await read(period);
      if (!note || !valid()) return { error: 'Unavailable' };
      note.live.open(note.path);
      await openMainWindow();
      return { ok: true };
    },
  };
}
