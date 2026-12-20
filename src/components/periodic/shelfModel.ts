// What the Activity shelf and lightbox show: which rows are visual, and their pictures and labels.
import type { ActivityItem } from '../../lib/dailyActivity';

/** The shelf's card height: every card stands on the same hairline baseline. */
export const SHELF_HEIGHT = 150;
/** How long an Undo stays on offer after a delete. */
export const UNDO_MS = 6000;

export const imagesOf = (item: ActivityItem) =>
  (item.attachments ?? []).filter((attachment) => attachment.kind === 'image' && attachment.path).map((attachment) => attachment.path!);

/** Whether a row is visual and stands on the shelf: a photo, a video link, or a Library item with a cover. */
export function onShelf(item: ActivityItem): boolean {
  if (item.category === 'shared') return item.shareKind === 'video' || (item.shareKind === 'photo' && imagesOf(item).length > 0);
  return item.category === 'library' && Boolean(item.cover);
}

/** One picture the lightbox can show: every photo of a capture, and each video once. */
export interface LightboxEntry {
  key: string;
  item: ActivityItem;
  image?: string;
}

export function lightboxEntries(items: readonly ActivityItem[]): LightboxEntry[] {
  return items.flatMap((item): LightboxEntry[] => {
    if (item.category !== 'shared') return [];
    if (item.shareKind === 'video') return [{ key: item.id, item, ...(item.thumb ? { image: item.thumb } : {}) }];
    if (item.shareKind === 'photo') return imagesOf(item).map((image, index) => ({ key: `${item.id}:${index}`, item, image }));
    return [];
  });
}

const hostOf = (url?: string) => {
  if (!url) return undefined;
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return undefined;
  }
};

/** The small mono line under a card or in the lightbox: what it is and when. */
export function shelfMeta(item: ActivityItem): string {
  const when = item.clock ?? 'today';
  if (item.shareKind === 'photo') {
    const count = imagesOf(item).length;
    return `${count > 1 ? `${count} photos` : 'Photo'} · ${when}`;
  }
  if (item.shareKind === 'video') return `${item.channel ?? hostOf(item.url) ?? 'Video'} · ${when}`;
  return `${item.verb} · ${when}`;
}
