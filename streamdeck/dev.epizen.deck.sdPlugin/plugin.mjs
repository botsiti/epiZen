import {request} from './client.mjs';

const args = Object.fromEntries(process.argv.slice(2).flatMap((s,i,a) => i%2 ? [] : [[s.slice(1).toLowerCase(),a[i+1]]]));
const socket = new WebSocket('ws://127.0.0.1:'+args.port);
const keys = new Map();
const send = msg => { if (socket.readyState === 1) socket.send(JSON.stringify(msg)); };
socket.onopen = () => send({event:args.registerevent,uuid:args.pluginuuid});
socket.onclose = () => process.exit(0);
socket.onmessage = ({data}) => {
  const {event,context,payload} = JSON.parse(data);
  if (event === 'willAppear') keys.set(context,payload.settings);
  if (event === 'willDisappear') keys.delete(context);
};
setInterval(async () => {
  if (!keys.size) return;
  const result = await request('hello').catch(() => null);
  for (const context of keys.keys()) send({event:'setTitle',context,payload:{title:result?.status ?? 'Offline'}});
},2000);
