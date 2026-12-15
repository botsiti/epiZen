import {createHash, randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';

const sha = s => createHash('sha256').update(s).digest('base64');
const localConfig = () => JSON.parse(readFileSync(join(homedir(),
  'Library/Application Support/obs-studio/plugin_config/obs-websocket/config.json'),'utf8'));

// One authenticated loopback session while Clips is visible. No event subscriptions.
export class Obs {
  constructor(config = localConfig) {
    this.config = config;
    this.pending = new Map();
  }
  close() {
    const socket = this.socket;
    this.ready = this.socket = undefined;
    for (const reject of this.pending.values()) reject();
    this.pending.clear();
    socket?.close();
  }
  connect() {
    if (this.ready) return this.ready;
    const config = this.config();
    const port = config.server_port ?? 4455;
    if (!config.server_enabled || !config.auth_required || !config.server_password ||
        !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Check OBS settings');
    const socket = this.socket = new WebSocket('ws://127.0.0.1:'+port);
    this.ready = new Promise((resolve,reject) => {
      const fail = () => {
        if (this.socket === socket) this.close();
        reject(new Error('OBS disconnected'));
      };
      const timer = setTimeout(fail,3000);
      socket.onerror = socket.onclose = () => {clearTimeout(timer);fail();};
      socket.onmessage = event => {
        try {
          const {op,d} = JSON.parse(event.data);
          if (op === 0) {
            const {salt,challenge} = d.authentication;
            const authentication = sha(sha(config.server_password+salt)+challenge);
            socket.send(JSON.stringify({op:1,d:{rpcVersion:1,eventSubscriptions:0,authentication}}));
          } else if (op === 2) {
            clearTimeout(timer);
            resolve(socket);
          } else if (op === 7) this.pending.get(d.requestId)?.(d);
        } catch { fail(); }
      };
    });
    return this.ready;
  }
  async call(requestType, requestData={}) {
    const socket = await this.connect();
    const requestId = randomUUID();
    return new Promise((resolve,reject) => {
      const finish = d => {
        clearTimeout(timer);
        this.pending.delete(requestId);
        if (d?.requestStatus?.result) resolve(d.responseData ?? {});
        else reject(new Error('OBS action unavailable'));
      };
      const timer = setTimeout(finish,2500);
      this.pending.set(requestId,finish);
      socket.send(JSON.stringify({op:6,d:{requestId,requestType,requestData}}));
    });
  }
  async status() {
    const parameter = async (category,name) =>
      (await this.call('GetProfileParameter',{parameterCategory:category,parameterName:name})).parameterValue;
    const mode = await parameter('Output','Mode');
    const category = mode === 'Advanced' ? 'AdvOut' : 'SimpleOutput';
    const [record,replay,enabled,length] = await Promise.all([
      this.call('GetRecordStatus'),this.call('GetReplayBufferStatus').catch(()=>null),
      parameter(category,'RecRB').catch(()=>null),parameter(category,'RecRBTime').catch(()=>null)
    ]);
    return {record:record.outputActive,seconds:Math.floor(record.outputDuration/1000),
      replay:replay?.outputActive,enabled:!!replay && enabled==='true',length:Number(length)||undefined};
  }
  async press(key, displayed) {
    if (key === 'recordings') {
      const dir = (await this.call('GetRecordDirectory')).recordDirectory;
      if (typeof dir !== 'string' || !dir.startsWith('/')) throw new Error('No folder');
      return dir;
    }
    const state = await this.status();
    if (key === 'record' && typeof state.record === 'boolean' && displayed?.record === state.record)
      await this.call(state.record?'StopRecord':'StartRecord');
    else if (key === 'replay' && displayed?.replay === state.replay && (state.enabled || state.replay))
      await this.call(state.replay?'StopReplayBuffer':'StartReplayBuffer');
    else if (key === 'save' && displayed?.replay && state.replay) await this.call('SaveReplayBuffer');
    else throw new Error('Refresh Clips');
  }
}
