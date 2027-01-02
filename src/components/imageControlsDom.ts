import './imageControls.css';

export const IMAGE_ACTION = 'epizen-image-action';

export interface ImageTarget {
  path: string;
  from: number;
  to: number;
}

export interface ImageAction extends ImageTarget {
  action: 'resize' | 'remove' | 'reveal' | 'open' | 'copy' | 'link';
  width?: number;
}

type Send = (action: ImageAction['action'], width?: number) => void;

function imageMenu(image: HTMLImageElement, x: number, y: number, send: Send) {
  const menu = document.createElement('div');
  menu.className = 'note-image-menu';
  menu.dataset.testid = 'image-context-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Image actions');
  const previous = document.activeElement;
  const listeners = new AbortController();
  const close = (restore = false) => {
    listeners.abort();
    menu.remove();
    if (restore && previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
  };
  function item(label: string, action: ImageAction['action'], width?: number) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('role', 'menuitem');
    button.addEventListener('click', () => {
      close(true);
      send(action, width);
    });
    menu.append(button);
    return button;
  }
  for (const percent of [25, 50, 75]) {
    const width = Math.max(1, Math.round(image.naturalWidth * percent / 100));
    const option = item(percent + '%', 'resize', width);
    option.disabled = !image.naturalWidth;
    option.title = percent + '% of original width';
    option.className = 'note-image-preset';
  }
  item('Reset size', 'resize');
  menu.append(document.createElement('hr'));
  item('Copy image', 'copy');
  item('Copy link', 'link');
  item('Open in default app', 'open');
  item('Reveal in Finder', 'reveal');
  menu.append(document.createElement('hr'));
  item('Remove image', 'remove').title = 'Remove from this note. Unused pasted attachments move to the vault trash.';
  (image.closest('dialog[open]') ?? document.body).append(menu);
  const bounds = menu.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(x, innerWidth - bounds.width - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(y, innerHeight - bounds.height - 8)) + 'px';
  const choices = [...menu.querySelectorAll('button:enabled')] as HTMLButtonElement[];
  choices[0]?.focus({ preventScroll: true });
  menu.addEventListener('keydown', event => {
    event.stopPropagation();
    const current = choices.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 :
      event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0;
    if (step) {
      event.preventDefault();
      choices[(current + step + choices.length) % choices.length]?.focus();
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      close(true);
    }
  });
  const outside = (event: Event) => {
    if (!menu.contains(event.target as Node)) close();
  };
  const options = { signal: listeners.signal, capture: true };
  document.addEventListener('pointerdown', outside, options);
  document.addEventListener('contextmenu', outside, options);
  document.addEventListener('wheel', outside, options);
  window.addEventListener('blur', () => close(), { signal: listeners.signal });
  window.addEventListener('resize', () => close(), options);
  return close;
}

/** Resolve the block on demand because a CodeMirror widget can survive edits before it. */
export function attachImageControls(frame: HTMLElement, target: ImageTarget | (() => ImageTarget | undefined)) {
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'note-image-handle';
  handle.dataset.testid = 'image-resize-handle';
  handle.setAttribute('aria-label', 'Resize image');
  handle.setAttribute('aria-haspopup', 'menu');
  handle.title = 'Drag to resize or click for image actions';
  frame.classList.add('note-image-controls');
  frame.append(handle);

  let closeMenu: (() => void) | undefined;
  let cancelDrag: (() => void) | undefined;
  const send: Send = (action, width) => {
    if (!frame.isConnected) return;
    const source = typeof target === 'function' ? target() : target;
    if (!source) return;
    frame.dispatchEvent(new CustomEvent<ImageAction>(IMAGE_ACTION, {
      bubbles: true, detail: width === undefined ? { ...source, action } : { ...source, action, width },
    }));
  };
  const open = (event: Event, x?: number, y?: number) => {
    const image = frame.querySelector('img');
    if (!image) return;
    event.preventDefault();
    event.stopPropagation();
    closeMenu?.();
    const rect = handle.getBoundingClientRect();
    closeMenu = imageMenu(image, x ?? rect.left, y ?? rect.bottom, send);
  };
  frame.addEventListener('contextmenu', event => open(event, event.clientX, event.clientY), options);
  handle.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) open(event);
  });
  handle.addEventListener('mousedown', event => event.stopPropagation());
  let dragged = false;
  handle.addEventListener('click', event => {
    event.stopPropagation();
    if (!dragged || event.detail === 0) open(event);
    dragged = false;
  });
  handle.addEventListener('pointerdown', event => {
    const image = frame.querySelector('img');
    if (!image || event.button !== 0 || event.ctrlKey) return;
    event.preventDefault();
    event.stopPropagation();
    cancelDrag?.();
    dragged = false;
    const start = image.getBoundingClientRect().width || image.width;
    const max = frame.parentElement?.clientWidth || 8192;
    const initial = image.style.width;
    const drag = new AbortController();
    const dragging = { signal: drag.signal };
    let width = start;
    const cancel = () => {
      drag.abort();
      image.style.width = initial;
      delete handle.dataset.width;
      cancelDrag = undefined;
    };
    cancelDrag = cancel;
    handle.setPointerCapture?.(event.pointerId);
    window.addEventListener('pointermove', move => {
      if (move.pointerId !== event.pointerId) return;
      const delta = move.clientX - event.clientX;
      if (!dragged && Math.abs(delta) < 2) return;
      dragged = true;
      width = Math.min(max, Math.max(1, Math.round(start + delta)));
      image.style.width = width + 'px';
      handle.dataset.width = width + ' px';
    }, dragging);
    window.addEventListener('pointerup', up => {
      if (up.pointerId !== event.pointerId) return;
      cancel();
      if (dragged && width !== start) send('resize', width);
    }, dragging);
    window.addEventListener('keydown', key => {
      if (key.key === 'Escape') { key.preventDefault(); key.stopPropagation(); cancel(); }
    }, { ...dragging, capture: true });
    window.addEventListener('blur', cancel, dragging);
    handle.addEventListener('lostpointercapture', cancel, dragging);
    window.addEventListener('pointercancel', cancel, dragging);
  });
  return () => {
    listeners.abort();
    closeMenu?.();
    cancelDrag?.();
    handle.remove();
  };
}
