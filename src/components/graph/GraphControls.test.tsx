import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { DEFAULT_GRAPH_OPTIONS, type GraphOptions } from '../../lib/graphOptions';
import { GraphControls } from './GraphControls';

function setup(local = false) {
  const changed = vi.fn<(next: GraphOptions) => void>(), reset = vi.fn();
  function Fixture() {
    const [options, set] = useState(DEFAULT_GRAPH_OPTIONS);
    const change = (value: GraphOptions) => { changed(value); set(value); };
    return <><GraphControls local={local} options={options} onChange={change}
      onReset={() => { reset(); set(DEFAULT_GRAPH_OPTIONS); }} /><button type="button">Outside</button></>;
  }
  render(<Fixture />);
  const button = screen.getByRole('button', { name: local ? 'Local graph settings' : 'Graph settings' });
  fireEvent.click(button);
  return { button, changed, reset, user: userEvent.setup() };
}

it('applies filters live, supports multiline exclusions, and restores keyboard focus', async () => {
  const { button, changed, user } = setup();
  const query = screen.getByRole('searchbox', { name: 'Filter files' });
  await user.type(query, 'path:Notes');
  await user.click(screen.getByRole('switch', { name: 'Show attachments' }));
  expect(changed.mock.lastCall?.[0]).toMatchObject({ query: 'path:Notes', attachments: true });
  expect(screen.queryByRole('slider', { name: 'Depth' })).toBeNull();
  await user.click(screen.getByText('Excluded paths'));
  await user.type(screen.getByRole('textbox', { name: 'Path patterns' }), 'Archive/**{Enter}Scratch/*');
  expect(changed.mock.lastCall?.[0].excludedPaths).toEqual(['Archive/**', 'Scratch/*']);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(button).toHaveFocus();
  await user.click(button);
  expect(screen.getByRole('tab', { name: 'Filters' })).toHaveFocus();
  await user.keyboard('{ArrowRight}');
  expect(screen.getByRole('tab', { name: 'Groups', selected: true })).toHaveFocus();
  await user.click(screen.getByRole('button', { name: 'Outside' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('button', { name: 'Outside' })).toHaveFocus();
});

it('edits ordered group queries and colors, moves priority, and removes a group', async () => {
  const { changed, user } = setup();
  await user.click(screen.getByRole('tab', { name: 'Groups' }));
  const add = screen.getByRole('button', { name: 'Add group' });
  await user.click(add);
  expect(screen.getByRole('textbox', { name: 'Group 1 query' })).toHaveFocus();
  await user.keyboard('file:music');
  fireEvent.change(screen.getByLabelText('Group 1 color'), { target: { value: '#ee99aa' } });
  await user.click(add);
  await user.keyboard('tag:studio');
  const secondId = changed.mock.lastCall?.[0].groups[1]?.id;
  await user.click(screen.getByRole('button', { name: 'Move group 2 up' }));
  expect(changed.mock.lastCall?.[0].groups).toEqual([
    expect.objectContaining({ id: secondId, query: 'tag:studio' }),
    expect.objectContaining({ query: 'file:music', color: '#ee99aa' }),
  ]);
  expect(screen.getByRole('textbox', { name: 'Group 1 query' })).toHaveFocus();
  await user.click(screen.getByRole('button', { name: 'Remove group 1' }));
  expect(screen.getByRole('textbox', { name: 'Group 1 query' })).toHaveValue('file:music');
  expect(screen.getByRole('button', { name: 'Move group 1 down' })).toBeDisabled();
});

it('exposes local directions and depth and keeps force and display settings through a tab switch', async () => {
  const { changed, reset, user } = setup(true);
  fireEvent.change(screen.getByRole('slider', { name: 'Depth' }), { target: { value: '3' } });
  await user.click(screen.getByRole('switch', { name: 'Incoming links' }));
  await user.click(screen.getByRole('switch', { name: 'Links between neighbors' }));
  await user.click(screen.getByRole('tab', { name: 'Forces' }));
  fireEvent.change(screen.getByRole('slider', { name: 'Link distance' }), { target: { value: '134' } });
  await user.click(screen.getByRole('tab', { name: 'Display' }));
  await user.click(screen.getByRole('switch', { name: 'Direction arrows' }));
  fireEvent.change(screen.getByRole('slider', { name: 'Node size' }), { target: { value: '1.4' } });
  expect(changed.mock.lastCall?.[0]).toMatchObject({ depth: 3, incoming: false, outgoing: true, neighborLinks: false, linkDistance: 134, arrows: true, nodeSize: 1.4 });
  await user.click(screen.getByRole('button', { name: 'Restore defaults' }));
  expect(reset).toHaveBeenCalledOnce();
  expect(screen.getByRole('slider', { name: 'Node size' })).toHaveValue(String(DEFAULT_GRAPH_OPTIONS.nodeSize));
});
