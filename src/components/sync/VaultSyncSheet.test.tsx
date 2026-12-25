import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VaultSyncSheet } from './VaultSyncSheet';

const mocks = vi.hoisted(() => ({
  gitSyncStatus: vi.fn(),
  gitSyncConnect: vi.fn(),
  gitSyncDisconnect: vi.fn(),
  gitSyncNow: vi.fn(),
  gitSyncPull: vi.fn(),
  gitSyncPush: vi.fn(),
  mobileVaultLocations: vi.fn(),
  openMobileVault: vi.fn(),
  pickVault: vi.fn(),
}));

vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return {
    ...actual,
    gitSyncStatus: mocks.gitSyncStatus,
    gitSyncConnect: mocks.gitSyncConnect,
    gitSyncDisconnect: mocks.gitSyncDisconnect,
    gitSyncNow: mocks.gitSyncNow,
    gitSyncPull: mocks.gitSyncPull,
    gitSyncPush: mocks.gitSyncPush,
    mobileVaultLocations: mocks.mobileVaultLocations,
    openMobileVault: mocks.openMobileVault,
    pickVault: mocks.pickVault,
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.gitSyncStatus.mockResolvedValue({
    connected: false,
    hasToken: false,
    conflicts: [],
    pendingLocalChanges: 0,
  });
  mocks.mobileVaultLocations.mockResolvedValue([
    {
      id: 'documents',
      label: 'On My iPhone (Documents)',
      path: '/var/mobile/Documents/Epizen Vault',
      kind: 'documents',
      exists: true,
      active: true,
    },
    {
      id: 'icloud',
      label: 'iCloud Drive',
      path: '/var/mobile/iCloud/Epizen Vault',
      kind: 'icloud',
      exists: false,
      active: false,
    },
  ]);
});

afterEach(() => {
  cleanup();
});

describe('VaultSyncSheet', () => {
  it('connects a GitHub repo and triggers sync with conflict reporting', async () => {
    mocks.gitSyncConnect.mockResolvedValue({
      connected: true,
      owner: 'acme',
      repo: 'vault-notes',
      branch: 'main',
      hasToken: true,
      conflicts: [],
      pendingLocalChanges: 1,
    });
    mocks.gitSyncNow.mockResolvedValue({
      pulled: 1,
      pushed: 1,
      deletedLocal: 0,
      conflicts: ['Daily/2026-12-20 (conflict 2026-12-20-1200).md'],
      syncedAt: '2026-12-20T12:00:00Z',
    });

    const onSynced = vi.fn();
    render(<VaultSyncSheet open vaultName="Epizen Vault" isMobile onClose={() => {}} onSynced={onSynced} />);

    await waitFor(() => expect(screen.getByTestId('vault-location-icloud')).toBeInTheDocument());

    fireEvent.change(screen.getByLabelText('GitHub repository'), { target: { value: 'acme/vault-notes' } });
    fireEvent.change(screen.getByLabelText(/Personal Access Token/i), { target: { value: 'github_pat_demo' } });
    fireEvent.click(screen.getByTestId('git-sync-connect'));

    await waitFor(() => expect(mocks.gitSyncConnect).toHaveBeenCalledWith('acme', 'vault-notes', 'main', 'github_pat_demo'));
    await waitFor(() => expect(screen.getByTestId('git-sync-now')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('git-sync-now'));
    await waitFor(() => expect(mocks.gitSyncNow).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByTestId('vault-sync-feedback').textContent).toContain('1 conflict copy saved'),
    );
    expect(onSynced).toHaveBeenCalled();
  });

  it('switches to an iCloud Drive vault location on tap', async () => {
    mocks.openMobileVault.mockResolvedValue({
      state: 'open',
      name: 'Epizen Vault',
      root: '/var/mobile/iCloud/Epizen Vault',
    });
    const onVaultChanged = vi.fn();
    render(<VaultSyncSheet open vaultName="Epizen Vault" isMobile onClose={() => {}} onVaultChanged={onVaultChanged} />);

    const icloudBtn = await screen.findByTestId('vault-location-icloud');
    fireEvent.click(icloudBtn);

    await waitFor(() => expect(mocks.openMobileVault).toHaveBeenCalledWith('/var/mobile/iCloud/Epizen Vault'));
    expect(onVaultChanged).toHaveBeenCalledWith({
      state: 'open',
      name: 'Epizen Vault',
      root: '/var/mobile/iCloud/Epizen Vault',
    });
  });
});

import { isVaultOperationActive, runBackgroundWrite } from '../../lib/saving';

describe('VaultSyncSheet operation gate and awaited refresh', () => {
  it('awaits onSynced inside the root-scoped gate and blocks background writes until refresh finishes', async () => {
    mocks.gitSyncStatus.mockResolvedValue({
      connected: true,
      owner: 'bats',
      repo: 'notes',
      branch: 'main',
      hasToken: true,
      conflicts: [],
    });
    mocks.mobileVaultLocations.mockResolvedValue([]);
    mocks.gitSyncNow.mockResolvedValue({
      pulled: 1,
      pushed: 0,
      deletedLocal: 0,
      conflicts: [],
      skipped: [],
      warnings: [],
    });

    let finishRefresh!: () => void;
    let gateHeldDuringRefresh = false;
    let bgSkippedDuringRefresh = false;
    const onSynced = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          gateHeldDuringRefresh = isVaultOperationActive('/vault-sync-test');
          void runBackgroundWrite('/vault-sync-test', () => Promise.resolve('nope')).then((res) => {
            bgSkippedDuringRefresh = res.status === 'skipped';
          });
          finishRefresh = resolve;
        }),
    );

    render(
      <VaultSyncSheet
        open
        vaultName="Notes"
        vaultRoot="/vault-sync-test"
        onClose={() => {}}
        onSynced={onSynced}
      />,
    );

    const syncBtn = await screen.findByTestId('git-sync-now');
    fireEvent.click(syncBtn);

    await waitFor(() => expect(onSynced).toHaveBeenCalledTimes(1));
    expect(gateHeldDuringRefresh).toBe(true);
    // Sync button stays busy and feedback is not finalized until onSynced resolves.
    expect(syncBtn).toBeDisabled();

    finishRefresh();
    await waitFor(() =>
      expect(screen.getByTestId('vault-sync-feedback').textContent).toContain('Pulled 1'),
    );
    expect(bgSkippedDuringRefresh).toBe(true);
    expect(isVaultOperationActive('/vault-sync-test')).toBe(false);
  });
});
