import { useCallback, useEffect, useRef, useState } from 'react';
import { flushAll, runExclusiveVaultOperation, whenPathQueuesIdle } from '../../lib/saving';
import {
  formatSyncTimestamp,
  gitSyncConnect,
  gitSyncDisconnect,
  gitSyncNow,
  gitSyncPull,
  gitSyncPush,
  gitSyncStatus,
  locationBadge,
  mobileVaultLocations,
  normalizeBranchName,
  openMobileVault,
  parseRepoSlug,
  pickVault,
  summarizeSyncResult,
  type GitSyncStatus,
  type MobileVaultLocation,
  type VaultStatus,
} from '../../lib/sync';
import './vaultSync.css';

export interface VaultSyncSheetProps {
  open: boolean;
  vaultName?: string;
  vaultRoot?: string;
  isMobile?: boolean;
  onClose: () => void;
  onVaultChanged?: (status: VaultStatus) => Promise<void> | void;
  onSynced?: () => Promise<void> | void;
  onOpenNote?: (path: string) => void;
}

export function VaultSyncSheet({
  open,
  vaultName,
  vaultRoot,
  isMobile = false,
  onClose,
  onVaultChanged,
  onSynced,
  onOpenNote,
}: VaultSyncSheetProps) {
  const [status, setStatus] = useState<GitSyncStatus | null>(null);
  const [locations, setLocations] = useState<MobileVaultLocation[]>([]);
  const [repoInput, setRepoInput] = useState('');
  const [branchInput, setBranchInput] = useState('main');
  const [tokenInput, setTokenInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open, onClose]);

  const refresh = useCallback(async () => {
    try {
      const [syncState, vaultLocs] = await Promise.all([
        gitSyncStatus().catch(() => null),
        mobileVaultLocations().catch(() => []),
      ]);
      if (syncState) {
        setStatus(syncState);
        if (syncState.owner && syncState.repo) {
          setRepoInput(`${syncState.owner}/${syncState.repo}`);
        }
        if (syncState.branch) {
          setBranchInput(syncState.branch);
        }
      }
      setLocations(vaultLocs);
    } catch {
      // Keep current sheet visible even when a backend call is unavailable in tests.
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void Promise.all([
      gitSyncStatus().catch(() => null),
      mobileVaultLocations().catch(() => []),
    ]).then(([syncState, vaultLocs]) => {
      if (!active) return;
      setFeedback(null);
      if (syncState) {
        setStatus(syncState);
        if (syncState.owner && syncState.repo) {
          setRepoInput(`${syncState.owner}/${syncState.repo}`);
        }
        if (syncState.branch) {
          setBranchInput(syncState.branch);
        }
      }
      setLocations(vaultLocs);
    });
    return () => {
      active = false;
    };
  }, [open]);

  if (!open) return null;

  const handleConnect = async (event: React.FormEvent) => {
    event.preventDefault();
    const parsed = parseRepoSlug(repoInput);
    if (!parsed) {
      setFeedback({ tone: 'error', text: 'Enter a valid GitHub repository such as owner/vault-notes.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const next = await gitSyncConnect(
        parsed.owner,
        parsed.repo,
        normalizeBranchName(branchInput),
        tokenInput.trim() || undefined,
      );
      setStatus(next);
      setTokenInput('');
      setFeedback({ tone: 'ok', text: `Connected to ${parsed.owner}/${parsed.repo} (${next.branch ?? 'main'}).` });
    } catch (error) {
      setFeedback({ tone: 'error', text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const next = await gitSyncDisconnect();
      setStatus(next);
      setFeedback({ tone: 'ok', text: 'Disconnected Git sync. Local notes remain untouched.' });
    } catch (error) {
      setFeedback({ tone: 'error', text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  const runSyncAction = async (kind: 'sync' | 'pull' | 'push') => {
    setBusy(true);
    setFeedback(null);
    try {
      await runExclusiveVaultOperation(
        vaultRoot,
        async () => {
          const failedFlushes = await flushAll('note');
          if (failedFlushes.length > 0) {
            setFeedback({
              tone: 'error',
              text: `Save pending edits before syncing (${failedFlushes.join(', ')}).`,
            });
            return;
          }
          await whenPathQueuesIdle(vaultRoot);
          const result =
            kind === 'pull'
              ? await gitSyncPull()
              : kind === 'push'
                ? await gitSyncPush()
                : await gitSyncNow();
          await onSynced?.();
          await refresh();
          setFeedback({ tone: 'ok', text: summarizeSyncResult(result) });
        },
        'Wait for the current vault operation to finish before syncing.',
      );
    } catch (error) {
      setFeedback({ tone: 'error', text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  const handleOpenLocation = async (location: MobileVaultLocation) => {
    setBusy(true);
    setFeedback(null);
    try {
      await runExclusiveVaultOperation(
        undefined,
        async () => {
          const failedFlushes = await flushAll();
          if (failedFlushes.length > 0) {
            setFeedback({
              tone: 'error',
              text: `Save pending edits before switching vaults (${failedFlushes.join(', ')}).`,
            });
            return;
          }
          await whenPathQueuesIdle();
          const next = await openMobileVault(location.path);
          await onVaultChanged?.(next);
          await refresh();
          setFeedback({ tone: 'ok', text: `Opened ${location.label}.` });
        },
        'Wait for the current vault operation to finish before switching vaults.',
      );
    } catch (error) {
      setFeedback({ tone: 'error', text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  const handlePickFolder = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await runExclusiveVaultOperation(
        undefined,
        async () => {
          const failedFlushes = await flushAll();
          if (failedFlushes.length > 0) {
            setFeedback({
              tone: 'error',
              text: `Save pending edits before switching vaults (${failedFlushes.join(', ')}).`,
            });
            return;
          }
          await whenPathQueuesIdle();
          const picked = await pickVault();
          if (picked) {
            await onVaultChanged?.(picked);
            await refresh();
          }
        },
        'Wait for the current vault operation to finish before switching vaults.',
      );
    } catch (error) {
      setFeedback({ tone: 'error', text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  const connected = Boolean(status?.connected);

  return (
    <div className="vault-sync-backdrop" role="presentation" onClick={onClose}>
      <section
        className="vault-sync-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Vault Sync and Storage"
        data-testid="vault-sync-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="vault-sync-header">
          <div>
            <h2 className="vault-sync-title">Vault Sync & Storage</h2>
            <p className="vault-sync-subtitle">{vaultName ? `Active vault: ${vaultName}` : 'Choose a vault or sync via GitHub'}</p>
          </div>
          <button type="button" className="vault-sync-close" aria-label="Close Vault Sync" onClick={onClose}>
            ×
          </button>
        </header>

        <div className="vault-sync-body">
          {feedback && (
            <p
              className={`vault-sync-notice ${feedback.tone === 'error' ? 'is-error' : 'is-ok'}`}
              role={feedback.tone === 'error' ? 'alert' : 'status'}
              data-testid="vault-sync-feedback"
            >
              {feedback.text}
            </p>
          )}

          <section className="vault-sync-section" aria-label="GitHub Git Sync">
            <div className="vault-sync-section-head">
              <h3>GitHub Git Sync</h3>
              <span className={`vault-sync-pill ${connected ? 'is-connected' : ''}`} data-testid="git-sync-pill">
                {connected ? `${status?.owner}/${status?.repo}` : 'Not connected'}
              </span>
            </div>

            {connected && (
              <>
                <p className="vault-sync-notice">
                  Branch <strong>{status?.branch ?? 'main'}</strong> · Last synced{' '}
                  <strong>{formatSyncTimestamp(status?.lastSyncAt)}</strong>
                  {status && status.pendingLocalChanges > 0
                    ? ` · ${status.pendingLocalChanges} local ${status.pendingLocalChanges === 1 ? 'change' : 'changes'}`
                    : ''}
                </p>
                <div className="vault-sync-actions">
                  <button
                    type="button"
                    className="vault-sync-btn is-primary"
                    disabled={busy}
                    onClick={() => void runSyncAction('sync')}
                    data-testid="git-sync-now"
                  >
                    {busy ? 'Syncing…' : 'Sync Now'}
                  </button>
                  <button
                    type="button"
                    className="vault-sync-btn"
                    disabled={busy}
                    onClick={() => void runSyncAction('pull')}
                    data-testid="git-sync-pull"
                  >
                    Pull
                  </button>
                  <button
                    type="button"
                    className="vault-sync-btn"
                    disabled={busy || !status?.hasToken}
                    onClick={() => void runSyncAction('push')}
                    data-testid="git-sync-push"
                  >
                    Push
                  </button>
                  <button
                    type="button"
                    className="vault-sync-btn"
                    disabled={busy}
                    onClick={() => void handleDisconnect()}
                    data-testid="git-sync-disconnect"
                  >
                    Disconnect
                  </button>
                </div>
              </>
            )}

            {status && status.conflicts.length > 0 && (
              <div className="vault-sync-conflicts" data-testid="git-sync-conflicts">
                <h4>Conflict copies preserved ({status.conflicts.length})</h4>
                {status.conflicts.map((path) => (
                  <div className="vault-sync-conflict-item" key={path}>
                    <span>{path}</span>
                    {onOpenNote && (
                      <button
                        type="button"
                        className="vault-sync-btn"
                        onClick={() => {
                          onOpenNote(path);
                          onClose();
                        }}
                      >
                        Open
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            <form className="vault-sync-form" onSubmit={(e) => void handleConnect(e)}>
              <div className="vault-sync-row">
                <div className="vault-sync-field">
                  <label htmlFor="vault-sync-repo">GitHub repository</label>
                  <input
                    id="vault-sync-repo"
                    type="text"
                    placeholder="owner/vault-notes"
                    value={repoInput}
                    onChange={(e) => setRepoInput(e.target.value)}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                </div>
                <div className="vault-sync-field">
                  <label htmlFor="vault-sync-branch">Branch</label>
                  <input
                    id="vault-sync-branch"
                    type="text"
                    placeholder="main"
                    value={branchInput}
                    onChange={(e) => setBranchInput(e.target.value)}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                  />
                </div>
              </div>
              <div className="vault-sync-field">
                <label htmlFor="vault-sync-token">
                  Personal Access Token (stored outside your vault, never in Markdown)
                </label>
                <input
                  id="vault-sync-token"
                  type="password"
                  placeholder={status?.hasToken ? 'Token saved (leave blank to keep)' : 'github_pat_…'}
                  value={tokenInput}
                  onChange={(e) => setTokenInput(e.target.value)}
                  autoComplete="off"
                />
              </div>
              <div className="vault-sync-actions">
                <button type="submit" className="vault-sync-btn is-primary" disabled={busy} data-testid="git-sync-connect">
                  {connected ? 'Update Connection' : 'Connect GitHub Repo'}
                </button>
              </div>
            </form>
          </section>

          <section className="vault-sync-section" aria-label="Local and iCloud Vault Folders">
            <div className="vault-sync-section-head">
              <h3>Local Folder & iCloud Drive</h3>
              {!isMobile && (
                <button type="button" className="vault-sync-btn" disabled={busy} onClick={() => void handlePickFolder()}>
                  Open Folder…
                </button>
              )}
            </div>
            <div className="vault-sync-locations" data-testid="mobile-vault-locations">
              {locations.map((loc) => (
                <button
                  key={loc.id}
                  type="button"
                  className={`vault-sync-location ${loc.active ? 'is-active' : ''}`}
                  disabled={busy}
                  onClick={() => void handleOpenLocation(loc)}
                  data-testid={`vault-location-${loc.id}`}
                >
                  <span className="vault-sync-location-meta">
                    <span className="vault-sync-location-label">{loc.label}</span>
                    <span className="vault-sync-location-path">{loc.path}</span>
                  </span>
                  <span className="vault-sync-pill">{loc.active ? 'Active' : locationBadge(loc.kind)}</span>
                </button>
              ))}
              {locations.length === 0 && (
                <p className="vault-sync-notice">
                  No local or iCloud vault locations detected yet. Use Open Folder to pick a vault.
                </p>
              )}
            </div>
          </section>
        </div>
      </section>
    </div>
  );
}
