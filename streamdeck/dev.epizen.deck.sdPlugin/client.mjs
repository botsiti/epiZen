import net from 'node:net';
import {homedir} from 'node:os';
import {join} from 'node:path';

const path = join(homedir(), 'Library/Application Support/dev.epizen.desktop/deck.sock');
export function request(tool, args = {}, scope, socketPath = path) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    let data = '';
    socket.setEncoding('utf8');
    socket.setTimeout(6000, () => socket.destroy(new Error('Expired')));
    socket.on('error', reject);
    socket.on('connect', () => socket.write(JSON.stringify({scope, tool, arguments:{...args, version:1}})+'\n'));
    socket.on('data', chunk => {
      data += chunk;
      if (data.length > 98304) socket.destroy(new Error('Oversize'));
    });
    socket.on('end', () => {
      try {
        const msg = JSON.parse(data);
        if (!msg.scope || (scope && msg.scope !== scope) || !msg.result) throw new Error('Reconnect');
        resolve({...msg.result, scope:msg.scope});
      } catch (e) { reject(e); }
    });
  });
}
