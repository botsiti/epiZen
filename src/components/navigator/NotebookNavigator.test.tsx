import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import type { NoteNavMeta, VaultFile } from '../../lib/api';
import { extractNoteNavMeta } from '../../lib/navigator/extractMeta';
import { DEFAULT_NAVIGATOR_PREFERENCES } from '../../lib/navigator/preferences';
import type { NavigatorPreferences, SidebarMode } from '../../lib/navigator/types';
import { buildTree } from '../../lib/tree';
import { Sidebar, type SidebarNavigatorProps } from '../Sidebar';
import { setVaultImageProtocolMode, setVaultImageScope } from '../useVaultImage';

vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return {
    ...actual,
    readImage: vi.fn(() => Promise.resolve(new ArrayBuffer(0))),
  };
});

afterEach(() => {
  cleanup();
  setVaultImageProtocolMode('auto');
  setVaultImageScope(undefined);
});

function buildFixture() {
  const todayMs = Date.UTC(2026, 11, 26, 14, 20, 0);
  const yesterdayMs = Date.UTC(2026, 11, 25, 11, 0, 0);
  const files: VaultFile[] = [
    { path: 'Design/Glass.md', kind: 'note', created: todayMs, modified: todayMs, size: 120 },
    { path: 'Design/Grid.md', kind: 'note', created: yesterdayMs, modified: yesterdayMs, size: 90 },
    { path: 'Notes/Plain.md', kind: 'note', created: yesterdayMs, modified: yesterdayMs, size: 60 },
    { path: 'Design/cover.png', kind: 'image', modified: 1735224000000 },
  ];
  const texts = new Map<string, string>([
    ['Design/Glass.md', '---\ntitle: Liquid Surface\ntags: [ui/macos, evergreen]\n---\n![[cover.png]]\nQuiet matte surfaces over paper.\n- [ ] Check hairlines\n- [x] Verify focus\n'],
    ['Design/Grid.md', '---\ntags: [ui/web]\n---\nEight pixel spacing scale.\n'],
    ['Notes/Plain.md', 'Simple note without image or tags.\n'],
  ]);
  const navMeta = new Map<string, NoteNavMeta>();
  for (const f of files) {
    if (f.kind === 'note') navMeta.set(f.path, extractNoteNavMeta(f.path, texts.get(f.path)!, f));
  }
  const folders = ['Design', 'Notes'];
  const tree = buildTree(files, folders);
  return { files, folders, navMeta, tree };
}

function Harness({
  initialMode = 'classic',
  forcedEffectiveMode,
  onOpenNote = vi.fn(),
  onNoteMenu = vi.fn(),
  onSearchFiles = vi.fn(),
  onOpenPeriodicDay = vi.fn(),
  initialPrefs,
}: {
  initialMode?: SidebarMode;
  forcedEffectiveMode?: SidebarMode;
  onOpenNote?: (path: string, newTab: boolean) => void;
  onNoteMenu?: (path: string, x: number, y: number) => void;
  onSearchFiles?: (folder?: string, initialQuery?: string) => void;
  onOpenPeriodicDay?: (dayIso: string) => void;
  initialPrefs?: Partial<NavigatorPreferences>;
}) {
  const { files, folders, navMeta, tree } = buildFixture();
  const [prefs, setPrefs] = useState<NavigatorPreferences>({
    ...DEFAULT_NAVIGATOR_PREFERENCES,
    mode: initialMode,
    ...initialPrefs,
  });
  const effectiveMode = forcedEffectiveMode ?? prefs.mode;
  const noop = () => undefined;

  const nav: SidebarNavigatorProps = {
    files,
    folders,
    navMeta,
    recentFiles: ['Notes/Plain.md', 'Design/Glass.md'],
    todayIso: '2026-12-26',
    timeZone: 'UTC',
    prefs,
    effectiveMode,
    onChangePrefs: setPrefs,
    onChangeMode: (mode) => setPrefs((p) => ({ ...p, mode })),
    onResizeSidebar: (width) => setPrefs((p) => ({ ...p, leftWidthDual: width })),
    onResetSidebarWidth: () => setPrefs((p) => ({ ...p, leftWidthDual: 496 })),
    onNudgeSidebarWidth: (delta) => setPrefs((p) => ({ ...p, leftWidthDual: p.leftWidthDual + delta })),
    onOpenPeriodicDay,
    calendarMonthLabel: 'December 2026',
  };

  return (
    <Sidebar
      vaultName="Test Vault"
      tree={tree}
      selected="Design/Glass.md"
      isFolderOpen={() => true}
      onToggleFolder={noop}
      onCollapseFolders={noop}
      onOpenNote={onOpenNote}
      onHome={noop}
      onNewNote={noop}
      onOpenFolder={noop}
      onSettings={noop}
      onGraph={noop}
      onCalendar={noop}
      onLibrary={noop}
      onQuests={noop}
      onStatistics={noop}
      onNoteMenu={onNoteMenu}
      onSearchFiles={onSearchFiles}
      onTriage={noop}
      triageCount={3}
      calendar={<div data-testid="mini-cal-stub">MiniCal</div>}
      navigator={nav}
    />
  );
}

describe('NotebookNavigator 3-mode sidebar', () => {
  it('defaults to Classic Tree and switches seamlessly between Classic, Single-Pane, and Dual-Pane', () => {
    setVaultImageProtocolMode('protocol');
    setVaultImageScope('/vault-nav');

    render(<Harness initialMode="classic" />);
    // Classic Tree active by default, with 3-mode switcher right in .explorer-tools
    expect(screen.getByTestId('tree-root-drop')).toBeVisible();
    expect(screen.getByTestId('sidebar-mode-classic')).toHaveAttribute('aria-pressed', 'true');

    // Switch to Dual-Pane
    fireEvent.click(screen.getByTestId('sidebar-mode-dual'));
    expect(screen.getByTestId('notebook-navigator')).toHaveAttribute('data-navigator-mode', 'dual');
    expect(screen.getByTestId('nav-navigation-pane')).toBeVisible();
    expect(screen.getByTestId('nav-list-pane')).toBeVisible();
    // Preserves Triage Inbox + count badge and bottom-docked Mini-Calendar
    expect(screen.getByTestId('sidebar-triage-count')).toHaveTextContent('3');
    expect(screen.getByTestId('nav-docked-calendar')).toBeVisible();
    expect(screen.getByTestId('mini-cal-stub')).toBeVisible();

    // Collapsing docked calendar hides its body cleanly
    fireEvent.click(screen.getByTestId('nav-calendar-toggle'));
    expect(screen.queryByTestId('mini-cal-stub')).not.toBeInTheDocument();

    // Switch to Single-Pane and navigate list <-> tree
    fireEvent.click(screen.getByTestId('sidebar-mode-single'));
    expect(screen.getByTestId('notebook-navigator')).toHaveAttribute('data-navigator-mode', 'single');
    expect(screen.getByTestId('nav-back-to-tree')).toBeVisible();
    fireEvent.click(screen.getByTestId('nav-back-to-tree'));
    expect(screen.getByTestId('nav-navigation-pane')).toBeVisible();
    fireEvent.click(screen.getByTestId('nav-scope-all'));
    expect(screen.getByTestId('nav-list-pane')).toBeVisible();
  });

  it('renders Bear/Apple Notes cards with cover thumbs ONLY when cover exists, stamps hover/wikilink attrs, and filters inline', () => {
    setVaultImageProtocolMode('protocol');
    setVaultImageScope('/vault-nav');
    const onOpenNote = vi.fn();

    render(<Harness initialMode="dual" onOpenNote={onOpenNote} />);
    const cards = screen.getAllByTestId('nav-note-card');
    expect(cards).toHaveLength(3);

    const glassCard = cards.find((c) => c.dataset.path === 'Design/Glass.md')!;
    const plainCard = cards.find((c) => c.dataset.path === 'Notes/Plain.md')!;

    // Anti-collision hover & wikilink seam attributes on every card
    expect(glassCard).toHaveAttribute('data-hover-note', 'Design/Glass.md');
    expect(glassCard).toHaveAttribute('data-wikilink', '/Design/Glass.md');
    expect(plainCard).toHaveAttribute('data-hover-note', 'Notes/Plain.md');

    // Cover thumbnail rendered ONLY on notes with covers, carrying w=112 and &m=<modified>
    const glassThumb = within(glassCard).getByTestId('nav-card-thumb');
    expect(glassThumb.getAttribute('src')).toMatch(/\?w=112&v=\d+&m=1735224000000$/);
    expect(within(plainCard).queryByTestId('nav-card-thumb')).toBeNull();

    // Filename stem used by default (`Glass`, not frontmatter `Liquid Surface`)
    expect(glassCard).toHaveTextContent('Glass');
    expect(glassCard).toHaveTextContent('Quiet matte surfaces over paper.');
    expect(glassCard).toHaveTextContent('1/2');

    // Clicking a card opens the note (⌘+Click opens in new tab)
    fireEvent.click(glassCard);
    expect(onOpenNote).toHaveBeenLastCalledWith('Design/Glass.md', false);
    fireEvent.click(glassCard, { metaKey: true });
    expect(onOpenNote).toHaveBeenLastCalledWith('Design/Glass.md', true);

    // Inline filter bar filters live by #tag and has:task
    fireEvent.click(screen.getByTestId('nav-toggle-filter'));
    const input = screen.getByTestId('nav-filter-input');
    fireEvent.change(input, { target: { value: '#ui has:task' } });
    expect(screen.getAllByTestId('nav-note-card')).toHaveLength(1);
    expect(screen.getByTestId('nav-note-card')).toHaveAttribute('data-path', 'Design/Glass.md');
  });

  it('folds Dual-Pane to Single-Pane on narrow windows without overwriting saved dual preference', () => {
    render(<Harness initialMode="dual" forcedEffectiveMode="single" />);
    expect(screen.getByTestId('notebook-navigator')).toHaveAttribute('data-navigator-mode', 'single');
    expect(screen.getByTestId('sidebar-mode-dual')).toHaveAttribute('title', expect.stringContaining('folded'));
  });
});
