import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import {mkdtemp,rm} from 'node:fs/promises';
import {request} from '../dev.epizen.deck.sdPlugin/client.mjs';

test('one bounded frame per request and no silent vault change', async t => {
  const dir = await mkdtemp('/tmp/mini-');
  const path = dir+'/deck.sock';
  const server = net.createServer(peer => peer.once('data', data => {
    assert.equal(JSON.parse(data).arguments.version,1);
    peer.end(JSON.stringify({scope:'demo',result:{version:1}}));
  }));
  t.after(async () => { server.close(); await rm(dir,{recursive:true}); });
  await new Promise(resolve => server.listen(path,resolve));
  assert.equal((await request('hello',{},undefined,path)).scope,'demo');
  await assert.rejects(request('snapshot',{},'old',path), /Reconnect/);
});

import {taskTile} from '../dev.epizen.deck.sdPlugin/keys.mjs';
test('task tiles escape titles, validate colors and mark active keys', () => {
  const image = taskTile({label:'A & <B>', color:'url(bad)', active:true});
  assert.match(image,/A &amp; &lt;B&gt;/);
  assert.match(image,/stroke="white"/);
  assert.doesNotMatch(image,/url\(/);
});
