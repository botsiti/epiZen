import { expect, it } from 'vitest';
import { assistantSettings, DEFAULT_ASSISTANT } from './types';
import {
  createVoiceCloudConsent,
  hasVoiceCloudConsent,
  needsVoiceCloudConsent,
  voiceProviderDisclosure,
  voiceSettings,
} from './voice';

it('defaults non-Codex voice fallback to local while retaining explicit choices', () => {
  expect(assistantSettings({ enabled: true }).voice).toEqual({ provider: 'local', model: '' });
  expect(assistantSettings({ enabled: true, provider: 'openai' }).voice).toEqual({ provider: 'local', model: '' });
  expect(assistantSettings({ provider: 'codex' }).voice).toEqual({ provider: 'local', model: '' });
  expect(
    assistantSettings({
      ...DEFAULT_ASSISTANT,
      provider: 'openai',
      voice: { provider: 'openai', model: 'gpt-transcribe' },
    }).voice,
  ).toEqual({ provider: 'openai', model: 'gpt-transcribe' });
  expect(
    assistantSettings({
      ...DEFAULT_ASSISTANT,
      provider: 'codex',
      voice: { provider: 'openrouter', model: 'microsoft/mai-transcribe-2' },
    }).voice,
  ).toEqual({ provider: 'openrouter', model: 'microsoft/mai-transcribe-2' });
  expect(voiceSettings({ provider: 'unknown', model: 'bad\nmodel' })).toEqual({ provider: 'local', model: '' });
});

it('enforces recipient-matched cloud audio consent and names the actual recipient', () => {
  const local = voiceSettings({ provider: 'local' });
  expect(hasVoiceCloudConsent(local)).toBe(true);
  expect(needsVoiceCloudConsent(local)).toBe(false);

  const openaiUnconsented = voiceSettings({ provider: 'openai', model: 'gpt-transcribe' });
  expect(hasVoiceCloudConsent(openaiUnconsented)).toBe(false);
  expect(needsVoiceCloudConsent(openaiUnconsented)).toBe(true);

  const openaiConsent = createVoiceCloudConsent('openai', new Date('2026-12-29T12:00:00.000Z'));
  const openaiConsented = voiceSettings({ provider: 'openai', model: 'gpt-transcribe', cloudConsent: openaiConsent });
  expect(hasVoiceCloudConsent(openaiConsented)).toBe(true);
  expect(needsVoiceCloudConsent(openaiConsented)).toBe(false);

  // Consent granted for OpenAI must NOT carry over to OpenRouter.
  const openrouterWithOpenaiConsent = voiceSettings({
    provider: 'openrouter',
    model: 'microsoft/mai-transcribe-2',
    cloudConsent: openaiConsent,
  });
  expect(openrouterWithOpenaiConsent.cloudConsent).toBeUndefined();
  expect(needsVoiceCloudConsent(openrouterWithOpenaiConsent)).toBe(true);

  const openaiInfo = voiceProviderDisclosure('openai', 'gpt-transcribe');
  expect(openaiInfo.recipientName).toContain('OpenAI API');
  expect(openaiInfo.privacyLinks.map((l) => l.url)).toContain('https://openai.com/policies/privacy-policy');

  const routerInfo = voiceProviderDisclosure('openrouter', 'microsoft/mai-transcribe-2');
  expect(routerInfo.recipientName).toContain('OpenRouter');
  expect(routerInfo.recipientName).toContain('microsoft/mai-transcribe-2');
  expect(routerInfo.privacyLinks.map((l) => l.url)).toContain('https://openrouter.ai/privacy');
});

it('binds OpenRouter cloud audio consent to the selected model and invalidates unscoped or stale grants', () => {
  const unscoped = voiceSettings({
    provider: 'openrouter',
    model: 'openai/whisper-1',
    cloudConsent: { provider: 'openrouter', version: 1, acceptedAt: '2026-12-29T12:00:00.000Z' },
  });
  expect(unscoped.cloudConsent).toBeUndefined();
  expect(hasVoiceCloudConsent(unscoped)).toBe(false);
  expect(needsVoiceCloudConsent(unscoped)).toBe(true);

  const whisperConsent = createVoiceCloudConsent('openrouter', 'openai/whisper-1', new Date('2026-12-29T12:00:00.000Z'));
  expect(whisperConsent.model).toBe('openai/whisper-1');
  const matching = voiceSettings({
    provider: 'openrouter',
    model: 'openai/whisper-1',
    cloudConsent: whisperConsent,
  });
  expect(hasVoiceCloudConsent(matching)).toBe(true);

  // Switching OpenRouter model invalidates the prior model-scoped grant.
  const switched = voiceSettings({
    provider: 'openrouter',
    model: 'microsoft/mai-transcribe-2',
    cloudConsent: whisperConsent,
  });
  expect(switched.cloudConsent).toBeUndefined();
  expect(hasVoiceCloudConsent(switched)).toBe(false);
  expect(needsVoiceCloudConsent(switched)).toBe(true);
});
