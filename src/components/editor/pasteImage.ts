import { Prec, type Extension } from '@codemirror/state';
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { savePastedImage } from '../../lib/api';
import { flushLiveEditors } from '../../lib/editorRegistry';
import { flushBeforeClose } from '../../lib/saving';

export interface PasteImageOptions {
  root: string;
  note: string;
  folder?: string;
  onAdded: (path: string) => void;
  onError: (message: string) => void;
}

type Options = () => PasteImageOptions | undefined;
interface Target { from: number; to: number; changed: boolean }
const IMAGE = /^image\//i;
const MAX_SIZE = 10 * 1024 * 1024;

function imageFiles(data: DataTransfer): File[] {
  // WebKit can expose the same image in both collections. Capture files before returning from paste.
  const files = Array.from(data.files ?? []).filter(file => IMAGE.test(file.type) || (!file.type && /\.(png|jpe?g|gif|webp)$/i.test(file.name)));
  if (files.length) return files;
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind !== 'file' || !IMAGE.test(item.type)) continue;
    const file = item.getAsFile();
    if (file) files.push(file);
  }
  return files;
}

async function clipboardImages(): Promise<Blob[]> {
  let items: ClipboardItem[];
  try { items = await navigator.clipboard.read(); }
  catch { return []; } // Text may still be available through the normal Paste action.
  const images: Blob[] = [];
  for (const item of items) {
    const type = item.types.find(t => /^image\/(png|jpeg|webp|gif)$/i.test(t)) ?? item.types.find(t => IMAGE.test(t));
    if (type) images.push(await item.getType(type));
  }
  return images;
}

function insertImages(view: EditorView, { from, to }: Target, paths: string[]) {
  const { doc, selection } = view.state;
  const before = doc.sliceString(Math.max(0, from - 2), from);
  const after = doc.sliceString(to, Math.min(doc.length, to + 2));
  // Live Preview renders standalone paragraphs, with the caret outside the image's source.
  const prefix = !from || before === '\n\n' ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const suffix = after === '\n\n' ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  const text = prefix + paths.map(path => `![[${path}]]`).join('\n\n');
  const here = selection.main.from === from && selection.main.to === to;
  view.dispatch({
    changes: { from, to, insert: text + suffix },
    selection: here ? { anchor: from + text.length + 2 } : undefined,
    scrollIntoView: here,
    userEvent: 'input.paste',
  });
}

class ImagePastes {
  private pending = new Set<Target>();

  constructor(readonly view: EditorView, readonly get: Options) {}

  update({ changes, docChanged }: ViewUpdate) {
    if (!docChanged) return;
    for (const target of this.pending) {
      const { from, to } = target;
      // Never replace text typed into the selection while the file is in flight.
      changes.iterChangedRanges((a, b) => { if (a < to && b > from) target.changed = true; });
      target.from = changes.mapPos(from, from === to ? -1 : 1);
      target.to = changes.mapPos(to, -1);
    }
  }

  destroy() { this.pending.clear(); }

  options() {
    const { state } = this.view;
    return !state.readOnly && state.facet(EditorView.editable) ? this.get() : undefined;
  }

  async paste(options: PasteImageOptions, files?: File[]): Promise<boolean> {
    const { root, note } = options;
    const operation = this.save(options, files);
    // The usual close flush may have already read the editor before the image landed.
    const release = flushBeforeClose(async () => {
      if (await operation && !await flushLiveEditors(root, note)) return note;
    });
    try { return await operation; }
    finally { release(); }
  }

  private async save({ root, note, folder }: PasteImageOptions, files?: File[]): Promise<boolean> {
    const { view } = this;
    const { from, to } = view.state.selection.main;
    const target = { from, to, changed: false };
    this.pending.add(target);
    const current = () => {
      const next = this.pending.has(target) && this.options();
      return next && next.root === root && next.note === note ? next : undefined;
    };
    const saved: string[] = [];
    let problem = '';
    try {
      const images = files ?? await clipboardImages();
      if (!current()) return true;
      if (!images.length) return false;
      for (const image of images) {
        if (image.size > MAX_SIZE) throw new Error('Choose an image up to 10 MB.');
        if (!image.size) throw new Error('The copied image is empty.');
        const bytes = new Uint8Array(await image.arrayBuffer());
        if (!current() || target.changed) break;
        const path = await savePastedImage(root, note, bytes, folder);
        const live = current();
        if (!live) break;
        saved.push(path);
        live.onAdded(path);
      }
    } catch (error) {
      problem = 'Couldn’t paste the image. ' + (error instanceof Error ? error.message : String(error));
    } finally {
      const live = current();
      this.pending.delete(target);
      if (live) {
        if (target.changed) {
          problem = 'The paste location changed. ' + (saved.length ? 'Image saved in the vault as ' + saved.join(', ') : 'Paste again.');
        } else if (saved.length) {
          insertImages(view, target, saved);
        }
        if (problem) live.onError(problem);
      }
    }
    return true;
  }
}

const plugin = ViewPlugin.fromClass<ImagePastes, Options>(ImagePastes, {
  eventHandlers: {
    paste(event) {
      const options = this.options();
      if (!options || !event.clipboardData) return false;
      const files = imageFiles(event.clipboardData);
      if (!files.length) return false;
      void this.paste(options, files);
      return true;
    },
  },
});

/** Image files take precedence over a copied image's URL, including with selected text. */
export function pasteImages(get: Options): Extension {
  return Prec.highest(plugin.of(get));
}

/** The custom context menu can fall back to text when no image is available. */
export async function pasteClipboardImages(view: EditorView): Promise<boolean> {
  const handler = view.plugin(plugin);
  const options = handler?.options();
  return handler && options && typeof navigator.clipboard?.read === 'function' ? handler.paste(options) : false;
}
