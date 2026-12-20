import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import { formatDate, today } from '../../lib/dates';
import { MobileEditorToolbar } from './MobileEditorToolbar';
import { MobileShell } from './MobileShell';
import type { MobilePeriod } from './MobilePeriodicView';

const syncMocks = vi.hoisted(() => ({
  gitSyncStatus: vi.fn(),
  mobileVaultLocations: vi.fn(),
}));

vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return {
    ...actual,
    gitSyncStatus: syncMocks.gitSyncStatus,
    mobileVaultLocations: syncMocks.mobileVaultLocations,
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  syncMocks.gitSyncStatus.mockResolvedValue({
    connected: false,
    hasToken: false,
    conflicts: [],
    pendingLocalChanges: 0,
  });
  syncMocks.mobileVaultLocations.mockResolvedValue([
    {
      id: 'documents',
      label: 'On My iPhone (Documents)',
      path: '/mobile/Documents/Epizen Vault',
      kind: 'documents',
      exists: true,
      active: true,
    },
  ]);
});

afterEach(() => {
  cleanup();
});

function buildFixture() {
  const now = today();
  const iso = formatDate(now, 'YYYY-MM-DD');
  const todayPath = `Periodic/Daily/${iso}.md`;
  const files: VaultFile[] = [
    { path: todayPath, kind: 'note' },
    { path: 'Welcome.md', kind: 'note' },
    { path: 'Ideas/Roadmap.md', kind: 'note' },
  ];
  const texts = new Map<string, string>([
    [
      todayPath,
      `---\ndate: ${iso}\nsummary: Calm mobile sprint\n---\n\n# ${iso}\n\n- [ ] Draft release notes\n- [x] Verify iOS build\n`,
    ],
    ['Welcome.md', '# Welcome\n\nPlain Markdown notes.'],
    ['Ideas/Roadmap.md', '# Roadmap\n\nMobile v1 launch.'],
  ]);
  const resolvePeriodicPath = (period: MobilePeriod, date: Date) => {
    const key = formatDate(date, 'YYYY-MM-DD');
    if (period === 'week') return `Periodic/Weekly/${key}.md`;
    if (period === 'month') return `Periodic/Monthly/${key.slice(0, 7)}.md`;
    return `Periodic/Daily/${key}.md`;
  };
  return { todayPath, files, texts, resolvePeriodicPath };
}

describe('MobileShell', () => {
  it('renders 5-tab bottom bar, Today tasks, habits, and saves one-tap task toggles', () => {
    const { todayPath, files, texts, resolvePeriodicPath } = buildFixture();
    const onSavePeriodicNote = vi.fn();
    const onToggleHabit = vi.fn();

    render(
      <MobileShell
        vaultName="Epizen Vault"
        isNativeMobile
        files={files}
        texts={texts}
        habits={[{ id: 'read', name: 'Daily Reading', done: false }]}
        linkTargets={[]}
        resolvePeriodicPath={resolvePeriodicPath}
        onSavePeriodicNote={onSavePeriodicNote}
        onSaveNote={vi.fn()}
        onCreateNote={vi.fn()}
        onToggleHabit={onToggleHabit}
        onOpenModuleView={vi.fn()}
      />,
    );

    expect(screen.getByTestId('mobile-tabbar')).toBeInTheDocument();
    expect(screen.getByTestId('mobile-stat-tasks')).toHaveTextContent('1/2');
    expect(screen.getByTestId('mobile-summary-input')).toHaveValue('Calm mobile sprint');

    // Tap first unchecked task
    const toggleButtons = screen.getAllByTestId(/^mobile-task-toggle-/);
    fireEvent.click(toggleButtons[0]!);
    expect(onSavePeriodicNote).toHaveBeenCalledTimes(1);
    const savedArgs = onSavePeriodicNote.mock.calls[0]!;
    expect(savedArgs[0]).toBe(todayPath);
    expect(savedArgs[1]).toContain('- [x] Draft release notes');

    // Tap habit chip
    fireEvent.click(screen.getByText('Daily Reading'));
    expect(onToggleHabit).toHaveBeenCalledWith('read');
  });

  it('switches Periodic between Daily, Weekly, Monthly and supports horizontal swipe navigation', () => {
    const { files, texts, resolvePeriodicPath } = buildFixture();
    render(
      <MobileShell
        vaultName="Epizen Vault"
        isNativeMobile
        files={files}
        texts={texts}
        habits={[]}
        linkTargets={[]}
        resolvePeriodicPath={resolvePeriodicPath}
        onSavePeriodicNote={vi.fn()}
        onSaveNote={vi.fn()}
        onCreateNote={vi.fn()}
        onOpenModuleView={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('mobile-tab-periodic'));
    expect(screen.getByTestId('mobile-period-switcher')).toBeInTheDocument();

    const initialHeading = screen.getByTestId('mobile-period-heading').textContent;
    const periodicView = screen.getByTestId('mobile-periodic-view');
    fireEvent.touchStart(periodicView, { touches: [{ clientX: 240 }] });
    fireEvent.touchEnd(periodicView, { changedTouches: [{ clientX: 120 }] });
    expect(screen.getByTestId('mobile-period-heading').textContent).not.toBe(initialHeading);

    fireEvent.click(screen.getByTestId('mobile-period-week'));
    expect(screen.getByTestId('mobile-period-heading').textContent).toContain('Week of');

    fireEvent.click(screen.getByTestId('mobile-period-month'));
    expect(screen.getByText('Monthly Review')).toBeInTheDocument();
  });

  it('opens Quick Capture sheet, Notes browser search, More drawer, and Vault Sync sheet', async () => {
    const { files, texts, resolvePeriodicPath } = buildFixture();
    const onSavePeriodicNote = vi.fn();
    const onOpenModuleView = vi.fn();

    render(
      <MobileShell
        vaultName="Epizen Vault"
        isNativeMobile
        files={files}
        texts={texts}
        habits={[]}
        linkTargets={[]}
        resolvePeriodicPath={resolvePeriodicPath}
        onSavePeriodicNote={onSavePeriodicNote}
        onSaveNote={vi.fn()}
        onCreateNote={vi.fn()}
        onOpenModuleView={onOpenModuleView}
      />,
    );

    // Quick Capture (+)
    fireEvent.click(screen.getByTestId('mobile-tab-capture'));
    fireEvent.change(screen.getByTestId('mobile-capture-input'), { target: { value: 'Ship Android APK' } });
    fireEvent.click(screen.getByTestId('mobile-capture-submit'));
    await waitFor(() => expect(onSavePeriodicNote).toHaveBeenCalled());
    expect(onSavePeriodicNote.mock.calls[0]?.[1]).toContain('- [ ] Ship Android APK');

    // Notes browser + search + open detail
    fireEvent.click(screen.getByTestId('mobile-tab-notes'));
    fireEvent.change(screen.getByTestId('mobile-notes-search'), { target: { value: 'Roadmap' } });
    expect(screen.getByTestId('mobile-note-item-Roadmap')).toBeInTheDocument();
    expect(screen.queryByTestId('mobile-note-item-Welcome')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('mobile-note-item-Roadmap'));
    expect(screen.getByTestId('mobile-note-detail')).toBeInTheDocument();

    // More drawer -> Vault Sync sheet & module navigation
    fireEvent.click(screen.getByTestId('mobile-tab-more'));
    expect(screen.getByTestId('mobile-more-drawer')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('mobile-more-sync'));
    await waitFor(() => expect(screen.getByTestId('vault-sync-sheet')).toBeInTheDocument());
    fireEvent.click(screen.getByLabelText('Close Vault Sync'));

    fireEvent.click(screen.getByTestId('mobile-tab-more'));
    fireEvent.click(screen.getByTestId('mobile-more-habits'));
    expect(onOpenModuleView).toHaveBeenCalledWith('habits');
  });

  it('tracks visualViewport keyboard height in MobileEditorToolbar and dispatches formatting', () => {
    const dispatch = vi.fn();
    const focus = vi.fn();
    const blur = vi.fn();
    const fakeView = {
      state: {
        doc: { lineAt: () => ({ from: 0, text: 'Hello' }) },
        selection: { main: { from: 0 } },
        sliceDoc: () => 'Hello',
        changeByRange: (fn: (range: { from: number; to: number }) => unknown) => fn({ from: 0, to: 5 }),
      },
      dispatch,
      focus,
      contentDOM: { blur },
    } as unknown as Parameters<typeof MobileEditorToolbar>[0]['view'];

    const listeners = new Map<string, () => void>();
    const originalVV = window.visualViewport;
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 844 });
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: {
        height: 544,
        offsetTop: 0,
        addEventListener: (name: string, fn: () => void) => listeners.set(name, fn),
        removeEventListener: vi.fn(),
      },
    });

    try {
      const onDone = vi.fn();
      render(<MobileEditorToolbar view={fakeView} visible onDone={onDone} />);
      const bar = screen.getByTestId('mobile-editor-toolbar');
      expect(bar).toHaveStyle({ bottom: '300px' });

      fireEvent.click(screen.getByTestId('mobile-fmt-h1'));
      expect(dispatch).toHaveBeenCalled();
      expect(focus).toHaveBeenCalled();

      fireEvent.click(screen.getByTestId('mobile-fmt-done'));
      expect(blur).toHaveBeenCalled();
      expect(onDone).toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, 'visualViewport', { configurable: true, value: originalVV });
    }
  });
});
