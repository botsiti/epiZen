import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { flushAll, whenSaved } from '../../lib/saving';
import { AutosaveRecovery } from '../useAutosave';
import type { CalendarEvent } from '../../lib/api';
import { parseDay, type DayTask, type TimeBlock } from '../../lib/day';
import { EventCalendarField } from './EventFields';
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

it('collapses logged sessions by default, displays cross-midnight (+1), and supports inline Edit and Delete', async () => {
  const user = userEvent.setup();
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
  const toggle = screen.getByTestId('edit-task-blocks-toggle');
  const panel = screen.getByTestId('edit-task-blocks-panel');
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(toggle).toHaveAttribute('aria-controls', panel.id);
  expect(toggle).toHaveTextContent('Logged sessions');
  expect(toggle).toHaveTextContent('1 block · 1h 0m');
  expect(panel).toHaveAttribute('hidden');
  expect(screen.queryByRole('button', { name: /Edit time block/ })).toBeNull();
  expect(screen.getByTestId('edit-block-btn')).not.toBeVisible();

  // Keyboard open with Enter and close with Space
  toggle.focus();
  await user.keyboard('{Enter}');
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(panel).not.toHaveAttribute('hidden');
  expect(screen.getByTestId('edit-task-blocks')).toHaveTextContent('23:39–00:39 (+1)');
  expect(screen.getByTestId('edit-block-btn')).toBeVisible();

  await user.keyboard(' ');
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(panel).toHaveAttribute('hidden');

  await user.click(toggle);
  fireEvent.click(screen.getByTestId('edit-block-btn'));
  fireEvent.change(screen.getByTestId('edit-block-end'), { target: { value: '00:15' } });
  fireEvent.click(screen.getByTestId('edit-block-save'));
  await waitFor(() => expect(onEditBlock).toHaveBeenCalledWith(task.blocks[0], 23 * 60 + 39, 24 * 60 + 15));
  await waitFor(() => expect(screen.getByTestId('edit-block-btn')).toHaveFocus());
  fireEvent.click(await screen.findByTestId('delete-block-btn'));
  await waitFor(() => expect(onDeleteBlock).toHaveBeenCalledWith(task.blocks[0]));
});

it('omits logged sessions at zero blocks and formats plural counts', () => {
  const emptyTask = parseDay('### Tasks\n- [ ] #daily/code — Empty\n').tasks[0]!;
  const { rerender } = render(<EditTask task={emptyTask} categories={['code']} onCancel={vi.fn()} onSave={vi.fn()} />);
  expect(screen.queryByTestId('edit-task-blocks')).toBeNull();

  const multiTask = parseDay('### Tasks\n- [ ] #daily/code — Multi\n    - 09:00–09:45\n    - 10:00–11:15\n').tasks[0]!;
  rerender(<EditTask task={multiTask} categories={['code']} onCancel={vi.fn()} onSave={vi.fn()} />);
  expect(screen.getByTestId('edit-task-blocks-toggle')).toHaveTextContent('2 blocks · 2h 0m');
});

it('preserves in-progress block edit drafts across collapse/expand and announces row errors', async () => {
  const user = userEvent.setup();
  const task = parseDay('### Tasks\n- [ ] #daily/code — Drafts\n    - 09:00–09:30\n').tasks[0]!;
  const onEditBlock = vi.fn().mockResolvedValue('Note changed on disk.');
  render(
    <EditTask
      task={task}
      categories={['code']}
      onCancel={vi.fn()}
      onSave={vi.fn()}
      onEditBlock={onEditBlock}
    />,
  );
  const toggle = screen.getByTestId('edit-task-blocks-toggle');
  await user.click(toggle);
  await user.click(screen.getByTestId('edit-block-btn'));
  fireEvent.change(screen.getByTestId('edit-block-end'), { target: { value: '09:55' } });

  // Collapse then expand: inline editor and draft text survive
  await user.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await user.click(toggle);
  expect(screen.getByTestId('edit-block-end')).toHaveValue('09:55');

  // Error is announced with role="alert" and disclosure stays open
  await user.click(screen.getByTestId('edit-block-save'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Note changed on disk.');
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
});

it('preserves disclosure across live block updates and restores focus on delete including last block', async () => {
  const user = userEvent.setup();
  const initial = parseDay('### Tasks\n- [ ] #daily/code — Focus test [minutes::90]\n    - 09:00–09:30\n    - 10:00–10:30\n    - 11:00–11:30\n').tasks[0]!;

  function Harness() {
    const [task, setTask] = useState<DayTask>(initial);
    const handleEdit = (block: TimeBlock, start: number, end: number) => {
      setTask((prev) => ({
        ...prev,
        blocks: prev.blocks.map((b) => (b.line === block.line ? { ...b, start, end } : b)),
      }));
      return Promise.resolve(undefined);
    };
    const handleDelete = (block: TimeBlock) => {
      setTask((prev) => ({
        ...prev,
        blocks: prev.blocks.filter((b) => b.line !== block.line),
      }));
      return Promise.resolve(undefined);
    };
    return (
      <EditTask
        task={task}
        categories={['code']}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onEditBlock={handleEdit}
        onDeleteBlock={handleDelete}
      />
    );
  }

  render(<Harness />);
  const toggle = screen.getByTestId('edit-task-blocks-toggle');
  await user.click(toggle);
  expect(toggle).toHaveTextContent('3 blocks · 1h 30m');

  // Edit middle block: disclosure stays open, summary updates, focus returns to its Edit button
  const editButtons = screen.getAllByTestId('edit-block-btn');
  await user.click(editButtons[1]!);
  fireEvent.change(screen.getByTestId('edit-block-end'), { target: { value: '10:45' } });
  await user.click(screen.getByTestId('edit-block-save'));
  await waitFor(() => expect(toggle).toHaveTextContent('3 blocks · 1h 45m'));
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await waitFor(() => expect(screen.getAllByTestId('edit-block-btn')[1]).toHaveFocus());

  // Delete middle block: disclosure stays open, focus moves to surviving next row action (now index 1)
  await user.click(screen.getAllByTestId('delete-block-btn')[1]!);
  await waitFor(() => expect(toggle).toHaveTextContent('2 blocks · 1h 0m'));
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await waitFor(() => expect(screen.getAllByTestId('edit-block-btn')[1]).toHaveFocus());

  // Delete remaining last row (index 1): focus moves to nearest surviving row (index 0)
  await user.click(screen.getAllByTestId('delete-block-btn')[1]!);
  await waitFor(() => expect(toggle).toHaveTextContent('1 block · 30m'));
  await waitFor(() => expect(screen.getAllByTestId('edit-block-btn')[0]).toHaveFocus());

  // Delete final block: section unmounts, focus moves to dialog Close button
  await user.click(screen.getByTestId('delete-block-btn'));
  await waitFor(() => expect(screen.queryByTestId('edit-task-blocks')).toBeNull());
  await waitFor(() => expect(screen.getByTestId('edit-task-close')).toHaveFocus());
});

it('lets the user recover a task whose logged minutes exceed 1440 down into 0..1440', async () => {
  const task = parseDay('### Tasks\n- [ ] #daily/code — Runaway task [minutes::1800]\n').tasks[0]!;
  const save = vi.fn().mockResolvedValue(undefined);
  render(<EditTask task={task} categories={['code']} onCancel={vi.fn()} onSave={save} />);
  expect(screen.getByText(/Exceeds 24h/)).toBeVisible();
  fireEvent.click(screen.getByTestId('edit-task-reset-minutes'));
  await waitFor(() => expect(save).toHaveBeenCalledWith({ words: 'Runaway task', category: 'code', minutes: 0 }, undefined));
});

it('renders the Calendar switcher in EditTask with read-only and recurring guardrails and category move suggestion', async () => {
  const user = userEvent.setup();
  const calendars = [
    { id: 'home', title: 'Home', source: 'iCloud', color: '#5b8def', writable: true, default: true },
    { id: 'sport', title: 'Sport', source: 'iCloud', color: '#86d8ac', writable: true, default: false },
    { id: 'holidays', title: 'Holidays', source: 'Subscribed', color: '#e0707f', writable: false, default: false },
  ];
  const task = parseDay('### Tasks\n- [ ] #daily/code — Build switcher\n').tasks[0]!;
  const onMove = vi.fn<(calendarId: string) => Promise<CalendarEvent>>().mockResolvedValue({ ...event, calendar: 'sport' });

  function Harness() {
    const [current, setCurrent] = useState({ ...event, calendar: 'home' });
    const [suggested, setSuggested] = useState<string>();
    return (
      <EditTask
        task={task}
        categories={['code', 'sport']}
        onCancel={vi.fn()}
        onSave={vi.fn()}
        onCategoryChange={setSuggested}
        calendarField={
          <EventCalendarField
            event={current}
            calendars={calendars}
            onMove={async (next) => {
              const moved = await onMove(next);
              setCurrent(moved);
              return moved;
            }}
            suggestedCategory={suggested}
            suggestedCalendar={suggested === 'sport' ? calendars[1] : undefined}
          />
        }
      />
    );
  }

  const { unmount } = render(<Harness />);
  const calTrigger = screen.getByTestId('edit-event-calendar');
  expect(calTrigger).toHaveAttribute('data-value', 'home');
  expect(calTrigger).toHaveTextContent('iCloud · Home');
  expect(screen.queryByTestId('edit-calendar-suggestion')).toBeNull();

  // Changing category updates task without auto-moving, showing the one-click Move suggestion.
  await user.click(screen.getByRole('radio', { name: 'sport' }));
  expect(onMove).not.toHaveBeenCalled();
  expect(screen.getByTestId('edit-calendar-suggestion')).toHaveTextContent('Default for sport is iCloud · Sport');
  await user.click(screen.getByTestId('edit-calendar-move-suggested'));
  await waitFor(() => expect(onMove).toHaveBeenCalledWith('sport'));
  expect(screen.getByTestId('edit-event-calendar')).toHaveAttribute('data-value', 'sport');
  expect(screen.queryByTestId('edit-calendar-suggestion')).toBeNull();
  unmount();

  // Read-only calendar disables switcher with clear hint.
  const ro = render(
    <EditEvent
      event={{ ...event, calendar: 'holidays', writable: false }}
      when="Today"
      onSave={vi.fn()}
      onCancel={vi.fn()}
      calendarField={
        <EventCalendarField
          event={{ ...event, calendar: 'holidays', writable: false }}
          calendars={calendars}
          onMove={vi.fn()}
        />
      }
    />,
  );
  expect(screen.getByTestId('edit-event-calendar')).toBeDisabled();
  expect(screen.getByTestId('edit-calendar-hint')).toHaveTextContent('Read-only calendar');
  ro.unmount();

  // Recurring event disables switcher with exact guardrail hint and uses custom Select for scope.
  const saveRecurring = vi.fn().mockResolvedValue(undefined);
  render(
    <EditEvent
      event={{ ...event, calendar: 'home', recurring: true, canEditFuture: true }}
      when="Today"
      onSave={saveRecurring}
      onCancel={vi.fn()}
      calendarField={
        <EventCalendarField
          event={{ ...event, calendar: 'home', recurring: true }}
          calendars={calendars}
          onMove={vi.fn()}
        />
      }
    />,
  );
  expect(screen.getByTestId('edit-event-calendar')).toBeDisabled();
  expect(screen.getByTestId('edit-calendar-hint')).toHaveTextContent('Repeating events stay on their current calendar.');
  const scopeTrigger = screen.getByRole('combobox', { name: 'Apply title and description to' });
  expect(scopeTrigger).toHaveAttribute('data-value', 'one');
  await user.click(scopeTrigger);
  await user.click(screen.getByRole('option', { name: 'This and future occurrences' }));
  expect(scopeTrigger).toHaveAttribute('data-value', 'future');
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Series title' } });
  await waitFor(() => expect(saveRecurring).toHaveBeenCalledWith({ title: 'Series title', notes: undefined }, true));
});
