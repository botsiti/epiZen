import { useState } from 'react';
import { assistantConnection, setAssistantKey } from '../../lib/api';
import { isValidModelId } from '../../lib/assistant/models';
import type { AssistantSettings } from '../../lib/assistant/types';
import { Select } from '../Select';
import { AssistantModelPicker } from '../settings/AssistantModelPicker';
import { VoicePreferences } from './VoicePreferences';

interface Props {
  value: AssistantSettings;
  onSave: (value: AssistantSettings) => Promise<void>;
}

/** Practice works offline. Only an explicit choice enables a review provider. */
export function LanguageReviewSettings({ value, onSave }: Props) {
  const [seenValue, setSeenValue] = useState(value);
  const [provider, setProvider] = useState(value.enabled ? value.provider : 'offline');
  const [model, setModel] = useState(value.model);
  if (value !== seenValue) {
    setSeenValue(value);
    setProvider(value.enabled ? value.provider : 'offline');
    setModel(value.model);
  }
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true); setError(''); setStatus('');
    try {
      if (provider === 'offline') await onSave({ ...value, enabled: false });
      else {
        if (!isValidModelId(model)) throw new Error('Enter a valid model name.');
        if (provider === 'openai' && key.trim()) { await setAssistantKey(key.trim()); setKey(''); }
        const connection = await assistantConnection(provider === 'openai' ? 'openai' : 'codex');
        if (!connection.configured) throw new Error(provider === 'openai' ? 'Enter an OpenAI API key.' : 'Sign in using codex login on this Mac.');
        await onSave({ ...value, enabled: true, model: model.trim(), provider: provider === 'openai' ? 'openai' : 'codex' });
      }
      setStatus('Review settings saved.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  return <div className="language-connections">
    <fieldset className="preferences-card" disabled={busy}>
      <h3>Language review</h3>
      <label>Review provider<Select
        aria-label="Review provider"
        value={provider}
        onChange={(next) => {
          setProvider(next); setStatus(''); setError(''); setKey('');
        }}
        options={[
          { value: 'offline', label: 'Offline practice' },
          { value: 'codex', label: 'ChatGPT subscription via Codex' },
          { value: 'openai', label: 'OpenAI API' },
        ]}
      /></label>
      {provider !== 'offline' && <>
        <p>Requested evaluations send the exercise, submission and relevant study context to the selected provider.</p>
        <AssistantModelPicker
          provider={provider === 'openai' ? 'openai' : 'codex'}
          value={model}
          ariaLabel="Review model"
          selectTestId="language-review-model-select"
          inputTestId="language-review-model-input"
          onChange={(next) => { setModel(next); setStatus(''); setError(''); }}
        />
      </>}
      {provider === 'openai' && <label>OpenAI API key · billed separately
        <input type="password" autoComplete="off" placeholder="Use the saved key or paste a replacement"
          value={key} onChange={event => { setKey(event.target.value); setStatus(''); }} /></label>}
      <button type="button" className="quiet-button" onClick={() => void save()}>Save review settings</button>
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
    </fieldset>
    <VoicePreferences disabled={busy} value={value.voice} onSave={voice => onSave({ ...value, voice })} onBusy={setBusy} />
  </div>;
}
