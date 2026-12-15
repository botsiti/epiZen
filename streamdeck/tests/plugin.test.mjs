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

import {WebSocketServer} from 'ws';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {spawn} from 'node:child_process';
import {mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

test('real Node entrypoint registers, pins the painted row before refresh, and routes Home', {timeout:8000}, async t => {
  const dir = await mkdtemp('/tmp/mini-');
  const cfg = dir+'/Library/Application Support/dev.epizen.desktop';
  await mkdir(cfg,{recursive:true});
  const commands = [];
  let label='First';
  const local = net.createServer(peer => peer.once('data', data => {
    const message = JSON.parse(data);
    if (message.tool==='press') commands.push(message);
    peer.end(JSON.stringify({scope:'test',result:{ok:true,clock:{phase:'idle',generation:'g'},
      rows:[{label,token:label,color:'#88ccdd'}]}}));
  }));
  await new Promise(resolve => local.listen(cfg+'/deck.sock',resolve));
  const deck=new WebSocketServer({host:'127.0.0.1',port:0});
  await once(deck,'listening');
  const entry=fileURLToPath(new URL('../dev.epizen.deck.sdPlugin/plugin.mjs',import.meta.url));
  const proc=spawn(process.execPath,[entry,'-port',String(deck.address().port),'-pluginUUID','demo',
    '-registerEvent','registerPlugin','-info','{}'],{env:{HOME:dir}});
  t.after(async()=>{
    proc.kill();
    for (const c of deck.clients) c.terminate();
    deck.close(); local.close();
    await rm(dir,{recursive:true});
  });
  const messages=[];
  const [socket]=await once(deck,'connection');
  socket.on('message',data=>messages.push(JSON.parse(data)));
  const send=(event,key='task')=>socket.send(JSON.stringify({event,context:'ctx',device:'mini',payload:{settings:{key,slot:0}}}));
  const wait=async predicate=>{
    for (let i=0;i<100;i++) {
      if (predicate()) return;
      await delay(25);
    }
    assert.fail('Missing plugin event');
  };
  const painted=text=>messages.some(m=>m.event==='setImage' && Buffer.from(m.payload.image.split(',')[1],'base64').toString().includes(text));
  await wait(()=>messages.some(m=>m.event==='registerPlugin' && m.uuid==='demo'));
  send('willAppear');
  await wait(()=>painted('First'));
  send('keyDown');
  label='Second';
  await wait(()=>painted('Second'));
  send('keyUp');
  await wait(()=>commands.length);
  assert.equal(commands[0].arguments.token,'First');
  assert.equal(commands[0].scope,'test');
  send('willDisappear');
  send('willAppear','home'); send('keyDown'); send('keyUp');
  await wait(()=>messages.some(m=>m.event==='switchToProfile' && m.payload.profile==='profiles/Home'));
});
