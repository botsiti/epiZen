import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  beginHotkeyCapture,
  endHotkeyCapture,
  getGlobalCaptureShortcut,
  onHotkeyCaptured,
  setGlobalCaptureShortcut,
} from '../../lib/api';
import { DEFAULT_FILE_KEYS } from './fileShortcuts';
import { SHORTCUT_REFERENCE, type ShortcutReferenceItem } from './shortcuts';
import { ShortcutReference } from './ShortcutReference';

vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return {
    ...actual,
    getGlobalCaptureShortcut: vi.fn(),
    setGlobalCaptureShortcut: vi.fn(),
    beginHotkeyCapture: vi.fn(),
    endHotkeyCapture: vi.fn(),
    onHotkeyCaptured: vi.fn(),
  };
});

let nativeCaptureHandler: ((payload: { sessionId: number; shortcut: string }) => void) | undefined;
const unlistenNative = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  nativeCaptureHandler = undefined;
  vi.mocked(getGlobalCaptureShortcut).mockResolvedValue('Cmd+Shift+Space');
  vi.mocked(setGlobalCaptureShortcut).mockResolvedValue('Cmd+Shift+Space');
  vi.mocked(beginHotkeyCapture).mockResolvedValue(42);
  vi.mocked(endHotkeyCapture).mockResolvedValue(undefined);
  vi.mocked(onHotkeyCaptured).mockImplementation((cb) => {
    nativeCaptureHandler = cb;
    return Promise.resolve(unlistenNative);
  });
});

describe('ShortcutReference hotkey capture filter', () => {
  it('supports keyboard-only capture start, ignores lone modifiers/IME, cancels on Escape/Tab/blur, and matches ⌘ ; fixture', async () => {
    const user = userEvent.setup();
    const fixtureShortcuts: readonly ShortcutReferenceItem[] = [
      ...SHORTCUT_REFERENCE,
      { group: 'Markdown', label: 'Add file property', keys: '⌘ ;', chords: ['⌘;'] },
    ];

    render(<ShortcutReference shortcuts={fixtureShortcuts} />);
    const search = screen.getByRole('searchbox', { name: 'Filter shortcuts' });
    const trigger = screen.getByRole('button', { name: 'Filter by hotkey' });

    // Keyboard-only activation
    trigger.focus();
    await user.keyboard('{Enter}');
    const pill = screen.getByTestId('hotkey-capture-pill');
    expect(pill).toHaveTextContent('Press hotkey…');
    expect(pill).toHaveAttribute('data-recording-shortcut', 'true');
    expect(pill).toHaveFocus();
    expect(beginHotkeyCapture).toHaveBeenCalledTimes(1);

    // Lone modifier and IME composition are ignored
    fireEvent.keyDown(window, { key: 'Meta', metaKey: true });
    fireEvent.keyDown(window, { key: 'k', metaKey: true, isComposing: true });
    expect(screen.getByTestId('hotkey-capture-pill')).toBeVisible();

    // Escape cancels capture and releases native lease
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('hotkey-capture-pill')).toBeNull();
    expect(endHotkeyCapture).toHaveBeenCalledWith(42);

    // Plain Tab cancels capture without preventing default
    await user.click(screen.getByRole('button', { name: 'Filter by hotkey' }));
    const tabEvent = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true });
    window.dispatchEvent(tabEvent);
    expect(tabEvent.defaultPrevented).toBe(false);
    await waitFor(() => expect(screen.queryByTestId('hotkey-capture-pill')).toBeNull());

    // Blur cancels capture
    await user.click(screen.getByRole('button', { name: 'Filter by hotkey' }));
    fireEvent.blur(screen.getByTestId('hotkey-capture-pill'));
    expect(screen.queryByTestId('hotkey-capture-pill')).toBeNull();

    // Capture ⌘ ; using physical Semicolon fallback (e.g. non-Latin keyboard layout)
    await user.click(screen.getByRole('button', { name: 'Filter by hotkey' }));
    fireEvent.keyDown(window, { key: 'ж', code: 'Semicolon', metaKey: true });

    const chip = screen.getByTestId('hotkey-filter-chip');
    expect(chip).toHaveTextContent('⌘ ;');
    expect(screen.getByText('Add file property')).toBeVisible();
    expect(screen.queryByText('New tab')).toBeNull();
    expect(screen.getByTestId('hotkey-filter-announcement')).toHaveTextContent('Filtering by ⌘ ;');
    await waitFor(() => expect(search).toHaveFocus());

    // Remove via × button
    await user.click(screen.getByRole('button', { name: 'Remove hotkey filter ⌘ ;' }));
    expect(screen.queryByTestId('hotkey-filter-chip')).toBeNull();
    expect(screen.getByText('New tab')).toBeVisible();
  });

  it('matches aliases, digit ranges, modified Tab, intersects with text query, shows empty state, and removes chip on empty Backspace', async () => {
    const user = userEvent.setup();
    render(<ShortcutReference />);
    const search = screen.getByRole('searchbox', { name: 'Filter shortcuts' });

    // Modified Tab (⌃⇧Tab) matches Previous tab
    await user.click(screen.getByRole('button', { name: 'Filter by hotkey' }));
    fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true, shiftKey: true });
    expect(screen.getByTestId('hotkey-filter-chip')).toHaveTextContent('⌃⇧ Tab');
    expect(screen.getByText('Previous tab')).toBeVisible();
    expect(screen.queryByText('Next tab')).toBeNull();

    // Clear with plain Backspace in empty search input
    search.focus();
    await user.keyboard('{Backspace}');
    expect(screen.queryByTestId('hotkey-filter-chip')).toBeNull();

    // Digit range ⌥⌘3 matches Go to tab 1–8
    await user.click(screen.getByRole('button', { name: 'Filter by hotkey' }));
    fireEvent.keyDown(window, { key: '3', code: 'Digit3', altKey: true, metaKey: true });
    expect(screen.getByText('Go to tab 1–8')).toBeVisible();

    // Intersecting with non-matching free text yields No shortcuts match
    await user.type(search, 'sidebar');
    expect(screen.getByText(/No shortcuts match/)).toBeVisible();

    // Backspace when input is non-empty edits text rather than dropping the chip
    await user.keyboard('{Backspace}');
    expect(screen.getByTestId('hotkey-filter-chip')).toBeVisible();

    // Clear text and capture an unbound chord alone -> No shortcuts match
    await user.clear(search);
    await user.click(screen.getByTestId('hotkey-filter-clear'));
    await user.click(screen.getByRole('button', { name: 'Filter by hotkey' }));
    fireEvent.keyDown(window, { key: ';', code: 'Semicolon', metaKey: true });
    expect(screen.getByText(/No shortcuts match ⌘ ;/)).toBeVisible();
  });

  it('keeps filter state independent of FileHotkeys row recorder and forwards native Quick Entry chords', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<ShortcutReference fileKeys={DEFAULT_FILE_KEYS} onSave={onSave} />);

    // Wait for saved global Quick Entry shortcut to load
    await waitFor(() => expect(screen.getByTestId('global-capture-shortcut-input')).toHaveValue('Cmd+Shift+Space'));

    // Start filter capture and receive forwarded native Quick Entry shortcut
    await user.click(screen.getByRole('button', { name: 'Filter by hotkey' }));
    await waitFor(() => expect(nativeCaptureHandler).toBeDefined());
    act(() => {
      nativeCaptureHandler?.({ sessionId: 42, shortcut: 'Cmd+Shift+Space' });
    });
    expect(screen.getByTestId('hotkey-filter-chip')).toHaveTextContent('⇧⌘ Space');
    expect(screen.getByText('Global Quick Entry', { selector: 'dt' })).toBeVisible();

    // Clear filter, apply ⇧⌘R filter, then open row recorder without losing filter
    await user.click(screen.getByTestId('hotkey-filter-clear'));
    await user.click(screen.getByRole('button', { name: 'Filter by hotkey' }));
    fireEvent.keyDown(window, { key: 'r', code: 'KeyR', shiftKey: true, metaKey: true });
    expect(screen.getByText('Reveal current file in navigation')).toBeVisible();

    const addRowBtn = screen.getByRole('button', { name: 'Add shortcut for Reveal current file in navigation' });
    await user.click(addRowBtn);
    expect(addRowBtn).toHaveAttribute('data-recording-shortcut', 'true');
    // Filter chip remains intact while row recorder is active
    expect(screen.getByTestId('hotkey-filter-chip')).toHaveTextContent('⇧⌘ R');
    fireEvent.keyDown(addRowBtn, { key: 'Escape' });
    expect(screen.getByTestId('hotkey-filter-chip')).toHaveTextContent('⇧⌘ R');
  });

  it('lists and filters ⌥⌘P for peeking links in the floating note editor', async () => {
    const user = userEvent.setup();
    render(<ShortcutReference />);

    await user.click(screen.getByRole('button', { name: 'Filter by hotkey' }));
    fireEvent.keyDown(window, { key: 'p', code: 'KeyP', altKey: true, metaKey: true });

    expect(screen.getByTestId('hotkey-filter-chip')).toHaveTextContent('⌥⌘ P');
    expect(screen.getByText('Peek link in floating editor')).toBeVisible();
    expect(screen.queryByText('Show commands')).toBeNull();
  });

  it('lists configurable Toggle Navigator mode and Focus Navigator filter hotkeys and filters them by chord', async () => {
    const user = userEvent.setup();
    render(<ShortcutReference fileKeys={DEFAULT_FILE_KEYS} />);

    expect(screen.getByText('Toggle Navigator mode')).toBeVisible();
    expect(screen.getByText('Focus Navigator filter')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Filter by hotkey' }));
    fireEvent.keyDown(window, { key: 'f', code: 'KeyF', altKey: true, metaKey: true });
    expect(screen.getByText('Focus Navigator filter')).toBeVisible();
    expect(screen.queryByText('Toggle Navigator mode')).toBeNull();
  });
});

it('matches a highlighter by its physical Option key and protects workspace shortcuts', async () => {
  const user = userEvent.setup();
  const onSave = vi.fn().mockResolvedValue(undefined);
  render(<ShortcutReference onSave={onSave} />);
  await user.click(screen.getByRole('button', { name: 'Filter by hotkey' }));
  fireEvent.keyDown(window, { key: '£', code: 'Digit3', altKey: true });
  expect(screen.getByText('Highlighter · Blue')).toBeVisible();
  expect(screen.getByTestId('hotkey-filter-announcement')).toHaveTextContent('1 shortcut');
  const recorder = screen.getByRole('button', { name: 'Add shortcut for Highlighter · Blue' });
  await user.click(recorder);
  fireEvent.keyDown(recorder, { key: 'p', metaKey: true, shiftKey: true });
  expect(await screen.findByRole('alert')).toHaveTextContent('already used');
  expect(onSave).not.toHaveBeenCalled();
});
