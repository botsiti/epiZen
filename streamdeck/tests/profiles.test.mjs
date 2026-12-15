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
