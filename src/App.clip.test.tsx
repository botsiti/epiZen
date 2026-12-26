import { emit } from '@tauri-apps/api/event';
import { clearMocks, mockIPC } from '@tauri-apps/api/mocks';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import type { CommitClipRequest, PendingClipRequest, Settings } from './lib/api';
import { LIBRARY_MEDIA_FOLDER, resolveUniqueClipPath, sanitizeClipTitle } from './lib/clip';

const ROOT = '/fixture/clip-vault';

function mountClipWorkspace(options?: {
  initialNotes?: [string, string][];
  pendingClips?: PendingClipRequest[];
  clipboardText?: string | null;
}) {
  const notes = new Map<string, string>([
    ['Clippings/Calm Tools.md', '# Calm Tools\nOriginal note.\n'],
    ...(options?.initialNotes ?? []),
  ]);
  const acked: string[] = [];
  const committed: CommitClipRequest[] = [];
  const pending = [...(options?.pendingClips ?? [])];
  const settings: Settings = {
    leftSidebarOpen: false,
    vaults: {
      [ROOT]: {
        complete: true,
        plugins: { library: true, periodic: false, habits: false, cbt: false, timer: false, calendar: false },
      },
    },
  };

  mockIPC((command, args) => {
    const payload = args as Record<string, unknown>;
    switch (command) {
      case 'vault_status':
        return { state: 'open', root: ROOT, name: 'Clip Demo' };
      case 'read_vault_snapshot':
        return {
          files: [...notes.keys()].map((path) => ({ path, kind: 'note' })),
          folders: ['Clippings', 'Rating', 'Rating/books'],
          notes: [...notes].map(([path, text]) => ({ path, text })),
        };
      case 'read_notes_batch':
        return [...notes].map(([path, text]) => ({ path, text }));
      case 'list_files':
        return [...notes.keys()].map((path) => ({ path, kind: 'note' }));
      case 'read_all_notes':
        return [...notes].map(([path, text]) => ({ path, text }));
      case 'list_folders':
        return ['Clippings', 'Rating', 'Rating/books'];
      case 'list_wallpapers':
        return [];
      case 'get_settings':
        return structuredClone(settings);
      case 'update_settings':
        return structuredClone(Object.assign(settings, payload.patch as Settings));
      case 'read_note':
        return notes.get(payload.path as string);
      case 'capture_list_pending':
        return [];
      case 'quick_entry_publish':
      case 'tray_publish':
        return;
      case 'clip_list_pending':
        return pending;
      case 'clip_ack_pending':
        acked.push(payload.clipId as string);
        return;
      case 'clip_read_clipboard':
        return options?.clipboardText ?? null;
      case 'clip_commit_note': {
        const req = payload.request as CommitClipRequest;
        committed.push(req);
        const folder = req.kind === 'library' && req.media
          ? LIBRARY_MEDIA_FOLDER[req.media]
          : (req.folder ?? '');
        const stem = sanitizeClipTitle(req.title);
        if (!stem.ok) throw new Error(stem.error);
        const target = resolveUniqueClipPath(folder, stem.stem, new Set(notes.keys()));
        if (!target) throw new Error('Collision limit');
        const normalized = req.content.endsWith('\n') ? req.content : `${req.content}\n`;
        notes.set(target.path, normalized);
        return {
          path: target.path,
          content: normalized,
          size: new TextEncoder().encode(normalized).length,
        };
      }
    }
  }, { shouldMockEvents: true });

  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.scrollTo = vi.fn();
  const user = userEvent.setup();
  render(<App />);
  return { notes, acked, committed, user };
}

afterEach(async () => {
  await act(async () => { cleanup(); await Promise.resolve(); });
  clearMocks();
});

describe('App epizen://clip integration', () => {
  it('reviews an inline Note clip, deduplicates without overwriting, opens it, and shows a toast', async () => {
    const { notes, acked, committed, user } = mountClipWorkspace();

    await waitFor(() => expect(screen.getByText('Clip Demo')).toBeInTheDocument());

    await act(async () => {
      await emit('epizen://clip-pending', {
        version: 1,
        id: 'clip-note-1',
        createdAtMs: 1000,
        kind: 'note',
        folder: 'Clippings',
        title: 'Calm Tools',
        source: 'inline',
        content: '# Calm Tools\nFresh clipped body.\n',
        url: 'https://example.org/calm',
        open: true,
      } satisfies PendingClipRequest);
    });

    // Zero silent writes before explicit confirmation
    await waitFor(() => expect(screen.getByTestId('clip-review-dialog')).toBeInTheDocument());
    expect(committed).toHaveLength(0);
    expect(screen.getByTestId('clip-review-destination')).toHaveTextContent('Clippings/Calm Tools (2).md');

    await user.click(screen.getByTestId('clip-review-save'));

    await waitFor(() => expect(screen.queryByTestId('clip-review-dialog')).not.toBeInTheDocument());
    expect(acked).toEqual(['clip-note-1']);
    expect(notes.get('Clippings/Calm Tools.md')).toBe('# Calm Tools\nOriginal note.\n');
    expect(notes.get('Clippings/Calm Tools (2).md')).toBe('# Calm Tools\nFresh clipped body.\n');
    expect(screen.getByTestId('capture-toast')).toHaveTextContent('Saved clip to Clippings/Calm Tools (2).md');
    await waitFor(() => expect(screen.getByText(/Fresh clipped body\./)).toBeInTheDocument());
  });

  it('loads clipboard content for a Library clip, updates live Library index, and links to Library', async () => {
    const bookMarkdown = [
      '---',
      'Author: Frank Herbert',
      'Year: 1965',
      'Genre_book: Science Fiction',
      'Rating: 9',
      '---',
      '',
      '[[00. Books]]',
      '',
      'A classic desert saga.',
    ].join('\n');

    const { notes, acked, user } = mountClipWorkspace({
      clipboardText: bookMarkdown,
    });

    await waitFor(() => expect(screen.getByText('Clip Demo')).toBeInTheDocument());

    await act(async () => {
      await emit('epizen://clip-pending', {
        version: 1,
        id: 'clip-book-1',
        createdAtMs: 2000,
        kind: 'library',
        media: 'book',
        title: 'Dune',
        source: 'clipboard',
        url: 'https://example.org/books/dune',
        open: true,
      } satisfies PendingClipRequest);
    });

    await waitFor(() => expect(screen.getByTestId('clip-review-clipboard-prompt')).toBeInTheDocument());
    expect(screen.getByTestId('clip-review-content')).toHaveValue('');
    await user.click(screen.getByTestId('clip-review-reload-clipboard'));
    await waitFor(() => expect(screen.getByTestId('clip-review-content')).toHaveValue(bookMarkdown));
    expect(screen.getByTestId('clip-review-destination')).toHaveTextContent('Rating/books/Dune.md');

    await user.click(screen.getByTestId('clip-review-save'));

    await waitFor(() => expect(screen.queryByTestId('clip-review-dialog')).not.toBeInTheDocument());
    expect(acked).toEqual(['clip-book-1']);
    expect(notes.has('Rating/books/Dune.md')).toBe(true);
    expect(screen.getByTestId('capture-toast')).toHaveTextContent('Saved to Library · Books');

    // Clicking "Open Library" shows the newly created book immediately via live VaultIndex update
    await user.click(screen.getByTestId('capture-toast-open'));
    await waitFor(() => expect(screen.getByTestId('library')).toHaveAttribute('data-tab', 'book'));
    expect(screen.getByTestId('library-card')).toHaveTextContent('Dune');
    expect(screen.getByText(/Frank Herbert/)).toBeInTheDocument();
  });

  it('drains cold-start pending clips and writes nothing when discarded', async () => {
    const { notes, acked, committed, user } = mountClipWorkspace({
      pendingClips: [
        {
          version: 1,
          id: 'clip-cold-1',
          createdAtMs: 500,
          kind: 'note',
          folder: 'Clippings',
          title: 'Untrusted Link',
          source: 'inline',
          content: 'Should not be saved.\n',
          open: false,
        },
      ],
    });

    await waitFor(() => expect(screen.getByTestId('clip-review-dialog')).toBeInTheDocument());
    await user.click(screen.getByTestId('clip-review-discard'));

    await waitFor(() => expect(screen.queryByTestId('clip-review-dialog')).not.toBeInTheDocument());
    expect(acked).toEqual(['clip-cold-1']);
    expect(committed).toHaveLength(0);
    expect(notes.has('Clippings/Untrusted Link.md')).toBe(false);
  });

  it('keeps the current view when open=false and opens the note from the toast action', async () => {
    const { notes, acked, user } = mountClipWorkspace();

    await waitFor(() => expect(screen.getByText('Clip Demo')).toBeInTheDocument());

    await act(async () => {
      await emit('epizen://clip-pending', {
        version: 1,
        id: 'clip-bg-1',
        createdAtMs: 3000,
        kind: 'note',
        folder: 'Clippings',
        title: 'Quiet Read',
        source: 'inline',
        content: '# Quiet Read\nSaved quietly.\n',
        open: false,
      } satisfies PendingClipRequest);
    });

    await waitFor(() => expect(screen.getByTestId('clip-review-dialog')).toBeInTheDocument());
    await user.click(screen.getByTestId('clip-review-save'));

    await waitFor(() => expect(screen.queryByTestId('clip-review-dialog')).not.toBeInTheDocument());
    expect(acked).toEqual(['clip-bg-1']);
    expect(notes.has('Clippings/Quiet Read.md')).toBe(true);
    expect(screen.queryByText(/Saved quietly\./)).not.toBeInTheDocument();

    await user.click(screen.getByTestId('capture-toast-open'));
    await waitFor(() => expect(screen.getByText(/Saved quietly\./)).toBeInTheDocument());
  });
});
