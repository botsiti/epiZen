import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { readBase, type VaultFile } from '../../lib/api';
import { FileFinder } from './FileFinder';
import { SearchVaultContext } from './searchContext';
import { NoteMarkdown } from '../NoteMarkdown';

vi.mock('../../lib/api', () => ({ readBase: vi.fn().mockResolvedValue('some base yaml'), readCanvasText: vi.fn().mockRejectedValue(new Error('Invalid canvas')) }));
const files: VaultFile[] = [{ path: 'Projects/Review.md', kind: 'note' }, { path: 'Archive/Review.md', kind: 'note' }, { path: 'Board.canvas', kind: 'attachment' }];
const texts = new Map([['Projects/Review.md', '- [ ] Check draft'], ['Archive/Review.md', '- [ ] Check draft']]);
const vault = { files, texts, root: '/vault', exclusions: ['Archive'] };

it('opens an operator result, recalls a query, and keeps unreadable files searchable by name', async () => {
  const user = userEvent.setup(), open = vi.fn(), remember = vi.fn();
  render(<FileFinder {...vault} recent={[]} mode="search" history={['task-todo:draft']} onOpen={open} onRemember={remember} onClose={vi.fn()} />);
  const input = screen.getByRole('searchbox');
  expect(input).toHaveFocus();
  await user.click(screen.getByRole('button', { name: 'task-todo:draft' }));
  expect(screen.getByRole('button', { name: /Projects\/Review.md/ })).toBeVisible();
  expect(screen.queryByText('Archive/Review.md')).not.toBeInTheDocument();
  await user.keyboard('{Enter}');
  expect(open).toHaveBeenCalledWith('Projects/Review.md');
  expect(remember).toHaveBeenCalledWith('task-todo:draft');
  await user.clear(input); await user.type(input, 'content:plan');
  expect(await screen.findByText(/could only be searched by filename/)).toBeVisible();
  await user.clear(input); await user.type(input, 'file:canvas');
  expect(screen.getByRole('button', { name: 'Board.canvas' })).toBeVisible();
});

it('renders a live query in reading view, opens its exact vault path, and leaves the source readable when disabled', async () => {
  const open = vi.fn();
  const note = <NoteMarkdown path="Nested/Plan.md" files={files} onOpenLink={open} body={'Intro\n\n```query\npath:Projects task-todo:draft\n```'} />;
  const { rerender } = render(<SearchVaultContext value={vault}>{note}</SearchVaultContext>);
  const region = screen.getByRole('region', { name: /Search results/ });
  await userEvent.click(within(region).getByRole('link', { name: 'Projects/Review.md' }));
  expect(open).toHaveBeenCalledWith('/Projects/Review.md', 'Nested/Plan.md', false);
  rerender(<SearchVaultContext value={undefined}>{note}</SearchVaultContext>);
  expect(screen.getByText('Intro')).toBeVisible();
  expect(screen.getByText('path:Projects task-todo:draft')).toBeVisible();
  expect(screen.queryByRole('region')).toBeNull();
});

it('starts no workers for an empty search or Recent files in a large vault', async () => {
  const worker = vi.fn();
  vi.stubGlobal('Worker', worker);
  try {
    const many: VaultFile[] = Array.from({ length: 510 }, (_, i) => ({ path: i + '.md', kind: 'note' }));
    const props = { ...vault, files: many, recent: ['0.md'], onOpen: vi.fn(), onClose: vi.fn() };
    const { rerender } = render(<FileFinder {...props} mode="search" />);
    rerender(<FileFinder {...props} mode="recent" />);
    await userEvent.type(screen.getByRole('searchbox'), '0');
    expect(screen.getByRole('button', { name: '0.md' })).toBeVisible();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(worker).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});

it('isolates a regex even in a small vault, terminates a stuck worker, and recovers on the next search', async () => {
  vi.useFakeTimers();
  const terminate = vi.fn(), post = vi.fn();
  vi.stubGlobal('Worker', class { terminate = terminate; postMessage = post; });
  try {
    render(<FileFinder {...vault} files={files.slice(0, 2)} recent={[]} mode="search" initialQuery="file:/Review/" onOpen={vi.fn()} onClose={vi.fn()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(75); });
    expect(post).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(terminate).toHaveBeenCalledOnce();
    expect(screen.getByText(/Search took too long/)).toBeVisible();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'file:Review' } });
    expect(screen.getByRole('button', { name: 'Projects/Review.md' })).toBeVisible();
  } finally { vi.unstubAllGlobals(); vi.useRealTimers(); }
});

it('treats a folder name literally and searches only its descendants, even with OR filters', async () => {
  const folder = 'Study/"Art" [v2].+(2026)';
  const inside = folder + '/Nested/Meeting.md', outside = folder + ' Archive/Meeting.md', base = folder + '/Board.base';
  const files: VaultFile[] = [{ path: inside, kind: 'note' }, { path: outside, kind: 'note' },
    { path: base, kind: 'base' }, { path: folder + ' Archive/Outside.base', kind: 'base' }];
  const open = vi.fn(), user = userEvent.setup();
  vi.mocked(readBase).mockClear();
  render(<FileFinder mode="search" folder={folder} files={files} texts={new Map([[inside, 'hello'], [outside, 'hello']])} root="/vault" recent={[]} onOpen={open} onClose={vi.fn()} />);
  const input = screen.getByRole('searchbox', { name: 'Search in “' + folder + '”' });
  await user.type(input, 'content:hello OR file:Board');
  expect(screen.getByText(inside)).toBeVisible();
  expect(screen.getByRole('button', { name: base })).toBeVisible();
  expect(screen.queryByText(outside)).toBeNull();
  expect(readBase).toHaveBeenCalledExactlyOnceWith('/vault', base);
  await user.click(screen.getByText(inside));
  expect(open).toHaveBeenCalledWith(inside);
});

it('drops the previous worker response after moving on to a new filename query', async () => {
  vi.useFakeTimers();
  let delayed!: (response: MessageEvent) => void;
  vi.stubGlobal('Worker', class {
    terminate() {}
    postMessage() {}
    set onmessage(callback: (response: MessageEvent) => void) { delayed = callback; }
  });
  try {
    const remember = vi.fn();
    render(<FileFinder {...vault} recent={[]} mode="search" initialQuery="file:/Review/" onOpen={vi.fn()} onRemember={remember} onClose={vi.fn()} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(75); });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'canvas' } });
    act(() => delayed(new MessageEvent('message', { data: { matches: [{ path: 'Projects/Review.md', snippets: [], nameMarks: [] }] } })));
    expect(screen.getByRole('button', { name: 'Board.canvas' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Projects/Review.md' })).toBeNull();
    expect(remember).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); vi.useRealTimers(); }
});

it('searches descendants by filename and content and reads bases only within the selected folder', async () => {
  vi.mocked(readBase).mockClear().mockResolvedValueOnce('needle in a base');
  const files: VaultFile[] = [
    { kind: 'note', path: 'Study/Nested/Essay.md' },
    { kind: 'note', path: 'Study/Needle.md' },
    { kind: 'note', path: 'Study Archive/Needle.md' },
    { kind: 'base', path: 'Study/Topics.base' },
    { kind: 'base', path: 'Study Archive/Outside.base' },
  ];
  const open = vi.fn();
  render(<FileFinder mode="search" folder="Study" root="/vault" files={files}
    texts={new Map([['Study/Nested/Essay.md', 'a needle in the text']])} recent={[]} onOpen={open} onClose={vi.fn()} />);
  const user = userEvent.setup();
  const input = screen.getByRole('searchbox', { name: 'Search in “Study”' });
  expect(input).toHaveFocus();
  await user.type(input, 'needle');
  expect(screen.getByText('Study/Nested/Essay.md')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Study/Needle.md' })).toBeVisible();
  expect(await screen.findByRole('button', { name: /Study\/Topics.base/ })).toBeVisible();
  expect(screen.queryByRole('button', { name: /Study Archive/ })).not.toBeInTheDocument();
  expect(readBase).toHaveBeenCalledExactlyOnceWith('/vault', 'Study/Topics.base');
  await user.clear(input);
  await user.type(input, 'Study');
  expect(screen.queryByRole('button', { name: 'Study/Needle.md' })).toBeNull();
  await user.clear(input);
  await user.type(input, 'Essay{Enter}');
  expect(open).toHaveBeenCalledExactlyOnceWith('Study/Nested/Essay.md');
});

it('counts and copies all matched files while paging snippets and preserving jump locations', async () => {
  const user = userEvent.setup();
  const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
  const files: VaultFile[] = Array.from({ length: 53 }, (_, i) => ({ path: 'Example ' + i + '.md', kind: 'note' }));
  const texts = new Map(files.map(({ path }, i) => [path, 'Title\nSee reference ' + i]));
  const open = vi.fn();
  try {
    render(<FileFinder mode="search" root="/vault" recent={[]} files={files} texts={texts}
      onOpen={open} onClose={vi.fn()} initialQuery="content:reference" />);
    expect(screen.getByText('53 files')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Example 52.md' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Copy results' }));
    expect(write).toHaveBeenCalledWith(files.map(({ path }) => '- [[' + path + ']]').join('\n'));
    await user.click(screen.getByRole('button', { name: 'Show more files' }));
    expect(screen.queryByRole('button', { name: 'Show more files' })).toBeNull();
    await user.click(screen.getByRole('button', { name: /See reference 52/ }));
    expect(open).toHaveBeenCalledWith('Example 52.md', { line: 2, column: 4, length: 9 });
  } finally { write.mockRestore(); }
});

it('keeps loaded Base text on an unrelated note save and refreshes it when the Base changes', async () => {
  vi.mocked(readBase).mockClear().mockResolvedValueOnce('needle first').mockResolvedValueOnce('needle second');
  const base: VaultFile = { path: 'Projects.base', kind: 'base', modified: 4 };
  const editor: VaultFile = { path: 'Log.md', kind: 'note', modified: 3 };
  const props = { mode: 'search' as const, initialQuery: 'content:needle', root: '/vault', recent: [], onOpen: vi.fn(), onClose: vi.fn() };
  const { rerender } = render(<FileFinder {...props} files={[base, editor]} texts={new Map()} />);
  expect(await screen.findByRole('button', { name: /needle first/ })).toBeVisible();
  rerender(<FileFinder {...props} files={[base, { ...editor, modified: 5 }]} texts={new Map([['Log.md', 'Edited']])} />);
  expect(readBase).toHaveBeenCalledOnce();
  rerender(<FileFinder {...props} files={[{ ...base, modified: 6 }, editor]} texts={new Map()} />);
  expect(await screen.findByRole('button', { name: /needle second/ })).toBeVisible();
  expect(readBase).toHaveBeenCalledTimes(2);
});

it('widens filename-only searches to the body and keeps source locations after cleaning the preview', async () => {
  const user = userEvent.setup();
  const open = vi.fn();
  const path = 'Draft.md';
  const text = '==Tags:== #other\n<span style="background:#ADCCFFA6">Bright</span> morning';
  render(<FileFinder mode="search" root="/demo" files={[{ path, kind: 'note' }]}
    texts={new Map([[path, text]])} recent={[]} onOpen={open} onClose={vi.fn()} />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'morning' } });
  await user.click(await screen.findByRole('button', { name: 'Search file contents' }));
  const snippet = await screen.findByRole('button', { name: 'Bright morning' });
  await user.click(snippet);
  expect(open).toHaveBeenCalledWith(path, { line: 2, column: text.split('\n')[1]!.indexOf('morning'), length: 7 });
});
