import { validCategoryTag, type RewardSettings } from './rewardRules';
import { textIdentity } from './text';

export type CategoryCalendars = Record<string, string>;

/** Normalizes persisted per-vault category-to-calendar mappings, dropping invalid tags and blanks. */
export function normalizeCategoryCalendars(raw: unknown): CategoryCalendars {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const next: CategoryCalendars = {};
  for (const [rawKey, rawValue] of Object.entries(raw as Record<string, unknown>)) {
    const key = textIdentity(rawKey);
    const calendarId = typeof rawValue === 'string' ? rawValue.trim() : '';
    if (key && validCategoryTag(key) && calendarId) {
      next[key] = calendarId;
    }
  }
  return next;
}

/**
 * Reconciles per-vault category calendar mappings after category renames, archives, or deletions:
 * - Migrates renamed category keys via matching `RewardCategory.id` and `aliases`
 * - Prunes archived or removed keys so zero dead keys remain
 */
export function reconcileCategoryCalendars(
  mapping: CategoryCalendars,
  beforeRewards: Pick<RewardSettings, 'categories'> | undefined,
  afterRewards: Pick<RewardSettings, 'categories'>,
  activeCategories: readonly string[],
): CategoryCalendars {
  const next = normalizeCategoryCalendars(mapping);
  const beforeById = new Map((beforeRewards?.categories ?? []).map((item) => [item.id, item]));

  for (const after of afterRewards.categories) {
    if (after.archived) continue;
    const newKey = textIdentity(after.tag);
    if (!newKey || !validCategoryTag(newKey)) continue;
    const candidates: string[] = [];
    const before = beforeById.get(after.id);
    if (before) {
      const oldTag = textIdentity(before.tag);
      if (oldTag && oldTag !== newKey) candidates.push(oldTag);
    }
    for (const alias of after.aliases) {
      const oldAlias = textIdentity(alias);
      if (oldAlias && oldAlias !== newKey && !candidates.includes(oldAlias)) {
        candidates.push(oldAlias);
      }
    }
    for (const oldKey of candidates) {
      if (!Object.hasOwn(next, oldKey)) continue;
      if (!Object.hasOwn(next, newKey)) {
        next[newKey] = next[oldKey]!;
      }
      delete next[oldKey];
    }
  }

  const liveNonArchived = new Set(
    afterRewards.categories
      .filter((item) => !item.archived)
      .map((item) => textIdentity(item.tag))
      .filter(Boolean),
  );
  const archivedKeys = new Set<string>();
  for (const after of afterRewards.categories) {
    if (!after.archived) continue;
    const tagKey = textIdentity(after.tag);
    if (tagKey && !liveNonArchived.has(tagKey)) archivedKeys.add(tagKey);
    for (const alias of after.aliases) {
      const aliasKey = textIdentity(alias);
      if (aliasKey && !liveNonArchived.has(aliasKey)) archivedKeys.add(aliasKey);
    }
  }
  const activeSet = new Set([
    ...activeCategories.map(textIdentity).filter(Boolean),
    ...liveNonArchived,
  ]);

  for (const key of Object.keys(next)) {
    if (archivedKeys.has(key) || !activeSet.has(key)) {
      delete next[key];
    }
  }
  return next;
}
