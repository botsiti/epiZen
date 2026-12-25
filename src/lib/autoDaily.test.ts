import { describe, expect, it } from 'vitest';
import { autoDailyDecision, type AutoDailyGateInput } from './autoDaily';
import { day } from './dates';
import { DEFAULT_PERIODIC, periodicCatalog, DEFAULT_RECOGNITION } from './periodic';
import { changedPeriodicLocations, STARTER_PERIODIC, vaultPreferences, vaultPreferencesPatch } from './vaultSetup';

function baseInput(overrides: Partial<AutoDailyGateInput> = {}): AutoDailyGateInput {
  const files = overrides.files ?? [];
  const periodic = overrides.periodic ?? STARTER_PERIODIC;
  const catalog = overrides.catalog ?? periodicCatalog([...files], periodic, new Map(), DEFAULT_RECOGNITION);
  return {
    vault: '/vault',
    periodicEnabled: true,
    autoCreateEnabled: true,
    setupActive: false,
    hydratedReady: true,
    operationActive: false,
    date: day(2026, 11, 25),
    periodic,
    catalog,
    files,
    isExcluded: () => false,
    isBusy: () => false,
    alreadyHandled: false,
    ...overrides,
  };
}

describe('autoDailyDecision', () => {
  it('allows creation only when open, enabled, hydrated, valid, and absent', () => {
    expect(autoDailyDecision(baseInput())).toEqual({
      action: 'create',
      dayKey: 'day:2026-12-25',
      path: 'Calendar/2026/days/2026-12-25.md',
    });
    expect(autoDailyDecision(baseInput({ hydratedReady: false }))).toEqual({
      action: 'skip',
      dayKey: 'day:2026-12-25',
      reason: 'not-hydrated',
    });
    expect(autoDailyDecision(baseInput({ autoCreateEnabled: false }))).toEqual({
      action: 'skip',
      dayKey: 'day:2026-12-25',
      reason: 'disabled',
    });
    expect(autoDailyDecision(baseInput({ operationActive: true }))).toEqual({
      action: 'skip',
      dayKey: 'day:2026-12-25',
      reason: 'operation-active',
    });
    expect(autoDailyDecision(baseInput({ setupActive: true }))).toEqual({
      action: 'skip',
      dayKey: 'day:2026-12-25',
      reason: 'setup',
    });
    expect(autoDailyDecision(baseInput({ alreadyHandled: true }))).toEqual({
      action: 'skip',
      dayKey: 'day:2026-12-25',
      reason: 'handled',
    });
  });

  it('recognizes YAML-dated daily notes, skips ambiguous duplicates, excluded paths, occupied files, and busy drafts', () => {
    const files = [{ path: 'Calendar/2026/days/Unusual Name.md', kind: 'note' as const }];
    const texts = new Map([['Calendar/2026/days/Unusual Name.md', '---\ndate: 2026-12-25\n---\nHello\n']]);
    const catalog = periodicCatalog([...files], STARTER_PERIODIC, texts, DEFAULT_RECOGNITION);
    expect(autoDailyDecision(baseInput({ files, catalog }))).toEqual({
      action: 'already-exists',
      dayKey: 'day:2026-12-25',
      path: 'Calendar/2026/days/Unusual Name.md',
    });

    const dupFiles = [
      { path: 'Calendar/2026/days/2026-12-25.md', kind: 'note' as const },
      { path: 'Calendar/2026/days/25.12.2026.md', kind: 'note' as const },
    ];
    const dupCatalog = periodicCatalog(dupFiles, STARTER_PERIODIC, new Map(), DEFAULT_RECOGNITION);
    expect(autoDailyDecision(baseInput({ files: dupFiles, catalog: dupCatalog }))).toEqual({
      action: 'skip',
      dayKey: 'day:2026-12-25',
      reason: 'ambiguous',
    });

    expect(autoDailyDecision(baseInput({ isExcluded: (p) => p.includes('2026-12-25') }))).toEqual({
      action: 'skip',
      dayKey: 'day:2026-12-25',
      reason: 'excluded',
    });

    expect(autoDailyDecision(baseInput({ isBusy: () => true }))).toEqual({
      action: 'skip',
      dayKey: 'day:2026-12-25',
      reason: 'busy',
    });
  });

  it('persists autoCreateDaily beside periodic without freezing inferred calendar paths', () => {
    const settings = {};
    const inferred = vaultPreferences(settings, '/v', { folder: 'Daily', format: 'YYYY-MM-DD' });
    expect(inferred.autoCreateDaily).toBe(true);
    expect(inferred.periodic.day.folder).toBe('Daily');

    const storedPeriodic = vaultPreferences(settings, '/v').periodic;
    expect(storedPeriodic.day.folder).toBe(DEFAULT_PERIODIC.day.folder);

    const nextPeriodic = changedPeriodicLocations(storedPeriodic, inferred.periodic, inferred.periodic);
    const patch = vaultPreferencesPatch(settings, '/v', nextPeriodic, inferred.recognition, inferred.fileDefaults, false);
    const reloaded = vaultPreferences(patch, '/v', { folder: 'NewObsidianDaily', format: 'DD.MM.YYYY' });
    expect(reloaded.autoCreateDaily).toBe(false);
    // Inferred path was NOT frozen when only autoCreateDaily changed!
    expect(reloaded.periodic.day.folder).toBe('NewObsidianDaily');
  });
});
