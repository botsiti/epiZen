import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { PendingClipRequest, VaultFile } from '../../lib/api';
import { ClipReviewDialog } from './ClipReviewDialog';

const FILES: VaultFile[] = [
  { path: 'Clippings/Calm Tools.md', kind: 'note' },
  { path: 'Rating/books/Dune.md', kind: 'note' },
];

const INLINE_NOTE: PendingClipRequest = {
  version: 1,
  id: 'clip-1',
  createdAtMs: 1000,
  kind: 'note',
  folder: 'Clippings',
  title: 'Calm Tools',
  source: 'inline',
  content: '# Calm Tools\n\nBody text.\n',
  url: 'https://www.example.org/calm-tools',
  open: true,
};

const CLIPBOARD_BOOK: PendingClipRequest = {
  version: 1,
  id: 'clip-2',
  createdAtMs: 2000,
  kind: 'library',
  media: 'book',
  title: 'Dune',
  source: 'clipboard',
  url: 'https://example.org/books/dune',
  open: true,
};

describe('ClipReviewDialog', () => {
  it('shows collision deduplication preview and submits on Cmd+Enter', async () => {
    const onSave = vi.fn(() => Promise.resolve());
    const onDiscard = vi.fn();

    render(
      <ClipReviewDialog
        clip={INLINE_NOTE}
        vaultName="Demo"
        files={FILES}
        onReadClipboard={() => Promise.resolve(undefined)}
        onSave={onSave}
        onDiscard={onDiscard}
      />,
    );

    expect(screen.getByTestId('clip-review-kind')).toHaveTextContent('Note');
    expect(screen.getByTestId('clip-review-host')).toHaveTextContent('example.org');
    expect(screen.getByTestId('clip-review-destination')).toHaveTextContent('Clippings/Calm Tools (2).md');
    expect(screen.getByTestId('clip-review-dedup')).toBeInTheDocument();

    fireEvent.keyDown(screen.getByTestId('clip-review-dialog'), { key: 'Enter', metaKey: true });

    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(onSave).toHaveBeenCalledWith({
      title: 'Calm Tools',
      folder: 'Clippings',
      content: '# Calm Tools\n\nBody text.\n',
    });
  });

  it('focuses Discard on mount so stray Enter/Space never saves and requires explicit Paste from clipboard', async () => {
    const user = userEvent.setup();
    const onReadClipboard = vi.fn<() => Promise<string | undefined>>()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce('---\nAuthor: Frank Herbert\n---\n\n# Dune\n');
    const onSave = vi.fn(() => Promise.resolve());
    const onDiscard = vi.fn();

    render(
      <ClipReviewDialog
        clip={CLIPBOARD_BOOK}
        vaultName="Demo"
        files={FILES}
        onReadClipboard={onReadClipboard}
        onSave={onSave}
        onDiscard={onDiscard}
      />,
    );

    expect(screen.getByTestId('clip-review-kind')).toHaveTextContent('Library · Books');
    expect(screen.getByTestId('clip-review-folder')).toHaveValue('Rating/books');
    expect(screen.getByTestId('clip-review-folder')).toHaveAttribute('readonly');

    // Initial focus lands on Discard (never on Save note) and clipboard is NOT read automatically.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('clip-review-discard')));
    expect(onReadClipboard).not.toHaveBeenCalled();
    expect(screen.getByTestId('clip-review-clipboard-prompt')).toBeInTheDocument();
    expect(screen.getByTestId('clip-review-save')).toBeDisabled();

    // First explicit click reads empty clipboard.
    await user.click(screen.getByTestId('clip-review-reload-clipboard'));
    await waitFor(() => expect(screen.getByTestId('clip-review-clipboard-empty')).toBeInTheDocument());
    expect(screen.getByTestId('clip-review-save')).toBeDisabled();

    // Second click loads clipboard content and enables Save.
    await user.click(screen.getByTestId('clip-review-reload-clipboard'));

    await waitFor(() =>
      expect(screen.getByTestId('clip-review-content')).toHaveValue('---\nAuthor: Frank Herbert\n---\n\n# Dune\n'),
    );
    expect(screen.getByTestId('clip-review-destination')).toHaveTextContent('Rating/books/Dune (2).md');
    expect(screen.getByTestId('clip-review-save')).toBeEnabled();

    await user.click(screen.getByTestId('clip-review-save'));
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
  });

  it('does not save when pressing Enter or Space immediately on mount of an inline clip', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(() => Promise.resolve());
    const onDiscard = vi.fn();

    render(
      <ClipReviewDialog
        clip={INLINE_NOTE}
        vaultName="Demo"
        files={FILES}
        onReadClipboard={() => Promise.resolve(undefined)}
        onSave={onSave}
        onDiscard={onDiscard}
      />,
    );

    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('clip-review-discard')));
    await user.keyboard('{Enter}');
    expect(onSave).not.toHaveBeenCalled();
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it('discards on Escape without saving and blocks invalid note folder edits', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(() => Promise.resolve());
    const onDiscard = vi.fn();

    render(
      <ClipReviewDialog
        clip={INLINE_NOTE}
        files={[]}
        onReadClipboard={() => Promise.resolve(undefined)}
        onSave={onSave}
        onDiscard={onDiscard}
      />,
    );

    const folderInput = screen.getByTestId('clip-review-folder');
    await user.clear(folderInput);
    await user.type(folderInput, '../escape');
    expect(screen.getByTestId('clip-review-error')).toBeInTheDocument();
    expect(screen.getByTestId('clip-review-save')).toBeDisabled();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onDiscard).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });
});
