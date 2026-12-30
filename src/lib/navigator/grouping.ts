import { calendarMoment, systemCalendarZone } from '../calendarZone';
import { addDays, day, formatDate } from '../dates';
import {
  filterNavigatorItems,
  getProjectionItemsDelta,
  matchesNavigatorScopeAndQuery,
  parseNavigatorQuery,
  type ParsedNavigatorQuery,
} from './filter';
import type {
  NavigatorDensity,
  NavigatorGroupBy,
  NavigatorListRow,
  NavigatorNoteItem,
  NavigatorScope,
  NavigatorSort,
} from './types';

export const GROUP_HEADER_HEIGHT = 28;
export const COMPACT_ROW_HEIGHT = 54;
export const COMFORTABLE_BASE_HEIGHT = 62;
export const COMFORTABLE_COVER_NO_EXCERPT_HEIGHT = 76;
export const COMFORTABLE_EXCERPT_HEIGHT = 94;

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const naturalTitleOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function compareNavigatorItems(
  a: NavigatorNoteItem,
  b: NavigatorNoteItem,
  sort: NavigatorSort,
): number {
  let diff = 0;
  switch (sort) {
    case 'modified-desc':
      diff = b.modifiedMs === a.modifiedMs ? 0 : b.modifiedMs < a.modifiedMs ? -1 : 1;
      break;
    case 'modified-asc':
      diff = a.modifiedMs === b.modifiedMs ? 0 : a.modifiedMs < b.modifiedMs ? -1 : 1;
      break;
    case 'created-desc':
      diff = b.createdMs === a.createdMs ? 0 : b.createdMs < a.createdMs ? -1 : 1;
      break;
    case 'created-asc':
      diff = a.createdMs === b.createdMs ? 0 : a.createdMs < b.createdMs ? -1 : 1;
      break;
    case 'title-asc':
      diff = naturalTitleOrder.compare(a.displayTitle, b.displayTitle);
      break;
    case 'title-desc':
      diff = naturalTitleOrder.compare(b.displayTitle, a.displayTitle);
      break;
  }
  return diff !== 0 ? diff : naturalTitleOrder.compare(a.path, b.path);
}

export function sortNavigatorItems(
  items: readonly NavigatorNoteItem[],
  sort: NavigatorSort,
): NavigatorNoteItem[] {
  const copy = [...items];
  copy.sort((a, b) => compareNavigatorItems(a, b, sort));
  return copy;
}

const MAX_DAY_NUM_CACHE = 4_096;
const dayNumCache = new Map<string, number | undefined>();

function isoToDayNumber(iso: string): number | undefined {
  if (!iso || iso.length !== 10 || iso.charCodeAt(4) !== 45 || iso.charCodeAt(7) !== 45) return undefined;
  const cached = dayNumCache.get(iso);
  if (cached !== undefined || dayNumCache.has(iso)) return cached;
  const y = Number(iso.slice(0, 4));
  const mo = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  const val =
    Number.isInteger(y) && Number.isInteger(mo) && Number.isInteger(d) && mo >= 1 && mo <= 12 && d >= 1 && d <= 31
      ? Math.floor(Date.UTC(y, mo - 1, d) / 86_400_000)
      : undefined;
  if (dayNumCache.size >= MAX_DAY_NUM_CACHE) dayNumCache.clear();
  dayNumCache.set(iso, val);
  return val;
}

interface DateBucketMeta {
  readonly key: string;
  readonly label: string;
  readonly periodicDayIso?: string;
}

let cachedBucketTodayIso = '';
const dateBucketCache = new Map<string, DateBucketMeta>();
const UNKNOWN_DATE_BUCKET: DateBucketMeta = { key: 'date:unknown', label: 'Undated' };

function dateBucketFor(
  isoDay: string,
  todayIso: string,
  todayDayNum: number,
  yesterdayIso: string,
): DateBucketMeta {
  if (!isoDay) return UNKNOWN_DATE_BUCKET;
  if (cachedBucketTodayIso !== todayIso) {
    cachedBucketTodayIso = todayIso;
    dateBucketCache.clear();
  }
  const hit = dateBucketCache.get(isoDay);
  if (hit) return hit;

  const itemNum = isoToDayNumber(isoDay);
  if (itemNum === undefined) return UNKNOWN_DATE_BUCKET;

  let bucket: DateBucketMeta;
  const diff = todayDayNum - itemNum;
  if (diff === 0) bucket = { key: 'date:today', label: 'Today', periodicDayIso: todayIso };
  else if (diff === 1) bucket = { key: 'date:yesterday', label: 'Yesterday', periodicDayIso: yesterdayIso };
  else if (diff >= 2 && diff <= 7) bucket = { key: 'date:prev7', label: 'Previous 7 Days' };
  else if (diff >= 8 && diff <= 30) bucket = { key: 'date:prev30', label: 'Previous 30 Days' };
  else {
    const year = isoDay.slice(0, 4);
    const monthIdx = Number(isoDay.slice(5, 7)) - 1;
    const todayYear = todayIso.slice(0, 4);
    if (diff < 0 || year === todayYear) {
      const monthName = MONTHS[monthIdx] ?? year;
      bucket = { key: `date:month:${year}-${isoDay.slice(5, 7)}`, label: `${monthName} ${year}` };
    } else {
      bucket = { key: `date:year:${year}`, label: year };
    }
  }
  if (dateBucketCache.size < MAX_DAY_NUM_CACHE) dateBucketCache.set(isoDay, bucket);
  return bucket;
}

type NoteListRow = Extract<NavigatorListRow, { kind: 'note' }>;
const compactRowCache = new WeakMap<NavigatorNoteItem, NoteListRow>();
const comfortableRowCache = new WeakMap<NavigatorNoteItem, NoteListRow>();

function noteRowFor(item: NavigatorNoteItem, density: NavigatorDensity): NoteListRow {
  const cache = density === 'compact' ? compactRowCache : comfortableRowCache;
  let row = cache.get(item);
  if (!row) {
    row = {
      kind: 'note',
      key: `note:${item.path}`,
      item,
      height: cardRowHeight(item, density),
    };
    cache.set(item, row);
  }
  return row;
}

export function cardRowHeight(item: NavigatorNoteItem, density: NavigatorDensity): number {
  if (density === 'compact') return COMPACT_ROW_HEIGHT;
  if (item.meta.excerpt) return COMFORTABLE_EXCERPT_HEIGHT;
  if (item.coverPath) return COMFORTABLE_COVER_NO_EXCERPT_HEIGHT;
  return COMFORTABLE_BASE_HEIGHT;
}

export interface BuildRowsOptions {
  groupBy: NavigatorGroupBy;
  sort: NavigatorSort;
  density: NavigatorDensity;
  todayIso: string;
  /** Keep true except when preserving exact `Recent` visit order. */
  preserveOrder?: boolean;
  showPinnedGroup?: boolean;
  collapsedGroups?: ReadonlySet<string>;
}

/**
 * Projects filtered notes into a flat virtualizable row list of sticky group headers and note cards
 * with exact deterministic heights (`28px` headers, `54 / 62 / 76 / 94px` cards).
 */
function buildRowsFromOrdered(
  ordered: readonly NavigatorNoteItem[],
  options: BuildRowsOptions,
): NavigatorListRow[] {
  if (ordered.length === 0) return [];
  const collapsed = options.collapsedGroups;
  const showPinned = options.showPinnedGroup !== false;
  const density = options.density;

  const pinned: NavigatorNoteItem[] = [];
  const regular: NavigatorNoteItem[] = [];
  if (showPinned) {
    for (let i = 0; i < ordered.length; i += 1) {
      const item = ordered[i]!;
      if (item.pinned) pinned.push(item);
      else regular.push(item);
    }
  } else {
    for (let i = 0; i < ordered.length; i += 1) regular.push(ordered[i]!);
  }

  const rows: NavigatorListRow[] = [];

  if (pinned.length > 0) {
    const isCollapsed = Boolean(collapsed?.has('pinned'));
    rows.push({
      kind: 'header',
      key: 'pinned',
      label: 'Pinned',
      count: pinned.length,
      collapsed: isCollapsed,
      height: GROUP_HEADER_HEIGHT,
    });
    if (!isCollapsed) {
      for (let i = 0; i < pinned.length; i += 1) {
        rows.push(noteRowFor(pinned[i]!, density));
      }
    }
  }

  if (regular.length === 0) return rows;

  if (options.groupBy === 'none' || options.preserveOrder) {
    for (let i = 0; i < regular.length; i += 1) {
      rows.push(noteRowFor(regular[i]!, density));
    }
    return rows;
  }

  if (options.groupBy === 'folder') {
    const byFolder = new Map<string, NavigatorNoteItem[]>();
    for (let i = 0; i < regular.length; i += 1) {
      const item = regular[i]!;
      const key = item.folder;
      const list = byFolder.get(key);
      if (list) list.push(item);
      else byFolder.set(key, [item]);
    }
    const folderKeys = [...byFolder.keys()].sort((a, b) => naturalTitleOrder.compare(a || '\u0000', b || '\u0000'));
    for (const folderKey of folderKeys) {
      const list = byFolder.get(folderKey)!;
      const groupKey = `folder:${folderKey}`;
      const isCollapsed = Boolean(collapsed?.has(groupKey));
      rows.push({
        kind: 'header',
        key: groupKey,
        label: folderKey || 'Vault root',
        count: list.length,
        collapsed: isCollapsed,
        height: GROUP_HEADER_HEIGHT,
      });
      if (!isCollapsed) {
        for (let i = 0; i < list.length; i += 1) {
          rows.push(noteRowFor(list[i]!, density));
        }
      }
    }
    return rows;
  }

  // Date grouping: preserve sorted order within date buckets, keeping chronological group order.
  const useCreated = options.sort === 'created-desc' || options.sort === 'created-asc';
  const todayDayNum = isoToDayNumber(options.todayIso) ?? Math.floor(Date.now() / 86_400_000);
  const mToday = /^(\d{4})-(\d{2})-(\d{2})$/.exec(options.todayIso);
  const yesterdayIso = mToday
    ? formatDate(addDays(day(Number(mToday[1]), Number(mToday[2]) - 1, Number(mToday[3])), -1), 'YYYY-MM-DD')
    : '';

  const buckets = new Map<string, { label: string; periodicDayIso?: string; items: NavigatorNoteItem[] }>();
  for (let i = 0; i < regular.length; i += 1) {
    const item = regular[i]!;
    const iso = useCreated ? item.createdDay : item.modifiedDay;
    const bucket = dateBucketFor(iso, options.todayIso, todayDayNum, yesterdayIso);
    const existing = buckets.get(bucket.key);
    if (existing) existing.items.push(item);
    else buckets.set(bucket.key, { label: bucket.label, periodicDayIso: bucket.periodicDayIso, items: [item] });
  }

  for (const [groupKey, group] of buckets) {
    const isCollapsed = Boolean(collapsed?.has(groupKey));
    rows.push({
      kind: 'header',
      key: groupKey,
      label: group.label,
      count: group.items.length,
      collapsed: isCollapsed,
      ...(group.periodicDayIso ? { periodicDayIso: group.periodicDayIso } : {}),
      height: GROUP_HEADER_HEIGHT,
    });
    if (!isCollapsed) {
      for (let i = 0; i < group.items.length; i += 1) {
        rows.push(noteRowFor(group.items[i]!, density));
      }
    }
  }

  return rows;
}

export function buildNavigatorRows(
  items: readonly NavigatorNoteItem[],
  options: BuildRowsOptions,
): NavigatorListRow[] {
  if (items.length === 0) return [];
  const ordered = options.preserveOrder ? [...items] : sortNavigatorItems(items, options.sort);
  return buildRowsFromOrdered(ordered, options);
}

function binarySearchSorted(
  list: readonly NavigatorNoteItem[],
  target: NavigatorNoteItem,
  sort: NavigatorSort,
): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (compareNavigatorItems(list[mid]!, target, sort) < 0) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function sameScope(a: NavigatorScope | undefined, b: NavigatorScope): boolean {
  if (!a || a.kind !== b.kind) return false;
  if (a.kind === 'folder' && b.kind === 'folder') return a.path === b.path;
  if (a.kind === 'tag' && b.kind === 'tag') return a.tag === b.tag;
  if (a.kind === 'query' && b.kind === 'query') return a.query === b.query && a.label === b.label;
  return true;
}

export interface NavigatorListPipelineOptions {
  readonly includeSubfolders: boolean;
  readonly todayIso: string;
  readonly recentFiles?: readonly string[];
  readonly groupBy: NavigatorGroupBy;
  readonly sort: NavigatorSort;
  readonly density: NavigatorDensity;
  readonly collapsedGroups?: ReadonlySet<string>;
}

export interface NavigatorListPipelineResult {
  readonly filteredItems: readonly NavigatorNoteItem[];
  readonly rows: readonly NavigatorListRow[];
}

/**
 * Incremental filter + sort + row-builder pipeline keyed by `createNavigatorProjection()`'s
 * per-item delta hints. On single-note `noteSaved`, re-evaluates only the 1 changed note and
 * repositions it in O(log N) via binary search, preserving exact parity with full rebuilds.
 */
export function createNavigatorListPipeline() {
  let prevItems: readonly NavigatorNoteItem[] | undefined;
  let prevScope: NavigatorScope | undefined;
  let prevRawQuery: string | undefined;
  let prevIncludeSubfolders: boolean | undefined;
  let prevTodayIso: string | undefined;
  let prevRecentFiles: readonly string[] | undefined;
  let prevGroupBy: NavigatorGroupBy | undefined;
  let prevSort: NavigatorSort | undefined;
  let prevDensity: NavigatorDensity | undefined;
  let prevCollapsedGroups: ReadonlySet<string> | undefined;

  let cachedQuery: ParsedNavigatorQuery | undefined;
  let cachedOrdered: NavigatorNoteItem[] = [];
  // Keep the most recent unfiltered order, not a copy for every query.
  // Filtering preserves that order, including title/filename tie breakers.
  let fullOrder: NavigatorNoteItem[] | undefined;
  let cachedRows: NavigatorListRow[] = [];
  let currentResult: NavigatorListPipelineResult | undefined;

  return function read(
    items: readonly NavigatorNoteItem[],
    scope: NavigatorScope,
    rawQuery: string,
    options: NavigatorListPipelineOptions,
  ): NavigatorListPipelineResult {
    const effectiveGroupBy = scope.kind === 'recent' ? 'none' : options.groupBy;
    const preserveOrder = scope.kind === 'recent';
    const showPinnedGroup = scope.kind !== 'recent';

    if (
      currentResult
      && items === prevItems
      && sameScope(prevScope, scope)
      && rawQuery === prevRawQuery
      && options.includeSubfolders === prevIncludeSubfolders
      && options.todayIso === prevTodayIso
      && options.recentFiles === prevRecentFiles
      && effectiveGroupBy === prevGroupBy
      && options.sort === prevSort
      && options.density === prevDensity
      && options.collapsedGroups === prevCollapsedGroups
    ) {
      return currentResult;
    }

    if (items !== prevItems || options.sort !== prevSort) fullOrder = undefined;
    const itemsDelta = getProjectionItemsDelta(prevItems, items);
    const filterAndSortStable =
      currentResult !== undefined
      && cachedQuery !== undefined
      && !preserveOrder
      && sameScope(prevScope, scope)
      && rawQuery === prevRawQuery
      && options.includeSubfolders === prevIncludeSubfolders
      && options.todayIso === prevTodayIso
      && options.sort === prevSort;

    // O(log N) incremental fast path when only 1..16 items changed in-place (`noteSaved` / pin toggle)
    if (
      currentResult
      && filterAndSortStable
      && itemsDelta !== null
      && itemsDelta.length <= 16
      && effectiveGroupBy === prevGroupBy
      && options.density === prevDensity
      && options.collapsedGroups === prevCollapsedGroups
    ) {
      if (itemsDelta.length === 0) {
        prevItems = items;
        return currentResult;
      }

      const sort = options.sort;
      let nextOrdered: NavigatorNoteItem[] | undefined;
      let inPlaceSlotChange: { oldItem: NavigatorNoteItem; newItem: NavigatorNoteItem } | undefined;
      let structurallyMoved = false;

      for (let i = 0; i < itemsDelta.length; i += 1) {
        const { oldItem, newItem } = itemsDelta[i]!;
        const oldMatches = matchesNavigatorScopeAndQuery(oldItem, scope, cachedQuery!, options.includeSubfolders);
        const newMatches = matchesNavigatorScopeAndQuery(newItem, scope, cachedQuery!, options.includeSubfolders);
        if (!oldMatches && !newMatches) continue;

        nextOrdered ??= cachedOrdered.slice();
        let oldIdx = -1;
        if (oldMatches) {
          const candidate = binarySearchSorted(nextOrdered, oldItem, sort);
          if (candidate < nextOrdered.length && nextOrdered[candidate]!.path === oldItem.path) {
            oldIdx = candidate;
          } else {
            oldIdx = nextOrdered.findIndex((it) => it.path === oldItem.path);
          }
        }

        if (oldMatches && newMatches && oldIdx >= 0) {
          // Check if the updated item stays in the exact same sorted slot (very common when editing the top note!).
          const prevNeighbor = oldIdx > 0 ? nextOrdered[oldIdx - 1] : undefined;
          const nextNeighbor = oldIdx + 1 < nextOrdered.length ? nextOrdered[oldIdx + 1] : undefined;
          const staysInSlot =
            (!prevNeighbor || compareNavigatorItems(prevNeighbor, newItem, sort) <= 0)
            && (!nextNeighbor || compareNavigatorItems(newItem, nextNeighbor, sort) <= 0);
          if (staysInSlot) {
            nextOrdered[oldIdx] = newItem;
            if (itemsDelta.length === 1 && !structurallyMoved) {
              inPlaceSlotChange = { oldItem, newItem };
            } else {
              structurallyMoved = true;
            }
          } else {
            nextOrdered.splice(oldIdx, 1);
            const insertIdx = binarySearchSorted(nextOrdered, newItem, sort);
            nextOrdered.splice(insertIdx, 0, newItem);
            structurallyMoved = true;
          }
        } else if (oldMatches && oldIdx >= 0) {
          nextOrdered.splice(oldIdx, 1);
          structurallyMoved = true;
        } else if (newMatches) {
          const insertIdx = binarySearchSorted(nextOrdered, newItem, sort);
          nextOrdered.splice(insertIdx, 0, newItem);
          structurallyMoved = true;
        }
      }

      prevItems = items;
      if (!nextOrdered) return currentResult;

      cachedOrdered = nextOrdered;
      if (scope.kind === 'all' && cachedQuery!.empty) fullOrder = cachedOrdered;

      // Ultra-fast O(1) row patch when the 1 edited item stayed in the exact same sorted slot & group bucket.
      let patchedRows: NavigatorListRow[] | undefined;
      if (inPlaceSlotChange && !structurallyMoved) {
        const { oldItem, newItem } = inPlaceSlotChange;
        const useCreated = sort === 'created-desc' || sort === 'created-asc';
        const sameGroup =
          oldItem.pinned === newItem.pinned
          && (
            effectiveGroupBy === 'none'
            || (effectiveGroupBy === 'folder' && oldItem.folder === newItem.folder)
            || (effectiveGroupBy === 'date' && (useCreated ? oldItem.createdDay === newItem.createdDay : oldItem.modifiedDay === newItem.modifiedDay))
          );
        if (sameGroup) {
          const rowKey = `note:${oldItem.path}`;
          const rowIdx = cachedRows.findIndex((r) => r.kind === 'note' && r.key === rowKey);
          if (rowIdx >= 0) {
            patchedRows = cachedRows.slice();
            patchedRows[rowIdx] = noteRowFor(newItem, options.density);
          } else if (oldItem.pinned && options.collapsedGroups?.has('pinned')) {
            patchedRows = cachedRows;
          }
        }
      }

      cachedRows = patchedRows ?? buildRowsFromOrdered(cachedOrdered, {
        groupBy: effectiveGroupBy,
        sort,
        density: options.density,
        todayIso: options.todayIso,
        preserveOrder,
        showPinnedGroup,
        collapsedGroups: options.collapsedGroups,
      });
      currentResult = { filteredItems: cachedOrdered, rows: cachedRows };
      return currentResult;
    }

    // Re-filter + sort only if filter/sort inputs changed; otherwise reuse `cachedOrdered` (e.g., collapsing a group header or toggling density!).
    if (!filterAndSortStable || items !== prevItems || options.recentFiles !== prevRecentFiles) {
      const combinedRaw = scope.kind === 'query'
        ? (rawQuery.trim() ? `${scope.query} ${rawQuery}` : scope.query)
        : rawQuery;
      cachedQuery = parseNavigatorQuery(combinedRaw, options.todayIso);
      const ordered = preserveOrder ? undefined : fullOrder;
      const filtered = filterNavigatorItems(ordered ?? items, scope, rawQuery, {
        includeSubfolders: options.includeSubfolders,
        todayIso: options.todayIso,
        recentFiles: options.recentFiles,
      });
      cachedOrdered = preserveOrder || ordered ? filtered : sortNavigatorItems(filtered, options.sort);
      if (scope.kind === 'all' && cachedQuery.empty) fullOrder = cachedOrdered;
    }

    cachedRows = buildRowsFromOrdered(cachedOrdered, {
      groupBy: effectiveGroupBy,
      sort: options.sort,
      density: options.density,
      todayIso: options.todayIso,
      preserveOrder,
      showPinnedGroup,
      collapsedGroups: options.collapsedGroups,
    });

    prevItems = items;
    prevScope = scope;
    prevRawQuery = rawQuery;
    prevIncludeSubfolders = options.includeSubfolders;
    prevTodayIso = options.todayIso;
    prevRecentFiles = options.recentFiles;
    prevGroupBy = effectiveGroupBy;
    prevSort = options.sort;
    prevDensity = options.density;
    prevCollapsedGroups = options.collapsedGroups;

    currentResult = { filteredItems: cachedOrdered, rows: cachedRows };
    return currentResult;
  };
}

/** Calm tabular card date (`14:20` today, `Yesterday`, `Mon`, `14 Oct`, `Oct 2025`). */
export function formatCardDate(
  dayIso: string,
  epochMs: number,
  todayIso: string,
  timeZone?: string,
): string {
  const itemNum = isoToDayNumber(dayIso);
  const todayNum = isoToDayNumber(todayIso);
  if (itemNum === undefined || todayNum === undefined) return '';
  const diff = todayNum - itemNum;
  if (diff === 0) {
    if (Number.isFinite(epochMs)) {
      const zone = timeZone ?? systemCalendarZone();
      const moment = calendarMoment(epochMs, zone);
      return `${String(moment.hour).padStart(2, '0')}:${String(moment.minute).padStart(2, '0')}`;
    }
    return 'Today';
  }
  if (diff === 1) return 'Yesterday';
  const y = Number(dayIso.slice(0, 4));
  const m = Number(dayIso.slice(5, 7));
  const d = Number(dayIso.slice(8, 10));
  if (diff >= 2 && diff <= 6) {
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return SHORT_WEEKDAYS[weekday] ?? dayIso;
  }
  const shortMonth = SHORT_MONTHS[m - 1] ?? '';
  if (dayIso.slice(0, 4) === todayIso.slice(0, 4)) {
    return `${d} ${shortMonth}`;
  }
  return `${shortMonth} ${y}`;
}
