import {WebSocketServer} from 'ws';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import test from 'node:test';
import {Obs} from '../dev.epizen.deck.sdPlugin/obs.mjs';

async function mock(t, enabled) {
  const server = new WebSocketServer({host:'127.0.0.1',port:0});
  await once(server,'listening');
  const obs = new Obs(()=>({server_enabled:true,auth_required:true,server_port:server.address().port,server_password:'fixture'}));
  t.after(()=>{obs.close();server.close();});
  let record=false, replay=false;
  const commands = [];
  server.on('connection',peer=>{
    const send=(op,d)=>peer.send(JSON.stringify({op,d}));
    send(0,{authentication:{salt:'salt',challenge:'challenge'}});
    peer.on('message',raw=>{
      const {op,d}=JSON.parse(raw);
      if (op===1) {
        assert.equal(d.authentication.length,44);
        send(2,{negotiatedRpcVersion:1});
        return;
      }
      const {requestType,requestId,requestData}=d;
      const data = {
        GetProfileParameter:{parameterValue:({Mode:'Advanced',RecRB:String(enabled),RecRBTime:'60'})[requestData.parameterName]},
        GetReplayBufferStatus:{outputActive:replay},GetRecordStatus:{outputActive:record,outputDuration:61000},
        GetRecordDirectory:{recordDirectory:'/tmp/demo'}
      };
      if (!requestType.startsWith('Get')) commands.push(requestType);
      if (requestType==='StartRecord' || requestType==='StopRecord') record=!record;
      if (requestType==='StartReplayBuffer' || requestType==='StopReplayBuffer') replay=!replay;
      send(7,{requestId,requestStatus:{result:true},responseData:data[requestType]});
    });
  });
  return {obs,commands};
}
test('OBS v5 authenticates, tracks duration and changes only recording or replay',async t=>{
  const {obs,commands}=await mock(t,true);
  const idle=await obs.status();
  assert.equal(idle.length,60);
  await assert.rejects(obs.press('save',idle));
  await obs.press('replay',idle);
  await obs.press('save',await obs.status());
  await obs.press('record',await obs.status());
  assert.equal((await obs.status()).seconds,61);
  await assert.rejects(obs.press('record',idle));
  await obs.press('record',await obs.status());
  await obs.press('replay',await obs.status());
  assert.equal(await obs.press('recordings'),'/tmp/demo');
  assert.deepEqual(commands,['StartReplayBuffer','SaveReplayBuffer','StartRecord','StopRecord','StopReplayBuffer']);
});
test('disabled replay config cannot arm or save',async t=>{
  const {obs,commands}=await mock(t,false);
  await assert.rejects(obs.press('replay',await obs.status()));
  await assert.rejects(obs.press('save',await obs.status()));
  assert.deepEqual(commands,[]);
});
