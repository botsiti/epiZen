import { useEffect, useRef } from 'react';
import { Layer } from '../Layer';
import { useEscape } from '../calendar/useEscape';

export function FileMenu({ label, x, y, items, onClose, testId }: {
  label: string; x: number; y: number; items: { label: string; run: () => void }[]; onClose: () => void; testId?: string;
}) {
  const menu = useRef<HTMLDivElement>(null);
  useEscape(onClose);
  useEffect(() => { menu.current?.querySelector('button')?.focus(); }, []);
  return <Layer><div className="tab-menu-backdrop" onMouseDown={onClose} onContextMenu={(event) => event.preventDefault()}>
    <div ref={menu} className="tab-menu" role="menu" aria-label={label} style={{ left: Math.max(8, Math.min(x, window.innerWidth - 200)), top: Math.max(8, Math.min(y, window.innerHeight - 18 - items.length * 34)) }} onMouseDown={(event) => event.stopPropagation()} data-testid={testId} onKeyDown={(event) => {
      const buttons = [...event.currentTarget.querySelectorAll('button')];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); buttons[(index + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus(); }
      if (event.key === 'Tab') onClose();
    }}>
      {items.map((item) => <button type="button" key={item.label} role="menuitem" onClick={item.run}>{item.label}</button>)}
    </div>
  </div></Layer>;
}
