import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import * as api from '../../lib/api';
import { flushAll } from '../../lib/saving';
import { DEFAULT_ASSISTANT } from '../../lib/assistant/types';
import type { Project, ProjectInventory, ProjectItem } from '../../lib/projects';
import BusinessWorkspace from './BusinessWorkspace';

vi.mock('../../lib/api', () => ({
  projectCatalog: vi.fn(), projectChange: vi.fn(), projectDocument: vi.fn(), projectInventory: vi.fn(),
  projectTransfer: vi.fn(), projectReveal: vi.fn(), assistantConnection: vi.fn(), assistantRespond: vi.fn(),
}));
const second: Project = {
  id: 'B', details: { name: 'Studio', business: 'Films', category: 'studio', phase: 'active', pinned: false, brief: 'A documentary', next: 'Prepare a script' },
  sources: [{ id: 'root', name: 'Studio', path: '/synthetic/Studio', folder: true }], shared: false, documents: {},
};
const first: Project = { ...second, id: 'A', details: { ...second.details, business: 'Tools', category: 'software', name: 'Atlas', brief: 'A search app', next: '' } };
const catalog = { revision: 1, projects: [second, first] };
const note: ProjectItem = { id: 'file', name: 'AGENTS.md', relative: 'AGENTS.md', source: 'root', available: true, preview: true,
  bytes: 42, modified: null, providers: [], kind: 'instruction', linked: false };
const skill: ProjectItem = { ...note, id: 'skill', name: 'report', relative: '.agents/skills/report/SKILL.md', kind: 'skill', providers: ['Agents', 'Claude'] };
const inventory: ProjectInventory = { items: [note, skill], limited: false, problems: {} };
const button = (name: string) => screen.findByRole('button', { name });

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.projectCatalog).mockResolvedValue(catalog);
  vi.mocked(api.projectInventory).mockResolvedValue(inventory);
  vi.mocked(api.projectDocument).mockResolvedValue({ text: 'Approved content', fingerprint: 'version' });
});

function setup() {
  const life = vi.fn(), settings = vi.fn();
  const user = userEvent.setup();
  render(<BusinessWorkspace root="test" onLife={life} assistant={{ ...DEFAULT_ASSISTANT, enabled: true }} agentStatus={null} onSettings={settings}/>);
  return { user, life, settings };
}

it('links only after a picker, supports cancellation and handles changed and unavailable catalogs', async () => {
  vi.mocked(api.projectCatalog).mockRejectedValueOnce('List unavailable').mockResolvedValueOnce({ projects: [], revision: 0 });
  const { user, life } = setup();
  expect(await screen.findByRole('alert')).toHaveTextContent('List unavailable');
  await user.click(await button('Refresh'));
  await user.click(await screen.findByTestId('new-project'));
  expect(api.projectChange).not.toHaveBeenCalled();
  vi.mocked(api.projectChange).mockResolvedValueOnce({ projects: [], revision: 0 }).mockRejectedValueOnce('Catalog changed')
    .mockResolvedValueOnce({ projects: [first], revision: 1 });
  await user.click(await button('Choose files…'));
  expect(api.projectChange).toHaveBeenLastCalledWith('test', 0, { type: 'link', folders: false });
  await user.click(await button('Choose folders…'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Catalog changed');
  await user.click(await button('Choose folders…'));
  expect(await button('Read AGENTS.md')).toBeVisible();
  expect(api.projectChange).toHaveBeenCalledTimes(3);
  await user.click(await button('Life'));
  expect(life).toHaveBeenCalledOnce();
});

it('reveals only the chosen location until there are next actions to show', async () => {
  vi.mocked(api.projectCatalog).mockResolvedValueOnce({ revision: 1, projects: [first] });
  vi.mocked(api.projectReveal).mockRejectedValueOnce('Drive offline');
  const { user } = setup();
  await user.click(await button('Show Atlas in Finder'));
  expect(api.projectReveal).toHaveBeenCalledWith('test', 'A', { source: 'root' });
  expect(await screen.findByRole('alert')).toHaveTextContent('Drive offline');
  expect(api.projectInventory).not.toHaveBeenCalled();
});

it('does not scan on launch and ignores a late inventory from an earlier project', async () => {
  let finish!: (value: ProjectInventory) => void;
  const pending = new Promise<ProjectInventory>(resolve => { finish = resolve; });
  vi.mocked(api.projectInventory).mockReturnValueOnce(pending)
    .mockResolvedValueOnce({ ...inventory, items: [], problems: { root: 'Offline' } });
  const { user } = setup();
  await button('Open Atlas');
  expect(api.projectInventory).not.toHaveBeenCalled();
  await user.click(await button('Open Atlas'));
  await user.click(await button('Studio'));
  expect(await screen.findByText(/location is offline/)).toBeVisible();
  await act(async () => { finish(inventory); await pending; });
  expect(screen.queryByText('AGENTS.md')).toBeNull();
  await user.click(await button('Review sources'));
  expect(await screen.findByText('Offline')).toBeVisible();
  expect(api.projectDocument).not.toHaveBeenCalled();
});

it('keeps unsaved project edits visible after a failed save and retries the same revision', async () => {
  const { user } = setup();
  vi.mocked(api.projectChange).mockRejectedValueOnce('Folder busy')
    .mockResolvedValueOnce({ revision: 2, projects: [{ ...first, details: { ...first.details, name: 'Map' } }] });
  await user.click(await button('Open Atlas'));
  await user.click(await button('Edit'));
  const name = screen.getByLabelText('Project name');
  await user.clear(name);
  await user.type(name, 'Map');
  await act(async () => { await expect(flushAll()).rejects.toThrow('A save failed'); });
  expect(screen.getByRole('alert')).toHaveTextContent('Save your project edits');
  await user.click(await button('Save changes'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Folder busy');
  expect(name).toHaveValue('Map');
  await user.click(await button('Save changes'));
  expect(await screen.findByRole('heading', { name: 'Map' })).toBeVisible();
  await expect(flushAll()).resolves.toEqual([]);
  expect(api.projectChange).toHaveBeenLastCalledWith('test', 1, { type: 'edit', project: 'A', details: { ...first.details, name: 'Map' } });
});

it('reviewing a question never sends it, uses exactly the reviewed sources and grants no connector access', async () => {
  vi.mocked(api.projectCatalog).mockResolvedValueOnce({ revision: 1, projects: [
    { ...first, tasks: [{ id: 'todo', title: 'Private checklist entry', due: '2027-01-02', done: false }] }, second,
  ] });
  const { user } = setup();
  vi.mocked(api.assistantConnection).mockResolvedValue({ configured: true });
  vi.mocked(api.assistantRespond).mockResolvedValue({ output: [{ type: 'function_call', name: 'answer_project_question',
    call_id: 'p', arguments: JSON.stringify({ answer: 'Use samples.', sources: [1] }) }] });
  await user.click(await button('Open Atlas'));
  await user.click(await button('Read AGENTS.md'));
  await user.click(await button('Ask…'));
  await user.type(screen.getByLabelText('Question'), 'How do I test?');
  await user.click(await button('Review question'));
  await button('Send to Codex');
  expect(api.assistantRespond).not.toHaveBeenCalled();
  vi.mocked(api.projectDocument).mockResolvedValue({ text: 'New private content', fingerprint: 'new' });
  await user.click(await button('Send to Codex'));
  expect(await screen.findByTestId('project-answer')).toHaveTextContent('Use samples.');
  const request = JSON.stringify(vi.mocked(api.assistantRespond).mock.calls[0]![0]);
  expect(request).toContain('Approved content');
  expect(request).not.toMatch(/New private|report|synthetic|documentary|Private checklist entry|2027-01-02/);
  expect(api.projectChange).not.toHaveBeenCalled();
});

it('pastes an internal selection only after review, refuses stale copies and leaves source data untouched', async () => {
  const { user } = setup();
  vi.mocked(api.projectTransfer).mockResolvedValueOnce({ review: 'reviewed', files: ['SKILL.md'], destination: '/test/Studio/.agents/skills/report',
    bytes: 20, copied: false, executables: 0 }).mockRejectedValueOnce('Source changed');
  await user.click(await button('Open Atlas'));
  await user.click(screen.getByTestId('project-tab-skills'));
  const action = await button('Read report');
  action.focus();
  await user.keyboard('{Meta>}c{/Meta}');
  await user.click(await button('Studio'));
  await user.click(await button('Paste here…'));
  expect(api.projectTransfer).not.toHaveBeenCalled();
  await user.click(await button('Review copy'));
  const plan = within(await screen.findByRole('dialog'));
  expect(await plan.findByText('SKILL.md')).toBeVisible();
  expect(api.projectTransfer).toHaveBeenCalledTimes(1);
  await user.click(await button('Confirm copy'));
  expect(await plan.findByRole('alert')).toHaveTextContent('Source changed');
  expect(api.projectTransfer).toHaveBeenLastCalledWith('test', { from: 'A', to: 'B', item: 'skill', destination: 'agents', review: 'reviewed' });
  expect(screen.queryByText('Confirm copy')).toBeNull();
  expect(api.projectChange).not.toHaveBeenCalled();
});
