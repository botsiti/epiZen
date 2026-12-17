import { flushAll } from './lib/saving';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from './App';
import type { Settings } from './lib/api';

afterEach(async () => {
  // Let effect cleanups unsubscribe while the event bridge is still installed.
  await act(async () => {
    cleanup();
    await Promise.resolve();
  });
  clearMocks();
});

it('keeps the live workspace when an appearance save returns older plugin settings', async () => {
  const root = '/fixture/demo';
  const saved = { lastVault: root, appearance: { theme: 'Nord' }, vaults: { [root]: { complete: true, plugins: { library: true, calendar: false } } } };
  const appearancePatches: Settings[] = [];
  let vaultReads = 0;
  mockIPC((command, args) => {
    switch (command) {
      case 'vault_status':
        vaultReads++;
        return { state: 'open', root, name: 'Demo' };
      case 'read_vault_snapshot': return { files: [], notes: [], folders: [] };
      case 'list_files':
      case 'read_all_notes':
      case 'list_folders':
      case 'list_wallpapers':
        return [];
      case 'get_settings':
        return saved;
      case 'update_settings': {
        const { patch } = args as { patch: Settings };
        if (patch.appearance) {
          appearancePatches.push(patch);
          // A full settings reply can predate a newer workspace preference.
          return { ...saved, ...patch, vaults: { [root]: { plugins: { library: false } } } };
        }
        return { ...saved, ...patch };
      }
    }
  }, { shouldMockEvents: true });

  // jsdom has no scrolling layout for the sidebar and active tab.
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn();
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByTestId('open-settings'));
  await user.click(await screen.findByTestId('settings-nav-appearance'));
  const tab = screen.getByTestId('workspace-tab');
  const library = screen.getByTestId('open-library');
  expect(screen.getByRole('radio', { name: 'Nord' })).toBeChecked();
  await user.click(screen.getByRole('radio', { name: 'Matrix' }));
  await act(async () => { await flushAll(); });
  await screen.findByText('Appearance saved for the whole app.');
  expect(document.documentElement).toHaveAttribute('data-color-theme', 'Matrix');
  expect(appearancePatches.map(Object.keys)).toEqual([['appearance']]);
  expect(screen.getByTestId('sidebar-vault')).toHaveTextContent('Demo');
  expect(screen.getByTestId('workspace-tab')).toBe(tab);
  expect(screen.getByTestId('open-library')).toBe(library);
  expect(screen.queryByTestId('open-calendar')).toBeNull();
  expect(vaultReads).toBe(1);
});
