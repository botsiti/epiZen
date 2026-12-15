import {test} from 'node:test';
import assert from 'node:assert/strict';
import {archive,names} from '../scripts/build-profiles.mjs';
import {validate,clean} from '../scripts/validate.mjs';
import {destination} from '../dev.epizen.deck.sdPlugin/routes.mjs';

test('deterministic Mini archives with unique IDs, reachable pages and Home links',()=>{
  assert.equal(validate(undefined,archive).profiles,names.length);
  assert.throws(()=>validate(undefined,()=>archive('Home')));
  assert.throws(()=>clean('DeviceUUID'));
});
test('Home buttons distinguish navigation from holds',()=>{
  assert.equal(destination('tasks',649),'Tasks');
  assert.equal(destination('tasks',650),'Complete');
  assert.equal(destination('focus',0),'Focus');
});
import {action} from '../scripts/build-profiles.mjs';
import {applications} from '../dev.epizen.deck.sdPlugin/routes.mjs';
test('launcher allowlist and native media assignments do not persist hardware IDs',()=>{
  assert.equal(Object.keys(applications).length,5);
  assert.deepEqual(action('System','output',0).Settings,{direction:'output',matchStrategy:'ID'});
  assert.equal(action('System','play',1).Settings.actionIdx,1);
  assert.equal(action('System','mute',2).Settings.actionIdx,4);
});
test('Studio delegates five live actions intact and has a reversible Clips shortcut',()=>{
  for (const key of ['mode','meditation','display','camera','audio']) {
    assert.equal(action('Studio',key,0).UUID,'com.streamcraft.deck.'+key);
  }
  assert.equal(destination('backStudio',649),'Home');
  assert.equal(destination('backStudio',650),'Clips');
});
