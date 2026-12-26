import type { NoteNavMeta, VaultFile } from '../api';

export type SidebarMode = 'classic' | 'single' | 'dual';

export type NavigatorSort =
  | 'modified-desc'
  | 'modified-asc'
  | 'created-desc'
  | 'created-asc'
  | 'title-asc'
  | 'title-desc';

export type NavigatorGroupBy = 'date' | 'folder' | 'none';

export type NavigatorDensity = 'comfortable' | 'compact';

export type NavigatorScope =
  | { kind: 'all' }
  | { kind: 'folder'; path: string }
  | { kind: 'tag'; tag: string }
  | { kind: 'recent' }
  | { kind: 'query'; label: string; query: string };

export type NavigatorShortcut =
  | { kind: 'note'; path: string }
  | { kind: 'folder'; path: string }
  | { kind: 'tag'; tag: string }
  | { kind: 'query'; label: string; query: string };

export interface NavigatorPreferences {
  mode: SidebarMode;
  leftWidthClassic: number;
  leftWidthSingle: number;
  leftWidthDual: number;
  navPaneWidth: number;
  includeSubfolders: boolean;
  sort: NavigatorSort;
  groupBy: NavigatorGroupBy;
  density: NavigatorDensity;
  calendarDockedOpen: boolean;
  preferFrontmatterTitle: boolean;
  frontmatterTagsOnly: boolean;
  pinnedNotes: string[];
  shortcuts: NavigatorShortcut[];
  collapsedSections: string[];
  expandedFolders: string[];
  expandedTags: string[];
}

export interface NavigatorNoteItem {
  path: string;
  file: VaultFile;
  meta: NoteNavMeta;
  folder: string;
  stem: string;
  displayTitle: string;
  tags: readonly string[];
  tagsLower: readonly string[];
  propsLower: readonly [string, string][];
  createdMs: number;
  createdDay: string;
  modifiedMs: number;
  modifiedDay: string;
  coverPath?: string;
  coverModified?: number;
  pinned: boolean;
  isDailyNote?: boolean;
  searchableText: string;
}

export interface FolderTreeNode {
  path: string;
  name: string;
  depth: number;
  directCount: number;
  totalCount: number;
  children: FolderTreeNode[];
}

export interface TagTreeNode {
  tag: string;
  segment: string;
  depth: number;
  directCount: number;
  totalCount: number;
  children: TagTreeNode[];
}

export type NavigatorListRow =
  | {
      kind: 'header';
      key: string;
      label: string;
      count: number;
      collapsed: boolean;
      periodicDayIso?: string;
      height: number;
    }
  | {
      kind: 'note';
      key: string;
      item: NavigatorNoteItem;
      height: number;
    };
