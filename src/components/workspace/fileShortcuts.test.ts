import { describe, expect, it } from 'vitest';
import {
  captureChord,
  fileChord,
  fileKeyProblem,
  formatChordDisplay,
  normalizeChordString,
  readFileKeys,
} from './fileShortcuts';
import { SHORTCUT_REFERENCE } from './shortcuts';

describe('fileShortcuts upgrade preservation', () => {
  it('preserves existing users saved ⇧⌘N and ⇧⌘K custom file bindings on upgrade', () => {
    const loaded = readFileKeys({
      newFolder: ['⇧⌘N'],
      recentFiles: ['⇧⌘K'],
      revealCurrent: ['⇧⌘R'],
      searchFiles: ['⇧⌘F'],
      showExplorer: ['⇧⌘P'],
    });
    expect(loaded.newFolder).toEqual(['⇧⌘N']);
    expect(loaded.recentFiles).toEqual(['⇧⌘K']);
    expect(loaded.showExplorer).toEqual(['⇧⌘P']);
  });

  it('still rejects core reserved shortcuts like ⌘W or ⌘Q', () => {
    const loaded = readFileKeys({ newFolder: ['⌘W', '⌘Q', '⇧⌘N'] });
    expect(loaded.newFolder).toEqual(['⇧⌘N']);
    expect(fileKeyProblem('⌘W', loaded)).toBeDefined();
  });
});

describe('captureChord and chord normalization', () => {
  const keyEvent = (init: KeyboardEventInit & { keyCode?: number }): KeyboardEvent =>
    ({
      key: init.key ?? '',
      code: init.code ?? '',
      ctrlKey: Boolean(init.ctrlKey),
      altKey: Boolean(init.altKey),
      shiftKey: Boolean(init.shiftKey),
      metaKey: Boolean(init.metaKey),
      repeat: Boolean(init.repeat),
      isComposing: Boolean(init.isComposing),
      keyCode: init.keyCode ?? 0,
    }) as KeyboardEvent;

  it('normalizes punctuation, physical Semicolon fallback, shifted punctuation, digits, named keys, and modified Tab', () => {
    expect(captureChord(keyEvent({ key: ';', code: 'Semicolon', metaKey: true }))).toBe('⌘;');
    // Cyrillic layout where Semicolon key produces 'ж'
    expect(captureChord(keyEvent({ key: 'ж', code: 'Semicolon', metaKey: true }))).toBe('⌘;');
    // Shifted punctuation normalizes to base key
    expect(captureChord(keyEvent({ key: '{', code: 'BracketLeft', metaKey: true, shiftKey: true }))).toBe('⇧⌘[');
    expect(captureChord(keyEvent({ key: ':', code: 'Semicolon', metaKey: true, shiftKey: true }))).toBe('⇧⌘;');
    // Digits and named keys
    expect(captureChord(keyEvent({ key: '3', code: 'Digit3', ctrlKey: true }))).toBe('⌃3');
    expect(captureChord(keyEvent({ key: 'Enter', metaKey: true }))).toBe('⌘↵');
    expect(captureChord(keyEvent({ key: ' ', code: 'Space', metaKey: true, shiftKey: true }))).toBe('⇧⌘Space');
    // Modified Tab captures; plain Tab and Escape are ignored
    expect(captureChord(keyEvent({ key: 'Tab', ctrlKey: true, shiftKey: true }))).toBe('⌃⇧Tab');
    expect(captureChord(keyEvent({ key: 'Tab' }))).toBeUndefined();
    expect(captureChord(keyEvent({ key: 'Escape' }))).toBeUndefined();
    // Repeats, composition, and lone modifiers are ignored
    expect(captureChord(keyEvent({ key: 'k', metaKey: true, repeat: true }))).toBeUndefined();
    expect(captureChord(keyEvent({ key: 'k', metaKey: true, isComposing: true }))).toBeUndefined();
    expect(captureChord(keyEvent({ key: 'Meta', metaKey: true }))).toBeUndefined();
    // Existing fileChord rules stay strict (letter + Cmd/Ctrl only)
    expect(fileChord(keyEvent({ key: ';', code: 'Semicolon', metaKey: true }))).toBeUndefined();
    expect(fileChord(keyEvent({ key: 'k', metaKey: true, shiftKey: true }))).toBe('⇧⌘K');
  });

  it('normalizes modifier aliases and formats display chips cleanly', () => {
    expect(normalizeChordString('Cmd+Shift+Space')).toBe('⇧⌘Space');
    expect(normalizeChordString('Command + Option + b')).toBe('⌥⌘B');
    expect(normalizeChordString('⇧⌃Tab')).toBe('⌃⇧Tab');
    expect(normalizeChordString('Ctrl+Shift+Tab')).toBe('⌃⇧Tab');
    expect(normalizeChordString('⌘ ;')).toBe('⌘;');
    expect(formatChordDisplay('⌘;')).toBe('⌘ ;');
    expect(formatChordDisplay('⌃⇧Tab')).toBe('⌃⇧ Tab');
  });

  it('expands explicit chord arrays for ranges and alternates in SHORTCUT_REFERENCE', () => {
    const prevTab = SHORTCUT_REFERENCE.find((item) => item.label === 'Previous tab');
    expect(prevTab?.chords).toEqual(['⌃⇧Tab', '⇧⌘[']);
    const tabs18 = SHORTCUT_REFERENCE.find((item) => item.label === 'Go to tab 1–8');
    expect(tabs18?.chords).toEqual(['⌥⌘1', '⌥⌘2', '⌥⌘3', '⌥⌘4', '⌥⌘5', '⌥⌘6', '⌥⌘7', '⌥⌘8']);
    const tabs16 = SHORTCUT_REFERENCE.find((item) => item.label === 'Go to tab 1–6 (alternate)');
    expect(tabs16?.chords).toEqual(['⌘1', '⌘2', '⌘3', '⌘4', '⌘5', '⌘6']);
  });
});
