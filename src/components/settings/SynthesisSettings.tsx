import { useState } from 'react';
import { assistantConnection, setAssistantKey } from '../../lib/api';
import { isValidModelId } from '../../lib/assistant/models';
import type { AssistantSettings } from '../../lib/assistant/types';
import {
  MAX_SYNTHESIS_MAX_TOKENS,
  MIN_SYNTHESIS_MAX_TOKENS,
  synthesisProviderDisclosure,
  type SynthesisDefaultPreset,
  type SynthesisSettings as SynthesisPreferences,
} from '../../lib/synthesisSettings';
import { Select } from '../Select';
import { AssistantModelPicker } from './AssistantModelPicker';
import { SettingRow } from './SettingRow';

interface Props {
  value: SynthesisPreferences;
  onChange: (next: SynthesisPreferences) => void;
  onResetConsent?: () => Promise<void>;
  assistant?: AssistantSettings;
  onSaveAssistant?: (next: AssistantSettings) => Promise<void>;
}

const EFFORT_OPTIONS: readonly { value: AssistantSettings['effort']; label: string }[] = [
  { value: 'default', label: 'Default' },
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra high' },
];

const PRESET_OPTIONS: readonly { value: SynthesisDefaultPreset; label: string }[] = [
  { value: 'auto', label: 'Auto (Distill on Daily notes)' },
  { value: 'neighborhood', label: 'Linked notes' },
  { value: 'distill', label: 'Distill captures & highlights' },
  { value: 'tensions', label: 'Tensions & connections' },
  { value: 'evergreen', label: 'Evergreen principle' },
];

/** Dedicated Settings → Synthesis panel: shared AI provider credentials + per-vault synthesis preferences. */
export function SynthesisSettings({ value, onChange, onResetConsent, assistant, onSaveAssistant }: Props) {
  const [seenAssistant, setSeenAssistant] = useState(assistant);
  const [provider, setProvider] = useState(assistant?.enabled ? assistant.provider : 'offline');
  const [model, setModel] = useState(assistant?.model ?? 'gpt-6.1-sol');
  const [effort, setEffort] = useState<AssistantSettings['effort']>(assistant?.effort ?? 'default');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [tokensDraft, setTokensDraft] = useState<string>();

  if (assistant !== seenAssistant) {
    setSeenAssistant(assistant);
    if (assistant) {
      setProvider(assistant.enabled ? assistant.provider : 'offline');
      setModel(assistant.model);
      setEffort(assistant.effort);
    }
  }

  const saveProvider = async () => {
    if (!assistant || !onSaveAssistant) return;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      if (provider === 'offline') {
        await onSaveAssistant({ ...assistant, enabled: false });
      } else {
        const cleanModel = model.trim();
        if (!isValidModelId(cleanModel)) throw new Error('Enter a valid model name.');
        const nextProvider = provider === 'openai' ? 'openai' : 'codex';
        if (nextProvider === 'openai' && apiKey.trim()) {
          await setAssistantKey(apiKey.trim());
          setApiKey('');
        }
        const connection = await assistantConnection(nextProvider);
        if (!connection.configured) {
          throw new Error(
            nextProvider === 'openai'
              ? 'Enter an OpenAI API key.'
              : 'Sign in using codex login on this Mac.',
          );
        }
        await onSaveAssistant({
          ...assistant,
          enabled: true,
          provider: nextProvider,
          model: cleanModel,
          effort,
        });
      }
      setStatus('AI provider settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="language-connections" data-testid="synthesis-settings">
      {assistant && onSaveAssistant && (
        <fieldset className="preferences-card" disabled={busy}>
          <h3>AI provider</h3>
          <p>Shared with Language review. Notes stay local until you confirm consent and run a synthesis, which can include the active note (including journal/daily fields), periodic Daily notes (up to 7 Daily notes for Daily/Weekly/Distill, or Daily notes across the active month for Monthly notes within the token budget), and linked notes. Switching providers asks for consent again.</p>
          <label>
            Provider
            <Select
              aria-label="Synthesis AI provider"
              data-testid="synthesis-provider-select"
              value={provider}
              onChange={(next) => {
                setProvider(next);
                setStatus('');
                setError('');
                setApiKey('');
              }}
              options={[
                { value: 'offline', label: 'Offline (disabled)' },
                { value: 'codex', label: 'ChatGPT via Codex CLI' },
                { value: 'openai', label: 'OpenAI API' },
              ]}
            />
          </label>
          {provider !== 'offline' && (
            <>
              <AssistantModelPicker
                provider={provider === 'openai' ? 'openai' : 'codex'}
                value={model}
                ariaLabel="Synthesis model"
                selectTestId="synthesis-model-select"
                inputTestId="synthesis-model-input"
                onChange={(next) => {
                  setModel(next);
                  setStatus('');
                  setError('');
                }}
              />
              <label>
                Reasoning effort
                <Select
                  aria-label="Reasoning effort"
                  data-testid="synthesis-effort-select"
                  value={effort}
                  onChange={(next) => {
                    setEffort(next);
                    setStatus('');
                    setError('');
                  }}
                  options={EFFORT_OPTIONS}
                />
              </label>
            </>
          )}
          {provider === 'openai' && (
            <label>
              OpenAI API key · stored in macOS Keychain
              <input
                type="password"
                autoComplete="off"
                aria-label="OpenAI API key"
                data-testid="synthesis-api-key-input"
                placeholder="Use the saved key or paste a replacement"
                value={apiKey}
                onChange={(event) => {
                  setApiKey(event.target.value);
                  setStatus('');
                }}
              />
            </label>
          )}
          <button
            type="button"
            className="quiet-button"
            data-testid="synthesis-save-provider"
            onClick={() => void saveProvider()}
          >
            Save provider
          </button>
          {status && <p role="status">{status}</p>}
          {error && <p role="alert">{error}</p>}
        </fieldset>
      )}

      <div className="preferences-card" data-testid="synthesis-preferences-card">
        <SettingRow
          title="Context token cap"
          description="Maximum approximate tokens gathered from the active note, daily captures, and linked notes."
        >
          <input
            type="number"
            min={MIN_SYNTHESIS_MAX_TOKENS}
            max={MAX_SYNTHESIS_MAX_TOKENS}
            step={500}
            aria-label="Context token cap"
            data-testid="synthesis-max-tokens-input"
            value={tokensDraft ?? String(value.maxTokens)}
            onChange={(event) => {
              const raw = event.target.value;
              setTokensDraft(raw);
              const parsed = Number(raw);
              if (raw.trim() !== '' && Number.isFinite(parsed)) {
                onChange({
                  ...value,
                  maxTokens: Math.min(MAX_SYNTHESIS_MAX_TOKENS, Math.max(MIN_SYNTHESIS_MAX_TOKENS, Math.round(parsed))),
                });
              }
            }}
            onBlur={() => setTokensDraft(undefined)}
          />
        </SettingRow>
        <SettingRow
          title="Default mode"
          description="Preselected action when opening Synthesis."
        >
          <Select
            aria-label="Default synthesis mode"
            data-testid="synthesis-default-preset-select"
            value={value.defaultPreset}
            align="end"
            onChange={(next) =>
              onChange({
                ...value,
                defaultPreset: next,
              })
            }
            options={PRESET_OPTIONS}
          />
        </SettingRow>
        <SettingRow
          title="Corner bulb icon"
          description="Show the quiet synthesis icon beside the edit button in note headers. You can still press ⇧⌘K when hidden."
        >
          <input
            type="checkbox"
            role="switch"
            className="preference-switch"
            aria-label="Show corner bulb icon"
            data-testid="synthesis-corner-icon-switch"
            checked={value.showCornerIcon}
            onChange={(event) =>
              onChange({
                ...value,
                showCornerIcon: event.target.checked,
              })
            }
          />
        </SettingRow>
        <SettingRow
          title="Synthesis data consent"
          description={
            value.consent
              ? `Confirmed for ${synthesisProviderDisclosure(value.consent.provider).recipientName}. Switching providers prompts again.`
              : 'Not confirmed yet. Epizen asks for explicit consent before sending notes for synthesis.'
          }
        >
          {value.consent ? (
            <button
              type="button"
              className="quiet-button"
              data-testid="synthesis-reset-consent-btn"
              disabled={busy}
              onClick={() => {
                if (onResetConsent) {
                  setBusy(true);
                  setError('');
                  setStatus('');
                  void onResetConsent()
                    .then(() => setStatus('Synthesis consent reset.'))
                    .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)))
                    .finally(() => setBusy(false));
                } else {
                  onChange({ ...value, consent: undefined });
                }
              }}
            >
              Reset consent
            </button>
          ) : (
            <span className="faint" data-testid="synthesis-consent-status">Required on first use</span>
          )}
        </SettingRow>
      </div>
    </div>
  );
}
