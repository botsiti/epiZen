import { describe, expect, it } from 'vitest';
import type { VaultFile } from './api';
import { buildLinkIndex, plainLine } from './linkIndex';

it('indexes generated relative and root Markdown links alongside wikilinks', () => {
  const files = ['Folder/Source.md', 'Target with spaces.md', 'Folder/Sibling.md', 'Sibling.md'].map((path) => ({ path, kind: 'note' as const }));
  const text = '[Plan](../Target%20with%20spaces.md)\n[[./Sibling]]\n[Root](/Sibling.md)\n`[Code](../Target%20with%20spaces.md)`';
  const index = buildLinkIndex([{ path: 'Folder/Source.md', text }], files);
  expect(index.outgoing.get('Folder/Source.md')).toEqual(['Target with spaces.md', 'Folder/Sibling.md', 'Sibling.md']);
  expect(index.backlinks.get('Target with spaces.md')).toEqual([{ from: 'Folder/Source.md', context: 'Plan' }]);
});

const files: VaultFile[] = [
  { path: 'Calendar/2026/days 2026/10.08.2026.md', kind: 'note' },
  { path: 'Calendar/2026/months 2026/08.26 RPG.md', kind: 'note' },
  { path: 'Rating/music/Glasshouse Weather.md', kind: 'note' },
  { path: 'Rating/music/_attachments/glasshouse-weather.svg', kind: 'image' },
];

// Lines from demo-vault/.
const notes = [
  {
    path: 'Calendar/2026/days 2026/10.08.2026.md',
    text: '### Tasks\n- [x] #daily/dog — long walk [minutes::64]\n\n**Listened:** [[Glasshouse Weather]]\n',
  },
  {
    path: 'Calendar/2026/months 2026/08.26 RPG.md',
    text: '### Listened\n- [[Glasshouse Weather]] — Mira Okonkwo (88)\n- [[Glasshouse Weather|again]]\n\n```dataview\ntable mood from "[[Glasshouse Weather]]"\n```\nSee `[[08.26 RPG]]` and [[Missing note]].\n',
  },
  {
    path: 'Rating/music/Glasshouse Weather.md',
    text: '[[00. Music 2026 MOC|music 2026]]\n\n![[glasshouse-weather.svg|240]]\n\nListened on [[10.08.2026]].\n',
  },
];

describe('plainLine', () => {
  it('reads a line from a note the way it renders', () => {
    expect(plainLine('> [[13.08.2026|← Yesterday]] | [[2026-W33 - 10.08.26|Week]] | **[[08.26 RPG|08.26]]**')).toBe(
      '← Yesterday | Week | 08.26',
    );
    expect(plainLine('- [x] #daily/sport — gym: upper body [minutes::61]')).toBe('#daily/sport — gym: upper body [minutes::61]');
    expect(plainLine('### Listened')).toBe('Listened');
  });
});

describe('buildLinkIndex', () => {
  const index = buildLinkIndex(notes, files);

  it('lists who links to a note, once each, with the line that does', () => {
    expect(index.backlinks.get('Rating/music/Glasshouse Weather.md')).toEqual([
      { from: 'Calendar/2026/days 2026/10.08.2026.md', context: 'Listened: Glasshouse Weather' },
      { from: 'Calendar/2026/months 2026/08.26 RPG.md', context: 'Glasshouse Weather — Mira Okonkwo (88)' },
    ]);
    expect(index.backlinks.get('Calendar/2026/days 2026/10.08.2026.md')).toEqual([
      { from: 'Rating/music/Glasshouse Weather.md', context: 'Listened on 10.08.2026.' },
    ]);
  });

  it('leaves out code, images, missing notes and links to itself', () => {
    expect(index.outgoing.get('Calendar/2026/months 2026/08.26 RPG.md')).toEqual(['Rating/music/Glasshouse Weather.md']);
    expect(index.outgoing.get('Rating/music/Glasshouse Weather.md')).toEqual(['Calendar/2026/days 2026/10.08.2026.md']);
    expect(index.backlinks.has('Calendar/2026/months 2026/08.26 RPG.md')).toBe(false);
  });
});

it('can skip graph-only metadata while preserving note links and backlink context', () => {
  const plain = buildLinkIndex(notes, files, false), full = buildLinkIndex(notes, files);
  expect(plain.outgoing).toEqual(full.outgoing);
  expect(plain.backlinks).toEqual(full.backlinks);
  expect(plain.graphReferences.size).toBe(0);
});

describe('block-link backlinks', () => {
  it('indexes file-level backlinks for [[Note#^id]] and [[Note^id]] even when the block ID does not exist yet', () => {
    const files = [
      { path: 'ADHD.md', kind: 'note' as const },
      { path: 'Rating/music/(No Pussyfooting).md', kind: 'note' as const },
      { path: 'Daily.md', kind: 'note' as const },
    ];
    const texts = new Map([
      ['ADHD.md', 'Self link [[#^local1]]\n\nParagraph ^local1\n'],
      ['Rating/music/(No Pussyfooting).md', 'Check [[ADHD#^missing99]]'],
      ['Daily.md', 'Also [[ADHD^local1|Habit tip]]'],
    ]);
    const index = buildLinkIndex([...texts].map(([path, text]) => ({ path, text })), files);
    const backlinks = (index.backlinks.get('ADHD.md') ?? []).map((b) => b.from).sort();
    expect(backlinks).toEqual(['Daily.md', 'Rating/music/(No Pussyfooting).md']);
  });
});
