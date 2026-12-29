import { describe, expect, it } from 'vitest';
import type { VaultFile } from './api';
import { createLinkIndex } from './linkIndex';
import { linkResolver } from './links';
import {
  addRelationshipToFrontmatter,
  createRelationshipIndex,
  extractNoteRelationships,
  getNoteNeighborhood,
  humanizeRelationshipField,
  inverseFieldMeta,
  removeRelationshipFromFrontmatter,
} from './relationships';

const note = (path: string): VaultFile => ({ path, kind: 'note' });

describe('humanizeRelationshipField & inverseFieldMeta', () => {
  it('computes canonical inverses and readable custom-field inverses', () => {
    expect(humanizeRelationshipField('belongs_to')).toBe('Belongs to');
    expect(humanizeRelationshipField('from_book')).toBe('From book');
    expect(humanizeRelationshipField('partOf')).toBe('Part of');

    expect(inverseFieldMeta('belongs_to')).toEqual({ key: 'has', label: 'Has', symmetric: false });
    expect(inverseFieldMeta('parent')).toEqual({ key: 'children', label: 'Children', symmetric: false });
    expect(inverseFieldMeta('related_to')).toEqual({ key: 'related_to', label: 'Related to', symmetric: true });
    expect(inverseFieldMeta('influenced_by')).toEqual({ key: 'influences', label: 'Influences', symmetric: false });
    expect(inverseFieldMeta('contradicts')).toEqual({ key: 'inverse:contradicts', label: 'Referenced by · Contradicts', symmetric: false });
    expect(inverseFieldMeta('from_book')).toEqual({ key: 'inverse:from_book', label: 'Referenced by · From book', symmetric: false });
  });
});

describe('extractNoteRelationships', () => {
  const files = [
    note('Philosophy/Stoicism.md'),
    note('Philosophy/Meditations.md'),
    note('Philosophy/Seneca.md'),
    note('Philosophy/Epictetus.md'),
    note('Notes/Idea.md'),
  ];
  const resolve = linkResolver(files);

  it('detects scalar and array frontmatter wikilinks (with headings and aliases) and ignores internal _ keys', () => {
    const text = [
      '---',
      'belongs_to: "[[Stoicism]]"',
      'influenced_by:',
      '  - "[[Meditations#On Anger|Marcus]]"',
      '  - "[[Epictetus]]"',
      'contradicts: "[[Seneca]]"',
      '_internal_ref: "[[Stoicism]]"',
      'tags:',
      '  - philosophy',
      '---',
      '',
      'Body mentions [[Seneca]] too.',
    ].join('\n');

    const edges = extractNoteRelationships('Notes/Idea.md', text, resolve);
    expect(edges).toEqual([
      {
        field: 'belongs_to',
        sourcePath: 'Notes/Idea.md',
        targetPath: 'Philosophy/Stoicism.md',
        rawTarget: 'Stoicism',
      },
      {
        field: 'influenced_by',
        sourcePath: 'Notes/Idea.md',
        targetPath: 'Philosophy/Meditations.md',
        rawTarget: 'Meditations#On Anger',
        heading: 'On Anger',
        alias: 'Marcus',
      },
      {
        field: 'influenced_by',
        sourcePath: 'Notes/Idea.md',
        targetPath: 'Philosophy/Epictetus.md',
        rawTarget: 'Epictetus',
      },
      {
        field: 'contradicts',
        sourcePath: 'Notes/Idea.md',
        targetPath: 'Philosophy/Seneca.md',
        rawTarget: 'Seneca',
      },
    ]);
  });

  it('fast-paths notes without frontmatter or without wikilinks in frontmatter', () => {
    expect(extractNoteRelationships('Notes/Idea.md', 'Just prose [[Stoicism]]', resolve)).toEqual([]);
    expect(extractNoteRelationships('Notes/Idea.md', '---\ntitle: Plain\n---\nBody [[Stoicism]]', resolve)).toEqual([]);
  });
});

describe('createRelationshipIndex & getNoteNeighborhood', () => {
  const files = [
    note('Philosophy/Stoicism.md'),
    note('Philosophy/Meditations.md'),
    note('Philosophy/Seneca.md'),
    note('Notes/Principle.md'),
  ];
  const resolve = linkResolver(files);

  it('computes canonical & custom inverses, preserves multi-group truth, and separates body links from frontmatter relationships', () => {
    const texts = new Map<string, string>([
      [
        'Philosophy/Stoicism.md',
        '---\nparent: "[[Philosophy/Meditations]]"\n---\nSee body note [[Principle]].',
      ],
      [
        'Philosophy/Meditations.md',
        '---\nbelongs_to: "[[Stoicism]]"\nrelated_to: "[[Stoicism]]"\ncontradicts: "[[Seneca]]"\n---\nBody link to [[Seneca]].',
      ],
      [
        'Philosophy/Seneca.md',
        '---\ninfluenced_by:\n  - "[[Stoicism]]"\n---\nJust Seneca.',
      ],
      [
        'Notes/Principle.md',
        '---\nrelated_to: "[[Stoicism]]"\n---\nMentions [[Stoicism]] in body.',
      ],
    ]);

    const relIndex = createRelationshipIndex()(texts, files, resolve);
    const linkIndex = createLinkIndex()(texts, files, false, resolve);

    // Inspect Stoicism's neighborhood
    const stoicism = getNoteNeighborhood(relIndex, linkIndex, 'Philosophy/Stoicism.md');
    expect(stoicism.outgoingGroups.map((g) => ({ label: g.label, targets: g.items.map((i) => i.title) }))).toEqual([
      { label: 'Parent', targets: ['Meditations'] },
    ]);
    expect(stoicism.inverseGroups.map((g) => ({ label: g.label, targets: g.items.map((i) => i.title) }))).toEqual([
      { label: 'Has', targets: ['Meditations'] },
      { label: 'Related to', targets: ['Meditations', 'Principle'] },
      { label: 'Influences', targets: ['Seneca'] },
    ]);
    // Body backlinks only include notes that link in body (Principle), NOT Meditations/Seneca which only linked in frontmatter!
    expect(stoicism.bodyBacklinks.map((i) => i.title)).toEqual(['Principle']);
    expect(stoicism.bodyOutgoing.map((i) => i.title)).toEqual(['Principle']);

    // Inspect Meditations: Stoicism appears under BOTH belongs_to and related_to (preserves graph truth!)
    const meditations = getNoteNeighborhood(relIndex, linkIndex, 'Philosophy/Meditations.md');
    expect(meditations.outgoingGroups.map((g) => ({ label: g.label, targets: g.items.map((i) => i.title) }))).toEqual([
      { label: 'Belongs to', targets: ['Stoicism'] },
      { label: 'Related to', targets: ['Stoicism'] },
      { label: 'Contradicts', targets: ['Seneca'] },
    ]);
    expect(meditations.inverseGroups.map((g) => ({ label: g.label, targets: g.items.map((i) => i.title) }))).toEqual([
      { label: 'Children', targets: ['Stoicism'] },
    ]);

    // Inspect Seneca: custom field `contradicts` gets automatic inverse `Referenced by · Contradicts`
    const seneca = getNoteNeighborhood(relIndex, linkIndex, 'Philosophy/Seneca.md');
    expect(seneca.inverseGroups.map((g) => ({ label: g.label, targets: g.items.map((i) => i.title) }))).toEqual([
      { label: 'Referenced by · Contradicts', targets: ['Meditations'] },
    ]);
    expect(seneca.bodyBacklinks.map((i) => i.title)).toEqual(['Meditations']);
  });

  it('updates incrementally in O(1) per edited note and keeps reference identity on body-only edits', () => {
    const readRel = createRelationshipIndex();
    const texts = new Map<string, string>([
      ['Philosophy/Stoicism.md', '---\n---\nBody'],
      ['Philosophy/Meditations.md', '---\nbelongs_to: "[[Stoicism]]"\n---\nBody'],
    ]);
    const r1 = readRel(texts, files, resolve);
    expect(r1.incoming.get('Philosophy/Stoicism.md')?.length).toBe(1);

    // Body-only edit -> exact same RelationshipIndex reference!
    const t2 = new Map(texts).set('Philosophy/Meditations.md', '---\nbelongs_to: "[[Stoicism]]"\n---\nEdited body text');
    const r2 = readRel(t2, files, resolve);
    expect(r2).toBe(r1);

    // Relationship edit -> updates only affected source/targets
    const t3 = new Map(t2).set('Philosophy/Meditations.md', '---\nbelongs_to: "[[Seneca]]"\n---\nEdited body text');
    const r3 = readRel(t3, files, resolve);
    expect(r3).not.toBe(r2);
    expect(r3.incoming.get('Philosophy/Stoicism.md')).toBeUndefined();
    expect(r3.incoming.get('Philosophy/Seneca.md')?.[0]?.sourcePath).toBe('Philosophy/Meditations.md');
  });
});

describe('frontmatter relationship add/remove round-trip preservation', () => {
  const files = [note('Philosophy/Stoicism.md'), note('Philosophy/Seneca.md'), note('Philosophy/Epictetus.md')];
  const resolve = linkResolver(files);

  it('adds frontmatter cleanly when a note has none and preserves body & CRLF', () => {
    const body = '# Heading\r\nParagraph text.\r\n';
    const added = addRelationshipToFrontmatter(body, 'belongs_to', 'Stoicism');
    expect(added).toBe('---\r\nbelongs_to:\r\n  - "[[Stoicism]]"\r\n---\r\n\r\n# Heading\r\nParagraph text.\r\n');
    const removed = removeRelationshipFromFrontmatter(added, 'belongs_to', 'Stoicism', { resolve });
    expect(removed).toContain('# Heading\r\nParagraph text.\r\n');
    expect(extractNoteRelationships('Notes/Test.md', removed, resolve)).toEqual([]);
  });

  it('upgrades scalar to block list, appends without duplicating, and preserves unrelated keys, comments, and body', () => {
    const original = [
      '---',
      'title: Meditations',
      '# Keep this comment intact',
      'belongs_to: "[[Stoicism]]"',
      'rating: 5',
      '---',
      '',
      '## Notes',
      'Exact body text.',
    ].join('\n');

    // Duplicate add is a no-op
    expect(addRelationshipToFrontmatter(original, 'belongs_to', 'Stoicism', { resolve })).toBe(original);

    // Add second value to scalar field
    const withTwo = addRelationshipToFrontmatter(original, 'belongs_to', 'Seneca', { resolve });
    expect(withTwo).toContain('# Keep this comment intact');
    expect(withTwo).toContain('rating: 5');
    expect(withTwo).toContain('## Notes\nExact body text.');
    expect(extractNoteRelationships('Notes/Test.md', withTwo, resolve).map((e) => e.rawTarget)).toEqual(['Stoicism', 'Seneca']);

    // Add custom field
    const withCustom = addRelationshipToFrontmatter(withTwo, 'from_book', 'Epictetus', { resolve });
    expect(extractNoteRelationships('Notes/Test.md', withCustom, resolve).map((e) => `${e.field}:${e.rawTarget}`)).toEqual([
      'belongs_to:Stoicism',
      'belongs_to:Seneca',
      'from_book:Epictetus',
    ]);

    // Remove one item from multi-item field
    const afterRemoveOne = removeRelationshipFromFrontmatter(withCustom, 'belongs_to', 'Stoicism', { resolve });
    expect(afterRemoveOne).toContain('# Keep this comment intact');
    expect(afterRemoveOne).toContain('rating: 5');
    expect(afterRemoveOne).toContain('## Notes\nExact body text.');
    expect(extractNoteRelationships('Notes/Test.md', afterRemoveOne, resolve).map((e) => `${e.field}:${e.rawTarget}`)).toEqual([
      'belongs_to:Seneca',
      'from_book:Epictetus',
    ]);

    // Remove sole remaining item from custom field removes the key cleanly
    const afterRemoveCustom = removeRelationshipFromFrontmatter(afterRemoveOne, 'from_book', 'Epictetus', { resolve });
    expect(afterRemoveCustom).not.toContain('from_book:');
    expect(afterRemoveCustom).toContain('rating: 5');
    expect(afterRemoveCustom).toContain('## Notes\nExact body text.');
  });

  it('handles inline flow arrays cleanly on add and remove', () => {
    const flow = '---\nrelated_to: ["[[Stoicism]]", "[[Seneca]]"]\n---\nBody';
    const added = addRelationshipToFrontmatter(flow, 'related_to', 'Epictetus', { resolve });
    expect(extractNoteRelationships('Notes/Test.md', added, resolve).map((e) => e.rawTarget)).toEqual([
      'Stoicism',
      'Seneca',
      'Epictetus',
    ]);
    const removed = removeRelationshipFromFrontmatter(flow, 'related_to', 'Seneca', { resolve });
    expect(extractNoteRelationships('Notes/Test.md', removed, resolve).map((e) => e.rawTarget)).toEqual(['Stoicism']);
    expect(removed).toContain('Body');
  });

  it('rejects internal underscore field names', () => {
    expect(() => addRelationshipToFrontmatter('Body', '_secret', 'Stoicism')).toThrow();
  });
});

describe('relationships hardening (BOM, inline comments, empty frontmatter, O(Δ) index)', () => {
  const files = [
    note('Philosophy/Stoicism.md'),
    note('Philosophy/Seneca.md'),
    note('Philosophy/Epictetus.md'),
    note('Notes/Test.md'),
  ];
  const resolve = linkResolver(files);

  it('preserves UTF-8 BOM without duplicating frontmatter on add/remove', () => {
    const bomNote = '\uFEFF---\nrating: 90\n---\n\nBody text.';
    const added = addRelationshipToFrontmatter(bomNote, 'related_to', 'Stoicism', { resolve });
    expect(added.startsWith('\uFEFF---\n')).toBe(true);
    expect(added.match(/^\uFEFF?---$/gm)?.length).toBe(2);
    expect(extractNoteRelationships('Notes/Test.md', added, resolve).map((e) => e.rawTarget)).toEqual(['Stoicism']);

    const removed = removeRelationshipFromFrontmatter(added, 'related_to', 'Stoicism', { resolve });
    expect(removed.startsWith('\uFEFF---\n')).toBe(true);
    expect(removed).toContain('rating: 90');
    expect(removed).not.toContain('related_to:');
  });

  it('preserves inline # comments when upgrading scalar to block list and collapses empty frontmatter', () => {
    const withComment = '---\nrelated_to: "[[Stoicism]]" # core philosophy\n---\nBody';
    const upgraded = addRelationshipToFrontmatter(withComment, 'related_to', 'Seneca', { resolve });
    expect(upgraded).toContain('related_to: # core philosophy\n  - "[[Stoicism]]"\n  - "[[Seneca]]"');
    expect(extractNoteRelationships('Notes/Test.md', upgraded, resolve).map((e) => e.rawTarget)).toEqual([
      'Stoicism',
      'Seneca',
    ]);

    const soleProp = '---\nrelated_to:\n  - "[[Stoicism]]"\n---\nBody';
    const cleared = removeRelationshipFromFrontmatter(soleProp, 'related_to', 'Stoicism', { resolve });
    expect(cleared).toBe('---\n---\nBody');
  });

  it('preserves cached entries on O(Δ) files change when an unrelated note is added', () => {
    const index = createRelationshipIndex();
    const texts = new Map<string, string>([
      ['Notes/Test.md', '---\nrelated_to:\n  - "[[Stoicism]]"\n---\nBody'],
      ['Philosophy/Stoicism.md', '# Stoicism'],
    ]);
    const first = index(texts, files);
    const firstEdgesRef = first.outgoing.get('Notes/Test.md');
    expect(firstEdgesRef?.length).toBe(1);

    // Add a brand-new unrelated file; unchanged note's edge array reference stays intact.
    const nextFiles = [...files, note('Notes/BrandNew.md')];
    const nextTexts = new Map(texts);
    nextTexts.set('Notes/BrandNew.md', '# Brand New');
    const second = index(nextTexts, nextFiles);
    expect(second.outgoing.get('Notes/Test.md')).toBe(firstEdgesRef);
  });
});

it('preserves previous snapshots when a batch removes, redirects and adds many links to the same target', () => {
  const files = [note('Hub.md'), note('New.md'), ...Array.from({ length: 250 }, (_, i) => note('Source ' + i + '.md'))];
  const texts = new Map(files.slice(2).map(({ path }) => [path, '---\nproject: "[[Hub]]"\n---\n']));
  const read = createRelationshipIndex();
  const empty = read(new Map(), files);
  const initial = read(texts, files);
  expect(empty.incoming.size).toBe(0);
  expect(initial.incoming.get('Hub.md')).toHaveLength(250);
  const next = new Map(texts);
  for (let i = 0; i < 50; i++) next.delete('Source ' + i + '.md');
  for (let i = 50; i < 200; i++) next.set('Source ' + i + '.md', '---\nproject: "[[New]]"\n---\n');
  next.set('Source 207.md', '---\nproject: "[[Hub]]"\nrelated_to: "[[Hub]]"\n---\n');
  const changed = read(next, files);
  expect(initial.incoming.get('Hub.md')).toHaveLength(250);
  expect(changed.incoming.get('Hub.md')).toHaveLength(51);
  expect(changed.incoming.get('New.md')).toHaveLength(150);
  expect(changed.incoming.get('Hub.md')?.filter((edge) => edge.sourcePath === 'Source 207.md').map((edge) => edge.field))
    .toEqual(['project', 'related_to']);
  expect(read(new Map(), files).incoming.size).toBe(0);
});
