import { EditorView } from '@codemirror/view';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import { coverEmbed, kindSpec } from '../../lib/library';
import { linkResolver } from '../../lib/links';
import { parseNote } from '../../lib/frontmatter';
import { Thoughts } from './Thoughts';

vi.mock('../../lib/api', () => ({
  readImage: vi.fn(() => Promise.resolve(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>').buffer)),
}));

const files: VaultFile[] = [
  { path: 'Rating/music/00. Music 2026 MOC.md', kind: 'note' },
  { path: 'Rating/music/Quiet Machinery.md', kind: 'note' },
  { path: 'Rating/music/_attachments/quiet-machinery.svg', kind: 'image' },
];
const PATH = 'Rating/music/Quiet Machinery.md';

// demo-vault/Rating/music/Quiet Machinery.md, as written.
const ALBUM = `---
Artist: Lattice & Loom
Year: 2021
listened: 2026-09-15
genre:
  - IDM
rating: 80
favorite tracks:
  - Gearbox Lullaby
---
[[00. Music 2026 MOC|music 2026]]

![[quiet-machinery.svg|240]]

Sounds like the weather outside today. In a good way. Listened on [[15.09.2026]].
`;
const HEAD = ALBUM.slice(0, ALBUM.indexOf('Sounds like'));

function renderThoughts(text: string, onSave = vi.fn<(before: string, after: string) => Promise<void>>(() => Promise.resolve())) {
  const onOpenLink = vi.fn();
  const onUnsaved = vi.fn();
  const cover = coverEmbed(parseNote(text).body, PATH, linkResolver(files))?.link;
  const { unmount } = render(
    <Thoughts spec={kindSpec('album')} path={PATH} text={text} files={files} cover={cover} onOpenLink={onOpenLink} linkTargets={[]} onSave={onSave} onUnsaved={onUnsaved} />,
  );
  return { onSave, onOpenLink, onUnsaved, unmount };
}

function editor() {
  const host = screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor');
  const view = host && EditorView.findFromDOM(host);
  if (!view) throw new Error('no editor');
  return view;
}

/** Types at the end of the open editor, as a paste does. */
function type(text: string) {
  const view = editor();
  act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: text }, userEvent: 'input.paste' }));
}

/** Erases everything in the open editor. */
function erase() {
  const view = editor();
  act(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length }, userEvent: 'delete' }));
}

describe('Thoughts', () => {
  it('shows the text under the overview link, without the cover the hero already shows', () => {
    renderThoughts(ALBUM);
    const card = screen.getByTestId('media-text');
    expect(card.querySelector('a[data-wikilink="00. Music 2026 MOC"]')).not.toBeNull();
    expect(card.querySelector('img')).toBeNull();
    expect(screen.getByTestId('thoughts-text')).toHaveTextContent('Sounds like the weather outside today.');
  });

  it('opens a note with no text yet for writing, and saves the first thought under its link', async () => {
    const { onSave } = renderThoughts(HEAD);
    fireEvent.click(screen.getByRole('button', { name: 'What did you think of this album?' }));
    expect(screen.getByTestId('editor')).toBeInTheDocument();
    type('Weird and lovely.');
    fireEvent.click(screen.getByTestId('thoughts-done'));
    await waitFor(() => expect(screen.queryByTestId('editor')).toBeNull());
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenLastCalledWith('', 'Weird and lovely.');
  });

  it('opens the text for writing on a click, but a link clicked in it is followed', () => {
    const { onOpenLink } = renderThoughts(ALBUM);
    fireEvent.click(screen.getByTestId('thoughts-text').querySelector('a[data-wikilink="15.09.2026"]') as Element);
    expect(onOpenLink).toHaveBeenCalled();
    expect(screen.queryByTestId('editor')).toBeNull();
    fireEvent.click(screen.getByText(/Sounds like the weather/));
    expect(screen.getByTestId('editor')).toHaveTextContent('Sounds like the weather outside today.');
  });

  it('saves on its own a moment after the last change, from what it last saved', async () => {
    vi.useFakeTimers();
    try {
      const { onSave } = renderThoughts(ALBUM);
      fireEvent.click(screen.getByTestId('thoughts-write'));
      type('More.');
      expect(onSave).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(600); });
      const before = 'Sounds like the weather outside today. In a good way. Listened on [[15.09.2026]].\n';
      expect(onSave).toHaveBeenLastCalledWith(before, `${before}More.`);
      type(' Again.');
      await act(async () => { await vi.advanceTimersByTimeAsync(600); });
      expect(onSave).toHaveBeenLastCalledWith(`${before}More.`, `${before}More. Again.`);
      expect(screen.getByTestId('thoughts-state')).toHaveTextContent('Saved');
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the text on screen and stays open when it can't be saved", async () => {
    const onSave = vi.fn(() => Promise.reject(new Error("the note's text was changed somewhere else")));
    renderThoughts(ALBUM, onSave);
    fireEvent.click(screen.getByTestId('thoughts-write'));
    type('Mine.');
    fireEvent.click(screen.getByTestId('thoughts-done'));
    await waitFor(() => expect(screen.getByTestId('thoughts-error')).toHaveTextContent("the note's text was changed somewhere else"));
    expect(screen.getByTestId('thoughts-state')).toHaveTextContent('Not saved');
    expect(screen.getByTestId('editor')).toHaveTextContent('Mine.');
  });

  it("takes a first thought's line break away with it when the thought is erased", async () => {
    vi.useFakeTimers();
    try {
      // The cover's line with no blank line under it, as a note may have.
      const { onSave } = renderThoughts(HEAD.replace(/\n\n$/, '\n'));
      fireEvent.click(screen.getByTestId('thoughts-write'));
      type('W');
      await vi.advanceTimersByTimeAsync(600);
      expect(onSave).toHaveBeenLastCalledWith('', '\nW');
      erase();
      await vi.advanceTimersByTimeAsync(600);
      expect(onSave).toHaveBeenLastCalledWith('\nW', '');
    } finally {
      vi.useRealTimers();
    }
  });

  it('writes nothing when it is closed without a change', async () => {
    const { onSave } = renderThoughts(ALBUM);
    fireEvent.click(screen.getByTestId('thoughts-write'));
    fireEvent.click(screen.getByTestId('thoughts-done'));
    await waitFor(() => expect(screen.queryByTestId('editor')).toBeNull());
    expect(onSave).not.toHaveBeenCalled();
  });

  it("hands the text on when the page is left after a save didn't go through", async () => {
    const onSave = vi.fn(() => Promise.reject(new Error("the note's text was changed somewhere else")));
    const { onUnsaved, unmount } = renderThoughts(ALBUM, onSave);
    fireEvent.click(screen.getByTestId('thoughts-write'));
    type('Mine.');
    fireEvent.click(screen.getByTestId('thoughts-done'));
    await waitFor(() => expect(screen.getByTestId('thoughts-error')).toBeInTheDocument());
    unmount();
    await waitFor(() => expect(onUnsaved).toHaveBeenCalledTimes(1));
    expect(onUnsaved).toHaveBeenLastCalledWith(
      'Sounds like the weather outside today. In a good way. Listened on [[15.09.2026]].\nMine.',
      "the note's text was changed somewhere else",
    );
  });

  it('closes on Escape once saved', async () => {
    const { onSave } = renderThoughts(ALBUM);
    fireEvent.click(screen.getByTestId('thoughts-write'));
    type('Yes.');
    const content = screen.getByTestId('editor').querySelector('.cm-content') as HTMLElement;
    fireEvent.keyDown(content, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('editor')).toBeNull());
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("offers no writing in a note with mixed line endings, where a save would change lines it didn't touch", () => {
    renderThoughts(ALBUM.replace('rating: 80\n', 'rating: 80\r\n'));
    expect(screen.queryByTestId('thoughts-write')).toBeNull();
    fireEvent.click(screen.getByText(/Sounds like the weather/));
    expect(screen.queryByTestId('editor')).toBeNull();
  });
});

import { extractHeadings, type NoteHeading } from '../../lib/headingLinks';
import { broadcastExternalSync, registerLiveEditor } from '../../lib/editorRegistry';
import { isNotePathBusy, noteDraftState } from '../../lib/saving';

describe('Thoughts linked-notes parity, draft registration, and heading settlement', () => {
  it('supports cross-note heading links, live-preview validation, ⌘-click navigation, draft lifetime, and settled heading renames', async () => {
    const onSave = vi.fn<(before: string, after: string) => Promise<void>>(() => Promise.resolve());
    const onOpenLink = vi.fn();
    const onHeadingSettled = vi.fn<(path: string, before: readonly NoteHeading[], after: readonly NoteHeading[]) => void>();
    const onOpenConnections = vi.fn();
    const adhdPath = 'Notes/ADHD.md';
    const allFiles: VaultFile[] = [...files, { path: adhdPath, kind: 'note' }];
    const headings = new Map([
      [adhdPath, extractHeadings('#### ADHD refocused after trip\nBody text.\n')],
    ]);
    const noteWithHeading = ALBUM.replace(
      'Sounds like the weather outside today.',
      '## First Impression\nSounds like [[ADHD#ADHD refocused after trip]] and [[ADHD#Missing Section]].',
    );
    const cover = coverEmbed(parseNote(noteWithHeading).body, PATH, linkResolver(allFiles))?.link;

    const { unmount } = render(
      <Thoughts
        spec={kindSpec('album')}
        path={PATH}
        text={noteWithHeading}
        files={allFiles}
        headings={headings}
        cover={cover}
        onOpenLink={onOpenLink}
        onHeadingSettled={onHeadingSettled}
        onOpenConnections={onOpenConnections}
        linkTargets={[{ label: 'ADHD' }]}
        onSave={onSave}
        onUnsaved={vi.fn()}
      />,
    );

    // Reading mode validates cross-note heading links using `headings`
    const validLink = screen.getByText('ADHD › ADHD refocused after trip').closest('a');
    expect(validLink).not.toHaveClass('is-missing-heading');
    const missingLink = screen.getByText('ADHD › Missing Section').closest('a');
    expect(missingLink).toHaveClass('is-missing-heading');

    // Quiet in-card affordance opens right sidebar connections
    fireEvent.click(screen.getByTestId('media-open-connections'));
    expect(onOpenConnections).toHaveBeenCalledTimes(1);

    // Open inline Thoughts editor -> registers draft lifetime immediately
    expect(isNotePathBusy(PATH)).toBe(false);
    fireEvent.click(screen.getByTestId('thoughts-write'));
    expect(isNotePathBusy(PATH)).toBe(true);
    expect(noteDraftState(PATH)).toBe('editing');

    // ⌘-click on a live-preview wikilink inside ThoughtsEditor calls onOpenLink
    const view = editor();
    // Move selection away from the first line so live-preview decorates links
    act(() => view.dispatch({ selection: { anchor: 0 } }));
    await waitFor(() => {
      const liveLink = view.dom.querySelector('.cm-note-link');
      expect(liveLink).not.toBeNull();
    });
    const liveLink = view.dom.querySelector('.cm-note-link')!;
    fireEvent.mouseDown(liveLink, { metaKey: true, button: 0 });
    expect(onOpenLink).toHaveBeenCalledWith('ADHD#ADHD refocused after trip', PATH, true);

    // Rename heading inside Thoughts -> dirty state -> Done -> onHeadingSettled fires with before & after
    const currentText = view.state.doc.toString();
    const renamed = currentText.replace('## First Impression', '## Deep Listening');
    act(() => view.dispatch({ changes: { from: 0, to: currentText.length, insert: renamed }, userEvent: 'input' }));
    expect(noteDraftState(PATH)).toBe('dirty');

    fireEvent.click(screen.getByTestId('thoughts-done'));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onHeadingSettled).toHaveBeenCalledTimes(1));
    const [settledPath, beforeHeadings, afterHeadings] = onHeadingSettled.mock.calls[0]!;
    expect(settledPath).toBe(PATH);
    expect(beforeHeadings.map((h) => h.text)).toContain('First Impression');
    expect(afterHeadings.map((h) => h.text)).toContain('Deep Listening');
    expect(isNotePathBusy(PATH)).toBe(false);
    unmount();
  });

  it('uses updated leadRef in settleHeadings after external sync clears Thoughts and flushes dirty sibling editors on focus', async () => {
    const onSave = vi.fn<(before: string, after: string) => Promise<void>>(() => Promise.resolve());
    const onHeadingSettled = vi.fn<(path: string, before: readonly NoteHeading[], after: readonly NoteHeading[]) => void>();
    const flushSibling = vi.fn(() => Promise.resolve(true));
    const unregisterHover = registerLiveEditor({
      root: '/vault',
      path: PATH,
      role: 'hover',
      isSlice: false,
      getSnapshot: () => ALBUM,
      isDirty: () => true,
      isBusyOrFailed: () => false,
      applyRawInsert: () => false,
      flushSave: flushSibling,
    });

    try {
      const cover = coverEmbed(parseNote(ALBUM).body, PATH, linkResolver(files))?.link;
      const { unmount } = render(
        <Thoughts
          spec={kindSpec('album')}
          path={PATH}
          vaultRoot="/vault"
          text={ALBUM}
          files={files}
          cover={cover}
          onOpenLink={vi.fn()}
          onHeadingSettled={onHeadingSettled}
          linkTargets={[]}
          onSave={onSave}
          onUnsaved={vi.fn()}
        />,
      );

      fireEvent.click(screen.getByTestId('thoughts-write'));
      const view = editor();

      // Focusing ThoughtsEditor (on mount auto-focus) flushes dirty sibling hover editors on the same path.
      await waitFor(() => expect(flushSibling).toHaveBeenCalled());

      // Keep focus on ThoughtsEditor and broadcast external sync clearing thoughts (updates leadRef to `\n`).
      const headWithoutBlank = HEAD.replace(/\n\n$/, '\n');
      Object.defineProperty(view, 'hasFocus', { configurable: true, get: () => true });
      act(() => {
        expect(broadcastExternalSync('/vault', PATH, headWithoutBlank)).toBe(1);
      });
      expect(view.state.doc.toString()).toBe('');

      // Type a new heading and click Done -> onSave and settleHeadings both use updated leadRef (`\n`).
      type('## Second Listen\nEven better.');
      fireEvent.click(screen.getByTestId('thoughts-done'));
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
      expect(onSave).toHaveBeenLastCalledWith('', '\n## Second Listen\nEven better.');
      await waitFor(() => expect(onHeadingSettled).toHaveBeenCalledTimes(1));
      const [, , afterHeadings] = onHeadingSettled.mock.calls[0]!;
      expect(afterHeadings.map((h) => h.text)).toContain('Second Listen');
      unmount();
    } finally {
      unregisterHover();
    }
  });
});
