import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {unzipSync,strFromU8} from 'fflate';
import {folder,output,pages,names,id,archive} from './build-profiles.mjs';
import {routes} from '../dev.epizen.deck.sdPlugin/routes.mjs';

export function clean(text) {
  assert.doesNotMatch(text,/davinci|resolve\.png|\/Users\/|\/Volumes\/|\/home\/|DeviceUUID|password|authToken|apiKey|streamKey|endpointName|serialNumber|https?:\/\/[^/]*@/i);
}
export function validate(live, load = name=>readFileSync(output+folder+'/profiles/'+name+'.streamDeckProfile')) {
  const existing = new Set();
  if (live) {
    for (const f of readdirSync(live,{recursive:true})) {
      if (!f.endsWith('manifest.json')) continue;
      const raw = readFileSync(live+'/'+f,'utf8');
      for (const match of (f+raw).matchAll(/[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}/ig)) existing.add(match[0].toLowerCase());
    }
    assert(existing.size>0,'No existing profile IDs read');
  }
  const ids = new Set();
  function unique(value) {
    assert(!ids.has(value) && !existing.has(value),'Profile or action ID collision');
    ids.add(value);
  }
  let count = 0;
  const visited = new Set();
  function visit(name) {
    assert(Object.hasOwn(pages,name),'Unresolved link '+name);
    if (visited.has(name)) return;
    visited.add(name);
    for (const key of pages[name]) for (const target of routes[key] || []) visit(target);
  }
  visit('Home');
  assert.equal(visited.size,names.length);
  for (const name of names) {
    const bytes = load(name);
    assert(Buffer.from(bytes).equals(Buffer.from(archive(name))), 'Unexpected archive content');
    const files = unzipSync(bytes);
    const prefix = id(name).toUpperCase()+'.sdProfile/';
    const read = path => {
      const text = strFromU8(files[prefix+path]);
      clean(text);
      return JSON.parse(text);
    };
    const top = read('manifest.json');
    assert.deepEqual(top.Device,{Model:'20GAI9901'});
    assert.equal(pages[name].length,6);
    assert.deepEqual(top.Pages.Pages,[top.Pages.Current]);
    [id(name),top.Pages.Current,top.Pages.Default].forEach(unique);
    const layout = page=>read('Profiles/'+page.toUpperCase()+'/manifest.json').Controllers[0];
    assert.equal(layout(top.Pages.Default).Actions,null);
    const {Type,Actions} = layout(top.Pages.Current);
    assert.equal(Type,'Keypad');
    for (const [pos,a] of Object.entries(Actions)) {
      assert.match(pos,/^[0-2],[01]$/);
      unique(a.ActionID);
      count++;
    }
    if (name !== 'Home') assert(pages[name].some(key=>routes[key]?.includes('Home')));
  }
  return {profiles:names.length,actions:count,uniqueIds:ids.size,liveIdsCompared:existing.size,collisions:0,forbiddenProfileFields:0};
}
if (import.meta.main) console.log(validate(process.argv[2]));
