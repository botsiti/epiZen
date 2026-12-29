export type VoiceProvider = 'local' | 'openai' | 'openrouter';
export type CloudVoiceProvider = Exclude<VoiceProvider, 'local'>;

export const VOICE_CLOUD_CONSENT_VERSION = 1;
const VOICE_MODEL_RE = /^[\w./:-]{1,128}$/;

export interface VoiceCloudConsent {
  provider: CloudVoiceProvider;
  version: number;
  acceptedAt: string;
  /** Required for OpenRouter so consent is strictly bound to the selected model / upstream provider. */
  model?: string;
}

export interface VoiceSettings {
  provider: VoiceProvider;
  model: string;
  cloudConsent?: VoiceCloudConsent;
}

export interface VoicePrivacyLink {
  label: string;
  url: string;
}

export interface VoiceProviderDisclosure {
  provider: CloudVoiceProvider;
  recipientName: string;
  shortRecipient: string;
  endpointLabel: string;
  summary: string;
  privacyLinks: readonly VoicePrivacyLink[];
}

export const VOICE_MODELS: Record<VoiceProvider, string> = { local: '', openai: 'gpt-transcribe', openrouter: 'openai/whisper-1' };
/** Completed-recording models supported by the transcription endpoints. */
export const VOICE_MODEL_OPTIONS: Record<Exclude<VoiceProvider, 'local'>, readonly { id: string; label: string }[]> = {
  openai: [
    { id: 'gpt-transcribe', label: 'GPT Transcribe' },
    { id: 'gpt-4o-transcribe', label: 'GPT-4o Transcribe' },
    { id: 'gpt-4o-mini-transcribe', label: 'GPT-4o Mini Transcribe' },
    { id: 'whisper-1', label: 'Whisper 1' },
  ],
  openrouter: [
    { id: 'microsoft/mai-transcribe-2', label: 'MAI-Transcribe 2' },
    { id: 'openai/whisper-large-v3-turbo', label: 'Whisper Large V3 Turbo' },
    { id: 'openai/whisper-large-v3', label: 'Whisper Large V3' },
    { id: 'openai/gpt-transcribe', label: 'GPT Transcribe' },
    { id: 'openai/gpt-4o-mini-transcribe', label: 'GPT-4o Mini Transcribe' },
    { id: 'openai/whisper-1', label: 'Whisper 1' },
  ],
};

export function normalizeVoiceCloudConsent(value: unknown): VoiceCloudConsent | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const stored = value as Record<string, unknown>;
  const provider = stored.provider === 'openai' || stored.provider === 'openrouter' ? stored.provider : undefined;
  const version = typeof stored.version === 'number' && Number.isInteger(stored.version) ? stored.version : undefined;
  const acceptedAt = typeof stored.acceptedAt === 'string' && stored.acceptedAt.trim() ? stored.acceptedAt.trim() : undefined;
  if (!provider || version !== VOICE_CLOUD_CONSENT_VERSION || !acceptedAt) return undefined;
  if (provider === 'openrouter') {
    const model = typeof stored.model === 'string' ? stored.model.trim() : '';
    if (!VOICE_MODEL_RE.test(model)) return undefined;
    return { provider, version, acceptedAt, model };
  }
  return { provider, version, acceptedAt };
}

export function createVoiceCloudConsent(
  provider: CloudVoiceProvider,
  modelOrNow?: string | Date,
  maybeNow?: Date,
): VoiceCloudConsent {
  const model = typeof modelOrNow === 'string' ? modelOrNow.trim() : undefined;
  const now = modelOrNow instanceof Date ? modelOrNow : (maybeNow ?? new Date());
  if (provider === 'openrouter') {
    if (!model || !VOICE_MODEL_RE.test(model)) {
      throw new Error('Select a valid OpenRouter transcription model before confirming consent.');
    }
    return {
      provider,
      model,
      version: VOICE_CLOUD_CONSENT_VERSION,
      acceptedAt: now.toISOString(),
    };
  }
  return {
    provider,
    version: VOICE_CLOUD_CONSENT_VERSION,
    acceptedAt: now.toISOString(),
  };
}

export function hasVoiceCloudConsent(voice: VoiceSettings | undefined): boolean {
  if (!voice || voice.provider === 'local') return true;
  const consent = voice.cloudConsent;
  if (!consent || consent.provider !== voice.provider || consent.version !== VOICE_CLOUD_CONSENT_VERSION || !consent.acceptedAt.trim()) {
    return false;
  }
  if (voice.provider === 'openrouter') {
    const activeModel = voice.model.trim();
    return Boolean(activeModel && VOICE_MODEL_RE.test(activeModel) && consent.model === activeModel);
  }
  return true;
}

export function needsVoiceCloudConsent(voice: VoiceSettings | undefined): boolean {
  return Boolean(voice && voice.provider !== 'local' && !hasVoiceCloudConsent(voice));
}

export function voiceProviderDisclosure(provider: CloudVoiceProvider, model?: string): VoiceProviderDisclosure {
  const cleanModel = model?.trim();
  if (provider === 'openrouter') {
    return {
      provider: 'openrouter',
      recipientName: cleanModel
        ? `OpenRouter (openrouter.ai) and the upstream provider for ${cleanModel}`
        : 'OpenRouter (openrouter.ai) and the selected upstream transcription provider',
      shortRecipient: 'OpenRouter',
      endpointLabel: 'openrouter.ai/api/v1/audio/transcriptions',
      summary:
        'Your recorded audio (up to 20 MB per recording) will be uploaded to OpenRouter and forwarded to the selected upstream transcription model provider for speech-to-text transcription. Switching OpenRouter models will ask for consent again. API usage is billed by OpenRouter.',
      privacyLinks: [
        { label: 'OpenRouter Privacy Policy', url: 'https://openrouter.ai/privacy' },
      ],
    };
  }
  return {
    provider: 'openai',
    recipientName: 'OpenAI API (api.openai.com)',
    shortRecipient: 'OpenAI API',
    endpointLabel: 'api.openai.com/v1/audio/transcriptions',
    summary:
      'Your recorded audio (up to 20 MB per recording) will be uploaded to the OpenAI API for speech-to-text transcription using your Keychain API key. API usage is billed by OpenAI.',
    privacyLinks: [
      { label: 'OpenAI Privacy Policy', url: 'https://openai.com/policies/privacy-policy' },
      { label: 'OpenAI API Data & Enterprise Privacy', url: 'https://openai.com/enterprise-privacy' },
    ],
  };
}

export function voiceSettings(value: unknown, fallback: VoiceProvider = 'local'): VoiceSettings {
  const saved = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const provider = saved.provider === 'local' || saved.provider === 'openai' || saved.provider === 'openrouter' ? saved.provider : fallback;
  const model = provider === 'local' ? '' : typeof saved.model === 'string' && VOICE_MODEL_RE.test(saved.model) ? saved.model : VOICE_MODELS[provider];
  const consent = normalizeVoiceCloudConsent(saved.cloudConsent);
  const matchingConsent = provider !== 'local' && hasVoiceCloudConsent({ provider, model, cloudConsent: consent }) ? consent : undefined;
  return { provider, model, ...(matchingConsent ? { cloudConsent: matchingConsent } : {}) };
}
