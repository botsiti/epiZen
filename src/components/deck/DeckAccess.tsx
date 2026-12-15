import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { onDeck, replyDeck, startDeck, stopDeck } from '../../lib/api';
import { createDeck, type DeckHost } from './ports';
import { SettingRow } from '../settings/SettingRow';
import './deck.css';

const Access = createContext<ReactNode>(null);

export function DeckAccess() {
  return useContext(Access) ?? <p>Open a vault to connect.</p>;
}

export function DeckProvider({ host, children }: { host: DeckHost; children: ReactNode }) {
  const latest = useRef(host);
  const link = useRef<{ scope: string; off?: () => void } | undefined>(undefined);
  const [complete, setComplete] = useState(false);
  const [control, setControl] = useState(false);
  const [status, setStatus] = useState<'off' | 'busy' | 'on'>('off');
  const [error, setError] = useState('');
  useLayoutEffect(() => { latest.current = host; });
  function close() {
    const previous = link.current;
    link.current = undefined;
    previous?.off?.();
    if (previous) void stopDeck(previous.scope).catch(() => setError('Could not close the socket. Quit Epizen to release it.'));
  }
  useLayoutEffect(() => close, []);
  async function connect() {
    if (link.current) return;
    const scope = crypto.randomUUID();
    const session = { scope, off: undefined as (() => void) | undefined };
    link.current = session;
    setStatus('busy');
    setError('');
    const handle = createDeck(() => {
      if (link.current !== session) throw new Error('Disconnected');
      return latest.current;
    }, { control, complete: control && complete });
    try {
      session.off = await onDeck(request => {
        if (link.current !== session || scope !== request.scope) return;
        void handle(request.tool, request.arguments)
          .catch(() => ({ error: 'Refresh' }))
          .then(result => replyDeck(scope, request.serial, result))
          .catch(() => { if (link.current === session) setError('A request expired. Check the result before trying again.'); });
      });
      if (link.current !== session) return session.off();
      await startDeck(host.root, scope);
      if (link.current !== session) return void stopDeck(scope).catch(() => undefined);
      setStatus('on');
    } catch {
      if (link.current === session) {
        close();
        setStatus('off');
        setError('Could not connect. Check whether another Epizen window is connected.');
      }
    }
  }
  const enabled = status === 'on';
  const panel = <section className="preferences-section deck-access">
    <h3>Stream Deck Mini</h3>
    <div className="preferences-card">
      <SettingRow title="Allow controls" description="Show today’s task titles and the clock. Controls also open notes and log time.">
        <input type="checkbox" className="preference-switch" checked={control} disabled={status !== 'off'}
          data-testid="deck-control" onChange={e => { setControl(e.target.checked); setComplete(false); }} />
      </SettingRow>
      <SettingRow title="Allow task completion" description="Hold a key on Complete for two seconds to check off an open task.">
        <input type="checkbox" className="preference-switch" checked={complete} disabled={status !== 'off' || !control}
          data-testid="deck-complete" onChange={e => setComplete(e.target.checked)} />
      </SettingRow>
      <div className="deck-session"><div className="preference-copy">
        <strong>{enabled ? 'Connected' : status === 'busy' ? 'Connecting…' : 'Disconnected'}</strong>
        <small>Applies to this vault until you disconnect, switch vaults or quit. Local programs running as you can use this access.</small>
      </div>
      <button type="button" className="quiet-button" disabled={status === 'busy'} data-testid="deck-connect"
        onClick={() => { if (enabled) { close(); setStatus('off'); setError(''); } else void connect(); }}>
        {enabled ? 'Disconnect' : 'Connect this vault'}
      </button></div>
    </div>
    {error && <p role="alert">{error}</p>}
  </section>;
  return <Access.Provider value={panel}>{children}</Access.Provider>;
}
