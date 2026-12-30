/* @vitest-environment node */
import { describe, expect, it } from 'vitest';
import type { VaultFile } from '../api';
import {
  buildFolderCountTree,
  buildTagTree,
  flattenFolderTree,
  flattenTagTree,
} from './tagTree';

describe('navigator tagTree and folderCountTree', () => {
  it('counts parent and leaf tags once per note across variants, repeats and multiple sibling paths', () => {
    const [root] = buildTagTree([
      { tags: ['Work/Meetings', 'work', 'Work/Projects', 'Work/Meetings', 'WORK'] },
      { tags: ['Work/Meetings', 'Work/Meetings/Review', 'Work/Meetings/review', 'work/Projects'] },
      { tags: ['work', 'Work/Projects', 'Work/Meetings'] },
    ]);
    expect(root).toMatchObject({
      tag: 'Work', directCount: 2, totalCount: 3,
      children: [
        { segment: 'Meetings', directCount: 3, totalCount: 3, children: [{ segment: 'Review', directCount: 1, totalCount: 1 }] },
        { segment: 'Projects', directCount: 3, totalCount: 3 },
      ],
    });
  });

  it('rolls up implicit folders and excludes hidden paths even when their siblings were indexed first', () => {
    const paths = ['Work/Today.md', 'Work/Notes/Plan.md', 'Work/Notes/Archive/Draft.md', 'Work/Notes/Archive/Review.md',
      'Work/Notes/Archive/Excluded.md', 'Work/_attachments/Source.md', 'Work/Notes/.hidden/Temp.md', 'Home.md'];
    const tree = buildFolderCountTree(paths.map((path) => ({ path, kind: 'note' })), ['Work/Notes/Empty'], undefined,
      (path) => path.endsWith('Excluded.md'));
    expect(tree).toMatchObject({
      allCount: 5, rootDirectCount: 1, nodes: [{
        name: 'Work', directCount: 1, totalCount: 4, children: [{
          name: 'Notes', directCount: 1, totalCount: 3, children: [
            { name: 'Archive', directCount: 2, totalCount: 2 },
            { name: 'Empty', directCount: 0, totalCount: 0 },
          ],
        }],
      }],
    });
  });

  it('builds hierarchical #a/b/c tag trees with deduplicated direct and descendant counts', () => {
    const items = [
      { tags: ['design', 'design/macos', 'design/macos/glass'] },
      { tags: ['design/macos'] },
      { tags: ['design/ios', 'evergreen'] },
      { tags: ['evergreen'] },
    ];
    const tree = buildTagTree(items);
    expect(tree.map((n) => n.segment)).toEqual(['design', 'evergreen']);

    const design = tree[0]!;
    expect(design.tag).toBe('design');
    expect(design.directCount).toBe(1);
    // Note 0 has 3 nested tags under `design` — must count ONCE, so total is 3 (notes 0, 1, 2).
    expect(design.totalCount).toBe(3);
    expect(design.children.map((c) => c.segment)).toEqual(['ios', 'macos']);

    const macos = design.children[1]!;
    expect(macos.tag).toBe('design/macos');
    expect(macos.directCount).toBe(2);
    expect(macos.totalCount).toBe(2);
    expect(macos.children[0]?.tag).toBe('design/macos/glass');
    expect(macos.children[0]?.directCount).toBe(1);

    const flatCollapsed = flattenTagTree(tree, new Set());
    expect(flatCollapsed.map((n) => n.tag)).toEqual(['design', 'evergreen']);

    const flatExpanded = flattenTagTree(tree, new Set(['design', 'design/macos']));
    expect(flatExpanded.map((n) => n.tag)).toEqual([
      'design',
      'design/ios',
      'design/macos',
      'design/macos/glass',
      'evergreen',
    ]);
  });

  it('builds folder count trees with natural order, empty folders, and hidden root exclusions', () => {
    const files: VaultFile[] = [
      { path: 'Root.md', kind: 'note' },
      { path: 'Projects/10-Beta/Spec.md', kind: 'note' },
      { path: 'Projects/2-Alpha/Note.md', kind: 'note' },
      { path: 'Projects/2-Alpha/_attachments/cover.png', kind: 'image' },
      { path: 'Projects/Overview.md', kind: 'note' },
      { path: 'Habits/Walk.md', kind: 'note' },
      { path: 'Templates/Daily.md', kind: 'note' },
    ];
    const folders = [
      'Projects',
      'Projects/2-Alpha',
      'Projects/2-Alpha/_attachments',
      'Projects/10-Beta',
      'EmptyFolder',
      'Habits',
      'Templates',
    ];
    const hidden = new Set(['Habits', 'Templates']);
    const result = buildFolderCountTree(files, folders, hidden);

    expect(result.allCount).toBe(4);
    expect(result.rootDirectCount).toBe(1);
    expect(result.nodes.map((n) => n.name)).toEqual(['EmptyFolder', 'Projects']);
    expect(result.nodes[0]!.totalCount).toBe(0);

    const projects = result.nodes[1]!;
    expect(projects.directCount).toBe(1);
    expect(projects.totalCount).toBe(3);
    // Natural numeric sort puts 2-Alpha before 10-Beta, excluding _attachments.
    expect(projects.children.map((c) => c.name)).toEqual(['2-Alpha', '10-Beta']);

    const flattened = flattenFolderTree(result.nodes, new Set(['Projects']));
    expect(flattened.map((n) => n.path)).toEqual([
      'EmptyFolder',
      'Projects',
      'Projects/2-Alpha',
      'Projects/10-Beta',
    ]);
  });
});
