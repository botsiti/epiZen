import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { Layer } from './Layer';
import './select.css';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
  dotColor?: string;
}

export interface SelectProps<T extends string = string> {
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  id?: string;
  name?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
  menuClassName?: string;
  align?: 'start' | 'end';
  compact?: boolean;
  portalContainer?: HTMLElement | null;
  'data-testid'?: string;
  'data-initial-focus'?: '';
}

interface MenuGeometry {
  top: number;
  left: number;
  minWidth: number;
  maxWidth: number;
  maxHeight: number;
  placement: 'bottom' | 'top';
}

const VIEWPORT_GUTTER = 8;
const MENU_GAP = 4;
const MAX_MENU_HEIGHT = 280;
const TYPEAHEAD_RESET_MS = 500;

function firstEnabledIndex<T extends string>(options: readonly SelectOption<T>[]): number {
  return options.findIndex((option) => !option.disabled);
}

function lastEnabledIndex<T extends string>(options: readonly SelectOption<T>[]): number {
  for (let i = options.length - 1; i >= 0; i -= 1) {
    if (!options[i]?.disabled) return i;
  }
  return -1;
}

function nextEnabledIndex<T extends string>(
  options: readonly SelectOption<T>[],
  from: number,
  delta: 1 | -1,
): number {
  let cursor = from + delta;
  while (cursor >= 0 && cursor < options.length) {
    if (!options[cursor]?.disabled) return cursor;
    cursor += delta;
  }
  return from >= 0 && from < options.length && !options[from]?.disabled ? from : -1;
}

function findTypeaheadMatch<T extends string>(
  options: readonly SelectOption<T>[],
  query: string,
  startFrom: number,
): number {
  const needle = query.trim().toLowerCase();
  if (!needle || options.length === 0) return -1;
  const total = options.length;
  for (let offset = 0; offset < total; offset += 1) {
    const idx = (startFrom + offset + total) % total;
    const option = options[idx];
    if (option && !option.disabled && option.label.trim().toLowerCase().startsWith(needle)) {
      return idx;
    }
  }
  return -1;
}

function computeMenuGeometry(
  trigger: HTMLElement,
  menu: HTMLElement | null,
  optionCount: number,
  align: 'start' | 'end',
): MenuGeometry {
  const rect = trigger.getBoundingClientRect();
  const vw = window.innerWidth || 1024;
  const vh = window.innerHeight || 768;
  const viewportMax = Math.max(120, vw - VIEWPORT_GUTTER * 2);
  const maxWidth = Math.min(viewportMax, Math.max(rect.width, 320));
  const minWidth = Math.min(Math.max(rect.width, 148), maxWidth);

  const measuredWidth = menu ? Math.min(Math.max(menu.offsetWidth, minWidth), maxWidth) : minWidth;
  const estimatedHeight = Math.min(MAX_MENU_HEIGHT, Math.max(40, optionCount * 32 + 10));
  const naturalHeight = menu ? Math.min(MAX_MENU_HEIGHT, menu.scrollHeight || estimatedHeight) : estimatedHeight;

  const spaceBelow = Math.max(0, vh - rect.bottom - MENU_GAP - VIEWPORT_GUTTER);
  const spaceAbove = Math.max(0, rect.top - MENU_GAP - VIEWPORT_GUTTER);
  const placement: 'bottom' | 'top' =
    spaceBelow >= naturalHeight || spaceBelow >= spaceAbove ? 'bottom' : 'top';
  const availableVertical = placement === 'bottom' ? spaceBelow : spaceAbove;
  const maxHeight = Math.max(72, Math.min(MAX_MENU_HEIGHT, availableVertical || MAX_MENU_HEIGHT));
  const actualHeight = Math.min(naturalHeight, maxHeight);

  let top = placement === 'bottom' ? rect.bottom + MENU_GAP : rect.top - MENU_GAP - actualHeight;
  top = Math.max(VIEWPORT_GUTTER, Math.min(top, Math.max(VIEWPORT_GUTTER, vh - VIEWPORT_GUTTER - actualHeight)));

  let left = align === 'end' ? rect.right - measuredWidth : rect.left;
  left = Math.max(VIEWPORT_GUTTER, Math.min(left, Math.max(VIEWPORT_GUTTER, vw - VIEWPORT_GUTTER - measuredWidth)));

  return { top, left, minWidth, maxWidth, maxHeight, placement };
}

/**
 * Shared accessible custom select popover. Uses select-only combobox semantics with
 * aria-activedescendant, buffered typeahead, viewport-clamped positioning, and zero backdrop blur.
 */
export function Select<T extends string = string>({
  value,
  options,
  onChange,
  id,
  name,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
  disabled = false,
  placeholder,
  className,
  menuClassName,
  align = 'start',
  compact = false,
  portalContainer,
  'data-testid': testId,
  'data-initial-focus': initialFocus,
}: SelectProps<T>) {
  const autoId = useId();
  const listboxId = `${autoId}-listbox`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<(HTMLDivElement | null)[]>([]);
  const typeaheadRef = useRef('');
  const typeaheadTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const [openState, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [geometry, setGeometry] = useState<MenuGeometry | null>(null);
  const open = openState && !disabled;

  const selectedIndex = options.findIndex((option) => option.value === value);
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined;
  const triggerLabel = selectedOption ? selectedOption.label : value || placeholder || '';

  const isDisabled = useCallback(() => {
    if (disabled) return true;
    const trigger = triggerRef.current;
    if (!trigger) return false;
    return trigger.disabled || trigger.matches(':disabled');
  }, [disabled]);

  const clearTypeahead = useCallback(() => {
    typeaheadRef.current = '';
    clearTimeout(typeaheadTimerRef.current);
    typeaheadTimerRef.current = undefined;
  }, []);

  const closeMenu = useCallback(
    (restoreFocus = false) => {
      setOpen(false);
      setActiveIndex(-1);
      setGeometry(null);
      clearTypeahead();
      if (restoreFocus) triggerRef.current?.focus();
    },
    [clearTypeahead],
  );

  const initialActiveIndex = useCallback(
    (preferLast = false) => {
      if (selectedIndex >= 0 && !options[selectedIndex]?.disabled) return selectedIndex;
      return preferLast ? lastEnabledIndex(options) : firstEnabledIndex(options);
    },
    [options, selectedIndex],
  );

  const openMenu = useCallback(
    (forcedIndex?: number) => {
      if (isDisabled()) return;
      const nextIndex = forcedIndex !== undefined ? forcedIndex : initialActiveIndex();
      setActiveIndex(nextIndex);
      setOpen(true);
    },
    [initialActiveIndex, isDisabled],
  );

  const commitIndex = useCallback(
    (index: number) => {
      const option = options[index];
      if (!option || option.disabled) return;
      closeMenu(true);
      if (option.value !== value) {
        onChange(option.value);
      }
    },
    [closeMenu, onChange, options, value],
  );

  useEffect(() => {
    return () => {
      clearTimeout(typeaheadTimerRef.current);
    };
  }, []);

  // Measure and reposition menu on open, resize, ancestor scroll, and visualViewport changes.
  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const trigger = triggerRef.current;
      if (!trigger || !trigger.isConnected || trigger.matches(':disabled')) {
        closeMenu(false);
        return;
      }
      setGeometry(computeMenuGeometry(trigger, menuRef.current, options.length, align));
    };

    updatePosition();
    const frame = requestAnimationFrame(updatePosition);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    window.visualViewport?.addEventListener('resize', updatePosition);
    window.visualViewport?.addEventListener('scroll', updatePosition);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      window.visualViewport?.removeEventListener('resize', updatePosition);
      window.visualViewport?.removeEventListener('scroll', updatePosition);
    };
  }, [open, options.length, align, closeMenu]);

  // Scroll active option into view.
  useEffect(() => {
    if (!open || activeIndex < 0) return;
    optionRefs.current[activeIndex]?.scrollIntoView?.({ block: 'nearest' });
  }, [open, activeIndex]);

  // Outside pointer/focus dismissal and capture-phase Escape interception.
  useEffect(() => {
    if (!open) return;

    const isInside = (target: EventTarget | null) => {
      if (!(target instanceof Node)) return false;
      return Boolean(triggerRef.current?.contains(target) || menuRef.current?.contains(target));
    };

    const onPointerDown = (event: MouseEvent | PointerEvent) => {
      if (!isInside(event.target)) {
        closeMenu(false);
      }
    };

    const onFocusIn = (event: FocusEvent) => {
      if (!isInside(event.target)) {
        closeMenu(false);
      }
    };

    const onCaptureKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      closeMenu(true);
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('mousedown', onPointerDown, true);
    document.addEventListener('focusin', onFocusIn, true);
    window.addEventListener('keydown', onCaptureKeyDown, true);

    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('mousedown', onPointerDown, true);
      document.removeEventListener('focusin', onFocusIn, true);
      window.removeEventListener('keydown', onCaptureKeyDown, true);
    };
  }, [open, closeMenu]);

  const handleTypeahead = (char: string) => {
    clearTimeout(typeaheadTimerRef.current);
    const sameRepeat = typeaheadRef.current.length === 1 && typeaheadRef.current.toLowerCase() === char.toLowerCase();
    let nextBuffer = sameRepeat ? char : `${typeaheadRef.current}${char}`;
    const startFor = (buf: string) =>
      buf.length === 1
        ? activeIndex >= 0
          ? activeIndex + 1
          : selectedIndex >= 0
            ? selectedIndex + 1
            : 0
        : Math.max(0, activeIndex);

    let match = findTypeaheadMatch(options, nextBuffer, startFor(nextBuffer));
    if (match < 0 && nextBuffer.length > 1) {
      nextBuffer = char;
      match = findTypeaheadMatch(options, nextBuffer, startFor(nextBuffer));
    }
    typeaheadRef.current = match >= 0 ? nextBuffer : '';
    if (typeaheadRef.current) {
      typeaheadTimerRef.current = setTimeout(() => {
        typeaheadRef.current = '';
        typeaheadTimerRef.current = undefined;
      }, TYPEAHEAD_RESET_MS);
    }

    if (match >= 0) {
      if (!open) setOpen(true);
      setActiveIndex(match);
    }
  };

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (isDisabled()) return;

    if (event.key === 'Tab') {
      if (open) closeMenu(false);
      return;
    }

    if (event.key === 'Escape') {
      if (open) {
        event.preventDefault();
        event.stopPropagation();
        closeMenu(true);
      }
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      if (!open) {
        openMenu(initialActiveIndex(false));
      } else {
        const next = activeIndex < 0 ? firstEnabledIndex(options) : nextEnabledIndex(options, activeIndex, 1);
        if (next >= 0) setActiveIndex(next);
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      if (!open) {
        openMenu(initialActiveIndex(true));
      } else {
        const prev = activeIndex < 0 ? lastEnabledIndex(options) : nextEnabledIndex(options, activeIndex, -1);
        if (prev >= 0) setActiveIndex(prev);
      }
      return;
    }

    if (event.key === 'Home') {
      event.preventDefault();
      event.stopPropagation();
      const first = firstEnabledIndex(options);
      if (!open) openMenu(first);
      else if (first >= 0) setActiveIndex(first);
      return;
    }

    if (event.key === 'End') {
      event.preventDefault();
      event.stopPropagation();
      const last = lastEnabledIndex(options);
      if (!open) openMenu(last);
      else if (last >= 0) setActiveIndex(last);
      return;
    }

    if (event.key === 'Enter' || (event.key === ' ' && !typeaheadRef.current)) {
      event.preventDefault();
      event.stopPropagation();
      if (!open) {
        openMenu();
      } else if (activeIndex >= 0) {
        commitIndex(activeIndex);
      } else {
        closeMenu(true);
      }
      return;
    }

    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      handleTypeahead(event.key);
    }
  };

  const activeOptionId = open && activeIndex >= 0 ? `${autoId}-opt-${activeIndex}` : undefined;
  const menuStyle: CSSProperties | undefined = geometry
    ? {
        position: 'fixed',
        top: geometry.top,
        left: geometry.left,
        minWidth: geometry.minWidth,
        maxWidth: geometry.maxWidth,
        maxHeight: geometry.maxHeight,
      }
    : {
        position: 'fixed',
        top: -9999,
        left: -9999,
        visibility: 'hidden',
      };

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        name={name}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-activedescendant={activeOptionId}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        disabled={disabled}
        data-value={value}
        data-testid={testId}
        data-initial-focus={initialFocus}
        className={`epizen-select-trigger${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`}
        onClick={() => {
          if (isDisabled()) return;
          if (open) closeMenu(true);
          else openMenu();
        }}
        onKeyDown={handleTriggerKeyDown}
      >
        {selectedOption?.dotColor && (
          <span className="epizen-select-dot" aria-hidden="true" style={{ backgroundColor: selectedOption.dotColor }} />
        )}
        <span className="epizen-select-label">{triggerLabel}</span>
        <svg className="epizen-select-chevron" width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="M3 4.5 6 7.5 9 4.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <Layer container={portalContainer}>
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy}
            data-placement={geometry?.placement ?? 'bottom'}
            className={`epizen-select-menu${menuClassName ? ` ${menuClassName}` : ''}`}
            style={menuStyle}
            onMouseDown={(event) => event.preventDefault()}
          >
            {options.map((option, index) => {
              const isSelected = option.value === value;
              const isActive = index === activeIndex;
              return (
                <div
                  key={`${option.value}-${index}`}
                  ref={(node) => {
                    optionRefs.current[index] = node;
                  }}
                  id={`${autoId}-opt-${index}`}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={option.disabled || undefined}
                  data-value={option.value}
                  data-active={isActive || undefined}
                  className={`epizen-select-option${isSelected ? ' is-selected' : ''}${isActive ? ' is-active' : ''}${option.disabled ? ' is-disabled' : ''}`}
                  onMouseEnter={() => {
                    if (!option.disabled) setActiveIndex(index);
                  }}
                  onClick={() => commitIndex(index)}
                >
                  {option.dotColor && (
                    <span className="epizen-select-dot" aria-hidden="true" style={{ backgroundColor: option.dotColor }} />
                  )}
                  <span className="epizen-select-option-label">{option.label}</span>
                  {isSelected && (
                    <svg className="epizen-select-check" width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
                      <path d="M2.6 6.8 5.3 9.5 10.4 3.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  )}
                </div>
              );
            })}
          </div>
        </Layer>
      )}
    </>
  );
}
