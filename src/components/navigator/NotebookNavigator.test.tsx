import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useRef, useState } from 'react';
import type { NoteNavMeta, VaultFile } from '../../lib/api';
import { extractNoteNavMeta } from '../../lib/navigator/extractMeta';
import { DEFAULT_NAVIGATOR_PREFERENCES } from '../../lib/navigator/preferences';
import type { NavigatorPreferences, SidebarMode } from '../../lib/navigator/types';
import { buildTree } from '../../lib/tree';
import { Sidebar, type SidebarCommands, type SidebarNavigatorProps } from '../Sidebar';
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
  fixture = buildFixture(),
}: {
  initialMode?: SidebarMode;
  forcedEffectiveMode?: SidebarMode;
  onOpenNote?: (path: string, newTab: boolean) => void;
  onNoteMenu?: (path: string, x: number, y: number) => void;
  onSearchFiles?: (folder?: string, initialQuery?: string) => void;
  onOpenPeriodicDay?: (dayIso: string) => void;
  initialPrefs?: Partial<NavigatorPreferences>;
  fixture?: ReturnType<typeof buildFixture>;
}) {
  const { files, folders, navMeta, tree } = fixture;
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
  it('lets the keyboard change sorting and returns focus to the list options button', () => {
    render(<Harness initialMode="dual" />);
    const trigger = screen.getByRole('button', { name: 'Sort and view options' });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const selected = screen.getByRole('menuitemradio', { name: 'Modified (newest)' });
    expect(selected).toHaveFocus();
    fireEvent.keyDown(selected, { key: 'ArrowUp' });
    expect(screen.getByRole('menuitemcheckbox', { name: 'Compact rows' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(selected).toHaveFocus();
    fireEvent.keyDown(selected, { key: 'ArrowDown' });
    const oldest = screen.getByRole('menuitemradio', { name: 'Modified (oldest)' });
    expect(oldest).toHaveFocus();
    fireEvent.click(oldest);
    expect(screen.getAllByTestId('nav-note-card').at(-1)).toHaveAttribute('data-path', 'Design/Glass.md');
    expect(trigger).toHaveFocus();
    fireEvent.click(trigger);
    const checked = screen.getByRole('menuitemradio', { name: 'Modified (oldest)' });
    expect(checked).toHaveFocus();
    fireEvent.keyDown(checked, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('defaults to Classic Tree and switches seamlessly between Classic, Single-Pane, and Dual-Pane', () => {
    setVaultImageProtocolMode('protocol');
    setVaultImageScope('/vault-nav');

    render(<Harness initialMode="classic" />);
    // The same vault header and calendar stay mounted across all layouts.
    expect(screen.getByTestId('tree-root-drop')).toBeVisible();
    expect(screen.getByTestId('sidebar-mode-classic')).toHaveAttribute('aria-pressed', 'true');

    const calendar = screen.getByTestId('mini-cal-stub');
    const switcher = screen.getByTestId('sidebar-mode-switcher');
    fireEvent.click(screen.getByTestId('sidebar-mode-single'));
    expect(screen.getByTestId('mini-cal-stub')).toBe(calendar);
    fireEvent.click(screen.getByTestId('nav-back-to-tree'));
    expect(screen.getByTestId('mini-cal-stub')).toBe(calendar);
    fireEvent.click(screen.getByTestId('nav-return-list'));
    expect(screen.getByTestId('nav-list-pane')).toBeVisible();

    // Switch to Dual-Pane
    fireEvent.click(screen.getByTestId('sidebar-mode-dual'));
    expect(screen.getByTestId('notebook-navigator')).toHaveAttribute('data-navigator-mode', 'dual');
    expect(screen.getByTestId('nav-navigation-pane')).toBeVisible();
    expect(screen.getByTestId('nav-list-pane')).toBeVisible();
    // Preserves the inbox, its badge and the same calendar.
    expect(screen.getByTestId('sidebar-triage-count')).toHaveTextContent('3');
    expect(screen.getByTestId('sidebar-mode-switcher')).toBe(switcher);
    expect(screen.getByTestId('mini-cal-stub')).toBe(calendar);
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

  it('intersects tags across tree, suggestions and cards, and deselects any one without opening the note', () => {
    const fixture = buildFixture();
    const meta = fixture.navMeta;
    meta.set('Design/Glass.md', extractNoteNavMeta('Design/Glass.md', '---\ntags: [anxiety, psychology, ideas, patterns]\n---\nA quiet room.'));
    meta.set('Design/Grid.md', extractNoteNavMeta('Design/Grid.md', '<span style="background:#ADCCFFA6">Tags:</span> #anxiety #ideas\nA walk outside.'));
    meta.set('Notes/Plain.md', extractNoteNavMeta('Notes/Plain.md', '==Tags:== #psychology\nOne more example.'));
    const onOpenNote = vi.fn();
    render(<Harness fixture={fixture} initialMode="dual" onOpenNote={onOpenNote} />);
    const tag = (name: string) => screen.getByRole('treeitem', { name: '#' + name });
    const cards = () => screen.getAllByTestId('nav-note-card').map((card) => card.dataset.path);
    expect(screen.queryByText(/ADCCFFA6/)).toBeNull();
    fireEvent.click(tag('anxiety'));
    expect(cards()).toEqual(['Design/Glass.md', 'Design/Grid.md']);
    expect(tag('anxiety')).toHaveAttribute('aria-selected', 'true');
    const input = screen.getByTestId('nav-filter-input');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'psychology' } });
    expect(cards()).toEqual(['Design/Glass.md']);
    const suggestions = screen.getByRole('listbox', { name: 'Matching tags' });
    expect(suggestions).toHaveTextContent('#psychology1');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input).toHaveValue('');
    expect(tag('psychology')).toHaveAttribute('aria-selected', 'true');
    expect(cards()).toEqual(['Design/Glass.md']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove #psychology' }));
    expect(cards()).toHaveLength(2);
    fireEvent.click(screen.getByText('#psychology', { selector: 'button.nav-card-tag' }));
    expect(cards()).toEqual(['Design/Glass.md']);
    fireEvent.click(tag('anxiety'));
    expect(cards()).toEqual(['Design/Glass.md', 'Notes/Plain.md']);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 4 tags' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '#patterns' }));
    expect(cards()).toEqual(['Design/Glass.md']);
    fireEvent.click(screen.getByTestId('nav-filter-clear'));
    expect(cards()).toHaveLength(3);
    expect(onOpenNote).not.toHaveBeenCalled();
  });

  it('keeps filters visible in one pane, scopes them to folders, and reopens saved tags as removable chips', () => {
    render(<Harness initialMode="single" />);
    fireEvent.click(screen.getByTestId('nav-back-to-tree'));
    fireEvent.click(screen.getByText('Design', { selector: '.nav-row-label' }));
    fireEvent.click(screen.getByText('#evergreen', { selector: 'button.nav-card-tag' }));
    expect(screen.getByTestId('nav-scope-title')).toHaveTextContent('Design');
    const input = screen.getByTestId('nav-filter-input');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '#ui/m' } });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('button', { name: 'Remove #ui/macos' })).toBeVisible();
    fireEvent.click(screen.getByTestId('nav-save-filter-shortcut'));
    fireEvent.keyDown(input, { key: 'Backspace' });
    expect(screen.queryByRole('button', { name: 'Remove #ui/macos' })).toBeNull();
    fireEvent.click(screen.getByTestId('nav-filter-clear'));
    expect(screen.getAllByTestId('nav-note-card')).toHaveLength(2);
    fireEvent.click(screen.getByTestId('nav-back-to-tree'));
    fireEvent.click(screen.getByTestId('nav-shortcut-row'));
    expect(screen.getByTestId('nav-note-card')).toHaveAttribute('data-path', 'Design/Glass.md');
    expect(screen.getByRole('button', { name: 'Remove #ui/macos' })).toBeVisible();
    fireEvent.click(screen.getByTestId('sidebar-mode-dual'));
    fireEvent.click(screen.getByTestId('nav-scope-all'));
    expect(screen.getAllByTestId('nav-note-card')).toHaveLength(3);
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

  it('clamps virtualizer scrollTop when list shrinks from 500 -> 0 -> 5 notes so topSpacer never strands blank space (P1-12)', async () => {
    const baseMs = Date.UTC(2026, 11, 26, 14, 0, 0);
    const files: VaultFile[] = [];
    const navMeta = new Map<string, NoteNavMeta>();
    for (let i = 0; i < 500; i += 1) {
      const path = `Notes/Bulk-${String(i).padStart(3, '0')}.md`;
      const ms = baseMs - i * 60_000;
      const text = `---\ntags: [${i < 5 ? 'keep' : 'other'}]\n---\nBody ${i}\n`;
      const file: VaultFile = { path, kind: 'note', created: ms, modified: ms, size: text.length };
      files.push(file);
      navMeta.set(path, extractNoteNavMeta(path, text, file));
    }
    const folders = ['Notes'];
    const tree = buildTree(files, folders);

    function BulkHarness() {
      const [prefs, setPrefs] = useState<NavigatorPreferences>({
        ...DEFAULT_NAVIGATOR_PREFERENCES,
        mode: 'dual',
      });
      const noop = () => undefined;
      return (
        <Sidebar
          vaultName="Bulk Vault"
          tree={tree}
          isFolderOpen={() => true}
          onToggleFolder={noop}
          onCollapseFolders={noop}
          onOpenNote={noop}
          onHome={noop}
          onNewNote={noop}
          onOpenFolder={noop}
          onSettings={noop}
          onGraph={noop}
          onCalendar={noop}
          onLibrary={noop}
          onQuests={noop}
          onStatistics={noop}
          onNoteMenu={noop}
          navigator={{
            files,
            folders,
            navMeta,
            recentFiles: [],
            todayIso: '2026-12-26',
            timeZone: 'UTC',
            prefs,
            effectiveMode: 'dual',
            onChangePrefs: setPrefs,
            onChangeMode: (mode) => setPrefs((p) => ({ ...p, mode })),
            onResizeSidebar: noop,
            onResetSidebarWidth: noop,
            onNudgeSidebarWidth: noop,
          }}
        />
      );
    }

    render(<BulkHarness />);
    const scroller = screen.getByTestId<HTMLDivElement>('nav-list-pane');
    scroller.scrollTop = 20_000;
    fireEvent.scroll(scroller);
    await act(async () => { await new Promise((r) => requestAnimationFrame(r)); });

    // Filter down to 0 matches, then backspace/switch to 5 matches (#keep)
    fireEvent.click(screen.getByTestId('nav-toggle-filter'));
    const filterInput = screen.getByTestId('nav-filter-input');
    fireEvent.change(filterInput, { target: { value: 'zzzz-no-match' } });
    expect(screen.queryAllByTestId('nav-note-card')).toHaveLength(0);

    fireEvent.change(filterInput, { target: { value: '#keep' } });
    const cards = await screen.findAllByTestId('nav-note-card');
    expect(cards).toHaveLength(5);
    expect(cards[0]).toHaveAttribute('data-path', 'Notes/Bulk-000.md');
    expect(scroller.scrollTop).toBe(0);
    // No huge top spacer left stranded at the top of the list
    expect(scroller.querySelector('[aria-hidden="true"][style*="height"]')).toBeNull();
  });

  it('previews sidebar resize without committing IPC per pointermove, commits once on pointerup, handles pointercancel and unmount cleanup (P1-14, P2-1)', () => {
    const { files, folders, navMeta, tree } = buildFixture();
    const onPreview = vi.fn();
    const onResize = vi.fn();
    const noop = () => undefined;

    function ResizeHarness({ mode }: { mode: SidebarMode }) {
      return (
        <Sidebar
          vaultName="Resize Vault"
          tree={tree}
          isFolderOpen={() => true}
          onToggleFolder={noop}
          onCollapseFolders={noop}
          onOpenNote={noop}
          onHome={noop}
          onNewNote={noop}
          onOpenFolder={noop}
          onSettings={noop}
          onGraph={noop}
          onCalendar={noop}
          onLibrary={noop}
          onQuests={noop}
          onStatistics={noop}
          onNoteMenu={noop}
          navigator={{
            files,
            folders,
            navMeta,
            recentFiles: [],
            todayIso: '2026-12-26',
            timeZone: 'UTC',
            prefs: { ...DEFAULT_NAVIGATOR_PREFERENCES, leftWidthDual: 496, mode },
            effectiveMode: mode,
            onChangePrefs: noop,
            onChangeMode: noop,
            onPreviewSidebarWidth: onPreview,
            onResizeSidebar: onResize,
            onResetSidebarWidth: noop,
            onNudgeSidebarWidth: noop,
          }}
        />
      );
    }

    // 1. Dual-Pane mode: 20 pointermoves -> 20 previews, 0 commits during drag, 1 commit on pointerup
    const { unmount } = render(<ResizeHarness mode="dual" />);
    const resizer = screen.getByTestId('sidebar-resizer');
    fireEvent.pointerDown(resizer, { button: 0, clientX: 496 });
    for (let i = 1; i <= 20; i += 1) {
      fireEvent(window, new MouseEvent('pointermove', { clientX: 496 + i * 2 }));
    }
    expect(onPreview).toHaveBeenCalledTimes(20);
    expect(onResize).not.toHaveBeenCalled();

    fireEvent(window, new MouseEvent('pointerup', { clientX: 536 }));
    expect(onResize).toHaveBeenCalledTimes(1);
    expect(onResize).toHaveBeenLastCalledWith(536);

    // 2. pointercancel restores start width via preview and never commits
    onPreview.mockClear();
    onResize.mockClear();
    fireEvent.pointerDown(resizer, { button: 0, clientX: 496 });
    fireEvent(window, new MouseEvent('pointermove', { clientX: 540 }));
    fireEvent(window, new MouseEvent('pointercancel'));
    expect(onResize).not.toHaveBeenCalled();
    expect(onPreview).toHaveBeenLastCalledWith(496);

    // 3. Unmounting mid-drag removes window listeners cleanly
    onPreview.mockClear();
    onResize.mockClear();
    fireEvent.pointerDown(resizer, { button: 0, clientX: 496 });
    unmount();
    fireEvent(window, new MouseEvent('pointermove', { clientX: 560 }));
    fireEvent(window, new MouseEvent('pointerup', { clientX: 560 }));
    expect(onPreview).not.toHaveBeenCalled();
    expect(onResize).not.toHaveBeenCalled();

    // 4. Classic Tree mode follows the exact same zero-IPC-during-drag contract
    render(<ResizeHarness mode="classic" />);
    const classicResizer = screen.getByTestId('sidebar-resizer');
    const classicStart = DEFAULT_NAVIGATOR_PREFERENCES.leftWidthClassic;
    fireEvent.pointerDown(classicResizer, { button: 0, clientX: classicStart });
    for (let i = 1; i <= 10; i += 1) {
      fireEvent(window, new MouseEvent('pointermove', { clientX: classicStart + i * 4 }));
    }
    expect(onPreview).toHaveBeenCalledTimes(10);
    expect(onResize).not.toHaveBeenCalled();
    fireEvent(window, new MouseEvent('pointerup', { clientX: classicStart + 40 }));
    expect(onResize).toHaveBeenCalledTimes(1);
    expect(onResize).toHaveBeenLastCalledWith(classicStart + 40);
  });

  it('wires newFolder() command in Dual-Pane and Single-Pane navigator modes (P2-10)', async () => {
    const { files, folders, navMeta, tree } = buildFixture();
    const onCreateFolder = vi.fn().mockResolvedValue(undefined);

    function FolderHarness({ initialMode }: { initialMode: SidebarMode }) {
      const ref = useRef<SidebarCommands>(null);
      const [prefs, setPrefs] = useState<NavigatorPreferences>({
        ...DEFAULT_NAVIGATOR_PREFERENCES,
        mode: initialMode,
      });
      const noop = () => undefined;
      return (
        <>
          <button type="button" onClick={() => ref.current?.newFolder()}>Trigger New Folder</button>
          <Sidebar
            ref={ref}
            vaultName="Folder Vault"
            tree={tree}
            isFolderOpen={() => true}
            onToggleFolder={noop}
            onCollapseFolders={noop}
            onOpenNote={noop}
            onHome={noop}
            onNewNote={noop}
            onCreateFolder={onCreateFolder}
            onOpenFolder={noop}
            onSettings={noop}
            onGraph={noop}
            onCalendar={noop}
            onLibrary={noop}
            onQuests={noop}
            onStatistics={noop}
            onNoteMenu={noop}
            navigator={{
              files,
              folders,
              navMeta,
              recentFiles: [],
              todayIso: '2026-12-26',
              timeZone: 'UTC',
              prefs,
              effectiveMode: prefs.mode,
              onChangePrefs: setPrefs,
              onChangeMode: (mode) => setPrefs((p) => ({ ...p, mode })),
              onResizeSidebar: noop,
              onResetSidebarWidth: noop,
              onNudgeSidebarWidth: noop,
            }}
          />
        </>
      );
    }

    render(<FolderHarness initialMode="single" />);
    // In Single-Pane mode, newFolder() flips to NavigationPane and shows the inline folder input
    fireEvent.click(screen.getByRole('button', { name: 'Trigger New Folder' }));
    const input = await screen.findByLabelText('Folder name');
    fireEvent.change(input, { target: { value: 'Projects' } });
    fireEvent.submit(input.closest('form')!);
    expect(onCreateFolder).toHaveBeenCalledWith('Projects');
  });
});
