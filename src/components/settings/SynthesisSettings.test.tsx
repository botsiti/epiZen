import { useState } from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { assistantConnection, assistantModels, setAssistantKey } from '../../lib/api';
import { DEFAULT_ASSISTANT, reviewPreferencesPatch, vaultReviewSettings, type AssistantSettings } from '../../lib/assistant/types';
import { DEFAULT_PERIODIC, DEFAULT_PERIODIC_FEATURES } from '../../lib/periodic';
import type { Settings, VaultFile } from '../../lib/api';
import { PROPOSE_NOTE_SYNTHESIS_TOOL, type SynthesisPort } from '../../lib/assistant/synthesis';
import { createLinkIndex } from '../../lib/linkIndex';
import { linkResolver } from '../../lib/links';
import { ALL_PLUGINS, DEFAULT_HOME_SECTIONS, DEFAULT_SYNTHESIS_SETTINGS, pluginPreferencesPatch } from '../../lib/plugins';
import { createRelationshipIndex } from '../../lib/relationships';
import { createSynthesisConsent, savedSynthesisSettings, synthesisConsentPatch } from '../../lib/synthesisSettings';
import { InlineSynthesisBar } from '../editor/InlineSynthesisBar';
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

  it('never resurrects revoked synthesis consent across disable, provider switch, switch back, reset, debounced autosave, and reload', async () => {
    const user = userEvent.setup();
    vi.mocked(assistantConnection).mockResolvedValue({ configured: true });
    vi.mocked(assistantModels).mockResolvedValue({
      provider: 'openai',
      source: 'curated',
      models: [{ id: 'gpt-6.1-sol', label: 'gpt-6.1-sol' }],
      stale: false,
    });

    const root = 'demo';
    let persisted: Settings = {
      vaults: {
        [root]: {
          complete: true,
          languageReview: { ...DEFAULT_ASSISTANT, enabled: true, provider: 'openai' },
          synthesis: { ...DEFAULT_SYNTHESIS_SETTINGS, consent: createSynthesisConsent('openai') },
        },
      },
    };

    function IntegratedHarness() {
      const [settings, setSettings] = useState<Settings>(persisted);
      const currentReview = vaultReviewSettings(settings, root);
      const currentSynthesis = savedSynthesisSettings(settings, root);

      const handleSaveAssistant = (next: AssistantSettings) => {
        const previous = vaultReviewSettings(persisted, root);
        let patch = reviewPreferencesPatch(persisted, root, next);
        if (!next.enabled || previous.enabled !== next.enabled || previous.provider !== next.provider) {
          patch = synthesisConsentPatch({ ...persisted, ...patch }, root, undefined);
        }
        persisted = { ...persisted, ...patch };
        setSettings(persisted);
        return Promise.resolve();
      };

      const handleResetConsent = () => {
        const patch = synthesisConsentPatch(persisted, root, undefined);
        persisted = { ...persisted, ...patch };
        setSettings(persisted);
        return Promise.resolve();
      };

      const handleSaveSettings = (draft: SettingsDraft) => {
        const latestConsent = savedSynthesisSettings(persisted, root).consent;
        const mergedSynthesis = draft.synthesis
          ? {
              maxTokens: draft.synthesis.maxTokens,
              defaultPreset: draft.synthesis.defaultPreset,
              showCornerIcon: draft.synthesis.showCornerIcon,
              ...(latestConsent ? { consent: latestConsent } : {}),
            }
          : undefined;
        const patch = pluginPreferencesPatch(
          persisted,
          root,
          draft.plugins ?? ALL_PLUGINS,
          draft.homeSections ?? DEFAULT_HOME_SECTIONS,
          undefined,
          draft.pluginDisplay,
          draft.calendarImport,
          draft.language,
          mergedSynthesis,
        );
        persisted = { ...persisted, ...patch };
        setSettings(persisted);
        return Promise.resolve();
      };

      return (
        <SettingsScreen
          initialSection="synthesis"
          plugins={ALL_PLUGINS}
          synthesis={currentSynthesis}
          onResetSynthesisConsent={handleResetConsent}
          synthesisAssistant={{ value: currentReview, onSave: handleSaveAssistant }}
          periodic={DEFAULT_PERIODIC}
          features={DEFAULT_PERIODIC_FEATURES}
          birthDate=""
          podcasts={{ artwork: 'show' }}
          folders={[]}
          onSave={handleSaveSettings}
        />
      );
    }

    const assertInlineSynthesisBlocksWithoutFreshConfirmation = async () => {
      const files: VaultFile[] = [{ path: 'Notes/Core.md', kind: 'note' }];
      const texts = new Map<string, string>([['Notes/Core.md', 'Personal reflection.']]);
      const resolve = linkResolver(files);
      const port: SynthesisPort = {
        connection: vi.fn(() => Promise.resolve({ configured: true })),
        respond: vi.fn(() =>
          Promise.resolve({
            output: [{
              type: 'function_call',
              call_id: 'syn-check',
              name: PROPOSE_NOTE_SYNTHESIS_TOOL,
              arguments: JSON.stringify({ title: 'T', summary: 'S', markdown: 'M' }),
            }],
          }),
        ),
      };
      // Reload fresh from persisted store:
      const reloadedReview = vaultReviewSettings(persisted, root);
      const reloadedSynthesis = savedSynthesisSettings(persisted, root);
      expect(reloadedSynthesis.consent).toBeUndefined();

      const { unmount } = render(
        <InlineSynthesisBar
          contextInput={{
            notePath: 'Notes/Core.md',
            noteText: 'Personal reflection.',
            files,
            texts,
            links: createLinkIndex()(texts, files, false, resolve),
            relationships: createRelationshipIndex()(texts, files, resolve),
          }}
          settings={reloadedReview}
          consent={reloadedSynthesis.consent}
          port={port}
          onInsertAtCursor={vi.fn()}
          onAppendSection={vi.fn()}
          onCreateEvergreen={vi.fn()}
          onClose={vi.fn()}
        />,
      );
      await user.click(screen.getByTestId('synthesis-preset-neighborhood'));
      expect(port.respond).not.toHaveBeenCalled();
      expect(screen.getByTestId('synthesis-consent-modal')).toBeInTheDocument();
      unmount();
    };

    const view = render(<IntegratedHarness />);

    // 1. Disable AI (openai -> offline): Reset consent disappears immediately, and debounced autosave does NOT resurrect consent.
    expect(screen.getByTestId('synthesis-reset-consent-btn')).toBeVisible();
    await user.click(screen.getByTestId('synthesis-provider-select'));
    await user.click(screen.getByRole('option', { name: 'Offline (disabled)' }));
    await user.click(screen.getByTestId('synthesis-save-provider'));
    expect(savedSynthesisSettings(persisted, root).consent).toBeUndefined();
    expect(screen.queryByTestId('synthesis-reset-consent-btn')).toBeNull();
    expect(screen.getByTestId('synthesis-consent-status')).toHaveTextContent(/Required on first use/i);

    // Edit an unrelated Synthesis setting and flush debounced autosave.
    await user.click(screen.getByTestId('synthesis-corner-icon-switch'));
    await act(async () => { await flushAll(); });
    expect(savedSynthesisSettings(persisted, root).consent).toBeUndefined();

    // Re-enable same provider (offline -> openai): consent stays revoked across reload and blocks synthesis send.
    await user.click(screen.getByTestId('synthesis-provider-select'));
    await user.click(screen.getByRole('option', { name: 'OpenAI API' }));
    await user.click(screen.getByTestId('synthesis-save-provider'));
    expect(savedSynthesisSettings(persisted, root).consent).toBeUndefined();
    view.unmount();
    await assertInlineSynthesisBlocksWithoutFreshConfirmation();

    // 2. Grant consent for openai, switch provider (openai -> codex), edit setting, switch back (codex -> openai), reload.
    persisted = { ...persisted, ...synthesisConsentPatch(persisted, root, createSynthesisConsent('openai')) };
    const view2 = render(<IntegratedHarness />);
    expect(screen.getByTestId('synthesis-reset-consent-btn')).toBeVisible();

    // Queue a debounced Settings edit BEFORE switching provider to test race with in-flight debounce!
    await user.click(screen.getByTestId('synthesis-corner-icon-switch'));
    await user.click(screen.getByTestId('synthesis-provider-select'));
    await user.click(screen.getByRole('option', { name: 'ChatGPT via Codex CLI' }));
    await user.click(screen.getByTestId('synthesis-save-provider'));
    await act(async () => { await flushAll(); });
    expect(savedSynthesisSettings(persisted, root).consent).toBeUndefined();
    expect(screen.queryByTestId('synthesis-reset-consent-btn')).toBeNull();

    // Switch back to OpenAI API -> still unconsented across reload.
    await user.click(screen.getByTestId('synthesis-provider-select'));
    await user.click(screen.getByRole('option', { name: 'OpenAI API' }));
    await user.click(screen.getByTestId('synthesis-save-provider'));
    await act(async () => { await flushAll(); });
    expect(savedSynthesisSettings(persisted, root).consent).toBeUndefined();
    view2.unmount();
    await assertInlineSynthesisBlocksWithoutFreshConfirmation();

    // 3. Grant consent for openai, click Reset consent while a debounced Settings save is queued, flush, reload.
    persisted = { ...persisted, ...synthesisConsentPatch(persisted, root, createSynthesisConsent('openai')) };
    const view3 = render(<IntegratedHarness />);
    await user.click(screen.getByTestId('synthesis-corner-icon-switch'));
    await user.click(screen.getByTestId('synthesis-reset-consent-btn'));
    await act(async () => { await flushAll(); });
    expect(savedSynthesisSettings(persisted, root).consent).toBeUndefined();
    expect(screen.queryByTestId('synthesis-reset-consent-btn')).toBeNull();
    view3.unmount();
    await assertInlineSynthesisBlocksWithoutFreshConfirmation();
  });
});
