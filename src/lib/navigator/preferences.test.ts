/* @vitest-environment node */
import { describe, expect, it } from 'vitest';
import {
  addNavigatorShortcut,
  DEFAULT_NAVIGATOR_PREFERENCES,
  LEFT_WIDTH_LIMITS,
  navigatorPreferences,
  navigatorPreferencesPatch,
  relocateNavigatorNotePath,
  removeNavigatorNotePath,
  removeNavigatorShortcut,
  sidebarWidthForMode,
  togglePinnedNote,
} from './preferences';

describe('navigator preferences outside-vault persistence helpers', () => {
  it('defaults to Classic Tree on existing vaults and clamps persisted widths', () => {
    const prefs = navigatorPreferences({}, '/vault/a');
    expect(prefs).toEqual(DEFAULT_NAVIGATOR_PREFERENCES);
    expect(prefs.mode).toBe('classic');
    expect(prefs.preferFrontmatterTitle).toBe(false);
    expect(prefs.frontmatterTagsOnly).toBe(false);

    const clamped = navigatorPreferences(
      {
        vaults: {
          '/vault/a': {
            navigator: {
              mode: 'dual',
              leftWidthDual: 9999,
              navPaneWidth: 10,
              preferFrontmatterTitle: true,
              frontmatterTagsOnly: true,
            },
          },
        },
      },
      '/vault/a',
    );
    expect(clamped.mode).toBe('dual');
    expect(clamped.leftWidthDual).toBe(LEFT_WIDTH_LIMITS.dual.max);
    expect(clamped.navPaneWidth).toBe(LEFT_WIDTH_LIMITS.navPane.min);
    expect(sidebarWidthForMode(clamped, 'dual')).toBe(LEFT_WIDTH_LIMITS.dual.max);
    expect(sidebarWidthForMode(clamped, 'single')).toBe(LEFT_WIDTH_LIMITS.single.default);
    expect(clamped.preferFrontmatterTitle).toBe(true);
    expect(clamped.frontmatterTagsOnly).toBe(true);
  });

  it('toggles pins, manages shortcuts, relocates paths on rename/move, and patches settings per vault', () => {
    let prefs = togglePinnedNote(DEFAULT_NAVIGATOR_PREFERENCES, 'Notes/A.md');
    expect(prefs.pinnedNotes).toEqual(['Notes/A.md']);
    prefs = addNavigatorShortcut(prefs, { kind: 'note', path: 'Notes/A.md' });
    prefs = addNavigatorShortcut(prefs, { kind: 'tag', tag: 'design/ui' });
    prefs = addNavigatorShortcut(prefs, { kind: 'tag', tag: 'design/ui' }); // dedup
    expect(prefs.shortcuts).toHaveLength(2);

    const relocated = relocateNavigatorNotePath(prefs, 'Notes/A.md', 'Archive/A-new.md');
    expect(relocated.pinnedNotes).toEqual(['Archive/A-new.md']);
    expect(relocated.shortcuts[0]).toEqual({ kind: 'note', path: 'Archive/A-new.md' });

    const patch = navigatorPreferencesPatch({ vaults: { '/other': { complete: true } } }, '/vault/a', relocated);
    expect(navigatorPreferences(patch, '/vault/a').pinnedNotes).toEqual(['Archive/A-new.md']);
    expect((patch.vaults as Record<string, unknown>)['/other']).toEqual({ complete: true });

    const removed = removeNavigatorNotePath(relocated, 'Archive/A-new.md');
    expect(removed.pinnedNotes).toEqual([]);
    expect(removed.shortcuts).toEqual([{ kind: 'tag', tag: 'design/ui' }]);

    const cleared = removeNavigatorShortcut(removed, { kind: 'tag', tag: 'design/ui' });
    expect(cleared.shortcuts).toEqual([]);
  });
});
