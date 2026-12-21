import {
  ensureMobileDefaultVault,
  gitSyncConnect,
  gitSyncDisconnect,
  gitSyncNow,
  gitSyncPull,
  gitSyncPush,
  gitSyncStatus,
  mobileVaultLocations,
  openMobileVault,
  pickVault,
  platformInfo,
  type GitSyncResult,
  type GitSyncStatus,
  type MobileVaultLocation,
  type PlatformInfo,
  type VaultStatus,
} from './api';

export type { GitSyncResult, GitSyncStatus, MobileVaultLocation, PlatformInfo, VaultStatus };

export {
  ensureMobileDefaultVault,
  gitSyncConnect,
  gitSyncDisconnect,
  gitSyncNow,
  gitSyncPull,
  gitSyncPush,
  gitSyncStatus,
  mobileVaultLocations,
  openMobileVault,
  pickVault,
  platformInfo,
};

export interface ParsedRepoSlug {
  owner: string;
  repo: string;
}

const SLUG_PART = /^[A-Za-z0-9._-]+$/;

/**
 * Parses `owner/repo` or `https://github.com/owner/repo(.git)` into validated parts.
 * Rejects non-GitHub hosts, embedded credentials, and path traversal.
 */
export function parseRepoSlug(input: string): ParsedRepoSlug | null {
  let cleaned = input.trim();
  if (!cleaned) return null;

  if (/^https?:\/\//i.test(cleaned)) {
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'github.com') {
        return null;
      }
      if (parsed.username || parsed.password) return null;
      cleaned = parsed.pathname.replace(/^\/+|\/+$/g, '');
    } catch {
      return null;
    }
  }

  cleaned = cleaned.replace(/\.git$/i, '');
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length !== 2) return null;
  const [owner, repo] = parts;
  if (!owner || !repo) return null;
  if (owner === '.' || owner === '..' || repo === '.' || repo === '..') return null;
  if (owner.includes('..') || repo.includes('..')) return null;
  if (!SLUG_PART.test(owner) || !SLUG_PART.test(repo)) return null;
  return { owner, repo };
}

export function normalizeBranchName(input: string): string {
  const trimmed = input.trim();
  return trimmed || 'main';
}

export function formatSyncTimestamp(iso?: string | null): string {
  if (!iso) return 'Never synced';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function summarizeSyncResult(result: GitSyncResult): string {
  const parts: string[] = [];
  if (result.pulled > 0) parts.push(`Pulled ${result.pulled} ${result.pulled === 1 ? 'file' : 'files'}`);
  if (result.pushed > 0) parts.push(`Pushed ${result.pushed} ${result.pushed === 1 ? 'file' : 'files'}`);
  if (result.deletedLocal > 0) {
    parts.push(`Removed ${result.deletedLocal} deleted ${result.deletedLocal === 1 ? 'file' : 'files'}`);
  }
  if (result.conflicts.length > 0) {
    parts.push(
      `${result.conflicts.length} conflict ${result.conflicts.length === 1 ? 'copy' : 'copies'} saved`,
    );
  }
  if (result.skipped && result.skipped.length > 0) {
    parts.push(`Skipped ${result.skipped.length} ${result.skipped.length === 1 ? 'file' : 'files'}`);
  }
  if (result.warnings && result.warnings.length > 0) {
    parts.push(result.warnings[0]!);
  }
  return parts.length > 0 ? parts.join(' · ') : 'Vault is already up to date';
}

export function locationBadge(kind: MobileVaultLocation['kind']): string {
  switch (kind) {
    case 'icloud':
      return 'iCloud Drive';
    case 'documents':
      return 'Local Folder';
    case 'app_data':
      return 'App Storage';
    case 'recent':
      return 'Recent';
    default:
      return 'Folder';
  }
}
