/* @vitest-environment jsdom */
import { pasteURLAsLink } from '@codemirror/lang-markdown';
import { history, undo } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { afterEach, expect, it, vi } from 'vitest';
import { savePastedImage } from '../../lib/api';
import { registerLiveEditor } from '../../lib/editorRegistry';
import { flushAll } from '../../lib/saving';
import { pasteClipboardImages, pasteImages } from './pasteImage';

vi.mock('../../lib/api', () => ({ savePastedImage: vi.fn() }));
const path = 'Pictures/pasted-1.png';
const image = () => new File([new Uint8Array([1, 2, 3])], 'paste.png', { type: 'image/png' });
let view: EditorView;

function editor() {
  // jsdom has no layout or Range geometry for CodeMirror's paint pass.
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(0);
  const options = { root: 'copy', note: 'One.md', folder: 'Pictures', onAdded: vi.fn(), onError: vi.fn() };
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: 'Left word right', selection: { anchor: 5, head: 9 },
      extensions: [history(), pasteURLAsLink, pasteImages(() => options)],
    }),
  });
  return options;
}

function paste(text: string, files: File[] = [], items: File[] = []) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: {
    files, getData: () => text, items: items.map(file => ({ type: file.type, kind: 'file', getAsFile: () => file })),
  } });
  view.contentDOM.dispatchEvent(event);
}

afterEach(() => {
  view.destroy();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it('pastes one image before URL handlers, maps the selected text through edits, and undoes only the paste', async () => {
  const { onAdded } = editor();
  let resolve!: (value: string) => void;
  vi.mocked(savePastedImage).mockReturnValue(new Promise(done => { resolve = done; }));
  const file = image();
  paste('https://example.com/image', [file], [file]);
  await vi.waitFor(() => expect(savePastedImage).toHaveBeenCalledWith('copy', 'One.md', new Uint8Array([1, 2, 3]), 'Pictures'));
  view.dispatch({ changes: { from: 0, insert: 'Start\n' } });
  resolve(path);
  await vi.waitFor(() => expect(onAdded).toHaveBeenCalledWith(path));
  expect(savePastedImage).toHaveBeenCalledOnce();
  expect(view.state.doc.toString()).toBe('Start\nLeft \n\n![[Pictures/pasted-1.png]]\n\n right');
  expect(view.state.selection.main.head).toBe(view.state.doc.length - ' right'.length);
  undo(view);
  expect(view.state.doc.toString()).toBe('Start\nLeft word right');
});

it('preserves ordinary paste and reports failed item saves without touching the text', async () => {
  const { onError, onAdded } = editor();
  vi.mocked(savePastedImage).mockRejectedValue(new Error('Vault is full'));
  paste('', [], [image()]);
  await vi.waitFor(() => expect(onError).toHaveBeenCalledWith(expect.stringContaining('Vault is full')));
  expect(onAdded).not.toHaveBeenCalled();
  expect(view.state.doc.toString()).toBe('Left word right');
  paste('typed');
  expect(view.state.doc.toString()).toBe('Left typed right');
});

it('never attaches a completed save to another note or overwrites typing in the pending selection', async () => {
  const options = editor();
  vi.stubGlobal('navigator', { clipboard: { read: () => Promise.resolve([{ types: ['image/png'], getType: image }]) } });
  let resolve!: (value: string) => void;
  vi.mocked(savePastedImage).mockReturnValue(new Promise(done => { resolve = done; }));
  const pending = pasteClipboardImages(view);
  await vi.waitFor(() => expect(savePastedImage).toHaveBeenCalledOnce());
  options.note = 'Two.md';
  resolve(path);
  expect(await pending).toBe(true);
  expect(options.onAdded).not.toHaveBeenCalled();
  expect(view.state.doc.toString()).toBe('Left word right');
  const next = pasteClipboardImages(view);
  view.dispatch(view.state.replaceSelection('typed'));
  await next;
  expect(view.state.doc.toString()).toBe('Left typed right');
  expect(options.onError).toHaveBeenCalledWith(expect.stringContaining('location changed'));
});

it('lets custom Paste fall back to text when clipboard image access is denied', async () => {
  editor();
  vi.stubGlobal('navigator', { clipboard: { read: vi.fn().mockRejectedValue(new DOMException('Denied')) } });
  expect(await pasteClipboardImages(view)).toBe(false);
  expect(savePastedImage).not.toHaveBeenCalled();
});

it('waits for the image link to enter the normal note save before closing', async () => {
  const { root, note } = editor();
  let resolve!: (value: string) => void;
  vi.mocked(savePastedImage).mockReturnValue(new Promise(done => { resolve = done; }));
  const saved = vi.fn();
  const release = registerLiveEditor({
    root, path: note, role: 'main', isSlice: false,
    isDirty: () => true, isBusyOrFailed: () => false, applyRawInsert: () => false,
    getSnapshot: () => view.state.doc.toString(),
    flushSave: () => { saved(view.state.doc.toString()); return Promise.resolve(true); },
  });
  try {
    paste('', [image()]);
    const closing = flushAll('note');
    expect(saved).not.toHaveBeenCalled();
    resolve(path);
    expect(await closing).toEqual([]);
    expect(saved).toHaveBeenCalledWith(expect.stringContaining('![[' + path + ']]'));
  } finally { release(); }
});
