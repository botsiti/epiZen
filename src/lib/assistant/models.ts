import type { AssistantModelEntry, AssistantModelsCatalog } from '../api';
import type { AssistantProvider } from './types';

export const CUSTOM_MODEL_VALUE = '__custom__';

export const CURATED_MODELS: Record<AssistantProvider, readonly AssistantModelEntry[]> = {
  codex: [
    { id: 'gpt-6.1-sol', label: 'gpt-6.1-sol' },
    { id: 'gpt-6.2-sol', label: 'gpt-6.2-sol' },
    { id: 'gpt-6.3-astra', label: 'gpt-6.3-astra' },
  ],
  openai: [
    { id: 'gpt-6.1-sol', label: 'gpt-6.1-sol' },
    { id: 'gpt-6.2-sol', label: 'gpt-6.2-sol' },
    { id: 'gpt-6.3-astra', label: 'gpt-6.3-astra' },
  ],
};

export function fallbackCatalog(provider: AssistantProvider): AssistantModelsCatalog {
  return {
    provider,
    source: 'curated',
    models: [...CURATED_MODELS[provider]],
    stale: false,
  };
}

export function isValidModelId(value: string): boolean {
  return /^[\w.-]{1,128}$/.test(value.trim());
}
