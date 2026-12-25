import { describe, expect, it } from 'vitest';
import type { VaultFile } from './api';
import { findWikilinks, linkResolver } from './links';
import { renameLinks } from './rename';
import { extractHeadings, rewriteHeadingLinksInText } from './headingLinks';
import {
  formatWikilink,
  isInsideTableRow,
  isSafeWikilinkLabel,
  parseWikilinkDestination,
  splitWikilinkAlias,
} from './wikilinkSyntax';

const files: VaultFile[] = [
  { path: 'ADHD.md', kind: 'note' },
  { path: 'C# Notes.md', kind: 'note' },
  { path: 'Rating/music/00. Music 2026.base', kind: 'base' },
  { path: 'Rating/music/_attachments/cover.svg', kind: 'image' },
];
const resolve = linkResolver(files);

describe('unified wikilinkSyntax parser and table pipe escaping', () => {
  it('parses normal and GFM table-escaped alias separators using backslash parity', () => {
    expect(splitWikilinkAlias('ADHD#Intro|My Label')).toMatchObject({
      rawDestination: 'ADHD#Intro',
      escapedPipe: false,
      sepFrom: 10,
      sepTo: 11,
      alias: 'My Label',
    });
    expect(splitWikilinkAlias('ADHD#Intro\\|Table Label')).toMatchObject({
      rawDestination: 'ADHD#Intro',
      escapedPipe: true,
      sepFrom: 10,
      sepTo: 12,
      alias: 'Table Label',
    });
    // Even backslashes: backslash escapes itself, pipe is unescaped
    expect(splitWikilinkAlias('Note\\\\|Label')).toMatchObject({
      rawDestination: 'Note\\\\',
      escapedPipe: false,
      alias: 'Label',
    });
    // Empty alias keeps hasAliasSeparator=true and alias=undefined
    expect(splitWikilinkAlias('ADHD|')).toMatchObject({
      rawDestination: 'ADHD',
      hasAliasSeparator: true,
      alias: undefined,
    });
  });

  it('parses every Obsidian wikilink form while preserving C# Notes, .base#view, and image sizes', () => {
    expect(parseWikilinkDestination('ADHD', resolve, 'Other.md')).toMatchObject({
      file: files[0],
      target: 'ADHD',
      fragmentKind: 'none',
    });
    expect(parseWikilinkDestination('ADHD#Refocused', resolve, 'Other.md')).toMatchObject({
      file: files[0],
      target: 'ADHD',
      fragmentKind: 'heading',
      fragmentDelimiter: '#',
      heading: 'Refocused',
    });
    expect(parseWikilinkDestination('#Local', resolve, 'ADHD.md')).toMatchObject({
      file: files[0],
      target: '',
      fragmentKind: 'heading',
      heading: 'Local',
      isSameNote: true,
    });
    expect(parseWikilinkDestination('ADHD#^abc123', resolve, 'Other.md')).toMatchObject({
      file: files[0],
      target: 'ADHD',
      fragmentKind: 'block',
      fragmentDelimiter: '#^',
      blockId: 'abc123',
    });
    expect(parseWikilinkDestination('ADHD^abc123', resolve, 'Other.md')).toMatchObject({
      file: files[0],
      target: 'ADHD',
      fragmentKind: 'block',
      fragmentDelimiter: '^',
      blockId: 'abc123',
    });
    expect(parseWikilinkDestination('#^abc123', resolve, 'ADHD.md')).toMatchObject({
      file: files[0],
      target: '',
      fragmentKind: 'block',
      fragmentDelimiter: '#^',
      blockId: 'abc123',
      isSameNote: true,
    });
    // Whole-title precedence for C# Notes
    expect(parseWikilinkDestination('C# Notes', resolve, 'Other.md')).toMatchObject({
      file: files[1],
      target: 'C# Notes',
      fragmentKind: 'none',
    });
    expect(parseWikilinkDestination('C# Notes#Generics', resolve, 'Other.md')).toMatchObject({
      file: files[1],
      target: 'C# Notes',
      fragmentKind: 'heading',
      heading: 'Generics',
    });
    // .base#view preserved
    expect(parseWikilinkDestination('00. Music 2026.base#Table', resolve, 'Other.md')).toMatchObject({
      file: files[2],
      target: '00. Music 2026.base',
      fragmentKind: 'heading',
      heading: 'Table',
    });
    // Image embed with width preserved via findWikilinks
    expect(findWikilinks('![[cover.svg|240]]')[0]).toMatchObject({
      embed: true,
      target: 'cover.svg',
      alias: '240',
    });
  });

  it('preserves table-escaped aliases and block IDs across note renames and settled heading rewrites', () => {
    const table = '| Topic | Ref |\n| --- | --- |\n| Focus | [[ADHD#Old Heading\\|Custom]] and [[ADHD#^blk123\\|Block]] |\n';
    expect(isInsideTableRow(table, table.indexOf('[[ADHD'))).toBe(true);

    // Note rename preserves `\|Custom`, `#Old Heading`, `#^blk123`, and `\|Block`!
    const renamed = renameLinks(table, 'Other.md', 'ADHD.md', 'Focus Notes.md', files);
    expect(renamed).toBe(
      '| Topic | Ref |\n| --- | --- |\n| Focus | [[Focus Notes#Old Heading\\|Custom]] and [[Focus Notes#^blk123\\|Block]] |\n',
    );

    // Heading rename preserves `\|Custom` and never touches `#^blk123`!
    const oldH = extractHeadings('## Old Heading\n')[0]!;
    const newH = extractHeadings('## New Heading\n')[0]!;
    const rewritten = rewriteHeadingLinksInText(table, 'Other.md', 'ADHD.md', oldH, newH, resolve);
    expect(rewritten).toBe(
      '| Topic | Ref |\n| --- | --- |\n| Focus | [[ADHD#New Heading\\|Custom]] and [[ADHD#^blk123\\|Block]] |\n',
    );

    // Formatting escapes pipe inside tables and rejects unsafe labels
    expect(formatWikilink({ target: 'ADHD', fragmentDelimiter: '#^', fragment: 'blk123', alias: 'Tip', inTable: true })).toBe(
      '[[ADHD#^blk123\\|Tip]]',
    );
    expect(isSafeWikilinkLabel('Clean label')).toBe(true);
    expect(isSafeWikilinkLabel('Bad|Pipe')).toBe(false);
    expect(isSafeWikilinkLabel('Bad]Bracket')).toBe(false);
  });
});
