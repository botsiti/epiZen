import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import { BasesProvider, useBases } from './context';

function TableProbe() {
  const data = useBases();
  return <output>{data?.getRows().map((row) => row.properties.title).join(',')}</output>;
}

it('indexes on first table use, shares rows, and refreshes changed note contents', () => {
  const files: VaultFile[] = [{ path: 'Notes.md', kind: 'note' }];
  const first = new Map([['Notes.md', '---\ntitle: First\n---']]);
  const read = vi.spyOn(first, 'get');
  const content = (texts: Map<string, string>, tables: boolean, enabled = true) => (
    <BasesProvider files={files} texts={texts} onRefresh={async () => {}} enabled={enabled}>
      {tables ? <><TableProbe /><TableProbe /></> : <p>Ordinary note</p>}
    </BasesProvider>
  );
  const { rerender } = render(content(first, false));
  expect(read).not.toHaveBeenCalled();
  rerender(content(first, true, false));
  expect(read).not.toHaveBeenCalled();
  rerender(content(first, true));
  expect(screen.getAllByText('First')).toHaveLength(2);
  expect(read).toHaveBeenCalledTimes(1);
  rerender(content(new Map([['Notes.md', '---\ntitle: Revised\n---']]), true));
  expect(screen.getAllByText('Revised')).toHaveLength(2);
});
