import { EditorView } from '@codemirror/view';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { readNote, writeNote } from '../lib/api';
import { day } from '../lib/dates';
import { readTldrSummary, setSummary } from '../lib/edits';
import { flushLiveEditors, getLiveEditors } from '../lib/editorRegistry';
import { kindSpec } from '../lib/library';
import { builtInPeriodicText } from '../lib/periodic';
import { flushAll, serializeByPath, whenPathSaved, whenSaved } from '../lib/saving';
import { Editor } from './Editor';
import { findSourceLinkAtCoords } from './editor/editorSync';
import { useNoteEditorSession, type PendingEditorHandoff } from './editor/useNoteEditorSession';
import { NoteView } from './NoteView';
import type { PeriodicSpec } from './periodic/types';

vi.mock('../lib/api', () => ({ readNote: vi.fn(), writeNote: vi.fn(), readImage: vi.fn(() => Promise.resolve(new ArrayBuffer(0))) }));

if (typeof Range !== 'undefined' && !Range.prototype.getClientRects) {
  Range.prototype.getClientRects = () =>
    ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
}

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

const DATE = day(2026, 7, 14);
const DAILY = setSummary(
  builtInPeriodicText('day', DATE).replace('### Tasks\n', '### Tasks\n- [ ] #daily/code — Ship autosave\n'),
  'Initial summary.',
);

function makePeriodic(): PeriodicSpec {
  return {
    period: 'day',
    date: DATE,
    dayOf: (d) => ({ date: d }),
    weekOf: () => ({}),
    exists: () => true,
    scales: {},
    media: new Map(),
    categories: ['code'],
    quests: [],
    art: () => undefined,
  };
}

function appendInEditor(text: string) {
  const host = screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor');
  const view = host && EditorView.findFromDOM(host);
  if (!view) throw new Error('no editor');
  view.dispatch({ changes: { from: view.state.doc.length, insert: text }, userEvent: 'input.type' });
}

it('saves an image paste after a clean flush and persists a subsequent resize', async () => {
  const { result } = renderHook(() => useNoteEditorSession({
    role: 'main', path: 'Images.md', vaultRoot: '/vault', text: 'Intro',
    onSaved: vi.fn(), onUnsaved: vi.fn(),
  }));
  vi.mocked(writeNote).mockResolvedValue(undefined);
  const pasted = 'Intro\n\n![[_attachments/sample.png]]\n\n';
  const resized = pasted.replace('png]]', 'png|120]]');
  await act(async () => { await result.current.save(true); });
  expect(writeNote).not.toHaveBeenCalled();
  for (const text of [pasted, resized]) {
    await act(async () => {
      result.current.markDirty(() => text);
      await result.current.save(true);
    });
  }
  expect(writeNote).toHaveBeenNthCalledWith(1, 'Images.md', pasted, 'Intro', '/vault');
  expect(writeNote).toHaveBeenNthCalledWith(2, 'Images.md', resized, pasted, '/vault');
});

function writingSession() {
  const { result, unmount } = renderHook(() => useNoteEditorSession({
    role: 'main', path: 'Draft.md', vaultRoot: '/vault', text: 'Start',
    onSaved: vi.fn(), onUnsaved: vi.fn(),
  }));
  const type = (text: string) => act(() => result.current.markDirty(() => text));
  const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  return { result, type, advance, unmount };
}

it('keeps saving while typing after a clean Cmd+S and a type/backspace pause, then saves the last character on quit', async () => {
  vi.useFakeTimers();
  let disk = 'Start';
  vi.mocked(writeNote).mockImplementation((_path, next, expected) => {
    if (expected !== disk) throw new Error('conflict');
    disk = next;
    return Promise.resolve();
  });
  const { result, type, advance } = writingSession();
  await act(async () => { await result.current.save(true); });
  type('Startx');
  type('Start');
  await advance(600);
  expect(writeNote).not.toHaveBeenCalled();

  for (let i = 1; i <= 20; i++) {
    type('Start' + 'я'.repeat(i));
    expect(result.current.state.kind).not.toBe('saved');
    await advance(100);
    if (i % 10 === 0) expect(disk).toBe('Start' + 'я'.repeat(i));
  }
  expect(writeNote).toHaveBeenCalledTimes(2);
  const last = disk + '!';
  type(last);
  await act(async () => { expect(await flushAll()).toEqual([]); });
  expect(disk).toBe(last);
  expect(result.current.isDirty()).toBe(false);
  expect(result.current.state.kind).toBe('saved');
});

it('saves on window blur and catches up immediately if typing outruns a slow write', async () => {
  vi.useFakeTimers();
  let finish!: () => void;
  vi.mocked(writeNote).mockResolvedValue(undefined).mockImplementationOnce(() =>
    new Promise(resolve => { finish = resolve; }));
  const { result, type, advance } = writingSession();
  type('Start one');
  await act(async () => { window.dispatchEvent(new Event('blur')); await Promise.resolve(); });
  expect(writeNote).toHaveBeenCalledTimes(1);
  for (let i = 1; i <= 10; i++) {
    type('Start one' + '.'.repeat(i));
    await advance(100);
  }
  expect(writeNote).toHaveBeenCalledTimes(1);
  expect(result.current.state.kind).not.toBe('saved');
  await act(async () => { finish(); await whenPathSaved('/vault', 'Draft.md'); });
  expect(writeNote).toHaveBeenLastCalledWith('Draft.md', 'Start one..........', 'Start one', '/vault');
  expect(result.current.state.kind).toBe('saved');
  await advance(2000);
  expect(writeNote).toHaveBeenCalledTimes(2);
});

it('keeps newer typing after a failed write and retries only on request against the original baseline', async () => {
  vi.useFakeTimers();
  vi.mocked(writeNote).mockResolvedValue(undefined).mockRejectedValueOnce(new Error('Read-only volume'));
  const { result, type, advance } = writingSession();
  type('Start one');
  await advance(600);
  expect(result.current.state.kind).toBe('failed');
  type('Start one more');
  await advance(2000);
  await act(async () => { expect(await flushAll()).toEqual(['Draft.md']); });
  expect(writeNote).toHaveBeenCalledTimes(1);
  await act(async () => { await result.current.retry(); });
  expect(writeNote).toHaveBeenLastCalledWith('Draft.md', 'Start one more', 'Start', '/vault');
  expect(result.current.state.kind).toBe('saved');
  expect(result.current.isDirty()).toBe(false);
});

it('reads [!tldr] summary identically to parseDay without YAML/task parsing', () => {
  expect(readTldrSummary(DAILY)).toBe('Initial summary.');
  expect(readTldrSummary('> [!tldr]\n> today\n')).toBe('');
  expect(readTldrSummary('# Plain note\n')).toBe('');
  expect(readTldrSummary(setSummary(DAILY, 'Line one\nLine two'))).toBe('Line one\nLine two');
});

it('rebases a Daily Summary edit once when a disjoint task/timeblock changed on disk, while blocking true summary conflicts', async () => {
  const user = userEvent.setup();
  let disk = DAILY;
  let injectedDisjoint = false;

  vi.mocked(readNote).mockImplementation(() => Promise.resolve(disk));
  vi.mocked(writeNote).mockImplementation((_path, next, expected) => {
    if (!injectedDisjoint) {
      injectedDisjoint = true;
      // Simulate a background timer/ControlBridge write appending a timeblock between read and write.
      disk = disk.replace('- [ ] #daily/code — Ship autosave', '- [x] #daily/code — Ship autosave\n    - 10:00–10:25');
      return Promise.reject(new Error('The note changed on disk since it was opened.'));
    }
    if (expected !== disk) return Promise.reject(new Error('The note changed on disk since it was opened.'));
    disk = next;
    return Promise.resolve();
  });

  const onSaved = vi.fn();
  render(
    <NoteView
      path="day.md"
      vaultRoot="/vault"
      files={[]}
      periodic={makePeriodic()}
      editing={false}
      onEditingChange={vi.fn()}
      onRename={vi.fn()}
      onSaved={onSaved}
      onUnsaved={vi.fn()}
      linkTargets={[]}
      onOpenLink={vi.fn()}
      onOpenNote={vi.fn()}
      onOpenPeriod={vi.fn()}
      onQuestToggle={vi.fn()}
      onQuestProgress={vi.fn()}
      onQuestChange={vi.fn(() => Promise.resolve(undefined))}
      onStartTimer={vi.fn()}
      onTaskChanged={vi.fn()}
      onDeleteDailyTask={vi.fn()}
    />,
  );

  await user.click(await screen.findByTestId('summary'));
  const field = screen.getByTestId('summary-field');
  await user.clear(field);
  await user.type(field, 'Great focus session.');
  // Blur flushes immediately.
  await user.tab();

  await waitFor(() => expect(disk).toContain('> Great focus session.'));
  // Disjoint task/timeblock change was preserved!
  expect(disk).toContain('- [x] #daily/code — Ship autosave');
  expect(disk).toContain('    - 10:00–10:25');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();

  // Now simulate a TRUE conflict where the [!tldr] summary itself changed externally.
  await user.click(screen.getByTestId('summary'));
  const field2 = screen.getByTestId('summary-field');
  await user.clear(field2);
  await user.type(field2, 'My new draft');
  disk = setSummary(disk, 'Edited in Obsidian');
  fireEvent.keyDown(field2, { key: 's', code: 'KeyS', metaKey: true });

  expect(await screen.findByRole('alert')).toHaveTextContent(/summary changed on disk/i);
  expect(disk).toContain('> Edited in Obsidian');
  expect(field2).toHaveValue('My new draft');
});

it('serializes concurrent writes targeting the same (root, path) via serializeByPath', async () => {
  const order: string[] = [];
  let releaseFirst!: () => void;
  const first = serializeByPath('/v', 'day.md', () => new Promise<string>((resolve) => {
    order.push('start-1');
    releaseFirst = () => { order.push('end-1'); resolve('ok-1'); };
  }));
  const second = serializeByPath('/v', 'day.md', () => {
    order.push('start-2');
    order.push('end-2');
    return Promise.resolve('ok-2');
  });
  const otherPath = serializeByPath('/v', 'other.md', () => {
    order.push('other');
    return Promise.resolve('ok-other');
  });

  await otherPath;
  expect(order).toEqual(['start-1', 'other']);
  releaseFirst();
  expect(await Promise.all([first, second])).toEqual(['ok-1', 'ok-2']);
  expect(order).toEqual(['start-1', 'other', 'end-1', 'start-2', 'end-2']);
});

it('coalesces continuous typing in NoteEditor over a slow write without debounce-bypass loops and flushes cleanly on unmount', async () => {
  let disk = 'Hello';
  const resolvers: Array<() => void> = [];
  vi.mocked(readNote).mockResolvedValue(disk);
  vi.mocked(writeNote).mockImplementation((_path, next, expected) => new Promise<void>((resolve, reject) => {
    if (expected !== disk) { reject(new Error('The note changed on disk')); return; }
    resolvers.push(() => { disk = next; resolve(); });
  }));

  const view = render(
    <NoteView
      path="plain.md"
      vaultRoot="/vault"
      files={[]}
      editing
      onEditingChange={vi.fn()}
      onRename={vi.fn()}
      onSaved={vi.fn()}
      onUnsaved={vi.fn()}
      linkTargets={[]}
      onOpenLink={vi.fn()}
      onOpenNote={vi.fn()}
      onOpenPeriod={vi.fn()}
      onQuestToggle={vi.fn()}
      onQuestProgress={vi.fn()}
      onQuestChange={vi.fn(() => Promise.resolve(undefined))}
      onStartTimer={vi.fn()}
      onTaskChanged={vi.fn()}
      onDeleteDailyTask={vi.fn()}
    />,
  );

  await screen.findByTestId('editor');
  vi.useFakeTimers();

  // Pause long enough to trigger the first write.
  act(() => appendInEditor(' world'));
  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
  expect(writeNote).toHaveBeenCalledTimes(1);

  // Type continuously while write #1 is in flight.
  act(() => appendInEditor(' a'));
  act(() => appendInEditor(' b'));
  // Complete write #1: must NOT immediately start write #2 with 0ms debounce!
  await act(async () => { resolvers.shift()?.(); await Promise.resolve(); });
  expect(writeNote).toHaveBeenCalledTimes(1);

  // Keep typing for less than a second without pausing for an idle save.
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  act(() => appendInEditor(' c'));
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  act(() => appendInEditor(' d'));
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  expect(writeNote).toHaveBeenCalledTimes(1);

  // Unmount mid-typing: drains the final text immediately with zero lost characters.
  view.unmount();
  await act(async () => { await Promise.resolve(); });
  expect(writeNote).toHaveBeenCalledTimes(2);
  await act(async () => { resolvers.shift()?.(); await whenSaved(); });
  expect(disk).toBe('Hello world a b c d');
});

function HoverSessionHarness({
  path,
  vaultRoot,
  text,
  onSaved,
  onUnsaved,
  onSession,
}: {
  path: string;
  vaultRoot: string;
  text: string;
  onSaved: (next: string) => void;
  onUnsaved: (draft: string, message: string) => void;
  onSession: (session: ReturnType<typeof useNoteEditorSession>) => void;
}) {
  const session = useNoteEditorSession({
    role: 'hover',
    path,
    vaultRoot,
    text,
    onSaved,
    onUnsaved,
  });
  onSession(session);
  return (
    <div data-testid="hover-harness">
      <Editor
        path={path}
        autoFocus={false}
        live
        initial={session.initialText}
        lineSeparator={session.separator ?? '\n'}
        onViewReady={session.setView}
        onDirty={session.markDirty}
      />
    </div>
  );
}

it('keeps concurrent main and hover editors synchronized with CRLF preservation and zero phantom disk conflicts', async () => {
  let disk = 'Line 1\r\nLine 2';
  vi.mocked(readNote).mockImplementation(() => Promise.resolve(disk));
  vi.mocked(writeNote).mockImplementation((_path, next, expected) => {
    if (expected !== disk) return Promise.reject(new Error('the note changed on disk since it was opened'));
    disk = next;
    return Promise.resolve();
  });

  const onMainSaved = vi.fn();
  const onHoverSaved = vi.fn();
  let hoverSession!: ReturnType<typeof useNoteEditorSession>;

  const main = render(
    <NoteView
      path="crlf.md"
      vaultRoot="/vault"
      known={disk}
      files={[]}
      editing
      onEditingChange={vi.fn()}
      onRename={vi.fn()}
      onSaved={onMainSaved}
      onUnsaved={vi.fn()}
      linkTargets={[]}
      onOpenLink={vi.fn()}
      onOpenNote={vi.fn()}
      onOpenPeriod={vi.fn()}
      onQuestToggle={vi.fn()}
      onQuestProgress={vi.fn()}
      onQuestChange={vi.fn(() => Promise.resolve(undefined))}
      onStartTimer={vi.fn()}
      onTaskChanged={vi.fn()}
      onDeleteDailyTask={vi.fn()}
    />,
  );

  const hover = render(
    <HoverSessionHarness
      path="crlf.md"
      vaultRoot="/vault"
      text={disk}
      onSaved={onHoverSaved}
      onUnsaved={vi.fn()}
      onSession={(s) => { hoverSession = s; }}
    />,
  );

  await screen.findByTestId('hover-harness');
  expect(getLiveEditors('/vault', 'crlf.md').map((e) => e.role).sort()).toEqual(['hover', 'main']);

  // 1. Edit in hover popover and flush -> disk updates with CRLF intact AND main editor syncs automatically.
  act(() => {
    const view = hoverSession.cmViewRef.current!;
    view.dispatch({ changes: { from: view.state.doc.length, insert: '\nFrom hover' }, userEvent: 'input.type' });
  });
  await act(async () => { await hoverSession.save(true); });
  expect(disk).toBe('Line 1\r\nLine 2\r\nFrom hover');
  expect(onHoverSaved).toHaveBeenCalledWith('Line 1\r\nLine 2\r\nFrom hover');

  const mainHost = screen.getByTestId('note-editor').querySelector<HTMLElement>('.cm-editor');
  const mainView = mainHost && EditorView.findFromDOM(mainHost);
  expect(mainView?.state.doc.toString()).toBe('Line 1\nLine 2\nFrom hover');

  // 2. Now type in main NoteEditor without remounting -> writes cleanly over the synced CRLF baseline!
  act(() => {
    mainView!.dispatch({ changes: { from: mainView!.state.doc.length, insert: '\nFrom main' }, userEvent: 'input.type' });
  });
  // Simulate hover taking focus before main debounce expires -> flushLiveEditors drains main first!
  await act(async () => {
    const ok = await hoverSession.syncSiblingsBeforeEdit();
    expect(ok).toBe(true);
  });
  expect(disk).toBe('Line 1\r\nLine 2\r\nFrom hover\r\nFrom main');
  expect(hoverSession.cmViewRef.current?.state.doc.toString()).toBe('Line 1\nLine 2\nFrom hover\nFrom main');
  expect(screen.queryByTestId('save-error')).toBeNull();

  hover.unmount();
  main.unmount();
  await whenPathSaved('/vault', 'crlf.md');
});

it('flushes a dirty ThoughtsEditor slice before sibling hover edits and exits clean slice on external slice sync', async () => {
  const path = 'Rating/kino/Past Lives.md';
  let disk = '---\ntitle: Past Lives\nrating: 95\n---\n\nInitial thought.';
  vi.mocked(readNote).mockImplementation(() => Promise.resolve(disk));
  vi.mocked(writeNote).mockImplementation((_path, next, expected) => {
    if (expected !== disk) return Promise.reject(new Error('the note changed on disk since it was opened'));
    disk = next;
    return Promise.resolve();
  });

  const user = userEvent.setup();
  let hoverSession!: ReturnType<typeof useNoteEditorSession>;
  const mediaView = render(
    <NoteView
      path={path}
      vaultRoot="/vault"
      known={disk}
      files={[{ path, kind: 'note' }]}
      media={{ spec: kindSpec('film'), onOpenLibrary: vi.fn(), onCoverSaved: vi.fn() }}
      editing={false}
      onEditingChange={vi.fn()}
      onRename={vi.fn()}
      onSaved={vi.fn()}
      onUnsaved={vi.fn()}
      linkTargets={[]}
      onOpenLink={vi.fn()}
      onOpenNote={vi.fn()}
      onOpenPeriod={vi.fn()}
      onQuestToggle={vi.fn()}
      onQuestProgress={vi.fn()}
      onQuestChange={vi.fn(() => Promise.resolve(undefined))}
      onStartTimer={vi.fn()}
      onTaskChanged={vi.fn()}
      onDeleteDailyTask={vi.fn()}
    />,
  );

  // Open ThoughtsEditor slice and type without waiting for debounce.
  await user.click(await screen.findByTestId('thoughts-write'));
  const sliceHost = screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor');
  const sliceView = sliceHost && EditorView.findFromDOM(sliceHost);
  expect(sliceView).toBeTruthy();
  act(() => {
    sliceView!.dispatch({ changes: { from: sliceView!.state.doc.length, insert: ' Deeply moving.' }, userEvent: 'input.type' });
  });
  expect(getLiveEditors('/vault', path).some((e) => e.role === 'thoughts-slice' && e.isDirty())).toBe(true);

  // Before opening a hover editor on the same media note, flush dirty live editors -> slice saves cleanly!
  await act(async () => {
    const flushed = await flushLiveEditors('/vault', path);
    expect(flushed).toBe(true);
  });
  await whenPathSaved('/vault', path);
  expect(disk).toContain('Initial thought. Deeply moving.');

  // Blur ThoughtsEditor (simulating focus moving to hover editor), then save from hover editor.
  act(() => { (document.activeElement as HTMLElement | null)?.blur(); });
  const hover = render(
    <HoverSessionHarness
      path={path}
      vaultRoot="/vault"
      text={disk}
      onSaved={vi.fn()}
      onUnsaved={vi.fn()}
      onSession={(s) => { hoverSession = s; }}
    />,
  );

  act(() => {
    const v = hoverSession.cmViewRef.current!;
    v.dispatch({ changes: { from: v.state.doc.length, insert: '\nEdited in hover.' }, userEvent: 'input.type' });
  });
  await act(async () => { await hoverSession.save(true); });
  expect(disk).toContain('Edited in hover.');

  // Unfocused clean ThoughtsEditor exited back to MediaPage reading mode rather than holding a stale slice.
  await waitFor(() => expect(screen.queryByTestId('thoughts-done')).toBeNull());

  hover.unmount();
  mediaView.unmount();
});

it('transfers dirty draft, cursor selection, scroll anchor, and conflict failure losslessly via PendingEditorHandoff', async () => {
  let disk = 'Alpha\nBeta\nGamma';
  vi.mocked(readNote).mockImplementation(() => Promise.resolve(disk));
  vi.mocked(writeNote).mockImplementation((_path, next, expected) => {
    if (expected !== disk) return Promise.reject(new Error('the note changed on disk since it was opened'));
    disk = next;
    return Promise.resolve();
  });

  let hoverSession!: ReturnType<typeof useNoteEditorSession>;
  const hover = render(
    <HoverSessionHarness
      path="handoff.md"
      vaultRoot="/vault"
      text={disk}
      onSaved={vi.fn()}
      onUnsaved={vi.fn()}
      onSession={(s) => { hoverSession = s; }}
    />,
  );

  // Type dirty text and place cursor inside Beta without letting debounce write yet.
  act(() => {
    const v = hoverSession.cmViewRef.current!;
    v.dispatch({
      changes: { from: v.state.doc.length, insert: '\nDelta' },
      selection: { anchor: 6, head: 10 },
      userEvent: 'input.type',
    });
  });

  let captured!: PendingEditorHandoff;
  act(() => {
    captured = hoverSession.captureHandoff(true);
  });
  expect(captured.draftText).toBe('Alpha\nBeta\nGamma\nDelta');
  expect(captured.savedBaseline).toBe('Alpha\nBeta\nGamma');
  expect(captured.selection).toEqual({ anchor: 6, head: 10 });
  expect(captured.wasEditing).toBe(true);
  expect(captured.failure).toBeUndefined();

  hover.unmount();

  const onConsumeHandoff = vi.fn();
  const fullTab = render(
    <NoteView
      path="handoff.md"
      vaultRoot="/vault"
      known={disk}
      files={[]}
      editing
      pendingHandoff={captured}
      onConsumeHandoff={onConsumeHandoff}
      onEditingChange={vi.fn()}
      onRename={vi.fn()}
      onSaved={vi.fn()}
      onUnsaved={vi.fn()}
      linkTargets={[]}
      onOpenLink={vi.fn()}
      onOpenNote={vi.fn()}
      onOpenPeriod={vi.fn()}
      onQuestToggle={vi.fn()}
      onQuestProgress={vi.fn()}
      onQuestChange={vi.fn(() => Promise.resolve(undefined))}
      onStartTimer={vi.fn()}
      onTaskChanged={vi.fn()}
      onDeleteDailyTask={vi.fn()}
    />,
  );

  await waitFor(() => expect(onConsumeHandoff).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(disk).toBe('Alpha\nBeta\nGamma\nDelta'));
  const mainHost = screen.getByTestId('note-editor').querySelector<HTMLElement>('.cm-editor');
  const mainView = mainHost && EditorView.findFromDOM(mainHost);
  expect(mainView?.state.doc.toString()).toBe('Alpha\nBeta\nGamma\nDelta');
  expect(mainView?.state.selection.main.anchor).toBe(6);
  expect(mainView?.state.selection.main.head).toBe(10);
  expect(getLiveEditors('/vault', 'handoff.md')[0]?.isDirty()).toBe(false);
  fullTab.unmount();

  // Conflict handoff preserves failed text + warning banner without writing over disk.
  const failedHandoff: PendingEditorHandoff = {
    root: '/vault',
    path: 'conflict.md',
    draftText: 'My unsaved text',
    savedBaseline: 'Old disk',
    failure: 'the note changed on disk since it was opened',
    selection: { anchor: 2, head: 2 },
    topDocPos: 0,
    wasEditing: true,
  };
  const conflictDisk = 'External Obsidian edit';
  vi.mocked(readNote).mockResolvedValueOnce(conflictDisk);
  const onConsumeFailed = vi.fn();
  const conflictTab = render(
    <NoteView
      path="conflict.md"
      vaultRoot="/vault"
      known={conflictDisk}
      files={[]}
      editing
      pendingHandoff={failedHandoff}
      onConsumeHandoff={onConsumeFailed}
      onEditingChange={vi.fn()}
      onRename={vi.fn()}
      onSaved={vi.fn()}
      onUnsaved={vi.fn()}
      linkTargets={[]}
      onOpenLink={vi.fn()}
      onOpenNote={vi.fn()}
      onOpenPeriod={vi.fn()}
      onQuestToggle={vi.fn()}
      onQuestProgress={vi.fn()}
      onQuestChange={vi.fn(() => Promise.resolve(undefined))}
      onStartTimer={vi.fn()}
      onTaskChanged={vi.fn()}
      onDeleteDailyTask={vi.fn()}
    />,
  );
  expect(await screen.findByTestId('save-error')).toHaveTextContent(/changed on disk/i);
  const conflictHost = screen.getByTestId('note-editor').querySelector<HTMLElement>('.cm-editor');
  expect(conflictHost && EditorView.findFromDOM(conflictHost)?.state.doc.toString()).toBe('My unsaved text');
  expect(onConsumeFailed).toHaveBeenCalledTimes(1);
  conflictTab.unmount();
});

it('respects autoFocus={false} and resolves Source-mode wikilinks via coordinate hit-testing and Cmd+Click', () => {
  const input = document.createElement('input');
  document.body.appendChild(input);
  input.focus();
  expect(document.activeElement).toBe(input);

  const onOpenWikiLink = vi.fn();
  let cmView: EditorView | null = null;
  const rendered = render(
    <Editor
      path="Notes/Parent.md"
      autoFocus={false}
      live={false}
      initial={'See [[Target Note#Intro|intro]] and [other](Sibling.md)'}
      lineSeparator={'\n'}
      onOpenWikiLink={onOpenWikiLink}
      onViewReady={(v) => { cmView = v; }}
    />,
  );

  // Mounting with autoFocus={false} must not steal focus from the parent input.
  expect(document.activeElement).toBe(input);
  expect(cmView).toBeTruthy();

  const view = cmView!;
  const wikiPos = view.state.doc.toString().indexOf('Target Note');
  const mdPos = view.state.doc.toString().indexOf('Sibling.md');
  const posSpy = vi.spyOn(view, 'posAtCoords').mockImplementation(({ x }) => (x < 200 ? wikiPos : mdPos));
  const coordsSpy = vi.spyOn(view, 'coordsAtPos').mockImplementation((pos) => ({
    left: pos < 32 ? 40 : 220,
    right: pos < 32 ? 180 : 340,
    top: 20,
    bottom: 38,
  }));

  const wikiHit = findSourceLinkAtCoords(view, 90, 28, 'Notes/Parent.md');
  expect(wikiHit?.target).toBe('Target Note#Intro');
  const mdHit = findSourceLinkAtCoords(view, 260, 28, 'Notes/Parent.md');
  expect(mdHit?.target).toBe('/Notes/Sibling.md');
  // Blank margin far outside the link rect must not false-trigger.
  expect(findSourceLinkAtCoords(view, 600, 28, 'Notes/Parent.md')).toBeNull();

  // Cmd+Click in Source mode opens the wikilink!
  fireEvent.mouseDown(view.contentDOM, { metaKey: true, clientX: 90, clientY: 28 });
  expect(onOpenWikiLink).toHaveBeenCalledWith('Target Note#Intro');

  posSpy.mockRestore();
  coordsSpy.mockRestore();
  rendered.unmount();
  input.remove();
});

it('advances CAS baseline cleanly when promoting ⤢ while a hover save is still in flight (no phantom conflict)', async () => {
  let disk = 'Version A';
  const expectedCalls: Array<{ next: string; expected: string }> = [];
  let releaseFirstWrite!: () => void;
  let firstWrite = true;

  vi.mocked(readNote).mockImplementation(() => Promise.resolve(disk));
  vi.mocked(writeNote).mockImplementation((_path, next, expected) => {
    expectedCalls.push({ next, expected });
    if (firstWrite) {
      firstWrite = false;
      return new Promise<void>((resolve, reject) => {
        releaseFirstWrite = () => {
          if (disk !== expected) {
            reject(new Error('the note changed on disk since it was opened'));
            return;
          }
          disk = next;
          resolve();
        };
      });
    }
    if (disk !== expected) return Promise.reject(new Error('the note changed on disk since it was opened'));
    disk = next;
    return Promise.resolve();
  });

  let hoverSession!: ReturnType<typeof useNoteEditorSession>;
  const hover = render(
    <HoverSessionHarness
      path="race.md"
      vaultRoot="/vault"
      text={disk}
      onSaved={vi.fn()}
      onUnsaved={vi.fn()}
      onSession={(s) => { hoverSession = s; }}
    />,
  );

  // 1. Edit A -> B in hover and start writeNote(B, A) (leave unresolved in flight).
  act(() => {
    const v = hoverSession.cmViewRef.current!;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: 'Version B' }, userEvent: 'input.type' });
  });
  let inFlightHoverSave!: Promise<void>;
  act(() => { inFlightHoverSave = hoverSession.save(false); });
  await waitFor(() => expect(expectedCalls).toEqual([{ next: 'Version B', expected: 'Version A' }]));

  // 2. While writeNote(B, A) is still in flight, type C and promote ⤢ into NoteEditor!
  act(() => {
    const v = hoverSession.cmViewRef.current!;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: 'Version C' }, userEvent: 'input.type' });
  });
  let handoff!: PendingEditorHandoff;
  act(() => { handoff = hoverSession.captureHandoff(true); });
  expect(handoff.savedBaseline).toBe('Version A');
  expect(handoff.draftText).toBe('Version C');
  expect(handoff.handoffToken).toBeDefined();

  hover.unmount();

  const fullTab = render(
    <NoteView
      path="race.md"
      vaultRoot="/vault"
      known="Version A"
      files={[]}
      editing
      pendingHandoff={handoff}
      onConsumeHandoff={vi.fn()}
      onEditingChange={vi.fn()}
      onRename={vi.fn()}
      onSaved={vi.fn()}
      onUnsaved={vi.fn()}
      linkTargets={[]}
      onOpenLink={vi.fn()}
      onOpenNote={vi.fn()}
      onOpenPeriod={vi.fn()}
      onQuestToggle={vi.fn()}
      onQuestProgress={vi.fn()}
      onQuestChange={vi.fn(() => Promise.resolve(undefined))}
      onStartTimer={vi.fn()}
      onTaskChanged={vi.fn()}
      onDeleteDailyTask={vi.fn()}
    />,
  );

  // 3. Now resolve the closing popover's in-flight writeNote(B, A).
  await act(async () => {
    releaseFirstWrite();
    await inFlightHoverSave;
  });
  await waitFor(() => expect(disk).toBe('Version C'));
  expect(expectedCalls).toEqual([
    { next: 'Version B', expected: 'Version A' },
    { next: 'Version C', expected: 'Version B' },
  ]);
  expect(screen.queryByTestId('save-error')).toBeNull();
  fullTab.unmount();
});

it('never silently overwrites a mounted NoteEditor conflict draft on subsequent handoff', async () => {
  let disk = 'Original';
  vi.mocked(readNote).mockImplementation(() => Promise.resolve(disk));
  vi.mocked(writeNote).mockImplementation((_path, next, expected) => {
    if (disk !== expected) return Promise.reject(new Error('the note changed on disk'));
    disk = next;
    return Promise.resolve();
  });

  const onUnsaved = vi.fn();
  const baseProps = {
    path: 'conflict-preserve.md',
    vaultRoot: '/vault',
    known: 'Original',
    files: [] as const,
    editing: true,
    onEditingChange: vi.fn(),
    onRename: vi.fn(),
    onSaved: vi.fn(),
    onUnsaved,
    linkTargets: [],
    onOpenLink: vi.fn(),
    onOpenNote: vi.fn(),
    onOpenPeriod: vi.fn(),
    onQuestToggle: vi.fn(),
    onQuestProgress: vi.fn(),
    onQuestChange: vi.fn(() => Promise.resolve(undefined)),
    onStartTimer: vi.fn(),
    onTaskChanged: vi.fn(),
    onDeleteDailyTask: vi.fn(),
  };

  const view = render(<NoteView {...baseProps} files={[]} />);
  const mainHost = screen.getByTestId('note-editor').querySelector<HTMLElement>('.cm-editor');
  const mainView = mainHost && EditorView.findFromDOM(mainHost);
  expect(mainView).toBeTruthy();

  // Trigger a disk conflict in mounted NoteEditor.
  disk = 'Changed externally';
  act(() => {
    mainView!.dispatch({ changes: { from: 0, to: mainView!.state.doc.length, insert: 'Important conflict draft' }, userEvent: 'input.type' });
  });
  fireEvent.keyDown(screen.getByTestId('note-editor'), { key: 's', code: 'KeyS', metaKey: true });
  expect(await screen.findByTestId('save-error')).toBeVisible();

  // Clean handoff (e.g. clicking ⤢ on read-only conflict hover notice) keeps mounted conflict draft intact!
  const cleanHandoff: PendingEditorHandoff = {
    root: '/vault',
    path: 'conflict-preserve.md',
    draftText: 'Changed externally',
    savedBaseline: 'Changed externally',
    failure: undefined,
    wasEditing: true,
  };
  view.rerender(<NoteView {...baseProps} files={[]} pendingHandoff={cleanHandoff} onConsumeHandoff={vi.fn()} />);
  expect(mainView!.state.doc.toString()).toBe('Important conflict draft');
  expect(onUnsaved).not.toHaveBeenCalled();

  // Divergent dirty handoff preserves the mounted conflict draft via onUnsaved recovery before applying.
  const dirtyHandoff: PendingEditorHandoff = {
    root: '/vault',
    path: 'conflict-preserve.md',
    draftText: 'Hover promoted text',
    savedBaseline: 'Changed externally',
    failure: undefined,
    wasEditing: true,
  };
  view.rerender(<NoteView {...baseProps} files={[]} pendingHandoff={dirtyHandoff} onConsumeHandoff={vi.fn()} />);
  expect(onUnsaved).toHaveBeenCalledWith('conflict-preserve.md', 'Important conflict draft', expect.stringMatching(/changed on disk/i));
  view.unmount();
});

it('broadcasts focus external sync to clean hover editors, skips dirty ones, and tolerates undefined readNote responses', async () => {
  let disk: string | undefined = 'Initial text';
  vi.mocked(readNote).mockImplementation(() => Promise.resolve(disk as string));
  vi.mocked(writeNote).mockImplementation((_path, next, expected) => {
    if (disk !== expected) return Promise.reject(new Error('the note changed on disk'));
    disk = next;
    return Promise.resolve();
  });

  let hoverSession!: ReturnType<typeof useNoteEditorSession>;
  const onSaved = vi.fn();
  const noteView = render(
    <NoteView
      path="sync.md"
      vaultRoot="/vault"
      known="Initial text"
      files={[]}
      editing={false}
      onEditingChange={vi.fn()}
      onRename={vi.fn()}
      onSaved={onSaved}
      onUnsaved={vi.fn()}
      linkTargets={[]}
      onOpenLink={vi.fn()}
      onOpenNote={vi.fn()}
      onOpenPeriod={vi.fn()}
      onQuestToggle={vi.fn()}
      onQuestProgress={vi.fn()}
      onQuestChange={vi.fn(() => Promise.resolve(undefined))}
      onStartTimer={vi.fn()}
      onTaskChanged={vi.fn()}
      onDeleteDailyTask={vi.fn()}
    />,
  );
  const hover = render(
    <HoverSessionHarness
      path="sync.md"
      vaultRoot="/vault"
      text="Initial text"
      onSaved={vi.fn()}
      onUnsaved={vi.fn()}
      onSession={(s) => { hoverSession = s; }}
    />,
  );

  // External edit on disk + window focus -> NoteView syncExternal broadcasts into clean hover editor!
  disk = 'Updated in Obsidian';
  fireEvent(window, new Event('focus'));
  await waitFor(() => expect(hoverSession.cmViewRef.current?.state.doc.toString()).toBe('Updated in Obsidian'));
  expect(onSaved).toHaveBeenCalledWith('sync.md', 'Updated in Obsidian');

  // A refresh that started before the next save must not restore its older snapshot.
  let finishRead!: () => void;
  vi.mocked(readNote).mockImplementationOnce(() => new Promise(resolve => {
    finishRead = () => resolve('Updated in Obsidian');
  }));
  fireEvent(window, new Event('focus'));
  await waitFor(() => expect(finishRead).toBeDefined());
  act(() => appendInEditor(' + written'));
  await act(async () => {
    const saving = hoverSession.save(true);
    await Promise.resolve();
    finishRead();
    await saving;
  });
  expect(disk).toBe('Updated in Obsidian + written');
  expect(hoverSession.cmViewRef.current?.state.doc.toString()).toBe(disk);

  // Undefined readNote response during focus sync must not crash or corrupt state.
  disk = undefined;
  fireEvent(window, new Event('focus'));
  await act(async () => { await Promise.resolve(); });
  expect(hoverSession.cmViewRef.current?.state.doc.toString()).toBe('Updated in Obsidian + written');

  // Dirty hover editor blocks syncExternal from overwriting it.
  disk = 'Updated again on disk';
  act(() => {
    const v = hoverSession.cmViewRef.current!;
    v.dispatch({ changes: { from: v.state.doc.length, insert: ' + local' }, userEvent: 'input.type' });
  });
  onSaved.mockClear();
  fireEvent(window, new Event('focus'));
  await act(async () => { await Promise.resolve(); });
  expect(onSaved).not.toHaveBeenCalled();
  expect(hoverSession.cmViewRef.current?.state.doc.toString()).toBe('Updated in Obsidian + written + local');

  hover.unmount();
  noteView.unmount();
});
