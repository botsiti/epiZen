import { filePreferences, folderProblem, type FilePreferences } from './filePreferences';
import type { NoteText, Settings, VaultFile } from './api';
import { DEFAULT_PERIODIC, periodicNamingError, rememberPeriodic, PERIODS, builtInPeriodicText, periodicPath, periodicSettings, recognitionSettings, type PeriodicRecognition, type PeriodicSettings } from './periodic';

const object = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};

export const STARTER_PERIODIC: PeriodicSettings = {
  day: { folder: 'Calendar', format: 'YYYY/[days]/YYYY-MM-DD', template: '' },
  week: { folder: 'Calendar', format: 'GGGG/[weeks]/GGGG-[W]WW', template: '' },
  month: { folder: 'Calendar', format: 'YYYY/[months]/YYYY-MM', template: '' },
};

/** Recognize existing year-based Calendar layouts when upgrading a root-default vault. */
export function calendarLocations(files: readonly VaultFile[]): PeriodicSettings {
  const counts = { day: new Map<string, number>(), week: new Map<string, number>(), month: new Map<string, number>() };
  for (const file of files) {
    if (file.kind !== 'note') continue;
    const match = /^Calendar\/(\d{4})\/(days|weeks|months)( \d{4})?\/([^/]+)\.md$/.exec(file.path);
    if (!match || (match[3] && match[3].trim() !== match[1])) continue;
    const period = match[2] === 'days' ? 'day' : match[2] === 'weeks' ? 'week' : 'month';
    const year = period === 'week' ? 'GGGG' : 'YYYY';
    const folder = match[3] ? `[${match[2]} ]${year}` : `[${match[2]}]`;
    const title = match[4]!;
    let name: string | undefined;
    if (period === 'day') name = /^\d{2}\.\d{2}\.\d{4}$/.test(title) ? 'DD.MM.YYYY' : /^\d{4}-\d{2}-\d{2}$/.test(title) ? 'YYYY-MM-DD' : undefined;
    if (period === 'week') name = /^\d{4}-W\d{2} - \d{2}\.\d{2}\.\d{2}$/.test(title) ? 'GGGG-[W]WW - DD.MM.YY' : /^\d{4}-W\d{2}$/.test(title) ? 'GGGG-[W]WW' : undefined;
    if (period === 'month') name = /^\d{2}\.\d{2} RPG$/.test(title) ? 'MM.YY [RPG]' : /^\d{4}-\d{2}$/.test(title) ? 'YYYY-MM' : undefined;
    if (name) {
      const format = `${year}/${folder}/${name}`;
      counts[period].set(format, (counts[period].get(format) ?? 0) + 1);
    }
  }
  const result = { ...STARTER_PERIODIC };
  for (const period of PERIODS) {
    const choices = [...counts[period]].sort((a, b) => b[1] - a[1]);
    if (choices[0] && choices[0][1] > (choices[1]?.[1] ?? 0)) result[period] = { ...result[period], format: choices[0][0] };
  }
  return result;
}

/** Older vaults can acquire sidebar preferences before their global
 * calendar setup is migrated. Only an explicit local setup supersedes it. */
export function usesLegacyCalendar(settings: Settings, root: string): boolean {
  if (!settings.periodic || settings.legacyPeriodicVault !== root) return false;
  const stored = object(object(settings.vaults)[root]);
  return stored.complete !== true && stored.periodic === undefined;
}

export function vaultPreferences(settings: Settings, root: string, dailyNaming?: { folder: string; format: string }, locations?: PeriodicSettings) {
  const stored = object(object(settings.vaults)[root]);
  const legacy = usesLegacyCalendar(settings, root);
  let periodic = periodicSettings(legacy ? settings : stored);
  const day = periodic.day;
  // Older setups persisted the root/ISO fallback even in configured Obsidian vaults.
  // Explicit Epizen patterns and past choices take precedence.
  if (dailyNaming && !day.folder && day.format === DEFAULT_PERIODIC.day.format && !day.history?.length
      && !folderProblem(dailyNaming.folder)) {
    const next = { ...day, folder: dailyNaming.folder, format: dailyNaming.format || DEFAULT_PERIODIC.day.format };
    if (!periodicNamingError({ ...DEFAULT_PERIODIC, day: next })) {
      periodic = rememberPeriodic(periodic, { ...periodic, day: next });
    }
  }
  if (locations) {
    const next = { ...periodic };
    for (const kind of PERIODS) {
      const old = periodic[kind];
      if (!old.folder && old.format === DEFAULT_PERIODIC[kind].format && !old.history?.length && !old.template) next[kind] = locations[kind];
    }
    periodic = rememberPeriodic(periodic, next);
  }
  return {
    complete: stored.complete === true || Boolean(legacy),
    periodic,
    autoCreateDaily: stored.autoCreateDaily !== false,
    fileDefaults: filePreferences(stored.fileDefaults),
    recognition: recognitionSettings(stored.recognition ?? { dateOrder: legacy && /^M/.test(periodicSettings(settings).day.format) ? 'mdy' : 'dmy' }),
  };
}

/** Saving an unrelated preference must not turn a detected calendar layout into an explicit override. */
export function changedPeriodicLocations(stored: PeriodicSettings, active: PeriodicSettings, edited: PeriodicSettings): PeriodicSettings {
  const chosen = rememberPeriodic(active, edited);
  for (const kind of PERIODS) {
    if (edited[kind].folder === active[kind].folder && edited[kind].format === active[kind].format && edited[kind].template === active[kind].template) chosen[kind] = stored[kind];
  }
  return chosen;
}

export function vaultPreferencesPatch(
  settings: Settings,
  root: string,
  periodic: PeriodicSettings,
  recognition: PeriodicRecognition,
  fileDefaults?: FilePreferences,
  autoCreateDaily?: boolean,
): Settings {
  return {
    ...(settings.periodic && !settings.legacyPeriodicVault ? { legacyPeriodicVault: root } : {}),
    vaults: {
      ...object(settings.vaults),
      [root]: {
        ...object(object(settings.vaults)[root]),
        complete: true,
        periodic,
        recognition,
        ...(fileDefaults ? { fileDefaults } : {}),
        ...(autoCreateDaily !== undefined ? { autoCreateDaily } : {}),
      },
    },
  };
}

/** A small ordinary-Markdown starting vault. Future years are created lazily by periodicPath. */
export function starterNotes(date: Date): NoteText[] {
  const year = date.getFullYear();
  const notes = PERIODS.map((period) => ({ path: periodicPath(period, date, STARTER_PERIODIC), text: builtInPeriodicText(period, date) }));
  notes.push({ path: 'Welcome.md', text: `# Your second brain\n\nA quiet place for your days, ideas and the things you love.\n\n## Your calendar\n\n${notes.map((note) => `- [[${note.path.replace(/\.md$/, '')}]]`).join('\n')}\n\nOpen a date in the calendar to begin a day, week or month. New years get their own folders. Your notes are ordinary Markdown and can travel with you.\n\n## Your library\n\nKeep music, films, books, podcasts and videos in the Library. Covers live in an _attachments folder beside their notes.\n` });
  for (const [folder, title] of [['music', `Music ${year} MOC`], ['kino', `Kino ${year}`], ['books', 'Books'], ['podcasts', `Podcast ${year}`], ['youtube', `YouTube ${year}`]]) {
    notes.push({ path: `Rating/${folder}/00. ${title}.md`, text: `# ${title}\n\nAdd your favourites from Epizen’s Library.\n` });
  }
  return notes;
}

/** Preflight before any writes, then create-only. Safe to resume a partially completed setup. */
export async function createStarterVault(notes: NoteText[], existing: NoteText[], create: (path: string, text: string) => Promise<void>): Promise<void> {
  const planned = new Map(notes.map((note) => [note.path, note.text]));
  for (const note of existing) {
    if (planned.get(note.path) !== note.text) throw new Error('Choose an empty folder for a new vault, or connect this folder as an existing vault.');
  }
  const present = new Set(existing.map((note) => note.path));
  for (const note of notes) if (!present.has(note.path)) await create(note.path, note.text);
}
