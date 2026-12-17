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
