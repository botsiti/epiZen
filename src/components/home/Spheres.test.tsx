import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { progress } from '../../lib/home';
import { SPHERES } from '../../lib/categories';
import { Spheres } from './Spheres';

const examples = SPHERES.map((sphere, i) => ({ ...sphere, ...progress(1000 + i * 120) }));

it('keeps the selected milestone while switching from levels to progress and back', async () => {
  const user = userEvent.setup();
  render(<Spheres spheres={examples} i={1} />);
  const health = screen.getByRole('button', { name: /Health\/Fitness/ });
  await user.click(health);
  expect(screen.getByRole('img')).toHaveAccessibleName(/levels on a shared scale/);
  await user.click(screen.getByRole('button', { name: 'Progress' }));
  expect(screen.getByRole('img')).toHaveAccessibleName('Health/Fitness progress to next level, 6%');
  expect(health).toHaveAttribute('aria-pressed', 'true');
  expect(within(health).getByText('1,120 XP')).toBeVisible();
  expect(screen.getByText('1,880 XP to Lv 3')).toBeVisible();
  fireEvent.focus(screen.getByRole('button', { name: /Finance/ }));
  expect(screen.getByRole('meter')).toHaveAccessibleName('Finance progress to level 3');
  await user.click(screen.getByRole('button', { name: 'Balance' }));
  expect(screen.getByRole('button', { name: /Finance/ })).toHaveAttribute('aria-pressed', 'true');
});

it('adapts to custom, archived and removed spheres without leaving a stale selection', async () => {
  const user = userEvent.setup();
  const custom = { ...examples[0]!, name: 'Music', ...progress(1001) };
  const { rerender } = render(<Spheres embedded spheres={[...examples, custom]} i={1} />);
  await user.click(screen.getByRole('button', { name: /Music/ }));
  rerender(<Spheres embedded spheres={[examples[0]!, custom]} i={1} />);
  expect(screen.queryByRole('group', { name: 'Life sphere chart' })).toBeNull();
  expect(screen.getByRole('img')).toHaveAccessibleName('Music progress to next level, <1%');
  rerender(<Spheres embedded spheres={[examples[0]!, { ...custom, archived: true }]} i={1} />);
  expect(screen.getByRole('img')).toHaveAccessibleName(/Career\/Work progress/);
  expect(screen.getByText('Archived spheres (1)')).toBeVisible();
  rerender(<Spheres embedded spheres={[]} i={1} />);
  expect(screen.getByText('No active life spheres.')).toBeVisible();
});

it('keeps invalid reward calculations out of the chart', () => {
  render(<Spheres spheres={[...examples, { ...examples[0]!, name: 'Custom', xp: NaN }]} i={1} />);
  expect(screen.getByText(/reward needs review/)).toBeVisible();
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.queryByRole('meter')).toBeNull();
});
