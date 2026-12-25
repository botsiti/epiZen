import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { assistantConnection, setAssistantKey, voiceConnection } from '../../lib/api';
import { DEFAULT_ASSISTANT, reviewPreferencesPatch, vaultReviewSettings } from '../../lib/assistant/types';
import { LanguageReviewSettings } from './LanguageReviewSettings';

vi.mock('../../lib/api', () => ({
  assistantConnection: vi.fn(), setAssistantKey: vi.fn(), voiceConnection: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(voiceConnection).mockResolvedValue({ configured: true });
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
  await user.click(submit);
  expect(await screen.findByRole('alert')).toHaveTextContent('codex login');
  expect(provider).toHaveAttribute('data-value', 'codex');
  expect(save).not.toHaveBeenCalled();
  await user.click(submit);
  expect(await screen.findByText('Review settings saved.')).toBeVisible();
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ enabled: true, provider: 'codex' }));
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
