import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { recentVaults, type RecentVault } from '../../lib/api';
import { PreferenceIcon } from '../settings/icons';
import { Layer } from '../Layer';
import './vaultManager.css';

export type VaultOperation =
  | { kind: 'open' }
  | { kind: 'recent'; root: string }
  | { kind: 'create'; name: string }
  | { kind: 'rename'; root: string; name: string }
  | { kind: 'move'; root: string };

interface Props {
  current?: string;
  startCreating: boolean;
  requestedRoot?: string;
  onClose: () => void;
  onRun: (operation: VaultOperation) => Promise<boolean>;
}

export function VaultManager({ current, startCreating, requestedRoot, onClose, onRun }: Props) {
  const heading = useId();
  const field = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  const [entries, setEntries] = useState<RecentVault[]>();
  const [selected, select] = useState(current);
  const [mode, setMode] = useState<'create' | 'rename' | undefined>(startCreating ? 'create' : undefined);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [listError, setListError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const entry = entries?.find(({ root }) => root === selected) ?? entries?.[0];

  useLayoutEffect(() => {
    const node = dialog.current;
    const previous = document.activeElement;
    if (node?.showModal) node.showModal();
    else node?.setAttribute('open', '');
    node?.querySelector('h1')?.focus({ preventScroll: true });
    return () => {
      node?.close?.();
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => { input.current?.focus(); input.current?.select(); }, [mode]);
  useEffect(() => {
    let active = true;
    void recentVaults().then((value) => {
      if (active) { setEntries(value); setListError(''); }
    }).catch((reason: unknown) => { if (active) setListError(String(reason)); });
    return () => { active = false; };
  }, [attempt]);

  function chooseMode(next: typeof mode) {
    setError('');
    setName(next === 'rename' ? entry?.name ?? '' : '');
    setMode(next);
  }

  async function run(operation: VaultOperation) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      if (!await onRun(operation)) return;
      if (operation.kind === 'move' || operation.kind === 'rename') {
        setMode(undefined);
        const next = await recentVaults();
        setEntries(next);
        if (entry) select(next[entries?.indexOf(entry) ?? 0]?.root);
      } else onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const openRequested = useEffectEvent((root: string) => void run({ kind: 'recent', root }));
  useEffect(() => {
    if (!requestedRoot) return;
    const start = setTimeout(() => openRequested(requestedRoot), 0);
    return () => clearTimeout(start);
  }, [requestedRoot]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (mode === 'create') void run({ kind: 'create', name });
    if (mode === 'rename' && entry) void run({ kind: 'rename', root: entry.root, name });
  }

  return <Layer><dialog ref={dialog} className="vault-manager" data-testid="vault-manager" aria-modal="true" aria-labelledby={heading}
    onCancel={(event) => { event.preventDefault(); if (!busy) { if (mode) chooseMode(undefined); else onClose(); } }}
    onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation(); }}
    onClick={(event) => { if (event.target === dialog.current && !busy) onClose(); }}>
    <div className="vault-manager-frame">
      <header className="vault-manager-header">
        <img src="/brand/epizen.png" width="32" height="32" alt="" />
        <h1 id={heading} tabIndex={-1}>Vaults</h1>
        <button type="button" className="icon-button" aria-label="Close vaults" disabled={busy} onClick={onClose}><PreferenceIcon name="remove" /></button>
      </header>
      <div className="vault-manager-columns">
        <section className="vault-manager-recents" aria-labelledby={heading + '-recent'}>
          <h2 id={heading + '-recent'}>Recent vaults</h2>
          {listError ? <p role="alert">{listError} <button type="button" className="quiet-button" onClick={() => setAttempt(attempt + 1)}>Retry</button></p>
            : !entries ? <p role="status">Loading vaults…</p>
            : !entries.length ? <p>Vaults you open appear here.</p>
            : <ul>{entries.map((vault) => <li key={vault.root}>
              <button type="button" className="vault-manager-row" aria-pressed={entry?.root === vault.root} aria-label={`${vault.name}, ${vault.root}${vault.root === current ? `, currently open` : ''}`} title={vault.root} disabled={busy}
                onClick={() => { select(vault.root); chooseMode(undefined); }}>
                <PreferenceIcon name="files" />
                <span><strong>{vault.name}</strong><small>{vault.root.slice(0, vault.root.lastIndexOf('/')) || '/'}</small></span>
                {vault.root === current && <span className="vault-manager-current" title="Currently open" aria-hidden="true" />}
              </button>
            </li>)}</ul>}
        </section>
        <section className="vault-manager-content" aria-label={mode ? 'Vault folder' : 'Vault actions'}>
          {mode ? <form onSubmit={submit} className="vault-manager-form">
            <h2>{mode === 'create' ? 'Create a vault' : 'Rename vault'}</h2>
            <p>{mode === 'create' ? 'Give your vault a name, then choose where to create its folder.' : 'Change the name of the folder on this Mac.'}</p>
            <label htmlFor={field}>Folder name</label>
            <input ref={input} id={field} value={name} onChange={(event) => setName(event.target.value)} disabled={busy} required />
            <div className="vault-manager-controls">
              <button type="submit" className="vault-manager-primary" disabled={busy || !name.trim() || (mode === 'rename' && name.trim() === entry?.name)}>
                {mode === 'create' ? 'Choose Location…' : 'Rename Folder'}
              </button>
              <button type="button" className="quiet-button" disabled={busy} onClick={() => chooseMode(undefined)}>Cancel</button>
            </div>
          </form> : <>
            <div className="vault-manager-actions">
              <button type="button" disabled={busy} onClick={() => void run({ kind: 'open' })}>
                <PreferenceIcon name="folder" /><span><strong>Open Folder…</strong><small>Choose a folder of Markdown notes.</small></span><PreferenceIcon name="configure" />
              </button>
              <button type="button" disabled={busy} onClick={() => chooseMode('create')}>
                <PreferenceIcon name="plus" /><span><strong>New Vault…</strong><small>Create a folder for a new vault.</small></span><PreferenceIcon name="configure" />
              </button>
            </div>
            {entry && <div className="vault-manager-selection">
              <h2>{entry.name}</h2>
              <p title={entry.root}>{entry.root}</p>
              <div className="vault-manager-controls">
                {entry.root !== current && <button type="button" className="vault-manager-primary" disabled={busy} onClick={() => void run({ kind: 'recent', root: entry.root })}>Open Vault</button>}
                <button type="button" className="quiet-button" disabled={busy} onClick={() => chooseMode('rename')}>Rename…</button>
                <button type="button" className="quiet-button" disabled={busy} onClick={() => void run({ kind: 'move', root: entry.root })}>Move…</button>
              </div>
            </div>}
          </>}
          {busy && <p className="vault-manager-feedback" role="status">Working with vault…</p>}
          {error && <p className="vault-manager-feedback form-error" role="alert">{error}</p>}
        </section>
      </div>
    </div>
  </dialog></Layer>;
}
