import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import './inlineSynthesis.css';

export const INLINE_SYNTHESIS_SHORTCUT_LABEL = '⇧⌘K';

export interface InlineSynthesisBarProps {
  contextInput: Omit<BuildSynthesisContextInput, 'preset'>;
  settings: Pick<AssistantSettings, 'enabled' | 'provider' | 'model' | 'effort'>;
  defaultPreset?: SynthesisDefaultPreset;
  /** Optional custom port for deterministic testing. */
  port?: SynthesisPort;
  /** True only in active edit mode; in Reading mode "Insert at cursor" is hidden to protect frontmatter. */
  canInsertAtCursor?: boolean;
  onInsertAtCursor: (markdown: string) => Promise<void> | void;
  onAppendSection: (title: string, markdown: string) => Promise<void> | void;
  onCreateEvergreen: (title: string, markdown: string) => Promise<void> | void;
  onOpenSettings?: () => void;
  onClose: () => void;
}

/**
 * Floating dark Liquid Glass Inline Synthesis bar (`⇧⌘K`):
 * preview-first synthesis over the active note's linked neighborhood and periodic reflections
 * with explicit Insert, Append, Create Evergreen note, Copy, and Discard actions.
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
  const [selectedPreset, setSelectedPreset] = useState<SynthesisPresetId | undefined>(
    () => resolveSynthesisPreset(defaultPreset, Boolean(contextInput.activePeriod)),
  );
  const [customPrompt, setCustomPrompt] = useState('');
  const [running, setRunning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [copied, setCopied] = useState(false);
  const [setupHint, setSetupHint] = useState<string | undefined>();
  const [error, setError] = useState<string | undefined>();
  const [preview, setPreview] = useState<SynthesisOutput | undefined>();
  const abortRef = useRef<AbortController | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);

  const context = useMemo(
    () => buildSynthesisContext({ ...contextInput, preset: selectedPreset }),
    [contextInput, selectedPreset],
  );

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
      try {
        const result = await runInlineSynthesis(
          {
            context: activeContext,
            preset,
            customPrompt: promptText,
            settings,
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
    [cancelInFlight, context, contextInput, port, selectedPreset, settings],
  );

  const handlePresetClick = (presetId: SynthesisPresetId) => {
    setSelectedPreset(presetId);
    void executeSynthesis(presetId, customPrompt);
  };

  const handleRunSubmit = () => {
    if (running) return;
    void executeSynthesis(selectedPreset, customPrompt);
  };

  const runAction = async (fn: () => Promise<void> | void) => {
    if (applying) return;
    setApplying(true);
    setError(undefined);
    try {
      await fn();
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
      setError('Clipboard access is unavailable.');
    }
  };

  return (
    <div className="inline-synthesis-host" data-testid="inline-synthesis-bar" data-synthesis-bar="true">
      <section className="inline-synthesis-bar" role="region" aria-label="Inline Synthesis">
        <div className="inline-synthesis-head">
          <div className="inline-synthesis-title-group">
            <span className="inline-synthesis-label">Inline Synthesis</span>
            <span className="inline-synthesis-note-name" title={context.centerPath}>
              {context.centerTitle}
            </span>
            <kbd className="inline-synthesis-kbd">{INLINE_SYNTHESIS_SHORTCUT_LABEL}</kbd>
          </div>
          <button
            type="button"
            className="inline-synthesis-close"
            aria-label="Discard inline synthesis"
            onClick={handleDiscard}
          >
            ×
          </button>
        </div>

        <div className="inline-synthesis-context-meta" data-testid="synthesis-context-meta">
          <span className="inline-synthesis-badge">
            {context.neighbors.length} {context.neighbors.length === 1 ? 'linked note' : 'linked notes'}
          </span>
          {context.periodicSnippets.length > 0 && (
            <span className="inline-synthesis-badge">
              {context.periodicSnippets.length} {context.periodicSnippets.length === 1 ? 'daily reflection' : 'daily reflections'}
            </span>
          )}
          {context.selection && <span className="inline-synthesis-badge">Selection included</span>}
          <span className="inline-synthesis-badge">
            ~{context.estimatedTokens} / {context.maxTokens} tokens
          </span>
          {context.truncated && <span className="inline-synthesis-badge is-warn">Budget trimmed</span>}
        </div>

        <div className="inline-synthesis-presets" role="group" aria-label="Synthesis presets">
          {SYNTHESIS_PRESETS.map((preset) => (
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
              {preset.label}
            </button>
          ))}
        </div>

        <div className="inline-synthesis-prompt-row">
          <input
            ref={inputRef}
            type="text"
            autoFocus
            className="inline-synthesis-input"
            aria-label="Custom synthesis prompt"
            placeholder="Ask a question or guide the synthesis (optional)…"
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

        {running && (
          <p className="inline-synthesis-context-meta" role="status" data-testid="synthesis-loading">
            Synthesizing context…
          </p>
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
                Open Settings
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
                  Insert at cursor
                </button>
              )}
              <button
                type="button"
                className={canInsertAtCursor ? 'inline-synthesis-btn' : 'inline-synthesis-btn is-primary'}
                disabled={applying}
                onClick={() => void runAction(() => onAppendSection(preview.title, preview.markdown))}
                data-testid="synthesis-action-append"
              >
                Append section
              </button>
              <button
                type="button"
                className="inline-synthesis-btn"
                disabled={applying}
                onClick={() => void runAction(() => onCreateEvergreen(preview.title, preview.markdown))}
                data-testid="synthesis-action-create-evergreen"
              >
                Create Evergreen note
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
                className="inline-synthesis-btn is-quiet"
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
