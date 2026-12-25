import type { VaultFile } from './api';
import { periodKey, periodicCatalog, periodicNamingError, periodicPath, type PeriodicSettings } from './periodic';

export interface AutoDailyGateInput {
  vault: string | undefined;
  periodicEnabled: boolean;
  autoCreateEnabled: boolean;
  setupActive: boolean;
  hydratedReady: boolean;
  operationActive: boolean;
  date: Date;
  periodic: PeriodicSettings;
  catalog: ReturnType<typeof periodicCatalog>;
  files: readonly VaultFile[];
  isExcluded: (path: string) => boolean;
  isBusy: (path: string) => boolean;
  alreadyHandled: boolean;
}

export type AutoDailyDecision =
  | { action: 'create'; dayKey: string; path: string }
  | { action: 'already-exists'; dayKey: string; path: string }
  | {
      action: 'skip';
      dayKey: string;
      reason:
        | 'no-vault'
        | 'disabled'
        | 'setup'
        | 'not-hydrated'
        | 'operation-active'
        | 'invalid-naming'
        | 'handled'
        | 'ambiguous'
        | 'excluded'
        | 'occupied'
        | 'busy';
    };

/**
 * Pure gate for today-only automatic Daily Note creation.
 * Never considers past or future dates; checks readiness, recognition, duplicates, exclusions,
 * existing files, and active editors before admitting creation.
 */
export function autoDailyDecision(input: AutoDailyGateInput): AutoDailyDecision {
  const dayKey = periodKey('day', input.date);
  if (!input.vault) return { action: 'skip', dayKey, reason: 'no-vault' };
  if (!input.periodicEnabled || !input.autoCreateEnabled) return { action: 'skip', dayKey, reason: 'disabled' };
  if (input.setupActive) return { action: 'skip', dayKey, reason: 'setup' };
  if (!input.hydratedReady) return { action: 'skip', dayKey, reason: 'not-hydrated' };
  if (input.operationActive) return { action: 'skip', dayKey, reason: 'operation-active' };
  if (periodicNamingError(input.periodic)) return { action: 'skip', dayKey, reason: 'invalid-naming' };
  if (input.alreadyHandled) return { action: 'skip', dayKey, reason: 'handled' };

  const recognized = input.catalog.index.get(dayKey);
  if (recognized) return { action: 'already-exists', dayKey, path: recognized };
  if (input.catalog.matches.has(dayKey)) return { action: 'skip', dayKey, reason: 'ambiguous' };

  const path = periodicPath('day', input.date, input.periodic);
  if (input.isExcluded(path)) return { action: 'skip', dayKey, reason: 'excluded' };
  const lower = path.normalize('NFC').toLowerCase();
  if (input.files.some((file) => file.path.normalize('NFC').toLowerCase() === lower)) {
    return { action: 'skip', dayKey, reason: 'occupied' };
  }
  if (input.isBusy(path)) return { action: 'skip', dayKey, reason: 'busy' };
  return { action: 'create', dayKey, path };
}
