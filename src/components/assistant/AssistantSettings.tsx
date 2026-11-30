import { useAutosave } from '../useAutosave';
import { CompanionPreferences } from './CompanionPreferences';
import { ModelPreferences } from './ModelPreferences';
import { VoicePreferences } from './VoicePreferences';
import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { assistantConnection, setAssistantKey } from '../../lib/api';
import { safeNotePath } from '../../lib/assistant/changes';
import type { AssistantProvider, AssistantSettings as Preferences } from '../../lib/assistant/types';
interface Props { pluginEnabled?: boolean; workspace?: boolean; backLabel?: string; value: Preferences; configured: boolean; profileExists: boolean; onSave: (value: Preferences) => Promise<void>; onCompanionChange: (value: Partial<Pick<Preferences, 'desktopPet' | 'petMotion'>>) => Promise<void>; onConnection: (provider?: AssistantProvider) => Promise<void>; onProfile: () => void; onBack: () => void }
export function AssistantSettings({ workspace, pluginEnabled = true, backLabel = 'Conversation', value, configured, profileExists, onSave, onCompanionChange, onConnection, onProfile, onBack }: Props) {
  const [draft, setDraft] = useState(value), [key, setKey] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const [seenPet, setSeenPet] = useState({ desktopPet: value.desktopPet, petMotion: value.petMotion });
  if (seenPet.desktopPet !== value.desktopPet || seenPet.petMotion !== value.petMotion) {
    const next = { desktopPet: value.desktopPet, petMotion: value.petMotion };
    setSeenPet(next); setDraft({ ...draft, ...next });
  }
  const [seenVoice, setSeenVoice] = useState(value.voice);
  if (seenVoice.provider !== value.voice.provider || seenVoice.model !== value.voice.model) {
    setSeenVoice(value.voice); setDraft({ ...draft, voice: value.voice });
  }
  const schedule = useAutosave('preferences');
  const latest = useRef(value);
  useLayoutEffect(() => { latest.current = value; }, [value]);
  const connectionEdit = !value.enabled || !configured || draft.provider !== value.provider || Boolean(key.trim()) || draft.enabled !== value.enabled;
  const editPreferences = (next: Preferences) => {
    setDraft(next); setError(undefined);
    if (connectionEdit || next.enabled !== value.enabled) return;
    schedule(async () => {
      try {
        safeNotePath(next.profilePath); safeNotePath(`${next.inboxFolder.replace(/\/$/, '')}/Example.md`);
        if (!next.model.trim()) throw new Error('Choose a model.');
        const current = latest.current;
        if (current.provider !== next.provider || !current.enabled) throw new Error('The connection changed. Reopen Spike settings.');
        await onSave({ ...current, model: next.model, effort: next.effort, profilePath: next.profilePath, inboxFolder: next.inboxFolder,
          speakReplies: next.speakReplies, shareCurrentNote: next.shareCurrentNote, allowChanges: next.allowChanges });
        return undefined;
      } catch (cause) { setError(String(cause)); return 'Spike preferences'; }
    }, () => JSON.stringify({ model: next.model, effort: next.effort, profilePath: next.profilePath, inboxFolder: next.inboxFolder }, null, 2));
  };
  const companion = async (patch: Partial<Pick<Preferences, 'desktopPet' | 'petMotion'>>) => {
    setBusy(true); setError(undefined);
    try { await onCompanionChange(patch); setDraft((previous) => ({ ...previous, ...patch })); }
    catch (error) { setError(String(error)); } finally { setBusy(false); }
  };
  const save = async (event: FormEvent) => {
    event.preventDefault(); setBusy(true); setError(undefined);
    try {
      safeNotePath(draft.profilePath); safeNotePath(`${draft.inboxFolder.replace(/\/$/, '')}/Example.md`);
      if (!draft.model.trim()) throw new Error('Choose a model.');
      if (value.enabled && !draft.enabled) { await onSave({ ...draft, enabled: false }); onBack(); return; }
      if (draft.provider === 'openai' && key.trim()) { await setAssistantKey(key.trim()); setKey(''); }
      const connection = await assistantConnection(draft.provider);
      if (!connection.configured) throw new Error(draft.provider === 'codex' ? 'Sign in to Codex with ChatGPT: run codex login in Terminal, then connect again.' : 'Enter your OpenAI API key.');
      await onSave({ ...draft, enabled: !value.enabled ? true : draft.enabled });
      await onConnection(draft.provider); onBack();
    } catch (error) { setError(String(error)); } finally { setBusy(false); }
  };
  const disconnect = async () => {
    setBusy(true); setError(undefined);
    try { await onSave({ ...draft, enabled: false }); setDraft({ ...draft, enabled: false }); if (draft.provider === 'openai') { await setAssistantKey(null); await onConnection('openai'); } onBack(); }
    catch (error) { setError(String(error)); } finally { setBusy(false); }
  };
  return <form className="assistant-preferences" onSubmit={(event) => { event.preventDefault(); if (connectionEdit) void save(event); }}>
    {!workspace && <><button type="button" className="assistant-back" onClick={onBack}>← {backLabel}</button>
    <h2>{configured && value.enabled ? 'Make Spike your own' : 'Connect Spike'}</h2>
    <p>Choose how Spike connects. Messages and selected note context are sent through that provider when you talk to Spike.</p></>}
    <fieldset disabled={busy}>
      <CompanionPreferences visible={draft.desktopPet} motion={draft.petMotion} enabled={pluginEnabled} connected={configured && value.enabled}
        onVisibility={() => void companion({ desktopPet: !draft.desktopPet })} onMotion={() => void companion({ petMotion: !draft.petMotion })} />
      <section className="assistant-setting-section"><h3>Provider</h3>
      {workspace && <p className="assistant-hint">Messages and selected note context go to this provider when you talk to Spike.</p>}
      <label>Connection<select aria-label="Spike connection" value={draft.provider} onChange={(event) => { setDraft({ ...draft, provider: event.target.value as AssistantProvider }); setError(undefined); }}><option value="codex">ChatGPT subscription · Codex CLI</option><option value="openai">OpenAI API key</option></select></label>
      {draft.provider === 'codex' && <p className="assistant-hint">Uses your installed Codex CLI and its ChatGPT login. Subscription limits apply. If needed, run <code>codex login</code> in Terminal first. Spike keeps note changes in its review flow.</p>}
      {draft.provider === 'openai' && <><label>OpenAI API key<input type="password" autoComplete="off" spellCheck={false} aria-label="OpenAI API key" value={key} placeholder={configured && value.provider === 'openai' ? 'Key stored · paste to replace' : 'Paste your API key'} onChange={(event) => setKey(event.target.value)} /></label><p className="assistant-hint">Stored in macOS Keychain. API usage is billed separately from a ChatGPT subscription.</p></>}
      </section>
      <ModelPreferences value={draft} onChange={editPreferences} />
      <section className="assistant-setting-section"><h3>Conversation</h3>
      {value.enabled && <label className="assistant-check"><input type="checkbox" checked={draft.enabled} onChange={(event) => editPreferences({ ...draft, enabled: event.target.checked })} />Enable assistant connection</label>}
      <label className="assistant-check"><input type="checkbox" checked={draft.shareCurrentNote} onChange={(event) => editPreferences({ ...draft, shareCurrentNote: event.target.checked })} />Include the note I’m viewing</label>
      <label className="assistant-check"><input type="checkbox" checked={draft.allowChanges} onChange={(event) => editPreferences({ ...draft, allowChanges: event.target.checked })} />Apply the changes I request automatically</label>
      <p className="assistant-hint">When this is off, Spike shows each proposed note or calendar change for your review.</p>
      <label className="assistant-check"><input type="checkbox" checked={draft.speakReplies} onChange={(event) => editPreferences({ ...draft, speakReplies: event.target.checked })} />Read replies aloud</label>
      <p className="assistant-hint">{draft.provider === 'codex' ? 'Spoken replies use the macOS system voice. Dictation is configured separately below.' : 'Spike’s speaking voice is AI-generated.'}</p>
      </section>
      <VoicePreferences onBusy={setBusy} value={value.voice} onSave={(voice) => onSave({ ...value, voice })} />
      <section className="assistant-setting-section"><h3>Notes</h3>
      <label>My profile note<input aria-label="Assistant profile note" value={draft.profilePath} onChange={(event) => editPreferences({ ...draft, profilePath: event.target.value })} /></label>
      <p className="assistant-hint">Use a note with your preferences, background or personality profile. Spike remembers new details here when you ask. You can edit or remove them at any time.</p>
      {profileExists && <button type="button" className="assistant-text-button" onClick={onProfile}>Open my profile</button>}
      <label>Save links in<input aria-label="Assistant inbox folder" value={draft.inboxFolder} onChange={(event) => editPreferences({ ...draft, inboxFolder: event.target.value })} /></label>
      </section>
      {connectionEdit && <button className="assistant-primary" type="submit">{busy ? 'Connecting…' : value.enabled && configured ? 'Apply connection change' : 'Connect Spike'}</button>}
      {!connectionEdit && error && <button type="button" onClick={() => editPreferences(draft)}>Retry</button>}
      {value.enabled && <button type="button" className="assistant-text-button" onClick={() => void disconnect()}>{draft.provider === 'codex' ? 'Disable Spike' : 'Disconnect API key'}</button>}
    </fieldset>
    {error && <p className="assistant-error" role="alert">{error}</p>}
  </form>;
}
