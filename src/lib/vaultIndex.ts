import type { VaultFile } from './api';
import { addDays, addMonths, parseDate } from './dates';
import { habitNameKey, readHabit, type Habit, type HabitProblem } from './habits';
import { cleanLanguageFolder } from './language/types';
import { KINDS, kindOfPath, readEntry, type MediaEntry, type MediaKind } from './library';
import { linkResolver, noteTitle } from './links';
import { buildShelvesFromItems, readMediaItem, type MediaItem, type Shelf } from './media';
import { DEFAULT_RECOGNITION, mayPeriodicDependOnText, periodKey, periodOf, type PeriodicRecognition, type PeriodicSettings } from './periodic';
type PeriodDate = NonNullable<ReturnType<typeof periodOf>>;
import { parseQuests, type Quest, type QuestEntry } from './quests';
import { rewardArea, type RewardSettings } from './rewardRules';
import { getMetaMapDelta, getTextMapDelta, recordFilesMetaDelta, type FileMeta } from './vaultDelta';

export type { FileMeta };

interface FileMetaOverlayCache {
  lastMeta: ReadonlyMap<string, FileMeta>;
  lastResult: VaultFile[];
  indexByPath: Map<string, number>;
}

const fileMetaOverlayCache = new WeakMap<VaultFile[], FileMetaOverlayCache>();

/** Merges mutable \`modified\` / \`size\` overrides onto structural \`files\` without mutating them. */
export function applyFileMeta(files: VaultFile[], meta: ReadonlyMap<string, FileMeta>): VaultFile[] {
  if (!meta.size) return files;
  const cached = fileMetaOverlayCache.get(files);
  if (cached) {
    if (cached.lastMeta === meta) return cached.lastResult;
    const delta = getMetaMapDelta(cached.lastMeta, meta);
    if (delta) {
      const touched: string[] = [];
      let next: VaultFile[] | undefined;
      for (const path of delta.changedPaths) {
        const idx = cached.indexByPath.get(path);
        if (idx === undefined) continue;
        const override = meta.get(path);
        if (!override) continue;
        next ??= cached.lastResult.slice();
        next[idx] = { ...files[idx]!, modified: override.modified, size: override.size };
        touched.push(path);
      }
      for (const path of delta.removedPaths) {
        const idx = cached.indexByPath.get(path);
        if (idx === undefined) continue;
        next ??= cached.lastResult.slice();
        next[idx] = files[idx]!;
        touched.push(path);
      }
      if (!next) {
        cached.lastMeta = meta;
        return cached.lastResult;
      }
      recordFilesMetaDelta(cached.lastResult, next, touched);
      cached.lastMeta = meta;
      cached.lastResult = next;
      return next;
    }
  }
  const indexByPath = cached?.indexByPath ?? new Map<string, number>();
  if (!cached) {
    for (let i = 0; i < files.length; i += 1) indexByPath.set(files[i]!.path, i);
  }
  let changed = false;
  const touched: string[] = [];
  const next = files.map((file) => {
    const override = meta.get(file.path);
    if (!override) return file;
    changed = true;
    touched.push(file.path);
    return { ...file, modified: override.modified, size: override.size };
  });
  const result = changed ? next : files;
  if (changed) recordFilesMetaDelta(files, result, touched);
  fileMetaOverlayCache.set(files, { lastMeta: meta, lastResult: result, indexByPath });
  return result;
}

export interface PeriodicCatalogResult {
  index: Map<string, string>;
  byPath: Map<string, PeriodDate>;
  matches: Map<string, string[]>;
}

function samePeriodDate(a: PeriodDate | undefined, b: PeriodDate | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.period === b.period && a.date.getTime() === b.date.getTime();
}

/** Incremental periodic catalog: re-evaluates \`periodOf\` only for changed notes and preserves identity when dates are unchanged. */
export function createPeriodicCatalog() {
  let prevFiles: readonly VaultFile[] | undefined;
  let prevTexts: ReadonlyMap<string, string> | undefined;
  let prevSettings: PeriodicSettings | undefined;
  let prevRecognition: PeriodicRecognition | undefined;
  let prevEnabled: boolean | undefined;
  const notePaths = new Set<string>();
  const perPath = new Map<string, { text: string | undefined; textDependent: boolean; found: PeriodDate | undefined }>();
  let current: PeriodicCatalogResult = { index: new Map(), byPath: new Map(), matches: new Map() };

  return (
    files: VaultFile[],
    settings: PeriodicSettings,
    texts: ReadonlyMap<string, string>,
    recognition: PeriodicRecognition = DEFAULT_RECOGNITION,
    enabled = true,
  ): PeriodicCatalogResult => {
    if (!enabled) {
      if (prevEnabled !== false) {
        prevEnabled = false;
        prevFiles = undefined;
        prevTexts = undefined;
        notePaths.clear();
        perPath.clear();
        current = { index: new Map(), byPath: new Map(), matches: new Map() };
      }
      return current;
    }
    const fullReset = prevEnabled !== true || prevSettings !== settings || prevRecognition !== recognition;
    const filesChanged = prevFiles !== files;
    const textDelta = !fullReset && !filesChanged ? getTextMapDelta(prevTexts, texts) : null;
    if (fullReset) {
      prevEnabled = true;
      prevSettings = settings;
      prevRecognition = recognition;
      notePaths.clear();
      perPath.clear();
    }
    prevFiles = files;
    prevTexts = texts;

    let dirty = fullReset;
    if (textDelta) {
      for (const path of textDelta.changedPaths) {
        if (!notePaths.has(path)) continue;
        const text = texts.get(path);
        const cached = perPath.get(path);
        if (cached && cached.text === text) continue;
        const textDependent = mayPeriodicDependOnText(path, settings, text);
        if (cached && !cached.textDependent && !textDependent) {
          cached.text = text;
          continue;
        }
        const found = periodOf(path, settings, text, recognition);
        perPath.set(path, { text, textDependent, found });
        if (!samePeriodDate(cached?.found, found)) dirty = true;
      }
      for (const path of textDelta.removedPaths) {
        if (!notePaths.has(path)) continue;
        const cached = perPath.get(path);
        if (!cached || cached.text === undefined) continue;
        if (!cached.textDependent) {
          cached.text = undefined;
          continue;
        }
        const found = periodOf(path, settings, undefined, recognition);
        perPath.set(path, { text: undefined, textDependent: false, found });
        if (!samePeriodDate(cached.found, found)) dirty = true;
      }
    } else {
      const seen = filesChanged && !fullReset ? new Set<string>() : undefined;
      if (filesChanged || fullReset) notePaths.clear();
      for (const file of files) {
        if (file.kind !== 'note') continue;
        if (filesChanged || fullReset) notePaths.add(file.path);
        seen?.add(file.path);
        const text = texts.get(file.path);
        const cached = perPath.get(file.path);
        if (cached && cached.text === text) continue;
        const textDependent = mayPeriodicDependOnText(file.path, settings, text);
        // Skip Phase B re-scan when prior result was already computed from path and neither old nor new text
        // carries periodic frontmatter (`period`/`type`/`date`) or sits inside a configured periodic folder.
        if (cached && !cached.textDependent && !textDependent) {
          cached.text = text;
          continue;
        }
        const found = periodOf(file.path, settings, text, recognition);
        perPath.set(file.path, { text, textDependent, found });
        if (!samePeriodDate(cached?.found, found)) dirty = true;
      }
      if (seen) {
        for (const [path, cached] of perPath) {
          if (!seen.has(path)) {
            perPath.delete(path);
            if (cached.found !== undefined) dirty = true;
          }
        }
      }
    }

    if (!dirty) return current;

    const index = new Map<string, string>();
    const byPath = new Map<string, PeriodDate>();
    const matches = new Map<string, string[]>();
    for (const file of files) {
      if (file.kind !== 'note') continue;
      const found = perPath.get(file.path)?.found;
      if (!found) continue;
      const key = periodKey(found.period, found.date);
      byPath.set(file.path, found);
      let list = matches.get(key);
      if (!list) { list = []; matches.set(key, list); }
      list.push(file.path);
    }
    for (const [key, paths] of matches) {
      const preferred = recognition.preferred[key];
      const path = paths.length === 1 ? paths[0] : preferred && paths.includes(preferred) ? preferred : undefined;
      if (path) index.set(key, path);
    }
    current = { index, byPath, matches };
    return current;
  };
}

/** Incremental rated-media shelves index: O(Δ) on file/note updates and O(1) short-circuit on non-media edits. */
export function createMediaIndex() {
  let prevFiles: readonly VaultFile[] | undefined;
  let prevTexts: ReadonlyMap<string, string> | undefined;
  let prevEnabled: boolean | undefined;
  let prevResolve: ((target: string, from: string) => VaultFile | undefined) | undefined;
  let prevImages = new Set<string>();
  const perPath = new Map<string, { text: string; item: MediaItem | undefined }>();
  let current: Shelf[] = [];

  return (
    texts: ReadonlyMap<string, string>,
    files: VaultFile[],
    enabled = true,
    resolve?: (target: string, from: string) => VaultFile | undefined,
  ): Shelf[] => {
    if (!enabled) {
      if (prevEnabled !== false) {
        prevEnabled = false;
        prevFiles = undefined;
        prevTexts = undefined;
        prevImages.clear();
        perPath.clear();
        current = [];
      }
      return current;
    }
    const fullReset = prevEnabled !== true;
    let imagesChanged = false;
    if (fullReset) {
      prevEnabled = true;
      prevImages.clear();
      perPath.clear();
    }
    if (fullReset || prevFiles !== files) {
      const nextImages = new Set<string>();
      for (const file of files) {
        if (file.kind === 'image') nextImages.add(file.path);
      }
      if (!fullReset) {
        imagesChanged = nextImages.size !== prevImages.size;
        if (!imagesChanged) {
          for (const path of nextImages) {
            if (!prevImages.has(path)) { imagesChanged = true; break; }
          }
        }
      }
      prevImages = nextImages;
      prevFiles = files;
      prevResolve = resolve ?? linkResolver(files);
    } else if (resolve) {
      prevResolve = resolve;
    }
    const activeResolve = prevResolve ?? linkResolver(files);
    const textDelta = !fullReset ? getTextMapDelta(prevTexts, texts) : null;
    prevTexts = texts;

    let dirty = fullReset;
    if (textDelta && !imagesChanged) {
      for (const path of textDelta.removedPaths) {
        const cached = perPath.get(path);
        if (!cached) continue;
        perPath.delete(path);
        if (cached.item !== undefined) dirty = true;
      }
      for (const path of textDelta.changedPaths) {
        const text = texts.get(path);
        if (text === undefined) continue;
        const cached = perPath.get(path);
        if (cached && cached.text === text) continue;
        const item = readMediaItem(path, text, activeResolve);
        perPath.set(path, { text, item });
        if (cached?.item !== undefined || item !== undefined) dirty = true;
      }
    } else {
      for (const [path, cached] of perPath) {
        if (!texts.has(path)) {
          perPath.delete(path);
          if (cached.item !== undefined) dirty = true;
        }
      }
      if (imagesChanged) {
        for (const [path, cached] of perPath) {
          if (cached.item === undefined) continue;
          const text = texts.get(path);
          if (text === undefined) continue;
          const item = readMediaItem(path, text, activeResolve);
          perPath.set(path, { text, item });
          if (item?.cover !== cached.item.cover || item?.rating !== cached.item.rating) dirty = true;
        }
      }
      for (const [path, text] of texts) {
        const cached = perPath.get(path);
        if (cached && cached.text === text) continue;
        const item = readMediaItem(path, text, activeResolve);
        perPath.set(path, { text, item });
        if (cached?.item !== undefined || item !== undefined) dirty = true;
      }
    }

    if (dirty) {
      const items: MediaItem[] = [];
      for (const { item } of perPath.values()) if (item) items.push(item);
      current = buildShelvesFromItems(items);
    }
    return current;
  };
}

/** Incremental Library index: only inspects paths under Rating/* and re-resolves covers only when image files change. */
export function createLibraryIndex() {
  let prevFiles: readonly VaultFile[] | undefined;
  let prevTexts: ReadonlyMap<string, string> | undefined;
  let prevEnabled: boolean | undefined;
  let prevResolve: ((target: string, from: string) => VaultFile | undefined) | undefined;
  let prevImages = new Set<string>();
  const perPath = new Map<string, { text: string; entry: MediaEntry | undefined }>();
  let current = new Map<MediaKind, MediaEntry[]>(KINDS.map((spec) => [spec.kind, []]));

  return (
    texts: ReadonlyMap<string, string>,
    files: VaultFile[],
    enabled = true,
    resolve?: (target: string, from: string) => VaultFile | undefined,
  ): Map<MediaKind, MediaEntry[]> => {
    if (!enabled) {
      if (prevEnabled !== false) {
        prevEnabled = false;
        prevFiles = undefined;
        prevTexts = undefined;
        prevImages.clear();
        perPath.clear();
        current = new Map<MediaKind, MediaEntry[]>(KINDS.map((spec) => [spec.kind, []]));
      }
      return current;
    }
    const fullReset = prevEnabled !== true;
    let imagesChanged = false;
    if (fullReset) {
      prevEnabled = true;
      prevImages.clear();
      perPath.clear();
    }
    if (fullReset || prevFiles !== files) {
      const nextImages = new Set<string>();
      for (const file of files) {
        if (file.kind === 'image') nextImages.add(file.path);
      }
      if (!fullReset) {
        imagesChanged = nextImages.size !== prevImages.size;
        if (!imagesChanged) {
          for (const path of nextImages) {
            if (!prevImages.has(path)) { imagesChanged = true; break; }
          }
        }
      }
      prevImages = nextImages;
      prevFiles = files;
      prevResolve = resolve ?? linkResolver(files);
    } else if (resolve) {
      prevResolve = resolve;
    }
    const activeResolve = prevResolve ?? linkResolver(files);
    const textDelta = !fullReset ? getTextMapDelta(prevTexts, texts) : null;
    prevTexts = texts;

    let dirty = fullReset;
    if (textDelta && !imagesChanged) {
      for (const path of textDelta.removedPaths) {
        const cached = perPath.get(path);
        if (!cached) continue;
        perPath.delete(path);
        if (cached.entry !== undefined) dirty = true;
      }
      for (const path of textDelta.changedPaths) {
        if (!kindOfPath(path)) continue;
        const text = texts.get(path);
        if (text === undefined) continue;
        const cached = perPath.get(path);
        if (cached && cached.text === text) continue;
        const entry = readEntry(path, text, activeResolve);
        perPath.set(path, { text, entry });
        if (cached?.entry !== undefined || entry !== undefined) dirty = true;
      }
    } else {
      for (const [path, cached] of perPath) {
        if (!texts.has(path)) {
          perPath.delete(path);
          if (cached.entry !== undefined) dirty = true;
        }
      }
      if (imagesChanged) {
        for (const [path, cached] of perPath) {
          const text = texts.get(path);
          if (text === undefined) continue;
          const entry = readEntry(path, text, activeResolve);
          perPath.set(path, { text, entry });
          if (entry?.cover !== cached.entry?.cover) dirty = true;
        }
      }
      for (const [path, text] of texts) {
        if (!kindOfPath(path)) continue;
        const cached = perPath.get(path);
        if (cached && cached.text === text) continue;
        const entry = readEntry(path, text, activeResolve);
        perPath.set(path, { text, entry });
        if (cached?.entry !== undefined || entry !== undefined) dirty = true;
      }
    }

    if (dirty) {
      const next = new Map<MediaKind, MediaEntry[]>(KINDS.map((spec) => [spec.kind, []]));
      for (const { entry } of perPath.values()) if (entry) next.get(entry.kind)?.push(entry);
      current = next;
    }
    return current;
  };
}

const HABIT_TYPE_LINE = /^type:\s*['"]?habit['"]?\s*(?:#.*)?$/m;

/** Incremental habit definition catalog: keeps identity stable whenever no habit note changed. */
export function createHabitCatalogIndex() {
  let prevEnabled: boolean | undefined;
  let prevTexts: ReadonlyMap<string, string> | undefined;
  const perPath = new Map<string, { text: string; habit?: Habit; problem?: HabitProblem }>();
  let current: { habits: Habit[]; problems: HabitProblem[] } = { habits: [], problems: [] };

  return (texts: ReadonlyMap<string, string>, enabled = true): { habits: Habit[]; problems: HabitProblem[] } => {
    if (!enabled) {
      if (prevEnabled !== false) {
        prevEnabled = false;
        prevTexts = undefined;
        perPath.clear();
        current = { habits: [], problems: [] };
      }
      return current;
    }
    const fullReset = prevEnabled !== true;
    let dirty = fullReset;
    prevEnabled = true;
    const textDelta = !fullReset ? getTextMapDelta(prevTexts, texts) : null;
    prevTexts = texts;

    if (textDelta) {
      for (const path of textDelta.removedPaths) {
        const cached = perPath.get(path);
        if (!cached) continue;
        perPath.delete(path);
        if (cached.habit || cached.problem) dirty = true;
      }
      for (const path of textDelta.changedPaths) {
        const text = texts.get(path);
        if (text === undefined) continue;
        const cached = perPath.get(path);
        if (cached && cached.text === text) continue;
        let habit: Habit | undefined;
        let problem: HabitProblem | undefined;
        if (HABIT_TYPE_LINE.test(text)) {
          try { habit = readHabit(path, text); }
          catch (err) { problem = { path, source: text, message: (err as Error).message }; }
        }
        perPath.set(path, { text, habit, problem });
        if (cached?.habit || cached?.problem || habit || problem) dirty = true;
      }
    } else {
      for (const [path, cached] of perPath) {
        if (!texts.has(path)) {
          perPath.delete(path);
          if (cached.habit || cached.problem) dirty = true;
        }
      }
      for (const [path, text] of texts) {
        const cached = perPath.get(path);
        if (cached && cached.text === text) continue;
        let habit: Habit | undefined;
        let problem: HabitProblem | undefined;
        if (HABIT_TYPE_LINE.test(text)) {
          try { habit = readHabit(path, text); }
          catch (err) { problem = { path, source: text, message: (err as Error).message }; }
        }
        perPath.set(path, { text, habit, problem });
        if (cached?.habit || cached?.problem || habit || problem) dirty = true;
      }
    }

    if (dirty) {
      const habits: Habit[] = [];
      const problems: HabitProblem[] = [];
      for (const entry of perPath.values()) {
        if (entry.habit) habits.push(entry.habit);
        if (entry.problem) problems.push(entry.problem);
      }
      const invalid = new Set<string>();
      for (let i = 0; i < habits.length; i += 1) {
        for (let j = i + 1; j < habits.length; j += 1) {
          const a = habits[i]!;
          const b = habits[j]!;
          if (a.id === b.id || [a.name, ...a.aliases].some((name) => [b.name, ...b.aliases].some((other) => habitNameKey(name) === habitNameKey(other)))) {
            for (const h of [a, b]) {
              invalid.add(h.id);
              problems.push({ path: h.path!, source: h.source, message: 'This habit shares an identity or historical name with another definition. Resolve the duplicate in the notes.' });
            }
          }
        }
      }
      current = { habits: habits.filter((h) => !invalid.has(h.id)), problems };
    }
    return current;
  };
}

/** Incremental quest index: depends strictly on weekly/monthly notes and Custom Quests.md, ignoring all daily notes. */
export function createQuestIndex() {
  let prevPeriodic: ReadonlyMap<string, string> | undefined;
  let prevFiles: readonly VaultFile[] | undefined;
  let prevRewards: RewardSettings | undefined;
  let prevEnabled: boolean | undefined;
  let customPaths: string[] = [];
  let sourceTexts = new Map<string, string | undefined>();
  const parsedByPath = new Map<string, { text: string; quests: Quest[] }>();
  let current: QuestEntry[] = [];

  return (
    periodicNotes: ReadonlyMap<string, string>,
    texts: ReadonlyMap<string, string>,
    files: VaultFile[],
    enabled: boolean,
    rewards?: RewardSettings,
  ): QuestEntry[] => {
    if (!enabled) {
      if (prevEnabled !== false) {
        prevEnabled = false;
        prevPeriodic = undefined;
        prevFiles = undefined;
        prevRewards = undefined;
        sourceTexts.clear();
        parsedByPath.clear();
        current = [];
      }
      return current;
    }

    let dirty = prevEnabled !== true || prevPeriodic !== periodicNotes || prevRewards !== rewards;
    if (prevFiles !== files) {
      prevFiles = files;
      customPaths = files.filter((file) => file.kind === 'note' && noteTitle(file.path) === 'Custom Quests').map((file) => file.path);
      dirty = true;
    }
    prevEnabled = true;
    prevPeriodic = periodicNotes;
    prevRewards = rewards;

    // Collect only the relevant quest source paths (week/month notes + Custom Quests.md).
    const relevantPaths = new Set<string>(customPaths);
    for (const [key, path] of periodicNotes) {
      if (!key.startsWith('day:')) relevantPaths.add(path);
    }

    if (!dirty && relevantPaths.size !== sourceTexts.size) dirty = true;
    for (const path of relevantPaths) {
      const text = texts.get(path);
      if (sourceTexts.get(path) !== text) dirty = true;
    }
    if (!dirty) return current;

    const nextSourceTexts = new Map<string, string | undefined>();
    for (const path of relevantPaths) nextSourceTexts.set(path, texts.get(path));
    sourceTexts = nextSourceTexts;

    for (const path of parsedByPath.keys()) if (!relevantPaths.has(path)) parsedByPath.delete(path);
    const getParsed = (path: string, text: string): Quest[] => {
      const cached = parsedByPath.get(path);
      if (cached && cached.text === text) return cached.quests;
      const quests = parseQuests(path, text);
      parsedByPath.set(path, { text, quests });
      return quests;
    };

    const list: QuestEntry[] = [];
    for (const [key, path] of periodicNotes) {
      const [period, iso = ''] = key.split(':');
      if (period === 'day') continue;
      const text = texts.get(path);
      const from = parseDate(iso, 'YYYY-MM-DD');
      if (text === undefined || !from) continue;
      const to = period === 'week' ? addDays(from, 7) : addMonths(from, 1);
      for (const quest of getParsed(path, text)) if (quest.scope !== 'custom') list.push({ quest, period: { from, to } });
    }
    for (const path of customPaths) {
      for (const quest of getParsed(path, texts.get(path) ?? '')) list.push({ quest });
    }
    if (rewards) {
      for (const entry of list) {
        const mappedSpheres = entry.quest.spheres.map((sphere) => {
          const area = rewardArea(rewards, sphere.name);
          return area ? { ...sphere, displayName: area.name, color: area.color } : sphere;
        });
        entry.quest = { ...entry.quest, spheres: mappedSpheres };
      }
    }
    current = list;
    return current;
  };
}

export interface ScopedLanguageVault {
  paths: readonly string[];
  texts: ReadonlyMap<string, string>;
}

/** Scopes filePaths and texts strictly to the configured language folder, keeping references stable on edits outside it. */
export function createLanguageTextsCache() {
  let prevFolder: string | undefined;
  let prevFiles: readonly VaultFile[] | undefined;
  let scopedPaths: string[] = [];
  let current: ScopedLanguageVault = { paths: [], texts: new Map() };

  return (folderSetting: string, files: readonly VaultFile[], texts: ReadonlyMap<string, string>, enabled = true): ScopedLanguageVault => {
    if (!enabled) {
      if (current.paths.length || current.texts.size) {
        prevFolder = undefined;
        prevFiles = undefined;
        scopedPaths = [];
        current = { paths: [], texts: new Map() };
      }
      return current;
    }
    const folder = cleanLanguageFolder(folderSetting) || 'English';
    const prefix = `${folder}/`;
    let pathsChanged = false;
    if (prevFolder !== folder || prevFiles !== files) {
      prevFolder = folder;
      prevFiles = files;
      scopedPaths = files.filter((file) => file.path.startsWith(prefix)).map((file) => file.path);
      pathsChanged = true;
    }
    let textsChanged = pathsChanged;
    if (!textsChanged) {
      let count = 0;
      for (const path of scopedPaths) {
        const text = texts.get(path);
        if (text !== undefined) {
          count += 1;
          if (current.texts.get(path) !== text) { textsChanged = true; break; }
        }
      }
      if (!textsChanged && count !== current.texts.size) textsChanged = true;
    }
    if (!textsChanged) return current;
    const nextTexts = new Map<string, string>();
    for (const path of scopedPaths) {
      const text = texts.get(path);
      if (text !== undefined) nextTexts.set(path, text);
    }
    current = { paths: scopedPaths, texts: nextTexts };
    return current;
  };
}

export { createHeadingIndex, type HeadingIndex, type NoteHeading } from './headingLinks';
export {
  createRelationshipIndex,
  getNoteNeighborhood,
  type NeighborhoodItem,
  type NoteNeighborhood,
  type RelationshipEdge,
  type RelationshipGroup,
  type RelationshipIndex,
} from './relationships';
export { createTriageInboxIndex, type TriageItem } from './triageInbox';
export {
  BULK_BURST_MIN_COUNT,
  BULK_BURST_WINDOW_MS,
  createDayCreationsIndex,
  extractFeaturedImage,
  extractNoteTags,
  type CreationProvenance,
  type DayBucketSummary,
  type DayCreationLibraryItem,
  type DayCreationNoteItem,
  type DayCreationsInput,
  type DayCreationsSnapshot,
  type HydratedDayCreations,
} from './dayCreations';
