import { calendarMoment, systemCalendarZone } from '../calendarZone';
import { addDays, day, formatDate } from '../dates';
import type {
  NavigatorDensity,
  NavigatorGroupBy,
  NavigatorListRow,
  NavigatorNoteItem,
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

export function sortNavigatorItems(
  items: readonly NavigatorNoteItem[],
  sort: NavigatorSort,
): NavigatorNoteItem[] {
  const copy = [...items];
  copy.sort((a, b) => {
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
  });
  return copy;
}

function isoToDayNumber(iso: string): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return undefined;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000);
}

function dateBucketFor(
  isoDay: string,
  todayIso: string,
  todayDayNum: number,
  yesterdayIso: string,
): { key: string; label: string; periodicDayIso?: string } {
  const itemNum = isoToDayNumber(isoDay);
  if (itemNum === undefined) {
    return { key: 'date:unknown', label: 'Undated' };
  }
  const diff = todayDayNum - itemNum;
  if (diff === 0) return { key: 'date:today', label: 'Today', periodicDayIso: todayIso };
  if (diff === 1) return { key: 'date:yesterday', label: 'Yesterday', periodicDayIso: yesterdayIso };
  if (diff >= 2 && diff <= 7) return { key: 'date:prev7', label: 'Previous 7 Days' };
  if (diff >= 8 && diff <= 30) return { key: 'date:prev30', label: 'Previous 30 Days' };
  const year = isoDay.slice(0, 4);
  const monthIdx = Number(isoDay.slice(5, 7)) - 1;
  const todayYear = todayIso.slice(0, 4);
  if (diff < 0 || year === todayYear) {
    const monthName = MONTHS[monthIdx] ?? year;
    return { key: `date:month:${year}-${isoDay.slice(5, 7)}`, label: `${monthName} ${year}` };
  }
  return { key: `date:year:${year}`, label: year };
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
export function buildNavigatorRows(
  items: readonly NavigatorNoteItem[],
  options: BuildRowsOptions,
): NavigatorListRow[] {
  if (items.length === 0) return [];
  const collapsed = options.collapsedGroups;
  const showPinned = options.showPinnedGroup !== false;
  const ordered = options.preserveOrder ? [...items] : sortNavigatorItems(items, options.sort);

  const pinned: NavigatorNoteItem[] = [];
  const regular: NavigatorNoteItem[] = [];
  if (showPinned) {
    for (let i = 0; i < ordered.length; i += 1) {
      const item = ordered[i]!;
      if (item.pinned) pinned.push(item);
      else regular.push(item);
    }
  } else {
    regular.push(...ordered);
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
        const item = pinned[i]!;
        rows.push({
          kind: 'note',
          key: `note:${item.path}`,
          item,
          height: cardRowHeight(item, options.density),
        });
      }
    }
  }

  if (regular.length === 0) return rows;

  if (options.groupBy === 'none' || options.preserveOrder) {
    for (let i = 0; i < regular.length; i += 1) {
      const item = regular[i]!;
      rows.push({
        kind: 'note',
        key: `note:${item.path}`,
        item,
        height: cardRowHeight(item, options.density),
      });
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
          const item = list[i]!;
          rows.push({
            kind: 'note',
            key: `note:${item.path}`,
            item,
            height: cardRowHeight(item, options.density),
          });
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
        const item = group.items[i]!;
        rows.push({
          kind: 'note',
          key: `note:${item.path}`,
          item,
          height: cardRowHeight(item, options.density),
        });
      }
    }
  }

  return rows;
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
