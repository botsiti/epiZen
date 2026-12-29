import { expect, it, vi } from 'vitest';
import { DEFAULT_ASSISTANT } from '../assistant/types';
import { parseDay } from '../day';
import { DEFAULT_PERIODIC } from '../periodic';
import { ALL_PLUGINS } from '../plugins';
import { initialTimer } from '../timer';
import { createSession, type Access, type Ports } from './session';
import type { Workspace } from './queries';

function setup(access: Access = 'review', liveControl = false) {
  const path = '2026-12-12.md';
  const texts = new Map([[path, '---\nmood: 6\n---\n\n### Tasks\n- [ ] #daily/code — Test planner [minutes::43]\n'],
    ['Other.md', 'Code notes\n'+ 'unchanged '.repeat(2500)], ['Private/Hidden.md','code notes']]);
  const context = { root: '/fixture/demo', files: [...texts.keys()].map(path => ({ kind: 'note' as const, path })), texts,
    now: new Date(2026,11,13,15), settings: DEFAULT_ASSISTANT, periodic: DEFAULT_PERIODIC };
  const work: Workspace = { context, plugins: { ...ALL_PLUGINS }, metrics: ['mood','sleep'], scales: { mood: 10 }, categories: ['code'], timer: initialTimer(), library: new Map(), exclusions: ['Private'],
    links: { graphReferences: new Map(), outgoing: new Map(), backlinks: new Map() }, quests: [],
    habits: [{ id:'morning-run', name:'Run', aliases:[], periods:[{ from:'2026-01-01' }] }],
    dayOf: date => date.getDate() === 12 ? { date, path, day: parseDay(texts.get(path)!) } : { date } };
  const ports: Ports = {
    workspace: () => work, context: () => context, readNote: vi.fn((_root: string, p: string) => Promise.resolve(texts.get(p) ?? '')),
    render: vi.fn(() => 'encoded-png'), readBase: vi.fn(), file: vi.fn(), search: vi.fn(), open: vi.fn(), control: vi.fn(), review: vi.fn(),
    save: vi.fn().mockResolvedValue({}), lookupMedia: vi.fn(), listCalendars: vi.fn(), listEvents: vi.fn(),
  };
  const session = createSession(ports, access, { liveControl });
  const query = (operation: string, fields = {}) => session.request('epizen_query', { operation, fields });
  const action = (operation: string, fields = {}) => session.request('epizen_action', { operation, fields, requestId: 'request-1' });
  return { session, work, ports, context, texts, path, query, action };
}

const album = { kind: 'album', title: 'Glasshouse Weather', maker: 'Demo artist', rating: 70,
  date: 'yesterday', comments: 'I really liked it.', requestId: 'library-1' };

it('uses the Library writer, asks for approval, and returns a compact receipt across retries', async () => {
  const { session, ports, query } = setup();
  expect(await session.request('epizen_log_media', album)).toMatchObject({ status:'pending' });
  expect(ports.save).not.toHaveBeenCalled();
  const proposal = vi.mocked(ports.review).mock.calls[0]![0]!.change!;
  expect(proposal).toMatchObject({ kind:'note', path:'Rating/music/Glasshouse Weather.md', before:null });
  if (proposal.kind !== 'note') throw new Error('Missing proposal');
  expect(proposal.after).toContain('rating: 70');
  expect(proposal.after).toContain('listened: 2026-12-12');
  expect(proposal.after).toContain(album.comments);
  const receipt = await session.resolve(album.requestId,true);
  expect(receipt).toEqual({ requestId:'library-1', path:proposal.path, status:'saved' });
  expect(await session.request('epizen_log_media',album)).toEqual(receipt);
  expect(await query('status',{requestId:'library-1'})).toEqual(receipt);
  expect((await session.request('epizen_log_media',{...album,rating:10})).error).toBeTruthy();
  expect(ports.save).toHaveBeenCalledOnce();
});

it('updates only an identified existing album and preserves body and spelling', async () => {
  const { session, context, ports } = setup('direct');
  const path = 'Rating/music/Glasshouse Weather.md';
  const original = '---\r\nArtist: Demo artist\r\nRating: 50 # personal\r\n---\r\n\r\n[[My link]]  \r\n';
  context.files.push({path,kind:'note'}); context.texts.set(path,original);
  expect((await session.request('epizen_log_media',album)).error).toBeTruthy();
  expect((await session.request('epizen_log_media',{...album,path,maker:'Another artist'})).error).toBeTruthy();
  expect((await session.request('epizen_log_media',{...album,path})).status).toBe('saved');
  const change = vi.mocked(ports.save).mock.calls[0]![1];
  expect(change).toMatchObject({ before:original, after:'---\r\nArtist: Demo artist\r\nRating: 70 # personal\r\nlistened: 2026-12-12\r\n---\r\n\r\n[[My link]]  \r\n\r\nI really liked it.\r\n' });
});

it('keeps unrelated excerpts and excluded paths local, refreshes the index and pages one note', async () => {
  const { query, context, ports } = setup('read');
  const result = await query('find',{query:'code',limit:1});
  expect(result).toMatchObject({total:2,next:1});
  expect(JSON.stringify(result).length).toBeLessThan(400);
  expect(await query('find',{query:'code notes'})).toMatchObject({total:1,results:[{path:'Other.md'}]});
  context.texts=new Map(context.texts).set('Other.md','New words');
  expect(await query('find',{query:'code notes'})).toMatchObject({total:0});
  expect(await query('find',{query:'words'})).toMatchObject({total:1});
  for (const path of ['Private/Hidden.md','../out.md','/etc/x.md','.trash/test.md']) expect((await query('read_note',{path})).error).toBeTruthy();
  expect(ports.readNote).not.toHaveBeenCalled();
  expect(await query('read_note',{path:'Other.md',limit:4})).toMatchObject({text:'Code',next:4});
});

it('uses only the seven selected days and renders an image only on request',async()=>{
  const { session, ports } = setup('read');
  const summary = { from:'2026-12-07', through:'2026-12-13', minutes:43, tasks:[0,1], daysLogged:1 };
  expect(await session.request('epizen_week',{})).toMatchObject(summary);
  expect(ports.render).not.toHaveBeenCalled();
  expect(await session.request('epizen_week',{image:true})).toMatchObject({...summary,image:'encoded-png'});
  expect(ports.render).toHaveBeenCalledOnce();
  expect(await session.request('epizen_week',{date:'last-week'})).toMatchObject({from:'2026-11-30', daysLogged:0});
});

it('keeps read access read-only even for malformed or cross-tool calls',async()=>{
  const { session, action, query, ports }=setup('read');
  expect((await session.request('epizen_log_media',album)).error).toBeTruthy();
  expect((await query('add_media',album)).error).toBeTruthy();
  expect((await action('create_note',{title:'New',text:'Hi'})).error).toBeTruthy();
  expect((await action('focus',{command:'stop'})).error).toBeTruthy();
  expect(ports.save).not.toHaveBeenCalled(); expect(ports.control).not.toHaveBeenCalled();
  session.close();
  expect((await query('day')).error).toBeTruthy();
});

it('rechecks permissions and vault identity at the point of approval',async()=>{
  const { session, work, context, ports }=setup();
  await session.request('epizen_log_media',album);
  work.plugins.library=false;
  await expect(session.resolve(album.requestId,true)).rejects.toThrow('disabled');
  work.plugins.library=true;
  context.root='/another';
  await expect(session.resolve(album.requestId,true)).rejects.toThrow('vault changed');
  expect(ports.save).not.toHaveBeenCalled();
});

it('declines without writing and refuses to edit an unsaved note',async()=>{
  const { session, work, path, ports, action } = setup();
  await action('complete_task',{date:'yesterday',label:'Test planner',category:'code',done:true});
  work.editing=path;
  await expect(session.resolve('request-1',true)).rejects.toThrow('editing');
  expect(await session.resolve('request-1',false)).toMatchObject({ status:'declined' });
  expect(ports.save).not.toHaveBeenCalled();
});

it('preserves conflict recovery without issuing another write when the agent retries', async()=>{
  const { action, query, ports } = setup('direct');
  vi.mocked(ports.save).mockRejectedValueOnce(new Error('Note changed on disk'));
  const args={date:'yesterday',metric:'mood',value:9};
  expect(await action('check_in',args)).toEqual({error:'Note changed on disk'});
  expect(await action('check_in',args)).toMatchObject({status:'failed'});
  expect(await query('status',{requestId:'request-1'})).toMatchObject({status:'failed'});
  expect(ports.save).toHaveBeenCalledOnce();
});

it.each([
  ['complete_task',{label:'Test planner',category:'code',done:true},'- [x] #daily/code — Test planner [minutes::43]'],
  ['task_minutes',{label:'Test planner',category:'code',minutes:12},'[minutes::12]'],
  ['add_step',{label:'Test planner',category:'code',step:'Read notes'},'    - [ ] Read notes'],
  ['log_habit',{id:'morning-run',done:true},'[habit::morning-run]'],
  ['check_in',{metric:'mood',value:8},'mood: 8'],
  ['add_tasks',{tasks:[{category:'code',title:'Design'}]},'#daily/code — Design'],
] as const)('uses the existing day writer for %s',async(operation,fields,expected)=>{
  const {action,ports,path}=setup('direct');
  expect(await action(operation,{date:'yesterday',...fields})).toMatchObject({status:'saved',path});
  expect(vi.mocked(ports.save).mock.calls[0]![1]).toMatchObject({after:expect.stringContaining(expected) as string});
});

it('does not accept unknown operations or out-of-range ratings', async()=>{
  const { action, session, ports } = setup('direct');
  for(const rating of [101,-1,1.2,'70']) expect((await session.request('epizen_log_media',{...album,rating})).error).toBeTruthy();
  for(const operation of ['eval','delete_vault','create_note','__proto__']) expect((await action(operation,{path:'../file.md'})).error).toBeTruthy();
  expect(ports.save).not.toHaveBeenCalled();
});

it.each([
  ['move', 'Projects', 'Projects/Other.md'], ['rename','New title','New title.md'],
  ['duplicate','Another copy','Another copy.md'], ['trash',undefined,undefined],
])('requires human review of %s even with direct access, and applies only once',async(command,name,destination)=>{
  const { action, session, ports }=setup('direct');
  const fields = { command, ...(name ? {name} : {}), path:'Other.md' };
  expect(await action('organize_note',fields)).toMatchObject({status:'pending'});
  expect(ports.file).not.toHaveBeenCalled();
  expect(await session.resolve('request-1',true)).toMatchObject({status:'completed',path:destination ?? 'Other.md'});
  await action('organize_note',fields);
  expect(ports.file).toHaveBeenCalledOnce();
  expect(ports.save).not.toHaveBeenCalled();
});

it('refuses path traversal, stale files and ambiguous file destinations',async()=>{
  const {action,path,texts,session,ports}=setup();
  for (const name of ['../elsewhere','.trash','Private','/outside']) {
    expect((await action('organize_note',{path,command:'move',name})).error).toBeTruthy();
  }
  expect((await action('organize_note',{path,command:'rename',name:'Other'})).error).toBeTruthy();
  await action('organize_note',{path,command:'trash'});
  texts.set(path,'Edited after review');
  await expect(session.resolve('request-1',true)).rejects.toThrow('changed');
  expect(ports.file).not.toHaveBeenCalled();
});

it('keeps a timer command from acting on a later session',async()=>{
  const {work,action,session,ports}=setup('review', true);
  await action('focus',{command:'start',label:'Test planner'});
  work.timer={...work.timer,rest:{startedAt:5000,seconds:300}};
  await expect(session.resolve('request-1',true)).rejects.toThrow('session changed');
  expect(ports.control).not.toHaveBeenCalled();
});

it('asks only for the requested operation schema and exposes no absolute path, profile or unrelated text',async()=>{
  const {session, work}=setup('read');
  work.plugins.library=false;
  const help = await session.request('epizen_context',{});
  expect(help.actions).toEqual([]);
  expect(help.queries).not.toContain('library');
  expect(JSON.stringify(help)).not.toMatch(/fixture|Other\.md|Profile\.md|unchanged/);
  const detail=await session.request('epizen_context',{operation:'find'});
  expect(detail.fields).toContain('query');
  expect(detail.plugins).toBeUndefined();
});

it('handles an existing property with a guarded edit and leaves the rest alone',async()=>{
  const {action,ports,path,texts}=setup('direct');
  expect((await action('set_property',{path,key:'mood',before:5,after:9})).error).toBeTruthy();
  expect(await action('set_property',{path,key:'mood',before:6,after:9})).toMatchObject({status:'saved'});
  expect(vi.mocked(ports.save).mock.calls[0]![1]).toMatchObject({after:texts.get(path)!.replace('mood: 6','mood: 9')});
});

it('respects metric scales and keeps unrelated numeric properties out of a day query',async()=>{
  const {work, action, query, path, texts}=setup('direct');
  texts.set(path,texts.get(path)!.replace('mood: 6','mood: 6\nprivate_number: 128'));
  const value=await query('day',{date:'yesterday'});
  expect(JSON.stringify(value)).not.toContain('private_number');
  expect((await action('check_in',{metric:'mood',value:11})).error).toBeTruthy();
  work.metrics=['sleep'];
  expect((await action('check_in',{metric:'mood',value:8})).error).toBeTruthy();
});

it('pages a long note without returning the whole text or a clipped prefix on later pages',async()=>{
  const {texts,query}=setup('read');
  texts.set('Other.md','a'.repeat(42000)+'needle');
  const first=await query('read_note',{path:'Other.md'});
  expect(String(first.text)).toHaveLength(1600);
  expect(first.next).toBe(1600);
  expect(await query('read_note',{path:'Other.md',offset:42000})).toMatchObject({text:'needle',next:undefined});
});

it('reads a selected Base with the native table rules and a bounded projection',async()=>{
  const {work,query,ports}=setup('read');
  work.context.files.push({kind:'base',path:'Demo.base'});
  vi.mocked(ports.readBase).mockResolvedValue('views:\n  - type: table\n    name: Notes\n    order: [file.name]\n');
  const result=await query('base',{path:'Demo.base',view:'Notes',limit:1});
  expect(result.views).toEqual(['Notes']);
  expect(result.results).toHaveLength(1);
  work.plugins.bases=false;
  expect((await query('base',{path:'Demo.base'})).error).toBeTruthy();
  expect(ports.readBase).toHaveBeenCalledOnce();
});

it('resolves relative day queries using calendarTimeZone across midnight boundaries',async()=>{
  const {work,query}=setup('read');
  // 2026-12-17T23:30:00Z is 2026-12-18 in Europe/Moscow (+03:00) and 2026-12-17 in America/New_York (-05:00).
  work.context.now=new Date('2026-12-17T23:30:00Z');
  work.context.calendarTimeZone='Europe/Moscow';
  expect(await query('day',{date:'today'})).toMatchObject({date:'2026-12-18'});
  work.context.calendarTimeZone='America/New_York';
  expect(await query('day',{date:'today'})).toMatchObject({date:'2026-12-17'});
});

it('offers shared Business context on both read profiles and never passes through arbitrary paths or actions', async () => {
  const { session, context, ports, query, action } = setup('read');
  const project = 'c'.repeat(24), item = project + '-' + 'd'.repeat(24);
  const read = vi.fn().mockResolvedValue({ projects: [{ id: project, name: 'Atlas' }] });
  ports.projectContext = read;
  expect((await session.request('epizen_context', {})).queries).toContain('projects');
  expect(await query('projects')).toEqual({ projects: [{ id: project, name: 'Atlas' }] });
  expect(read).toHaveBeenLastCalledWith(context.root, { offset: 0 });
  read.mockResolvedValue({ text: 'Approved draft' });
  expect(await session.request('epizen_read', { op: 'projects', args: { project, item, offset: 8 } })).toEqual({ text: 'Approved draft' });
  expect(read).toHaveBeenLastCalledWith(context.root, { project, item, offset: 8 });
  for (const invalid of [{ path: '/private' }, { project: '../' }, { item }, { project, item: 'AGENTS.md' }, { offset: -1 }]) {
    expect((await query('projects', invalid)).error).toBeTruthy();
  }
  expect((await action('projects', { project })).error).toBeTruthy();
  expect(read).toHaveBeenCalledTimes(2);
  read.mockRejectedValue(new Error('secret location'));
  expect(await query('projects')).toMatchObject({ code: 'denied', error: 'Review sharing and document versions in Business.' });
  expect(await query('read_note', { path: 'Other.md', limit: 4 })).toMatchObject({ text: 'Code' });
});

it('discards late project responses after vault change', async () => {
  const { context, ports, query } = setup('direct');
  let finish!: (value: Record<string, unknown>) => void;
  const pending = new Promise<Record<string, unknown>>(resolve => { finish = resolve; });
  ports.projectContext = () => pending;
  const response = query('projects');
  context.root = '/fixture/switched';
  finish({ projects: ['private'] });
  const result = await response;
  expect(result).toMatchObject({ code: 'scope_changed' });
  expect(result).not.toHaveProperty('projects');
});
