import { describe, expect, it } from 'vitest';
import { fileKeyProblem, readFileKeys } from './fileShortcuts';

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
