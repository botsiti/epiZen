import type { Settings } from './api';
import type { SynthesisPresetId } from './assistant/synthesis';

export type SynthesisDefaultPreset = 'auto' | SynthesisPresetId;

export interface SynthesisSettings {
  maxTokens: number;
  defaultPreset: SynthesisDefaultPreset;
  showCornerIcon: boolean;
}

export const MIN_SYNTHESIS_MAX_TOKENS = 1000;
export const MAX_SYNTHESIS_MAX_TOKENS = 32000;
export const DEFAULT_SYNTHESIS_MAX_TOKENS_PREF = 6000;

export const DEFAULT_SYNTHESIS_SETTINGS: SynthesisSettings = {
  maxTokens: DEFAULT_SYNTHESIS_MAX_TOKENS_PREF,
  defaultPreset: 'auto',
  showCornerIcon: true,
};

const VALID_PRESETS = new Set<SynthesisDefaultPreset>([
  'auto',
  'neighborhood',
  'distill',
  'tensions',
  'evergreen',
]);

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

export function normalizeSynthesisSettings(value: unknown): SynthesisSettings {
  const stored = record(value);
  const rawTokens = typeof stored.maxTokens === 'number' && Number.isFinite(stored.maxTokens)
    ? Math.round(stored.maxTokens)
    : DEFAULT_SYNTHESIS_SETTINGS.maxTokens;
  const maxTokens = Math.min(MAX_SYNTHESIS_MAX_TOKENS, Math.max(MIN_SYNTHESIS_MAX_TOKENS, rawTokens));
  const defaultPreset = typeof stored.defaultPreset === 'string' && VALID_PRESETS.has(stored.defaultPreset as SynthesisDefaultPreset)
    ? stored.defaultPreset as SynthesisDefaultPreset
    : DEFAULT_SYNTHESIS_SETTINGS.defaultPreset;
  const showCornerIcon = stored.showCornerIcon !== false;
  return { maxTokens, defaultPreset, showCornerIcon };
}

export function savedSynthesisSettings(settings: Settings, root: string): SynthesisSettings {
  const vaults = record(settings.vaults);
  const vault = record(vaults[root]);
  return normalizeSynthesisSettings(vault.synthesis);
}

export function resolveSynthesisPreset(defaultPreset: SynthesisDefaultPreset, isPeriodic?: boolean): SynthesisPresetId {
  if (defaultPreset === 'auto') return isPeriodic ? 'distill' : 'neighborhood';
  return defaultPreset;
}
