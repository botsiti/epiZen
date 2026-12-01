import { describe, expect, it } from 'vitest';
import type { VaultFile } from './api';
import { graphKey } from './graph';
import { buildVaultGraph, filterGraph } from './graphData';
import { DEFAULT_GRAPH_OPTIONS } from './graphOptions';
import { compileGraphQuery } from './graphQueries';
import { buildLinkIndex } from './linkIndex';

const source = `---
tags: [Work/Studio, art]
status: Draft
duration: 42
my property: cobalt
optional:
empty: ""
---
# Planning
Call Maya after rehearsal
- [ ] Buy brushes
  in the art store
- [x] Finish drawing
# Follow-up
Send email #Client/West
[[B|Studio]] ![[clip.mp3]] [Floor plan](../media/site%20map.pdf) [[Missing#Door]] [[./Room]]
\`[[literal]] #fake\`
%%[[Comment]] #hidden%%
\`\`\`js
[[Ignored]] #ignore
- [ ] phantom
\`\`\`
`;
const texts = new Map([['Notes/A.md', source], ['Notes/B.md', '[[A]] [[../C]] [[Missing]] #work/studio'], ['C.md', '[[Notes/A]]'], ['Loose.md', 'Someone said "hello".']]);
const files: VaultFile[] = [
  ...Array.from(texts.keys(), (path, i) => ({ path, kind: 'note' as const, created: [20, 10, 25, 12][i] })),
  { path: 'media/clip.mp3', kind: 'attachment' }, { path: 'media/site map.pdf', kind: 'attachment' }, { path: 'Board.base', kind: 'base' },
];
const index = buildLinkIndex([...texts].map(([path, text]) => ({ path, text })), files);
const graph = buildVaultGraph(files, texts, index);
const all = { ...DEFAULT_GRAPH_OPTIONS, tags: true, existingOnly: false, attachments: true };
const ids = (view: typeof graph) => view.nodes.map((node) => node.id).sort();

describe('vault graph', () => {
  it('indexes files, embeds, tags and explicit missing targets, skipping literal Markdown', () => {
    expect(ids(graph)).toEqual([
      ...files.map((f) => f.path), '/missing/missing.md', '/missing/notes/room.md', '/tag/art', '/tag/client/west', '/tag/work/studio',
    ].sort());
    expect(graph.nodes.find((n) => n.id === '/missing/missing.md')).toMatchObject({ kind: 'missing', path: 'Missing.md', created: 10 });
    expect(graph.nodes.find((n) => n.id === '/tag/work/studio')).toMatchObject({ kind: 'tag', created: 10 });
    expect(graph.nodes.find((n) => n.id === 'media/clip.mp3')?.created).toBeUndefined();
    expect(graph.nodes.find((n) => n.id === 'Board.base')?.kind).toBe('attachment');
    expect(graph.links).toContainEqual({ source: 'Notes/A.md', target: 'Notes/B.md', reverse: true });
    expect(graph.neighbours.get('media/site map.pdf')).toEqual(new Set(['Notes/A.md']));
    expect(index.outgoing.get('Notes/A.md')).toEqual(['Notes/B.md']);
  });

  it('combines switches, first matching color group, scoped exclusions and visible orphans', () => {
    expect(ids(filterGraph(graph, DEFAULT_GRAPH_OPTIONS))).toEqual([...texts.keys()].sort());
    const groups = [{ id: '1', query: 'tag:#work', color: '#225588' }, { id: '2', query: 'file:A', color: '#ffaa11' }];
    const view = filterGraph(graph, { ...all, excludedPaths: ['**/*.pdf', 'Media/clip.mp3', 'C.md'], query: '-tag:art', groups });
    expect(ids(view)).toEqual(['Notes/B.md', 'Loose.md', 'Board.base', '/missing/missing.md', '/tag/work/studio'].sort());
    expect(view.nodes.find((n) => n.id === 'Notes/B.md')?.color).toBe('#225588');
    expect(view.groups.reduce((sum, g) => sum + g.count, 0)).toBe(view.nodes.length);
    expect(ids(filterGraph(graph, { ...all, orphans: false }))).not.toContain('Loose.md');
    expect(filterGraph(graph, { ...all, excludedPaths: ['Notes/'] }).nodes.some((n) => n.kind === 'tag' || n.kind === 'missing')).toBe(false);
    expect(graphKey(filterGraph(graph, { ...all, groups }))).not.toEqual(graphKey(filterGraph(graph, all)));
  });

  it('preserves directional reach and suppresses peer links independently in the local graph', () => {
    const options = { ...DEFAULT_GRAPH_OPTIONS, depth: 1, incoming: false, neighborLinks: false };
    const outgoing = filterGraph(graph, options, 'Notes/A.md');
    expect(ids(outgoing)).toEqual(['Notes/A.md', 'Notes/B.md']);
    expect(outgoing.links).toEqual([{ source: 'Notes/A.md', target: 'Notes/B.md', reverse: undefined }]);
    const incoming = filterGraph(graph, { ...options, incoming: true, outgoing: false }, 'Notes/A.md');
    expect(ids(incoming)).toEqual(['C.md', 'Notes/A.md', 'Notes/B.md']);
    expect(incoming.links).toContainEqual({ source: 'Notes/B.md', target: 'Notes/A.md' });
    expect(incoming.links).toHaveLength(2);
    expect(filterGraph(graph, { ...options, incoming: true, neighborLinks: true }, 'Notes/A.md').links).toHaveLength(3);
    expect(ids(filterGraph(graph, { ...options, depth: 2 }, 'Notes/A.md'))).toContain('C.md');
    expect(ids(filterGraph(graph, { ...options, outgoing: false, orphans: false }, 'Notes/A.md'))).toEqual(['Notes/A.md']);
    expect(ids(filterGraph(graph, { ...all, excludedPaths: ['Notes'] }, 'Notes/A.md'))).toEqual([]);
  });
});

describe('graph search', () => {
  const note = graph.nodes.find((node) => node.id === 'Notes/A.md')!;
  it.each([
    'file:/^A\\.md$/ path:Notes', 'content:"Call Maya" -(file:B OR file:C)',
    'tag:#work -tag:#studio', '[status:Draft OR Published] [duration:>=42] [optional:null] -[empty:null]',
    'line:(Call rehearsal) -line:(Call brushes)', 'section:(rehearsal drawing) -section:(rehearsal email)',
    'task:(buy brushes) task-todo:buy task-done:drawing -task:phantom',
    'match-case:Maya -match-case:MAYA ignore-case:MAYA', 'block:(Buy brushes) -block:(Buy drawing)',
    '[my property:cobalt] [state OR status:Draft]', 'task:(brushes store) -task:(Buy drawing)',
  ])('evaluates %s', (query) => expect(compileGraphQuery(query)(note)).toBe(true));
  it('handles escaped quotes, dates, malformed patterns and negative matches', () => {
    const loose = graph.nodes.find((node) => node.id === 'Loose.md')!;
    expect(compileGraphQuery('"said \\"hello\\""')(loose)).toBe(true);
    for (const query of ['tag:#Work/Other', 'task-todo:Finish', '[duration:<42]', '[absent:null]', 'foo OR', 'file:/[/', '"unfinished']) {
      expect(compileGraphQuery(query)(note)).toBe(false);
    }
  });
});

it('honors inherited vault exclusions and sizes by the number of referencing files', () => {
  const texts = new Map([['Source.md', '[[Target]] [[Private/X]] [[Recipe2]]'], ['Target.md', ''], ['Private/X.md', ''], ['Recipe2.md', '']]);
  const files: VaultFile[] = [...texts.keys()].map(path => ({path,kind:'note'}));
  const data = buildVaultGraph(files, texts, buildLinkIndex([...texts].map(([path,text]) => ({path,text})), files));
  const visible = filterGraph(data, DEFAULT_GRAPH_OPTIONS, undefined, ['Private/', '/Recipe[0-9]/']);
  expect(visible.nodes.map(n => n.id)).toEqual(['Source.md','Target.md']);
  expect(visible.nodes[1]!.radius).toBeGreaterThan(visible.nodes[0]!.radius);
});
