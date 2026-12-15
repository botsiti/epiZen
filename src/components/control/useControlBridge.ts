import { useLayoutEffect, useRef } from 'react';
import { onControl, replyControl, startControl, stopControl } from '../../lib/api';
import { createControl, type ControlHost } from './ports';

export function ControlBridge({ host }: { host: ControlHost }) {
  useControlBridge(host);
  return null;
}

function useControlBridge(host: ControlHost) {
  const latest = useRef(host);
  useLayoutEffect(() => { latest.current = host; });
  const { root } = host;
  useLayoutEffect(() => {
    const scope = crypto.randomUUID();
    let closed = false;
    let off: (() => void) | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const stop = () => void stopControl(scope).catch(() => undefined);
    const handle = createControl(() => {
      if (closed) throw new Error('Disconnected');
      return latest.current;
    }, { control: true, complete: true });

    async function connect() {
      try {
        off = await onControl(request => {
          if (closed || scope !== request.scope) return;
          void handle(request.tool, request.arguments)
            .catch(() => ({ error: 'Refresh' }))
            .then(result => replyControl(scope, request.serial, result))
            .catch(() => undefined);
        });
        if (closed) return off();
        await startControl(root, scope);
        if (closed) stop();
      } catch {
        off?.();
        off = undefined;
        // A previous vault or app instance may still be releasing the socket.
        if (!closed) retry = setTimeout(() => void connect(), 3000);
      }
    }
    void connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      off?.();
      if (off) stop();
    };
  }, [root]);
}
