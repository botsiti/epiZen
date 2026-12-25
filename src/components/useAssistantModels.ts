import { useEffect, useState } from 'react';
import { assistantModels, type AssistantModelsCatalog } from '../lib/api';
import { fallbackCatalog } from '../lib/assistant/models';
import type { AssistantProvider } from '../lib/assistant/types';

/**
 * Loads provider-specific model suggestions via the offline-safe `assistant_models` IPC.
 * Starts immediately with curated suggestions, discards stale responses on provider change,
 * and falls back silently to curated models if the IPC is unavailable or rejects.
 */
export function useAssistantModels(provider: AssistantProvider | 'offline'): AssistantModelsCatalog | null {
  const [loaded, setLoaded] = useState<{ provider: AssistantProvider; catalog: AssistantModelsCatalog } | null>(null);

  useEffect(() => {
    if (provider === 'offline') return;
    let cancelled = false;
    void Promise.resolve()
      .then(() => assistantModels(provider))
      .then((result) => {
        if (cancelled) return;
        if (result && Array.isArray(result.models) && result.models.length > 0) {
          setLoaded({ provider, catalog: result });
        } else {
          setLoaded({ provider, catalog: fallbackCatalog(provider) });
        }
      })
      .catch(() => {
        if (!cancelled) setLoaded({ provider, catalog: fallbackCatalog(provider) });
      });
    return () => {
      cancelled = true;
    };
  }, [provider]);

  if (provider === 'offline') return null;
  return loaded?.provider === provider ? loaded.catalog : fallbackCatalog(provider);
}
