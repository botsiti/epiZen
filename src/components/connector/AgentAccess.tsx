import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createNote, onAgentRequest, readNote, replyToAgent, setupAgentClient, startAgentAccess, stopAgentAccess, writeNote, type SetupAgentClientId, type SetupAgentClientResult } from '../../lib/api';
import { isNotePathBusy, noteDraftState, serializeByPath } from '../../lib/saving';
import { AGENT_INSTRUCTIONS_PATH, canWriteDefaultAgentsMd, classifyAgentInstructions, defaultVaultAgentsMd, type AgentInstructionsStatus } from '../../lib/connector/agentInstructions';
import { buildClientSnippet, CLIENT_IDS, type ClientId, type ConnectorProfile } from '../../lib/connector/clientSnippets';
import type { Access, Review } from '../../lib/connector/session';
import { LibraryDialog } from '../library/LibraryDialog';
import type { Host } from './ports';
import { Select } from '../Select';
import './agentAccess.css';

type ConnectorSession = ReturnType<(typeof import('../../lib/connector/session'))['createSession']>;

interface Connection {
  scope: string;
  session: ConnectorSession;
  unlisten?: () => void;
}
interface ConnectionCheck {
  ok: boolean;
  summary: string;
  readCount?: number;
  changeCount?: number;
  appCount?: number;
}
interface Controls {
  name: string;
  mode: Access;
  modeChange: (mode: Access) => void;
  liveControl: boolean;
  liveControlChange: (allowed: boolean) => void;
  includeAgentInstructions: boolean;
  includeAgentInstructionsChange: (allowed: boolean) => void;
  enabled: boolean;
  busy: boolean;
  connect: () => void;
  disconnect: () => void;
  resolve: (accept: boolean) => void;
  testConnection: () => void;
  checkResult?: ConnectionCheck;
  agentsMdStatus: AgentInstructionsStatus;
  agentsMdBusy: boolean;
  agentsMdNote?: string;
  writeAgentsMd: (forceOverwriteCustom?: boolean) => void;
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
  const [liveControl, setLiveControl] = useState(false);
  const [includeAgentInstructions, setIncludeAgentInstructions] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [proposal, setProposal] = useState<Review>();
  const [error, setError] = useState<string>();
  const [checkResult, setCheckResult] = useState<ConnectionCheck>();
  const [agentsMdBusy, setAgentsMdBusy] = useState(false);
  const [agentsMdNote, setAgentsMdNote] = useState<string>();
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
    setBusy(true); setError(undefined); setCheckResult(undefined);
    const scope = crypto.randomUUID();
    let connection: Connection | undefined;
    try {
      const [{ createSession }, { agentPorts }] = await Promise.all([
        import('../../lib/connector/session'),
        import('./ports'),
      ]);
      const session = createSession(agentPorts(() => current.current, setProposal), mode, { liveControl, includeAgentInstructions });
      connection = { scope, session };
      link.current = connection;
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
      connection?.session.close(); connection?.unlisten?.();
      if (!connection || link.current === connection) { link.current = undefined; setError(reason(e)); }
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
      setProposal(undefined); setCheckResult(undefined); setEnabled(false);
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
  const testConnection = async () => {
    if (!link.current || busy) return;
    try {
      const handshake = await link.current.session.request('epizen_profile', { profile: 'compact', version: 2 });
      const ctx = await link.current.session.request('epizen_read', { op: 'help', args: {} });
      if (handshake.ok !== true || typeof ctx.error === 'string') {
        setCheckResult({ ok: false, summary: typeof ctx.error === 'string' ? ctx.error : 'Connector handshake failed.' });
        return;
      }
      const readCount = Array.isArray(ctx.read) ? ctx.read.length : 0;
      const changeCount = Array.isArray(ctx.change) ? ctx.change.length : 0;
      const appCount = Array.isArray(ctx.app) ? ctx.app.length : 0;
      setCheckResult({
        ok: true,
        summary: `Ready for ${typeof ctx.vault === 'string' ? ctx.vault : host.context.root.split('/').at(-1)!} · ${readCount} reads, ${changeCount} changes, ${appCount} app commands.`,
        readCount,
        changeCount,
        appCount,
      });
    } catch (e) {
      setCheckResult({ ok: false, summary: reason(e) });
    }
  };

  const vaultLabel = host.context.root.split('/').at(-1)!;
  const agentsMdStatus = classifyAgentInstructions(host.context.texts.get(AGENT_INSTRUCTIONS_PATH));
  const writeAgentsMd = async (forceOverwriteCustom = false) => {
    if (agentsMdBusy) return;
    if (isNotePathBusy(AGENT_INSTRUCTIONS_PATH)) {
      setAgentsMdNote('Finish editing AGENTS.md before updating it.');
      return;
    }
    const activeHost = current.current;
    const root = activeHost.context.root;
    setAgentsMdBusy(true);
    setAgentsMdNote(undefined);
    try {
      await serializeByPath(root, AGENT_INSTRUCTIONS_PATH, async () => {
        if (noteDraftState(AGENT_INSTRUCTIONS_PATH)) {
          setAgentsMdNote('Finish editing AGENTS.md before updating it.');
          return;
        }
        let existing: string | undefined;
        try {
          existing = await readNote(AGENT_INSTRUCTIONS_PATH, root);
        } catch (readErr: unknown) {
          const msg = reason(readErr);
          if (!/not found|no such file|does not exist|enoent|missing/i.test(msg)) {
            throw readErr;
          }
          existing = undefined;
        }
        const guard = canWriteDefaultAgentsMd(existing, forceOverwriteCustom);
        if (!guard.allowed) {
          setAgentsMdNote(guard.reason);
          return;
        }
        const template = defaultVaultAgentsMd(root.split('/').at(-1));
        if (existing === undefined) {
          await createNote(AGENT_INSTRUCTIONS_PATH, template, root);
          activeHost.upsertFile?.({ path: AGENT_INSTRUCTIONS_PATH, kind: 'note' }, template);
        } else {
          await writeNote(AGENT_INSTRUCTIONS_PATH, template, existing, root);
        }
        activeHost.saved(AGENT_INSTRUCTIONS_PATH, template);
        setAgentsMdNote(existing === undefined ? 'Created vault-root AGENTS.md.' : 'Restored default AGENTS.md.');
      });
    } catch (e) {
      setAgentsMdNote(reason(e));
    } finally {
      setAgentsMdBusy(false);
    }
  };

  const handlers = useRef({ connect, disconnect, resolve, testConnection, writeAgentsMd });
  useLayoutEffect(() => { handlers.current = { connect, disconnect, resolve, testConnection, writeAgentsMd }; });
  const triggerConnect = useCallback(() => { void handlers.current.connect(); }, []);
  const triggerDisconnect = useCallback(() => { void handlers.current.disconnect(); }, []);
  const triggerResolve = useCallback((yes: boolean) => { void handlers.current.resolve(yes); }, []);
  const triggerWriteAgentsMd = useCallback((force = false) => { void handlers.current.writeAgentsMd(force); }, []);
  const controls = useMemo((): Controls => ({
    name: vaultLabel,
    mode,
    modeChange: setMode,
    liveControl,
    liveControlChange: setLiveControl,
    includeAgentInstructions,
    includeAgentInstructionsChange: setIncludeAgentInstructions,
    testConnection: () => void handlers.current.testConnection(),
    checkResult,
    agentsMdStatus,
    agentsMdBusy,
    agentsMdNote,
    writeAgentsMd: triggerWriteAgentsMd,
    enabled,
    busy,
    error,
    connect: triggerConnect,
    disconnect: triggerDisconnect,
    proposal,
    resolve: triggerResolve,
  }), [vaultLabel, mode, liveControl, includeAgentInstructions, checkResult, agentsMdStatus, agentsMdBusy, agentsMdNote, triggerWriteAgentsMd, enabled, busy, error, triggerConnect, triggerDisconnect, proposal, triggerResolve]);
  return <AccessContext value={controls}>{children}</AccessContext>;
}

/** A visible grant indicator doubles as a route to review and revoke from any tab. */
export function AgentStatus() {
  const controls = useContext(AccessContext);
  return controls?.enabled ? <ConnectedStatus controls={controls} /> : null;
}

function ConnectedStatus({ controls }: { controls: Controls }) {
  const [open, setOpen] = useState(false);
  const label = controls.proposal
    ? 'Review action'
    : controls.mode === 'direct'
      ? (controls.liveControl ? 'Agent · Write + Live' : 'Agent · Write')
      : controls.mode === 'read'
        ? (controls.liveControl ? 'Agent · Read + Live' : 'Agent · Read')
        : (controls.liveControl ? 'Agent · Review + Live' : 'Agent · Review');
  return <>
    <button className="agent-status" type="button" onClick={() => setOpen(true)} aria-haspopup="dialog"
      aria-label={controls.proposal ? 'Review agent action' : 'Manage agent access'}
      title={`Agent access to ${controls.name} · ${controls.mode}${controls.liveControl ? ' + live control' : ''}`}>
      {label}
    </button>
    {open && <LibraryDialog title="Agent access" onClose={() => setOpen(false)}>
      <div className="add-body"><AgentAccess /></div>
    </LibraryDialog>}
  </>;
}

interface ClientSetupInfo {
  client: SetupAgentClientId;
  buttonLabel: string;
  destination: string;
}

const CLIENT_SETUP_INFO: Partial<Record<ClientId, ClientSetupInfo>> = {
  'claude-desktop': {
    client: 'claude-desktop',
    buttonLabel: 'Set up in Claude Desktop',
    destination: '~/Library/Application Support/Claude/claude_desktop_config.json',
  },
  codex: {
    client: 'codex',
    buttonLabel: 'Set up in Codex',
    destination: 'Codex CLI (~/.codex)',
  },
  cursor: {
    client: 'cursor',
    buttonLabel: 'Set up in Cursor',
    destination: '~/.cursor/mcp.json',
  },
};

type ClientSetupState =
  | { key: string; phase: 'running'; replace: boolean }
  | { key: string; phase: 'done'; result: SetupAgentClientResult }
  | { key: string; phase: 'error'; message: string; replace: boolean };

export function AgentAccess() {
  const controls = useContext(AccessContext);
  const [selectedClient, setSelectedClient] = useState<ClientId>('claude-desktop');
  const [profile, setProfile] = useState<ConnectorProfile>('compact');
  const [copied, setCopied] = useState(false);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  const [setupState, setSetupState] = useState<ClientSetupState | null>(null);
  const setupSeq = useRef(0);

  if (!controls) return <p>Open a vault to connect a local agent.</p>;
  const { name, enabled, mode, liveControl, includeAgentInstructions, busy, error, proposal, resolve, checkResult, agentsMdStatus, agentsMdBusy, agentsMdNote } = controls;
  const agentsStatusLabel = agentsMdStatus === 'custom'
    ? 'Present (custom)'
    : agentsMdStatus === 'managed'
      ? 'Present (managed)'
      : 'Not created yet';
  const change = proposal?.change;
  const snippet = buildClientSnippet(selectedClient, profile);

  const copySnippet = () => {
    void navigator.clipboard?.writeText(snippet.code).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    }).catch(() => undefined);
  };

  const setupInfo = CLIENT_SETUP_INFO[selectedClient];
  const setupKey = `${selectedClient}:${profile}`;
  const activeSetup = setupState?.key === setupKey ? setupState : null;
  const setupRunning = activeSetup?.phase === 'running';

  const runClientSetup = async (replace = false) => {
    if (!setupInfo) return;
    const seq = ++setupSeq.current;
    const key = setupKey;
    setSetupState({ key, phase: 'running', replace });
    try {
      const result = await setupAgentClient({
        client: setupInfo.client,
        profile,
        replace,
      });
      if (setupSeq.current !== seq) return;
      setSetupState({ key, phase: 'done', result });
    } catch (err) {
      if (setupSeq.current !== seq) return;
      setSetupState({ key, phase: 'error', message: reason(err), replace });
    }
  };

  return <section className="agent-access" aria-label="Local agent connection">
    <div className="preferences-card agent-access-card">
      <div><h3>{name}</h3><p role="status">{enabled ? 'Connected on this Mac' : 'Disconnected'}</p></div>
      <label>Access
        <Select
          aria-label="Access"
          disabled={busy || enabled}
          value={mode}
          onChange={(next) => controls.modeChange(next)}
          options={[
            { value: 'read', label: 'Read only' },
            { value: 'review', label: 'Review each action' },
            { value: 'direct', label: 'Allow direct changes' },
          ]}
        />
      </label>
      <label className="agent-access-toggle">
        <input
          type="checkbox"
          disabled={busy || enabled}
          checked={liveControl}
          onChange={e => controls.liveControlChange(e.target.checked)}
        />
        <span>Live app control</span>
      </label>
      <button type="button" className="quiet-button" disabled={busy} onClick={enabled ? controls.disconnect : controls.connect}>
        {enabled ? 'Disconnect' : 'Connect this vault'}
      </button>
    </div>
    {enabled && <div className="agent-access-test">
      <button type="button" className="quiet-button" disabled={busy} onClick={controls.testConnection}>
        Test connection
      </button>
      {checkResult && <span role="status" className={checkResult.ok ? 'agent-check-ok' : 'agent-check-err'}>{checkResult.summary}</span>}
    </div>}
    <p>While connected, local programs running as you can request notes and data from enabled plugins, including Calendar.
      Your agent may send results to its provider. Switching vaults or quitting Epizen disconnects the session.</p>
    {mode === 'direct' && <p>Direct access writes notes and events without a second approval. File organization still requires review. Live app control stays separate unless enabled above.</p>}
    {liveControl && <p>Live app control allows navigation, search focus, capture composer prefill and scoped refresh. Focus commands also require write access because the timer logs time in notes.</p>}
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
    <h3>Vault instructions (AGENTS.md)</h3>
    <p>Optional vault-root <code>AGENTS.md</code> shared on opt-in with connected agents as untrusted convention data (bounded to 8 KiB). Agent edits to <code>AGENTS.md</code> always require review.</p>
    <label className="agent-access-toggle">
      <input
        type="checkbox"
        disabled={busy || enabled}
        checked={includeAgentInstructions}
        onChange={e => controls.includeAgentInstructionsChange(e.target.checked)}
      />
      <span>Share AGENTS.md with connected agents</span>
    </label>
    <div className="preferences-card agent-instructions-card">
      <div>
        <strong>AGENTS.md</strong>
        <p role="status" className="agent-instructions-status">{agentsStatusLabel}</p>
      </div>
      {!confirmOverwrite ? (
        <button
          type="button"
          className="quiet-button"
          disabled={agentsMdBusy}
          onClick={() => {
            if (agentsMdStatus === 'custom') {
              setConfirmOverwrite(true);
            } else {
              controls.writeAgentsMd(false);
            }
          }}
        >
          {agentsMdStatus === 'missing' ? 'Create AGENTS.md' : 'Restore AGENTS.md'}
        </button>
      ) : (
        <div className="agent-instructions-confirm">
          <span>Overwrite your custom AGENTS.md with the default template?</span>
          <button type="button" className="quiet-button" disabled={agentsMdBusy} onClick={() => setConfirmOverwrite(false)}>
            Cancel
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={agentsMdBusy}
            onClick={() => {
              setConfirmOverwrite(false);
              controls.writeAgentsMd(true);
            }}
          >
            Overwrite AGENTS.md
          </button>
        </div>
      )}
    </div>
    {agentsMdNote && <p role="status" className="agent-instructions-note">{agentsMdNote}</p>}
    <h3>Connect an agent</h3>
    <p>Choose your local MCP client and tool profile. Compact uses 3 grouped tools (~56% fewer cold schema tokens) while Default keeps the 5-tool v1 contract.</p>
    <div className="preferences-card agent-client-card">
      <div className="agent-client-controls">
        <div className="agent-client-tabs" role="tablist" aria-label="MCP client">
          {CLIENT_IDS.map((id) => {
            const info = buildClientSnippet(id, profile);
            return <button
              key={id}
              type="button"
              role="tab"
              aria-selected={selectedClient === id}
              className={selectedClient === id ? 'quiet-button is-active' : 'quiet-button'}
              onClick={() => { setSelectedClient(id); setCopied(false); }}
            >
              {info.label}
            </button>;
          })}
        </div>
        <label>Profile
          <Select
            aria-label="Profile"
            value={profile}
            align="end"
            onChange={(next) => { setProfile(next); setCopied(false); }}
            options={[
              { value: 'compact', label: 'Compact (3 tools)' },
              { value: 'default', label: 'Default (5 tools · v1)' },
            ]}
          />
        </label>
      </div>
      <p className="agent-client-note">{snippet.note}</p>
      <pre className="agent-client-code"><code>{snippet.code}</code></pre>
      <div className="agent-client-actions">
        {setupInfo && <span className="agent-client-destination">Destination: <code>{setupInfo.destination}</code></span>}
        <div className="agent-client-buttons">
          <button type="button" className="quiet-button" onClick={copySnippet}>
            {copied ? 'Copied' : snippet.format === 'json' ? 'Copy JSON' : 'Copy command'}
          </button>
          {setupInfo && (
            <button
              type="button"
              className="primary-button"
              disabled={setupRunning}
              onClick={() => { void runClientSetup(false); }}
            >
              {setupRunning ? 'Setting up…' : setupInfo.buttonLabel}
            </button>
          )}
        </div>
      </div>
      {activeSetup?.phase === 'done' && activeSetup.result.outcome !== 'conflict' && (
        <div role="status" className="agent-client-feedback">
          <p className="agent-client-feedback-summary">{activeSetup.result.summary}</p>
          {activeSetup.result.backupCreated && (
            <p className="agent-client-feedback-detail">A private backup of the previous file was saved alongside it.</p>
          )}
          {activeSetup.result.restartHint && (
            <p className="agent-client-feedback-detail">{activeSetup.result.restartHint}</p>
          )}
        </div>
      )}
      {activeSetup?.phase === 'done' && activeSetup.result.outcome === 'conflict' && (
        <div role="status" className="agent-client-conflict">
          <p className="agent-client-feedback-summary">{activeSetup.result.conflictDetail ?? activeSetup.result.summary}</p>
          <div className="agent-client-conflict-actions">
            <button type="button" className="quiet-button" disabled={setupRunning} onClick={() => setSetupState(null)}>
              Cancel
            </button>
            <button type="button" className="primary-button" disabled={setupRunning} onClick={() => { void runClientSetup(true); }}>
              Replace existing setup
            </button>
          </div>
        </div>
      )}
      {activeSetup?.phase === 'error' && (
        <div role="alert" className="agent-client-error">
          <p className="agent-client-feedback-summary">{activeSetup.message}</p>
          <button type="button" className="quiet-button" disabled={setupRunning} onClick={() => { void runClientSetup(activeSetup.replace); }}>
            Retry
          </button>
        </div>
      )}
    </div>
  </section>;
}
