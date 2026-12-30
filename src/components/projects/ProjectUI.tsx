import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Layer, PortalHostProvider } from '../Layer';
import type { ProjectCategory } from '../../lib/projects';
import { Symbol, type SymbolName } from './Symbol';

export function Tool({ name, label, onClick, disabled, pressed, testId }: {
  name: SymbolName; label: string; onClick: () => void; disabled?: boolean; pressed?: boolean; testId?: string;
}) {
  return <button type="button" className="biz-tool" data-testid={testId} aria-label={label} title={label} onClick={onClick} disabled={disabled} aria-pressed={pressed}><Symbol name={name}/></button>;
}

export function Search({ label, value, onChange }: { label: string; value: string; onChange: (q: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return <label className="biz-search">
    <Symbol name="search" size={16}/>
    <input ref={ref} type="search" value={value} aria-label={label} placeholder={label} onChange={e => onChange(e.target.value)}
      onKeyDown={e => { if (e.key === 'Escape' && value) { e.preventDefault(); e.stopPropagation(); onChange(''); } }} />
    {value && <Tool name="close" label="Clear search" onClick={() => { onChange(''); ref.current?.focus(); }}/>}
  </label>;
}

export function Sheet({ title, children, onClose, busy, wide = false, error, footer }: {
  title: string; children: ReactNode; onClose: () => void; busy?: boolean; wide?: boolean; error?: string; footer?: ReactNode;
}) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [portal, setPortal] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const node = dialog.current;
    const previous = document.activeElement;
    if (node?.showModal) node.showModal();
    else node?.setAttribute('open', '');
    node?.querySelector<HTMLElement>('[data-initial-focus], input[type=text]')?.focus({ preventScroll: true });
    return () => {
      node?.close?.();
      if (previous instanceof HTMLElement) previous.focus({ preventScroll: true });
    };
  }, []);
  return <Layer>
    <dialog className={'biz-sheet' + (wide ? ' is-wide' : '')} ref={dialog} aria-modal="true" aria-labelledby={heading}
      onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}>
      <PortalHostProvider host={portal}>
        <header><h2 id={heading}>{title}</h2><Tool name="close" label="Close" disabled={busy} onClick={onClose}/></header>
        <div className="biz-sheet-body">{children}</div>
        {error && <p className="biz-error" role="alert">{error}</p>}
        {footer && <footer>{footer}</footer>}
        <div ref={setPortal} className="biz-portal"/>
      </PortalHostProvider>
    </dialog>
  </Layer>;
}

/** Each category has a characteristic contour. The same project keeps its
 * composition in the gallery and in the project header at any display scale. */
export function Etching({ category, seed = '' }: { category: ProjectCategory; seed?: string }) {
  const tilt = ((Number.parseInt(seed.slice(0, 3), 16) || 0) % 29) - 14;
  return <svg className={'biz-etching is-' + category} viewBox="0 0 320 144" fill="none" stroke="currentColor" strokeWidth="0.8" aria-hidden="true">
    <g transform={'rotate(' + tilt + ' 166 75)'}>
      {Array.from({ length: 28 }, (_, i) => {
        const a = i / 27;
        if (category === 'studio') return <ellipse key={i} cx={176 + a * 16} cy={72} rx={78 - a * 8} ry={23 + a * 7} opacity={0.29 + a * 0.53} transform={'rotate(' + (i * 4.9 - 60) + ' 184 72)'}/>;
        if (category === 'software') return <rect key={i} x="122" y="12" width="116" height="116" rx="28" opacity={0.25 + 0.65 * a}
          transform={'translate(' + ((a - 0.5) * 55) + ' 0) rotate(' + (a * 78 - 28) + ' 180 72)'}/>;
        return <path key={i} opacity={0.32 + a * 0.55} d={'M-20 ' + (92 + i * 2.8) + ' C68 ' + (15 + i * 2) + ' 120 ' + (141 - i * 4) + ' 180 ' + (65 + i * 1.8) + ' S265 ' + (-10 + i * 4.4) + ' 355 ' + (72 - i * 2)}/>;
      })}
    </g>
  </svg>;
}
