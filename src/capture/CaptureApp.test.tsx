import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CaptureApp } from './CaptureApp';

const mocks = vi.hoisted(() => ({
  quickEntryState: vi.fn(),
  captureListPending: vi.fn(),
  captureAckPending: vi.fn(),
  quickEntrySubmit: vi.fn(),
  hideQuickEntry: vi.fn(),
  captureDiscardBatch: vi.fn(),
  capturePickFiles: vi.fn(),
  captureStageFile: vi.fn(),
}));

vi.mock('../lib/api', () => ({
  quickEntryState: mocks.quickEntryState,
  captureListPending: mocks.captureListPending,
  captureAckPending: mocks.captureAckPending,
  quickEntrySubmit: mocks.quickEntrySubmit,
  hideQuickEntry: mocks.hideQuickEntry,
  captureDiscardBatch: mocks.captureDiscardBatch,
  capturePickFiles: mocks.capturePickFiles,
  captureStageFile: mocks.captureStageFile,
  onQuickEntryState: vi.fn(() => Promise.resolve(() => undefined)),
  onQuickEntryShown: vi.fn(() => Promise.resolve(() => undefined)),
  onQuickEntryFiles: vi.fn(() => Promise.resolve(() => undefined)),
  onCapturePending: vi.fn(() => Promise.resolve(() => undefined)),
}));

describe('CaptureApp floating Quick Entry window', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.quickEntryState.mockResolvedValue({
      vaultName: 'Personal',
      vaultRoot: '/tmp/vault',
      vaultTags: ['research'],
      files: [{ path: 'People/Alex.md', kind: 'note' }],
      todayIso: '2026-12-17',
    });
    mocks.captureListPending.mockResolvedValue([]);
    mocks.captureAckPending.mockResolvedValue(undefined);
    mocks.quickEntrySubmit.mockResolvedValue(undefined);
    mocks.hideQuickEntry.mockResolvedValue(undefined);
  });

  it('loads pending Services/deep-link batches for explicit review before submitting', async () => {
    const user = userEvent.setup();
    mocks.captureListPending.mockResolvedValue([
      {
        version: 1,
        id: 'url-123',
        source: 'deep-link',
        createdAtMs: 1000,
        text: 'Worth checking later',
        url: 'https://example.org/maps',
        urlTitle: 'Urban sound maps',
        files: [],
      },
    ]);

    render(<CaptureApp />);

    await waitFor(() => expect(screen.getByTestId('capture-source-badge')).toHaveTextContent('Review link'));
    expect(screen.getByTestId('quick-entry-text')).toHaveValue('Worth checking later');
    expect(screen.getByTestId('quick-entry-url')).toHaveValue('https://example.org/maps');
    expect(screen.getByTestId('quick-entry-url-title')).toHaveValue('Urban sound maps');
    expect(mocks.quickEntrySubmit).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('quick-entry-save'));

    await waitFor(() => expect(mocks.quickEntrySubmit).toHaveBeenCalledTimes(1));
    expect(mocks.captureAckPending).toHaveBeenCalledWith('url-123');
    expect(mocks.hideQuickEntry).toHaveBeenCalledWith(true);
  });

  it('hides and restores previous app on Escape while retaining typed draft', async () => {
    const user = userEvent.setup();
    render(<CaptureApp />);

    const textarea = await screen.findByTestId('quick-entry-text');
    await user.type(textarea, 'Unfinished note');
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(mocks.hideQuickEntry).toHaveBeenCalledWith(true);
    expect(textarea).toHaveValue('Unfinished note');
  });
});
