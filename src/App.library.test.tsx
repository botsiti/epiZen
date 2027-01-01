import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from './App';
import type { Settings } from './lib/api';

afterEach(async () => { await act(async () => { cleanup(); await Promise.resolve(); }); clearMocks(); });

it('opens and indexes a newly saved album without a full vault rescan', async () => {
  const root = '/fixture/library';
  const notes = new Map([['Existing.md', 'Keep this file.']]);
  const settings: Settings = { vaults: { [root]: { complete: true, autoCreateDaily: false, plugins: { library: true } } } };
  const scans = vi.fn();
  mockIPC((command, args) => {
    const { path, text, patch } = args as { path: string; text: string; patch: Settings };
    switch (command) {
      case 'vault_status': return { state: 'open', root, name: 'Test' };
      case 'project_catalog': return { revision: 0, projects: [] };
      case 'read_vault_snapshot':
        scans();
        return {
          files: [...notes.keys()].map(path => ({ path, kind: 'note' })),
          folders: [], notes: [...notes].map(([path, text]) => ({ path, text })),
        };
      case 'list_files': scans(); return [...notes.keys()].map(path => ({ path, kind: 'note' }));
      case 'list_folders': scans(); return [];
      case 'read_all_notes': scans(); return [...notes].map(([path, text]) => ({ path, text }));
      case 'list_wallpapers': return [];
      case 'get_settings': return structuredClone(settings);
      case 'update_settings': return structuredClone(Object.assign(settings, patch));
      case 'read_note': return notes.get(path);
      case 'create_note':
        if (notes.has(path)) throw new Error('Already exists');
        notes.set(path, text);
    }
  }, { shouldMockEvents: true });
  Element.prototype.scrollTo = vi.fn();
  Element.prototype.scrollIntoView = vi.fn();
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByTestId('open-library'));
  const add = within(await screen.findByTestId('library-hero')).getByRole('group', { name: 'Add' });
  await user.click(within(add).getByRole('button', { name: /album/i }));
  await user.click(screen.getByTestId('add-manual'));
  await user.type(screen.getByTestId('add-title'), 'Winter Studio');
  scans.mockClear();
  await user.click(screen.getByTestId('add-save'));
  expect(await screen.findByTestId('media-page')).toHaveAttribute('data-path', 'Rating/music/Winter Studio.md');
  await user.click(await screen.findByTestId('media-library'));
  expect(await screen.findByTestId('library')).toHaveTextContent('Winter Studio');
  expect(notes.get('Existing.md')).toBe('Keep this file.');
  expect(notes.size).toBe(2);
  expect(scans).not.toHaveBeenCalled();
});
