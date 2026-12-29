import type { VaultFile } from '../api';
import { noteFolder } from '../links';
import type { FolderTreeNode, TagTreeNode } from './types';

const naturalOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

interface MutableTagNode {
  tag: string;
  segment: string;
  depth: number;
  directCount: number;
  totalCount: number;
  lastDirect: number;
  lastTotal: number;
  children: Map<string, MutableTagNode>;
}

/**
 * Builds a hierarchical `#a/b/c` tag tree with deduplicated `directCount` and `totalCount`
 * (a note tagged with both `#design` and `#design/ui` counts once in `design.totalCount`).
 */
export function buildTagTree(items: readonly { tags: readonly string[] }[]): TagTreeNode[] {
  const roots = new Map<string, MutableTagNode>();
  const paths = new Map<string, MutableTagNode[]>();

  // Resolve a repeated tag once per rebuild. Different spellings still share
  // case-insensitive nodes and retain the labels from their first appearance.
  const resolveTag = (rawTag: string) => {
    const known = paths.get(rawTag);
    if (known) return known;
    const path: MutableTagNode[] = [];
    let map = roots;
    let tag = '';
    for (const segment of rawTag.split('/')) {
      if (!segment) continue;
      tag = tag ? tag + '/' + segment : segment;
      const key = segment.toLowerCase();
      let node = map.get(key);
      if (!node) {
        node = { tag, segment, depth: path.length, directCount: 0, totalCount: 0, lastDirect: -1, lastTotal: -1, children: new Map() };
        map.set(key, node);
      }
      path.push(node);
      map = node.children;
    }
    paths.set(rawTag, path);
    return path;
  };

  // We visit each note exactly once, so the last counted note is sufficient
  // to deduplicate both a repeated tag and siblings with a common parent.
  for (let idx = 0; idx < items.length; idx += 1) {
    for (const rawTag of items[idx]!.tags) {
      const path = resolveTag(rawTag);
      const leaf = path[path.length - 1];
      if (!leaf || leaf.lastDirect === idx) continue;
      leaf.lastDirect = idx;
      leaf.directCount += 1;
      for (let depth = path.length - 1; depth >= 0; depth -= 1) {
        const node = path[depth]!;
        if (node.lastTotal === idx) break;
        node.lastTotal = idx;
        node.totalCount += 1;
      }
    }
  }

  const finalize = (map: Map<string, MutableTagNode>): TagTreeNode[] =>
    [...map.values()]
      .sort((a, b) => naturalOrder.compare(a.segment, b.segment))
      .map((node) => ({
        tag: node.tag,
        segment: node.segment,
        depth: node.depth,
        directCount: node.directCount,
        totalCount: node.totalCount,
        children: finalize(node.children),
      }));

  return finalize(roots);
}

interface MutableFolderNode {
  path: string;
  name: string;
  depth: number;
  directCount: number;
  children: Map<string, MutableFolderNode>;
}

/**
 * Builds a folder hierarchy with direct and descendant note counts, preserving explicit empty folders
 * while skipping attachment-only `_attachments` folders and hidden plugin root folders (e.g. `Habits`, `Templates`).
 */
export function buildFolderCountTree(
  files: readonly VaultFile[],
  folders: readonly string[] = [],
  hiddenRoots?: ReadonlySet<string>,
  isExcluded?: (path: string) => boolean,
): { allCount: number; rootDirectCount: number; nodes: FolderTreeNode[] } {
  const roots = new Map<string, MutableFolderNode>();
  const byPath = new Map<string, MutableFolderNode>();
  let allCount = 0;
  let rootDirectCount = 0;

  const ensureFolder = (folderPath: string): MutableFolderNode | undefined => {
    const known = byPath.get(folderPath);
    if (known) return known;
    const parts = folderPath.split('/');
    if (hiddenRoots?.has(parts[0]!) || parts.some((p) => !p || p.startsWith('.') || p === '_attachments')) return;
    let map = roots;
    let acc = '';
    let current: MutableFolderNode | undefined;
    for (let depth = 0; depth < parts.length; depth += 1) {
      const name = parts[depth]!;
      acc = acc ? `${acc}/${name}` : name;
      let node = map.get(name);
      if (!node) {
        node = { path: acc, name, depth, directCount: 0, children: new Map() };
        map.set(name, node);
        byPath.set(acc, node);
      }
      current = node;
      map = node.children;
    }
    return current;
  };

  for (let i = 0; i < folders.length; i += 1) {
    ensureFolder(folders[i]!);
  }

  for (let i = 0; i < files.length; i += 1) {
    const file = files[i]!;
    if (file.kind !== 'note') continue;
    if (isExcluded?.(file.path)) continue;
    const folder = noteFolder(file.path);
    if (folder) {
      const node = ensureFolder(folder);
      if (!node) continue;
      node.directCount += 1;
    } else {
      rootDirectCount += 1;
    }
    allCount += 1;
  }

  const finalize = (map: Map<string, MutableFolderNode>): FolderTreeNode[] =>
    [...map.values()]
      .sort((a, b) => naturalOrder.compare(a.name, b.name))
      .map(({ path, name, depth, directCount, children: descendants }) => {
        const children = finalize(descendants);
        const totalCount = children.reduce((total, child) => total + child.totalCount, directCount);
        return { path, name, depth, directCount, totalCount, children };
      });

  return { allCount, rootDirectCount, nodes: finalize(roots) };
}

export function flattenFolderTree(
  nodes: readonly FolderTreeNode[],
  expanded: ReadonlySet<string>,
): FolderTreeNode[] {
  const out: FolderTreeNode[] = [];
  const walk = (list: readonly FolderTreeNode[]) => {
    for (let i = 0; i < list.length; i += 1) {
      const node = list[i]!;
      out.push(node);
      if (node.children.length > 0 && expanded.has(node.path)) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return out;
}

export function flattenTagTree(
  nodes: readonly TagTreeNode[],
  expanded: ReadonlySet<string>,
): TagTreeNode[] {
  const out: TagTreeNode[] = [];
  const walk = (list: readonly TagTreeNode[]) => {
    for (let i = 0; i < list.length; i += 1) {
      const node = list[i]!;
      out.push(node);
      if (node.children.length > 0 && expanded.has(node.tag.toLowerCase())) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return out;
}
