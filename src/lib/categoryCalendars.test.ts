import { describe, expect, it } from 'vitest';
import type { RewardCategory } from './rewardRules';
import { normalizeCategoryCalendars, reconcileCategoryCalendars } from './categoryCalendars';

const cat = (id: string, tag: string, more: Partial<RewardCategory> = {}): RewardCategory => ({
  id,
  name: tag,
  tag,
  aliases: [],
  color: '#5b8def',
  kind: 'main',
  archived: false,
  createdAt: '2026-01-01',
  ...more,
});

describe('categoryCalendars', () => {
  it('normalizes valid category tags and ignores malformed entries', () => {
    expect(
      normalizeCategoryCalendars({
        CODE: 'icloud-edu',
        ' sport ': 'icloud-sport',
        '#bad': 'icloud-edu',
        blank: '   ',
        num: 42,
      }),
    ).toEqual({
      code: 'icloud-edu',
      sport: 'icloud-sport',
    });
    expect(normalizeCategoryCalendars(null)).toEqual({});
    expect(normalizeCategoryCalendars(['a'])).toEqual({});
  });

  it('migrates renamed category keys via id and aliases while keeping explicit target keys', () => {
    const before = { categories: [cat('c1', 'code'), cat('c2', 'meditation'), cat('c3', 'english')] };
    const after = {
      categories: [
        cat('c1', 'engineering', { aliases: ['code'] }),
        cat('c2', 'mindfulness', { aliases: ['meditation'] }),
        cat('c3', 'english'),
      ],
    };
    const reconciled = reconcileCategoryCalendars(
      { code: 'icloud-edu', meditation: 'icloud-sport', mindfulness: 'epizen:personal', english: 'icloud-biz' },
      before,
      after,
      ['engineering', 'mindfulness', 'english'],
    );
    expect(reconciled).toEqual({
      engineering: 'icloud-edu',
      mindfulness: 'epizen:personal',
      english: 'icloud-biz',
    });
  });

  it('prunes archived and deleted category keys leaving zero dead keys', () => {
    const before = { categories: [cat('c1', 'code'), cat('c2', 'book'), cat('c3', 'cinema')] };
    const after = {
      categories: [
        cat('c1', 'code'),
        cat('c2', 'book', { archived: true }),
      ],
    };
    const reconciled = reconcileCategoryCalendars(
      { code: 'icloud-edu', book: 'icloud-read', cinema: 'icloud-read', ghost: 'icloud-edu' },
      before,
      after,
      // Even if caller passes stale activeCategories containing 'book', archived flag prunes it.
      ['code', 'book'],
    );
    expect(reconciled).toEqual({ code: 'icloud-edu' });
  });
});
