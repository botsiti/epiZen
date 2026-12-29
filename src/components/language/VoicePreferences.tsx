import { useEffect, useState } from 'react';
import { setVoiceKey, voiceConnection } from '../../lib/api';
import { hasVoiceCloudConsent, VOICE_MODELS, VOICE_MODEL_OPTIONS, type VoiceSettings } from '../../lib/assistant/voice';
import { Select } from '../Select';

export function VoicePreferences({ value, onSave, onBusy, disabled }: { disabled?: boolean; value: VoiceSettings; onSave: (value: VoiceSettings) => Promise<void>; onBusy?: (busy: boolean) => void }) {
  const [draft, setDraft] = useState(value), [key, setKey] = useState('');
  const [customModel, setCustomModel] = useState(value.provider !== 'local' && !VOICE_MODEL_OPTIONS[value.provider].some((option) => option.id === value.model));
  const [configured, setConfigured] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<string>(), [saved, setSaved] = useState(false);
  useEffect(() => {
    let gone = false;
    void voiceConnection(draft.provider).then((connection) => { if (!gone) setConfigured(connection.configured); }).catch((error: unknown) => { if (!gone) { setConfigured(false); setError(String(error)); } });
    return () => { gone = true; };
  }, [draft.provider]);
  const save = async () => {
    setBusy(true); onBusy?.(true); setError(undefined); setSaved(false);
    try {
      if (draft.provider !== 'local') {
        if (!/^[\w./:-]{1,128}$/.test(draft.model.trim())) throw new Error('Enter a valid transcription model identifier.');
        if (key.trim()) { await setVoiceKey(draft.provider, key.trim()); setKey(''); }
        const connection = await voiceConnection(draft.provider);
        setConfigured(connection.configured);
        if (!connection.configured) throw new Error('Enter an API key for the selected voice provider.');
      }
      const cleanModel = draft.provider === 'local' ? '' : draft.model.trim();
      const retainedConsent =
        draft.provider !== 'local' && hasVoiceCloudConsent({ provider: draft.provider, model: cleanModel, cloudConsent: value.cloudConsent })
          ? value.cloudConsent
          : undefined;
      await onSave({
        provider: draft.provider,
        model: cleanModel,
        ...(retainedConsent ? { cloudConsent: retainedConsent } : {}),
      });
      setSaved(true);
    } catch (error) { setError(String(error)); } finally { setBusy(false); onBusy?.(false); }
  };
  const revokeConsent = async () => {
    setBusy(true); onBusy?.(true); setError(undefined); setSaved(false);
    try {
      await onSave({ provider: value.provider, model: value.model });
      setDraft({ provider: value.provider, model: value.model });
      setSaved(true);
    } catch (error) { setError(String(error)); } finally { setBusy(false); onBusy?.(false); }
  };
  const hasCurrentConsent = draft.provider !== 'local' && value.provider === draft.provider && hasVoiceCloudConsent({ provider: draft.provider, model: draft.model.trim(), cloudConsent: value.cloudConsent });
  return <section className="preferences-card language-voice" aria-label="Voice settings">
    <h3>Dictation</h3>
    <p className="preferences-footnote">Speaking practice defaults to on-device macOS Speech Recognition. Optional cloud transcription requires explicit selection and first-use audio consent.</p>
    <fieldset disabled={busy || disabled}>
      <label>Voice provider<Select
        aria-label="Voice provider"
        value={draft.provider}
        onChange={(next) => {
          const provider = next;
          setDraft({ provider, model: VOICE_MODELS[provider] }); setCustomModel(false); setKey(''); setConfigured(false); setError(undefined); setSaved(false);
        }}
        options={[
          { value: 'local', label: 'On this Mac · on-device' },
          { value: 'openai', label: 'OpenAI API' },
          { value: 'openrouter', label: 'OpenRouter' },
        ]}
      /></label>
      {draft.provider === 'local' ? <p className="preferences-footnote">Audio stays on your Mac. On macOS 26 or later, Apple can download the language model on first use. For older systems or unsupported languages, enable Dictation in System Settings → Keyboard.</p> : <>
        <label>Transcription model<Select
          aria-label="Transcription model"
          value={customModel ? 'custom' : draft.model}
          onChange={(next) => {
            setCustomModel(next === 'custom'); setDraft({ ...draft, model: next === 'custom' ? '' : next }); setSaved(false);
          }}
          options={[
            ...VOICE_MODEL_OPTIONS[draft.provider].map((option) => ({ value: option.id, label: option.label })),
            { value: 'custom', label: 'Custom model…' },
          ]}
        /></label>
        {customModel && <label>Custom transcription model<input aria-label="Custom transcription model" spellCheck={false} value={draft.model} placeholder="provider/model-id" onChange={(event) => { setDraft({ ...draft, model: event.target.value }); setSaved(false); }} /></label>}
        <label>{draft.provider === 'openrouter' ? 'OpenRouter' : 'OpenAI'} voice API key<input type="password" aria-label="Voice API key" autoComplete="off" spellCheck={false} value={key} placeholder={configured ? 'Key stored · paste to replace' : 'Paste your API key'} onChange={(event) => { setKey(event.target.value); setSaved(false); }} /></label>
        <p className="preferences-footnote">Stored in macOS Keychain. Epizen asks for first-use audio consent before uploading recordings (up to 20 MB) to {draft.provider === 'openrouter' ? 'OpenRouter and the selected upstream transcription provider' : 'OpenAI API (api.openai.com)'}. API usage is billed by that provider.{draft.provider === 'openai' && ' Uses the same OpenAI key as Language review.'}</p>
        {hasCurrentConsent && <p className="preferences-footnote">Cloud audio upload consent is active for {draft.provider === 'openrouter' ? `OpenRouter (${draft.model.trim()})` : 'OpenAI API'}. <button type="button" className="quiet-button" data-testid="voice-revoke-consent-btn" onClick={() => void revokeConsent()}>Revoke consent</button></p>}
      </>}
      <button type="button" className="quiet-button" onClick={() => void save()}>{busy ? 'Saving voice settings…' : 'Save voice settings'}</button>
    </fieldset>
    {saved && <p role="status">Voice settings saved.</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
