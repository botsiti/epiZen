import { tokenizeQuery } from './filter';
import type { NavigatorNoteItem, TagTreeNode } from './types';

export interface NavigatorFilter {
  tags: readonly string[];
  text: string;
}

export const emptyFilter: NavigatorFilter = { tags: [], text: '' };
const tagPattern = /^#[\p{L}\p{M}\p{N}_/-]+$/u;

export function filterExpression({ tags, text }: NavigatorFilter): string {
  return [...tags.map((tag) => '#' + tag), text].join(' ').trim();
}

/** Move complete positive tag clauses into removable chips. Keep phrases, exclusions,
 * dates and property operators editable in the text field. */
export function commitTags({ tags, text }: NavigatorFilter): NavigatorFilter {
  const next = new Map(tags.map((tag) => [tag.toLowerCase(), tag]));
  const rest: string[] = [];
  for (const token of tokenizeQuery(text, true)) {
    if (!tagPattern.test(token)) {
      rest.push(token);
      continue;
    }
    const tag = token.slice(1);
    if (!next.has(tag.toLowerCase())) next.set(tag.toLowerCase(), tag);
  }
  return { tags: [...next.values()], text: rest.join(' ') };
}

export function toggleFilterTag(filter: NavigatorFilter, tag: string): NavigatorFilter {
  const { tags, text } = commitTags(filter);
  const lower = tag.toLowerCase();
  const remaining = tags.filter((t) => t.toLowerCase() !== lower);
  if (remaining.length !== tags.length) return { tags: remaining, text };
  const clauses = tokenizeQuery(text, true).filter((t) => t !== '#' && t.toLowerCase() !== '-#' + lower);
  return { tags: [...tags, tag], text: clauses.join(' ') };
}

/** A suggestion replaces only the token being typed at the end of the field. */
export function tagCompletion(text: string) {
  const tail = tokenizeQuery(text, true).at(-1);
  if (!tail || !text.endsWith(tail)) return;
  if (tail !== '#' && !/^#?[\p{L}\p{M}\p{N}_/][\p{L}\p{M}\p{N}_/-]*$/u.test(tail)) return;
  return { prefix: text.slice(0, -tail.length).trimEnd(), needle: tail.replace(/^#/, '').toLowerCase(), explicit: tail.startsWith('#') };
}

export interface TagOption { tag: string; key: string; count: number }

function byCount(a: TagOption, b: TagOption) {
  return b.count - a.count || a.key.localeCompare(b.key);
}

/** The projection already knows the counts for an unconstrained vault. */
export function allTagOptions(tree: readonly TagTreeNode[]): TagOption[] {
  const options: TagOption[] = [];
  const walk = (nodes: readonly TagTreeNode[]) => {
    for (const node of nodes) {
      options.push({ tag: node.tag, key: node.tag.toLowerCase(), count: node.totalCount });
      walk(node.children);
    }
  };
  walk(tree);
  return options.sort(byCount);
}

/** Count each note once per tag, including nested parents. */
export function countTagMatches(items: readonly Pick<NavigatorNoteItem, 'tags'>[]): Map<string, TagOption> {
  const counts = new Map<string, TagOption>();
  const seen = new Set<string>();
  for (const item of items) {
    seen.clear();
    for (const tag of item.tags) {
      let name = tag;
      while (name) {
        const key = name.toLowerCase();
        if (seen.has(key)) break;
        seen.add(key);
        const option = counts.get(key);
        if (option) option.count += 1;
        else counts.set(key, { tag: name, key, count: 1 });
        const slash = name.lastIndexOf('/');
        if (slash < 0) break;
        name = name.slice(0, slash);
      }
    }
  }
  return counts;
}

export function relatedTags(counts: ReadonlyMap<string, TagOption>, selected: readonly string[]): TagOption[] {
  const excluded = new Set(selected.map((tag) => tag.toLowerCase()));
  return [...counts.values()].filter((item) => !excluded.has(item.key)).sort(byCount);
}

export function suggestTags(options: readonly TagOption[], needle: string, limit = 5): TagOption[] {
  let exact: TagOption | undefined;
  const starts: TagOption[] = [];
  const matches: TagOption[] = [];
  for (const option of options) {
    if (option.key === needle) exact = option;
    else if (starts.length < limit && option.key.startsWith(needle)) starts.push(option);
    else if (matches.length < limit && option.key.includes(needle)) matches.push(option);
  }
  if (exact) starts.unshift(exact);
  return [...starts, ...matches].slice(0, limit);
}

export function fullSearchQuery(filter: NavigatorFilter): string {
  const { tags, text } = commitTags(filter);
  return [...tags.map((tag) => 'tag:#' + tag), ...tokenizeQuery(text, true).map((token) =>
    token.startsWith('-#') && token.length > 2 ? '-tag:' + token.slice(1) : token,
  )].join(' ');
}
