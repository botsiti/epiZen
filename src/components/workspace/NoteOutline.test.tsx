import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { extractHeadings } from '../../lib/headingLinks';
import { NoteOutline } from './NoteOutline';

const headings = extractHeadings('# Book\n### Part one\n###### Начало\n## Part two\n### Начало\n# Notes');
const button = (name: string) => screen.getByRole('button', { name });

it('folds skipped levels independently and jumps to the exact occurrence of a repeated heading', async () => {
  const user = userEvent.setup();
  const onJump = vi.fn();
  render(<NoteOutline headings={headings} activeLine={5} onJump={onJump} />);
  await user.click(button('Collapse Part one'));
  await user.click(button('Collapse Book'));
  expect(button('Book')).toHaveAttribute('aria-current', 'location');
  expect(screen.queryByText('Part two')).toBeNull();
  expect(button('Notes')).toBeVisible();
  await user.click(button('Expand Book'));
  expect(button('Expand Part one')).toHaveAttribute('aria-expanded', 'false');
  expect(button('Начало')).toHaveAttribute('aria-current', 'location');
  expect(onJump).not.toHaveBeenCalled();
  await user.click(button('Начало'));
  expect(onJump).toHaveBeenCalledWith(headings[4]);
});

it('searches inside folded sections, shows ancestors and restores the folds on Escape', async () => {
  const user = userEvent.setup();
  const onJump = vi.fn();
  render(<NoteOutline headings={headings} onJump={onJump} />);
  await user.click(button('Collapse all headings'));
  await user.type(screen.getByRole('searchbox'), 'НАЧ');
  expect(button('Part one')).toBeVisible();
  expect(button('Book')).toBeVisible();
  expect(screen.queryByText('Notes')).toBeNull();
  await user.keyboard('{Enter}');
  expect(onJump).toHaveBeenCalledWith(headings[2]);
  await user.keyboard('zzz');
  expect(screen.getByRole('status')).toHaveTextContent('No matching headings');
  await user.keyboard('{Escape}');
  expect(screen.queryByText('Part one')).toBeNull();
  await user.click(button('Expand all headings'));
  expect(screen.getAllByText('Начало')).toHaveLength(2);
});
