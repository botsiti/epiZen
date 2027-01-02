import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { ImageControls } from './ImageControls';
import { IMAGE_ACTION, type ImageAction } from './imageControlsDom';

it('uses original image dimensions, preserves exact targets, and dismisses image actions on unmount', async () => {
  const user = userEvent.setup();
  const target = { path: 'media/Diagram.png', from: 19, to: 35 };
  const events: ImageAction[] = [];
  const { container, unmount } = render(<ImageControls {...target}><img alt="Diagram" width={80}/></ImageControls>);
  container.addEventListener(IMAGE_ACTION, event => events.push((event as CustomEvent<ImageAction>).detail));
  const image = screen.getByRole('img');
  Object.defineProperty(image, 'naturalWidth', { value: 1024 });
  for (const [label, action, width] of [
    ['25%', 'resize', 256], ['50%', 'resize', 512], ['75%', 'resize', 768], ['Reset size', 'resize'],
    ['Copy image', 'copy'], ['Copy link', 'link'], ['Open in default app', 'open'],
    ['Reveal in Finder', 'reveal'], ['Remove image', 'remove'],
  ] as const) {
    fireEvent.contextMenu(image);
    await user.click(screen.getByRole('menuitem', { name: label }));
    expect(events.at(-1)).toEqual({ ...target, action, width });
    expect(screen.queryByRole('menu')).toBeNull();
  }
  const handle = screen.getByRole('button', { name: 'Resize image' });
  handle.focus();
  await user.keyboard('{Enter}{ArrowRight}');
  expect(screen.getByRole('menuitem', { name: '50%' })).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(handle).toHaveFocus();
  fireEvent.pointerDown(handle, { button: 0, clientX: 80 });
  fireEvent.pointerMove(window, { clientX: 160 });
  expect(image.style.width).toBe('160px');
  fireEvent.keyDown(window, { key: 'Escape' });
  fireEvent.pointerUp(window, { clientX: 160 });
  expect(image.style.width).toBe('');
  expect(events).toHaveLength(9);
  fireEvent.contextMenu(image);
  unmount();
  expect(screen.queryByRole('menu')).toBeNull();
});
