import { $, browser, expect } from '@wdio/globals';
import { prepareWindow, screenshot } from '../support';

describe('a vault of 2,000 notes', () => {
  before(prepareWindow);

  it('draws its graph smoothly while it lays out and the pointer moves', async () => {
    // Capture the runner's idle refresh rate alongside the loaded measurement. The
    // graph keeps its absolute performance requirement on every display.
    const idleFps = await browser.execute(() => new Promise<number>(resolve => {
      const first = (start: number) => {
        let frames = 0;
        const next = (now: number) => {
          frames++;
          if (now - start < 500) requestAnimationFrame(next);
          else resolve(frames * 1000 / (now - start));
        };
        requestAnimationFrame(next);
      };
      requestAnimationFrame(first);
    }));
    await $('[data-testid="open-graph"]').click();
    const graph = $('[data-testid="graph"]');
    await expect(graph).toHaveAttribute('data-nodes', '2000');
    // Frames per second over two seconds of layout, with the pointer moving across the dots.
    const fps = await browser.execute(
      () =>
        new Promise<number>((done) => {
          const canvas = document.querySelector('.graph-canvas');
          let start: number | undefined;
          let frames = 0;
          const frame = () => {
            // A background window can wait a long time for its first frame. Measure the
            // frames after it starts, not that unrelated scheduling delay.
            start ??= performance.now();
            frames += 1;
            const rect = canvas?.getBoundingClientRect();
            if (rect) {
              const at = { clientX: rect.left + Math.random() * rect.width, clientY: rect.top + Math.random() * rect.height };
              canvas?.dispatchEvent(new PointerEvent('pointermove', { ...at, pointerId: 1, pointerType: 'mouse', bubbles: true }));
            }
            const elapsed = performance.now() - start;
            if (elapsed < 2000) requestAnimationFrame(frame);
            else done((frames * 1000) / elapsed);
          };
          requestAnimationFrame(frame);
        }),
    );
    console.info(`2,000-note graph with pointer movement: ${fps.toFixed(1)} FPS (idle display ${idleFps.toFixed(1)} FPS)`);
    expect(fps).toBeGreaterThan(30);
    await browser.waitUntil(async () => (await graph.getAttribute('data-settled')) === 'true', {
      timeout: 30_000,
      timeoutMsg: 'the layout never settled',
    });
    await screenshot('21-graph-2000');
    await browser.execute(() => document.querySelector('.graph-canvas')?.dispatchEvent(new PointerEvent('pointerleave', { pointerId: 1 })));
    await $('[data-testid="graph-search"]').setValue('Note 0001');
    await expect(graph).toHaveAttribute('data-focus', expect.stringContaining('Note 0001.md'));
    const labels = await browser.execute(async () => {
      const canvas = document.querySelector<HTMLCanvasElement>('.graph-canvas');
      const context = canvas?.getContext('2d');
      if (!canvas || !context) throw new Error('Missing graph canvas');
      const previous = Object.getOwnPropertyDescriptor(context, 'fillText');
      const paint = context.fillText.bind(context);
      const drawn = new Map<string, { x: number; y: number }>();
      const box = canvas.getBoundingClientRect();
      try {
        context.fillText = (...args) => { drawn.set(args[0], { x: args[1] + box.left, y: args[2] + box.top }); paint(...args); };
        canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
        await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
      } finally {
        if (previous) Object.defineProperty(context, 'fillText', previous);
        else Reflect.deleteProperty(context, 'fillText');
      }
      return [...drawn];
    });
    expect(labels.map(([name]) => name)).toEqual(['Note 0001']);
    await screenshot('21-graph-2000-hub');
    // Find the labelled hub by pointing just above/below its rendered name.
    const id = await graph.getAttribute('data-focus');
    await $('[data-testid="graph-search"]').clearValue();
    await browser.execute(async (label, path) => {
      const canvas = document.querySelector<HTMLCanvasElement>('.graph-canvas')!;
      const host = canvas.closest('[data-testid="graph"]')!;
      const next = () => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
      function send(type: string, x: number, y: number, buttons = 0) {
        canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'mouse', pointerId: 1, isPrimary: true, button: 0, buttons, clientX: x, clientY: y }));
      }
      for (let offset = 3; offset < 40; offset += 2) for (const sign of [-1, 1]) {
        const x = label.x, y = label.y + sign * offset;
        send('pointermove', x, y); await next();
        if (host.getAttribute('data-focus') !== path) continue;
        send('pointerdown', x, y, 1);
        const rect = canvas.getBoundingClientRect(), endX = rect.left + 20, endY = rect.top + rect.height / 2;
        send('pointermove', endX, endY, 1); await next();
        send('pointerup', endX, endY); send('pointerleave', x, y); send('pointermove', endX, endY);
        return;
      }
      throw new Error('Could not locate the labelled graph hub.');
    }, labels[0]![1], id);
    await expect(graph).toHaveAttribute('data-focus', id!);
    await expect(graph).toBeDisplayed();
  });
});
