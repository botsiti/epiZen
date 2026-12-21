import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import type { PromoteCaptureInput, TriageCaptureItem, TriageItem, TriageNoteItem, TriageUndoPayload } from '../../lib/triageInbox';
import { TriageInbox, UNDO_TOAST_MS } from './TriageInbox';

const availableNotes: VaultFile[] = [
  { path: 'Notes/Systems Thinking.md', kind: 'note' },
  { path: 'Notes/Compounding.md', kind: 'note' },
  { path: 'Inbox/Clipped Essay.md', kind: 'note' },
];

const captureItem: TriageCaptureItem = {
  id: 'capture:Daily/2026-12-20.md:cap-111222333444',
  kind: 'capture',
  title: 'Feedback loops beat willpower',
  excerpt: 'Short daily loops keep momentum steady.',
  path: 'Daily/2026-12-20.md',
  dayIso: '2026-12-20',
  clock: '09:15',
  tags: ['systems'],
  captureRef: {
    line: 4,
    raw: '- 09:15 Feedback loops beat willpower #systems ^cap-111222333444',
    blockId: 'cap-111222333444',
  },
  draftBody: 'Feedback loops beat willpower\n\nShort daily loops keep momentum steady.',
  sortKey: 300,
};

const secondCapture: TriageCaptureItem = {
  id: 'capture:Daily/2026-12-19.md:cap-555666777888',
  kind: 'capture',
  title: 'Write down surprises immediately',
  path: 'Daily/2026-12-19.md',
  dayIso: '2026-12-19',
  clock: '14:20',
  tags: [],
  captureRef: {
    line: 2,
    raw: '- 14:20 Write down surprises immediately ^cap-555666777888',
    blockId: 'cap-555666777888',
  },
  draftBody: 'Write down surprises immediately',
  sortKey: 200,
};

const noteItem: TriageNoteItem = {
  id: 'note:Inbox/Clipped Essay.md',
  kind: 'note',
  title: 'Clipped Essay',
  excerpt: 'Why calm tools scale better than noisy dashboards.',
  path: 'Inbox/Clipped Essay.md',
  folder: 'Inbox',
  url: 'https://example.org/calm-tools',
  tags: ['design'],
  sourceLabel: 'Inbox',
  relationshipCount: 0,
  sortKey: 100,
};

function Harness({
  initialItems = [captureItem, secondCapture, noteItem],
  onPromoteCapture = vi.fn(() => Promise.resolve('Notes/Promoted.md')),
  onAttachRelationship = vi.fn(() => Promise.resolve(undefined)),
  onOpenNote = vi.fn(),
}: {
  initialItems?: TriageItem[];
  onPromoteCapture?: (item: TriageCaptureItem, input: PromoteCaptureInput) => Promise<string>;
  onAttachRelationship?: (item: TriageItem, field: string, targetLink: string) => Promise<void>;
  onOpenNote?: (path: string, newTab?: boolean) => void;
}) {
  const [items, setItems] = useState<TriageItem[]>(initialItems);
  const [removed, setRemoved] = useState<Map<string, TriageItem>>(new Map());

  return (
    <TriageInbox
      items={items}
      availableNotes={availableNotes}
      folders={['Notes', 'Evergreen']}
      defaultPromoteFolder="Notes"
      onMarkOrganized={(item) => {
        setItems((prev) => prev.filter((x) => x.id !== item.id));
        setRemoved((prev) => new Map(prev).set(item.id, item));
        const undo: TriageUndoPayload =
          item.kind === 'capture'
            ? {
                kind: 'capture',
                path: item.path,
                field: 'triaged',
                line: item.captureRef.line,
                blockId: item.captureRef.blockId,
                beforeLine: item.captureRef.raw,
                afterLine: `${item.captureRef.raw} [triaged:: true]`,
              }
            : {
                kind: 'note',
                path: item.path,
                field: '_organized',
                hadFrontmatter: true,
                addedFrontmatter: false,
              };
        return Promise.resolve(undo);
      }}
      onDismiss={(item) => {
        setItems((prev) => prev.filter((x) => x.id !== item.id));
        setRemoved((prev) => new Map(prev).set(item.id, item));
        const undo: TriageUndoPayload =
          item.kind === 'capture'
            ? {
                kind: 'capture',
                path: item.path,
                field: 'dismissed',
                line: item.captureRef.line,
                blockId: item.captureRef.blockId,
                beforeLine: item.captureRef.raw,
                afterLine: `${item.captureRef.raw} [dismissed:: true]`,
              }
            : {
                kind: 'note',
                path: item.path,
                field: '_dismissed',
                hadFrontmatter: true,
                addedFrontmatter: false,
              };
        return Promise.resolve(undo);
      }}
      onUndo={(undo: TriageUndoPayload) => {
        const entry = [...removed.values()].find(
          (item) =>
            item.path === undo.path &&
            (undo.kind === 'note' || (item.kind === 'capture' && item.captureRef.blockId === undo.blockId)),
        );
        if (entry) {
          setItems((prev) => [entry, ...prev].sort((a, b) => b.sortKey - a.sortKey));
        }
        return Promise.resolve();
      }}
      onPromoteCapture={async (item, input) => {
        const created = await onPromoteCapture(item, input);
        setItems((prev) => prev.filter((x) => x.id !== item.id));
        return created;
      }}
      onAttachRelationship={onAttachRelationship}
      onOpenNote={onOpenNote}
    />
  );
}

const flush = () => Promise.resolve();

describe('TriageInbox component', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('filters between All, Captures, and Notes with live count badges', () => {
    render(<Harness />);

    expect(screen.getByTestId('triage-total-count')).toHaveTextContent('3');
    expect(screen.getByTestId('triage-filter-all')).toHaveTextContent('All3');
    expect(screen.getByTestId('triage-filter-capture')).toHaveTextContent('Captures2');
    expect(screen.getByTestId('triage-filter-note')).toHaveTextContent('Notes1');
    expect(screen.getAllByTestId('triage-item')).toHaveLength(3);

    fireEvent.click(screen.getByTestId('triage-filter-capture'));
    expect(screen.getAllByTestId('triage-item')).toHaveLength(2);

    fireEvent.click(screen.getByTestId('triage-filter-note'));
    expect(screen.getAllByTestId('triage-item')).toHaveLength(1);
    expect(screen.getByText('Clipped Essay')).toBeInTheDocument();
  });

  it('marks the active item organized on Cmd+E, auto-advances selection, shows a 6-second Undo toast, and restores on Undo', async () => {
    vi.useFakeTimers();
    render(<Harness />);

    const initialCards = screen.getAllByTestId('triage-item');
    expect(initialCards[0]).toHaveAttribute('aria-selected', 'true');
    expect(initialCards[0]).toHaveTextContent('Feedback loops beat willpower');

    await act(async () => {
      fireEvent.keyDown(window, { key: 'e', metaKey: true });
      await flush();
    });

    const remaining = screen.getAllByTestId('triage-item');
    expect(remaining).toHaveLength(2);
    expect(remaining[0]).toHaveAttribute('aria-selected', 'true');
    expect(remaining[0]).toHaveTextContent('Write down surprises immediately');
    expect(screen.getByTestId('triage-total-count')).toHaveTextContent('2');

    expect(screen.getByTestId('triage-undo-toast')).toHaveTextContent('Feedback loops beat willpower');
    act(() => {
      vi.advanceTimersByTime(UNDO_TOAST_MS - 500);
    });
    expect(screen.getByTestId('triage-undo-toast')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId('triage-undo-button'));
      await flush();
    });
    expect(screen.queryByTestId('triage-undo-toast')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('triage-item')).toHaveLength(3);
    expect(screen.getAllByTestId('triage-item')[0]).toHaveAttribute('aria-selected', 'true');

    await act(async () => {
      fireEvent.keyDown(window, { key: 'e', metaKey: true });
      await flush();
    });
    expect(screen.getByTestId('triage-undo-toast')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(UNDO_TOAST_MS + 10);
    });
    expect(screen.queryByTestId('triage-undo-toast')).not.toBeInTheDocument();
  });

  it('promotes a capture to an Evergreen note with chosen maturity and typed relationships', async () => {
    const onPromote = vi.fn(() => Promise.resolve('Notes/Feedback Loops.md'));
    render(<Harness onPromoteCapture={onPromote} />);

    const firstCard = screen.getAllByTestId('triage-item')[0]!;
    fireEvent.click(within(firstCard).getByTestId('triage-promote-toggle'));

    const drawer = screen.getByTestId('triage-promote-drawer');
    fireEvent.change(within(drawer).getByTestId('promote-title-input'), { target: { value: 'Feedback Loops' } });
    fireEvent.click(within(drawer).getByTestId('promote-maturity-evergreen'));
    fireEvent.click(within(drawer).getByTestId('promote-rel-field-belongs_to'));
    fireEvent.change(within(drawer).getByTestId('promote-rel-search'), { target: { value: 'Systems' } });
    fireEvent.click(within(drawer).getByTestId('promote-rel-option-Systems Thinking'));

    await act(async () => {
      fireEvent.click(within(drawer).getByTestId('promote-submit-btn'));
      await flush();
    });

    expect(onPromote).toHaveBeenCalledTimes(1);
    expect(onPromote).toHaveBeenCalledWith(captureItem, {
      title: 'Feedback Loops',
      folder: 'Notes',
      maturity: 'evergreen',
      body: captureItem.draftBody,
      relationships: [{ field: 'belongs_to', target: 'Systems Thinking' }],
    });
    expect(screen.getAllByTestId('triage-item')).toHaveLength(2);
  });

  it('attaches an inline typed relationship via + Link, opens source notes, and dismisses with Undo', async () => {
    const onAttach = vi.fn(() => Promise.resolve(undefined));
    const onOpen = vi.fn();
    render(<Harness onAttachRelationship={onAttach} onOpenNote={onOpen} />);

    const noteCard = screen.getAllByTestId('triage-item')[2]!;
    fireEvent.click(within(noteCard).getByTestId('triage-link-toggle'));

    const linkDrawer = screen.getByTestId('triage-link-drawer');
    fireEvent.click(within(linkDrawer).getByTestId('triage-link-field-influenced_by'));
    fireEvent.change(within(linkDrawer).getByTestId('triage-link-search-input'), { target: { value: 'Compounding' } });

    await act(async () => {
      fireEvent.click(within(linkDrawer).getByTestId('triage-link-option-Compounding'));
      await flush();
    });

    expect(onAttach).toHaveBeenCalledWith(noteItem, 'influenced_by', 'Compounding');

    fireEvent.click(within(noteCard).getByTestId('triage-open-btn'));
    expect(onOpen).toHaveBeenCalledWith('Inbox/Clipped Essay.md', false);

    await act(async () => {
      fireEvent.click(within(noteCard).getByTestId('triage-dismiss-btn'));
      await flush();
    });
    expect(screen.getAllByTestId('triage-item')).toHaveLength(2);
    expect(screen.getByTestId('triage-undo-toast')).toHaveTextContent('Dismissed “Clipped Essay”');
  });
});

describe('TriageInbox keyboard & concurrency hardening', () => {
  it('ignores Cmd+E while typing inside the Promote drawer input', async () => {
    const onMark = vi.fn(() => Promise.resolve(undefined));
    render(
      <TriageInbox
        items={[captureItem, noteItem]}
        availableNotes={availableNotes}
        folders={['Notes']}
        defaultPromoteFolder="Notes"
        onMarkOrganized={onMark}
        onDismiss={vi.fn(() => Promise.resolve(undefined))}
        onUndo={vi.fn(() => Promise.resolve())}
        onPromoteCapture={vi.fn(() => Promise.resolve('Notes/New.md'))}
        onAttachRelationship={vi.fn(() => Promise.resolve())}
        onOpenNote={vi.fn()}
      />,
    );

    const firstCard = screen.getAllByTestId('triage-item')[0]!;
    fireEvent.click(within(firstCard).getByTestId('triage-promote-toggle'));
    const titleInput = within(screen.getByTestId('triage-promote-drawer')).getByTestId('promote-title-input');
    titleInput.focus();

    await act(async () => {
      fireEvent.keyDown(titleInput, { key: 'e', metaKey: true });
      await flush();
    });
    expect(onMark).not.toHaveBeenCalled();
  });

  it('ignores rapid synchronous double Cmd+E presses before React state commits', async () => {
    let resolveMark: (() => void) | undefined;
    const onMark = vi.fn(
      () =>
        new Promise<undefined>((resolve) => {
          resolveMark = () => resolve(undefined);
        }),
    );
    render(
      <TriageInbox
        items={[captureItem, noteItem]}
        availableNotes={availableNotes}
        folders={['Notes']}
        defaultPromoteFolder="Notes"
        onMarkOrganized={onMark}
        onDismiss={vi.fn(() => Promise.resolve(undefined))}
        onUndo={vi.fn(() => Promise.resolve())}
        onPromoteCapture={vi.fn(() => Promise.resolve('Notes/New.md'))}
        onAttachRelationship={vi.fn(() => Promise.resolve())}
        onOpenNote={vi.fn()}
      />,
    );

    // Dispatch two Cmd+E events synchronously back-to-back without awaiting render
    fireEvent.keyDown(window, { key: 'e', metaKey: true });
    fireEvent.keyDown(window, { key: 'e', metaKey: true });
    expect(onMark).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveMark?.();
      await flush();
    });
  });
});
