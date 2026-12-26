import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import type { CalendarInfo } from '../../lib/api';
import { CategoryCalendarPreferences } from './CategoryCalendarPreferences';

const calendars = vi.hoisted(() => ({
  list: [] as CalendarInfo[],
}));

vi.mock(import('../../lib/api'), async (original) => ({
  ...(await original()),
  listCalendars: () => Promise.resolve(calendars.list),
}));

beforeEach(() => {
  calendars.list = [
    { id: 'edu', title: 'education', source: 'iCloud', color: '#5b8def', writable: true, default: false },
    { id: 'sport', title: 'sport', source: 'iCloud', color: '#86d8ac', writable: true, default: false },
    { id: 'epizen:personal', title: 'Personal', source: 'Epizen', color: '#8fbcaa', writable: true, default: false },
    { id: 'holidays', title: 'Holidays', source: 'Subscribed', color: '#e0707f', writable: false, default: false },
  ];
});

it('allows many-to-one category mappings, shows Automatic fallback, and displays unavailable saved calendars gracefully', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const { rerender } = render(
    <CategoryCalendarPreferences
      value={{ kaizen: 'edu', book: 'disconnected-id' }}
      categories={['code', 'kaizen', 'meditation', 'sport', 'book']}
      onChange={onChange}
    />,
  );

  // Automatic shows the resolved Senioro fallback transparently.
  const codeTrigger = await screen.findByTestId('category-calendar-code');
  expect(codeTrigger).toHaveAttribute('data-value', '');
  expect(codeTrigger).toHaveTextContent('Automatic (iCloud · education)');

  // Unavailable saved calendar renders cleanly without crashing.
  const bookTrigger = screen.getByTestId('category-calendar-book');
  expect(bookTrigger).toHaveAttribute('data-value', 'disconnected-id');
  expect(bookTrigger).toHaveTextContent('Unavailable calendar');

  // Assign meditation to iCloud · sport (sharing with sport) and verify Personal is offered too.
  const meditationTrigger = screen.getByTestId('category-calendar-meditation');
  await user.click(meditationTrigger);
  const listbox = screen.getByRole('listbox');
  expect(within(listbox).getByRole('option', { name: 'Epizen · Personal' })).toBeVisible();
  expect(within(listbox).queryByRole('option', { name: 'Subscribed · Holidays' })).toBeNull();
  await user.click(within(listbox).getByRole('option', { name: 'iCloud · sport' }));
  expect(onChange).toHaveBeenLastCalledWith({
    kaizen: 'edu',
    book: 'disconnected-id',
    meditation: 'sport',
  });

  // Switching kaizen back to Automatic removes its explicit key.
  rerender(
    <CategoryCalendarPreferences
      value={{ kaizen: 'edu', book: 'disconnected-id', meditation: 'sport' }}
      categories={['code', 'kaizen', 'meditation', 'sport', 'book']}
      onChange={onChange}
    />,
  );
  await user.click(screen.getByTestId('category-calendar-kaizen'));
  await user.click(screen.getByRole('option', { name: /Automatic/ }));
  expect(onChange).toHaveBeenLastCalledWith({
    book: 'disconnected-id',
    meditation: 'sport',
  });
});
