import { useMemo, useState } from 'react';
import { CUSTOM_MODEL_VALUE } from '../../lib/assistant/models';
import type { AssistantProvider } from '../../lib/assistant/types';
import { Select, type SelectOption } from '../Select';
import { useAssistantModels } from '../useAssistantModels';

interface Props {
  provider: AssistantProvider;
  value: string;
  onChange: (model: string) => void;
  disabled?: boolean;
  label?: string;
  ariaLabel?: string;
  selectTestId?: string;
  inputTestId?: string;
}

/**
 * Shared AI model selector for Settings → Synthesis and Settings → Language.
 * Lists discovered/curated provider models, preserves saved unknown IDs without overwriting them,
 * and reveals a labeled custom model input when Custom model is selected.
 */
export function AssistantModelPicker({
  provider,
  value,
  onChange,
  disabled,
  label = 'Model',
  ariaLabel = 'Model',
  selectTestId,
  inputTestId,
}: Props) {
  const catalog = useAssistantModels(provider);
  const [customForProvider, setCustomForProvider] = useState<AssistantProvider | null>(null);

  const models = useMemo(() => catalog?.models ?? [], [catalog]);
  const trimmed = value.trim();
  const inCatalog = models.some((entry) => entry.id === trimmed);
  const inCustomMode = customForProvider === provider;

  const options = useMemo<SelectOption[]>(() => {
    const items: SelectOption[] = models.map((entry) => ({
      value: entry.id,
      label: entry.label,
    }));
    if (trimmed && !inCatalog && !inCustomMode) {
      items.unshift({ value: trimmed, label: trimmed });
    }
    items.push({ value: CUSTOM_MODEL_VALUE, label: 'Custom model…' });
    return items;
  }, [inCatalog, inCustomMode, models, trimmed]);

  const selectValue = inCustomMode ? CUSTOM_MODEL_VALUE : trimmed || CUSTOM_MODEL_VALUE;

  return (
    <>
      <label>
        {label}
        <Select
          aria-label={ariaLabel}
          data-testid={selectTestId}
          disabled={disabled}
          value={selectValue}
          options={options}
          onChange={(next) => {
            if (next === CUSTOM_MODEL_VALUE) {
              setCustomForProvider(provider);
              return;
            }
            setCustomForProvider(null);
            onChange(next);
          }}
        />
      </label>
      {catalog?.provider === 'codex' && catalog.source === 'codex-cache' && catalog.stale && (
        <p className="preferences-footnote" data-testid="assistant-model-cache-note">
          From Codex’s local cache
        </p>
      )}
      {(inCustomMode || !trimmed) && (
        <label>
          Custom model
          <input
            type="text"
            aria-label="Custom model"
            data-testid={inputTestId}
            spellCheck={false}
            placeholder="e.g. gpt-6.1-sol"
            disabled={disabled}
            value={value}
            onChange={(event) => onChange(event.target.value)}
          />
        </label>
      )}
    </>
  );
}
