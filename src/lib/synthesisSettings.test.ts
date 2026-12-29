import { describe, expect, it } from 'vitest';
import {
  createSynthesisConsent,
  hasSynthesisConsent,
  normalizeSynthesisConsent,
  normalizeSynthesisSettings,
  savedSynthesisSettings,
  SYNTHESIS_CONSENT_VERSION,
  synthesisConsentPatch,
  synthesisProviderDisclosure,
} from './synthesisSettings';

describe('synthesisSettings consent helpers', () => {
  it('validates and normalizes synthesis consent records strictly by provider and version', () => {
    const codex = createSynthesisConsent('codex', new Date('2026-12-29T12:00:00.000Z'));
    expect(codex).toEqual({
      provider: 'codex',
      version: SYNTHESIS_CONSENT_VERSION,
      acceptedAt: '2026-12-29T12:00:00.000Z',
    });
    expect(hasSynthesisConsent(codex, 'codex')).toBe(true);
    expect(hasSynthesisConsent(codex, 'openai')).toBe(false);
    expect(hasSynthesisConsent(undefined, 'codex')).toBe(false);

    expect(normalizeSynthesisConsent({ provider: 'unknown', version: 1, acceptedAt: '2026-12-29T00:00:00Z' })).toBeUndefined();
    expect(normalizeSynthesisConsent({ provider: 'openai', version: 999, acceptedAt: '2026-12-29T00:00:00Z' })).toBeUndefined();
    expect(normalizeSynthesisConsent({ provider: 'openai', version: 1, acceptedAt: '   ' })).toBeUndefined();
    expect(normalizeSynthesisSettings({ maxTokens: 8000, consent: codex })).toEqual({
      maxTokens: 8000,
      defaultPreset: 'auto',
      showCornerIcon: true,
      consent: codex,
    });
    expect(normalizeSynthesisSettings({ maxTokens: 8000 })).toEqual({
      maxTokens: 8000,
      defaultPreset: 'auto',
      showCornerIcon: true,
    });
  });

  it('patches and clears per-vault synthesis consent while preserving other preferences', () => {
    const openai = createSynthesisConsent('openai', new Date('2026-12-29T12:00:00.000Z'));
    const base = {
      vaults: {
        '/vault': {
          synthesis: { maxTokens: 9000, defaultPreset: 'tensions', showCornerIcon: false },
          otherKey: true,
        },
      },
    };
    const withConsent = synthesisConsentPatch(base, '/vault', openai);
    expect(savedSynthesisSettings(withConsent, '/vault')).toEqual({
      maxTokens: 9000,
      defaultPreset: 'tensions',
      showCornerIcon: false,
      consent: openai,
    });

    const cleared = synthesisConsentPatch(withConsent, '/vault', undefined);
    expect(savedSynthesisSettings(cleared, '/vault')).toEqual({
      maxTokens: 9000,
      defaultPreset: 'tensions',
      showCornerIcon: false,
    });
  });

  it('clearly distinguishes OpenAI API from consumer ChatGPT via Codex CLI with official privacy links', () => {
    const api = synthesisProviderDisclosure('openai');
    const codex = synthesisProviderDisclosure('codex');
    expect(api.recipientName).toContain('OpenAI API');
    expect(api.transportSummary).toContain('store: false');
    expect(api.privacyLinks.map((link) => link.url)).toContain('https://openai.com/policies/privacy-policy');
    expect(api.privacyLinks.map((link) => link.url)).toContain('https://openai.com/enterprise-privacy');

    expect(codex.recipientName).toContain('Consumer ChatGPT via Codex CLI');
    expect(codex.transportSummary).toContain('--ephemeral');
    expect(codex.transportSummary).toContain('store: false');
    expect(codex.privacyLinks.map((link) => link.url)).toContain('https://openai.com/policies/privacy-policy');
  });
});
