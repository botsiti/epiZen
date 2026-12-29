import { describe, expect, it } from 'vitest';
import type { VaultFile } from './api';
import { findWikilinks, markdownLinkTarget, noteTitle, resolveLink, linkResolver, sharedLinkResolver } from './links';

const note = (path: string): VaultFile => ({ path, kind: 'note' });
const image = (path: string): VaultFile => ({ path, kind: 'image' });

describe('findWikilinks', () => {
  it('reads targets, headings, aliases and embeds', () => {
    const text = 'See [[13.08.2026|← Yesterday]], [[Plan#Next]] and ![[cover.svg|240]].';
    expect(findWikilinks(text).map(({ target, heading, alias, embed }) => ({ target, heading, alias, embed }))).toEqual([
      { target: '13.08.2026', heading: undefined, alias: '← Yesterday', embed: false },
      { target: 'Plan', heading: 'Next', alias: undefined, embed: false },
      { target: 'cover.svg', heading: undefined, alias: '240', embed: true },
    ]);
  });
});

describe('resolveLink', () => {
  const files = [
    note('Calendar/2026/days 2026/14.08.2026.md'),
    note('Rating/music/Salt & Graphite.md'),
    note('Inbox/Plan.md'),
    note('Projects/Plan.md'),
    note('Projects/Deep/Plan.md'),
    image('Rating/music/_attachments/salt-and-graphite.svg'),
  ];

  it('finds a note by name anywhere in the vault, ignoring case', () => {
    expect(resolveLink('14.08.2026', files)?.path).toBe('Calendar/2026/days 2026/14.08.2026.md');
    expect(resolveLink('salt & graphite', files)?.path).toBe('Rating/music/Salt & Graphite.md');
  });

  it('finds attachments by file name', () => {
    expect(resolveLink('salt-and-graphite.svg', files)?.kind).toBe('image');
  });

  it('prefers the linking note’s folder, then the shortest path', () => {
    expect(resolveLink('Plan', files, 'Projects/Deep/Index.md')?.path).toBe('Projects/Deep/Plan.md');
    expect(resolveLink('Plan', files, 'Rating/x.md')?.path).toBe('Inbox/Plan.md');
  });

  it('follows links that spell out a path', () => {
    expect(resolveLink('Projects/Plan', files)?.path).toBe('Projects/Plan.md');
  });

  it('prefers an explicit vault path to a same-folder suffix match', () => {
    const paths = [note('Notes/New.md'), note('Archive/Notes/New.md')];
    expect(resolveLink('Notes/New', paths, 'Archive/Notes/Index.md')?.path).toBe('Notes/New.md');
  });

  it('matches names whatever their Unicode normalization', () => {
    const decomposed = [note('Notes/Йога.md'.normalize('NFD'))];
    expect(resolveLink('Йога'.normalize('NFC'), decomposed)).toBeDefined();
  });

  it('returns nothing for a note that does not exist', () => {
    expect(resolveLink('31.07.2026', files)).toBeUndefined();
  });
});

describe('noteTitle', () => {
  it('is the file name without .md', () => {
    expect(noteTitle('Calendar/2026/weeks/2026-W33 - 10.08.26.md')).toBe('2026-W33 - 10.08.26');
  });
});

it('indexed links preserve direct resolution for paths, duplicate names, attachments and Unicode', () => {
  const files = ['Notes/Plan.md', 'Archive/Notes/Plan.md', 'Projects/Plan.md', 'Notes/Йога.md'.normalize('NFD'), 'Media/voice.mp3', 'Media/Cover.png', 'Tasks.base', 'Notes/README'].map(note);
  const resolve = linkResolver(files);
  for (const from of ['Notes/Index.md', 'Archive/Notes/Index.md', 'Projects/Index.md', files[3]!.path]) {
    for (const target of ['', 'Plan', 'Notes/Plan', 'Archive/Notes/Plan.md', 'ЙОГА', 'notes/йога', 'voice.mp3', 'Media/voice.mp3', 'Cover.png', 'Tasks.base', 'README', 'missing']) {
      expect(resolve(target, from), `${target} from ${from}`).toBe(resolveLink(target, files, from));
    }
  }
});

describe('general attachment resolution outside KNOWN_EXTENSION', () => {
  it('resolves PDF and office attachments by full path, folder suffix, relative path, and filename', () => {
    const files: VaultFile[] = [
      { path: 'Calendar/2026/days/2026-12-17.md', kind: 'note' },
      { path: 'Calendar/2026/days/_attachments/2026-12-17-1725-field-notes.pdf', kind: 'attachment' },
      { path: 'Calendar/2026/days/_attachments/2026-12-17-1725-budget.xlsx', kind: 'attachment' },
    ];
    const resolve = linkResolver(files);
    expect(resolve('Calendar/2026/days/_attachments/2026-12-17-1725-field-notes.pdf', 'Calendar/2026/days/2026-12-17.md')?.path)
      .toBe('Calendar/2026/days/_attachments/2026-12-17-1725-field-notes.pdf');
    expect(resolve('_attachments/2026-12-17-1725-field-notes.pdf', 'Calendar/2026/days/2026-12-17.md')?.path)
      .toBe('Calendar/2026/days/_attachments/2026-12-17-1725-field-notes.pdf');
    expect(resolve('./_attachments/2026-12-17-1725-budget.xlsx', 'Calendar/2026/days/2026-12-17.md')?.path)
      .toBe('Calendar/2026/days/_attachments/2026-12-17-1725-budget.xlsx');
    expect(resolve('2026-12-17-1725-budget.xlsx', 'Calendar/2026/days/2026-12-17.md')?.path)
      .toBe('Calendar/2026/days/_attachments/2026-12-17-1725-budget.xlsx');
    expect(resolveLink('_attachments/2026-12-17-1725-field-notes.pdf', files, 'Calendar/2026/days/2026-12-17.md')?.path)
      .toBe('Calendar/2026/days/_attachments/2026-12-17-1725-field-notes.pdf');
  });

  it('normalizes NFD/NFC self-links and handles raw or encoded %, ?, # in markdownLinkTarget', () => {
    const nfd = 'Notes/Cafe\u0301.md';
    const nfc = 'Notes/Caf\u00e9.md';
    const resolve = linkResolver([{ path: nfd, kind: 'note' }]);
    expect(resolve('', nfc)?.path).toBe(nfd);

    expect(markdownLinkTarget('100%25%20Focus.md', 'Index.md')).toBe('/100% Focus.md');
    expect(markdownLinkTarget('100% Focus.md', 'Index.md')).toBe('/100% Focus.md');
    expect(markdownLinkTarget('C# Notes.md', 'Index.md')).toBe('/C# Notes.md');
    expect(markdownLinkTarget('C# Notes.md#Section', 'Index.md')).toBe('/C# Notes.md');
    expect(markdownLinkTarget('Why?.md', 'Index.md')).toBe('/Why?.md');
    expect(markdownLinkTarget('Guide.md#Heading', 'Index.md')).toBe('/Guide.md');
  });
});

it('shares resolution within an immutable listing and releases stale names on refresh or vault change', () => {
  const initial = [note('Project/Source.md'), note('Archive/Plan.md')];
  const shared = sharedLinkResolver(initial);
  expect(sharedLinkResolver(initial)).toBe(shared);
  expect(shared('Plan', 'Project/Source.md')).toBe(initial[1]);
  const refreshed = [...initial, note('Project/Plan.md')];
  expect(sharedLinkResolver(refreshed)('Plan', 'Project/Source.md')).toBe(refreshed[2]);
  expect(sharedLinkResolver([note('Project/Source.md')])('Plan', 'Project/Source.md')).toBeUndefined();
  expect(shared('Plan', 'Project/Source.md')).toBe(initial[1]);
});
