import { createVoiceCloudConsent, hasVoiceCloudConsent } from '../../lib/assistant/voice';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { assistantConnection, assistantModels, setAssistantKey, voiceConnection } from '../../lib/api';
import { DEFAULT_ASSISTANT, reviewPreferencesPatch, vaultReviewSettings } from '../../lib/assistant/types';
import { LanguageReviewSettings } from './LanguageReviewSettings';

vi.mock('../../lib/api', () => ({
  assistantConnection: vi.fn(), assistantModels: vi.fn(), setAssistantKey: vi.fn(), voiceConnection: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(voiceConnection).mockResolvedValue({ configured: true });
  vi.mocked(assistantModels).mockResolvedValue({
    provider: 'codex',
    source: 'codex-cache',
    models: [
      { id: 'gpt-6.1-sol', label: 'gpt-6.1-sol' },
      { id: 'gpt-6.2-sol', label: 'gpt-6.2-sol' },
      { id: 'gpt-6.3-astra', label: 'gpt-6.3-astra' },
    ],
    stale: false,
  });
});

it('keeps a failed provider choice available and allows a return to offline practice', async () => {
  const user = userEvent.setup();
  const save = vi.fn().mockResolvedValue(undefined);
  vi.mocked(assistantConnection).mockResolvedValueOnce({ configured: false }).mockResolvedValueOnce({ configured: true });
  render(<LanguageReviewSettings value={DEFAULT_ASSISTANT} onSave={save} />);
  const provider = screen.getByRole('combobox', { name: 'Review provider' });
  const submit = screen.getByRole('button', { name: 'Save review settings' });
  await user.click(provider);
  await user.click(screen.getByRole('option', { name: 'ChatGPT subscription via Codex' }));
  await user.click(screen.getByTestId('language-review-model-select'));
  await user.click(screen.getByRole('option', { name: 'gpt-6.3-astra' }));
  await user.click(submit);
  expect(await screen.findByRole('alert')).toHaveTextContent('codex login');
  expect(provider).toHaveAttribute('data-value', 'codex');
  expect(save).not.toHaveBeenCalled();
  await user.click(submit);
  expect(await screen.findByText('Review settings saved.')).toBeVisible();
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ enabled: true, provider: 'codex', model: 'gpt-6.3-astra' }));
  await user.click(provider);
  await user.click(screen.getByRole('option', { name: 'Offline practice' }));
  await user.click(submit);
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }));
  expect(assistantConnection).toHaveBeenCalledTimes(2);
  expect(setAssistantKey).not.toHaveBeenCalled();
});

it('imports only practice and connector preferences, preserving other vaults and unrelated settings', () => {
  const legacy = { enabled: true, provider: 'openai', model: 'custom', voice: { provider: 'local' }, unknown: 'omit' };
  const settings = { vaults: { demo: { assistant: legacy, complete: true }, other: { complete: true } } };
  const practice = vaultReviewSettings(settings, 'demo');
  expect(practice).toMatchObject({ provider: 'openai', model: 'custom', voice: { provider: 'local' } });
  expect(practice).not.toHaveProperty('unknown');
  const patch = reviewPreferencesPatch(settings, 'demo', { ...practice, enabled: false });
  expect(vaultReviewSettings(patch, 'demo').enabled).toBe(false);
  expect(patch).toMatchObject(settings);
});

it('drops OpenRouter cloud audio consent when switching to a different transcription model in VoicePreferences', async () => {
  const user = userEvent.setup();
  const onSave = vi.fn(() => Promise.resolve());
  const whisperConsent = createVoiceCloudConsent('openrouter', 'openai/whisper-1');

  render(
    <LanguageReviewSettings
      value={{
        ...DEFAULT_ASSISTANT,
        voice: { provider: 'openrouter', model: 'openai/whisper-1', cloudConsent: whisperConsent },
      }}
      onSave={onSave}
    />,
  );

  expect(screen.getByTestId('voice-revoke-consent-btn')).toBeInTheDocument();

  // Switch transcription model from openai/whisper-1 to microsoft/mai-transcribe-2
  await user.click(screen.getByRole('combobox', { name: 'Transcription model' }));
  await user.click(screen.getByRole('option', { name: 'MAI-Transcribe 2' }));
  expect(screen.queryByTestId('voice-revoke-consent-btn')).toBeNull();

  await user.click(screen.getByRole('button', { name: 'Save voice settings' }));
  expect(onSave).toHaveBeenCalledTimes(1);
  const saved = (onSave.mock.calls[0] as unknown as [{ voice: Parameters<typeof hasVoiceCloudConsent>[0] }])[0].voice;
  expect(saved).toEqual({ provider: 'openrouter', model: 'microsoft/mai-transcribe-2' });
  expect(hasVoiceCloudConsent(saved)).toBe(false);
});
