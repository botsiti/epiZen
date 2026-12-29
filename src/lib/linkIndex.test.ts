import { describe, expect, it } from 'vitest';
import type { VaultFile } from './api';
import { indexSearchFiles, searchFiles } from './fileSearch';
import { buildLinkIndex, createLinkIndex, extractSearchFacts, plainLine } from './linkIndex';
import { linkSpans } from './linkSpans';

it('ignores highlight attributes in graph and search tags while keeping genuine tags', () => {
  const text = '<span style="background:#ADCCFFA6">Tags:</span> #anxiety #psychology #cafe';
  const file = { path: 'Example.md', kind: 'note' as const };
  expect(extractSearchFacts(text).tags).toEqual(['anxiety', 'psychology', 'cafe']);
  expect(plainLine(text)).toBe('Tags: #anxiety #psychology #cafe');
  expect(buildLinkIndex([{ path: file.path, text }], [file]).graphReferences.get(file.path)?.tags)
    .toEqual(['anxiety', 'psychology', 'cafe']);
});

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

describe('linear linkSpans scanner & 10k-note link/search performance', () => {
  it('masks fences, indented code, inline code, HTML/Obsidian/YAML comments, autolinks, and Markdown links linearly', () => {
    const sample = [
      '\uFEFF---',
      '# yaml comment [[Blocked]]',
      'title: "Keep #not-comment [[Ok]]" # trailing [[Blocked]]',
      '---',
      'Inline ``code `[[No]]` #fake`` and `single` plus ![img](<../dir/a b.md> "title")',
      'Nested [Label [[Inner]]](https://example.com/#frag "t") and <https://example.org/#auto>',
      '',
      '    indented [[No]] #indented',
      '',
      '~~~ts',
      'const x = "[[Fenced]] #fenced";',
      '~~~',
      '<!-- multi',
      '[[HtmlComment]] #html --> visible #real/tag',
      '%% obsidian',
      '[[ObsComment]] #obs %% tail #second',
      '',
      '[ref]: ../Ref.md "keep"',
      '[^fn]: footnote text should not be a url',
    ].join('\n');

    const spans = linkSpans(sample);
    const urls = spans.urls.map(({ from, to }) => sample.slice(from, to));
    expect(urls).toEqual([
      '<../dir/a b.md>',
      'https://example.com/#frag',
      'https://example.org/#auto',
      '../Ref.md',
    ]);
    expect(spans.wikiBlocked.map(({ from, to }) => sample.slice(from, to))).toEqual([
      '![img](<../dir/a b.md> "title")',
      '[Label [[Inner]]](https://example.com/#frag "t")',
    ]);

    const facts = extractSearchFacts(sample);
    expect(facts.tags).toEqual(['real/tag', 'second']);
  });

  it('handles adversarial unmatched brackets in strict O(N) time', () => {
    const nasty = '['.repeat(40_000) + ' [ok](Target.md)';
    const t0 = performance.now();
    const spans = linkSpans(nasty);
    const ms = performance.now() - t0;
    expect(spans.urls.map(({ from, to }) => nasty.slice(from, to))).toEqual(['Target.md']);
    expect(ms).toBeLessThan(50);
  });

  it('builds 10,000-note link index in < 60ms and cold tag: search in < 40ms', () => {
    const N = 10_000;
    const scaleFiles: VaultFile[] = [];
    const scaleTexts = new Map<string, string>();
    for (let i = 0; i < N; i += 1) {
      const path = `Notes/F${i % 40}/Note ${i}.md`;
      scaleFiles.push({ path, kind: 'note', modified: 1_700_000_000_000 + i, created: 1_700_000_000_000 + i });
      const next = (i + 1) % N;
      const body = i % 5 === 0
        ? `---\ntags: [work/p${i % 10}]\n---\n# Note ${i}\nSee [[Note ${next}]] and [Doc](../Ref.md) \`#ignored\`\n#work/inline\n`
        : `---\ntags: [work]\n---\n# Note ${i}\nSee [[Note ${next}]] in body.\n`;
      scaleTexts.set(path, body);
    }

    // Warm JIT with a small slice so CI timings reflect steady-state execution.
    const warmFiles = scaleFiles.slice(0, 200);
    const warmTexts = new Map(warmFiles.map((f) => [f.path, scaleTexts.get(f.path)!]));
    createLinkIndex()(warmTexts, warmFiles, true);
    searchFiles(indexSearchFiles(warmFiles, warmTexts, new Map()), { query: 'tag:#work', matchCase: false, sort: 'name-asc' }, []);

    let linksMs = Number.POSITIVE_INFINITY;
    let links = createLinkIndex()(scaleTexts, scaleFiles, true);
    for (let run = 0; run < 2; run += 1) {
      const linkIdx = createLinkIndex();
      const tLinks0 = performance.now();
      links = linkIdx(scaleTexts, scaleFiles, true);
      linksMs = Math.min(linksMs, performance.now() - tLinks0);
    }

    let tagSearchMs = Number.POSITIVE_INFINITY;
    let res = searchFiles(indexSearchFiles(scaleFiles, scaleTexts, new Map()), { query: 'tag:#work', matchCase: false, sort: 'name-asc' }, []);
    for (let run = 0; run < 2; run += 1) {
      const indexed = indexSearchFiles(scaleFiles, scaleTexts, new Map());
      const tSearch0 = performance.now();
      res = searchFiles(indexed, { query: 'tag:#work', matchCase: false, sort: 'name-asc' }, []);
      tagSearchMs = Math.min(tagSearchMs, performance.now() - tSearch0);
    }

    expect(links.outgoing.size).toBe(N);
    expect(res.matches.length).toBe(N);
    expect(linksMs).toBeLessThan(process.env.CI ? 180 : 60);
    expect(tagSearchMs).toBeLessThan(process.env.CI ? 120 : 40);
  });
});
