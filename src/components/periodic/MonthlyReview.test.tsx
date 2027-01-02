import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { flushAll } from '../../lib/saving';
import { readMonthlySection, recoveryText, writeMonthlySection, type MonthlyField } from '../../lib/monthlyReview';
import { expenseText } from '../../lib/expensePhotos';
import { MonthlyReview } from './MonthlyReview';

vi.mock('../../lib/api', () => ({ readImage: vi.fn(() => Promise.resolve(new Uint8Array([1, 2, 3]).buffer)) }));

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => { vi.useRealTimers(); });
const flushDebounce = () => act(async () => { await vi.advanceTimersByTimeAsync(500); });

const NOTE = '---\ntype: monthly\n---\n\n## Month Summary\n```dataview\ntable mood\n```\n';

function fixture() {
  let disk = NOTE;
  const recover = vi.fn<(field: MonthlyField, value: string, source: string, expected: string, problem: string) => void>();
  const save = vi.fn((field: MonthlyField, value: string, expected: string) => {
    try { disk = writeMonthlySection(disk, field, value, expected); return Promise.resolve(undefined); }
    catch (err) { return Promise.resolve((err as Error).message); }
  });
  const external = (text: string) => { disk = text; };
  return { save, recover, external, read: () => disk };
}

function Page({ store, tab }: { store: ReturnType<typeof fixture>; tab: string }) {
  const [text, setText] = useState(NOTE);
  return <MonthlyReview path="month.md" text={text} tab={tab} onRecover={store.recover} onSave={async (...args) => {
    const problem = await store.save(...args);
    // NoteView refreshes from disk after a conflict too. Unedited rows see that update.
    setText(store.read());
    return problem;
  }} />;
}

it('writes an in-progress monthly reflection during continuous input and keeps the final text', async () => {
  vi.useFakeTimers();
  const store = fixture();
  render(<Page store={store} tab="Reflection" />);
  const field = screen.getByLabelText('The month in your own words');
  for (let i = 1; i <= 10; i++) {
    fireEvent.change(field, { target: { value: 'Notes ' + i } });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
  }
  expect(store.read()).toContain('Notes 10');
  fireEvent.change(field, { target: { value: 'Notes 10 complete' } });
  await flushDebounce();
  expect(store.read()).toContain('Notes 10 complete');
  expect(store.recover).not.toHaveBeenCalled();
});

it('opens editors on demand, keeps a pending area draft and reads the latest note for an unvisited area', async () => {
  const user = userEvent.setup({ delay: null });
  const store = fixture();
  const page = (tab: string, text = NOTE) =>
    <MonthlyReview path="month.md" text={text} tab={tab} onRecover={store.recover} onSave={store.save} />;
  const view = render(page('Overview'));
  expect(screen.queryAllByRole('textbox', { hidden: true })).toHaveLength(0);
  view.rerender(page('Wheel of Life'));
  expect(screen.getAllByRole('textbox', { hidden: true })).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: 'Rate Career/Work 7 out of 10' }));
  await user.type(screen.getByLabelText('Career/Work reflection'), 'First draft');
  await user.click(screen.getByRole('button', { name: 'Select Finance, not rated' }));
  view.rerender(page('Overview'));
  const outside = NOTE + '\n### Spheres of Life\n- Social: 5 — Dinner with friends.\n';
  store.external(outside);
  view.rerender(page('Wheel of Life', outside));
  await user.click(screen.getByRole('button', { name: 'Select Social, 5 out of 10' }));
  expect(screen.getByLabelText('Social reflection')).toHaveValue('Dinner with friends.');
  await user.click(screen.getByRole('button', { name: 'Select Career/Work, 7 out of 10' }));
  expect(screen.getByLabelText('Career/Work reflection')).toHaveValue('First draft');
  await flushDebounce();
  expect(await screen.findByText(/changed outside Epizen/)).toBeVisible();
  expect(store.read()).toBe(outside);
});

it('preserves drafts across tabs and saves each area without replacing other sections', async () => {
  const user = userEvent.setup({ delay: null });
  const store = fixture();
  const view = render(<Page store={store} tab="Reflection" />);
  await user.type(screen.getByLabelText('The month in your own words'), 'A month of progress.');
  view.rerender(<Page store={store} tab="Expenses" />);
  await user.type(screen.getByLabelText('Money reflection'), 'Rent and travel');
  await flushDebounce();
  await waitFor(() => expect(store.read()).toContain('Rent and travel'));
  view.rerender(<Page store={store} tab="Reflection" />);
  expect(screen.getByLabelText('The month in your own words')).toHaveValue('A month of progress.');
  await act(async () => { expect(await flushAll()).toEqual([]); });
  expect(store.read()).toContain('A month of progress.');
  view.rerender(<Page store={store} tab="Wheel of Life" />);
  await user.click(screen.getByRole('button', { name: /^Health\/Fitness/ }));
  await user.click(screen.getByRole('button', { name: 'Rate Health/Fitness 7 out of 10' }));
  await user.type(screen.getByLabelText('Health/Fitness reflection'), 'A steady month.');
  await flushDebounce();
  await waitFor(() => expect(store.read()).toContain('- Health/Fitness: 7 — A steady month.'));
  expect(store.read()).toContain('A steady month.');
  expect(store.read()).toContain('```dataview\ntable mood\n```');
});

it('keeps a conflicting draft visible and offers recovery if the page is left', async () => {
  const user = userEvent.setup({ delay: null });
  const store = fixture();
  const view = render(<Page store={store} tab="Reflection" />);
  const field = screen.getByLabelText('The month in your own words');
  await user.type(field, 'My unsaved reflection');
  store.external(`${NOTE}\n## Monthly reflection\nAnother person edited this.\n`);
  await flushDebounce();
  expect(await screen.findByText(/changed outside Epizen/)).toBeInTheDocument();
  expect(field).toHaveValue('My unsaved reflection');
  expect(store.read()).toContain('Another person edited this.');
  view.unmount();
  await waitFor(() => expect(store.recover).toHaveBeenCalled());
  const [section, value, source, expected, problem] = store.recover.mock.calls[0]!;
  expect(recoveryText(source, section, value, expected)).toContain('My unsaved reflection');
  expect(problem).toMatch(/changed outside/);
  expect(store.read()).toContain('Another person edited this.');
});

it('saves the latest draft when leaving while an earlier save is still running', async () => {
  let disk = NOTE;
  let finishFirst: (() => void) | undefined;
  const recover = vi.fn<(field: MonthlyField, value: string, source: string, expected: string, problem: string) => void>();
  const save = vi.fn(async (field: MonthlyField, value: string, expected: string) => {
    if (!finishFirst) await new Promise<void>((resolve) => { finishFirst = resolve; });
    disk = writeMonthlySection(disk, field, value, expected);
    return undefined;
  });
  const view = render(<MonthlyReview path="month.md" text={NOTE} tab="Reflection" onSave={save} onRecover={recover} />);
  const field = screen.getByLabelText('The month in your own words');
  fireEvent.change(field, { target: { value: 'First version' } });
  await flushDebounce();
  await waitFor(() => expect(finishFirst).toBeDefined());
  fireEvent.change(field, { target: { value: 'Final version' } });
  view.unmount();
  act(() => { finishFirst?.(); });
  await waitFor(() => expect(disk).toContain('Final version'));
  expect(save).toHaveBeenCalledTimes(2);
  expect(recover).not.toHaveBeenCalled();
});

it('can save twice while the parent has not yet delivered the updated note', async () => {
  const user = userEvent.setup({ delay: null });
  let disk = NOTE;
  const recover = vi.fn<(field: MonthlyField, value: string, source: string, expected: string, problem: string) => void>();
  const save = vi.fn((field: MonthlyField, value: string, expected: string) => {
    disk = writeMonthlySection(disk, field, value, expected);
    return Promise.resolve(undefined);
  });
  render(<MonthlyReview path="month.md" text={NOTE} tab="Reflection" onSave={save} onRecover={recover} />);
  const field = screen.getByLabelText('The month in your own words');
  await user.type(field, 'First');
  await flushDebounce();
  await waitFor(() => expect(disk).toContain('First'));
  await user.type(field, ' and second');
  await flushDebounce();
  await waitFor(() => expect(disk).toContain('First and second'));
  expect(recover).not.toHaveBeenCalled();
});

it('previews a local expense image and explains a missing embed', async () => {
  const text = '### Expenses\n![[budget.png]]\n![[missing.png]]\nRent and travel.\n';
  render(<MonthlyReview path="Calendar/month.md" text={text} tab="Expenses" files={[{ path: 'Calendar/budget.png', kind: 'image' }]}
    onSave={vi.fn(() => Promise.resolve(undefined))} onRecover={vi.fn()} />);
  expect(await screen.findByAltText('budget.png')).toHaveAttribute('src', expect.stringMatching(/^blob:/));
  expect(screen.getByText('Photo unavailable')).toBeInTheDocument();
  expect(screen.getByLabelText('Money reflection')).toHaveValue('Rent and travel.');
});

it('adds a selected photo without exposing image syntax, and removes only its link', async () => {
  const user = userEvent.setup({ delay: null });
  let disk = '### Expenses\n![[old.png]]\nRent and travel.\n';
  const importPhoto = vi.fn(() => Promise.resolve('Calendar/_attachments/expense-1.png'));
  const save = vi.fn((field: MonthlyField, value: string, expected: string) => {
    disk = writeMonthlySection(disk, field, value, expected);
    return Promise.resolve(undefined);
  });
  const photo = new File(['image'], 'receipt.png', { type: 'image/png' });
  Object.defineProperty(photo, 'arrayBuffer', { value: () => Promise.resolve(new Uint8Array([137, 80, 78, 71]).buffer) });
  render(<MonthlyReview path="Calendar/month.md" text={disk} tab="Expenses" files={[{ path: 'Calendar/old.png', kind: 'image' }, { path: 'Calendar/_attachments/expense-1.png', kind: 'image' }]}
    onSave={save} onRecover={vi.fn()} onImportPhoto={importPhoto} />);
  const field = screen.getByLabelText('Money reflection');
  expect(field).toHaveValue('Rent and travel.');
  await user.upload(screen.getByLabelText('Add photo'), photo);
  await waitFor(() => expect(importPhoto).toHaveBeenCalledOnce());
  expect(await screen.findByAltText('Calendar/_attachments/expense-1.png')).toBeInTheDocument();
  expect(field).toHaveValue('Rent and travel.');
  await flushDebounce();
  await waitFor(() => expect(disk).toContain('![[Calendar/_attachments/expense-1.png]]'));
  expect(disk).toContain('![[old.png]]\nRent and travel.');
  await user.click(screen.getByRole('button', { name: 'Remove photo 2' }));
  await flushDebounce();
  await waitFor(() => expect(disk).not.toContain('![[old.png]]'));
  expect(disk).toContain('![[Calendar/_attachments/expense-1.png]]');
  expect(disk).toContain('Rent and travel.');
});

it('keeps text intact when a photo cannot be imported', async () => {
  const user = userEvent.setup({ delay: null });
  expect(expenseText(readMonthlySection('### Expenses\nKeep my words.\n', 'expenses').value)).toBe('Keep my words.');
  const photo = new File(['bad'], 'bad.png', { type: 'image/png' });
  Object.defineProperty(photo, 'arrayBuffer', { value: () => Promise.resolve(new Uint8Array([1, 2]).buffer) });
  render(<MonthlyReview path="month.md" text={'### Expenses\nKeep my words.\n'} tab="Expenses" onSave={vi.fn(() => Promise.resolve(undefined))}
    onRecover={vi.fn()} onImportPhoto={() => Promise.reject(new Error('That photo could not be read.'))} />);
  expect(screen.getByLabelText('Money reflection')).toHaveValue('Keep my words.');
  await user.upload(screen.getByLabelText('Add photo'), photo);
  expect(await screen.findByText('That photo could not be read.')).toBeInTheDocument();
  expect(screen.getByLabelText('Money reflection')).toHaveValue('Keep my words.');
});

it('finishes linking a selected photo when the user leaves during the import', async () => {
  const user = userEvent.setup({ delay: null });
  let finish: ((path: string) => void) | undefined;
  let disk = '### Expenses\nKeep my words.\n';
  const photo = new File(['image'], 'receipt.png', { type: 'image/png' });
  Object.defineProperty(photo, 'arrayBuffer', { value: () => Promise.resolve(new Uint8Array([137, 80, 78, 71]).buffer) });
  const save = vi.fn((field: MonthlyField, value: string, expected: string) => {
    disk = writeMonthlySection(disk, field, value, expected);
    return Promise.resolve(undefined);
  });
  const recover = vi.fn();
  const view = render(<MonthlyReview path="month.md" text={disk} tab="Expenses" onSave={save} onRecover={recover}
    onImportPhoto={() => new Promise((resolve) => { finish = resolve; })} />);
  await user.upload(screen.getByLabelText('Add photo'), photo);
  await waitFor(() => expect(finish).toBeDefined());
  view.unmount();
  act(() => { finish?.('Calendar/_attachments/expense-1.png'); });
  await waitFor(() => expect(disk).toContain('![[Calendar/_attachments/expense-1.png]]'));
  expect(disk).toContain('Keep my words.');
  expect(recover).not.toHaveBeenCalled();
});

it('prevents removing the wrong photo while a new one is being added', async () => {
  const user = userEvent.setup({ delay: null });
  let finish: ((path: string) => void) | undefined;
  const photo = new File(['image'], 'receipt.png', { type: 'image/png' });
  Object.defineProperty(photo, 'arrayBuffer', { value: () => Promise.resolve(new Uint8Array([137, 80, 78, 71]).buffer) });
  render(<MonthlyReview path="month.md" text={'### Expenses\n![[old.png]]\nText.\n'} tab="Expenses" files={[{ path: 'old.png', kind: 'image' }]}
    onSave={vi.fn(() => Promise.resolve(undefined))} onRecover={vi.fn()} onImportPhoto={() => new Promise((resolve) => { finish = resolve; })} />);
  await user.upload(screen.getByLabelText('Add photo'), photo);
  await waitFor(() => expect(finish).toBeDefined());
  expect(screen.getByRole('button', { name: 'Remove photo 1' })).toBeDisabled();
  act(() => { finish?.('expense-1.png'); });
  await waitFor(() => expect(screen.getByRole('button', { name: 'Remove photo 2' })).toBeEnabled());
});

it('retains an imported photo in the recovery draft when the note changes outside the app', async () => {
  const user = userEvent.setup({ delay: null });
  const original = '### Expenses\nKeep my words.\n';
  let disk = original;
  const photo = new File(['image'], 'receipt.png', { type: 'image/png' });
  Object.defineProperty(photo, 'arrayBuffer', { value: () => Promise.resolve(new Uint8Array([137, 80, 78, 71]).buffer) });
  const recover = vi.fn<(field: MonthlyField, value: string, source: string, expected: string, problem: string) => void>();
  const save = (field: MonthlyField, value: string, expected: string) => {
    try { disk = writeMonthlySection(disk, field, value, expected); return Promise.resolve(undefined); }
    catch (err) { return Promise.resolve((err as Error).message); }
  };
  const view = render(<MonthlyReview path="month.md" text={original} tab="Expenses" onSave={save} onRecover={recover}
    onImportPhoto={() => Promise.resolve('Calendar/_attachments/expense-1.png')} />);
  await user.upload(screen.getByLabelText('Add photo'), photo);
  await screen.findByText('Photo unavailable');
  disk = disk.replace('Keep my words.', 'Outside edit.');
  await flushDebounce();
  expect(await screen.findByText(/changed outside Epizen/)).toBeInTheDocument();
  expect(disk).toContain('Outside edit.');
  view.unmount();
  await waitFor(() => expect(recover).toHaveBeenCalled());
  const [section, value, source, expected] = recover.mock.calls[0]!;
  expect(recoveryText(source, section, value, expected)).toContain('![[Calendar/_attachments/expense-1.png]]');
});

it('saves the total and reflection together and keeps decisions and wheel ratings independent', async () => {
  const user = userEvent.setup({ delay: null });
  const store = fixture();
  const view = render(<Page store={store} tab="Expenses" />);
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  await user.type(screen.getByLabelText('Money reflection'), 'Rent and groceries.');
  await user.type(screen.getByLabelText('Amount spent'), '150,000');
  await user.type(screen.getByLabelText('Spending currency'), 'RUB');
  await flushDebounce();
  await waitFor(() => expect(store.read()).toContain('**Amount:** 150000\n**Currency:** RUB'));
  await waitFor(() => expect(store.read()).toContain('Rent and groceries.'));
  view.rerender(<Page store={store} tab="Decisions" />);
  await user.type(screen.getByLabelText('Decisions'), 'Choose a quieter place.');
  await flushDebounce();
  await waitFor(() => expect(store.read()).toContain('## Decisions\nChoose a quieter place.'));
  view.rerender(<Page store={store} tab="Wheel of Life" />);
  await user.click(screen.getByRole('button', { name: 'Rate Career/Work 8 out of 10' }));
  expect(screen.getByRole('button', { name: 'Select Career/Work, 8 out of 10' })).toHaveAttribute('aria-pressed', 'true');
  await user.click(screen.getByRole('button', { name: 'Select Finance, not rated' }));
  await user.click(screen.getByRole('button', { name: 'Rate Finance 0 out of 10' }));
  expect(screen.getByRole('button', { name: 'Select Finance, 0 out of 10' })).toHaveAttribute('aria-pressed', 'true');
});

it('keeps both drafts when the spending amount is invalid and saves both after correction', async () => {
  const user = userEvent.setup({ delay: null });
  const store = fixture();
  render(<Page store={store} tab="Expenses" />);
  const editor = within(screen.getByRole('region', { name: 'Monthly expenses' }));
  await user.type(editor.getByLabelText('Money reflection'), 'Unexpected repair');
  await user.type(editor.getByLabelText('Amount spent'), 'invalid');
  await flushDebounce();
  await waitFor(() => expect(editor.getByRole('status')).toHaveTextContent(/amount/i));
  expect(store.read()).not.toContain('**Amount:** invalid');
  await user.clear(editor.getByLabelText('Amount spent'));
  await user.type(editor.getByLabelText('Amount spent'), '45');
  await flushDebounce();
  await waitFor(() => expect(store.read()).toContain('Unexpected repair'));
  await waitFor(() => expect(store.read()).toContain('**Amount:** 45'));
});

it('preserves a trailing paragraph break while the monthly reflection autosaves', async () => {
  const store = fixture();
  render(<Page store={store} tab="Reflection" />);
  const field = screen.getByLabelText('The month in your own words');
  fireEvent.change(field, { target: { value: 'First paragraph.\n\n' } });
  await flushDebounce();
  await screen.findByText('Saved');
  expect(store.read()).toContain('First paragraph.');
  expect(field).toHaveValue('First paragraph.\n\n');
  expect(store.save).toHaveBeenCalledTimes(1);
});

it('opens all eight editable comments without saving and returns to the last selected sphere', async () => {
  const user = userEvent.setup();
  const text = NOTE + '\n### Spheres of Life\n- Career/Work: 8 — A new role.\n- Finance: 0 — Starting over.\n\n## Life area: Social\n**Rating:** 9 / 10\n\nA long walk.\n\nDinner with friends.\n';
  const save = vi.fn();
  render(<MonthlyReview path="2026-12.md" text={text} tab="Wheel of Life" onSave={save} onRecover={vi.fn()} />);
  const button = screen.getByRole('button', { name: 'Show all comments', expanded: false });
  expect(screen.getAllByRole('textbox')).toHaveLength(1);
  await user.click(button);
  expect(button).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getAllByRole('textbox')).toHaveLength(8);
  expect(screen.getByLabelText('Career/Work reflection')).toHaveValue('A new role.');
  expect(screen.getByLabelText('Finance reflection')).toHaveValue('Starting over.');
  expect(screen.getByLabelText('Social reflection')).toHaveValue('A long walk.\n\nDinner with friends.');
  expect(screen.getByLabelText('Spiritual reflection')).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Change Finance rating, 0 out of 10' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Change Spiritual rating, not rated' })).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Select Finance, 0 out of 10' }));
  expect(screen.getByLabelText('Finance reflection')).toHaveFocus();
  await user.click(screen.getByRole('button', { name: 'Social, 9 out of 10' }));
  expect(screen.getByLabelText('Social reflection')).toHaveFocus();
  await user.click(screen.getByRole('button', { name: 'Hide comments' }));
  expect(screen.getAllByRole('textbox')).toEqual([screen.getByLabelText('Social reflection')]);
  expect(save).not.toHaveBeenCalled();
});

it('keeps unsaved comments and ratings in a single draft through switching views and tabs', async () => {
  const user = userEvent.setup();
  const store = fixture();
  const view = render(<Page store={store} tab="Wheel of Life" />);
  await user.click(screen.getByRole('button', { name: 'Rate Career/Work 7 out of 10' }));
  const career = screen.getByLabelText('Career/Work reflection');
  fireEvent.change(career, { target: { value: 'A new project.' } });
  await user.click(screen.getByRole('button', { name: 'Show all comments' }));
  expect(screen.getByLabelText('Career/Work reflection')).toHaveValue('A new project.');
  const change = screen.getByRole('button', { name: 'Change Health/Fitness rating, not rated' });
  await user.click(change);
  await user.keyboard('{Escape}');
  expect(change).toHaveAttribute('aria-expanded', 'false');
  await user.click(change);
  await user.click(screen.getByRole('button', { name: 'Rate Health/Fitness 6 out of 10' }));
  expect(screen.getByRole('button', { name: 'Select Health/Fitness, 6 out of 10' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.change(screen.getByLabelText('Health/Fitness reflection'), { target: { value: 'Swimming twice a week.' } });
  await user.click(screen.getByRole('button', { name: 'Hide comments' }));
  expect(screen.getByRole('textbox')).toHaveValue('Swimming twice a week.');
  view.rerender(<Page store={store} tab="Decisions" />);
  await waitFor(() => {
    expect(store.read()).toContain('- Career/Work: 7 — A new project.');
    expect(store.read()).toContain('- Health/Fitness: 6 — Swimming twice a week.');
  });
  view.rerender(<Page store={store} tab="Wheel of Life" />);
  await user.click(screen.getByRole('button', { name: 'Show all comments' }));
  expect(screen.getByLabelText('Career/Work reflection')).toHaveValue('A new project.');
  expect(store.read().startsWith(NOTE)).toBe(true);
  expect(store.recover).not.toHaveBeenCalled();
});

it('keeps a conflicted comment for recovery while another sphere saves normally', async () => {
  const user = userEvent.setup();
  const store = fixture();
  const view = render(<Page store={store} tab="Wheel of Life" />);
  await user.click(screen.getByRole('button', { name: 'Show all comments' }));
  await user.click(screen.getByRole('button', { name: 'Change Finance rating, not rated' }));
  await user.click(screen.getByRole('button', { name: 'Rate Finance 4 out of 10' }));
  fireEvent.change(screen.getByLabelText('Finance reflection'), { target: { value: 'Keep my draft.' } });
  store.external(NOTE + '\n### Spheres of Life\n- Finance: 5 — Outside change.\n');
  expect(await screen.findByText(/changed outside Epizen/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Change Social rating, not rated' }));
  await user.click(screen.getByRole('button', { name: 'Rate Social 8 out of 10' }));
  await waitFor(() => expect(store.read()).toContain('- Social: 8'));
  expect(store.read()).toContain('Outside change.');
  await user.click(screen.getByRole('button', { name: 'Hide comments' }));
  await user.click(screen.getByRole('button', { name: 'Finance, 4 out of 10, not saved' }));
  expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible();
  expect(screen.getByLabelText('Finance reflection')).toHaveValue('Keep my draft.');
  view.unmount();
  await waitFor(() => expect(store.recover).toHaveBeenCalledWith(
    'sphere:Finance', expect.stringContaining('Keep my draft.'), expect.any(String), expect.any(String), expect.stringMatching(/changed outside Epizen/),
  ));
});
