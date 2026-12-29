import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { assistantConnection, assistantModels, setAssistantKey } from '../../lib/api';
import { DEFAULT_ASSISTANT, reviewPreferencesPatch, vaultReviewSettings, type AssistantSettings } from '../../lib/assistant/types';
import { DEFAULT_PERIODIC, DEFAULT_PERIODIC_FEATURES } from '../../lib/periodic';
import { ALL_PLUGINS, DEFAULT_SYNTHESIS_SETTINGS } from '../../lib/plugins';
import { createSynthesisConsent } from '../../lib/synthesisSettings';
import { flushAll } from '../../lib/saving';
import { SettingsScreen, type SettingsDraft } from './SettingsScreen';

vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return {
    ...actual,
    assistantConnection: vi.fn(),
    assistantModels: vi.fn(),
    setAssistantKey: vi.fn(),
  };
});

describe('Settings → Synthesis Core Plugin', () => {
  it('configures AI provider in sync with vaultReviewSettings and autosaves per-vault synthesis preferences', async () => {
    const user = userEvent.setup();
    vi.mocked(assistantConnection).mockResolvedValue({ configured: true });
    vi.mocked(assistantModels).mockResolvedValue({
      provider: 'openai',
      source: 'curated',
      models: [
        { id: 'gpt-6.1-sol', label: 'gpt-6.1-sol' },
        { id: 'gpt-6.2-sol', label: 'gpt-6.2-sol' },
        { id: 'gpt-6.3-astra', label: 'gpt-6.3-astra' },
      ],
      stale: false,
    });
    vi.mocked(setAssistantKey).mockResolvedValue({ configured: true });

    let persistedSettings = { vaults: { demo: { complete: true } } };
    const onSaveAssistant = vi.fn((next: AssistantSettings) => {
      persistedSettings = { ...persistedSettings, ...reviewPreferencesPatch(persistedSettings, 'demo', next) };
      return Promise.resolve();
    });
    const onSave = vi.fn<(draft: SettingsDraft) => Promise<void>>().mockResolvedValue(undefined);

    render(
      <SettingsScreen
        initialSection="synthesis"
        plugins={ALL_PLUGINS}
        synthesis={DEFAULT_SYNTHESIS_SETTINGS}
        synthesisAssistant={{ value: DEFAULT_ASSISTANT, onSave: onSaveAssistant }}
        periodic={DEFAULT_PERIODIC}
        features={DEFAULT_PERIODIC_FEATURES}
        birthDate=""
        podcasts={{ artwork: 'show' }}
        folders={[]}
        onSave={onSave}
      />,
    );

    expect(screen.getByTestId('synthesis-settings')).toBeVisible();

    // Configure OpenAI provider, model, reasoning effort, and API key.
    await user.click(screen.getByTestId('synthesis-provider-select'));
    await user.click(screen.getByRole('option', { name: 'OpenAI API' }));
    await user.click(screen.getByTestId('synthesis-model-select'));
    await user.click(screen.getByRole('option', { name: 'gpt-6.2-sol' }));
    await user.click(screen.getByTestId('synthesis-effort-select'));
    await user.click(screen.getByRole('option', { name: 'High' }));
    await user.type(screen.getByTestId('synthesis-api-key-input'), 'sk-test-secret');
    await user.click(screen.getByTestId('synthesis-save-provider'));

    expect(setAssistantKey).toHaveBeenCalledWith('sk-test-secret');
    expect(assistantConnection).toHaveBeenCalledWith('openai');
    expect(onSaveAssistant).toHaveBeenCalledWith(expect.objectContaining({
      enabled: true,
      provider: 'openai',
      model: 'gpt-6.2-sol',
      effort: 'high',
    }));
    // Underlying vaultReviewSettings stays cleanly in sync (shared with Language review).
    expect(vaultReviewSettings(persistedSettings, 'demo')).toMatchObject({
      enabled: true,
      provider: 'openai',
      model: 'gpt-6.2-sol',
      effort: 'high',
    });
    expect(screen.getByText('AI provider settings saved.')).toBeVisible();

    // Update Synthesis-specific preferences (token cap, default mode, corner bulb toggle).
    const tokensInput = screen.getByTestId('synthesis-max-tokens-input');
    await user.clear(tokensInput);
    await user.type(tokensInput, '9500');
    await user.click(screen.getByTestId('synthesis-default-preset-select'));
    await user.click(screen.getByRole('option', { name: 'Tensions & connections' }));
    await user.click(screen.getByTestId('synthesis-corner-icon-switch'));
    await act(async () => {
      await flushAll();
    });

    const lastDraft = onSave.mock.lastCall?.[0];
    expect(lastDraft?.synthesis).toEqual({
      maxTokens: 9500,
      defaultPreset: 'tensions',
      showCornerIcon: false,
    });
  });

  it('hides synthesis controls when the Synthesis Core Plugin is disabled and lets the user re-enable it', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<(draft: SettingsDraft) => Promise<void>>().mockResolvedValue(undefined);

    render(
      <SettingsScreen
        initialSection="synthesis"
        plugins={{ ...ALL_PLUGINS, synthesis: false }}
        synthesis={DEFAULT_SYNTHESIS_SETTINGS}
        synthesisAssistant={{ value: DEFAULT_ASSISTANT, onSave: vi.fn().mockResolvedValue(undefined) }}
        periodic={DEFAULT_PERIODIC}
        features={DEFAULT_PERIODIC_FEATURES}
        birthDate=""
        podcasts={{ artwork: 'show' }}
        folders={[]}
        onSave={onSave}
      />,
    );

    expect(screen.queryByTestId('synthesis-settings')).toBeNull();
    expect(screen.getByText(/Enable Synthesis to configure/i)).toBeVisible();

    await user.click(screen.getByRole('switch', { name: 'Enable Synthesis' }));
    expect(screen.getByTestId('synthesis-settings')).toBeVisible();
    await act(async () => {
      await flushAll();
    });
    expect(onSave.mock.lastCall?.[0]?.plugins?.synthesis).toBe(true);
  });

  it('preserves saved legacy models, supports Custom model entry, marks stale Codex cache, and ignores stale provider responses', async () => {
    const user = userEvent.setup();
    vi.mocked(assistantConnection).mockResolvedValue({ configured: true });

    let resolveCodex!: (value: Awaited<ReturnType<typeof assistantModels>>) => void;
    const codexPromise = new Promise<Awaited<ReturnType<typeof assistantModels>>>((resolve) => {
      resolveCodex = resolve;
    });
    vi.mocked(assistantModels).mockImplementation((provider) => {
      if (provider === 'codex') return codexPromise;
      return Promise.resolve({
        provider: 'openai',
        source: 'curated',
        models: [{ id: 'gpt-6.3-astra', label: 'gpt-6.3-astra' }],
        stale: false,
      });
    });

    const onSaveAssistant = vi.fn().mockResolvedValue(undefined);
    render(
      <SettingsScreen
        initialSection="synthesis"
        plugins={ALL_PLUGINS}
        synthesis={DEFAULT_SYNTHESIS_SETTINGS}
        synthesisAssistant={{
          value: { ...DEFAULT_ASSISTANT, enabled: true, provider: 'codex', model: 'legacy-saved-model' },
          onSave: onSaveAssistant,
        }}
        periodic={DEFAULT_PERIODIC}
        features={DEFAULT_PERIODIC_FEATURES}
        birthDate=""
        podcasts={{ artwork: 'show' }}
        folders={[]}
        onSave={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    // Saved unknown/legacy model stays selected without overwriting
    const modelSelect = screen.getByTestId('synthesis-model-select');
    expect(modelSelect).toHaveAttribute('data-value', 'legacy-saved-model');

    // Switch quickly to OpenAI before Codex IPC resolves; stale Codex response must not overwrite OpenAI options
    await user.click(screen.getByTestId('synthesis-provider-select'));
    await user.click(screen.getByRole('option', { name: 'OpenAI API' }));
    await act(async () => {
      resolveCodex({
        provider: 'codex',
        source: 'codex-cache',
        models: [{ id: 'codex-only-model', label: 'Codex Only' }],
        cacheAgeSeconds: 900_000,
        stale: true,
      });
      await Promise.resolve();
    });

    await user.click(modelSelect);
    expect(screen.queryByRole('option', { name: 'Codex Only' })).toBeNull();
    expect(screen.getByRole('option', { name: 'gpt-6.3-astra' })).toBeVisible();

    // Pick Custom model and enter a custom slug
    await user.click(screen.getByRole('option', { name: 'Custom model…' }));
    const customInput = screen.getByTestId('synthesis-model-input');
    await user.clear(customInput);
    await user.type(customInput, 'gpt-custom-9');
    await user.click(screen.getByTestId('synthesis-save-provider'));
    expect(onSaveAssistant).toHaveBeenCalledWith(expect.objectContaining({ provider: 'openai', model: 'gpt-custom-9' }));

    // Switch back to Codex: stale cache displays subtle note
    vi.mocked(assistantModels).mockResolvedValueOnce({
      provider: 'codex',
      source: 'codex-cache',
      models: [{ id: 'codex-cached-1', label: 'Codex Cached 1' }],
      cacheAgeSeconds: 900_000,
      stale: true,
    });
    await user.click(screen.getByTestId('synthesis-provider-select'));
    await user.click(screen.getByRole('option', { name: 'ChatGPT via Codex CLI' }));
    expect(await screen.findByTestId('assistant-model-cache-note')).toHaveTextContent('From Codex’s local cache');
  });

  it('displays saved synthesis consent recipient and lets the user reset consent', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn<(draft: SettingsDraft) => Promise<void>>().mockResolvedValue(undefined);

    render(
      <SettingsScreen
        initialSection="synthesis"
        plugins={ALL_PLUGINS}
        synthesis={{ ...DEFAULT_SYNTHESIS_SETTINGS, consent: createSynthesisConsent('codex') }}
        synthesisAssistant={{ value: { ...DEFAULT_ASSISTANT, enabled: true, provider: 'codex' }, onSave: vi.fn() }}
        periodic={DEFAULT_PERIODIC}
        features={DEFAULT_PERIODIC_FEATURES}
        birthDate=""
        podcasts={{ artwork: 'show' }}
        folders={[]}
        onSave={onSave}
      />,
    );

    expect(screen.getByText(/Consumer ChatGPT via Codex CLI/i)).toBeVisible();
    await user.click(screen.getByTestId('synthesis-reset-consent-btn'));
    await act(async () => {
      await flushAll();
    });

    expect(onSave.mock.lastCall?.[0]?.synthesis?.consent).toBeUndefined();
    expect(screen.getByTestId('synthesis-consent-status')).toHaveTextContent(/Required on first use/i);
  });
});
