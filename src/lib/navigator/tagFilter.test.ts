import { describe, expect, it } from 'vitest';
import { allTagOptions, commitTags, countTagMatches, filterExpression, fullSearchQuery, relatedTags, suggestTags, tagCompletion, toggleFilterTag } from './tagFilter';
import { buildTagTree } from './tagTree';

describe('Navigator tag refinements', () => {
  it('toggles exact tokens without replacing similar tags, exclusions, or quoted phrases', () => {
    const text = '#Art/Studio #ARTIST "my #art" -#slow .type="study note"';
    const added = toggleFilterTag({ tags: [], text }, 'art');
    expect(added.tags).toEqual(['Art/Studio', 'ARTIST', 'art']);
    expect(added.text).toBe('"my #art" -#slow .type="study note"');
    expect(filterExpression(toggleFilterTag(added, 'ART'))).toBe(text);
    expect(filterExpression(toggleFilterTag(added, 'slow'))).toBe('#Art/Studio #ARTIST #art #slow "my #art" .type="study note"');
  });

  it('reopens saved filters and hands off exact tags without losing keyword boundaries', () => {
    const filter = commitTags({ tags: ['Anxiety'], text: '#anxiety #Psychology -#private "morning routine"' });
    expect(filter.tags).toEqual(['Anxiety', 'Psychology']);
    expect(fullSearchQuery(filter)).toBe('tag:#Anxiety tag:#Psychology -tag:#private "morning routine"');
    expect(filterExpression(commitTags({ tags: [], text: filterExpression(filter) }))).toBe(filterExpression(filter));
  });

  it('offers completion for the final term only and preserves an existing query', () => {
    expect(tagCompletion('notes #Трен')).toEqual({ prefix: 'notes', needle: 'трен', explicit: true });
    expect(tagCompletion('notes Psy')).toEqual({ prefix: 'notes', needle: 'psy', explicit: false });
    expect(tagCompletion('notes #')?.needle).toBe('');
    for (const text of ['notes ', '-#hidden', '@today', 'has:task', '.rating>=70', '"plain #tag']) {
      expect(tagCompletion(text)).toBeUndefined();
    }
  });

  it('counts parent tags once per matching note and prioritizes exact matches over popularity', () => {
    const notes = [{ tags: ['Art/a', 'art/b', 'psychology', 'artist'] }, { tags: ['art', 'artist'] }, { tags: ['Artist'] }];
    const counts = countTagMatches(notes);
    expect(counts.get('art')?.count).toBe(2);
    expect(counts.get('artist')?.count).toBe(3);
    const options = allTagOptions(buildTagTree(notes));
    expect(suggestTags(options, 'art', 2).map((tag) => tag.key)).toEqual(['art', 'artist']);
    expect(suggestTags(relatedTags(counts, ['Artist']), 'art').map((tag) => tag.key)).toEqual(['art', 'art/a', 'art/b']);
    expect(suggestTags(options, 'ology').map((tag) => tag.key)).toEqual(['psychology']);
  });
});
