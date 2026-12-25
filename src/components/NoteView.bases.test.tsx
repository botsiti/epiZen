import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { readNote } from '../lib/api';
import { NoteView } from './NoteView';
import { BasesProvider } from './bases/context';

vi.mock('../lib/api', () => ({ readNote: vi.fn(), writeNote: vi.fn(), readImage: vi.fn() }));

it('does not render the reading-mode Add table button or inline base builder while keeping embedded bases working', async () => {
  const initial = [
    '---',
    'title: "My music"',
    '---',
    'Keep [[links]]',
    '',
    '```base',
    'views:',
    '  - type: table',
    '    name: Albums',
    '```',
    '',
  ].join('\n');
  vi.mocked(readNote).mockResolvedValue(initial);

  render(
    <BasesProvider
      files={[{ path: 'music.md', kind: 'note' }]}
      texts={new Map([['music.md', initial]])}
      onRefresh={vi.fn()}
    >
      <NoteView
        path="music.md"
        basesEnabled
        files={[{ path: 'music.md', kind: 'note' }]}
        editing={false}
        onEditingChange={vi.fn()}
        onRename={vi.fn()}
        onSaved={vi.fn()}
        onUnsaved={vi.fn()}
        linkTargets={[]}
        onOpenLink={vi.fn()}
        onOpenNote={vi.fn()}
        onOpenPeriod={vi.fn()}
        onQuestToggle={vi.fn()}
        onQuestProgress={vi.fn()}
        onQuestChange={vi.fn().mockResolvedValue(undefined)}
        onStartTimer={vi.fn()}
        onTaskChanged={vi.fn()}
        onDeleteDailyTask={vi.fn()}
      />
    </BasesProvider>,
  );

  await screen.findByTestId('note');
  expect(screen.queryByTestId('add-table')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Add table' })).toBeNull();
  expect(screen.queryByTestId('table-builder')).toBeNull();
  // Embedded ```base blocks continue to render in reading mode.
  expect(await screen.findByText('1 note')).toBeInTheDocument();
});
