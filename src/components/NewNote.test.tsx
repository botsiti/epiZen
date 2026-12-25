import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { NewNote } from './NewNote';

it('previews the configured location and retains the name after a collision', async () => {
  const user = userEvent.setup();
  const onCreate = vi.fn().mockRejectedValueOnce(new Error('Already exists')).mockResolvedValueOnce(undefined);
  render(<NewNote folders={['Inbox']} folder="Inbox" onCreate={onCreate} />);
  await user.type(screen.getByTestId('new-note-name'), 'My idea.md');
  expect(screen.getByText('Inbox/My idea.md')).toBeVisible();
  await user.click(screen.getByTestId('new-note-create'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Already exists');
  expect(screen.getByTestId('new-note-name')).toHaveValue('My idea.md');
  await user.clear(screen.getByTestId('new-note-name'));
  await user.type(screen.getByTestId('new-note-name'), 'Another');
  await user.click(screen.getByTestId('new-note-create'));
  expect(onCreate).toHaveBeenLastCalledWith('Inbox/Another.md');
});

it('shows a live Library template hint for Library folders and updates on location or overview changes', async () => {
  const user = userEvent.setup();
  const onCreate = vi.fn().mockResolvedValue(undefined);
  render(<NewNote folders={['Inbox', 'Rating/music', 'Rating/kino', 'Rating/books', 'Rating/podcasts']} folder="Rating/music" onCreate={onCreate} />);
  expect(screen.getByTestId('new-note-template-hint')).toHaveTextContent('Music album template will be applied');

  // Switching to an overview title suppresses the template hint immediately.
  await user.type(screen.getByTestId('new-note-name'), '00. Music 2026 MOC');
  expect(screen.queryByTestId('new-note-template-hint')).toBeNull();

  // Normal album title restores the hint; switching locations updates it live.
  await user.clear(screen.getByTestId('new-note-name'));
  await user.type(screen.getByTestId('new-note-name'), 'ファンファーレ'.normalize('NFD'));
  expect(screen.getByTestId('new-note-template-hint')).toHaveTextContent('Music album template will be applied');

  await user.selectOptions(screen.getByTestId('new-note-folder'), 'Rating/books');
  expect(screen.getByTestId('new-note-template-hint')).toHaveTextContent('Book template will be applied');

  await user.selectOptions(screen.getByTestId('new-note-folder'), 'Inbox');
  expect(screen.queryByTestId('new-note-template-hint')).toBeNull();

  await user.selectOptions(screen.getByTestId('new-note-folder'), 'Rating/music');
  await user.click(screen.getByTestId('new-note-create'));
  expect(onCreate).toHaveBeenCalledWith('Rating/music/ファンファーレ.md');
});

it('hides the Library template hint when Library is disabled', () => {
  render(<NewNote folders={['Rating/music']} folder="Rating/music" libraryEnabled={false} onCreate={vi.fn()} />);
  expect(screen.queryByTestId('new-note-template-hint')).toBeNull();
});
