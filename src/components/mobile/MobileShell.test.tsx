import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import { formatDate, today } from '../../lib/dates';
import { parseNote } from '../../lib/frontmatter';
import type { Habit } from '../../lib/habits';
import { MobileEditorToolbar } from './MobileEditorToolbar';
import { MobileShell } from './MobileShell';
import { setVaultImageProtocolMode, setVaultImageScope } from '../useVaultImage';
import type { MobilePeriod } from './MobilePeriodicView';
import {
  computeMobileHabits,
  extractPeriodicSummary,
  updatePeriodicSummary,
  validateMobileNoteTitle,
} from './mobileHabits';

const syncMocks = vi.hoisted(() => ({
  gitSyncStatus: vi.fn(),
  mobileVaultLocations: vi.fn(),
}));

const editorCallbacks = vi.hoisted(() => ({
  latestOnChange: null as ((next: string) => void) | null,
  latestOnOpenWikiLink: null as ((target: string) => void) | null,
}));

vi.mock('../Editor', () => ({
  Editor: ({
    initial,
    onChange,
    onOpenWikiLink,
  }: {
    initial: string;
    onChange?: (next: string) => void;
    onOpenWikiLink?: (target: string) => void;
  }) => {
    editorCallbacks.latestOnChange = onChange ?? null;
    editorCallbacks.latestOnOpenWikiLink = onOpenWikiLink ?? null;
    return (
      <div data-testid="mock-codemirror-editor">
        <textarea
          aria-label="Mock editor"
          data-testid="mock-editor-input"
          defaultValue={initial}
          onChange={(e) => onChange?.(e.target.value)}
        />
        <a
          href="#wikilink"
          className="cm-wikilink"
          data-testid="mock-heading-wikilink"
          onClick={(e) => {
            e.preventDefault();
            onOpenWikiLink?.('Guide#Section|Read Section');
          }}
        >
          Guide#Section
        </a>
      </div>
    );
  },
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
  editorCallbacks.latestOnChange = null;
  editorCallbacks.latestOnOpenWikiLink = null;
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
  vi.useRealTimers();
  setVaultImageProtocolMode('auto');
  setVaultImageScope(undefined);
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
    { path: 'Docs/Guide.md', kind: 'note' },
  ];
  const texts = new Map<string, string>([
    [
      todayPath,
      `---\ndate: ${iso}\nsummary: Calm mobile sprint\n---\n\n# ${iso}\n\n- [ ] Draft release notes\n- [x] Verify iOS build\n`,
    ],
    ['Welcome.md', '# Welcome\n\nPlain Markdown notes.'],
    ['Ideas/Roadmap.md', '# Roadmap\n\nMobile v1 launch.'],
    ['Docs/Guide.md', '# Guide\n\n## Section\n\nDetailed steps.'],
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
  it('renders 5-tab bottom bar, Today tasks, habits, and saves one-tap task toggles', async () => {
    const { todayPath, files, texts, resolvePeriodicPath } = buildFixture();
    const onSavePeriodicNote = vi.fn().mockResolvedValue(undefined);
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
    await waitFor(() => expect(onSavePeriodicNote).toHaveBeenCalledTimes(1));
    const savedArgs = onSavePeriodicNote.mock.calls[0]!;
    expect(savedArgs[0]).toBe(todayPath);
    expect(savedArgs[1]).toContain('- [x] Draft release notes');

    // Tap habit chip
    fireEvent.click(screen.getByText('Daily Reading'));
    expect(onToggleHabit).toHaveBeenCalledWith('read');
  });

  it('switches Periodic between Daily, Weekly, Monthly and guards horizontal swipe navigation', () => {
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

    // Vertical/diagonal scroll must NOT flip dates
    fireEvent.touchStart(periodicView, { touches: [{ clientX: 240, clientY: 100 }] });
    fireEvent.touchEnd(periodicView, { changedTouches: [{ clientX: 160, clientY: 220 }] });
    expect(screen.getByTestId('mobile-period-heading').textContent).toBe(initialHeading);

    // Clear horizontal swipe flips date
    fireEvent.touchStart(periodicView, { touches: [{ clientX: 240, clientY: 100 }] });
    fireEvent.touchEnd(periodicView, { changedTouches: [{ clientX: 120, clientY: 105 }] });
    expect(screen.getByTestId('mobile-period-heading').textContent).not.toBe(initialHeading);

    fireEvent.click(screen.getByTestId('mobile-period-week'));
    expect(screen.getByTestId('mobile-period-heading').textContent).toContain('Week of');

    fireEvent.click(screen.getByTestId('mobile-period-month'));
    expect(screen.getByText('Monthly Review')).toBeInTheDocument();
  });

  it('opens Quick Capture sheet, Notes browser search, More drawer, Vault Sync sheet, and dismisses modals with Escape', async () => {
    const { files, texts, resolvePeriodicPath } = buildFixture();
    const onSavePeriodicNote = vi.fn().mockResolvedValue(undefined);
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

    // Quick Capture (+) — Escape dismisses
    fireEvent.click(screen.getByTestId('mobile-tab-capture'));
    expect(screen.getByTestId('mobile-quick-capture')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('mobile-quick-capture')).not.toBeInTheDocument();

    // Quick Capture (+) — routes into ### Captures
    fireEvent.click(screen.getByTestId('mobile-tab-capture'));
    fireEvent.change(screen.getByTestId('mobile-capture-input'), { target: { value: 'Ship Android APK' } });
    fireEvent.click(screen.getByTestId('mobile-capture-submit'));
    await waitFor(() => expect(onSavePeriodicNote).toHaveBeenCalled());
    const capturedBody = onSavePeriodicNote.mock.calls[0]?.[1] as string;
    expect(capturedBody).toContain('### Captures');
    expect(capturedBody).toContain('- [ ] Ship Android APK');

    // Notes browser + search + open detail
    fireEvent.click(screen.getByTestId('mobile-tab-notes'));
    fireEvent.change(screen.getByTestId('mobile-notes-search'), { target: { value: 'Roadmap' } });
    expect(screen.getByTestId('mobile-note-item-Roadmap')).toBeInTheDocument();
    expect(screen.queryByTestId('mobile-note-item-Welcome')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('mobile-note-item-Roadmap'));
    expect(screen.getByTestId('mobile-note-detail')).toBeInTheDocument();

    // More drawer -> Escape dismisses
    fireEvent.click(screen.getByTestId('mobile-tab-more'));
    expect(screen.getByTestId('mobile-more-drawer')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('mobile-more-drawer')).not.toBeInTheDocument();

    // More drawer -> Vault Sync sheet -> Escape dismisses
    fireEvent.click(screen.getByTestId('mobile-tab-more'));
    fireEvent.click(screen.getByTestId('mobile-more-sync'));
    await waitFor(() => expect(screen.getByTestId('vault-sync-sheet')).toBeInTheDocument());
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('vault-sync-sheet')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('mobile-tab-more'));
    fireEvent.click(screen.getByTestId('mobile-more-habits'));
    expect(onOpenModuleView).toHaveBeenCalledWith('habits');
  });

  it('debounces rapid typing with monotonic expected tokens and navigates [[Guide#Section]] without hijacking taps', async () => {
    const { files, texts, resolvePeriodicPath } = buildFixture();
    const onSaveNote = vi.fn().mockResolvedValue(undefined);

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
        onSaveNote={onSaveNote}
        onCreateNote={vi.fn()}
        onOpenModuleView={vi.fn()}
      />,
    );

    // Open Welcome.md
    fireEvent.click(screen.getByTestId('mobile-tab-notes'));
    fireEvent.click(screen.getByTestId('mobile-note-item-Welcome'));
    expect(screen.getByTestId('mobile-note-detail')).toBeInTheDocument();

    // Tapping a [[Guide#Section|Read Section]] wikilink navigates directly to Docs/Guide.md!
    fireEvent.click(screen.getByTestId('mock-heading-wikilink'));
    expect(screen.getByText('Docs/Guide.md')).toBeInTheDocument();

    // Enter Edit mode and type rapidly twice before debounce fires
    fireEvent.click(screen.getByTestId('mobile-note-edit-btn'));
    const input = screen.getByTestId('mock-editor-input');
    fireEvent.change(input, { target: { value: '# Guide\n\nEdit 1' } });
    fireEvent.change(input, { target: { value: '# Guide\n\nEdit 1 and 2' } });
    // Debounced: not written synchronously on every keystroke
    expect(onSaveNote).not.toHaveBeenCalled();

    // Clicking Done flushes once with latest draft & initial expected token
    fireEvent.click(screen.getByTestId('mobile-note-edit-btn'));
    await waitFor(() => expect(onSaveNote).toHaveBeenCalledTimes(1));
    expect(onSaveNote).toHaveBeenCalledWith(
      'Docs/Guide.md',
      '# Guide\n\nEdit 1 and 2',
      '# Guide\n\n## Section\n\nDetailed steps.',
    );

    // Second edit after first save completes uses updated monotonic expected token
    fireEvent.click(screen.getByTestId('mobile-note-edit-btn'));
    fireEvent.change(screen.getByTestId('mock-editor-input'), {
      target: { value: '# Guide\n\nEdit 3' },
    });
    fireEvent.click(screen.getByTestId('mobile-note-back'));
    await waitFor(() => expect(onSaveNote).toHaveBeenCalledTimes(2));
    expect(onSaveNote).toHaveBeenNthCalledWith(
      2,
      'Docs/Guide.md',
      '# Guide\n\nEdit 3',
      '# Guide\n\nEdit 1 and 2',
    );
  });

  it('supports nested folder/tag drill-down, sort picker, stripped previews, and cover-only thumbnails in MobileNotesBrowser', () => {
    setVaultImageProtocolMode('protocol');
    setVaultImageScope('/mobile-vault');
    const nowMs = Date.UTC(2026, 11, 26, 12, 0, 0);
    const files: VaultFile[] = [
      { path: 'Projects/epiZen/Design.md', kind: 'note', created: nowMs, modified: nowMs, size: 120 },
      { path: 'Projects/Overview.md', kind: 'note', created: nowMs - 86_400_000, modified: nowMs - 86_400_000, size: 80 },
      { path: 'Notes/Plain.md', kind: 'note', created: nowMs - 172_800_000, modified: nowMs - 172_800_000, size: 50 },
      { path: 'Projects/epiZen/cover.png', kind: 'image', modified: 1735224000000 },
    ];
    const texts = new Map<string, string>([
      ['Projects/epiZen/Design.md', '---\ntags: [ui/mobile]\n---\n![[cover.png]]\nTouch-first calm navigator cards.\n- [ ] Verify 44pt targets\n'],
      ['Projects/Overview.md', '---\ntags: [planning]\n---\nProject roadmap overview.\n'],
      ['Notes/Plain.md', 'Plain note without thumbnail or tags.\n'],
    ]);
    const { resolvePeriodicPath } = buildFixture();

    render(
      <MobileShell
        vaultName="Epizen Vault"
        isNativeMobile
        files={files}
        folders={['Projects', 'Projects/epiZen', 'Notes']}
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

    fireEvent.click(screen.getByTestId('mobile-tab-notes'));

    // Cover thumbnail appears ONLY on Design.md with w=112&m=<modified>, never empty placeholder on Plain.md
    const thumbs = screen.getAllByTestId('mobile-note-thumb');
    expect(thumbs).toHaveLength(1);
    expect(thumbs[0]!.getAttribute('src')).toMatch(/\?w=112&v=\d+&m=1735224000000$/);
    expect(screen.getByText(/Touch-first calm navigator cards\./)).toBeVisible();

    // Nested folder drill-down: Projects -> Projects/epiZen -> up to Projects
    fireEvent.click(screen.getByTestId('mobile-folder-pill-Projects'));
    expect(screen.getByTestId('mobile-note-item-Design')).toBeVisible();
    expect(screen.getByTestId('mobile-note-item-Overview')).toBeVisible();
    expect(screen.queryByTestId('mobile-note-item-Plain')).toBeNull();

    fireEvent.click(screen.getByTestId('mobile-folder-pill-Projects/epiZen'));
    expect(screen.getByTestId('mobile-note-item-Design')).toBeVisible();
    expect(screen.queryByTestId('mobile-note-item-Overview')).toBeNull();

    fireEvent.click(screen.getByTestId('mobile-folder-up'));
    expect(screen.getByTestId('mobile-note-item-Overview')).toBeVisible();

    // Tag browsing: switch to #Tags pills and drill into #ui -> #ui/mobile
    fireEvent.click(screen.getByTestId('mobile-pill-all'));
    fireEvent.click(screen.getByTestId('mobile-toggle-tags'));
    fireEvent.click(screen.getByTestId('mobile-tag-pill-ui'));
    expect(screen.getByTestId('mobile-note-item-Design')).toBeVisible();
    expect(screen.queryByTestId('mobile-note-item-Plain')).toBeNull();

    // Sort picker switches to Title A-Z
    fireEvent.click(screen.getByTestId('mobile-pill-all'));
    fireEvent.change(screen.getByTestId('mobile-notes-sort'), { target: { value: 'title-asc' } });
    const renderedTitles = screen.getAllByTestId(/^mobile-note-item-/).map((el) => el.getAttribute('data-testid'));
    expect(renderedTitles).toEqual([
      'mobile-note-item-Design',
      'mobile-note-item-Overview',
      'mobile-note-item-Plain',
    ]);
  });

  it('flushes unsaved periodic summary draft when switching tabs', async () => {
    const { todayPath, files, texts, resolvePeriodicPath } = buildFixture();
    const onSavePeriodicNote = vi.fn().mockResolvedValue(undefined);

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
        onOpenModuleView={vi.fn()}
      />,
    );

    // Edit summary without blurring or tapping Done, then immediately switch bottom tab to Notes
    fireEvent.change(screen.getByTestId('mobile-summary-input'), {
      target: { value: 'Review: PR #92 [urgent]' },
    });
    fireEvent.click(screen.getByTestId('mobile-tab-notes'));

    await waitFor(() => expect(onSavePeriodicNote).toHaveBeenCalledTimes(1));
    const [savedPath, savedText] = onSavePeriodicNote.mock.calls[0] as [string, string];
    expect(savedPath).toBe(todayPath);
    expect(parseNote(savedText).properties.summary).toBe('Review: PR #92 [urgent]');
  });

  it('tracks visualViewport keyboard height with GPU translate3d in MobileEditorToolbar and dispatches formatting', () => {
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
      expect(bar.style.transform).toBe('translate3d(0, -300px, 0)');
      expect(screen.getByLabelText('Bold')).toBeInTheDocument();
      expect(screen.getByLabelText('Checklist')).toBeInTheDocument();
      expect(screen.getByLabelText('Wikilink')).toBeInTheDocument();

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

  it('keeps draft open with inline Retry/Copy recovery when Back flush fails, then closes once Retry succeeds (P0-6)', async () => {
    const { files, texts, resolvePeriodicPath } = buildFixture();
    let shouldFail = true;
    const onSaveNote = vi.fn().mockImplementation(() => (
      shouldFail ? Promise.reject(new Error('Disk full')) : Promise.resolve()
    ));

    render(
      <MobileShell
        vaultName="Epizen Vault"
        vaultRoot="/mobile/vault-p06"
        isNativeMobile
        files={files}
        texts={texts}
        habits={[]}
        linkTargets={[]}
        resolvePeriodicPath={resolvePeriodicPath}
        onSavePeriodicNote={vi.fn()}
        onSaveNote={onSaveNote}
        onCreateNote={vi.fn()}
        onOpenModuleView={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('mobile-tab-notes'));
    fireEvent.click(screen.getByTestId('mobile-note-item-Welcome'));
    fireEvent.click(screen.getByTestId('mobile-note-edit-btn'));

    // Modify draft, then immediately tap Back while save fails
    fireEvent.change(screen.getByTestId('mock-editor-input'), {
      target: { value: '# Welcome\n\nUnsaved precious thought.' },
    });
    fireEvent.click(screen.getByTestId('mobile-note-back'));

    // Detail view MUST remain open with inline error + Retry + Copy draft
    const err = await screen.findByTestId('mobile-note-save-error');
    expect(err).toHaveTextContent('Disk full');
    expect(screen.getByTestId('mobile-note-detail')).toBeInTheDocument();
    expect(screen.getByTestId('mobile-note-save-retry')).toBeInTheDocument();
    expect(screen.getByTestId('mobile-note-save-copy')).toBeInTheDocument();

    // Retry once disk succeeds -> error clears and Back cleanly exits to list
    shouldFail = false;
    fireEvent.click(screen.getByTestId('mobile-note-save-retry'));
    await waitFor(() => expect(screen.queryByTestId('mobile-note-save-error')).toBeNull());
    fireEvent.click(screen.getByTestId('mobile-note-back'));
    await waitFor(() => expect(screen.queryByTestId('mobile-note-detail')).toBeNull());
    expect(screen.getByTestId('mobile-notes-browser')).toBeInTheDocument();
  });

  it('prevents stale v1 reload across rapid Back -> Reopen and sends expected === v2 on follow-up edits (P0-6)', async () => {
    const { files, texts, resolvePeriodicPath } = buildFixture();
    let resolveFirstSave!: () => void;
    let callIdx = 0;
    const onSaveNote = vi.fn().mockImplementation(() => {
      callIdx += 1;
      if (callIdx === 1) {
        return new Promise<void>((resolve) => {
          resolveFirstSave = resolve;
        });
      }
      return Promise.resolve();
    });

    render(
      <MobileShell
        vaultName="Epizen Vault"
        vaultRoot="/mobile/vault-p06-reopen"
        isNativeMobile
        files={files}
        texts={texts}
        habits={[]}
        linkTargets={[]}
        resolvePeriodicPath={resolvePeriodicPath}
        onSavePeriodicNote={vi.fn()}
        onSaveNote={onSaveNote}
        onCreateNote={vi.fn()}
        onOpenModuleView={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('mobile-tab-notes'));
    fireEvent.click(screen.getByTestId('mobile-note-item-Welcome'));
    fireEvent.click(screen.getByTestId('mobile-note-edit-btn'));

    // Edit v1 -> v2 and tap Back (starts deferred save and awaits it before closing)
    fireEvent.change(screen.getByTestId('mock-editor-input'), {
      target: { value: '# Welcome\n\nVersion 2' },
    });
    fireEvent.click(screen.getByTestId('mobile-note-back'));
    await waitFor(() => expect(onSaveNote).toHaveBeenCalledTimes(1));
    expect(onSaveNote).toHaveBeenLastCalledWith(
      'Welcome.md',
      '# Welcome\n\nVersion 2',
      '# Welcome\n\nPlain Markdown notes.',
    );

    // Finish first save (notice parent `texts` Map still has stale v1!)
    act(() => {
      resolveFirstSave();
    });
    await waitFor(() => expect(screen.getByTestId('mobile-notes-browser')).toBeInTheDocument());

    // Immediately reopen Welcome.md: must show Version 2 (NOT stale v1)
    fireEvent.click(screen.getByTestId('mobile-note-item-Welcome'));
    const input = screen.getByTestId<HTMLTextAreaElement>('mock-editor-input');
    expect(input.value).toBe('# Welcome\n\nVersion 2');

    // Follow-up edit v2 -> v3 must pass expected === Version 2
    fireEvent.click(screen.getByTestId('mobile-note-edit-btn'));
    fireEvent.change(input, { target: { value: '# Welcome\n\nVersion 3' } });
    fireEvent.click(screen.getByTestId('mobile-note-edit-btn'));
    await waitFor(() => expect(onSaveNote).toHaveBeenCalledTimes(2));
    expect(onSaveNote).toHaveBeenLastCalledWith(
      'Welcome.md',
      '# Welcome\n\nVersion 3',
      '# Welcome\n\nVersion 2',
    );
  });

  it('guards mixed CRLF/LF notes read-only and virtualizes 400 mobile notes with zero gap drift (P0-6, P1-16)', async () => {
    const baseMs = Date.UTC(2026, 11, 26, 12, 0, 0);
    const files: VaultFile[] = [];
    const texts = new Map<string, string>();
    for (let i = 0; i < 400; i += 1) {
      const path = `Bulk/Note-${String(i).padStart(3, '0')}.md`;
      const ms = baseMs - i * 60_000;
      files.push({ path, kind: 'note', created: ms, modified: ms, size: 40 });
      texts.set(
        path,
        i === 0 ? 'Mixed\r\nline endings\nhere' : `# Note ${i}\n\nSummary body line for mobile card ${i}.`,
      );
    }
    const resolvePeriodicPath = (_p: MobilePeriod, d: Date) => `Periodic/Daily/${formatDate(d, 'YYYY-MM-DD')}.md`;

    render(
      <MobileShell
        vaultName="Bulk Mobile"
        vaultRoot="/mobile/vault-bulk"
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

    fireEvent.click(screen.getByTestId('mobile-tab-notes'));
    const list = screen.getByTestId('mobile-notes-browser').querySelector<HTMLDivElement>('.mobile-note-list')!;
    // Scroll to the bottom of the 400-note virtualized list (fixed wrapper height matches prefix sums 1:1)
    list.scrollTop = 46_000;
    fireEvent.scroll(list);
    expect(await screen.findByTestId('mobile-note-item-Note-399')).toBeInTheDocument();

    // Filtering down to Note-000 clamps scrollTop back to 0 and shows Note-000 immediately
    fireEvent.change(screen.getByTestId('mobile-notes-search'), { target: { value: 'Note-000' } });
    const mixedItem = await screen.findByTestId('mobile-note-item-Note-000');
    expect(list.scrollTop).toBe(0);

    // Opening mixed-EOL note shows read-only notice and disables Edit button
    fireEvent.click(mixedItem);
    expect(screen.getByTestId('mobile-note-mixed-eol')).toBeInTheDocument();
    expect(screen.getByTestId('mobile-note-edit-btn')).toBeDisabled();
  });
});

describe('mobileHabits and periodic YAML helpers', () => {
  it('updates YAML-special summary on CRLF note without corrupting fenced code blocks or line endings', () => {
    const crlfNote =
      '---\r\ndate: 2026-12-21\r\nsummary: Initial\r\n---\r\n\r\n```yaml\r\nsummary: inside fence\r\n- [ ] fake task\r\n```\r\n\r\n- [ ] Real task\r\n';
    const updated = updatePeriodicSummary(crlfNote, 'Review: PR #92 [urgent]');

    // Must preserve CRLF exclusively (no bare \n)
    expect(updated.replace(/\r\n/g, '')).not.toContain('\n');
    expect(parseNote(updated).properties.summary).toBe('Review: PR #92 [urgent]');
    expect(extractPeriodicSummary(updated)).toBe('Review: PR #92 [urgent]');
    // Code fence must remain untouched
    expect(updated).toContain('```yaml\r\nsummary: inside fence\r\n- [ ] fake task\r\n```');
  });

  it('matches Unicode, Cyrillic, CJK, and Emoji habits without digit-1 false positives', () => {
    const dayDate = today();
    const habits: Habit[] = [
      { id: 'h-cyr', name: 'Чтение', aliases: [], periods: [{ from: '2026-01-01' }] },
      { id: 'h-cjk', name: '読書', aliases: [], periods: [{ from: '2026-01-01' }] },
      { id: 'h-emoji', name: '🏃 Run', aliases: [], periods: [{ from: '2026-01-01' }] },
      { id: 'h-read', name: 'Read', aliases: [], periods: [{ from: '2026-01-01' }] },
    ];
    const todayText = [
      '---',
      'date: 2026-12-21',
      '読書: true',
      '---',
      '',
      '> [!habits]',
      '> - [x] Чтение [habit::h-cyr]',
      '> - [x] 🏃 Run [habit::h-emoji]',
      '',
      'Read 10 pages today.',
    ].join('\n');

    const resolved = computeMobileHabits(habits, todayText, dayDate);
    expect(resolved.find((h) => h.id === 'h-cyr')?.done).toBe(true);
    expect(resolved.find((h) => h.id === 'h-cjk')?.done).toBe(true);
    expect(resolved.find((h) => h.id === 'h-emoji')?.done).toBe(true);
    // "Read 10 pages" must NOT false-positive on the digit '1'!
    expect(resolved.find((h) => h.id === 'h-read')?.done).toBe(false);
  });

  it('sanitizes and rejects unsafe or duplicate mobile note titles', () => {
    const existing: VaultFile[] = [{ path: 'Welcome.md', kind: 'note' }];
    expect(validateMobileNoteTitle('.hidden', existing).ok).toBe(false);
    expect(validateMobileNoteTitle('a..b', existing).ok).toBe(false);
    expect(validateMobileNoteTitle('C# Notes', existing).ok).toBe(false);
    expect(validateMobileNoteTitle('100% Focus', existing).ok).toBe(false);
    expect(validateMobileNoteTitle('Why?', existing).ok).toBe(false);
    expect(validateMobileNoteTitle('A & B', existing).ok).toBe(false);
    expect(validateMobileNoteTitle('x'.repeat(201), existing).ok).toBe(false);
    expect(validateMobileNoteTitle('welcome', existing).ok).toBe(false);
    expect(validateMobileNoteTitle('Sprint Plan', existing)).toEqual({
      ok: true,
      title: 'Sprint Plan',
      path: 'Sprint Plan.md',
    });
  });
});
