import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../lib/api';
import type { RelationshipGroup } from '../lib/relationships';
import { RelationshipsSection } from './RelationshipsSection';

const files: VaultFile[] = [
  { path: 'Philosophy/Stoicism.md', kind: 'note' },
  { path: 'Philosophy/Meditations.md', kind: 'note' },
  { path: 'Philosophy/Seneca.md', kind: 'note' },
  { path: 'Projects/Wisdom.md', kind: 'note' },
];

const outgoing: RelationshipGroup[] = [
  {
    key: 'out:belongs_to',
    field: 'belongs_to',
    label: 'Belongs to',
    direction: 'outgoing',
    items: [
      {
        path: 'Philosophy/Stoicism.md',
        title: 'Stoicism',
        folder: 'Philosophy',
        rawTarget: 'Stoicism',
        field: 'belongs_to',
        missing: false,
      },
    ],
  },
];

const inverse: RelationshipGroup[] = [
  {
    key: 'inv:inverse:contradicts',
    field: 'contradicts',
    label: 'Referenced by · Contradicts',
    direction: 'inverse',
    items: [
      {
        path: 'Philosophy/Seneca.md',
        title: 'Seneca',
        folder: 'Philosophy',
        rawTarget: 'Philosophy/Seneca.md',
        field: 'contradicts',
        missing: false,
      },
    ],
  },
];

describe('RelationshipsSection', () => {
  it('renders outgoing and automatic inverse groups and supports clicking and removing outgoing chips', async () => {
    const onOpen = vi.fn();
    const onRemove = vi.fn(() => Promise.resolve());

    render(
      <RelationshipsSection
        notePath="Philosophy/Meditations.md"
        outgoingGroups={outgoing}
        inverseGroups={inverse}
        availableNotes={files}
        onOpen={onOpen}
        onRemoveRelationship={onRemove}
      />,
    );

    expect(screen.getByText('Belongs to')).toBeInTheDocument();
    expect(screen.getByText('Referenced by · Contradicts')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Stoicism' }));
    expect(onOpen).toHaveBeenCalledWith('Stoicism', 'Philosophy/Meditations.md', false);

    fireEvent.click(screen.getByRole('button', { name: 'Seneca' }));
    expect(onOpen).toHaveBeenCalledWith('Philosophy/Seneca.md', 'Philosophy/Meditations.md', false);

    // Outgoing chip has a one-click remove button; inverse chip does not
    const removeButtons = screen.getAllByTestId('relationship-remove');
    expect(removeButtons).toHaveLength(1);
    fireEvent.click(removeButtons[0]!);
    await waitFor(() => {
      expect(onRemove).toHaveBeenCalledWith('belongs_to', 'Stoicism');
    });
  });

  it('adds a relationship with quick suggestions or custom field names via the inline + Link adder', async () => {
    const onAdd = vi.fn(() => Promise.resolve());

    render(
      <RelationshipsSection
        notePath="Philosophy/Meditations.md"
        outgoingGroups={[]}
        inverseGroups={[]}
        availableNotes={files}
        onOpen={vi.fn()}
        onAddRelationship={onAdd}
      />,
    );

    fireEvent.click(screen.getByTestId('relationship-add-toggle'));
    fireEvent.click(screen.getByTestId('relationship-suggestion-influenced_by'));
    expect(screen.getByTestId('relationship-field-input')).toHaveValue('influenced_by');

    // Type custom field name and search for target note
    fireEvent.change(screen.getByTestId('relationship-field-input'), { target: { value: 'supports' } });
    const targetInput = screen.getByTestId('relationship-target-input');
    fireEvent.change(targetInput, { target: { value: 'Wis' } });

    const option = screen.getByRole('button', { name: /Wisdom/ });
    fireEvent.click(option);

    await waitFor(() => {
      expect(onAdd).toHaveBeenCalledWith('supports', 'Wisdom');
    });
  });
});
