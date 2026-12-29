import type { Settings } from './api';
import type { SynthesisPresetId } from './assistant/synthesis';
import type { AssistantProvider } from './assistant/types';

export type SynthesisDefaultPreset = 'auto' | SynthesisPresetId;

export const SYNTHESIS_CONSENT_VERSION = 1;

export interface SynthesisConsent {
  provider: AssistantProvider;
  version: number;
  acceptedAt: string;
}

export interface SynthesisPrivacyLink {
  label: string;
  url: string;
}

export interface SynthesisProviderDisclosure {
  provider: AssistantProvider;
  recipientName: string;
  shortRecipient: string;
  heading: string;
  transportSummary: string;
  contrastNote: string;
  privacyLinks: readonly SynthesisPrivacyLink[];
}

export interface SynthesisSettings {
  maxTokens: number;
  defaultPreset: SynthesisDefaultPreset;
  showCornerIcon: boolean;
  consent?: SynthesisConsent;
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

export function normalizeSynthesisConsent(value: unknown): SynthesisConsent | undefined {
  const stored = record(value);
  const provider = stored.provider === 'openai' || stored.provider === 'codex' ? stored.provider : undefined;
  const version = typeof stored.version === 'number' && Number.isInteger(stored.version) ? stored.version : undefined;
  const acceptedAt = typeof stored.acceptedAt === 'string' && stored.acceptedAt.trim() ? stored.acceptedAt.trim() : undefined;
  if (!provider || version !== SYNTHESIS_CONSENT_VERSION || !acceptedAt) return undefined;
  return { provider, version, acceptedAt };
}

export function hasSynthesisConsent(
  consent: SynthesisConsent | undefined,
  provider: AssistantProvider,
): boolean {
  return Boolean(
    consent
    && consent.version === SYNTHESIS_CONSENT_VERSION
    && consent.provider === provider
    && consent.acceptedAt.trim(),
  );
}

export function createSynthesisConsent(
  provider: AssistantProvider,
  now: Date = new Date(),
): SynthesisConsent {
  return {
    provider,
    version: SYNTHESIS_CONSENT_VERSION,
    acceptedAt: now.toISOString(),
  };
}

export function synthesisProviderDisclosure(provider: AssistantProvider): SynthesisProviderDisclosure {
  if (provider === 'openai') {
    return {
      provider: 'openai',
      recipientName: 'OpenAI API (api.openai.com)',
      shortRecipient: 'OpenAI API',
      heading: 'Send notes to OpenAI API for Inline Synthesis?',
      transportSummary:
        'Requests are sent directly to the OpenAI API using your Keychain API key (billed separately). Epizen requests store: false on API calls; processing is governed by OpenAI API data policies.',
      contrastNote:
        'This uses the OpenAI API rather than consumer ChatGPT via Codex CLI. Switching providers will ask for consent again.',
      privacyLinks: [
        { label: 'OpenAI Privacy Policy', url: 'https://openai.com/policies/privacy-policy' },
        { label: 'OpenAI API Data & Enterprise Privacy', url: 'https://openai.com/enterprise-privacy' },
      ],
    };
  }
  return {
    provider: 'codex',
    recipientName: 'Consumer ChatGPT via Codex CLI (codex exec)',
    shortRecipient: 'consumer ChatGPT via Codex CLI',
    heading: 'Send notes to consumer ChatGPT via Codex CLI for Inline Synthesis?',
    transportSummary:
      'Requests are sent through your installed Codex CLI signed into your consumer ChatGPT account. Epizen passes --ephemeral for local CLI sessions, but cannot enforce OpenAI API store: false; your ChatGPT plan privacy and training settings govern this data.',
    contrastNote:
      'This uses consumer ChatGPT via Codex CLI rather than the separately billed OpenAI API. Switching providers will ask for consent again.',
    privacyLinks: [
      { label: 'OpenAI Privacy Policy', url: 'https://openai.com/policies/privacy-policy' },
      { label: 'OpenAI Terms of Use', url: 'https://openai.com/policies/terms-of-use' },
    ],
  };
}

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
  const consent = normalizeSynthesisConsent(stored.consent);
  return { maxTokens, defaultPreset, showCornerIcon, ...(consent ? { consent } : {}) };
}

export function savedSynthesisSettings(settings: Settings, root: string): SynthesisSettings {
  const vaults = record(settings.vaults);
  const vault = record(vaults[root]);
  return normalizeSynthesisSettings(vault.synthesis);
}

export function synthesisConsentPatch(
  settings: Settings,
  root: string,
  consent: SynthesisConsent | undefined,
): Settings {
  const vaults = record(settings.vaults);
  const vault = record(vaults[root]);
  const current = normalizeSynthesisSettings(vault.synthesis);
  const next = normalizeSynthesisSettings({
    maxTokens: current.maxTokens,
    defaultPreset: current.defaultPreset,
    showCornerIcon: current.showCornerIcon,
    ...(consent ? { consent } : {}),
  });
  return { vaults: { ...vaults, [root]: { ...vault, synthesis: next } } };
}

export function resolveSynthesisPreset(defaultPreset: SynthesisDefaultPreset, isPeriodic?: boolean): SynthesisPresetId {
  if (defaultPreset === 'auto') return isPeriodic ? 'distill' : 'neighborhood';
  return defaultPreset;
}
