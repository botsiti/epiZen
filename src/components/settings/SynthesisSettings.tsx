import { useState } from 'react';
import { assistantConnection, setAssistantKey } from '../../lib/api';
import type { AssistantSettings } from '../../lib/assistant/types';
import {
  MAX_SYNTHESIS_MAX_TOKENS,
  MIN_SYNTHESIS_MAX_TOKENS,
  type SynthesisDefaultPreset,
  type SynthesisSettings as SynthesisPreferences,
} from '../../lib/synthesisSettings';
import { SettingRow } from './SettingRow';

interface Props {
  value: SynthesisPreferences;
  onChange: (next: SynthesisPreferences) => void;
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
export function SynthesisSettings({ value, onChange, assistant, onSaveAssistant }: Props) {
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
        if (!/^[\w.-]{1,128}$/.test(cleanModel)) throw new Error('Enter a valid model name.');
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
          <p>Shared with Language review. Notes stay local until you start a synthesis.</p>
          <label>
            Provider
            <select
              aria-label="Synthesis AI provider"
              data-testid="synthesis-provider-select"
              value={provider}
              onChange={(event) => {
                setProvider(event.target.value);
                setStatus('');
                setError('');
                setApiKey('');
              }}
            >
              <option value="offline">Offline (disabled)</option>
              <option value="codex">ChatGPT via Codex CLI</option>
              <option value="openai">OpenAI API</option>
            </select>
          </label>
          {provider !== 'offline' && (
            <>
              <label>
                Model
                <input
                  type="text"
                  aria-label="Synthesis model"
                  data-testid="synthesis-model-input"
                  value={model}
                  onChange={(event) => {
                    setModel(event.target.value);
                    setStatus('');
                  }}
                />
              </label>
              <label>
                Reasoning effort
                <select
                  aria-label="Reasoning effort"
                  data-testid="synthesis-effort-select"
                  value={effort}
                  onChange={(event) => {
                    setEffort(event.target.value as AssistantSettings['effort']);
                    setStatus('');
                  }}
                >
                  {EFFORT_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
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
          <select
            aria-label="Default synthesis mode"
            data-testid="synthesis-default-preset-select"
            value={value.defaultPreset}
            onChange={(event) =>
              onChange({
                ...value,
                defaultPreset: event.target.value as SynthesisDefaultPreset,
              })
            }
          >
            {PRESET_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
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
      </div>
    </div>
  );
}
