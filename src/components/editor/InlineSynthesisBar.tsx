import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  buildSynthesisContext,
  runInlineSynthesis,
  SYNTHESIS_PRESETS,
  type BuildSynthesisContextInput,
  type SynthesisOutput,
  type SynthesisPort,
  type SynthesisPresetId,
} from '../../lib/assistant/synthesis';
import type { AssistantSettings } from '../../lib/assistant/types';
import { resolveSynthesisPreset, type SynthesisDefaultPreset } from '../../lib/synthesisSettings';
import { Select, type SelectOption } from '../Select';
import { useAssistantModels } from '../useAssistantModels';
import { SynthesisIcon } from './SynthesisIcon';
import './inlineSynthesis.css';

export const INLINE_SYNTHESIS_SHORTCUT_LABEL = '⇧⌘K';

export interface InlineSynthesisBarProps {
  contextInput: Omit<BuildSynthesisContextInput, 'preset'>;
  settings: Pick<AssistantSettings, 'enabled' | 'provider' | 'model' | 'effort'>;
  defaultPreset?: SynthesisDefaultPreset;
  /** Optional custom port for deterministic testing. */
  port?: SynthesisPort;
  /** True only in active edit mode; in Reading mode "Insert" is hidden to protect frontmatter. */
  canInsertAtCursor?: boolean;
  onInsertAtCursor: (markdown: string) => Promise<void> | void;
  onAppendSection: (title: string, markdown: string) => Promise<void> | void;
  onCreateEvergreen: (title: string, markdown: string) => Promise<void> | void;
  onOpenSettings?: () => void;
  onClose: () => void;
}

/**
 * Floating dark Synthesis panel (`⇧⌘K`):
 * quiet, preview-first synthesis over the active note, Daily captures/reflections,
 * and linked neighborhood with explicit Insert, Append, New note, Copy, and Discard actions.
 */
export const InlineSynthesisBar = memo(function InlineSynthesisBar({
  contextInput,
  settings,
  defaultPreset = 'auto',
  port,
  canInsertAtCursor = true,
  onInsertAtCursor,
  onAppendSection,
  onCreateEvergreen,
  onOpenSettings,
  onClose,
}: InlineSynthesisBarProps) {
  const isDaily = contextInput.activePeriod?.period === 'day';
  const contextDetailsId = useId();
  const [selectedPreset, setSelectedPreset] = useState<SynthesisPresetId | undefined>(
    () => resolveSynthesisPreset(defaultPreset, Boolean(contextInput.activePeriod)),
  );
  const [contextOpen, setContextOpen] = useState(false);
  const [customPrompt, setCustomPrompt] = useState('');
  const [running, setRunning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [copied, setCopied] = useState(false);
  const [setupHint, setSetupHint] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [preview, setPreview] = useState<SynthesisOutput | undefined>();
  const abortRef = useRef<AbortController | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);

  // Panel-only model override: resets automatically on close (unmount), note/vault change, or provider/default change.
  const overrideScope = `${settings.provider}\0${contextInput.notePath}\0${settings.model}`;
  const [overrideState, setOverrideState] = useState<{ scope: string; model: string }>({
    scope: overrideScope,
    model: '',
  });
  const modelOverride = overrideState.scope === overrideScope ? overrideState.model : '';
  const effectiveModel = modelOverride || settings.model;

  const modelCatalog = useAssistantModels(settings.enabled ? settings.provider : 'offline');
  const modelOptions = useMemo<SelectOption[]>(() => {
    const items: SelectOption[] = [{ value: '', label: `${settings.model} (default)` }];
    for (const entry of modelCatalog?.models ?? []) {
      if (entry.id !== settings.model) {
        items.push({ value: entry.id, label: entry.label });
      }
    }
    return items;
  }, [modelCatalog, settings.model]);

  const orderedPresets = useMemo(() => {
    if (!isDaily) return SYNTHESIS_PRESETS;
    const distill = SYNTHESIS_PRESETS.find((item) => item.id === 'distill');
    const rest = SYNTHESIS_PRESETS.filter((item) => item.id !== 'distill');
    return distill ? [distill, ...rest] : SYNTHESIS_PRESETS;
  }, [isDaily]);

  const context = useMemo(
    () => buildSynthesisContext({ ...contextInput, preset: selectedPreset }),
    [contextInput, selectedPreset],
  );

  const contextChipLabel = useMemo(() => {
    const extraCount = Math.max(0, context.includedSources.length - 1);
    if (extraCount > 0) {
      if (context.periodicSnippets.length > 0 && context.neighbors.length === 0) {
        return `${context.periodicSnippets.length} daily ${context.periodicSnippets.length === 1 ? 'note' : 'notes'}`;
      }
      if (context.neighbors.length > 0 && context.periodicSnippets.length === 0) {
        return `${context.neighbors.length} linked ${context.neighbors.length === 1 ? 'note' : 'notes'}`;
      }
      return `${context.includedSources.length} sources`;
    }
    if (context.selection) return 'Selection';
    if (isDaily) return 'Today’s note';
    return 'This note';
  }, [context.includedSources.length, context.neighbors.length, context.periodicSnippets.length, context.selection, isDaily]);

  const cancelInFlight = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = undefined;
  }, []);

  useEffect(() => () => cancelInFlight(), [cancelInFlight]);

  const handleDiscard = useCallback(() => {
    cancelInFlight();
    onClose();
  }, [cancelInFlight, onClose]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      // Do not dismiss InlineSynthesisBar when a modal dialog (e.g. Command Palette, Quick Entry) sits above it.
      if (document.querySelector('[aria-modal="true"]') !== null) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        handleDiscard();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleDiscard]);

  const executeSynthesis = useCallback(
    async (preset: SynthesisPresetId | undefined, promptText: string) => {
      cancelInFlight();
      const controller = new AbortController();
      abortRef.current = controller;
      setRunning(true);
      setError(undefined);
      setSetupHint(undefined);
      setCopied(false);

      const activeContext = preset === selectedPreset ? context : buildSynthesisContext({ ...contextInput, preset });
      const effectiveSettings = effectiveModel === settings.model ? settings : { ...settings, model: effectiveModel };
      try {
        const result = await runInlineSynthesis(
          {
            context: activeContext,
            preset,
            customPrompt: promptText,
            settings: effectiveSettings,
            signal: controller.signal,
          },
          port,
        );
        if (controller.signal.aborted) return;
        if (result.status === 'unconfigured') {
          setPreview(undefined);
          setSetupHint(result.message);
        } else {
          setPreview(result.output);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = undefined;
          setRunning(false);
        }
      }
    },
    [cancelInFlight, context, contextInput, effectiveModel, port, selectedPreset, settings],
  );

  const handlePresetClick = (presetId: SynthesisPresetId) => {
    setSelectedPreset(presetId);
    void executeSynthesis(presetId, customPrompt);
  };

  const handleRunSubmit = () => {
    const presetToRun = selectedPreset ?? (customPrompt.trim() ? undefined : resolveSynthesisPreset(defaultPreset, Boolean(contextInput.activePeriod)));
    void executeSynthesis(presetToRun, customPrompt);
  };

  const runAction = async (action: () => Promise<void> | void) => {
    if (applying) return;
    setApplying(true);
    setError(undefined);
    try {
      await action();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setApplying(false);
    }
  };

  const handleCopy = async () => {
    if (!preview) return;
    try {
      await navigator.clipboard.writeText(preview.markdown);
      setCopied(true);
    } catch {
      setError('Couldn’t copy to clipboard.');
    }
  };

  return (
    <div className="inline-synthesis-host" data-synthesis-bar="true" data-testid="inline-synthesis-bar">
      <section className="inline-synthesis-bar" aria-label="Synthesis">
        <div className="inline-synthesis-head">
          <div className="inline-synthesis-title-group">
            <span className="inline-synthesis-icon" aria-hidden="true">
              <SynthesisIcon size={16} />
            </span>
            <span className="inline-synthesis-note-name">{context.centerTitle}</span>
          </div>
          <div className="inline-synthesis-head-end">
            {settings.enabled && (
              <Select
                compact
                align="end"
                className="inline-synthesis-model-select"
                aria-label="Model for this Synthesis panel"
                data-testid="synthesis-inline-model-select"
                disabled={running || applying}
                value={modelOverride}
                options={modelOptions}
                onChange={(next) => setOverrideState({ scope: overrideScope, model: next })}
              />
            )}
            <button
              type="button"
              className={context.truncated ? 'inline-synthesis-context-chip is-warn' : 'inline-synthesis-context-chip'}
              aria-expanded={contextOpen}
              aria-controls={contextDetailsId}
              onClick={() => setContextOpen((open) => !open)}
              data-testid="synthesis-context-toggle"
            >
              <span>{contextChipLabel}</span>
              <svg
                className={contextOpen ? 'inline-synthesis-chevron is-open' : 'inline-synthesis-chevron'}
                aria-hidden="true"
                width="12"
                height="12"
                viewBox="0 0 12 12"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="m3 4.5 3 3 3-3" />
              </svg>
            </button>
            <button
              type="button"
              className="inline-synthesis-close"
              aria-label="Close synthesis"
              title="Close (Esc)"
              onClick={handleDiscard}
              data-testid="synthesis-close-btn"
            >
              ×
            </button>
          </div>
        </div>

        {contextOpen && (
          <div id={contextDetailsId} className="inline-synthesis-context-drawer" data-testid="synthesis-context-details">
            <div className="inline-synthesis-context-summary">
              <span>~{context.estimatedTokens.toLocaleString()} / {context.maxTokens.toLocaleString()} tokens</span>
              {context.selection && <span>Selection included</span>}
              {context.truncated && <span className="is-warn">Budget trimmed</span>}
            </div>
            <ul className="inline-synthesis-source-list">
              {context.includedSources.map((source) => (
                <li key={`${source.path}:${source.relation}`} className="inline-synthesis-source-row">
                  <span className="inline-synthesis-source-title">{source.title}</span>
                  <span className="inline-synthesis-source-meta">
                    {source.relation} · ~{source.tokens}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="inline-synthesis-prompt-row">
          <input
            ref={inputRef}
            type="text"
            autoFocus
            className="inline-synthesis-input"
            aria-label="Synthesis prompt"
            placeholder={isDaily ? 'Ask about today’s captures, summary, or links…' : 'Ask a question or guide synthesis…'}
            value={customPrompt}
            onChange={(event) => setCustomPrompt(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault();
                handleRunSubmit();
              }
            }}
            data-testid="synthesis-prompt-input"
          />
          {running ? (
            <button
              type="button"
              className="inline-synthesis-btn"
              onClick={() => {
                cancelInFlight();
                setRunning(false);
              }}
              data-testid="synthesis-cancel-btn"
            >
              Cancel
            </button>
          ) : (
            <button
              type="button"
              className="inline-synthesis-btn is-primary"
              onClick={handleRunSubmit}
              data-testid="synthesis-run-btn"
            >
              Synthesize
            </button>
          )}
        </div>

        <div className="inline-synthesis-presets" role="group" aria-label="Synthesis modes">
          {orderedPresets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={selectedPreset === preset.id ? 'inline-synthesis-preset is-active' : 'inline-synthesis-preset'}
              aria-pressed={selectedPreset === preset.id}
              disabled={running}
              title={preset.description}
              onClick={() => handlePresetClick(preset.id)}
              data-testid={`synthesis-preset-${preset.id}`}
            >
              {isDaily && preset.dailyLabel ? preset.dailyLabel : preset.shortLabel}
            </button>
          ))}
        </div>

        {running && (
          <div className="inline-synthesis-loading" role="status" aria-live="polite" data-testid="synthesis-loading">
            <div className="inline-synthesis-progress" aria-hidden="true">
              <span className="inline-synthesis-progress-bar" />
            </div>
            <span>Synthesizing…</span>
          </div>
        )}

        {setupHint && (
          <div className="inline-synthesis-hint" role="status" data-testid="synthesis-setup-hint">
            <span>{setupHint}</span>
            {onOpenSettings && (
              <button
                type="button"
                className="inline-synthesis-btn is-primary"
                onClick={() => {
                  onClose();
                  onOpenSettings();
                }}
                data-testid="synthesis-open-settings-btn"
              >
                Open Synthesis settings
              </button>
            )}
          </div>
        )}

        {error && (
          <p className="inline-synthesis-error" role="alert" data-testid="synthesis-error">
            {error}
          </p>
        )}

        {preview && (
          <div className="inline-synthesis-preview" data-testid="synthesis-preview">
            <div className="inline-synthesis-preview-head">
              <h2 className="inline-synthesis-preview-title">{preview.title}</h2>
              {preview.summary && <p className="inline-synthesis-preview-summary">{preview.summary}</p>}
            </div>
            <div className="inline-synthesis-preview-body" data-testid="synthesis-preview-markdown">
              {preview.markdown}
            </div>
            <div className="inline-synthesis-actions">
              {canInsertAtCursor && (
                <button
                  type="button"
                  className="inline-synthesis-btn is-primary"
                  disabled={applying}
                  onClick={() => void runAction(() => onInsertAtCursor(preview.markdown))}
                  data-testid="synthesis-action-insert"
                >
                  Insert
                </button>
              )}
              <button
                type="button"
                className={canInsertAtCursor ? 'inline-synthesis-btn' : 'inline-synthesis-btn is-primary'}
                disabled={applying}
                onClick={() => void runAction(() => onAppendSection(preview.title, preview.markdown))}
                data-testid="synthesis-action-append"
              >
                Append
              </button>
              <button
                type="button"
                className="inline-synthesis-btn"
                disabled={applying}
                onClick={() => void runAction(() => onCreateEvergreen(preview.title, preview.markdown))}
                data-testid="synthesis-action-create-evergreen"
              >
                New note
              </button>
              <button
                type="button"
                className="inline-synthesis-btn"
                disabled={applying}
                onClick={() => void handleCopy()}
                data-testid="synthesis-action-copy"
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                className="inline-synthesis-btn is-quiet is-trailing"
                disabled={applying}
                onClick={handleDiscard}
                data-testid="synthesis-action-discard"
              >
                Discard
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
});
