import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarAccess, CalendarInfo } from '../../lib/api';
import { LOCAL_CALENDAR } from '../../lib/calendarSources';
import type { DailyCalendarImport } from '../../lib/dailyCalendarImport';
import { CalendarImportPreferences } from './CalendarImportPreferences';

const state = vi.hoisted(() => {
  const value: {
    access: CalendarAccess;
    calendars: CalendarInfo[];
    requestAccess: ReturnType<typeof vi.fn<() => Promise<CalendarAccess>>>;
    openSettings: ReturnType<typeof vi.fn<(accounts?: boolean) => Promise<void>>>;
  } = {
    access: 'allowed',
    calendars: [],
    requestAccess: vi.fn<() => Promise<CalendarAccess>>(),
    openSettings: vi.fn<(accounts?: boolean) => Promise<void>>(),
  };
  return value;
});

vi.mock(import('../../lib/api'), async (original) => ({
  ...(await original()),
  calendarAccess: () => Promise.resolve(state.access),
  listCalendars: () => Promise.resolve(state.calendars),
  requestCalendarAccess: () => state.requestAccess(),
  openCalendarSettings: (accounts?: boolean) => state.openSettings(accounts),
  onCalendarChanged: (listen: () => void) => {
    window.addEventListener('test:calendar-sync', listen);
    return Promise.resolve(() => window.removeEventListener('test:calendar-sync', listen));
  },
}));

const personal: CalendarInfo = {
  id: LOCAL_CALENDAR,
  title: 'Personal',
  source: 'Epizen',
  color: '#8fbcaa',
  writable: true,
  default: false,
};

const sport: CalendarInfo = {
  id: 'sport',
  title: 'Sport',
  source: 'Apple',
  color: '#66aa77',
  writable: false,
  default: false,
};

beforeEach(() => {
  state.access = 'allowed';
  state.calendars = [personal];
  state.requestAccess.mockReset().mockImplementation(() => {
    state.access = 'allowed';
    state.calendars = [personal, sport];
    return Promise.resolve('allowed');
  });
  state.openSettings.mockReset().mockResolvedValue(undefined);
});

describe('CalendarImportPreferences', () => {
  it('shows a calm permission notice and waiting label instead of Remove when access is off', async () => {
    state.access = 'unknown';
    state.calendars = [personal];
    const value: DailyCalendarImport = {
      calendars: [{ id: 'sport', name: 'Apple · Sport', category: 'sport' }],
      excluded: [],
    };
    const onChange = vi.fn();
    render(<CalendarImportPreferences value={value} categories={['sport']} onChange={onChange} />);

    const notice = await screen.findByTestId('import-permission-notice');
    expect(notice).toHaveTextContent('Calendar access is off in macOS.');
    expect(screen.getByText('Apple · Sport')).toBeInTheDocument();
    expect(screen.getByText('Waiting for macOS calendar access')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Allow calendars' }));
    await waitFor(() => expect(state.requestAccess).toHaveBeenCalledOnce());
    await waitFor(() => expect(screen.queryByTestId('import-permission-notice')).not.toBeInTheDocument());
    expect(await screen.findByRole('checkbox', { name: 'Import from Apple · Sport' })).toBeChecked();
  });

  it('opens Calendar Settings when access is denied and refreshes automatically on focus', async () => {
    state.access = 'denied';
    state.calendars = [personal];
    const value: DailyCalendarImport = {
      calendars: [{ id: 'sport', name: 'Apple · Sport', category: 'sport' }],
      excluded: [],
    };
    render(<CalendarImportPreferences value={value} categories={['sport']} onChange={vi.fn()} />);

    const button = await screen.findByRole('button', { name: 'Open Calendar Settings' });
    await userEvent.click(button);
    expect(state.openSettings).toHaveBeenCalledWith(false);
    expect(state.requestAccess).not.toHaveBeenCalled();

    state.access = 'allowed';
    state.calendars = [personal, sport];
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByTestId('import-permission-notice')).not.toBeInTheDocument());
    expect(await screen.findByRole('checkbox', { name: 'Import from Apple · Sport' })).toBeChecked();
  });

  it('keeps Remove for genuinely missing calendars when access is allowed', async () => {
    state.access = 'allowed';
    state.calendars = [personal];
    const value: DailyCalendarImport = {
      calendars: [{ id: 'gone', name: 'Old Calendar', category: null }],
      excluded: [],
    };
    const onChange = vi.fn();
    render(<CalendarImportPreferences value={value} categories={['sport']} onChange={onChange} />);

    expect(await screen.findByText('Old Calendar')).toBeInTheDocument();
    expect(screen.queryByTestId('import-permission-notice')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(onChange).toHaveBeenCalledWith({ calendars: [], excluded: [] });
  });
});
