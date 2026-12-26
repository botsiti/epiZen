import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VaultImage } from './VaultImage';
import { buildVaultMediaUrl, setVaultImageProtocolMode, setVaultImageScope } from './useVaultImage';

vi.mock('../lib/api', () => ({
  readImage: vi.fn(),
}));

afterEach(() => {
  setVaultImageProtocolMode('auto');
  setVaultImageScope(undefined);
});

describe('VaultImage epizen-media:// protocol integration', () => {
  it('encodes vault paths, thumbnail widths and vault scope versions into epizen-media:// URLs', () => {
    setVaultImageProtocolMode('protocol');
    setVaultImageScope('/vault-alpha');
    const firstUrl = buildVaultMediaUrl('Rating/kino/_attachments/My Cover #1.jpg', 384);
    expect(firstUrl).toMatch(/^epizen-media:\/\/localhost\/Rating\/kino\/_attachments\/My%20Cover%20%231\.jpg\?w=384&v=\d+$/);

    // Switching vaults bumps the cache-busting scope token so WebKit never serves stale cross-vault assets.
    setVaultImageScope('/vault-beta');
    const secondUrl = buildVaultMediaUrl('Rating/kino/_attachments/My Cover #1.jpg', 384);
    expect(secondUrl).not.toBe(firstUrl);

    // Passing modified appends &m=<modified> so overwriting an image at the same path busts immutable caches.
    const stampedUrl = buildVaultMediaUrl('Rating/kino/_attachments/My Cover #1.jpg', 112, undefined, 1735224000123);
    expect(stampedUrl).toMatch(/\?w=112&v=\d+&m=1735224000123$/);
  });

  it('uses [data-scroll-root] as the IntersectionObserver root when mounted inside Navigator panes', () => {
    setVaultImageProtocolMode('protocol');
    setVaultImageScope('/vault-alpha');
    const observedRoots: (Element | Document | null | undefined)[] = [];
    const OriginalIO = globalThis.IntersectionObserver;
    class StubIO {
      constructor(_cb: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        observedRoots.push(options?.root);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() { return []; }
      readonly root = null;
      readonly rootMargin = '';
      readonly thresholds = [];
    }
    globalThis.IntersectionObserver = StubIO as unknown as typeof IntersectionObserver;
    try {
      const { container } = render(
        <div data-scroll-root="true" data-testid="nav-scroll">
          <VaultImage path="covers/film.jpg" alt="Film cover" thumbWidth={112} modified={1700000000000} lazy />
        </div>,
      );
      expect(observedRoots.at(-1)).toBe(container.querySelector('[data-scroll-root]'));
    } finally {
      globalThis.IntersectionObserver = OriginalIO;
    }
  });

  it('renders decoding="async", loading="lazy"|"eager", and falls back cleanly on image load error', () => {
    setVaultImageProtocolMode('protocol');
    setVaultImageScope('/vault-alpha');

    const { rerender } = render(<VaultImage path="covers/film.jpg" alt="Film cover" thumbWidth={384} lazy />);
    const img = screen.getByTestId('vault-image');
    expect(img).toHaveAttribute('decoding', 'async');
    expect(img).toHaveAttribute('loading', 'lazy');
    expect(img.getAttribute('src')).toMatch(/^epizen-media:\/\/localhost\/covers\/film\.jpg\?w=384&v=\d+$/);

    rerender(<VaultImage path="covers/film.jpg" alt="Film cover" thumbWidth={128} lazy={false} />);
    const eager = screen.getByTestId('vault-image');
    expect(eager).toHaveAttribute('loading', 'eager');
    expect(eager.getAttribute('src')).toMatch(/^epizen-media:\/\/localhost\/covers\/film\.jpg\?w=128&v=\d+$/);

    fireEvent.error(eager);
    expect(screen.getByText('Film cover')).toHaveClass('embed-missing');
  });
});
