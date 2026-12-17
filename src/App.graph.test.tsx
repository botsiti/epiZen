import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from './App';
import type { Settings } from './lib/api';
import { flushAll } from './lib/saving';

afterEach(async () => { await act(async () => { cleanup(); await Promise.resolve(); }); clearMocks(); });

it('filters the graph, retries a preference save, opens an unresolved-note draft and explores a note locally', async () => {
  const root = '/test/graph', settings: Settings = { vaults: { [root]: { complete: true, plugins: { graph: true } } } };
  const texts = new Map([['Atlas.md', '[[Drafts/Next]] [[East]] #maps ![[Photo.png]]'], ['East.md', '[[West]]'],
    ['West.md', 'West'], ['Hidden.md', 'Private']]);
  const files = [...texts.keys()].map(path => ({path, kind: 'note'})).concat([{ path: 'Photo.png', kind: 'image' }]);
  let reject = true;
  const writeNote = vi.fn();
  mockIPC((command, payload) => {
    const args = payload as { path: string; patch: Settings };
    switch (command) {
      case 'vault_status': return { state: 'open', root, name: 'Test', graphExclusions: ['Hidden.md'] };
      case 'read_vault_snapshot': return { files, folders: [], notes: [...texts].map(([path, text]) => ({ path, text })) };
      case 'list_files': return files;
      case 'list_folders': case 'list_wallpapers': return [];
      case 'read_all_notes': return [...texts].map(([path,text]) => ({path,text}));
      case 'read_note': return texts.get(args.path);
      case 'get_settings': return structuredClone(settings);
      case 'update_settings':
        if (Object.keys(args.patch).some(k => k.startsWith('graphViews:')) && reject) throw new Error('Preferences busy');
        Object.assign(settings, args.patch); return structuredClone(settings);
      case 'write_note': case 'create_note': writeNote(); break;
    }
  }, { shouldMockEvents: true });
  Element.prototype.scrollIntoView = vi.fn(); Element.prototype.scrollTo = vi.fn();
  const user = userEvent.setup();
  render(<App />);
  await user.click(await screen.findByTestId('open-graph'));
  const graph = await screen.findByTestId('graph');
  expect(graph).toHaveAttribute('data-nodes','3');
  await user.click(screen.getByRole('button', {name:'Graph settings'}));
  await user.click(screen.getByRole('switch', {name:'Existing files only'}));
  expect(graph).toHaveAttribute('data-nodes','4');
  await act(async () => { await flushAll('preferences'); });
  expect(screen.getByRole('alert')).toHaveTextContent('Preferences busy');
  await user.keyboard('{Escape}'); reject = false;
  await user.click(screen.getByRole('button', {name:'Retry'}));
  await act(async () => { await flushAll('preferences'); });
  expect(settings['graphViews:' + root]).toMatchObject({ global: { existingOnly: false }, local: { existingOnly: true } });
  await user.type(screen.getByRole('searchbox', {name:'Find a note'}), 'Next{Enter}');
  expect(await screen.findByTestId('new-note-name')).toHaveValue('Next');
  expect(screen.getByTestId('new-note-folder')).toHaveValue('Drafts');
  expect(writeNote).not.toHaveBeenCalled();
  fireEvent.contextMenu(screen.getByRole('button', {name:'Atlas'}), {clientX:80,clientY:120});
  await user.click(await screen.findByRole('menuitem', {name:'Open local graph'}));
  expect(await screen.findByTestId('graph')).toHaveAttribute('data-center','Atlas.md');
  expect(screen.getByTestId('graph')).toHaveAttribute('data-nodes','2');
  await user.click(screen.getByRole('button', {name:'Local graph settings'}));
  fireEvent.change(screen.getByRole('slider', {name:/depth/i}), {target:{value:'2'}});
  await waitFor(() => expect(screen.getByTestId('graph')).toHaveAttribute('data-nodes','3'));
  expect(writeNote).not.toHaveBeenCalled();
});
