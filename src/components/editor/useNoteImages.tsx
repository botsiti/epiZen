import { useEffect, useRef, useState } from 'react';
import { openVaultImage, readImage, revealFile, trashPastedImage } from '../../lib/api';
import { getLiveEditors } from '../../lib/editorRegistry';
import { busyNotePaths, trackSave } from '../../lib/saving';
import { resizeImageEmbed } from '../../lib/imageEmbeds';
import { IMAGE_ACTION, type ImageAction } from '../imageControlsDom';

export type ImageEdit = (action: ImageAction) => Promise<void>;
export function replacement(markup: string, action: ImageAction) {
  if (!/^\s*!\[/.test(markup) || !/(?:\]\]|\))\s*$/.test(markup)) {
    throw new Error('The image position changed. Try again.');
  }
  return action.action === 'remove' ? '' : resizeImageEmbed(markup, action.width);
}

async function clipboardPng(path: string) {
  const blob = new Blob([await readImage(path)]);
  const image = new Image();
  image.src = URL.createObjectURL(blob);
  try {
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Cannot copy this image.');
    context.drawImage(image, 0, 0);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob(png =>
      png ? resolve(png) : reject(new Error('Cannot copy this image.')), 'image/png'));
  } finally { URL.revokeObjectURL(image.src); }
}

/** Only retire Epizen's own pasted assets, after the exact note edit has saved.
 * Native storage checks the on-disk vault again before moving anything to Trash. */
async function retire(root: string, path: string, onRemoved?: (path: string) => void) {
  const name = path.split('/').at(-1)!;
  if (!/^pasted-\d+-[a-f0-9]{16}\.(png|jpg|webp|gif)$/.test(name)) return;
  for (const note of busyNotePaths()) {
    if (getLiveEditors(root, note).some(entry => entry.getSnapshot().toLowerCase().includes(name))) {
      throw new Error('The attachment was kept because it is still used in an open note.');
    }
  }
  await trashPastedImage(root, path);
  onRemoved?.(path);
}

export function useNoteImages(root: string | undefined, edit?: ImageEdit, onRemoved?: (path: string) => void) {
  const host = useRef<HTMLElement>(null);
  const [problem, setProblem] = useState('');
  useEffect(() => {
    const node = host.current;
    if (!node || !root || !edit) return;
    const run = async (item: ImageAction) => {
      const { action, path } = item;
      if (action === 'open') return openVaultImage(root, path);
      if (action === 'reveal') return revealFile(root, path);
      if (action === 'link') return navigator.clipboard.writeText('![[' + path + ']]');
      if (action === 'copy') {
        return navigator.clipboard.write([new ClipboardItem({ 'image/png': clipboardPng(path) })]);
      }
      if (action !== 'remove' && action !== 'resize') return;
      await edit(item);
      if (action === 'remove') await retire(root, path, onRemoved);
    };
    const handle = (event: Event) => {
      event.stopPropagation();
      setProblem('');
      const item = (event as CustomEvent<ImageAction>).detail;
      const task = run(item).catch((cause: unknown) => setProblem(cause instanceof Error ? cause.message : String(cause)));
      if (item.action === 'remove') void trackSave(task.then(() => undefined));
    };
    node.addEventListener(IMAGE_ACTION, handle);
    return () => node.removeEventListener(IMAGE_ACTION, handle);
  }, [root, edit, onRemoved]);
  const warning = problem && <div role="alert" className="image-action-warning">
    <span>{problem}</span><button type="button" onClick={() => setProblem('')}>Dismiss</button>
  </div>;
  return { host, warning, setProblem };
}
