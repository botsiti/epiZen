import { parseNote } from './frontmatter';
import { describe, expect, it } from 'vitest';
import type { VaultFile } from './api';
import {
  createHeadingIndex,
  detectSingleHeadingRename,
  extractHeadings,
  findHeadingMatch,
  formatHeadingWikilinkLabel,
  headingLinkKey,
  resolveHeadingWikilink,
  rewriteHeadingLinksInText,
  settledHeadingRenameEdits,
} from './headingLinks';
import { linkResolver } from './links';

const note = (path: string): VaultFile => ({ path, kind: 'note' });

describe('headingLinkKey', () => {
  it('ignores case, punctuation, emoji, and extra whitespace', () => {
    expect(headingLinkKey('🏛 On Anger!')).toBe('on anger');
    expect(headingLinkKey('on   anger')).toBe('on anger');
    expect(headingLinkKey('On Anger — Part 2?')).toBe('on anger part 2');
    expect(headingLinkKey('🏛  [[Stoicism|On Anger]]!')).toBe('on anger');
    expect(headingLinkKey('Сон и Отдых!')).toBe('сон и отдых');
  });
});

describe('extractHeadings', () => {
  it('extracts ATX headings with 1-based line numbers while skipping frontmatter and fenced code', () => {
    const text = [
      '---',
      'title: Meditations',
      '# not a heading in yaml',
      '---',
      '',
      '# Book I',
      'Some text.',
      '```md',
      '## Ignored inside backticks',
      '```',
      '~~~markdown',
      '### Ignored inside tildes',
      '~~~',
      '## 🏛 On Anger! ##',
      '### Practical Notes',
    ].join('\n');

    expect(extractHeadings(text)).toEqual([
      { text: 'Book I', level: 1, line: 6, key: 'book i' },
      { text: '🏛 On Anger!', level: 2, line: 14, key: 'on anger' },
      { text: 'Practical Notes', level: 3, line: 15, key: 'practical notes' },
    ]);
  });

  it('returns empty quickly when there are no hashes', () => {
    expect(extractHeadings('Plain prose without headings.')).toEqual([]);
  });
});

describe('createHeadingIndex', () => {
  it('updates incrementally and keeps map identity when prose edits do not change headings', () => {
    const readHeadings = createHeadingIndex();
    const t1 = new Map([
      ['Notes/A.md', '# Intro\nBody text'],
      ['Notes/B.md', '## Section One\nMore text'],
    ]);
    const h1 = readHeadings(t1);
    expect(h1.get('Notes/A.md')?.map((h) => h.text)).toEqual(['Intro']);
    expect(h1.get('Notes/B.md')?.map((h) => h.text)).toEqual(['Section One']);

    // Edit prose only -> exact same map reference!
    const t2 = new Map(t1).set('Notes/A.md', '# Intro\nUpdated prose on same line');
    const h2 = readHeadings(t2);
    expect(h2).toBe(h1);

    // Edit heading -> new map with updated heading for Notes/A.md and cached Notes/B.md
    const t3 = new Map(t2).set('Notes/A.md', '# Overview\nUpdated prose');
    const h3 = readHeadings(t3);
    expect(h3).not.toBe(h2);
    expect(h3.get('Notes/A.md')?.[0]?.text).toBe('Overview');
    expect(h3.get('Notes/B.md')).toBe(h1.get('Notes/B.md'));
  });
});

describe('resolveHeadingWikilink (Title-wins # rule)', () => {
  const files = [
    note('Philosophy/Meditations.md'),
    note('Programming/C# Notes.md'),
    note('Notes/Current.md'),
  ];
  const resolve = linkResolver(files);

  it('resolves entire target first so notes with # in title never break', () => {
    const res = resolveHeadingWikilink('C# Notes', resolve, 'Notes/Current.md');
    expect(res.file?.path).toBe('Programming/C# Notes.md');
    expect(res.target).toBe('C# Notes');
    expect(res.heading).toBeUndefined();
    expect(formatHeadingWikilinkLabel(res)).toBe('C# Notes');
  });

  it('splits right-to-left on # for heading links into notes whose title contains #', () => {
    const res = resolveHeadingWikilink('C# Notes#Generics', resolve, 'Notes/Current.md');
    expect(res.file?.path).toBe('Programming/C# Notes.md');
    expect(res.target).toBe('C# Notes');
    expect(res.heading).toBe('Generics');
    expect(res.headingKey).toBe('generics');
    expect(formatHeadingWikilinkLabel(res)).toBe('C# Notes › Generics');
  });

  it('resolves standard Note#Heading and path/Note#Heading|Label links', () => {
    const res = resolveHeadingWikilink('Philosophy/Meditations#on anger', resolve, 'Notes/Current.md');
    expect(res.file?.path).toBe('Philosophy/Meditations.md');
    expect(res.target).toBe('Philosophy/Meditations');
    expect(res.heading).toBe('on anger');
    expect(formatHeadingWikilinkLabel(res)).toBe('Meditations › on anger');
    expect(formatHeadingWikilinkLabel(res, 'Anger Essay')).toBe('Anger Essay');
  });

  it('resolves same-note [[#Heading]] links to fromPath', () => {
    const res = resolveHeadingWikilink('#Summary', resolve, 'Notes/Current.md');
    expect(res.isSameNote).toBe(true);
    expect(res.file?.path).toBe('Notes/Current.md');
    expect(res.heading).toBe('Summary');
    expect(formatHeadingWikilinkLabel(res)).toBe('Summary');
  });

  it('does not split on # when the left side does not resolve to an existing note', () => {
    const res = resolveHeadingWikilink('F# Primer', resolve, 'Notes/Current.md');
    expect(res.file).toBeUndefined();
    expect(res.target).toBe('F# Primer');
    expect(res.heading).toBeUndefined();
  });

  it('matches headings loosely across emoji and punctuation', () => {
    const headings = extractHeadings('## 🏛 On Anger!\n\n## Practice');
    expect(findHeadingMatch(headings, 'on anger')?.line).toBe(1);
    expect(findHeadingMatch(headings, 'PRACTICE')?.line).toBe(3);
    expect(findHeadingMatch(headings, 'missing')).toBeUndefined();
  });
});

describe('settled heading-rename rewrites', () => {
  const files = [
    note('Philosophy/Meditations.md'),
    note('Programming/C# Notes.md'),
    note('Journal/Reflection.md'),
  ];
  const resolve = linkResolver(files);

  it('detects an unambiguous single in-place heading rename only', () => {
    const before = extractHeadings('# Book I\n## 🏛 On Anger!\n## Practice');
    const renamedOne = extractHeadings('# Book I\n## On Composure\n## Practice');
    const detected = detectSingleHeadingRename(before, renamedOne);
    expect(detected?.oldHeading.text).toBe('🏛 On Anger!');
    expect(detected?.newHeading.text).toBe('On Composure');

    // Multiple headings changed -> rejected
    const renamedTwo = extractHeadings('# Book Two\n## On Composure\n## Practice');
    expect(detectSingleHeadingRename(before, renamedTwo)).toBeUndefined();

    // Heading added/removed -> rejected
    const addedOne = extractHeadings('# Book I\n## On Composure\n## Practice\n## Epilogue');
    expect(detectSingleHeadingRename(before, addedOne)).toBeUndefined();

    // Only punctuation/emoji changed (same loose key) -> no rewrite needed
    const punctuationOnly = extractHeadings('# Book I\n## On Anger\n## Practice');
    expect(detectSingleHeadingRename(before, punctuationOnly)).toBeUndefined();
  });

  it('rewrites incoming heading wikilinks while preserving aliases, paths, # titles, and code blocks', () => {
    const before = extractHeadings('## 🏛 On Anger!');
    const after = extractHeadings('## On Composure');
    const detected = detectSingleHeadingRename(before, after)!;

    const text = [
      'Read [[Meditations#on anger]] and [[Philosophy/Meditations#🏛 On Anger!|Marcus on anger]].',
      'Skip `[[Meditations#on anger]]`, \\[[Meditations#on anger]], and other [[Meditations#Practice]].',
    ].join('\n');

    const rewritten = rewriteHeadingLinksInText(
      text,
      'Journal/Reflection.md',
      'Philosophy/Meditations.md',
      detected.oldHeading,
      detected.newHeading,
      resolve,
    );

    expect(rewritten).toBe([
      'Read [[Meditations#On Composure]] and [[Philosophy/Meditations#On Composure|Marcus on anger]].',
      'Skip `[[Meditations#on anger]]`, \\[[Meditations#on anger]], and other [[Meditations#Practice]].',
    ].join('\n'));
  });

  it('rewrites heading links on notes whose title contains # and emits minimal NoteEdit[]', () => {
    const before = extractHeadings('# Intro\n## Generics');
    const after = extractHeadings('# Intro\n## Type Parameters');

    const edits = settledHeadingRenameEdits(
      [
        { path: 'Journal/Reflection.md', text: 'See [[C# Notes#Generics|Gen]] and [[C# Notes]].' },
        { path: 'Philosophy/Meditations.md', text: 'Unrelated note.' },
      ],
      files,
      'Programming/C# Notes.md',
      before,
      after,
    );

    expect(edits).toEqual([
      {
        path: 'Journal/Reflection.md',
        expected: 'See [[C# Notes#Generics|Gen]] and [[C# Notes]].',
        text: 'See [[C# Notes#Type Parameters|Gen]] and [[C# Notes]].',
      },
    ]);
  });
});

describe('headingLinks hardening (BOM, CommonMark fences, comments, YAML quoting, proximity)', () => {
  const files = [
    note('Philosophy/Meditations.md'),
    note('Journal/Reflection.md'),
  ];
  const resolve = linkResolver(files);

  it('skips UTF-8 BOM frontmatter, inline triple-backtick lines, and multiline HTML comments', () => {
    const doc = [
      '\uFEFF---',
      '# YAML comment should not be a heading',
      'title: Meditations',
      '---',
      '```inline``` on its own line',
      '<!--',
      '## Hidden In Comment',
      '-->',
      '## Real Heading',
      '```ts',
      '## Inside Fence',
      '```',
      '### After Fence',
    ].join('\n');

    expect(extractHeadings(doc).map((h) => `${h.level}:${h.text}`)).toEqual([
      '2:Real Heading',
      '3:After Fence',
    ]);
  });

  it('does not rewrite links inside YAML # comments or Obsidian %% comments', () => {
    const before = extractHeadings('## Draft');
    const after = extractHeadings('## Final');
    const detected = detectSingleHeadingRename(before, after)!;

    const text = [
      '---',
      '# former link: [[Meditations#Draft]]',
      'related_to:',
      '  - "[[Meditations#Draft]]"',
      '---',
      '%% hidden [[Meditations#Draft]] %%',
      'Visible [[Meditations#Draft]].',
    ].join('\n');

    const rewritten = rewriteHeadingLinksInText(
      text,
      'Journal/Reflection.md',
      'Philosophy/Meditations.md',
      detected.oldHeading,
      detected.newHeading,
      resolve,
    );

    expect(rewritten).toContain('# former link: [[Meditations#Draft]]');
    expect(rewritten).toContain('  - "[[Meditations#Final]]"');
    expect(rewritten).toContain('%% hidden [[Meditations#Draft]] %%');
    expect(rewritten).toContain('Visible [[Meditations#Final]].');
  });

  it('escapes YAML quotes/backslashes inside quoted frontmatter scalars and refuses | [ ] headings', () => {
    const before = extractHeadings('## Draft');
    const afterQuotes = extractHeadings('## The "Final" Plan');
    const detectedQuotes = detectSingleHeadingRename(before, afterQuotes)!;

    const yamlDoc = [
      '---',
      'related_to:',
      '  - "[[Meditations#Draft]]"',
      '---',
      'Body [[Meditations#Draft|Alias]]',
    ].join('\n');

    const rewritten = rewriteHeadingLinksInText(
      yamlDoc,
      'Journal/Reflection.md',
      'Philosophy/Meditations.md',
      detectedQuotes.oldHeading,
      detectedQuotes.newHeading,
      resolve,
    );
    expect(rewritten).toContain('  - "[[Meditations#The \\"Final\\" Plan]]"');
    expect(rewritten).toContain('Body [[Meditations#The "Final" Plan|Alias]]');
    const parsed = parseNote(rewritten);
    expect(parsed.error).toBeUndefined();
    expect(parsed.properties.related_to).toEqual(['[[Meditations#The "Final" Plan]]']);

    // Unsafe wikilink syntax chars (`|`, `[`, `]`) must refuse auto-rewrite cleanly.
    const afterPipe = extractHeadings('## A | B');
    const detectedPipe = detectSingleHeadingRename(before, afterPipe)!;
    expect(
      rewriteHeadingLinksInText(yamlDoc, 'Journal/Reflection.md', 'Philosophy/Meditations.md', detectedPipe.oldHeading, detectedPipe.newHeading, resolve),
    ).toBe(yamlDoc);

    const afterBracket = extractHeadings('## Step [1]');
    const detectedBracket = detectSingleHeadingRename(before, afterBracket)!;
    expect(
      rewriteHeadingLinksInText(yamlDoc, 'Journal/Reflection.md', 'Philosophy/Meditations.md', detectedBracket.oldHeading, detectedBracket.newHeading, resolve),
    ).toBe(yamlDoc);
  });

  it('rewrites same-note [[#Old]] links and rejects delete+distant-add false renames', () => {
    const before = extractHeadings('# Guide\n## Setup');
    const after = extractHeadings('# Guide\n## Installation');
    const detected = detectSingleHeadingRename(before, after)!;

    const selfDoc = '# Guide\nSee [[#Setup]] and [[Meditations#Setup]].\n## Installation\n';
    const rewrittenSelf = rewriteHeadingLinksInText(
      selfDoc,
      'Philosophy/Meditations.md',
      'Philosophy/Meditations.md',
      detected.oldHeading,
      detected.newHeading,
      resolve,
    );
    expect(rewrittenSelf).toBe('# Guide\nSee [[#Installation]] and [[Meditations#Installation]].\n## Installation\n');

    // Deleting a heading at line 5 and adding a new heading at line 100 must NOT trigger rename.
    const beforeDistant = extractHeadings('# Title\n\n\n\n## Appendix');
    const afterDistant = extractHeadings('# Title\n' + '\n'.repeat(98) + '## Credits');
    expect(detectSingleHeadingRename(beforeDistant, afterDistant)).toBeUndefined();

    // Changing heading level (## Old -> ### New) is not treated as an unambiguous in-place rename.
    const afterLevelChange = extractHeadings('# Guide\n### Installation');
    expect(detectSingleHeadingRename(before, afterLevelChange)).toBeUndefined();

    // Two sequential renames in one session both detect cleanly when `before` advances to `after`.
    const step2 = extractHeadings('# Guide\n## Quick Start');
    const detected2 = detectSingleHeadingRename(after, step2);
    expect(detected2?.oldHeading.text).toBe('Installation');
    expect(detected2?.newHeading.text).toBe('Quick Start');
  });
});

it('tracks comment boundaries, escaped markers and long fences without losing source line positions', () => {
  const text = [
    '\uFEFF---', 'title: Sample', '---',
    '# First <!-- hidden -->heading',
    'Opening prose %%', '## Hidden', '%%## Resumed',
    '#### Escaped \\%% marker',
    '<!--', '# Still hidden', '-->### Visible',
    '````ts', '```', '## Not a heading', '`````',
    '## Final %%private%%title ^anchor',
  ].join('\r\n');
  expect(extractHeadings(text).map(({ line, text, level }) => [line, text, level])).toEqual([
    [4, 'First heading', 1], [7, 'Resumed', 2], [8, 'Escaped \\%% marker', 4],
    [11, 'Visible', 3], [16, 'Final title', 2],
  ]);
});
