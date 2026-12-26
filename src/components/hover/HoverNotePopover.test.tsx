import { EditorView } from '@codemirror/view';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readNote, writeNote, type VaultFile } from '../../lib/api';
import { extractHeadings, type HeadingIndex } from '../../lib/headingLinks';
import { linkResolver } from '../../lib/links';
import { whenPathSaved } from '../../lib/saving';
import { Editor } from '../Editor';
import type { PendingEditorHandoff } from '../editor/useNoteEditorSession';
import { HoverNotePopover } from './HoverNotePopover';
import {
  HOVER_CLOSE_GRACE_MS,
  HOVER_INTENT_DELAY_MS,
  useHoverNoteController,
  type HoverNoteController,
} from './useHoverNoteController';

vi.mock('../../lib/api', () => ({
  readNote: vi.fn(),
  writeNote: vi.fn(),
  writeNoteScoped: vi.fn(),
  readImage: vi.fn(() => Promise.resolve(new ArrayBuffer(0))),
}));

const FILES: VaultFile[] = [
  { path: 'Parent.md', kind: 'note' },
  { path: 'Anti-Rumination.md', kind: 'note' },
  { path: 'Note C.md', kind: 'note' },
  { path: 'Note D.md', kind: 'note' },
];

const DEFAULT_TEXTS: Record<string, string> = {
  'Parent.md': 'See [[Anti-Rumination]] and [[Missing Note]] and [local](Anti-Rumination.md).',
  'Anti-Rumination.md': [
    '# Rumination -> Action',
    '',
    'Built during the session. See [[Note C]].',
    '',
    '## Action Levers',
    '',
    'Action precedes motivation. ^rule01',
  ].join('\n'),
  'Note C.md': '# Note C\n\nLinks to [[Note D]] and back to [[Anti-Rumination#Action Levers]].',
  'Note D.md': '# Note D\n\nLeaf note body.',
};

interface HarnessProps {
  initialDisk: Record<string, string>;
  recoveryTabs?: Record<string, number>;
  editingMode?: 'live' | 'source';
  onSaved?: (path: string, text: string) => void;
  onPromote?: (id: number, handoff: PendingEditorHandoff, newTab: boolean) => void;
  onFocusRecoveryTab?: (tabId: number) => void;
  onOpenLink?: (target: string, fromPath: string, newTab?: boolean) => void;
  onController?: (controller: HoverNoteController) => void;
  children?: ReactNode;
}

function HoverWorkspaceHarness({
  initialDisk,
  recoveryTabs = {},
  editingMode = 'live',
  onSaved,
  onPromote,
  onFocusRecoveryTab,
  onOpenLink,
  onController,
  children,
}: HarnessProps) {
  const [texts, setTexts] = useState<Map<string, string>>(() => new Map(Object.entries(initialDisk)));
  const resolveVaultLink = linkResolver(FILES);
  const headings: HeadingIndex = new Map(
    [...texts.entries()].map(([p, t]) => [p, extractHeadings(t)]),
  );

  const controller = useHoverNoteController({
    enabled: true,
    vaultRoot: '/vault',
    files: FILES,
    frontNote: 'Parent.md',
    resolveVaultLink,
  });
  onController?.(controller);

  return (
    <div data-testid="workspace-root">
      {children}
      {controller.stack.map((entry) => (
        <HoverNotePopover
          key={entry.id}
          entry={entry}
          vaultRoot="/vault"
          files={FILES}
          headings={headings}
          texts={texts}
          linkTargets={[]}
          editingMode={editingMode}
          recoveryTabId={recoveryTabs[entry.path]}
          onFocusRecoveryTab={(tabId) => {
            void controller.closeAll({ restoreFocus: false });
            onFocusRecoveryTab?.(tabId);
          }}
          onSaved={(savedPath, nextText) => {
            setTexts((prev) => new Map(prev).set(savedPath, nextText));
            onSaved?.(savedPath, nextText);
          }}
          onUnsaved={vi.fn()}
          onOpenLink={(target, fromPath, newTab) => {
            void controller.closeAll({ restoreFocus: false });
            onOpenLink?.(target, fromPath, newTab);
          }}
          onPromote={(id, handoff, newTab) => {
            void controller.closeAll({ skipId: id, restoreFocus: false });
            onPromote?.(id, handoff, newTab);
          }}
          onOpenImage={vi.fn()}
          onPin={controller.pinPopover}
          onRegisterHandle={controller.registerHandle}
          onMouseEnter={controller.notifyPopoverMouseEnter}
          onMouseLeave={controller.notifyPopoverMouseLeave}
        />
      ))}
    </div>
  );
}

function getEditorViewIn(container: HTMLElement): EditorView {
  const cm = container.querySelector<HTMLElement>('.cm-editor');
  const view = cm && EditorView.findFromDOM(cm);
  if (!view) throw new Error('Expected mounted CodeMirror EditorView');
  return view;
}

describe('HoverNotePopover and useHoverNoteController', () => {
  let disk: Record<string, string>;

  beforeEach(() => {
    if (typeof Range !== 'undefined' && !Range.prototype.getClientRects) {
      Range.prototype.getClientRects = () =>
        ({ length: 0, item: () => null, [Symbol.iterator]: function* () { /* empty */ } }) as unknown as DOMRectList;
      Range.prototype.getBoundingClientRect = () => ({
        left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}),
      });
    }
    disk = { ...DEFAULT_TEXTS };
    vi.mocked(readNote).mockImplementation((path) => {
      const text = disk[path];
      return text !== undefined ? Promise.resolve(text) : Promise.reject(new Error(`Missing ${path}`));
    });
    vi.mocked(writeNote).mockImplementation((path, next, expected) => {
      if (disk[path] !== expected) {
        return Promise.reject(new Error(`the note changed on disk since it was opened: ${path}`));
      }
      disk[path] = next;
      return Promise.resolve();
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('respects 190ms intent delay, cancels early exits/mousedown/wheel, suppresses native title, and preserves parent focus while unpinned', async () => {
    vi.useFakeTimers();
    render(
      <HoverWorkspaceHarness initialDisk={disk}>
        <article data-path="Parent.md">
          <input data-testid="parent-focus" />
          <a href="#" data-wikilink="Anti-Rumination" title="Open Anti-Rumination" data-testid="link-anti">
            Anti-Rumination
          </a>
          <div data-testid="outside">Outside</div>
        </article>
      </HoverWorkspaceHarness>,
    );

    const parentInput = screen.getByTestId('parent-focus');
    parentInput.focus();
    expect(document.activeElement).toBe(parentInput);

    const link = screen.getByTestId('link-anti');
    // Hover with Cmd for 100ms (< 190ms), then mousedown -> cancels cleanly!
    fireEvent.mouseMove(link, { metaKey: true, clientX: 50, clientY: 50 });
    expect(link).not.toHaveAttribute('title');
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    fireEvent.mouseDown(link, { metaKey: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(screen.queryByTestId('hover-note-popover')).toBeNull();

    // Hover with Cmd for 100ms, then wheel scroll -> cancels cleanly!
    fireEvent.mouseMove(link, { metaKey: true, clientX: 50, clientY: 50 });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    fireEvent.wheel(link, { deltaY: 30 });
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(screen.queryByTestId('hover-note-popover')).toBeNull();

    // Hover stationary for full 190ms -> opens unpinned WITHOUT stealing parent focus!
    fireEvent.mouseMove(link, { metaKey: true, clientX: 50, clientY: 50 });
    await act(async () => { await vi.advanceTimersByTimeAsync(HOVER_INTENT_DELAY_MS); });
    const popover = screen.getByTestId('hover-note-popover');
    expect(popover).toHaveAttribute('data-pinned', 'false');
    expect(popover).toHaveAttribute('data-path', 'Anti-Rumination.md');
    expect(document.activeElement).toBe(parentInput);

    // Releasing Cmd restores stashed native title without closing the card while hovering it.
    fireEvent.keyUp(window, { key: 'Meta' });
    expect(link).toHaveAttribute('title', 'Open Anti-Rumination');

    // Moving outside starts 240ms grace close; entering popover before grace cancels close.
    const outside = screen.getByTestId('outside');
    fireEvent.mouseMove(outside, { metaKey: false, clientX: 900, clientY: 900 });
    await act(async () => { await vi.advanceTimersByTimeAsync(120); });
    fireEvent.mouseEnter(popover);
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(screen.getByTestId('hover-note-popover')).toBeVisible();

    // Moving away past 240ms grace closes unpinned popover.
    fireEvent.mouseLeave(popover);
    fireEvent.mouseMove(outside, { metaKey: false, clientX: 900, clientY: 900 });
    await act(async () => { await vi.advanceTimersByTimeAsync(HOVER_CLOSE_GRACE_MS + 20); });
    expect(screen.queryByTestId('hover-note-popover')).toBeNull();
  });

  it('pins on click, edits live via CodeMirror, persists via writeNote, and stays open on pointer leave', async () => {
    vi.useFakeTimers();
    const onSaved = vi.fn();
    render(
      <HoverWorkspaceHarness initialDisk={disk} onSaved={onSaved}>
        <article data-path="Parent.md">
          <a href="#" data-wikilink="Anti-Rumination" data-testid="link-anti">Anti-Rumination</a>
          <div data-testid="outside">Outside</div>
        </article>
      </HoverWorkspaceHarness>,
    );

    const link = screen.getByTestId('link-anti');
    fireEvent.mouseMove(link, { metaKey: true, clientX: 40, clientY: 40 });
    await act(async () => { await vi.advanceTimersByTimeAsync(HOVER_INTENT_DELAY_MS); });

    const popover = screen.getByTestId('hover-note-popover');
    fireEvent.pointerDown(popover.querySelector('.hover-note-body')!);
    expect(popover).toHaveAttribute('data-pinned', 'true');

    // Leaving the pinned popover must NOT auto-close it.
    fireEvent.mouseLeave(popover);
    fireEvent.mouseMove(screen.getByTestId('outside'), { metaKey: false, clientX: 900, clientY: 900 });
    await act(async () => { await vi.advanceTimersByTimeAsync(HOVER_CLOSE_GRACE_MS + 100); });
    expect(screen.getByTestId('hover-note-popover')).toBeVisible();

    // Edit directly in mounted CM6 view and let 600ms debounce save cleanly.
    const view = getEditorViewIn(popover);
    act(() => {
      view.dispatch({ changes: { from: view.state.doc.length, insert: '\nEdited live.' }, userEvent: 'input.type' });
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(650); });
    await whenPathSaved('/vault', 'Anti-Rumination.md');
    expect(disk['Anti-Rumination.md']).toContain('Edited live.');
    expect(onSaved).toHaveBeenCalledWith('Anti-Rumination.md', expect.stringContaining('Edited live.'));
  });

  it('jumps to [[Note#Heading]] and [[Note#^block-id]] inside popover and never opens or creates missing notes', async () => {
    vi.useFakeTimers();
    render(
      <HoverWorkspaceHarness initialDisk={disk}>
        <article data-path="Parent.md">
          <a href="#" data-wikilink="Missing Note" data-testid="link-missing">Missing</a>
          <a href="#" data-wikilink="Anti-Rumination#Action Levers" data-testid="link-heading">Heading</a>
          <a href="#" data-wikilink="Anti-Rumination#^rule01" data-testid="link-block">Block</a>
        </article>
      </HoverWorkspaceHarness>,
    );

    // Missing note must never open a popover or touch disk.
    fireEvent.mouseMove(screen.getByTestId('link-missing'), { metaKey: true, clientX: 30, clientY: 30 });
    await act(async () => { await vi.advanceTimersByTimeAsync(HOVER_INTENT_DELAY_MS + 50); });
    expect(screen.queryByTestId('hover-note-popover')).toBeNull();
    expect(writeNote).not.toHaveBeenCalled();

    // Heading link jumps cursor straight to `## Action Levers`.
    fireEvent.mouseMove(screen.getByTestId('link-heading'), { metaKey: true, clientX: 30, clientY: 50 });
    await act(async () => { await vi.advanceTimersByTimeAsync(HOVER_INTENT_DELAY_MS); });
    const popover = screen.getByTestId('hover-note-popover');
    const view = getEditorViewIn(popover);
    const headingLine = view.state.doc.lineAt(view.state.selection.main.head);
    expect(headingLine.text).toBe('## Action Levers');

    // Block ID link jumps straight to the paragraph carrying `^rule01`.
    fireEvent.mouseMove(screen.getByTestId('link-block'), { metaKey: true, clientX: 30, clientY: 70 });
    await act(async () => { await vi.advanceTimersByTimeAsync(HOVER_INTENT_DELAY_MS); });
    const blockLine = view.state.doc.lineAt(view.state.selection.main.head);
    expect(blockLine.text).toContain('^rule01');
  });

  it('supports depth-2 nesting, replaces L2 on 3rd hover, guards cycles in place, peels Escape LIFO with focus return, and retains conflicts', async () => {
    vi.useFakeTimers();
    render(
      <HoverWorkspaceHarness initialDisk={disk}>
        <article data-path="Parent.md">
          <button type="button" data-wikilink="Anti-Rumination" data-testid="opener">Anti-Rumination</button>
        </article>
      </HoverWorkspaceHarness>,
    );

    const opener = screen.getByTestId('opener');
    opener.focus();

    // Open L1 (Anti-Rumination.md)
    fireEvent.mouseMove(opener, { metaKey: true, clientX: 40, clientY: 40 });
    await act(async () => { await vi.advanceTimersByTimeAsync(HOVER_INTENT_DELAY_MS); });
    const l1 = screen.getByTestId('hover-note-popover');
    const linkToC = l1.querySelector<HTMLElement>('[data-wikilink="Note C"]');
    expect(linkToC).toBeTruthy();

    // Hover [[Note C]] inside L1 -> opens L2
    fireEvent.mouseMove(linkToC!, { metaKey: true, clientX: 80, clientY: 80 });
    await act(async () => { await vi.advanceTimersByTimeAsync(HOVER_INTENT_DELAY_MS); });
    const l2 = screen.getByTestId('hover-note-popover-nested');
    expect(l2).toHaveAttribute('data-path', 'Note C.md');

    // Hover cycle link [[Anti-Rumination#Action Levers]] inside L2 -> scrolls L1 in place, never creates L3!
    const cycleLink = l2.querySelector<HTMLElement>('[data-wikilink="Anti-Rumination#Action Levers"]');
    expect(cycleLink).toBeTruthy();
    fireEvent.mouseMove(cycleLink!, { metaKey: true, clientX: 110, clientY: 110 });
    await act(async () => { await vi.advanceTimersByTimeAsync(HOVER_INTENT_DELAY_MS); });
    expect(document.querySelectorAll('[data-hover-popover-depth]').length).toBe(2);
    expect(screen.getByTestId('hover-note-popover-nested')).toHaveAttribute('data-path', 'Note C.md');
    const l1View = getEditorViewIn(l1);
    expect(l1View.state.doc.lineAt(l1View.state.selection.main.head).text).toBe('## Action Levers');

    // Edit Note C in L2, then hover [[Note D]] inside L2 -> flushes Note C and replaces L2 with Note D!
    const l2View = getEditorViewIn(l2);
    act(() => {
      l2View.dispatch({ changes: { from: l2View.state.doc.length, insert: '\nSaved before replace.' }, userEvent: 'input.type' });
    });
    const linkToD = l2.querySelector<HTMLElement>('[data-wikilink="Note D"]');
    expect(linkToD).toBeTruthy();
    fireEvent.mouseMove(linkToD!, { metaKey: true, clientX: 120, clientY: 120 });
    await act(async () => { await vi.advanceTimersByTimeAsync(HOVER_INTENT_DELAY_MS); });
    await act(async () => { await Promise.resolve(); });
    expect(disk['Note C.md']).toContain('Saved before replace.');
    expect(screen.getByTestId('hover-note-popover-nested')).toHaveAttribute('data-path', 'Note D.md');
    expect(document.querySelectorAll('[data-hover-popover-depth]').length).toBe(2);

    // LIFO Escape #1 closes L2 only (L1 stays open).
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
      await Promise.resolve();
    });
    expect(screen.queryByTestId('hover-note-popover-nested')).toBeNull();
    expect(screen.getByTestId('hover-note-popover')).toBeVisible();

    // Simulate external disk conflict in L1 -> Escape keeps L1 open with `Not saved` warning!
    disk['Anti-Rumination.md'] = '# External change on disk';
    act(() => {
      l1View.dispatch({ changes: { from: l1View.state.doc.length, insert: '\nConflict draft' }, userEvent: 'input.type' });
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
      await Promise.resolve();
    });
    expect(screen.getByTestId('hover-note-popover')).toBeVisible();
    expect(screen.getByTestId('hover-note-save-error')).toHaveTextContent('Not saved');
  });

  it('expands losslessly via ⤢ button carrying draft text, cursor selection, and newTab modifier', async () => {
    vi.useFakeTimers();
    const onPromote = vi.fn();
    render(
      <HoverWorkspaceHarness initialDisk={disk} onPromote={onPromote}>
        <article data-path="Parent.md">
          <a href="#" data-wikilink="Anti-Rumination" data-testid="link-anti">Anti-Rumination</a>
        </article>
      </HoverWorkspaceHarness>,
    );

    fireEvent.mouseMove(screen.getByTestId('link-anti'), { metaKey: true, clientX: 40, clientY: 40 });
    await act(async () => { await vi.advanceTimersByTimeAsync(HOVER_INTENT_DELAY_MS); });

    const popover = screen.getByTestId('hover-note-popover');
    fireEvent.pointerDown(popover.querySelector('.hover-note-body')!);
    const view = getEditorViewIn(popover);
    act(() => {
      view.dispatch({
        changes: { from: view.state.doc.length, insert: '\nPromoted edit' },
        selection: { anchor: 2, head: 12 },
        userEvent: 'input.type',
      });
    });

    fireEvent.click(screen.getByTestId('hover-note-expand'), { metaKey: true });
    expect(onPromote).toHaveBeenCalledTimes(1);
    const [, handoff, newTab] = onPromote.mock.calls[0] as [number, PendingEditorHandoff, boolean];
    expect(newTab).toBe(true);
    expect(handoff.path).toBe('Anti-Rumination.md');
    expect(handoff.draftText).toContain('Promoted edit');
    expect(handoff.savedBaseline).toBe(DEFAULT_TEXTS['Anti-Rumination.md']);
    expect(handoff.selection).toEqual({ anchor: 2, head: 12 });
    expect(handoff.wasEditing).toBe(true);
    expect(screen.queryByTestId('hover-note-popover')).toBeNull();
  });

  it('supports ⌥⌘P keyboard peek on sidebar rows with Escape focus return, and enforces read-only guard on recovery tabs', async () => {
    let controller!: HoverNoteController;
    const onFocusRecoveryTab = vi.fn();
    render(
      <HoverWorkspaceHarness
        initialDisk={disk}
        recoveryTabs={{ 'Anti-Rumination.md': 7 }}
        onFocusRecoveryTab={onFocusRecoveryTab}
        onController={(c) => { controller = c; }}
      >
        <aside className="sidebar">
          <button type="button" data-hover-note="Note D.md" data-testid="sidebar-note-d">Note D</button>
          <button type="button" data-hover-note="Anti-Rumination.md" data-testid="sidebar-recovery">Anti-Rumination</button>
        </aside>
      </HoverWorkspaceHarness>,
    );

    // 1. Keyboard peek on sidebar Note D opens immediately pinned & focused; Escape returns focus!
    const btnD = screen.getByTestId('sidebar-note-d');
    btnD.focus();
    act(() => { expect(controller.openFromKeyboard()).toBe(true); });
    const popD = await screen.findByTestId('hover-note-popover');
    expect(popD).toHaveAttribute('data-path', 'Note D.md');
    expect(popD).toHaveAttribute('data-pinned', 'true');

    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByTestId('hover-note-popover')).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(btnD));

    // 2. Recovery tab guard opens read-only notice and wires ⤢ to focus the recovery tab.
    const btnRecovery = screen.getByTestId('sidebar-recovery');
    btnRecovery.focus();
    act(() => { expect(controller.openFromKeyboard()).toBe(true); });
    const recoveryPop = await screen.findByTestId('hover-note-popover');
    expect(screen.getByTestId('hover-note-recovery-notice')).toHaveTextContent(/unsaved recovery draft open in tab/i);
    const recoveryView = getEditorViewIn(recoveryPop);
    expect(recoveryView.state.readOnly).toBe(true);

    fireEvent.click(screen.getByTestId('hover-note-expand'));
    expect(onFocusRecoveryTab).toHaveBeenCalledWith(7);
    expect(writeNote).not.toHaveBeenCalled();
  });

  it('stamps data-wikilink on Live Preview internal Markdown links and suppresses titles while Meta is held', () => {
    const rendered = render(
      <Editor
        path="Parent.md"
        live
        initial="Jump to [[Anti-Rumination]] or [local note](Anti-Rumination.md) or [web](https://example.com)."
        lineSeparator={'\n'}
        resolvePreviewLink={(dest) => ({
          noteExists: dest.includes('Anti-Rumination'),
          missingHeading: false,
          target: dest,
          isSameNote: false,
        })}
      />,
    );

    const wikiSpan = rendered.container.querySelector<HTMLElement>('[data-wikilink="Anti-Rumination"]');
    const mdSpan = rendered.container.querySelector<HTMLElement>('[data-wikilink="/Anti-Rumination.md"]');
    expect(wikiSpan).toBeTruthy();
    expect(mdSpan).toBeTruthy();
    expect(wikiSpan?.getAttribute('title')).toMatch(/Anti-Rumination/);
    expect(mdSpan?.getAttribute('title')).toMatch(/Anti-Rumination\.md/);

    // Meta keydown suppresses titles immediately; Meta keyup restores them cleanly.
    fireEvent.keyDown(window, { key: 'Meta', metaKey: true });
    expect(wikiSpan).not.toHaveAttribute('title');
    expect(mdSpan).not.toHaveAttribute('title');

    fireEvent.keyUp(window, { key: 'Meta' });
    expect(wikiSpan?.getAttribute('title')).toMatch(/Anti-Rumination/);
    expect(mdSpan?.getAttribute('title')).toMatch(/Anti-Rumination\.md/);
    rendered.unmount();
  });

  it('isolates rendering failures inside ErrorBoundary without crashing the parent workspace', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <div data-testid="host-alive">
        <HoverNotePopover
          entry={{
            id: 99,
            depth: 1,
            path: 'Anti-Rumination.md',
            fileKind: 'note',
            rawTarget: 'Anti-Rumination',
            jumpToken: 1,
            anchorRect: { left: 40, top: 40, right: 140, bottom: 60, width: 100, height: 20 },
            placementHint: 'below',
            pinned: false,
            autoFocus: false,
            returnFocus: { element: null },
            anchorElement: null,
          }}
          vaultRoot="/vault"
          files={FILES}
          texts={{
            get: () => { throw new Error('Simulated preview crash'); },
          } as unknown as ReadonlyMap<string, string>}
          linkTargets={[]}
          onSaved={vi.fn()}
          onUnsaved={vi.fn()}
          onOpenLink={vi.fn()}
          onPromote={vi.fn()}
          onOpenImage={vi.fn()}
          onPin={vi.fn()}
          onRegisterHandle={vi.fn()}
          onMouseEnter={vi.fn()}
          onMouseLeave={vi.fn()}
        />
      </div>,
    );
    expect(screen.getByTestId('host-alive')).toBeVisible();
    expect(screen.getByTestId('crashed')).toHaveTextContent(/Note preview couldn’t be shown/);
    expect(screen.getByTestId('crashed')).toHaveTextContent(/Simulated preview crash/);
    consoleError.mockRestore();
  });

  it('flips placement above when near the bottom viewport edge and promotes via ⌥⌘↵', async () => {
    vi.useFakeTimers();
    const onPromote = vi.fn();
    render(
      <HoverWorkspaceHarness initialDisk={disk} onPromote={onPromote}>
        <article data-path="Parent.md">
          <a href="#" data-wikilink="Note D" data-testid="bottom-link">Note D</a>
        </article>
      </HoverWorkspaceHarness>,
    );

    const link = screen.getByTestId('bottom-link');
    const vh = window.innerHeight || 768;
    vi.spyOn(link, 'getBoundingClientRect').mockReturnValue({
      left: 60, top: vh - 60, right: 160, bottom: vh - 40, width: 100, height: 20, x: 60, y: vh - 60, toJSON: () => ({}),
    });

    fireEvent.mouseMove(link, { metaKey: true, clientX: 80, clientY: vh - 50 });
    await act(async () => { await vi.advanceTimersByTimeAsync(HOVER_INTENT_DELAY_MS); });

    const popover = screen.getByTestId('hover-note-popover');
    expect(popover).toHaveAttribute('data-placement', 'above');

    fireEvent.keyDown(popover.querySelector('.hover-note-body')!, { key: 'Enter', metaKey: true, altKey: true });
    expect(onPromote).toHaveBeenCalledTimes(1);
    const [, handoff, newTab] = onPromote.mock.calls[0] as [number, PendingEditorHandoff, boolean];
    expect(handoff.path).toBe('Note D.md');
    expect(newTab).toBe(false);
  });
});
