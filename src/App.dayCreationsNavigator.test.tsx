import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import type { Settings, VaultFile } from './lib/api';
import * as zones from './lib/calendarZone';
import { checkToday } from './lib/useToday';

afterEach(async () => {
  await act(async () => {
    cleanup();
    await Promise.resolve();
  });
  clearMocks();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('DayCreationsView -> NotebookNavigator "Browse in Navigator" integration', () => {
  it.each(['UTC', undefined])('switches to a creation-date filter and respects the selected zone after a clock change (%s)', async (preference) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-03T08:00:00Z'));
    const zone = vi.spyOn(zones, 'systemCalendarZone').mockReturnValue('UTC');
    const root = '/test/dc-nav';
    const settings: Settings = {
      leftSidebarOpen: true,
      calendarTimeZone: preference,
      vaults: {
        [root]: {
          complete: true,
          plugins: { periodic: true, calendar: false, library: false },
        },
      },
      [`navigator:${root}`]: {
        mode: 'classic',
      },
    };

    const targetIso = '2026-08-01';
    const files: VaultFile[] = [
      {
        path: 'Notes/CreatedOnTarget.md',
        kind: 'note',
        created: Date.parse('2026-08-10T12:00:00Z'),
        modified: Date.parse('2026-08-10T12:00:00Z'),
        size: 64,
      },
      {
        path: 'Notes/OtherDay.md',
        kind: 'note',
        created: Date.parse('2026-08-05T12:00:00Z'),
        modified: Date.parse('2026-08-05T12:00:00Z'),
        size: 64,
      },
      {
        path: 'Calendar/2026-08-01.md',
        kind: 'note',
        created: Date.parse('2026-08-01T08:00:00Z'),
        modified: Date.parse('2026-08-01T08:00:00Z'),
        size: 64,
      },
    ];
    const texts = new Map<string, string>([
      ['Notes/CreatedOnTarget.md', '---\ncreation_date: 2026-08-01T14:00:00+02:00\n---\nTarget body.\n'],
      ['Notes/OtherDay.md', '---\ncreatedAt: 2026-08-05T09:00:00Z\n---\nOther body.\n'],
      ['Calendar/2026-08-01.md', '---\ndate: 2026-08-01\n---\nDaily note.\n'],
    ]);

    mockIPC(
      (command, payload) => {
        const args = (payload ?? {}) as { path?: string; patch?: Partial<Settings> };
        switch (command) {
          case 'vault_status':
            return { state: 'open', root, name: 'Test Vault', graphExclusions: [] };
          case 'read_vault_snapshot':
            return {
              files,
              folders: ['Notes', 'Calendar'],
              notes: [...texts].map(([path, text]) => ({ path, text })),
            };
          case 'list_files':
            return files;
          case 'list_folders':
          case 'list_wallpapers':
            return [];
          case 'read_all_notes':
            return [...texts].map(([path, text]) => ({ path, text }));
          case 'read_note':
            return args.path ? texts.get(args.path) : undefined;
          case 'get_settings':
            return structuredClone(settings);
          case 'update_settings':
            Object.assign(settings, args.patch);
            return structuredClone(settings);
          case 'update_nav_index_entries':
            return null;
          default:
            return null;
        }
      },
      { shouldMockEvents: true },
    );

    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.scrollTo = vi.fn();

    render(<App />);

    // Wait for mini-calendar to mount in Classic sidebar, then navigate to August 2026 if needed
    // and Option-click 2026-08-01 to open DayCreationsView.
    await screen.findByTestId('sidebar-vault');
    // Navigate calendar to 2026-08-01 via prev/next buttons until the target day cell is shown.
    const findTargetCell = () =>
      document.querySelector<HTMLButtonElement>(`button[data-testid="calendar-day"][data-date="${targetIso}"]`);

    for (let guard = 0; guard < 24 && !findTargetCell(); guard += 1) {
      const currentMonthLabel = document.querySelector('.calendar-month')?.textContent ?? '';
      const navBtn = currentMonthLabel.includes('2026') && /September|October|November|December/.test(currentMonthLabel)
        ? screen.getByTestId('calendar-prev')
        : screen.getByTestId('calendar-next');
      fireEvent.click(navBtn);
    }

    const dayCell = findTargetCell();
    expect(dayCell).toBeTruthy();

    // Option+click opens DayCreationsView for 2026-08-01.
    fireEvent.click(dayCell!, { altKey: true });

    const browseBtn = await screen.findByTestId('dc-browse-navigator');
    fireEvent.click(browseBtn);

    const filterInput = await screen.findByTestId('nav-filter-input');
    expect(filterInput).toHaveValue(`@c:${targetIso}`);

    // Verify Navigator switched out of Classic mode and shows CreatedOnTarget.md (excluding OtherDay and Daily Note).
    await waitFor(() => {
      expect(document.querySelector('[data-path="Notes/CreatedOnTarget.md"]')).toBeTruthy();
      expect(document.querySelector('[data-path="Notes/OtherDay.md"]')).toBeNull();
      expect(document.querySelector('[data-path="Calendar/2026-08-01.md"]')).toBeNull();
    });
    // The local date is still August 3, but the creation time at noon UTC is now August 2.
    zone.mockReturnValue('Pacific/Kiritimati');
    act(() => checkToday());
    await waitFor(() => {
      expect(Boolean(document.querySelector('[data-path="Notes/CreatedOnTarget.md"]'))).toBe(Boolean(preference));
    });
    zone.mockReturnValue('UTC');
    act(() => checkToday());
    await waitFor(() => expect(document.querySelector('[data-path="Notes/CreatedOnTarget.md"]')).toBeTruthy());
  });
});
