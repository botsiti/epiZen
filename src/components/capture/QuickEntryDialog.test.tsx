import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import { day } from '../../lib/dates';
import { createEmptyQuickEntryDraft, type QuickEntryDraftState } from './quickEntryDraft';
import { QuickEntryDialog } from './QuickEntryDialog';

const TODAY = day(2026, 11, 17);
const FILES: VaultFile[] = [
  { path: 'People/Alex.md', kind: 'note' },
  { path: 'Projects/Sound Atlas.md', kind: 'note' },
  { path: 'Private/Secret.md', kind: 'note' },
];

function Harness({ onSubmit, initialDate = TODAY }: { onSubmit: (draft: QuickEntryDraftState) => Promise<void>; initialDate?: Date }) {
  const [open, setOpen] = useState(true);
  const [draft, setDraft] = useState<QuickEntryDraftState>(() => createEmptyQuickEntryDraft(initialDate));
  const [error, setError] = useState<string>();
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>Reopen</button>
      {open && (
        <QuickEntryDialog
          draft={draft}
          onChange={setDraft}
          onSubmit={async () => {
            try {
              setError(undefined);
              await onSubmit(draft);
              setDraft(createEmptyQuickEntryDraft(TODAY));
              setOpen(false);
            } catch (err) {
              setError(err instanceof Error ? err.message : String(err));
            }
          }}
          onClose={() => setOpen(false)}
          onClear={() => setDraft(createEmptyQuickEntryDraft(TODAY))}
          vaultName="Personal"
          files={FILES}
          vaultTags={['research', 'field']}
          isExcluded={(path) => path.startsWith('Private/')}
          today={TODAY}
          error={error}
        />
      )}
    </>
  );
}

describe('QuickEntryDialog', () => {
  it('retains draft across Escape dismiss and supports #tag, @mention, and Cmd+Enter submit', async () => {
    const user = userEvent.setup();
    const submitted: QuickEntryDraftState[] = [];
    render(<Harness onSubmit={(d) => { submitted.push(d); return Promise.resolve(); }} />);

    const textarea = screen.getByTestId('quick-entry-text');
    expect(screen.getByTestId('quick-entry-destination-chip')).toHaveTextContent('Today · 17 Dec');

    await user.type(textarea, 'Ask @Al');
    const mentionList = screen.getByTestId('quick-entry-mention-suggestions');
    expect(within(mentionList).queryByText('@Secret')).not.toBeInTheDocument();
    await user.click(within(mentionList).getByRole('button', { name: /@Alex/i }));
    expect(textarea).toHaveValue('Ask @Alex ');

    await user.type(textarea, '#res');
    const tagList = screen.getByTestId('quick-entry-tag-suggestions');
    await user.click(within(tagList).getByRole('button', { name: '#research' }));
    expect(textarea).toHaveValue('Ask @Alex #research ');

    // Escape dismisses without discarding draft
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('quick-entry-text')).not.toBeInTheDocument();

    // Reopen restores draft and linked mention
    await user.click(screen.getByRole('button', { name: 'Reopen' }));
    expect(screen.getByTestId('quick-entry-text')).toHaveValue('Ask @Alex #research ');
    expect(screen.getByTestId('quick-entry-linked-mentions')).toHaveTextContent('@Alex');

    // Cmd+Enter submits
    fireEvent.keyDown(screen.getByTestId('quick-entry-text'), { key: 'Enter', metaKey: true });
    expect(submitted).toHaveLength(1);
    expect(submitted[0]!.mentions).toEqual([{ handle: 'Alex', path: 'People/Alex.md' }]);
  });

  it('switches destination to a project note and preserves draft on save conflict', async () => {
    const user = userEvent.setup();
    const failSubmit = vi.fn(() => Promise.reject(new Error('The note changed on disk. Review before retrying.')));
    render(<Harness onSubmit={failSubmit} initialDate={day(2026, 11, 15)} />);

    // Historical date preselected clearly
    expect(screen.getByTestId('quick-entry-destination-chip')).toHaveTextContent('15 Dec 2026');

    // Switch to project note override
    await user.click(screen.getByTestId('quick-entry-destination-chip'));
    await user.click(screen.getByRole('tab', { name: 'Project note' }));
    await user.type(screen.getByTestId('quick-entry-note-search'), 'Sound');
    await user.click(screen.getByRole('button', { name: /Sound Atlas/i }));
    expect(screen.getByTestId('quick-entry-destination-chip')).toHaveTextContent('Sound Atlas');

    await user.type(screen.getByTestId('quick-entry-text'), 'Draft idea');
    await user.click(screen.getByTestId('quick-entry-save'));

    expect(failSubmit).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('quick-entry-error')).toHaveTextContent('changed on disk');
    // Draft stays open and intact!
    expect(screen.getByTestId('quick-entry-text')).toHaveValue('Draft idea');
  });
});
