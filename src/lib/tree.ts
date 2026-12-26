import type { VaultFile } from './api';
import { noteTitle } from './links';

export interface FolderNode {
  kind: 'folder';
  name: string;
  path: string;
  children: TreeNode[];
}

export interface NoteNode {
  kind: 'note';
  name: string;
  path: string;
}

export type TreeNode = FolderNode | NoteNode;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/**
 * The sidebar tree: notes only, folders before notes, natural sort order.
 * Folders that hold no notes (an `_attachments` folder of covers) are left out.
 */
export function buildTree(files: VaultFile[], folders: string[] = [], revealFile?: string): TreeNode[] {
  const root: FolderNode = { kind: 'folder', name: '', path: '', children: [] };
  const byPath = new Map<string, FolderNode>([['', root]]);
  const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
  function ensureFolder(path: string): FolderNode {
    const found = byPath.get(path);
    if (found) return found;
    const parent = ensureFolder(parentOf(path));
    const folder: FolderNode = { kind: 'folder', name: path.slice(path.lastIndexOf('/') + 1), path, children: [] };
    parent.children.push(folder);
    byPath.set(path, folder);
    return folder;
  }

  // Empty directories are visible. A directory containing only attachments is hidden.
  const occupied = new Set<string>();
  for (const { path } of files) {
    for (let parent = parentOf(path); parent && !occupied.has(parent); parent = parentOf(parent)) {
      occupied.add(parent);
    }
  }
  for (const folder of folders) if (!occupied.has(folder)) ensureFolder(folder);
  for (const file of files) {
    if ((file.kind === 'image' || file.kind === 'attachment') && file.path !== revealFile) continue;
    ensureFolder(parentOfPath(file.path)).children.push({ kind: 'note', name: noteTitle(file.path), path: file.path });
  }
  sortTree(root);
  return root.children;
}

function sortTree(folder: FolderNode) {
  folder.children.sort((a, b) =>
    a.kind === b.kind ? collator.compare(a.name, b.name) : a.kind === 'folder' ? -1 : 1,
  );
  for (const child of folder.children) if (child.kind === 'folder') sortTree(child);
}

export function countFolders(nodes: TreeNode[]): number {
  return nodes.reduce((sum, node) => (node.kind === 'folder' ? sum + 1 + countFolders(node.children) : sum), 0);
}

/** Counts visible folders matching `countFolders(buildTree(files, folders, revealFile))` without building or sorting tree nodes. */
function parentOfPath(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash >= 0 ? path.slice(0, slash) : '';
}

export function countTreeFolders(files: readonly VaultFile[], folders: readonly string[] = [], revealFile?: string): number {
  const occupied = new Set<string>();
  const visible = new Set<string>();
  const addAncestors = (folderPath: string, set: Set<string>) => {
    for (let current = folderPath; current && !set.has(current); current = parentOfPath(current)) {
      set.add(current);
    }
  };
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i]!;
    const parent = parentOfPath(file.path);
    if (parent) addAncestors(parent, occupied);
    if ((file.kind === 'image' || file.kind === 'attachment') && file.path !== revealFile) continue;
    if (parent) addAncestors(parent, visible);
  }
  for (let i = 0; i < folders.length; i += 1) {
    const folder = folders[i]!;
    if (folder && !occupied.has(folder)) addAncestors(folder, visible);
  }
  return visible.size;
}
