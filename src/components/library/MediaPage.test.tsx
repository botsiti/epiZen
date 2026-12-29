import { EditorView } from '@codemirror/view';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import { kindSpec } from '../../lib/library';
import { MediaPage } from './MediaPage';

vi.mock('../../lib/api', () => ({
  readImage: vi.fn(() => Promise.resolve(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>').buffer)),
}));

const files: VaultFile[] = [
  { path: 'Rating/kino/00. Kino 2026.md', kind: 'note' },
  { path: 'Rating/kino/Election.md', kind: 'note' },
  { path: 'Rating/kino/_attachments/election.svg', kind: 'image' },
  { path: 'Rating/books/Life 3.0.md', kind: 'note' },
];

// As the owner's vault writes them: this film says `rating` and `genre` in lower case.
const FILM = `---
Year: 1999
genre:
  - black comedy
  - drama
rating: 58
Watched: 2026-09-09
---
[[00. Kino 2026]]

![[election.svg|200]]

Jim McAllister, a well-liked high school teacher.
`;

function renderPage(
  text: string,
  path = 'Rating/kino/Election.md',
  kind: 'film' | 'book' = 'film',
  onSaveThoughts = vi.fn<(before: string, after: string) => Promise<void>>(() => Promise.resolve()),
) {
  const onSetProperty = vi.fn();
  const onOpenLink = vi.fn();
  const onEdit = vi.fn();
  render(
    <MediaPage
      spec={kindSpec(kind)}
      path={path}
      text={text}
      files={files}
      onOpenLink={onOpenLink}
      onSetProperty={onSetProperty}
      onSaveThoughts={onSaveThoughts}
      onUnsavedThoughts={vi.fn()}
      linkTargets={[]}
      onEdit={onEdit}
      onOpenLibrary={vi.fn()}
    />,
  );
  return { onSetProperty, onOpenLink, onEdit, onSaveThoughts };
}

describe('MediaPage', () => {
  it('shows the title, who made it and when, its genres, its rating and its text without the cover again', () => {
    renderPage(FILM);
    expect(screen.getByTestId('note-title')).toHaveTextContent('Election');
    expect(screen.getByTestId('media-genres')).toHaveTextContent('black comedydrama');
    expect(screen.getByTestId('rating-ring')).toHaveAttribute('data-value', '58');
    expect(screen.getByTestId('media-date')).toHaveValue('2026-09-09');
    const text = screen.getByTestId('media-text');
    expect(text).toHaveTextContent('Jim McAllister');
    expect(text.querySelector('img')).toBeNull();
    expect(text.querySelector('a[data-wikilink="00. Kino 2026"]')).not.toBeNull();
  });

  it("writes a rating or a date under the key the note already uses, and refuses one that doesn't fit", () => {
    const { onSetProperty } = renderPage(FILM);
    const rating = screen.getByTestId('rating-field');
    fireEvent.change(rating, { target: { value: '64' } });
    fireEvent.blur(rating);
    expect(onSetProperty).toHaveBeenLastCalledWith('rating', '64');

    fireEvent.change(rating, { target: { value: '640' } });
    fireEvent.blur(rating);
    expect(onSetProperty).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent('0 to 100');

    const date = screen.getByTestId('media-date');
    fireEvent.change(date, { target: { value: '2026-09-31' } });
    fireEvent.blur(date);
    expect(onSetProperty).toHaveBeenCalledTimes(1);
    fireEvent.change(date, { target: { value: '2026-09-10' } });
    fireEvent.blur(date);
    expect(onSetProperty).toHaveBeenLastCalledWith('Watched', '2026-09-10');
  });

  it('writes the kind\'s own key when the note has none yet, as "Finshed" for a book', () => {
    const { onSetProperty } = renderPage('---\nYear: 2017\nRating:\n---\n[[00. Books]]\n', 'Rating/books/Life 3.0.md', 'book');
    expect(screen.getByTestId('rating-ring')).toHaveAttribute('data-value', '');
    const date = screen.getByTestId('media-date');
    fireEvent.change(date, { target: { value: '2025-05-17' } });
    fireEvent.blur(date);
    expect(onSetProperty).toHaveBeenLastCalledWith('Finshed', '2025-05-17');
    fireEvent.change(screen.getByTestId('rating-field'), { target: { value: '88' } });
    fireEvent.blur(screen.getByTestId('rating-field'));
    expect(onSetProperty).toHaveBeenLastCalledWith('Rating', '88');
  });

  it('sets the rating from the ring with the keys, once, a moment after the last press', () => {
    vi.useFakeTimers();
    try {
      const { onSetProperty } = renderPage(FILM);
      const ring = screen.getByRole('slider', { name: 'Rating' });
      fireEvent.keyDown(ring, { key: 'ArrowUp' });
      fireEvent.keyDown(ring, { key: 'ArrowUp', shiftKey: true });
      expect(ring).toHaveAttribute('aria-valuenow', '69');
      expect(onSetProperty).not.toHaveBeenCalled();
      vi.advanceTimersByTime(800);
      expect(onSetProperty).toHaveBeenCalledTimes(1);
      expect(onSetProperty).toHaveBeenLastCalledWith('rating', '69');
    } finally {
      vi.useRealTimers();
    }
  });

  it('sets the rating by dragging round the ring, without losing the pointer between moves', () => {
    const { onSetProperty } = renderPage(FILM);
    const ring = screen.getByRole('slider', { name: 'Rating' });
    // jsdom lays nothing out: give the ring a box, centred at (100, 100).
    ring.getBoundingClientRect = () => ({ left: 50, top: 50, width: 100, height: 100, right: 150, bottom: 150, x: 50, y: 50, toJSON: () => ({}) });
    ring.setPointerCapture = () => undefined;
    fireEvent.pointerDown(ring, { clientX: 150, clientY: 100, pointerId: 1 });
    // A move reads where the ring is as it happens; the drag goes on to the bottom: 50.
    fireEvent.pointerMove(ring, { clientX: 100, clientY: 150, pointerId: 1 });
    expect(ring).toHaveAttribute('aria-valuenow', '50');
    fireEvent.pointerUp(ring, { pointerId: 1 });
    expect(onSetProperty).toHaveBeenLastCalledWith('rating', '50');
  });

  it('saves the text being written before it opens the whole note in the editor', async () => {
    let land = () => undefined as void;
    const onSaveThoughts = vi.fn(() => new Promise<void>((resolve) => (land = resolve)));
    const { onEdit } = renderPage(FILM, undefined, undefined, onSaveThoughts);
    fireEvent.click(screen.getByTestId('thoughts-write'));
    const host = screen.getByTestId('editor').querySelector<HTMLElement>('.cm-editor');
    const view = host && EditorView.findFromDOM(host);
    if (!view) throw new Error('no editor');
    act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: 'More.' }, userEvent: 'input.paste' }));
    fireEvent.click(screen.getByTestId('edit-note'));
    await waitFor(() => expect(onSaveThoughts).toHaveBeenCalledTimes(1));
    expect(onEdit).not.toHaveBeenCalled();
    land();
    await waitFor(() => expect(onEdit).toHaveBeenCalledTimes(1));
  });
});

describe('MediaPage activity logging', () => {
  it('keeps the logging popover open while choosing a past date and writes only on confirmation', async () => {
    const user = userEvent.setup();
    const onLogActivity = vi.fn().mockResolvedValue(undefined);
    render(
      <MediaPage
        spec={kindSpec('film')}
        path="Rating/kino/Election.md"
        text={FILM}
        files={files}
        onOpenLink={vi.fn()}
        onSetProperty={vi.fn()}
        onLogActivity={onLogActivity}
        onSaveThoughts={vi.fn()}
        onUnsavedThoughts={vi.fn()}
        linkTargets={[]}
        onEdit={vi.fn()}
        onOpenLibrary={vi.fn()}
      />,
    );
    await user.click(screen.getByTestId('media-relog-trigger'));
    await user.click(screen.getByTestId('media-log-past-date'));
    await user.click(screen.getByTestId('date-picker-yesterday'));
    const date = screen.getByTestId('media-log-past-date').getAttribute('value');
    expect(date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(onLogActivity).not.toHaveBeenCalled();
    await user.click(screen.getByTestId('media-log-past-submit'));
    await waitFor(() => expect(onLogActivity).toHaveBeenCalledWith({ date }));
    expect(screen.queryByTestId('media-relog-popover')).not.toBeInTheDocument();
  });

  it('renders Activity history and invokes onLogActivity for Log watched now', async () => {
    const onLogActivity = vi.fn<(input: { at?: number; date?: string }) => Promise<void>>(() => Promise.resolve());
    const withHistory = `---
Year: 1999
rating: 58
Watched: 2026-12-17
addedAt: 2026-12-17T13:02:00-05:00
---
[[00. Kino 2026]]

### Activity

- Watched [at:: 2026-12-17T19:41:02-05:00] ^log-1
`;
    render(
      <MediaPage
        spec={kindSpec('film')}
        path="Rating/kino/Election.md"
        text={withHistory}
        files={files}
        onOpenLink={vi.fn()}
        onSetProperty={vi.fn()}
        onLogActivity={onLogActivity}
        onSaveThoughts={vi.fn(() => Promise.resolve())}
        onUnsavedThoughts={vi.fn()}
        linkTargets={[]}
        onEdit={vi.fn()}
        onOpenLibrary={vi.fn()}
      />,
    );

    expect(screen.getByTestId('media-activity')).toHaveTextContent('Watched');
    expect(screen.getByTestId('media-activity')).toHaveTextContent('19:41');
    expect(screen.getByTestId('media-activity-added')).toHaveTextContent('13:02');

    expect(screen.getByTestId('media-date-summary')).toHaveTextContent('2026-12-17');
    expect(screen.getByTestId('media-relog-trigger')).toHaveTextContent('Watch again');
    fireEvent.click(screen.getByTestId('media-relog-trigger'));
    expect(screen.getByTestId('media-relog-popover')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('media-log-today'));
    await waitFor(() => expect(onLogActivity).toHaveBeenCalledTimes(1));
    expect(typeof onLogActivity.mock.calls[0]?.[0]?.at).toBe('number');
    await waitFor(() => expect(screen.queryByTestId('media-relog-popover')).toBeNull());
  });
});

describe('MediaPage inline title, creator and year editing', () => {
  const ALBUM = `---
Artist: advantage Lucy
Year: 1999
rating: 71
listened: 2026-12-17
---
[[00. Music 2026 MOC|music 2026]]
`;

  it('edits title inline without opening a Rename modal, supports Unicode, Enter/blur single commit, Esc cancel, and retains failed drafts', async () => {
    const onRenameInline = vi
      .fn<(name: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('A file with this name already exists'))
      .mockResolvedValueOnce(undefined);
    const onRenameModal = vi.fn();

    render(
      <MediaPage
        spec={kindSpec('album')}
        path="Rating/music/ファンファーレ.md"
        text={ALBUM}
        files={files}
        onOpenLink={vi.fn()}
        onSetProperty={vi.fn()}
        onRename={onRenameModal}
        onRenameInline={onRenameInline}
        onSaveThoughts={vi.fn(() => Promise.resolve())}
        onUnsavedThoughts={vi.fn()}
        linkTargets={[]}
        onEdit={vi.fn()}
        onOpenLibrary={vi.fn()}
      />,
    );

    // Clicking title activates inline editor directly (never calls modal onRename).
    fireEvent.click(screen.getByTestId('media-title'));
    expect(onRenameModal).not.toHaveBeenCalled();
    const titleInput = screen.getByTestId('media-title-input');
    expect(titleInput).toHaveValue('ファンファーレ');

    // IME composition Enter is ignored.
    fireEvent.compositionStart(titleInput);
    fireEvent.keyDown(titleInput, { key: 'Enter' });
    expect(onRenameInline).not.toHaveBeenCalled();
    fireEvent.compositionEnd(titleInput);

    // Reserved 00. overview title shows inline validation error and does not call rename.
    fireEvent.change(titleInput, { target: { value: '00. Music 2026 MOC' } });
    fireEvent.keyDown(titleInput, { key: 'Enter' });
    expect(screen.getByTestId('media-title-error')).toHaveTextContent(/reserved/i);
    expect(onRenameInline).not.toHaveBeenCalled();

    // Failed rename retains draft and shows inline error.
    fireEvent.change(titleInput, { target: { value: 'Fanfare' } });
    fireEvent.keyDown(titleInput, { key: 'Enter' });
    await waitFor(() => expect(screen.getByTestId('media-title-error')).toHaveTextContent(/already exists/i));
    expect(screen.getByTestId('media-title-input')).toHaveValue('Fanfare');
    expect(onRenameInline).toHaveBeenCalledTimes(1);

    // Retrying with blur commits once and closes.
    fireEvent.change(screen.getByTestId('media-title-input'), { target: { value: 'ファンファーレ (1999)' } });
    fireEvent.blur(screen.getByTestId('media-title-input'));
    await waitFor(() => expect(onRenameInline).toHaveBeenCalledTimes(2));
    expect(onRenameInline).toHaveBeenLastCalledWith('ファンファーレ (1999)');
    await waitFor(() => expect(screen.queryByTestId('media-title-input')).toBeNull());

    // Escape cancels without committing.
    fireEvent.click(screen.getByTestId('media-title'));
    fireEvent.change(screen.getByTestId('media-title-input'), { target: { value: 'Discard Me' } });
    fireEvent.keyDown(screen.getByTestId('media-title-input'), { key: 'Escape' });
    expect(screen.queryByTestId('media-title-input')).toBeNull();
    expect(onRenameInline).toHaveBeenCalledTimes(2);
  });

  it('edits creator and year inline with quiet placeholders, full-width Japanese digit normalization, and clearing', async () => {
    const onSetMetadata = vi.fn<(field: 'maker' | 'year', value: string, expected?: string) => Promise<void>>(() => Promise.resolve());
    const blankAlbum = `---
Artist:
Year:
rating:
---
[[00. Music 2026 MOC|music 2026]]
`;
    render(
      <MediaPage
        spec={kindSpec('album')}
        path="Rating/music/Untitled.md"
        text={blankAlbum}
        files={files}
        onOpenLink={vi.fn()}
        onSetProperty={vi.fn()}
        onSetMetadata={onSetMetadata}
        onSaveThoughts={vi.fn(() => Promise.resolve())}
        onUnsavedThoughts={vi.fn()}
        linkTargets={[]}
        onEdit={vi.fn()}
        onOpenLibrary={vi.fn()}
      />,
    );

    // Placeholders visible when maker and year are blank.
    expect(screen.getByTestId('media-maker')).toHaveTextContent('Add artist');
    expect(screen.getByTestId('media-year')).toHaveTextContent('Add year');

    // Edit artist inline.
    fireEvent.click(screen.getByTestId('media-maker'));
    fireEvent.change(screen.getByTestId('media-maker-input'), { target: { value: 'Polaris' } });
    fireEvent.keyDown(screen.getByTestId('media-maker-input'), { key: 'Enter' });
    await waitFor(() => expect(onSetMetadata).toHaveBeenCalledWith('maker', 'Polaris', ''));

    // Edit year inline with full-width Japanese digits -> normalized to ASCII 2004.
    fireEvent.click(screen.getByTestId('media-year'));
    const yearInput = screen.getByTestId('media-year-input');
    expect(yearInput).toHaveAttribute('inputmode', 'numeric');
    fireEvent.change(yearInput, { target: { value: '２００４' } });
    fireEvent.keyDown(yearInput, { key: 'Enter' });
    await waitFor(() => expect(onSetMetadata).toHaveBeenCalledWith('year', '2004', ''));

    // Invalid year shows inline error and keeps draft open.
    fireEvent.click(screen.getByTestId('media-year'));
    fireEvent.change(screen.getByTestId('media-year-input'), { target: { value: 'not-a-year' } });
    fireEvent.keyDown(screen.getByTestId('media-year-input'), { key: 'Enter' });
    expect(screen.getByTestId('media-year-error')).toHaveTextContent(/1–4 digits/);
    expect(screen.getByTestId('media-year-input')).toHaveValue('not-a-year');
  });

  it('allows clearing existing creator and year and edits podcast episode Author (show)', async () => {
    const onSetMetadata = vi.fn<(field: 'maker' | 'year', value: string, expected?: string) => Promise<void>>(() => Promise.resolve());
    const podcastText = `---
Author: Lex Fridman Podcast
Rating: 85
Year: 2024
---
[[00. Podcast 2026]]
`;
    render(
      <MediaPage
        spec={kindSpec('podcast')}
        path="Rating/podcasts/Episode.md"
        text={podcastText}
        files={files}
        onOpenLink={vi.fn()}
        onSetProperty={vi.fn()}
        onSetMetadata={onSetMetadata}
        onSaveThoughts={vi.fn(() => Promise.resolve())}
        onUnsavedThoughts={vi.fn()}
        linkTargets={[]}
        onEdit={vi.fn()}
        onOpenLibrary={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByTestId('media-maker'));
    fireEvent.change(screen.getByTestId('media-maker-input'), { target: { value: '' } });
    fireEvent.keyDown(screen.getByTestId('media-maker-input'), { key: 'Enter' });
    await waitFor(() => expect(onSetMetadata).toHaveBeenCalledWith('maker', '', 'Lex Fridman Podcast'));

    fireEvent.click(screen.getByTestId('media-year'));
    fireEvent.change(screen.getByTestId('media-year-input'), { target: { value: '' } });
    fireEvent.keyDown(screen.getByTestId('media-year-input'), { key: 'Enter' });
    await waitFor(() => expect(onSetMetadata).toHaveBeenCalledWith('year', '', '2024'));
  });
});

describe('MediaPage Activity deletion', () => {
  it('deletes explicit and legacy scalar-only rows, confirms rows with notes, and protects Added', async () => {
    const onRemoveActivity = vi.fn(() => Promise.resolve());
    const albumWithLogs = `---
Artist: advantage Lucy
Year: 1999
rating: 71
listened: 2026-12-25
addedAt: 2026-12-20T09:00:00+00:00
---
[[00. Music 2026 MOC|music 2026]]

### Activity

- Listened [at:: 2026-12-06] ^log-old
- Listened late night spin [at:: 2026-12-25T02:41:00+00:00] ^log-note
`;
    render(
      <MediaPage
        spec={kindSpec('album')}
        path="Rating/music/ファンファーレ.md"
        text={albumWithLogs}
        files={files}
        onOpenLink={vi.fn()}
        onSetProperty={vi.fn()}
        onRemoveActivity={onRemoveActivity}
        onSaveThoughts={vi.fn(() => Promise.resolve())}
        onUnsavedThoughts={vi.fn()}
        linkTargets={[]}
        onEdit={vi.fn()}
        onOpenLibrary={vi.fn()}
      />,
    );

    // Added row has NO delete control.
    const addedRow = screen.getByTestId('media-activity-added');
    expect(addedRow.querySelector('[data-testid="media-activity-delete"]')).toBeNull();

    const deletes = screen.getAllByTestId('media-activity-delete');
    expect(deletes).toHaveLength(2);

    // First rendered row (newest) has a note -> asks for inline confirmation.
    fireEvent.click(deletes[0]!);
    expect(onRemoveActivity).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('media-activity-confirm-delete'));
    await waitFor(() => expect(onRemoveActivity).toHaveBeenCalledTimes(1));
    expect(onRemoveActivity).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'log', blockId: 'log-note' }));

    // Plain log without a note removes directly on click.
    fireEvent.click(screen.getAllByTestId('media-activity-delete')[1]!);
    await waitFor(() => expect(onRemoveActivity).toHaveBeenCalledTimes(2));
    expect(onRemoveActivity).toHaveBeenLastCalledWith(expect.objectContaining({ source: 'log', blockId: 'log-old' }));
  });

  it('surfaces a legacy scalar-only date row in Activity and allows removing it', async () => {
    const onRemoveActivity = vi.fn(() => Promise.resolve());
    const legacyFilm = `---
Director: Alexander Payne
Year: 1999
Watched: 2026-12-17
rating: 58
---
[[00. Kino 2026]]
`;
    render(
      <MediaPage
        spec={kindSpec('film')}
        path="Rating/kino/Election.md"
        text={legacyFilm}
        files={files}
        onOpenLink={vi.fn()}
        onSetProperty={vi.fn()}
        onRemoveActivity={onRemoveActivity}
        onSaveThoughts={vi.fn(() => Promise.resolve())}
        onUnsavedThoughts={vi.fn()}
        linkTargets={[]}
        onEdit={vi.fn()}
        onOpenLibrary={vi.fn()}
      />,
    );

    const row = screen.getByTestId('media-activity-row');
    expect(row).toHaveAttribute('data-source', 'scalar');
    expect(row).toHaveTextContent('Watched');
    expect(row).toHaveTextContent('2026-12-17');

    fireEvent.click(screen.getByTestId('media-activity-delete'));
    await waitFor(() => expect(onRemoveActivity).toHaveBeenCalledWith({ source: 'scalar', verb: 'Watched', date: '2026-12-17' }));
  });
});

describe('MediaPage compact relogging popover', () => {
  it('shows Log listen when unset, Listen again when set, supports past date logging, Escape/outside close, and inline errors', async () => {
    const onLogActivity = vi
      .fn<(input: { at?: number; date?: string }) => Promise<void>>()
      .mockRejectedValueOnce(new Error('Disk conflict'))
      .mockResolvedValueOnce(undefined);

    const unsetAlbum = `---
Artist: Polaris
Year: 2004
listened:
rating: 88
---
[[00. Music 2026 MOC|music 2026]]
`;
    const { rerender } = render(
      <MediaPage
        spec={kindSpec('album')}
        path="Rating/music/Family.md"
        text={unsetAlbum}
        files={files}
        onOpenLink={vi.fn()}
        onSetProperty={vi.fn()}
        onLogActivity={onLogActivity}
        onSaveThoughts={vi.fn(() => Promise.resolve())}
        onUnsavedThoughts={vi.fn()}
        linkTargets={[]}
        onEdit={vi.fn()}
        onOpenLibrary={vi.fn()}
      />,
    );

    expect(screen.getByTestId('media-date-summary')).toHaveTextContent('Not yet');
    expect(screen.getByTestId('media-relog-trigger')).toHaveTextContent('Log listen');

    // Open popover, enter invalid date -> shows inline error inside popover without calling onLogActivity.
    fireEvent.click(screen.getByTestId('media-relog-trigger'));
    const dateInput = screen.getByTestId('media-log-past-date');
    fireEvent.change(dateInput, { target: { value: '2026-02-30' } });
    fireEvent.click(screen.getByTestId('media-log-past-submit'));
    expect(screen.getByTestId('media-log-error')).toHaveTextContent(/valid date/i);
    expect(onLogActivity).not.toHaveBeenCalled();

    // Enter valid past date -> first write fails -> popover stays open with inline error.
    fireEvent.change(dateInput, { target: { value: '2026-10-05' } });
    fireEvent.click(screen.getByTestId('media-log-past-submit'));
    await waitFor(() => expect(screen.getByTestId('media-log-error')).toHaveTextContent('Disk conflict'));
    expect(screen.getByTestId('media-relog-popover')).toBeInTheDocument();

    // Retry succeeds -> commits civil date only (no `at`) and closes popover.
    fireEvent.click(screen.getByTestId('media-log-past-submit'));
    await waitFor(() => expect(onLogActivity).toHaveBeenCalledTimes(2));
    expect(onLogActivity).toHaveBeenLastCalledWith({ date: '2026-10-05' });
    await waitFor(() => expect(screen.queryByTestId('media-relog-popover')).toBeNull());

    // Escape closes popover when open.
    fireEvent.click(screen.getByTestId('media-relog-trigger'));
    expect(screen.getByTestId('media-relog-popover')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('media-relog-popover')).toBeNull();

    // Outside click closes popover when open.
    fireEvent.click(screen.getByTestId('media-relog-trigger'));
    expect(screen.getByTestId('media-relog-popover')).toBeInTheDocument();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('media-relog-popover')).toBeNull();

    // Book keeps Started separate and uses Read again when Finished date exists.
    const bookText = `---
Author: Susanna Clarke
Year: 2020
Rating: 92
Finshed: 2026-11-10
Started: 2026-11-01
---
[[00. Books]]
`;
    rerender(
      <MediaPage
        spec={kindSpec('book')}
        path="Rating/books/Piranesi.md"
        text={bookText}
        files={files}
        onOpenLink={vi.fn()}
        onSetProperty={vi.fn()}
        onLogActivity={onLogActivity}
        onSaveThoughts={vi.fn(() => Promise.resolve())}
        onUnsavedThoughts={vi.fn()}
        linkTargets={[]}
        onEdit={vi.fn()}
        onOpenLibrary={vi.fn()}
      />,
    );
    expect(screen.getByTestId('media-date-summary')).toHaveTextContent('2026-11-10');
    expect(screen.getByTestId('media-relog-trigger')).toHaveTextContent('Read again');
    expect(screen.getByTestId('media-started')).toHaveValue('2026-11-01');
  });
});

describe('MediaPage incoming jumps and connections affordance', () => {
  it('reveals a Thoughts heading jump in place without leaving the media page', async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const onEdit = vi.fn();
    const onOpenConnections = vi.fn();
    const noteWithHeading = FILM + '\n## Casting Notes\nGreat ensemble.\n';
    render(
      <MediaPage
        spec={kindSpec('film')}
        path="Rating/kino/Election.md"
        text={noteWithHeading}
        files={files}
        scrollToHeading={{ heading: 'Casting Notes', token: 1 }}
        onOpenLink={vi.fn()}
        onOpenConnections={onOpenConnections}
        onSetProperty={vi.fn()}
        onSaveThoughts={vi.fn(() => Promise.resolve())}
        onUnsavedThoughts={vi.fn()}
        linkTargets={[]}
        onEdit={onEdit}
        onOpenLibrary={vi.fn()}
      />,
    );
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    expect(onEdit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('media-open-connections'));
    expect(onOpenConnections).toHaveBeenCalledTimes(1);
  });

  it('flushes Thoughts before switching to full Markdown on a hidden Activity heading jump, and never discards a failed draft', async () => {
    const noteWithActivity = FILM + '\n### Activity\n- 2026-09-09 Watched\n';
    const onEditClean = vi.fn();
    const { rerender } = render(
      <MediaPage
        spec={kindSpec('film')}
        path="Rating/kino/Election.md"
        text={noteWithActivity}
        files={files}
        onOpenLink={vi.fn()}
        onSetProperty={vi.fn()}
        onSaveThoughts={vi.fn(() => Promise.resolve())}
        onUnsavedThoughts={vi.fn()}
        linkTargets={[]}
        onEdit={onEditClean}
        onOpenLibrary={vi.fn()}
      />,
    );
    rerender(
      <MediaPage
        spec={kindSpec('film')}
        path="Rating/kino/Election.md"
        text={noteWithActivity}
        files={files}
        scrollToHeading={{ heading: 'Activity', token: 7 }}
        onOpenLink={vi.fn()}
        onSetProperty={vi.fn()}
        onSaveThoughts={vi.fn(() => Promise.resolve())}
        onUnsavedThoughts={vi.fn()}
        linkTargets={[]}
        onEdit={onEditClean}
        onOpenLibrary={vi.fn()}
      />,
    );
    await waitFor(() => expect(onEditClean).toHaveBeenCalledTimes(1));

    // When Thoughts has an unsaved edit whose save fails, switching must be aborted so the draft is never discarded.
    const onEditDirty = vi.fn();
    const failingSave = vi.fn(() => Promise.reject(new Error('disk conflict')));
    const dirtyRender = render(
      <MediaPage
        spec={kindSpec('film')}
        path="Rating/kino/Election.md"
        text={noteWithActivity}
        files={files}
        onOpenLink={vi.fn()}
        onSetProperty={vi.fn()}
        onSaveThoughts={failingSave}
        onUnsavedThoughts={vi.fn()}
        linkTargets={[]}
        onEdit={onEditDirty}
        onOpenLibrary={vi.fn()}
      />,
    );
    fireEvent.click(dirtyRender.getAllByTestId('thoughts-write').at(-1)!);
    const editors = dirtyRender.container.querySelectorAll<HTMLElement>('.cm-editor');
    const view = EditorView.findFromDOM(editors[editors.length - 1]!)!;
    act(() => view.dispatch({ changes: { from: view.state.doc.length, insert: ' unsaved thought' }, userEvent: 'input' }));

    dirtyRender.rerender(
      <MediaPage
        spec={kindSpec('film')}
        path="Rating/kino/Election.md"
        text={noteWithActivity}
        files={files}
        scrollToHeading={{ heading: 'Activity', token: 8 }}
        onOpenLink={vi.fn()}
        onSetProperty={vi.fn()}
        onSaveThoughts={failingSave}
        onUnsavedThoughts={vi.fn()}
        linkTargets={[]}
        onEdit={onEditDirty}
        onOpenLibrary={vi.fn()}
      />,
    );
    await waitFor(() => expect(failingSave).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(onEditDirty).not.toHaveBeenCalled();
  });
});
