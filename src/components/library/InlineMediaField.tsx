import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

interface Props {
  value: string;
  placeholder: string;
  label: string;
  testId: string;
  className?: string;
  inputClassName?: string;
  inputMode?: 'text' | 'numeric';
  asHeading?: boolean;
  readOnly?: boolean;
  /** Optional synchronous validation/normalization before calling `onCommit`. */
  validate?: (draft: string) => { value: string; error?: string };
  onCommit: (nextValue: string) => Promise<void> | void;
}

/**
 * Calm, keyboard-accessible click-to-edit inline text control for MediaPage hero metadata
 * (Title, Creator, Year). Preserves hero typography & wrapping, guards IME composition, commits
 * once on Enter or blur, cancels on Escape, and retains failed drafts with an inline error.
 */
export function InlineMediaField({
  value,
  placeholder,
  label,
  testId,
  className = '',
  inputClassName = '',
  inputMode = 'text',
  asHeading = false,
  readOnly = false,
  validate,
  onCommit,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const composingRef = useRef(false);
  const skipBlurRef = useRef(false);
  const committingRef = useRef(false);

  // Auto-size multiline title editor to match hero heading wrapping cleanly.
  useLayoutEffect(() => {
    if (!editing || !asHeading || !textareaRef.current) return;
    const node = textareaRef.current;
    node.style.height = 'auto';
    node.style.height = `${node.scrollHeight}px`;
  }, [editing, asHeading, draft]);

  const startEditing = () => {
    if (readOnly || busy) return;
    skipBlurRef.current = false;
    composingRef.current = false;
    setDraft(value);
    setError(undefined);
    setEditing(true);
    requestAnimationFrame(() => {
      const el = asHeading ? textareaRef.current : inputRef.current;
      el?.focus();
      el?.select();
    });
  };

  const cancel = () => {
    skipBlurRef.current = true;
    setEditing(false);
    setDraft(value);
    setError(undefined);
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  const commit = async () => {
    if (committingRef.current) return;
    const checked = validate ? validate(draft) : { value: draft.normalize('NFC').trim() };
    if (checked.error) {
      setError(checked.error);
      return;
    }
    if (checked.value === value.normalize('NFC').trim()) {
      setEditing(false);
      setError(undefined);
      requestAnimationFrame(() => triggerRef.current?.focus());
      return;
    }
    committingRef.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await onCommit(checked.value);
      setEditing(false);
      requestAnimationFrame(() => triggerRef.current?.focus());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      committingRef.current = false;
      setBusy(false);
      skipBlurRef.current = false;
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      skipBlurRef.current = true;
      void commit();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  };

  const onBlur = () => {
    if (skipBlurRef.current || busy) {
      skipBlurRef.current = false;
      return;
    }
    void commit();
  };

  if (readOnly) {
    return asHeading ? (
      <h1 className={className} data-testid="note-title">{value}</h1>
    ) : (
      <span className={className} data-testid={testId}>{value}</span>
    );
  }

  if (editing) {
    const commonProps = {
      value: draft,
      disabled: busy,
      'aria-label': label,
      'aria-invalid': Boolean(error),
      'data-testid': `${testId}-input`,
      onCompositionStart: () => { composingRef.current = true; },
      onCompositionEnd: () => { composingRef.current = false; },
      onKeyDown,
      onBlur,
      autoFocus: true,
      spellCheck: false,
    };
    const editor = asHeading ? (
      <textarea
        ref={textareaRef}
        rows={1}
        className={`media-inline-input media-inline-title-input ${inputClassName}`.trim()}
        placeholder={placeholder}
        onChange={(event) => {
          setDraft(event.target.value.replace(/[\r\n]+/g, ' '));
          if (error) setError(undefined);
        }}
        {...commonProps}
      />
    ) : (
      <input
        ref={inputRef}
        type="text"
        inputMode={inputMode}
        className={`media-inline-input ${inputClassName}`.trim()}
        placeholder={placeholder}
        size={Math.max(inputMode === 'numeric' ? 5 : 10, Math.min(44, (draft || placeholder).length + 2))}
        onChange={(event) => {
          setDraft(event.target.value);
          if (error) setError(undefined);
        }}
        {...commonProps}
      />
    );
    return (
      <span className={asHeading ? 'media-inline-wrap is-heading' : 'media-inline-wrap'}>
        {asHeading ? <h1 className={`${className} is-editing`.trim()}>{editor}</h1> : editor}
        {error && (
          <span role="alert" className="media-inline-error" data-testid={`${testId}-error`}>
            {error}
          </span>
        )}
      </span>
    );
  }

  const empty = !value.trim();
  const trigger = (
    <button
      ref={triggerRef}
      type="button"
      className={`media-inline-trigger ${empty ? 'is-placeholder' : ''} ${asHeading ? '' : className}`.trim()}
      aria-label={empty ? `${label}: ${placeholder}` : `Edit ${label.toLowerCase()}: ${value}`}
      title={`Click to edit ${label.toLowerCase()}`}
      data-testid={testId}
      onClick={startEditing}
    >
      {empty ? placeholder : value}
    </button>
  );

  return asHeading ? (
    <h1 className={className} data-testid="note-title">
      {trigger}
    </h1>
  ) : (
    trigger
  );
}
