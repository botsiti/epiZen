import { useEffect, useRef, useState } from 'react';
import { clampWidth } from '../../lib/navigator/preferences';

interface Props {
  inner?: boolean;
  value: number;
  limits: { min: number; max: number; default: number };
  onPreview: (width: number) => void;
  onCommit: (width: number) => void;
  onNudge: (step: number) => void;
  onReset: () => void;
}

/** Preview both splitters via CSS only. A drag persists a single preference on release. */
export function SidebarDivider({ inner, value, limits, onPreview, onCommit, onNudge, onReset }: Props) {
  const [dragging, setDragging] = useState(false);
  const cleanup = useRef<() => void>(undefined);
  useEffect(() => () => cleanup.current?.(), []);

  const begin = (x: number) => {
    cleanup.current?.();
    setDragging(true);
    let next = value;
    const move = (event: PointerEvent) => {
      next = clampWidth(value + event.clientX - x, limits.min, limits.max, limits.default);
      onPreview(next);
    };
    const finish = () => {
      cleanup.current?.();
      setDragging(false);
      if (next !== value) onCommit(next);
    };
    const cancel = () => {
      cleanup.current?.();
      setDragging(false);
      onPreview(value);
    };
    cleanup.current = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
      cleanup.current = undefined;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
  };

  const name = inner ? 'nav-split-resizer' : 'sidebar-resizer';
  return (
    <div
      className={dragging ? name + ' is-dragging' : name}
      data-testid={name}
      tabIndex={0}
      role="separator"
      aria-orientation="vertical"
      aria-label={inner ? 'Resize navigation pane' : 'Resize sidebar'}
      aria-valuenow={value}
      aria-valuemin={limits.min}
      aria-valuemax={limits.max}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        begin(event.clientX);
      }}
      onDoubleClick={onReset}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        onNudge(event.key === 'ArrowLeft' ? -16 : 16);
      }}
    />
  );
}
