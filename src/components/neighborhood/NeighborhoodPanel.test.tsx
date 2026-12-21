import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import { createLinkIndex } from '../../lib/linkIndex';
import { linkResolver } from '../../lib/links';
import { createRelationshipIndex, getNoteNeighborhood } from '../../lib/relationships';
import { NeighborhoodPanel } from './NeighborhoodPanel';

const files: VaultFile[] = [
  { path: 'Philosophy/Meditations.md', kind: 'note' },
  { path: 'Philosophy/Stoicism.md', kind: 'note' },
  { path: 'Philosophy/Seneca.md', kind: 'note' },
  { path: 'Philosophy/Epictetus.md', kind: 'note' },
  { path: 'Journal/Reflection.md', kind: 'note' },
];

const texts = new Map<string, string>([
  [
    'Philosophy/Meditations.md',
    [
      '---',
      'type: Book',
      'belongs_to: "[[Stoicism]]"',
      'related_to: "[[Stoicism]]"',
      'influenced_by: "[[Epictetus]]"',
      '---',
      '',
      'References [[Seneca]] in the body.',
    ].join('\n'),
  ],
  [
    'Philosophy/Stoicism.md',
    '---\nparent: "[[Epictetus]]"\n---\nStoic foundations.',
  ],
  [
    'Philosophy/Seneca.md',
    '---\ncontradicts: "[[Meditations]]"\n---\nLetters from Seneca.',
  ],
  [
    'Philosophy/Epictetus.md',
    '---\n---\nDiscourses.',
  ],
  [
    'Journal/Reflection.md',
    'Reading [[Meditations]] today brought calm.',
  ],
]);

const resolve = linkResolver(files);
const relIndex = createRelationshipIndex()(texts, files, resolve);
const linkIndex = createLinkIndex()(texts, files, false, resolve);

function InteractiveHarness({ initialCenter = 'Philosophy/Meditations.md' }: { initialCenter?: string }) {
  const [center, setCenter] = useState(initialCenter);
  const [trail, setTrail] = useState<string[]>([]);
  const [previewed, setPreviewed] = useState(initialCenter);
  const [closed, setClosed] = useState(false);

  if (closed) return <div data-testid="closed-state">Closed</div>;

  const data = getNoteNeighborhood(relIndex, linkIndex, center);
  return (
    <div>
      <div data-testid="previewed-note">{previewed}</div>
      <NeighborhoodPanel
        neighborhood={data}
        centerType={center === 'Philosophy/Meditations.md' ? 'Book' : undefined}
        previewedPath={previewed}
        trail={trail}
        onPreview={(item) => setPreviewed(item.path ?? item.rawTarget)}
        onPivot={(targetPath) => {
          setTrail((prev) => [...prev, center]);
          setCenter(targetPath);
          setPreviewed(targetPath);
        }}
        onStepBack={(idx) => {
          if (!trail.length) return;
          const targetIdx = idx !== undefined ? idx : trail.length - 1;
          const next = trail[targetIdx];
          if (!next) return;
          setCenter(next);
          setPreviewed(next);
          setTrail(trail.slice(0, targetIdx));
        }}
        onClose={() => setClosed(true)}
      />
    </div>
  );
}

describe('NeighborhoodPanel', () => {
  it('groups outgoing relationships first, then inverses and body links, and preserves multi-group truth', () => {
    render(<InteractiveHarness />);

    expect(screen.getByTestId('neighborhood-center-title')).toHaveTextContent('Meditations');
    expect(screen.getByText('Book')).toBeInTheDocument();

    const groups = screen.getAllByTestId('neighborhood-group');
    const headings = groups.map((g) => g.querySelector('.neighborhood-section-head')?.firstChild?.textContent);
    expect(headings).toEqual([
      'Belongs to',
      'Related to',
      'Influenced by',
      'Referenced by · Contradicts',
      'Body backlinks',
      'Outgoing links',
    ]);

    // Graph truth preserved: Stoicism appears in BOTH "Belongs to" AND "Related to"!
    expect(within(groups[0]!).getByText('Stoicism')).toBeInTheDocument();
    expect(within(groups[1]!).getByText('Stoicism')).toBeInTheDocument();
    expect(within(groups[3]!).getByText('Seneca')).toBeInTheDocument();
    expect(within(groups[4]!).getByText('Reflection')).toBeInTheDocument();
    expect(within(groups[5]!).getByText('Seneca')).toBeInTheDocument();
  });

  it('keeps the pinned center fixed on plain click preview and pivots on ⌘+Click or pivot button with trail back-navigation', () => {
    render(<InteractiveHarness />);

    // Plain click on Epictetus previews Epictetus WITHOUT replacing the pinned center!
    const findItem = (label: string) =>
      screen.getAllByTestId('neighborhood-item').find((el) => el.textContent?.includes(label))!;
    fireEvent.click(findItem('Epictetus'));
    expect(screen.getByTestId('previewed-note')).toHaveTextContent('Philosophy/Epictetus.md');
    expect(screen.getByTestId('neighborhood-center-title')).toHaveTextContent('Meditations');

    // Plain click on Reflection previews Reflection while center STILL stays Meditations!
    fireEvent.click(findItem('Reflection'));
    expect(screen.getByTestId('previewed-note')).toHaveTextContent('Journal/Reflection.md');
    expect(screen.getByTestId('neighborhood-center-title')).toHaveTextContent('Meditations');

    // ⌘+Click on Stoicism pivots center to Stoicism and records Meditations on the trail!
    fireEvent.click(findItem('Stoicism'), { metaKey: true });
    expect(screen.getByTestId('neighborhood-center-title')).toHaveTextContent('Stoicism');
    expect(screen.getByTestId('previewed-note')).toHaveTextContent('Philosophy/Stoicism.md');
    expect(within(screen.getByTestId('neighborhood-trail')).getByText('Meditations')).toBeInTheDocument();

    // Pivot again via subtle hover pivot button to Epictetus
    const pivotToEpictetus = screen.getByRole('button', { name: 'Pivot Neighborhood to Epictetus' });
    fireEvent.click(pivotToEpictetus);
    expect(screen.getByTestId('neighborhood-center-title')).toHaveTextContent('Epictetus');
    expect(screen.getAllByTestId('neighborhood-crumb').map((el) => el.textContent)).toEqual(['Meditations', 'Stoicism']);

    // Step back one hop via Back button -> Stoicism
    fireEvent.click(screen.getByTestId('neighborhood-back'));
    expect(screen.getByTestId('neighborhood-center-title')).toHaveTextContent('Stoicism');

    // Step back via Alt+ArrowLeft -> Meditations
    fireEvent.keyDown(screen.getByTestId('neighborhood-panel'), { key: 'ArrowLeft', altKey: true });
    expect(screen.getByTestId('neighborhood-center-title')).toHaveTextContent('Meditations');
  });

  it('supports keyboard navigation: ArrowDown/ArrowUp, Enter to preview, ⌘+Enter to pivot, and Escape to close', () => {
    render(<InteractiveHarness />);
    const panel = screen.getByTestId('neighborhood-panel');

    // Initially focused row 0 = Stoicism (under Belongs to); ArrowDown twice -> Epictetus (index 2)
    fireEvent.keyDown(panel, { key: 'ArrowDown' });
    fireEvent.keyDown(panel, { key: 'ArrowDown' });

    // Enter previews Epictetus without changing center
    fireEvent.keyDown(panel, { key: 'Enter' });
    expect(screen.getByTestId('previewed-note')).toHaveTextContent('Philosophy/Epictetus.md');
    expect(screen.getByTestId('neighborhood-center-title')).toHaveTextContent('Meditations');

    // ⌘+Enter pivots to Epictetus
    fireEvent.keyDown(panel, { key: 'Enter', metaKey: true });
    expect(screen.getByTestId('neighborhood-center-title')).toHaveTextContent('Epictetus');

    // Escape exits Neighborhood Mode
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(screen.getByTestId('closed-state')).toBeInTheDocument();
  });

  it('calls onClose when Done button is clicked', () => {
    const onClose = vi.fn();
    render(
      <NeighborhoodPanel
        neighborhood={getNoteNeighborhood(relIndex, linkIndex, 'Philosophy/Meditations.md')}
        trail={[]}
        onPreview={vi.fn()}
        onPivot={vi.fn()}
        onStepBack={vi.fn()}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByTestId('neighborhood-close'));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('NeighborhoodPanel large hub capping', () => {
  it('caps sections over 50 items and expands on Show more click', () => {
    const manyItems = Array.from({ length: 65 }, (_, i) => ({
      path: `Notes/Item-${i}.md`,
      title: `Item ${i}`,
      folder: 'Notes',
      rawTarget: `Item-${i}`,
      missing: false,
    }));
    render(
      <NeighborhoodPanel
        neighborhood={{
          centerPath: 'Notes/Hub.md',
          outgoingGroups: [],
          inverseGroups: [],
          bodyBacklinks: manyItems,
          bodyOutgoing: [],
          totalConnections: 65,
        }}
        trail={[]}
        onPreview={vi.fn()}
        onPivot={vi.fn()}
        onStepBack={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getAllByTestId('neighborhood-row')).toHaveLength(50);
    const showMore = screen.getByTestId('neighborhood-show-more');
    expect(showMore).toHaveTextContent('Show 15 more');
    fireEvent.click(showMore);
    expect(screen.getAllByTestId('neighborhood-row')).toHaveLength(65);
    expect(screen.queryByTestId('neighborhood-show-more')).toBeNull();
  });
});
