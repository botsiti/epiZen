import { describe, expect, it } from 'vitest';
import type { VaultFile } from './api';
import { indexSearchFiles, searchFiles, type SearchSort } from './fileSearch';

const texts = new Map([
  ['Projects/Meeting.md', '---\nstatus: Draft\nduration: 12\ntags: [work/team]\noptional:\n---\n## Plan\nCall Maya\n\n- [ ] Arrange lunch\n  with Maya\n- [x] Email Nina\n```text\n#hidden\n- [ ] fake\n```\n## Done\nRelease notes'],
  ['Archive/Meeting.md', '# Archive\nMAYA postponed lunch'],
  ['Daily/Today.md', 'Release complete.'],
]);
const files: VaultFile[] = [...texts.keys()].map((path, i) => ({ path, kind: 'note', modified: (3 - i) * 100, created: i * 10 }));
files.push({ path: 'Projects/Banner.jpg', kind: 'image' }, { path: 'Board.canvas', kind: 'attachment' }, { path: 'Records.base', kind: 'base' });
const index = indexSearchFiles(files, texts, new Map([['Board.canvas', 'Lunch plan'], ['Records.base', 'table of records']]));
const find = (query: string, matchCase = false, sort: SearchSort = 'name-asc', exclusions: readonly string[] = []) =>
  searchFiles(index, { query, matchCase, sort }, exclusions);
const paths = (query: string) => find(query).matches.map((m) => m.path);
const meeting = ['Projects/Meeting.md'];
describe('file search', () => {
  it.each([
    'file:Meeting path:Projects', '[duration:>10] [status:Draft OR Published] [optional:null]',
    'block:(Arrange lunch) section:(Email Call) -section:(Email Release)', 'task-todo:(Arrange Maya) task-done:email -task:fake',
    'tag:#work -tag:#hidden', 'line:(Call Maya) -line:(Call Arrange)', 'file:/^Meeting\\.md$/ match-case:Maya',
    'content:"Call Maya" -(path:Archive OR path:Daily)',
  ])('searches Markdown with %s', (query) => expect(paths(query)).toEqual(meeting));
  it('searches attachments by name/path and canvas/base content by text', () => {
    expect(paths('path:Projects file:jpg')).toEqual(['Projects/Banner.jpg']);
    expect(paths('content:"Lunch plan"')).toEqual(['Board.canvas']);
    expect(paths('content:records')).toEqual(['Records.base']);
    expect(paths('file:meeting OR path:Daily')).toHaveLength(3);
  });
  it('honors inherited exclusions, sorting and case while preserving individual overrides', () => {
    expect(find('file:Meeting', false, 'modified-desc', ['Archive/']).matches.map((m) => m.path)).toEqual(meeting);
    expect(find('file:Meeting', false, 'created-desc').matches[0]?.path).toBe('Archive/Meeting.md');
    expect(find('content:maya', true).matches).toEqual([]);
    expect(find('ignore-case:maya', true, 'name-asc', ['/archive/']).matches).toHaveLength(1);
    expect(find('line:(Call Maya)').matches[0]?.snippet).toBe('Call Maya');
    expect(find('file:meeting').matches[0]?.snippet).toBe('');
    expect(find('file:(').error).toBeDefined();
  });
});

it('shows context from the line that satisfies the whole grouped expression', () => {
  const index = indexSearchFiles([{ path: 'Example.md', kind: 'note' }], new Map([['Example.md', 'Maya left\nMaya called Nina']]), new Map());
  expect(searchFiles(index, { query: 'line:(Maya Nina)', matchCase: false, sort: 'name-asc' }, []).matches[0]?.snippet).toBe('Maya called Nina');
});

it('searches filenames by default in the sidebar, keeping quoted case in every scope', () => {
  const names = ['Lampa.md', 'lampa.md', 'LAMPA.md', 'Other.md'];
  const data = indexSearchFiles(names.map((path) => ({ path, kind: 'note' })), new Map([
    ['Lampa.md', '---\nlabel: Lampa\n---\n#Lampa\nЛампа Lampa show\nLampa show'],
    ['lampa.md', '---\nlabel: lampa\n---\n#lampa\nлампа lampa show'],
    ['LAMPA.md', 'LAMPA show'], ['Other.md', 'Lampa long show'],
  ]), new Map());
  const sidebar = (query: string, matchCase = false) => searchFiles(data, { query, matchCase, sort: 'name-asc', filenameOnly: true }, []).matches;
  expect(sidebar('lampa')).toHaveLength(3);
  expect(sidebar('Lampa', true)).toHaveLength(1);
  for (const query of ['"Lampa"', 'file:"Lampa"', 'path:"Lampa"', 'tag:"Lampa"', '[label:"Lampa"]', 'line:"Лампа"', 'section:"Лампа"', 'ignore-case:content:"Lampa show"']) {
    expect(sidebar(query).map((m) => m.path), query).toEqual(['Lampa.md']);
  }
  expect(sidebar('content:"Lampa show"')[0]?.snippets.map((s) => s.location.line)).toEqual([5, 6]);
});
