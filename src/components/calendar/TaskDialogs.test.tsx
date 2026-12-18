import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { flushAll, whenSaved } from '../../lib/saving';
import { AutosaveRecovery } from '../useAutosave';
import { parseDay } from '../../lib/day';
import { EditEvent, EditTask } from './TaskDialogs';

const event = { id: 'meeting', calendar: 'demo', title: 'Review', start: 0, end: 3600000, allDay: false, writable: true };

it('persists an undo typed while the previous event title is still saving', async () => {
  let finishWrite!: () => void;
  const pending = new Promise<void>((resolve) => { finishWrite = resolve; });
  const save = vi.fn().mockImplementationOnce(() => pending).mockResolvedValue(undefined);
  render(<EditEvent event={event} when="Today" onSave={save} onCancel={vi.fn()} />);
  const title = screen.getByLabelText('Title');
  fireEvent.change(title, { target: { value: 'Renamed' } });
  await waitFor(() => expect(save).toHaveBeenCalledWith({ title: 'Renamed' }));
  fireEvent.change(title, { target: { value: 'Review' } });
  await act(async () => { finishWrite(); await whenSaved(); });
  expect(save).toHaveBeenLastCalledWith({ title: 'Review' });
  expect(screen.getByRole('status')).toHaveTextContent('Saved');
});

it.each([true, false])('recovers the latest draft after leaving the editor (invalid title: %s)', async (invalid) => {
  const recover = vi.fn();
  const save = vi.fn().mockRejectedValue(new Error('Calendar offline'));
  const view = render(<AutosaveRecovery value={recover}>
    <EditEvent event={event} when="Today" onSave={save} onCancel={vi.fn()} />
  </AutosaveRecovery>);
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'Keep these words' } });
  if (invalid) {
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: '' } });
    expect(await flushAll()).toEqual(['event:meeting']);
  }
  view.unmount();
  await whenSaved();
  expect(recover).toHaveBeenCalledWith('event:meeting', invalid ? '\n\nKeep these words' : 'Review\n\nKeep these words', expect.any(String));
  expect(save).toHaveBeenCalledTimes(invalid ? 0 : 1);
});

it('displays cross-midnight logged timeblocks with (+1) and supports inline Edit and Delete in EditTask', async () => {
  const task = parseDay('### Tasks\n- [ ] #daily/code — Deep work [minutes::60]\n    - 23:39–00:39\n').tasks[0]!;
  const onEditBlock = vi.fn().mockResolvedValue(undefined);
  const onDeleteBlock = vi.fn().mockResolvedValue(undefined);
  render(
    <EditTask
      task={task}
      categories={['code']}
      onCancel={vi.fn()}
      onSave={vi.fn()}
      onEditBlock={onEditBlock}
      onDeleteBlock={onDeleteBlock}
    />,
  );
  expect(screen.getByTestId('edit-task-blocks')).toHaveTextContent('23:39–00:39 (+1)');
  expect(screen.getByTestId('edit-task-blocks')).toHaveTextContent('1h 0m');
  fireEvent.click(screen.getByTestId('edit-block-btn'));
  fireEvent.change(screen.getByTestId('edit-block-end'), { target: { value: '00:15' } });
  fireEvent.click(screen.getByTestId('edit-block-save'));
  await waitFor(() => expect(onEditBlock).toHaveBeenCalledWith(task.blocks[0], 23 * 60 + 39, 24 * 60 + 15));
  fireEvent.click(await screen.findByTestId('delete-block-btn'));
  await waitFor(() => expect(onDeleteBlock).toHaveBeenCalledWith(task.blocks[0]));
});

it('lets the user recover a task whose logged minutes exceed 1440 down into 0..1440', async () => {
  const task = parseDay('### Tasks\n- [ ] #daily/code — Runaway task [minutes::1800]\n').tasks[0]!;
  const save = vi.fn().mockResolvedValue(undefined);
  render(<EditTask task={task} categories={['code']} onCancel={vi.fn()} onSave={save} />);
  expect(screen.getByText(/Exceeds 24h/)).toBeVisible();
  fireEvent.click(screen.getByTestId('edit-task-reset-minutes'));
  await waitFor(() => expect(save).toHaveBeenCalledWith({ words: 'Runaway task', category: 'code', minutes: 0 }, undefined));
});
