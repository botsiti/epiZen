import {Obs} from './obs.mjs';
import {applications,destination} from './routes.mjs';
import {execFile} from 'node:child_process';
import {request} from './client.mjs';
import {keyImage} from './keys.mjs';

const args = Object.fromEntries(process.argv.slice(2).flatMap((s,i,a) => i%2 ? [] : [[s.slice(1).toLowerCase(),a[i+1]]]));
const socket = new WebSocket('ws://127.0.0.1:'+args.port);
const keys = new Map();
const obs = new Obs();
let clips, loading = false;
const onClips = () => [...keys.values()].some(k => ['record','replay','save','recordings'].includes(k.settings.key));
async function refreshClips() {
  if (loading || !onClips()) return;
  loading = true;
  try { clips = await obs.status(); }
  catch { clips = undefined; }
  finally { loading = false; draw(); }
}
let page = 0, view, polling = false, queue = Promise.resolve();
const send = msg => { if (socket.readyState === 1) socket.send(JSON.stringify(msg)); };
function draw() {
  for (const [context,k] of keys) {
    const svg = keyImage(k.settings,view,clips);
    k.shown = view;
    k.clips = clips;
    if (svg === k.last) continue;
    k.last = svg;
    send({event:'setImage',context,payload:{image:'data:image/svg+xml;base64,'+Buffer.from(svg).toString('base64'),target:0}});
  }
}
async function refresh() {
  if (!keys.size || polling) return;
  polling = true;
  try {
    const scope = view?.scope ?? (await request('hello')).scope;
    const tasks = [...keys.values()].some(k => ['task','complete'].includes(k.settings.key));
    view = await request('snapshot',{tasks,page},scope);
    if (tasks) page = view.page ?? 0;
  } catch { view = undefined; }
  finally { polling = false; draw(); }
}
async function press(k, down, at) {
  const {shown, started} = down;
  if (Date.now()-at >= 5000) throw new Error('Refresh');
  if (k.settings.key === 'backTasks' && at-started >= 650) {
    page = ((shown?.page ?? 0)+1)%(shown?.pages || 1);
    return;
  }
  const target = destination(k.settings.key,at-started);
  if (target) {
    page = 0;
    send({event:'switchToProfile',context:args.pluginuuid,device:k.device,payload:{profile:'profiles/'+target}});
    return;
  }
  if (k.settings.key === 'obs') {
    execFile('/usr/bin/open',['-b','com.obsproject.obs-studio'],()=>{});
    return;
  }
  if (['record','replay','save','recordings'].includes(k.settings.key)) {
    const dir = await obs.press(k.settings.key,down.clips);
    if (dir) execFile('/usr/bin/open',[dir],()=>{});
    await refreshClips();
    return;
  }
  if (Object.hasOwn(applications,k.settings.key)) {
    await new Promise((resolve,reject)=>execFile('/usr/bin/open',['-b',applications[k.settings.key]],error=>error?reject(error):resolve()));
    return;
  }
  if (!shown?.scope) {
    execFile('/usr/bin/open',['-b','dev.epizen.desktop'],()=>{});
    return;
  }
  const result = await request('press',{action:k.settings.key,held:at-started,at,id:crypto.randomUUID(),
    token:shown.rows?.[k.settings.slot]?.token,generation:shown.clock?.generation},shown.scope);
  if (!result.ok) throw new Error('Rejected');
}
socket.onopen = () => send({event:args.registerevent,uuid:args.pluginuuid});
socket.onclose = () => process.exit(0);
socket.onmessage = ({data}) => {
  const {event,context,payload,device} = JSON.parse(data);
  if (event === 'willAppear' || event === 'didReceiveSettings') {
    keys.set(context,{device,settings:payload.settings ?? {}});
    draw(); void refresh(); void refreshClips();
  }
  if (event === 'willDisappear') {
    keys.delete(context);
    if (!onClips()) { obs.close(); clips = undefined; }
    if (!keys.size) view = undefined;
  }
  const k = keys.get(context);
  if (!k) return;
  if (event === 'keyDown') k.down = {started:Date.now(),shown:k.shown,clips:k.clips};
  if (event === 'keyUp' && k.down) {
    const down = k.down, at = Date.now();
    delete k.down;
    queue = queue.then(()=>press(k,down,at)).catch(()=>send({event:'showAlert',context})).then(refresh);
  }
};
setInterval(refresh,1000);
setInterval(refreshClips,1000);
