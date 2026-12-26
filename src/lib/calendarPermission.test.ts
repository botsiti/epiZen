import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CalendarAccess } from './api';

const api = vi.hoisted(() => {
  const state: {
    access: CalendarAccess;
    calendarAccess: ReturnType<typeof vi.fn<() => Promise<CalendarAccess>>>;
    requestCalendarAccess: ReturnType<typeof vi.fn<() => Promise<CalendarAccess>>>;
    openCalendarSettings: ReturnType<typeof vi.fn<(accounts?: boolean) => Promise<void>>>;
  } = {
    access: 'unknown',
    calendarAccess: vi.fn<() => Promise<CalendarAccess>>(),
    requestCalendarAccess: vi.fn<() => Promise<CalendarAccess>>(),
    openCalendarSettings: vi.fn<(accounts?: boolean) => Promise<void>>(),
  };
  return state;
});

vi.mock(import('./api'), async (original) => ({
  ...(await original()),
  calendarAccess: () => api.calendarAccess(),
  requestCalendarAccess: () => api.requestCalendarAccess(),
  openCalendarSettings: (accounts?: boolean) => api.openCalendarSettings(accounts),
}));

import { allowMacCalendars } from './calendarPermission';

beforeEach(() => {
  api.access = 'unknown';
  api.calendarAccess.mockReset().mockImplementation(() => Promise.resolve(api.access));
  api.requestCalendarAccess.mockReset().mockImplementation(() => Promise.resolve('allowed'));
  api.openCalendarSettings.mockReset().mockResolvedValue(undefined);
});

describe('allowMacCalendars', () => {
  it('requests native macOS EventKit access when status is unknown', async () => {
    const result = await allowMacCalendars('unknown');
    expect(result).toEqual({ access: 'allowed', openedSettings: false });
    expect(api.calendarAccess).not.toHaveBeenCalled();
    expect(api.requestCalendarAccess).toHaveBeenCalledOnce();
    expect(api.openCalendarSettings).not.toHaveBeenCalled();
  });

  it('opens Calendar Settings directly without calling requestCalendarAccess when denied', async () => {
    api.access = 'denied';
    const result = await allowMacCalendars();
    expect(result).toEqual({ access: 'denied', openedSettings: true });
    expect(api.calendarAccess).toHaveBeenCalledOnce();
    expect(api.openCalendarSettings).toHaveBeenCalledWith(false);
    expect(api.requestCalendarAccess).not.toHaveBeenCalled();
  });

  it('returns immediately when calendar access is already allowed', async () => {
    api.access = 'allowed';
    const result = await allowMacCalendars();
    expect(result).toEqual({ access: 'allowed', openedSettings: false });
    expect(api.requestCalendarAccess).not.toHaveBeenCalled();
    expect(api.openCalendarSettings).not.toHaveBeenCalled();
  });
});
