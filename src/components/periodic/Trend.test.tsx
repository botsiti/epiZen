import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { Trend } from './Trend';

it('compares averages, inspects a day with a gap and returns to the full series', async () => {
  const user = userEvent.setup();
  render(<Trend labels={['Mon', 'Tue', 'Wed']} max={5} series={[
    { label: 'Energy', color: 'blue', values: [2, undefined, 4], average: 3 },
    { label: 'Mood', color: 'gold', values: [3, 4, 5], average: 4 },
  ]} />);
  const energy = screen.getByRole('button', { name: 'Energy 3' });
  await user.click(energy);
  expect(energy).toHaveAttribute('aria-pressed', 'true');
  await user.keyboard('{Tab}{Tab}{ArrowRight}');
  const chart = screen.getByRole('slider');
  expect(chart).toHaveAttribute('aria-valuetext', 'Tue, Energy —, Mood 4');
  expect(energy).toHaveTextContent('—');
  await user.keyboard('{End}{ArrowRight}');
  expect(chart).toHaveAttribute('aria-valuetext', 'Wed, Energy 4, Mood 5');
  await user.keyboard('{Escape}');
  expect(energy).toHaveAttribute('aria-pressed', 'false');
  expect(energy).toHaveTextContent('3');
});

it('shows a single recorded value with its unit even without a line segment', async () => {
  const user = userEvent.setup();
  render(<Trend labels={['Mon']} max={100} unit="%" series={[
    { label: 'Plan done', color: 'green', values: [0] },
  ]} />);
  await user.tab();
  expect(screen.getByRole('slider')).toHaveAttribute('aria-valuetext', 'Mon, Plan done 0%');
  expect(screen.getByText('Mon · 0%')).toBeVisible();
});
