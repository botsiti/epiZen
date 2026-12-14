import { Fragment, useLayoutEffect, useRef } from 'react';
import { Layer } from '../Layer';
import { useEscape } from '../calendar/useEscape';

export interface FileMenuAction {
  label: string;
  run: () => void;
  disabled?: boolean;
}

export function FileMenu({ label, x, y, groups, onClose, returnFocus, testId }: {
  label: string; x: number; y: number; groups: readonly (readonly FileMenuAction[])[];
  onClose: () => void; returnFocus?: HTMLElement; testId: string;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const dismiss = () => { onClose(); returnFocus?.focus({ preventScroll: true }); };
  useEscape(dismiss);
  useLayoutEffect(() => {
    const node = menu.current;
    if (!node) return;
    node.style.left = `${Math.max(8, Math.min(x, window.innerWidth - node.offsetWidth - 8))}px`;
    node.style.top = `${Math.max(8, Math.min(y, window.innerHeight - node.offsetHeight - 8))}px`;
    node.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
  }, [x, y]);
  return <Layer><div className="tab-menu-backdrop" onMouseDown={dismiss} onContextMenu={(event) => event.preventDefault()}>
    <div ref={menu} className="tab-menu file-context-menu" role="menu" aria-label={label} onMouseDown={(event) => event.stopPropagation()} data-testid={testId}
      onKeyDown={(event) => {
        if (event.key === 'Escape' || event.key === 'Tab') {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); }
          dismiss();
          return;
        }
        const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const targets: Record<string, number> = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: buttons.length - 1 };
        const next = targets[event.key];
        if (next === undefined) return;
        event.preventDefault();
        buttons[(next + buttons.length) % buttons.length]?.focus();
      }}>
      {groups.filter((group) => group.length).map((group, index) => <Fragment key={group[0]!.label}>
        {index > 0 && <div className="file-menu-divider" role="separator" />}
        {group.map(({ label, run, disabled }) => <button key={label} type="button" role="menuitem" tabIndex={-1} disabled={disabled}
          onClick={() => { dismiss(); run(); }}>{label}</button>)}
      </Fragment>)}
    </div>
  </div></Layer>;
}
