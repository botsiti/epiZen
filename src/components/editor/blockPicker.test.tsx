/* @vitest-environment jsdom */
import { acceptCompletion, currentCompletions } from '@codemirror/autocomplete';
import { undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import { extractHeadings } from '../../lib/headingLinks';
import { kindSpec } from '../../lib/library';
import { createBlockPickerSource, createNoteLinkAdapters } from '../../lib/noteLinkAdapters';
import { Editor } from '../Editor';
import { Thoughts } from '../library/Thoughts';

const apiMocks = vi.hoisted(() => ({
  readNote: vi.fn<(path: string, root?: string) => Promise<string>>(),
  writeNoteScoped: vi.fn<(root: string, path: string, text: string, expected: string) => Promise<void>>(),
  readImage: vi.fn(() => Promise.resolve(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>').buffer)),
}));

vi.mock('../../lib/api', () => ({
  readNote: apiMocks.readNote,
  writeNoteScoped: apiMocks.writeNoteScoped,
  readImage: apiMocks.readImage,
}));

const ADHD_PATH = 'ADHD.md';
const ALBUM_PATH = 'Rating/music/(No Pussyfooting).md';

const ADHD_DOC = `#psychology
#productivity

#### ADHD refocused after trip

find keystone habits and start from them. For example blockers and no internet

To not feel guilty of losing streak, plan like 20 times/month or for example once per month you can eat sweets
`;

const ALBUM_DOC = `---
Artist: Fripp and Eno
rating: 59
genre:
  - ambient
Year: 1973
listened: 2026-07-28
---
`;

const FILES: VaultFile[] = [
  { path: ADHD_PATH, kind: 'note' },
  { path: ALBUM_PATH, kind: 'note' },
];

function findCmView(container: HTMLElement): EditorView {
  const host = container.querySelector<HTMLElement>('.cm-editor');
  const view = host && EditorView.findFromDOM(host);
  if (!view) throw new Error('CodeMirror EditorView not found');
  return view;
}

/** Types characters one-by-one into a mounted CodeMirror view as real incremental input. */
async function typeIncrementally(view: EditorView, chars: string) {
  for (const ch of chars) {
    act(() => {
      const pos = view.state.selection.main.head;
      view.dispatch({
        changes: { from: pos, to: pos, insert: ch },
        selection: { anchor: pos + ch.length },
        userEvent: 'input.type',
      });
    });
    await Promise.resolve();
  }
}

describe('Obsidian-style [[Note^ block picker and [[Note# heading completion (Images #6 & #7)', () => {
  it('Image #6: typing [[ADHD^ incrementally inside Library Thoughts lists all blocks in document order without writing, then safely inserts ^block-id on selection', async () => {
    let adhdDisk = ADHD_DOC;
    apiMocks.readNote.mockImplementation((path) => {
      if (path === ADHD_PATH) return Promise.resolve(adhdDisk);
      return Promise.reject(new Error(`unexpected readNote: ${path}`));
    });
    apiMocks.writeNoteScoped.mockImplementation((_root, path, next, expected) => {
      if (path !== ADHD_PATH || expected !== adhdDisk) return Promise.reject(new Error('CAS mismatch'));
      adhdDisk = next;
      return Promise.resolve();
    });

    const texts = new Map<string, string>([
      [ADHD_PATH, ADHD_DOC],
      [ALBUM_PATH, ALBUM_DOC],
    ]);
    const headings = new Map([[ADHD_PATH, extractHeadings(ADHD_DOC)]]);
    const onExternalNoteUpdated = vi.fn((path: string, next: string) => {
      texts.set(path, next);
    });

    const { container, unmount } = render(
      <Thoughts
        spec={kindSpec('album')}
        path={ALBUM_PATH}
        vaultRoot="/vault"
        text={ALBUM_DOC}
        files={FILES}
        headings={headings}
        texts={texts}
        onOpenLink={vi.fn()}
        onExternalNoteUpdated={onExternalNoteUpdated}
        linkTargets={[{ label: 'ADHD', insert: 'ADHD' }]}
        onSave={vi.fn(() => Promise.resolve())}
        onUnsaved={vi.fn()}
      />,
    );

    // Open inline Thoughts editor inside (No Pussyfooting)
    fireEvent.click(screen.getByTestId('thoughts-write'));
    const view = findCmView(container);

    // Real incremental keystrokes: `[[ADHD` -> note popup opens -> type `^` -> transitions to block picker!
    await typeIncrementally(view, '[[ADHD');
    await waitFor(() => {
      expect(currentCompletions(view.state).map((c) => c.label)).toContain('ADHD');
    });

    await typeIncrementally(view, '^');
    await waitFor(() => {
      const labels = currentCompletions(view.state).map((c) => c.label);
      expect(labels).toEqual([
        '#psychology\n#productivity',
        'ADHD refocused after trip',
        'find keystone habits and start from them. For example blockers and no internet',
        'To not feel guilty of losing streak, plan like 20 times/month or for example once per month you can eat sweets',
      ]);
    });
    // Heading row shows H4 badge matching Images #6 & #7
    const options = currentCompletions(view.state);
    expect(options[1]?.detail).toBe('H4');

    // Browsing NEVER writes to disk!
    expect(apiMocks.writeNoteScoped).not.toHaveBeenCalled();

    // Filter down to keystone habits block & accept via keyboard completion
    await typeIncrementally(view, 'keystone');
    await waitFor(() => {
      const filtered = currentCompletions(view.state);
      expect(filtered).toHaveLength(1);
      expect(filtered[0]?.label).toContain('find keystone habits');
    });

    act(() => {
      acceptCompletion(view);
    });

    // Wait for CAS write to ADHD.md and Obsidian-standard `[[ADHD#^xxxxxx]]` insertion in (No Pussyfooting).md
    await waitFor(() => expect(apiMocks.writeNoteScoped).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(view.state.doc.toString()).toMatch(/^\[\[ADHD#\^[a-z0-9]{6}\]\]$/));
    const insertedId = /^\[\[ADHD#\^([a-z0-9]{6})\]\]$/.exec(view.state.doc.toString())![1]!;
    expect(adhdDisk).toContain(`For example blockers and no internet ^${insertedId}\n`);
    expect(onExternalNoteUpdated).toHaveBeenCalledWith(ADHD_PATH, adhdDisk);
    unmount();
  });

  it('Image #7: typing [[ADHD# incrementally immediately invalidates note list and shows H4 heading', async () => {
    const texts = new Map([[ADHD_PATH, ADHD_DOC]]);
    const headings = new Map([[ADHD_PATH, extractHeadings(ADHD_DOC)]]);
    const adapters = createNoteLinkAdapters({ path: ALBUM_PATH, vaultRoot: '/vault', files: FILES, headings, texts });

    const { container, unmount } = render(
      <Editor
        live
        initial=""
        lineSeparator={'\n'}
        linkTargets={[{ label: 'ADHD', insert: 'ADHD' }]}
        headingsFor={adapters.headingsFor}
        resolvePreviewLink={adapters.resolvePreviewLink}
      />,
    );
    const view = findCmView(container);

    await typeIncrementally(view, '[[ADHD');
    await waitFor(() => {
      expect(currentCompletions(view.state).map((c) => c.label)).toEqual(['ADHD']);
    });

    // Type `#` -> validFor invalidation triggers heading completion immediately!
    await typeIncrementally(view, '#');
    await waitFor(() => {
      const comps = currentCompletions(view.state);
      expect(comps).toHaveLength(1);
      expect(comps[0]).toMatchObject({ label: 'ADHD refocused after trip', detail: 'H4' });
    });

    act(() => {
      acceptCompletion(view);
    });
    expect(view.state.doc.toString()).toBe('[[ADHD#ADHD refocused after trip]]');
    unmount();
  });

  it('same-editor [[#^ selection inserts both ^block-id and link in ONE undoable CodeMirror transaction', async () => {
    const initial = 'Target paragraph to link.\n\nSee ';
    const selfPath = 'Self.md';
    const files: VaultFile[] = [{ path: selfPath, kind: 'note' }];
    const blockSource = createBlockPickerSource({
      path: selfPath,
      vaultRoot: '/vault',
      lineSeparator: '\n',
      files,
      randomBytes: () => new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]), // -> 'abcdef'
    });

    const { container, unmount } = render(
      <Editor
        live
        initial={initial}
        lineSeparator={'\n'}
        linkTargets={[{ label: 'Self', insert: 'Self' }]}
        blockSource={blockSource}
      />,
    );
    const view = findCmView(container);
    act(() => view.dispatch({ selection: { anchor: view.state.doc.length } }));

    await typeIncrementally(view, '[[#^');
    await waitFor(() => {
      expect(currentCompletions(view.state)[0]?.label).toBe('Target paragraph to link.');
    });

    act(() => {
      acceptCompletion(view);
    });

    await waitFor(() => {
      expect(view.state.doc.toString()).toBe('Target paragraph to link. ^abcdef\n\nSee [[#^abcdef]]');
    });

    // Single undo removes BOTH the new ^abcdef marker AND the completed link together!
    act(() => {
      undo(view);
    });
    expect(view.state.doc.toString()).toBe('Target paragraph to link.\n\nSee [[#^');
    unmount();
  });
});
