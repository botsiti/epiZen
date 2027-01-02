import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import type { Typography } from '../../lib/typography';
import { TypographyPreferences } from './TypographyPreferences';

it('lets notes use a local font and size independently of interface and code fonts', async () => {
  const update = vi.fn();
  const user = userEvent.setup();
  function Example() {
    const [value, setValue] = useState<Typography>();
    return <TypographyPreferences value={value} onChange={next => { update(next); setValue(next); }} />;
  }
  render(<Example />);
  async function pick(label: string, option: string) {
    await user.click(screen.getByRole('combobox', { name: label }));
    await user.click(screen.getByRole('option', { name: option }));
  }

  await pick('Interface font', 'Avenir Next');
  await pick('Monospace font', 'Menlo');
  await pick('Text font', 'Custom…');
  await user.type(screen.getByRole('textbox', { name: 'Custom text font' }), 'PT Serif{Enter}');
  expect(screen.getByRole('combobox', { name: 'Text font' })).toHaveTextContent('PT Serif');
  await user.click(screen.getByRole('button', { name: 'Increase font size' }));
  const others = { interfaceFont: 'Avenir Next', monospaceFont: 'Menlo' };
  expect(update).toHaveBeenLastCalledWith({ ...others, textFont: 'PT Serif', fontSize: 17 });
  await user.click(screen.getByRole('button', { name: 'Reset text font' }));
  expect(update).toHaveBeenLastCalledWith({ ...others, fontSize: 17 });
  await user.click(screen.getByRole('button', { name: 'Reset font size' }));
  expect(screen.getByRole('spinbutton', { name: 'Font size' })).toHaveValue(16.5);
  expect(update).toHaveBeenLastCalledWith(others);
});
