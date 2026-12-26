import type { VaultFile } from '../api';
import { noteFolder } from '../links';
import type { FolderTreeNode, TagTreeNode } from './types';

const naturalOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

interface MutableTagNode {
  tag: string;
  segment: string;
  depth: number;
  directSet: Set<number>;
  totalSet: Set<number>;
  children: Map<string, MutableTagNode>;
}

/**
 * Builds a hierarchical `#a/b/c` tag tree with deduplicated `directCount` and `totalCount`
 * (a note tagged with both `#design` and `#design/ui` counts once in `design.totalCount`).
 */
export function buildTagTree(items: readonly { tags: readonly string[] }[]): TagTreeNode[] {
  const roots = new Map<string, MutableTagNode>();

  for (let idx = 0; idx < items.length; idx += 1) {
    const item = items[idx]!;
    for (let t = 0; t < item.tags.length; t += 1) {
      const rawTag = item.tags[t]!;
      const segments = rawTag.split('/').filter(Boolean);
      if (segments.length === 0) continue;

      let map = roots;
      let accTag = '';
      for (let depth = 0; depth < segments.length; depth += 1) {
        const segment = segments[depth]!;
        accTag = accTag ? `${accTag}/${segment}` : segment;
        const key = segment.toLowerCase();
        let node = map.get(key);
        if (!node) {
          node = {
            tag: accTag,
            segment,
            depth,
            directSet: new Set<number>(),
            totalSet: new Set<number>(),
            children: new Map(),
          };
          map.set(key, node);
        }
        node.totalSet.add(idx);
        if (depth === segments.length - 1) {
          node.directSet.add(idx);
        }
        map = node.children;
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
        directCount: node.directSet.size,
        totalCount: node.totalSet.size,
        children: finalize(node.children),
      }));

  return finalize(roots);
}

interface MutableFolderNode {
  path: string;
  name: string;
  depth: number;
  directCount: number;
  totalCount: number;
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
  let allCount = 0;
  let rootDirectCount = 0;

  const isHiddenPath = (folderPath: string): boolean => {
    if (!folderPath) return false;
    const parts = folderPath.split('/');
    if (parts.some((p) => !p || p.startsWith('.') || p === '_attachments')) return true;
    if (hiddenRoots && hiddenRoots.has(parts[0]!)) return true;
    return false;
  };

  const ensureFolder = (folderPath: string): MutableFolderNode | undefined => {
    if (!folderPath || isHiddenPath(folderPath)) return undefined;
    const parts = folderPath.split('/');
    let map = roots;
    let acc = '';
    let current: MutableFolderNode | undefined;
    for (let depth = 0; depth < parts.length; depth += 1) {
      const name = parts[depth]!;
      acc = acc ? `${acc}/${name}` : name;
      let node = map.get(name);
      if (!node) {
        node = { path: acc, name, depth, directCount: 0, totalCount: 0, children: new Map() };
        map.set(name, node);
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
    if (isHiddenPath(folder)) continue;
    allCount += 1;
    if (!folder) {
      rootDirectCount += 1;
      continue;
    }
    const parts = folder.split('/');
    let map = roots;
    let acc = '';
    for (let depth = 0; depth < parts.length; depth += 1) {
      const name = parts[depth]!;
      acc = acc ? `${acc}/${name}` : name;
      let node = map.get(name);
      if (!node) {
        node = { path: acc, name, depth, directCount: 0, totalCount: 0, children: new Map() };
        map.set(name, node);
      }
      node.totalCount += 1;
      if (depth === parts.length - 1) node.directCount += 1;
      map = node.children;
    }
  }

  const finalize = (map: Map<string, MutableFolderNode>): FolderTreeNode[] =>
    [...map.values()]
      .sort((a, b) => naturalOrder.compare(a.name, b.name))
      .map((node) => ({
        path: node.path,
        name: node.name,
        depth: node.depth,
        directCount: node.directCount,
        totalCount: node.totalCount,
        children: finalize(node.children),
      }));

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
