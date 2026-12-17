import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { onAgentRequest, replyToAgent, startAgentAccess, stopAgentAccess } from '../../lib/api';
import { createSession, type Access, type Review } from '../../lib/connector/session';
import { LibraryDialog } from '../library/LibraryDialog';
import { agentPorts, type Host } from './ports';
import './agentAccess.css';

interface Connection {
  scope: string;
  session: ReturnType<typeof createSession>;
  unlisten?: () => void;
}
interface Controls {
  name: string;
  mode: Access;
  modeChange: (mode: Access) => void;
  enabled: boolean;
  busy: boolean;
  connect: () => void;
  disconnect: () => void;
  resolve: (accept: boolean) => void;
  proposal?: Review;
  error?: string;
}
const AccessContext = createContext<Controls | undefined>(undefined);
const reason = (e: unknown) => e instanceof Error ? e.message : String(e);

/** One owner for this vault session. Navigation away from Settings keeps it
 * alive, switching vaults disposes the socket, pending review and read cache. */
export function AgentAccessProvider({ host, children }: { host: Host; children: ReactNode }) {
  const current = useRef(host);
  const link = useRef<Connection>(undefined);
  const [mode, setMode] = useState<Access>('read');
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [proposal, setProposal] = useState<Review>();
  const [error, setError] = useState<string>();
  useLayoutEffect(() => { current.current = host; }, [host]);
  useLayoutEffect(() => () => {
    const prior = link.current;
    link.current = undefined;
    if (!prior) return;
    prior.session.close();
    prior.unlisten?.();
    void stopAgentAccess(prior.scope).catch(() => undefined);
  }, []);

  const connect = async () => {
    if (link.current || busy) return;
    setBusy(true); setError(undefined);
    const scope = crypto.randomUUID();
    const session = createSession(agentPorts(() => current.current, setProposal), mode);
    const connection: Connection = { scope, session };
    link.current = connection;
    try {
      connection.unlisten = await onAgentRequest(request => {
        if (link.current !== connection || scope !== request.scope) return;
        void session.request(request.tool, request.arguments).then(result => {
          if (link.current === connection) return replyToAgent(scope, request.serial, result);
        }).catch((err: unknown) => { if (link.current === connection) setError(reason(err)); });
      });
      if (link.current !== connection) { connection.unlisten(); return; }
      await startAgentAccess(host.context.root, scope);
      if (link.current !== connection) { await stopAgentAccess(scope); return; }
      setEnabled(true);
    } catch (e) {
      session.close(); connection.unlisten?.();
      if (link.current === connection) { link.current = undefined; setError(reason(e)); }
    } finally { setBusy(false); }
  };
  const disconnect = async () => {
    const prior = link.current;
    if (!prior || busy) return;
    setBusy(true); setError(undefined);
    prior.unlisten?.(); prior.session.close();
    try {
      await stopAgentAccess(prior.scope);
      link.current = undefined;
      setProposal(undefined); setEnabled(false);
    } catch (e) { setError(`Access stopped. Retry disconnecting the socket. ${reason(e)}`); }
    finally { setBusy(false); }
  };
  const resolve = async (approve: boolean) => {
    if (!link.current || !proposal || busy) return;
    setBusy(true); setError(undefined);
    try { await link.current.session.resolve(proposal.id, approve); }
    catch (e) { setError(reason(e)); }
    finally { setBusy(false); }
  };
  const handlers = useRef({ connect, disconnect, resolve });
  useLayoutEffect(() => { handlers.current = { connect, disconnect, resolve }; });
  const triggerConnect = useCallback(() => { void handlers.current.connect(); }, []);
  const triggerDisconnect = useCallback(() => { void handlers.current.disconnect(); }, []);
  const triggerResolve = useCallback((yes: boolean) => { void handlers.current.resolve(yes); }, []);
  const vaultLabel = host.context.root.split('/').at(-1)!;
  const controls = useMemo((): Controls => ({
    name: vaultLabel,
    mode,
    modeChange: setMode,
    enabled,
    busy,
    error,
    connect: triggerConnect,
    disconnect: triggerDisconnect,
    proposal,
    resolve: triggerResolve,
  }), [vaultLabel, mode, enabled, busy, error, triggerConnect, triggerDisconnect, proposal, triggerResolve]);
  return <AccessContext value={controls}>{children}</AccessContext>;
}

/** A visible grant indicator doubles as a route to review and revoke from any tab. */
export function AgentStatus() {
  const controls = useContext(AccessContext);
  return controls?.enabled ? <ConnectedStatus controls={controls} /> : null;
}

function ConnectedStatus({ controls }: { controls: Controls }) {
  const [open, setOpen] = useState(false);
  return <>
    <button className="agent-status" type="button" onClick={() => setOpen(true)} aria-haspopup="dialog"
      aria-label={controls.proposal ? 'Review agent action' : 'Manage agent access'}
      title={`Agent access to ${controls.name} · ${controls.mode}`}>
      {controls.proposal ? 'Review action' : controls.mode === 'direct' ? 'Agent · Write' : controls.mode === 'read' ? 'Agent · Read' : 'Agent · Review'}
    </button>
    {open && <LibraryDialog title="Agent access" onClose={() => setOpen(false)}>
      <div className="add-body"><AgentAccess /></div>
    </LibraryDialog>}
  </>;
}

export function AgentAccess() {
  const controls = useContext(AccessContext);
  if (!controls) return <p>Open a vault to connect a local agent.</p>;
  const { name, enabled, mode, busy, error, proposal, resolve } = controls;
  const change = proposal?.change;
  return <section className="agent-access" aria-label="Local agent connection">
    <div className="preferences-card agent-access-card">
      <div><h3>{name}</h3><p role="status">{enabled ? 'Connected on this Mac' : 'Disconnected'}</p></div>
      <label>Access
        <select disabled={busy || enabled} value={mode} onChange={e => controls.modeChange(e.target.value as Access)}>
          <option value="read">Read only</option>
          <option value="review">Review each action</option>
          <option value="direct">Allow direct changes</option>
        </select>
      </label>
      <button type="button" className="quiet-button" disabled={busy} onClick={enabled ? controls.disconnect : controls.connect}>
        {enabled ? 'Disconnect' : 'Connect this vault'}
      </button>
    </div>
    <p>While connected, local programs running as you can request notes and data from enabled plugins, including Calendar.
      Your agent may send results to its provider. Switching vaults or quitting Epizen disconnects the session.</p>
    {mode === 'direct' && <p>Direct access can write notes, add events and control the app without a second approval. Only use this with trusted local agents.</p>}
    {error && <p role="alert">{error}</p>}
    {proposal && <section className="preferences-card agent-access-review">
      <h3>{proposal.description}</h3>
      {change?.kind === 'note' && <>
        <p>{change.path}</p>
        {change.before !== null && <details><summary>Current Markdown</summary><pre>{change.before}</pre></details>}
        <details open><summary>Proposed Markdown</summary><pre>{change.after}</pre></details>
        {change.artwork && <p>Also download the cover from {new URL(change.artwork.url).hostname}.</p>}
      </>}
      {change?.kind === 'calendar' && <p>{change.calendar} · {change.title} · {new Date(change.start).toLocaleString()} – {new Date(change.end).toLocaleString()}<br/>{change.notes}</p>}
      <button className="quiet-button" type="button" disabled={busy} onClick={() => resolve(false)}>Decline</button>
      <button className="primary-button" type="button" disabled={busy} onClick={() => resolve(true)}>Apply</button>
    </section>}
    <h3>Connect an agent</h3>
    <p>Install the bundled Epizen plugin in your desktop agent. For other local MCP clients, use stdio with Python 3
      and <code>/Applications/Epizen.app/Contents/Resources/connector/plugins/epizen/epizen.py</code>.</p>
  </section>;
}
