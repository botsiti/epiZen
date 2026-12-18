/* @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recentVaults } from '../../lib/api';
import { VaultManager } from './VaultManager';

vi.mock('../../lib/api', () => ({ recentVaults: vi.fn() }));

beforeEach(() => vi.mocked(recentVaults).mockResolvedValue([
  { root: '/Work/Journal', name: 'Journal' },
  { root: '/Personal/Journal', name: 'Journal' },
]));
afterEach(cleanup);

it('distinguishes same-name vaults by path and retains the selection when a switch fails', async () => {
  const user = userEvent.setup();
  const onRun = vi.fn().mockRejectedValueOnce('Save or recover your unsaved changes before switching vaults.').mockResolvedValueOnce(true);
  const onClose = vi.fn();
  render(<VaultManager current="/Work/Journal" startCreating={false} onRun={onRun} onClose={onClose} />);
  await user.click(await screen.findByRole('button', { name: 'Journal, /Personal/Journal' }));
  await user.click(screen.getByRole('button', { name: 'Open Vault' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Save or recover');
  expect(onRun).toHaveBeenCalledWith({ kind: 'recent', root: '/Personal/Journal' });
  expect(onClose).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Open Vault' }));
  expect(onClose).toHaveBeenCalledOnce();
});

it('keeps the chosen name if the user cancels the location picker', async () => {
  const user = userEvent.setup();
  const onRun = vi.fn().mockResolvedValue(false);
  const onClose = vi.fn();
  render(<VaultManager startCreating onRun={onRun} onClose={onClose} />);
  const field = screen.getByRole('textbox', { name: 'Folder name' });
  await user.type(field, 'My research');
  await user.click(screen.getByRole('button', { name: 'Choose Location…' }));
  expect(onRun).toHaveBeenCalledWith({ kind: 'create', name: 'My research' });
  expect(field).toHaveValue('My research');
  expect(onClose).not.toHaveBeenCalled();
});
