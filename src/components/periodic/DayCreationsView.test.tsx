import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import { createDayCreationsIndex } from '../../lib/dayCreations';
import { day } from '../../lib/dates';
import { linkResolver } from '../../lib/links';
import { DEFAULT_PERIODIC, periodicCatalog } from '../../lib/periodic';
import { createLibraryIndex } from '../../lib/vaultIndex';
import { DayCreationsView } from './DayCreationsView';

vi.mock('../../lib/api', () => ({
  readImage: vi.fn(() => Promise.resolve(new ArrayBuffer(0))),
  openExternalUrl: vi.fn(() => Promise.resolve()),
}));

beforeAll(() => {
  document.documentElement.dataset.motion = 'off';
});

function note(path: string, createdMs: number, modifiedMs = createdMs): VaultFile {
  return { path, kind: 'note', created: createdMs, modified: modifiedMs };
}

function image(path: string): VaultFile {
  return { path, kind: 'image', created: Date.UTC(2026, 0, 1), modified: Date.UTC(2026, 0, 1) };
}

function buildRichVault() {
  const burstStart = Date.UTC(2026, 5, 17, 6, 0, 0);
  const files: VaultFile[] = [
    note('2026-06-14.md', Date.UTC(2026, 5, 14, 8, 0)),
    note('Notes/Earlier.md', Date.UTC(2026, 5, 14, 10, 0)),
    note('2026-06-17.md', Date.UTC(2026, 5, 17, 7, 0)),
    note('Kaizen/Visual Study.md', Date.UTC(2026, 5, 17, 14, 22)),
    note('Kaizen/Prose Essay.md', Date.UTC(2026, 5, 17, 10, 5)),
    note('Rating/kino/Past Lives.md', Date.UTC(2026, 5, 10, 9, 0)),
    note('Rating/music/Small Hours.md', Date.UTC(2026, 5, 10, 9, 0)),
    note('Notes/Future.md', Date.UTC(2026, 5, 20, 11, 0)),
    image('Assets/hero.png'),
    image('Assets/cover-film.jpg'),
    image('Assets/morning.jpg'),
    image('Assets/noon.jpg'),
    image('_attachments/thumbs/yt-talk.jpg'),
  ];
  for (let i = 0; i < 30; i += 1) {
    files.push(note(`Cloned/Sync ${String(i).padStart(2, '0')}.md`, burstStart + i * 500, burstStart + i * 500 + 100));
  }

  const texts = new Map<string, string>([
    ['2026-06-14.md', '---\nperiod: day\ndate: 2026-06-14\n---\n'],
    ['Notes/Earlier.md', '# Earlier\nNotes from June 14.'],
    [
      '2026-06-17.md',
      `---
period: day
date: 2026-06-17
---

### Captures
- 09:15 ![[Assets/morning.jpg]] ![[Assets/noon.jpg]] Two walks in golden light #walk [captured:: 2026-06-17T09:15:00Z] ^cap-photo
- 16:40 [Calm Systems Talk](https://youtu.be/dQw4w9WgXcQ) [thumb:: _attachments/thumbs/yt-talk.jpg] [channel:: Craft Studio] [captured:: 2026-06-17T16:40:00Z] ^cap-video
- 18:05 [Minimalist Interfaces](https://example.com/calm) Clean typography notes #design [captured:: 2026-06-17T18:05:00Z] ^cap-clip
`,
    ],
    [
      'Kaizen/Visual Study.md',
      '---\ntags: [design, craft, visual, extra]\n---\nExploring quiet visual rhythm and daylight balance.\n\n![[Assets/hero.png]]\n',
    ],
    [
      'Kaizen/Prose Essay.md',
      '---\ncreated: 2026-06-17\ntags: [writing]\n---\nA calm reflection written without an image embed so prose leads clearly.\n',
    ],
    [
      'Rating/kino/Past Lives.md',
      '---\nDirector: Celine Song\nWatched: 2026-06-17\nRating: 92\n---\n![[Assets/cover-film.jpg]]\n',
    ],
    [
      'Rating/music/Small Hours.md',
      '---\nArtist: Mira\nlistened: 2026-06-17\nrating: 88\n---\n',
    ],
    ['Notes/Future.md', '# Future\nNotes from June 20.'],
  ]);
  for (let i = 0; i < 30; i += 1) {
    texts.set(`Cloned/Sync ${String(i).padStart(2, '0')}.md`, `# Sync ${i}`);
  }

  const periodic = periodicCatalog(files, DEFAULT_PERIODIC, texts);
  const resolve = linkResolver(files);
  const library = createLibraryIndex()(texts, files, true, resolve);
  const snapshot = createDayCreationsIndex()({
    files,
    texts,
    periodicByPath: periodic.byPath,
    periodicIndex: periodic.index,
    library,
    libraryEnabled: true,
    resolveLink: resolve,
    timeZone: 'UTC',
  });
  return snapshot;
}

describe('DayCreationsView editorial showcase', () => {
  it('renders editorial header, visual vs prose notes, Library shelf, Captures lightbox, Navigator seam, and bulk disclosure', () => {
    const snapshot = buildRichVault();
    const onNavigateDate = vi.fn();
    const onOpenNote = vi.fn();
    const onOpenDay = vi.fn();
    const onAddCapture = vi.fn();
    const onBrowseInNavigator = vi.fn();

    render(
      <DayCreationsView
        dateIso="2026-06-17"
        todayIso="2026-06-17"
        dayCreations={snapshot}
        onNavigateDate={onNavigateDate}
        onOpenNote={onOpenNote}
        onOpenDay={onOpenDay}
        onAddCapture={onAddCapture}
        onBrowseInNavigator={onBrowseInNavigator}
      />,
    );

    // Editorial header & daySummary
    expect(screen.getByTestId('dc-title')).toHaveTextContent('Wednesday, 17 June 2026');
    expect(screen.getByTestId('dc-summary')).toHaveTextContent(/A day of/);
    expect(screen.getByTestId('dc-open-daily')).toHaveTextContent('Open daily note');

    // Optional Navigator chip renders when supplied
    const navBtn = screen.getByTestId('dc-browse-navigator');
    fireEvent.click(navBtn);
    expect(onBrowseInNavigator).toHaveBeenCalledWith('2026-06-17');

    // Capture chip passes Date for this day
    fireEvent.click(screen.getByTestId('dc-add-capture'));
    expect(onAddCapture).toHaveBeenCalledWith(day(2026, 5, 17));

    // Conditional filter pills shown (>= 2 buckets present)
    const filters = screen.getByTestId('dc-filters');
    expect(within(filters).getByTestId('dc-filter-all')).toHaveAttribute('aria-pressed', 'true');
    expect(within(filters).getByTestId('dc-filter-notes')).toHaveTextContent('Notes2');
    expect(within(filters).getByTestId('dc-filter-library')).toHaveTextContent('Library2');
    expect(within(filters).getByTestId('dc-filter-captures')).toHaveTextContent('Captures3');

    // Notes: visual vs prose differentiation + data-wikilink + max 3 tags
    const noteCards = screen.getAllByTestId('dc-note-card');
    expect(noteCards).toHaveLength(2);
    const visualCard = noteCards.find((el) => el.getAttribute('data-visual') === 'true')!;
    const proseCard = noteCards.find((el) => el.getAttribute('data-visual') === 'false')!;
    expect(visualCard).toHaveClass('is-visual', 'is-lead');
    expect(visualCard).toHaveAttribute('data-wikilink', '/Kaizen/Visual Study.md');
    expect(visualCard).toHaveTextContent('14:22');
    expect(visualCard).toHaveTextContent('#design');
    expect(visualCard).toHaveTextContent('#visual');
    expect(visualCard).not.toHaveTextContent('#extra');
    // Date-only prose note never synthesizes 00:00
    expect(proseCard).toHaveAttribute('data-wikilink', '/Kaizen/Prose Essay.md');
    expect(proseCard).not.toHaveTextContent('00:00');

    // Clicking note card opens it (⌘+Click -> newTab)
    fireEvent.click(visualCard, { metaKey: true });
    expect(onOpenNote).toHaveBeenCalledWith('Kaizen/Visual Study.md', true);

    // Library cards carry data-wikilink, rating pill, and verb + maker
    const libCards = screen.getAllByTestId('dc-library-card');
    expect(libCards).toHaveLength(2);
    const filmCard = libCards.find((el) => el.getAttribute('data-kind') === 'film')!;
    expect(filmCard).toHaveAttribute('data-wikilink', '/Rating/kino/Past Lives.md');
    expect(filmCard).toHaveTextContent('Past Lives');
    expect(filmCard).toHaveTextContent('Watched · Celine Song');
    expect(filmCard).toHaveTextContent('92');

    // Captures: visual photo & video cards open ActivityLightbox; quote/link row renders below
    const visualCaptures = screen.getAllByTestId('dc-capture-visual');
    expect(visualCaptures).toHaveLength(2);
    const photoButton = within(visualCaptures[0]!).getByRole('button');
    fireEvent.click(photoButton);
    expect(screen.getByTestId('activity-lightbox')).toBeInTheDocument();
    // Escape closes lightbox cleanly
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('activity-lightbox')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('dc-capture-row')).toHaveLength(1);

    // Bulk-cloned burst collapsed by default behind quiet disclosure footer
    expect(screen.getByTestId('dc-bulk-disclosure')).toHaveTextContent('30 notes synced to disk on this date');
    expect(screen.queryByTestId('dc-bulk-list')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('dc-bulk-toggle'));
    expect(screen.getByTestId('dc-bulk-list')).toBeInTheDocument();
    expect(within(screen.getByTestId('dc-bulk-list')).getAllByRole('button')).toHaveLength(30);
  });

  it('hides filter pills when fewer than 2 buckets exist and omits Navigator chip when prop is absent', () => {
    const files: VaultFile[] = [note('Notes/Solo.md', Date.UTC(2026, 5, 17, 10, 0))];
    const texts = new Map([['Notes/Solo.md', '# Solo\nJust one note.']]);
    const snapshot = createDayCreationsIndex()({ files, texts, timeZone: 'UTC' });

    render(
      <DayCreationsView
        dateIso="2026-06-17"
        todayIso="2026-06-17"
        dayCreations={snapshot}
        onNavigateDate={vi.fn()}
        onOpenNote={vi.fn()}
        onOpenDay={vi.fn()}
      />,
    );

    expect(screen.queryByTestId('dc-filters')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dc-browse-navigator')).not.toBeInTheDocument();
    expect(screen.getByTestId('dc-open-daily')).toHaveTextContent('Create daily note');
  });

  it('supports keyboard navigation ([, ], ⌥←, ⌥→, 1-4 filters, arrow keys across cards, and ⌘Enter)', () => {
    const snapshot = buildRichVault();
    const onNavigateDate = vi.fn();
    const onOpenNote = vi.fn();

    render(
      <DayCreationsView
        dateIso="2026-06-17"
        todayIso="2026-06-17"
        dayCreations={snapshot}
        onNavigateDate={onNavigateDate}
        onOpenNote={onOpenNote}
        onOpenDay={vi.fn()}
      />,
    );

    // [ and ] step calendar day by -1 / +1
    fireEvent.keyDown(window, { key: '[' });
    expect(onNavigateDate).toHaveBeenLastCalledWith('2026-06-16');
    fireEvent.keyDown(window, { key: ']' });
    expect(onNavigateDate).toHaveBeenLastCalledWith('2026-06-18');

    // ⌥← / ⌥→ jump directly to adjacent active days over gaps
    fireEvent.keyDown(window, { key: 'ArrowLeft', altKey: true });
    expect(onNavigateDate).toHaveBeenLastCalledWith('2026-06-14');
    fireEvent.keyDown(window, { key: 'ArrowRight', altKey: true });
    expect(onNavigateDate).toHaveBeenLastCalledWith('2026-06-20');

    // 1-4 filter shortcuts
    fireEvent.keyDown(window, { key: '2' });
    expect(screen.getByTestId('dc-section-notes')).toBeInTheDocument();
    expect(screen.queryByTestId('dc-section-library')).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: '3' });
    expect(screen.getByTestId('dc-section-library')).toBeInTheDocument();
    expect(screen.queryByTestId('dc-section-notes')).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: '1' });
    expect(screen.getByTestId('dc-section-notes')).toBeInTheDocument();
    expect(screen.getByTestId('dc-section-library')).toBeInTheDocument();

    // Arrow keys step focus across showcase cards and ⌘Enter opens in new tab
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    const firstNote = screen.getAllByTestId('dc-note-card')[0]!;
    expect(document.activeElement).toBe(firstNote);
    fireEvent.keyDown(firstNote, { key: 'Enter', metaKey: true });
    expect(onOpenNote).toHaveBeenCalledWith('Kaizen/Visual Study.md', true);
  });

  it('shows calm empty-day state with jump to previous active day', () => {
    const snapshot = buildRichVault();
    const onNavigateDate = vi.fn();

    render(
      <DayCreationsView
        dateIso="2026-06-16"
        todayIso="2026-06-17"
        dayCreations={snapshot}
        onNavigateDate={onNavigateDate}
        onOpenNote={vi.fn()}
        onOpenDay={vi.fn()}
      />,
    );

    expect(screen.getByTestId('dc-empty')).toHaveTextContent('Nothing recorded as created on this day.');
    const prevJump = screen.getByTestId('dc-jump-prev-active');
    expect(prevJump).toHaveTextContent('Jump to previous active day (14 Jun)');
    fireEvent.click(prevJump);
    expect(onNavigateDate).toHaveBeenCalledWith('2026-06-14');
  });

  it('ignores global shortcuts when a modal or hover popover is open, event is defaultPrevented, or focus is in a sibling sidebar', () => {
    const snapshot = buildRichVault();
    const onNavigateDate = vi.fn();

    const { rerender } = render(
      <div>
        <aside>
          <button type="button" data-testid="sidebar-btn">Sidebar Item</button>
        </aside>
        <div role="dialog" aria-modal="true" data-testid="blocking-modal">Modal</div>
        <DayCreationsView
          dateIso="2026-06-17"
          todayIso="2026-06-17"
          dayCreations={snapshot}
          onNavigateDate={onNavigateDate}
          onOpenNote={vi.fn()}
          onOpenDay={vi.fn()}
        />
      </div>,
    );

    // 1. Blocked by aria-modal="true"
    fireEvent.keyDown(window, { key: '[' });
    fireEvent.keyDown(window, { key: ']' });
    fireEvent.keyDown(window, { key: '2' });
    fireEvent.keyDown(window, { key: 'ArrowLeft', altKey: true });
    expect(onNavigateDate).not.toHaveBeenCalled();
    expect(screen.getByTestId('dc-section-library')).toBeInTheDocument();

    // 2. Blocked by open HoverNotePopover ([data-hover-popover-depth])
    rerender(
      <div>
        <aside>
          <button type="button" data-testid="sidebar-btn">Sidebar Item</button>
        </aside>
        <article data-hover-popover-depth="1">Hover note</article>
        <DayCreationsView
          dateIso="2026-06-17"
          todayIso="2026-06-17"
          dayCreations={snapshot}
          onNavigateDate={onNavigateDate}
          onOpenNote={vi.fn()}
          onOpenDay={vi.fn()}
        />
      </div>,
    );
    fireEvent.keyDown(window, { key: '[' });
    fireEvent.keyDown(window, { key: '2' });
    expect(onNavigateDate).not.toHaveBeenCalled();
    expect(screen.getByTestId('dc-section-library')).toBeInTheDocument();

    // 3. Blocked when focus is inside a sibling sidebar outside DayCreationsView
    rerender(
      <div>
        <aside>
          <button type="button" data-testid="sidebar-btn">Sidebar Item</button>
        </aside>
        <DayCreationsView
          dateIso="2026-06-17"
          todayIso="2026-06-17"
          dayCreations={snapshot}
          onNavigateDate={onNavigateDate}
          onOpenNote={vi.fn()}
          onOpenDay={vi.fn()}
        />
      </div>,
    );
    const sidebarBtn = screen.getByTestId('sidebar-btn');
    sidebarBtn.focus();
    fireEvent.keyDown(sidebarBtn, { key: '[' });
    fireEvent.keyDown(sidebarBtn, { key: '2' });
    fireEvent.keyDown(sidebarBtn, { key: 'ArrowLeft', altKey: true });
    expect(onNavigateDate).not.toHaveBeenCalled();
    expect(screen.getByTestId('dc-section-library')).toBeInTheDocument();

    // 4. Blocked when event.defaultPrevented is already true
    sidebarBtn.blur();
    const prevented = new KeyboardEvent('keydown', { key: '[', cancelable: true });
    prevented.preventDefault();
    window.dispatchEvent(prevented);
    expect(onNavigateDate).not.toHaveBeenCalled();
  });
});

it('keeps a large sync collapsed, pages the list and opens the exact file in a new tab', () => {
  const base = Date.UTC(2026, 11, 31, 12);
  const files = Array.from({ length: 103 }, (_, i) => note('Batch/Item ' + String(i).padStart(3, '0') + '.md', base + i));
  const texts = new Map(files.map(({ path }) => [path, 'Sample note']));
  const dayCreations = createDayCreationsIndex()({ files, texts, timeZone: 'UTC' });
  const open = vi.fn();
  render(<DayCreationsView dateIso="2026-12-31" todayIso="2026-12-31" dayCreations={dayCreations}
    onNavigateDate={vi.fn()} onOpenNote={open} onOpenDay={vi.fn()} />);
  expect(screen.getByTestId('dc-bulk-toggle')).toHaveTextContent('103 notes');
  expect(screen.queryByTestId('dc-bulk-list')).toBeNull();
  fireEvent.click(screen.getByTestId('dc-bulk-toggle'));
  expect(within(screen.getByTestId('dc-bulk-list')).getAllByRole('button')).toHaveLength(100);
  fireEvent.click(screen.getByRole('button', { name: 'Show 3 more synced notes' }));
  fireEvent.click(screen.getByText('Item 102'), { metaKey: true });
  expect(open).toHaveBeenCalledWith('Batch/Item 102.md', true);
  expect(screen.queryByText('Show 3 more synced notes')).toBeNull();
});
