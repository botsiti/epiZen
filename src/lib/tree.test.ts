import { describe, expect, it } from 'vitest';
import { buildTree, countFolders } from './tree';

describe('buildTree', () => {
  it('puts folders first, sorts numbers naturally, and hides image-only folders', () => {
    const tree = buildTree([
      { path: 'b.md', kind: 'note' },
      { path: 'Rating/music/Album 10.md', kind: 'note' },
      { path: 'Rating/music/Album 9.md', kind: 'note' },
      { path: 'Rating/music/_attachments/cover.svg', kind: 'image' },
      { path: 'a.md', kind: 'note' },
    ]);
    expect(tree.map((node) => node.name)).toEqual(['Rating', 'a', 'b']);
    const music = tree[0]?.kind === 'folder' ? tree[0].children[0] : undefined;
    expect(music?.kind === 'folder' && music.children.map((node) => node.name)).toEqual(['Album 9', 'Album 10']);
    expect(countFolders(tree)).toBe(2);
  });
});

it('shows empty folders across refreshes while continuing to hide image-only folders', () => {
  const tree = buildTree([{ kind: 'image', path: 'Covers/a.png' }], ['Covers', 'Projects', 'Projects/Writing']);
  expect(tree.map((node) => node.name)).toEqual(['Projects']);
  expect(tree[0]?.kind === 'folder' && tree[0].children.map((node) => node.name)).toEqual(['Writing']);
});

it('indexes shared folder prefixes and reveals only the selected attachment', () => {
  const files = [
    { kind: 'image' as const, path: 'Projects/Art/Drafts/one.png' },
    { kind: 'attachment' as const, path: 'Projects/Archive/old.pdf' },
    { kind: 'note' as const, path: 'Projects/Artist/log.md' },
  ];
  const folders = ['Projects', 'Projects/Art', 'Projects/Art/Drafts', 'Projects/Archive', 'Projects/Artist', 'Projects/Archive/Empty'];
  const tree = buildTree(files, folders, files[0]!.path);
  expect(countFolders(tree)).toBe(6);
  expect(JSON.stringify(tree)).toContain('one.png');
  expect(JSON.stringify(tree)).not.toContain('old.pdf');
  expect(countFolders(buildTree(files, folders))).toBe(4);
});
