import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parseQuests } from '../../lib/quests';
import { QuestDetail } from './QuestDetail';

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => { vi.useRealTimers(); });
const flushDebounce = () => act(async () => { await vi.advanceTimersByTimeAsync(500); });

const quest = parseQuests('month.md', '- [ ] #quest/monthly - Read books [xp::500] [tier::rare] [target::10] [current::2]')[0]!;
it('edits quest fields and keeps a rejected draft available', async () => {
  const user = userEvent.setup({ delay: null });
  const onChange = vi.fn().mockRejectedValueOnce(new Error('The note changed.')).mockResolvedValue(undefined);
  const onClose = vi.fn();
  render(<QuestDetail entry={{ quest }} today={new Date(2026, 8, 1)} onChange={onChange} onClose={onClose} onToggle={vi.fn()} onProgress={vi.fn()} />);
  await user.click(screen.getByRole('button', { name: 'Edit quest' }));
  await user.clear(screen.getByLabelText('Quest title'));
  await user.type(screen.getByLabelText('Quest title'), 'Read better books');
  await flushDebounce();
  expect(await screen.findByRole('alert')).toHaveTextContent('The note changed.');
  expect(screen.getByLabelText('Quest title')).toHaveValue('Read better books');
  expect(onClose).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
  await user.click(screen.getByRole('button', { name: 'Done' }));
  expect(onChange).toHaveBeenLastCalledWith(quest, expect.objectContaining({ kind: 'edit', title: 'Read better books', target: 10 }));
  expect(onClose).toHaveBeenCalledOnce();
});

it('explains locked rewards and keeps earned XP intact when editing the title', async () => {
  const user = userEvent.setup({ delay: null });
  const onChange = vi.fn().mockResolvedValue(undefined);
  const fixed = parseQuests('week.md', '- [ ] #quest/weekly - Practice [xp::500] [tier::rare] [xp-rule::linear-v1] [target::2] [current::1] [spheres::Social]')[0]!;
  render(<QuestDetail entry={{ quest: fixed }} today={new Date(2026, 8, 1)}
    onChange={onChange} onClose={vi.fn()} onToggle={vi.fn()} onProgress={vi.fn()} />);
  await user.click(screen.getByRole('button', { name: 'Edit quest' }));
  expect(screen.getByText(/fixed reward/)).toBeVisible();
  expect(screen.getByRole('radio', { name: /epic/i })).toBeDisabled();
  expect(screen.getByLabelText('XP reward')).toBeDisabled();
  await user.type(screen.getByLabelText('Quest title'), ' together');
  await flushDebounce();
  await waitFor(() => expect(onChange).toHaveBeenCalledWith(fixed,
    expect.objectContaining({ title: 'Practice together', tier: 'rare', xp: 500 })));
});

it('requires a deliberate confirmation before deleting the quest', async () => {
  const user = userEvent.setup({ delay: null });
  const onChange = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  render(<QuestDetail entry={{ quest }} today={new Date(2026, 8, 1)} onChange={onChange} onClose={onClose} onToggle={vi.fn()} onProgress={vi.fn()} />);
  await user.click(screen.getByRole('button', { name: 'Delete quest' }));
  expect(onChange).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Keep quest' }));
  expect(onChange).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Delete quest' }));
  await user.click(screen.getByRole('button', { name: 'Confirm deletion' }));
  expect(onChange).toHaveBeenCalledWith(quest, { kind: 'delete' });
  expect(onClose).toHaveBeenCalledOnce();
});

it('submits edits against the quest that was opened, even if its props refresh', async () => {
  const user = userEvent.setup({ delay: null });
  const onChange = vi.fn().mockResolvedValue('That quest has changed in its note.');
  const props = { today: new Date(2026, 8, 1), onChange, onClose: vi.fn(), onToggle: vi.fn(), onProgress: vi.fn() };
  const view = render(<QuestDetail {...props} entry={{ quest }} />);
  await user.click(screen.getByRole('button', { name: 'Edit quest' }));
  await user.type(screen.getByLabelText('Quest title'), ' slowly');
  const outside = { ...quest, raw: quest.raw.replace('Read books', 'Outside title'), title: 'Outside title' };
  view.rerender(<QuestDetail {...props} entry={{ quest: outside }} />);
  await flushDebounce();
  await screen.findByRole('alert');
  expect(onChange).toHaveBeenCalledWith(quest, expect.objectContaining({ title: 'Read books slowly' }));
  expect(screen.getByLabelText('Quest title')).toHaveValue('Read books slowly');
});

it('edits the tier and its configured reward together, preserving a later manual override', async () => {
  const user = userEvent.setup({ delay: null });
  const onChange = vi.fn().mockResolvedValue(undefined);
  render(<QuestDetail entry={{ quest }} today={new Date(2026, 8, 1)}
    presets={{ common: 20, rare: 180, epic: 720, legendary: 1400 }}
    onChange={onChange} onClose={vi.fn()} onToggle={vi.fn()} onProgress={vi.fn()} />);
  await user.click(screen.getByRole('button', { name: 'Edit quest' }));
  expect(screen.getByLabelText('XP reward')).toHaveValue(500);
  await user.click(screen.getByRole('radio', { name: /epic/i }));
  expect(screen.getByLabelText('XP reward')).toHaveValue(720);
  await flushDebounce();
  await waitFor(() => expect(onChange).toHaveBeenCalledWith(quest,
    expect.objectContaining({ kind: 'edit', tier: 'epic', xp: 720, target: 10 })));
  const reward = screen.getByLabelText('XP reward');
  await user.clear(reward);
  await user.type(reward, '825');
  await user.type(screen.getByLabelText('Quest title'), ' together');
  await flushDebounce();
  await waitFor(() => expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ tier: 'epic', xp: 720 }),
    expect.objectContaining({ title: 'Read books together', tier: 'epic', xp: 825 })));
});
