import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useMemo, useState } from 'react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import { editCaptureInNote, removeCaptureFromNote, restoreCaptureInNote, type CaptureRef, type RemovedCapture } from '../../lib/captureEdits';
import { projectDailyActivity, type ActivityItem, type DailyActivityProjection } from '../../lib/dailyActivity';
import { day } from '../../lib/dates';
import { DailyActivitySection } from './DailyActivity';

const api = vi.hoisted(() => ({ openExternalUrl: vi.fn(() => Promise.resolve()) }));
vi.mock('../../lib/api', () => ({
  readImage: vi.fn(() => Promise.resolve(new ArrayBuffer(0))),
  revealFile: vi.fn(() => Promise.resolve()),
  openExternalUrl: api.openExternalUrl,
}));

beforeAll(() => {
  document.documentElement.dataset.motion = 'off';
});

const DATE = day(2026, 11, 19);
const DAY_PATH = 'Calendar/19.12.2026.md';
const at = (clock: string) => `[captured:: 2026-12-19T${clock}:00+00:00]`;
const PHOTO = `- 08:12 ![[_attachments/harbour.jpg]] · ![[_attachments/ferry.jpg]] ${at('08:12')} ^cap-photo`;
const VIDEO = `- 09:30 [Designing calm software](https://www.youtube.com/watch?v=dQw4w9WgXcQ) ${at('09:30')} ^cap-video`;
const VIDEO_META = '  [channel:: Studio Talks] [thumb:: _attachments/thumbs/yt-dQw4w9WgXcQ.jpg]';
const CLIP = `- 10:00 [A calmer web](https://example.com/calm) ${at('10:00')} ^cap-clip`;
const WORDS = `- 11:00 call the plumber ${at('11:00')} ^cap-words`;
const dayOf = (captures: string[]) => ['---', 'done: 0', '---', '', '### Captures', ...captures, '', '### stream of consciousness', 'Quiet.', ''].join('\n');
const FILES: VaultFile[] = [
  { path: DAY_PATH, kind: 'note' },
  { path: '_attachments/harbour.jpg', kind: 'image' },
  { path: '_attachments/ferry.jpg', kind: 'image' },
  { path: '_attachments/thumbs/yt-dQw4w9WgXcQ.jpg', kind: 'image' },
];

function Harness({ initial, onText, onOpenNote = vi.fn() }: { initial: string; onText?: (text: string) => void; onOpenNote?: (path: string) => void }) {
  const [text, setText] = useState(initial);
  const projection = useMemo(() => projectDailyActivity({ date: DATE, dayPath: DAY_PATH, dayText: text, files: FILES, texts: new Map(), libraryEnabled: false, timeZone: 'UTC' }), [text]);
  const write = (change: (current: string) => string) => {
    try {
      const next = change(text);
      setText(next);
      onText?.(next);
      return Promise.resolve(undefined);
    } catch (err) {
      return Promise.resolve(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <DailyActivitySection
      projection={projection}
      vaultRoot="/vault"
      onOpenNote={onOpenNote}
      onAddCapture={vi.fn()}
      onEditCapture={(ref: CaptureRef, edit) => write((current) => editCaptureInNote(current, ref, edit))}
      onDeleteCapture={(ref: CaptureRef, onRemoved?: (removed: RemovedCapture) => void) => write((current) => {
        const result = removeCaptureFromNote(current, ref);
        onRemoved?.(result.removed);
        return result.text;
      })}
      onRestoreCapture={(removed) => write((current) => restoreCaptureInNote(current, removed))}
    />
  );
}

const cards = () => screen.queryAllByTestId('activity-shelf-card');
const ledgerTitles = () => screen.queryAllByTestId('activity-row').map((row) => within(row).getAllByRole('button')[0]!.textContent);

describe('Activity visual shelf', () => {
  it('puts photos and videos on the shelf above the ledger, with the day summary and pills', () => {
    render(<Harness initial={dayOf([PHOTO, VIDEO, VIDEO_META, CLIP, WORDS])} />);
    expect(screen.getByTestId('activity-summary')).toHaveTextContent('A day of 2 photos, a video, a saved link and a thought.');
    const pills = screen.getByTestId('activity-filter-pills');
    expect(within(pills).getAllByRole('button').map((pill) => pill.textContent)).toEqual(['All4', 'Photos1', 'Videos1', 'Clips1', 'Notes1']);

    expect(cards().map((card) => card.dataset.kind)).toEqual(['video', 'photo']);
    const video = cards()[0]!;
    expect(within(video).getByText('Designing calm software')).toBeInTheDocument();
    expect(within(video).getByText('Studio Talks · 09:30')).toBeInTheDocument();
    // A 16:9 card on the 150px baseline.
    expect(within(video).getByRole('button', { name: 'View Designing calm software' })).toHaveStyle({ width: '267px' });
    const photo = cards()[1]!;
    expect(within(photo).getByText('2 photos · 08:12')).toBeInTheDocument();
    expect(within(photo).getByText('+1')).toBeInTheDocument();

    // The ledger keeps everything that is not visual.
    expect(ledgerTitles()).toEqual(['call the plumber', 'A calmer web']);
  });

  it('has no shelf and no pills on a calm text-only day', () => {
    render(<Harness initial={dayOf([WORDS])} />);
    expect(screen.queryByTestId('activity-shelf')).toBeNull();
    expect(screen.queryByTestId('activity-filter-pills')).toBeNull();
    expect(screen.getByTestId('activity-summary')).toHaveTextContent('A quiet day: a thought.');
    expect(ledgerTitles()).toEqual(['call the plumber']);
  });

  it('filters shelf and ledger together with the pills', async () => {
    const user = userEvent.setup();
    render(<Harness initial={dayOf([PHOTO, VIDEO, VIDEO_META, CLIP, WORDS])} />);
    const pills = screen.getByTestId('activity-filter-pills');
    await user.click(within(pills).getByRole('button', { name: /^Videos/ }));
    expect(cards().map((card) => card.dataset.kind)).toEqual(['video']);
    expect(ledgerTitles()).toEqual([]);
    expect(within(screen.getByTestId('daily-activity')).getByText('1 of 4')).toBeInTheDocument();

    await user.click(within(pills).getByRole('button', { name: /^Clips/ }));
    expect(screen.queryByTestId('activity-shelf')).toBeNull();
    expect(ledgerTitles()).toEqual(['A calmer web']);

    await user.click(within(pills).getByRole('button', { name: /^All/ }));
    expect(cards()).toHaveLength(2);
    expect(ledgerTitles()).toHaveLength(2);
  });

  it('stands a Library cover on the shelf at its own ratio and opens its note', async () => {
    const user = userEvent.setup();
    const onOpenNote = vi.fn();
    const book: ActivityItem = {
      id: 'library:Rating/books/The Island.md:finished', category: 'library', verb: 'Finished', title: 'The Island', path: 'Rating/books/The Island.md',
      cover: 'Rating/books/_attachments/the-island.jpg', mediaKind: 'book', fileKind: 'note', provenance: 'date-only', provenanceLabel: '', libraryAction: 'logged', details: [], order: 0,
    };
    const projection: DailyActivityProjection = { dateIso: '2026-12-19', timeZone: 'UTC', items: [book], counts: { all: 1, shared: 0, note: 0, library: 1 }, ambiguousCaptureHeadings: false };
    render(<DailyActivitySection projection={projection} onOpenNote={onOpenNote} />);
    const card = cards()[0]!;
    expect(card.dataset.kind).toBe('library');
    expect(within(card).getByText('Finished · today')).toBeInTheDocument();
    // Covers are edited in their own note: no capture Edit or Delete here.
    expect(within(card).queryByRole('button', { name: 'Delete The Island' })).toBeNull();
    const media = within(card).getByRole('button', { name: 'Open The Island' });
    expect(media).toHaveStyle({ width: '100px' });
    await user.click(media);
    expect(onOpenNote).toHaveBeenCalledWith('Rating/books/The Island.md');
  });
});

describe('Activity lightbox', () => {
  it('opens on a photo, steps with the arrow keys and closes with Escape, back on its card', async () => {
    const user = userEvent.setup();
    render(<Harness initial={dayOf([PHOTO, VIDEO, VIDEO_META, WORDS])} />);
    const opener = screen.getByRole('button', { name: 'View harbour.jpg + 1 more' });
    await user.click(opener);
    let dialog = screen.getByRole('dialog', { name: 'harbour.jpg + 1 more' });
    expect(dialog).toHaveTextContent('2 photos · 08:12 · 2 of 3');
    expect(within(dialog).getByRole('button', { name: 'Close' })).toHaveFocus();

    await user.keyboard('{ArrowRight}');
    dialog = screen.getByRole('dialog', { name: 'harbour.jpg + 1 more' });
    expect(dialog).toHaveTextContent('3 of 3');
    expect(within(dialog).queryByRole('button', { name: 'Next' })).toBeNull();

    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    dialog = screen.getByRole('dialog', { name: 'Designing calm software' });
    expect(dialog).toHaveTextContent('Studio Talks · 09:30 · 1 of 3');
    await user.click(within(dialog).getByRole('button', { name: 'Watch Designing calm software' }));
    expect(api.openExternalUrl).toHaveBeenCalledWith('https://www.youtube.com/watch?v=dQw4w9WgXcQ');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('closes on the scrim and opens a photo file from its bar', async () => {
    const user = userEvent.setup();
    const onOpenNote = vi.fn();
    render(<Harness initial={dayOf([PHOTO])} onOpenNote={onOpenNote} />);
    await user.click(screen.getByRole('button', { name: 'View harbour.jpg + 1 more' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Open' }));
    expect(onOpenNote).toHaveBeenCalledWith('_attachments/harbour.jpg');
    fireEvent.mouseDown(screen.getByTestId('activity-lightbox-layer'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('deletes from the lightbox and Undo restores the exact capture', async () => {
    const user = userEvent.setup();
    const initial = dayOf([PHOTO, VIDEO, VIDEO_META, WORDS]);
    const texts: string[] = [];
    render(<Harness initial={initial} onText={(text) => texts.push(text)} />);
    await user.click(screen.getByRole('button', { name: 'View Designing calm software' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(texts[0]).toBe(initial.replace(`${VIDEO}\n${VIDEO_META}\n`, ''));
    expect(cards().map((card) => card.dataset.kind)).toEqual(['photo']);

    await user.click(screen.getByTestId('activity-undo'));
    expect(texts[1]).toBe(initial);
    expect(cards().map((card) => card.dataset.kind)).toEqual(['video', 'photo']);
  });

  it('edits a shelf capture in place under the shelf', async () => {
    const user = userEvent.setup();
    const texts: string[] = [];
    render(<Harness initial={dayOf([VIDEO, VIDEO_META])} onText={(text) => texts.push(text)} />);
    await user.click(screen.getByRole('button', { name: 'Edit Designing calm software' }));
    const title = screen.getByLabelText('Title');
    await user.clear(title);
    await user.type(title, 'Calm software{Enter}');
    expect(texts[0]).toContain('- 09:30 [Calm software](https://www.youtube.com/watch?v=dQw4w9WgXcQ)');
    // The video's metadata line survives the edit.
    expect(texts[0]).toContain(VIDEO_META);
    expect(screen.queryByTestId('activity-editor')).toBeNull();
  });
});
