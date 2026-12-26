import {
  calendarAccess,
  openCalendarSettings,
  requestCalendarAccess,
  type CalendarAccess,
} from './api';

export interface AllowMacCalendarsResult {
  access: CalendarAccess;
  openedSettings: boolean;
}

export function isBlockedCalendarAccess(
  access: unknown,
): access is Exclude<CalendarAccess, 'allowed'> {
  return access === 'unknown' || access === 'denied';
}

export function calendarAccessActionLabel(access: CalendarAccess | undefined): string {
  return access === 'denied' ? 'Open Calendar Settings' : 'Allow calendars';
}

/**
 * One-click macOS calendar permission flow shared by the daily-import banner,
 * Calendar view, Calendars modal and Settings.
 * - `unknown` triggers the native macOS EventKit permission prompt.
 * - `denied` opens System Settings directly without re-calling `requestCalendarAccess()`.
 */
export async function allowMacCalendars(
  currentAccess?: CalendarAccess,
): Promise<AllowMacCalendarsResult> {
  const current = currentAccess ?? (await calendarAccess());
  if (current === 'allowed') {
    return { access: 'allowed', openedSettings: false };
  }
  if (current === 'denied') {
    await openCalendarSettings(false);
    return { access: 'denied', openedSettings: true };
  }
  const access = await requestCalendarAccess();
  return { access, openedSettings: false };
}
