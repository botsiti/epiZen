import { describe, expect, it } from 'vitest';
import {
  formatSyncTimestamp,
  locationBadge,
  normalizeBranchName,
  parseRepoSlug,
  summarizeSyncResult,
} from './sync';

describe('sync helpers', () => {
  it('parses valid GitHub slugs and HTTPS URLs and rejects unsafe hosts', () => {
    expect(parseRepoSlug('acme/my-vault')).toEqual({ owner: 'acme', repo: 'my-vault' });
    expect(parseRepoSlug('https://github.com/acme/my-vault.git')).toEqual({ owner: 'acme', repo: 'my-vault' });
    expect(parseRepoSlug('http://github.com/acme/my-vault')).toBeNull();
    expect(parseRepoSlug('https://evil.example/acme/my-vault')).toBeNull();
    expect(parseRepoSlug('https://user:pass@github.com/acme/my-vault')).toBeNull();
    expect(parseRepoSlug('../escape/vault')).toBeNull();
    expect(parseRepoSlug('only-one-segment')).toBeNull();
  });

  it('normalizes branch names and formats sync summaries', () => {
    expect(normalizeBranchName('')).toBe('main');
    expect(normalizeBranchName('  sync/mobile  ')).toBe('sync/mobile');
    expect(formatSyncTimestamp(null)).toBe('Never synced');
    expect(
      summarizeSyncResult({
        pulled: 2,
        pushed: 1,
        deletedLocal: 0,
        conflicts: ['Journal/Today (conflict 2026-12-20-1200).md'],
        syncedAt: '2026-12-20T12:00:00Z',
      }),
    ).toBe('Pulled 2 files · Pushed 1 file · 1 conflict copy saved');
    expect(
      summarizeSyncResult({
        pulled: 0,
        pushed: 0,
        deletedLocal: 0,
        conflicts: [],
        syncedAt: '2026-12-20T12:00:00Z',
      }),
    ).toBe('Vault is already up to date');
    expect(locationBadge('icloud')).toBe('iCloud Drive');
    expect(locationBadge('documents')).toBe('Local Folder');
  });
});
