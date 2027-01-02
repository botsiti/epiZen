import { act, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import * as api from '../../lib/api';
import { DEFAULT_ASSISTANT } from '../../lib/assistant/types';
import { flushAll } from '../../lib/saving';
import type { Project, ProjectCatalog, ProjectDetails, ProjectTask } from '../../lib/projects';
import BusinessWorkspace, { type BusinessVisit } from './BusinessWorkspace';

vi.mock('../../lib/api', () => ({
  projectCatalog: vi.fn(), projectChange: vi.fn(), projectInventory: vi.fn(), projectDocument: vi.fn(),
  assistantConnection: vi.fn(), assistantRespond: vi.fn(),
}));

const details: ProjectDetails = { name: 'Field guide', business: 'Press', phase: 'planning', category: 'general',
  brief: 'A guide to our coast.', next: 'Pick the route', pinned: false };
const guide: Project = { id: 'guide', details, documents: {}, shared: false, sources: [] };
const other: Project = { ...guide, id: 'video', details: { ...details, name: 'Film', business: 'Studio', phase: 'active' } };
const task: ProjectTask = { id: 'a', title: 'Print the postcards', done: false, due: '2026-12-31' };
const original = { ...guide, tasks: [task] };
const catalog = (projects: Project[], revision = 1): ProjectCatalog => ({ projects, revision });
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const setup = (projects = [original, other] as Project[], initial?: BusinessVisit) => {
  const life = vi.fn(), remember = vi.fn<(value: BusinessVisit) => void>();
  const user = userEvent.setup();
  vi.mocked(api.projectCatalog).mockResolvedValue(catalog(projects));
  const result = render(<BusinessWorkspace root="test" onLife={life} assistant={DEFAULT_ASSISTANT} today={new Date(2026, 11, 31)}
    onSettings={vi.fn()} initial={initial} remember={remember}/>);
  return { life, remember, user, ...result };
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.projectInventory).mockResolvedValue({ items: [], limited: false, problems: {} });
});

it('creates an unlinked, private project and can work on it without a file scan', async () => {
  vi.mocked(api.projectChange).mockResolvedValue(catalog([guide], 2));
  const { user } = setup([]);
  await user.click(await button('New project'));
  expect(await button('Create project')).toBeDisabled();
  await user.type(screen.getByLabelText('Project name'), 'Field guide');
  await user.type(within(screen.getByRole('dialog')).getByLabelText('Business'), 'Press');
  await user.type(screen.getByLabelText('Brief'), details.brief);
  await user.type(screen.getByLabelText('Next action'), details.next);
  expect(api.projectChange).not.toHaveBeenCalled();
  await user.click(await button('Create project'));
  expect(await screen.findByRole('heading', { name: 'Field guide' })).toBeVisible();
  expect(api.projectChange).toHaveBeenCalledWith('test', 1, { type: 'create', details });
  expect(screen.getByText('Private')).toBeVisible();
  await user.click(screen.getByTestId('project-tab-sources'));
  expect(await button('Link source')).toBeEnabled();
  expect(api.projectInventory).not.toHaveBeenCalled();
});

it('keeps task drafts after failed saves and uses the future date shortcut across New Year', async () => {
  const created = { ...task, due: '2027-01-01' };
  vi.mocked(api.projectChange).mockRejectedValueOnce('Volume is full').mockResolvedValueOnce(catalog([{ ...guide, tasks: [created] }], 2));
  const { user } = setup([guide]);
  await user.click(await button('Open Field guide'));
  await user.click(await button('Add task'));
  const dialog = within(screen.getByRole('dialog'));
  await user.type(dialog.getByLabelText('Task'), task.title);
  await user.type(dialog.getByLabelText('Due date'), '2027-02-29');
  expect(dialog.getByRole('button', { name: 'Add task' })).toBeDisabled();
  await user.click(dialog.getByTestId('date-picker-tomorrow'));
  expect(dialog.getByLabelText('Due date')).toHaveValue('2027-01-01');
  await act(async () => { await expect(flushAll()).rejects.toThrow('A save failed'); });
  expect(dialog.getByRole('alert')).toHaveTextContent('Save your project edits');
  await user.click(dialog.getByRole('button', { name: 'Add task' }));
  expect(await dialog.findByRole('alert')).toHaveTextContent('Volume is full');
  expect(dialog.getByLabelText('Task')).toHaveValue(task.title);
  await user.click(dialog.getByRole('button', { name: 'Add task' }));
  expect(await button('Complete ' + task.title)).toBeVisible();
  expect(api.projectChange).toHaveBeenLastCalledWith('test', 1, {
    type: 'task', project: guide.id, title: task.title, due: '2027-01-01', done: false,
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(await screen.findByText('Tomorrow')).toBeVisible();
  await expect(flushAll()).resolves.toEqual([]);
});

it('moves projects from the board with the keyboard and undoes exactly the saved change', async () => {
  const moved = { ...original, details: { ...details, phase: 'active' as const } };
  vi.mocked(api.projectChange).mockResolvedValueOnce(catalog([moved, other], 2)).mockResolvedValueOnce(catalog([original, other], 3));
  const { user } = setup();
  await user.click(await button('Board'));
  const status = screen.getByRole('combobox', { name: 'Status for Field guide' });
  status.focus();
  await user.keyboard('{Enter}{ArrowDown}{Enter}');
  const active = within(screen.getByRole('region', { name: 'Active' }));
  expect(await active.findByRole('button', { name: 'Open Field guide' })).toBeVisible();
  expect(api.projectChange).toHaveBeenCalledWith('test', 1, { type: 'edit', project: guide.id, details: moved.details });
  await user.click(await button('Undo'));
  expect(api.projectChange).toHaveBeenLastCalledWith('test', 2, { type: 'edit', project: guide.id, details });
  expect(await button('Open Field guide')).toBeVisible();
});

it('ignores external drops and uses only the project dragged from the same board', async () => {
  vi.mocked(api.projectChange).mockResolvedValueOnce(catalog([original, { ...other, details: { ...other.details, phase: 'waiting' } }], 2));
  const { user } = setup();
  await user.click(await button('Board'));
  const target = screen.getByRole('region', { name: 'Waiting' });
  const dataTransfer = { setData: vi.fn(), types: ['application/x-epizen-project'] };
  fireEvent.drop(target, { dataTransfer });
  expect(api.projectChange).not.toHaveBeenCalled();
  fireEvent.dragStart(await button('Open Film'), { dataTransfer });
  expect(dataTransfer.setData).toHaveBeenCalledWith('application/x-epizen-project', 'move');
  fireEvent.dragOver(target, { dataTransfer });
  fireEvent.drop(target, { dataTransfer });
  await within(target).findByRole('button', { name: 'Open Film' });
  expect(api.projectChange).toHaveBeenCalledExactlyOnceWith('test', 1, {
    type: 'edit', project: other.id, details: { ...other.details, phase: 'waiting' },
  });
});

it('filters by day, reschedules locally, undoes and reopens completed tasks while excluding the archive', async () => {
  const update = (patch: Partial<ProjectTask>) => ({ ...guide, tasks: [{ ...task, ...patch }] });
  const archive: Project = { ...other, details: { ...other.details, phase: 'archived' }, tasks: [{ ...task, title: 'Archived task' }] };
  vi.mocked(api.projectChange)
    .mockResolvedValueOnce(catalog([update({ due: '2027-01-01' }), archive], 2))
    .mockResolvedValueOnce(catalog([original, archive], 3))
    .mockResolvedValueOnce(catalog([update({ done: true }), archive], 4))
    .mockResolvedValueOnce(catalog([original, archive], 5));
  const { user } = setup([original, archive]);
  await screen.findByTestId('project-card');
  await user.click(screen.getByTestId('business-tasks'));
  expect(screen.queryByText('Archived task')).toBeNull();
  const next = await button(/Friday 1 January 2027, 0 tasks due/);
  const dataTransfer = { setData: vi.fn(), types: ['application/x-epizen-task'] };
  fireEvent.dragStart(await button('Edit ' + task.title), { dataTransfer });
  fireEvent.dragOver(next, { dataTransfer });
  fireEvent.drop(next, { dataTransfer });
  await button(/Friday 1 January 2027, 1 task due/);
  expect(api.projectChange).toHaveBeenLastCalledWith('test', 1, {
    type: 'task', project: guide.id, task: task.id, title: task.title, due: '2027-01-01', done: false,
  });
  await user.click(await button('Undo'));
  await user.click(await button(/Friday 1 January 2027, 0 tasks due/));
  expect(screen.queryByText(task.title)).toBeNull();
  await user.click(await button('Add task'));
  expect(screen.getByLabelText('Due date')).toHaveValue('2027-01-01');
  await user.click(await button('Cancel'));
  await user.click(await button('All dates'));
  await user.click(await button('Complete ' + task.title));
  await user.click(await button('Completed 1'));
  await user.click(await button('Reopen ' + task.title));
  await user.click(await button('Open 1'));
  expect(await button('Edit ' + task.title)).toBeVisible();
  expect(api.projectInventory).not.toHaveBeenCalled();
});

it('remembers the list, filter and project section when returning from Life and refreshes the catalog', async () => {
  const { user, remember, unmount } = setup();
  await user.click(await button('List'));
  await user.type(screen.getByLabelText('Search projects'), 'Press');
  await user.click(await button('Open Field guide'));
  await user.click(screen.getByTestId('project-tab-tasks'));
  await user.click(await button('Life'));
  unmount();
  const saved = remember.mock.calls[0]![0];
  const next = setup([original, other], saved);
  expect(await button('Complete ' + task.title)).toBeVisible();
  await next.user.click(await button('Projects'));
  expect(await button('List')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByLabelText('Search projects')).toHaveValue('Press');
  expect(screen.queryByRole('button', { name: 'Open Film' })).toBeNull();
  expect(api.projectCatalog).toHaveBeenCalledTimes(2);
});

it('jumps to a project by business name and guards against a removed project on refresh', async () => {
  const { user } = setup();
  await button('Open Film');
  await user.keyboard('{Meta>}k{/Meta}');
  const query = await screen.findByRole('combobox', { name: 'Find a project, task or command' });
  expect(query).toHaveFocus();
  await user.type(query, 'studio{Enter}');
  await screen.findByRole('heading', { name: 'Film' });
  vi.mocked(api.projectCatalog).mockResolvedValueOnce(catalog([original], 2));
  await user.click(await button('Refresh projects'));
  expect(await button('Open Field guide')).toBeVisible();
  expect(screen.queryByTestId('project-detail')).not.toBeInTheDocument();
});

it('keeps a failed refresh visible, ignores older results, and never starts a scan while waiting', async () => {
  let late!: (catalog: ProjectCatalog) => void;
  const pending = new Promise<ProjectCatalog>(resolve => { late = resolve; });
  vi.mocked(api.projectCatalog).mockReturnValueOnce(pending).mockRejectedValueOnce('Disconnected');
  const { user, life } = setup();
  await user.click(await button('Refresh projects'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Disconnected');
  await act(async () => { late(catalog([other])); await pending; });
  expect(await screen.findByRole('alert')).toHaveTextContent('Disconnected');
  await user.click(await button('Refresh'));
  await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  expect(await button('Open Film')).toBeVisible();
  expect(api.projectInventory).not.toHaveBeenCalled();
  await user.click(await button('Life'));
  expect(life).toHaveBeenCalledOnce();
});

it('finds an open task by keyboard without reading the files of its project', async () => {
  const { user } = setup();
  await button('Open Field guide');
  await user.keyboard('{Meta>}k{/Meta}');
  const find = await screen.findByRole('combobox', { name: 'Find a project, task or command' });
  await user.type(find, 'postcards{Enter}');
  expect(screen.getByLabelText('Task')).toHaveValue(task.title);
  expect(api.projectInventory).not.toHaveBeenCalled();
  await user.click(await button('Delete…'));
  await user.click(await button('Keep task'));
  expect(screen.getByLabelText('Task')).toHaveValue(task.title);
  expect(api.projectChange).not.toHaveBeenCalled();
  vi.mocked(api.projectChange).mockResolvedValueOnce(catalog([guide, other], 2));
  await user.click(await button('Delete…'));
  await user.click(await button('Delete task'));
  expect(api.projectChange).toHaveBeenLastCalledWith('test', 1, { type: 'deleteTask', project: guide.id, task: task.id });
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('retains the draft in a conflict, preserves unrelated fields and saves only after explicit review', async () => {
  const { user } = setup();
  const external: Project = { ...original, shared: true, details: { ...details, name: 'External name', next: 'External change' } };
  const expected = { ...external.details, name: 'My draft' };
  vi.mocked(api.projectChange).mockRejectedValueOnce('Projects changed in another window. Refresh and review your changes.')
    .mockResolvedValueOnce(catalog([{ ...external, details: expected }], 3));
  await user.click(await button('Open Field guide'));
  await user.click(await button('Edit'));
  const name = screen.getByLabelText('Project name');
  await user.clear(name);
  await user.type(name, 'My draft');
  await user.click(await button('Save changes'));
  expect(await button('Save changes')).toBeDisabled();
  vi.mocked(api.projectCatalog).mockResolvedValue(catalog([external], 2));
  await user.click(await button('Review latest'));
  expect(screen.getByRole('alert')).toHaveTextContent('External name');
  expect(screen.getByRole('alert')).toHaveTextContent('My draft');
  expect(screen.getByText(/connector can read changes/)).toBeVisible();
  expect(screen.getByLabelText('Next action')).toHaveValue('External change');
  expect(await button('Save changes')).toBeDisabled();
  await user.click(await button('Keep mine'));
  expect(api.projectChange).toHaveBeenCalledTimes(1);
  expect(name).toHaveValue('My draft');
  await user.click(await button('Save changes'));
  await screen.findByRole('heading', { name: 'My draft' });
  expect(api.projectChange).toHaveBeenLastCalledWith('test', 2, { type: 'edit', project: guide.id, details: expected });
});

it('keeps task text available after concurrent removal without recreating that task', async () => {
  const { user } = setup();
  await user.click(await button('Open Field guide'));
  await user.click(await button('Edit Print the postcards'));
  const field = screen.getByLabelText('Task');
  await user.type(field, ' in June');
  vi.mocked(api.projectCatalog).mockResolvedValue(catalog([guide], 2));
  vi.mocked(api.projectChange).mockRejectedValue('Projects changed in another window. Refresh and review your changes.');
  await user.click(await button('Save changes'));
  await user.click(await button('Review latest'));
  expect(screen.getByRole('alert')).toHaveTextContent('This item was removed');
  expect(field).toHaveValue('Print the postcards in June');
  expect(await button('Save changes')).toBeDisabled();
  await user.click(await button('Cancel'));
  expect(api.projectChange).toHaveBeenCalledTimes(1);
  expect(screen.queryByTestId('business-task')).toBeNull();
});

it('reads literal text, finds repeated punctuation, and creates a private task only for the selected passage', async () => {
  const linked = { ...guide, sources: [{ id: 's', name: 'Guide', folder: true, path: '/demo/Guide' }] };
  const text = '<p>Draft</p>\nCheck [A] and [a].\nPrint the postcards\nSecond line';
  vi.mocked(api.projectDocument).mockResolvedValue({ text, fingerprint: 'local' });
  const { user } = setup([linked]);
  vi.mocked(api.projectInventory).mockResolvedValue({ items: [{ id: 'note', source: 's', name: 'Plan.md', kind: 'document',
    relative: 'Plan.md', providers: [], bytes: text.length, modified: null, preview: true, available: true, linked: false }], limited: false, problems: {} });
  await user.click(await button('Open Field guide'));
  await user.click(await button('Read Plan.md'));
  const preview = await screen.findByText(/Second line/);
  expect(preview.textContent).toBe(text);
  expect(preview.querySelector('p')).toBeNull();
  await user.keyboard('{Meta>}f{/Meta}');
  const find = screen.getByLabelText('Find in document');
  expect(find).toHaveFocus();
  await user.type(find, '[[A]');
  expect(preview.querySelector('mark')).toHaveTextContent('[A]');
  await user.keyboard('{Enter}');
  expect(preview.querySelector('mark')).toHaveTextContent('[a]');
  expect(preview.textContent).toBe(text);
  await user.clear(find);
  const range = document.createRange();
  range.setStart(preview.firstChild!, text.indexOf(task.title));
  range.setEnd(preview.firstChild!, text.indexOf(task.title) + task.title.length);
  const selection = document.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  fireEvent(document, new Event('selectionchange'));
  await user.click(await button('Task from selection'));
  expect(screen.getByLabelText('Task')).toHaveValue(task.title);
  expect(api.projectChange).not.toHaveBeenCalled();
  expect(api.assistantRespond).not.toHaveBeenCalled();
  await user.click(await button('Cancel'));
  expect(await screen.findByText(/Second line/)).toBeVisible();
  expect(api.projectChange).not.toHaveBeenCalled();
});
