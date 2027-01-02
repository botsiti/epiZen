import { memo, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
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
  title: string; children: ReactNode; onClose: () => void; busy?: boolean; wide?: boolean; error?: ReactNode; footer?: ReactNode;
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
        {error && <div className="biz-error" role="alert">{error}</div>}
        {footer && <footer>{footer}</footer>}
        <div ref={setPortal} className="biz-portal"/>
      </PortalHostProvider>
    </dialog>
  </Layer>;
}

export function DraftReview({ message, busy, review, conflict }: {
  message: string; busy: boolean; review?: () => Promise<void>;
  conflict?: { field: string; saved: string; draft: string; choose: (mine: boolean) => void };
}) {
  if (conflict) return <div className="biz-conflict">
    <strong>{conflict.field} changed in both places.</strong>
    <div><button type="button" className="biz-btn" onClick={() => conflict.choose(false)}>Use saved</button>
      <span>{conflict.saved}</span></div>
    <div><button type="button" className="biz-btn" onClick={() => conflict.choose(true)}>Keep mine</button>
      <span>{conflict.draft}</span></div>
  </div>;
  return <>{message} {review && <button className="biz-link" type="button" disabled={busy} onClick={() => void review()}>Review latest</button>}</>;
}

/** A small family of engraved covers. Project IDs keep the same composition
 * through renames and reordering. No files need to be opened for cover art. */
export const Etching = memo(function Etching({ category, seed }: { category: ProjectCategory; seed: string }) {
  const shape = Number.parseInt(seed.slice(0, 7), 16) || 0;
  const variant = shape % 3;
  const tilt = Math.floor(shape / 103) % 34 - 17;
  const width = 64 + (shape % 29);
  return <svg className={'biz-etching is-' + category} viewBox="0 0 320 144" fill="none" stroke="currentColor"
    strokeWidth=".85" aria-hidden="true">
    <g transform={'rotate(' + tilt + ' 173 72)'}>
      {Array.from({ length: 32 }, (_, i) => {
        const a = i / 31;
        const alpha = .2 + .76 * a;
        const sweep = Math.sin(a * Math.PI);
        if (category === 'studio') {
          const angle = variant === 0 ? 160 * a - 70 : variant === 1 ? 45 * a - 32 : 92 * a + 45;
          const x = variant === 1 ? 80 + a * 182 : 180 + (sweep - .5) * 22;
          const y = variant === 1 ? 86 - 29 * sweep : 72;
          return <ellipse key={i} cx={x} cy={y} rx={variant === 1 ? width * .44 : width}
            ry={variant === 2 ? 10 + a * 54 : 26 + sweep * 9} opacity={alpha} transform={'rotate(' + angle + ' ' + x + ' ' + y + ')'}/>;
        }
        if (category === 'software') {
          const size = variant === 1 ? 152 - a * 122 : 115;
          const x = variant === 2 ? 48 + a * 144 : 144 + a * 64;
          const y = variant === 2 ? 54 + sweep * 35 : 72;
          const twist = variant === 0 ? 81 * a - 36 : variant === 1 ? a * 56 : 21 + 18 * sweep;
          return <rect key={i} x={x - size / 2} y={y - size / 2} width={size} height={size} rx={size * (variant === 0 ? .25 : .1)}
            opacity={alpha} transform={'rotate(' + twist + ' ' + x + ' ' + y + ')'}/>;
        }
        const curve = variant === 0
          ? 'M-48 ' + (110 + a * 66) + ' C45 ' + (10 + 140 * a) + ' 97 ' + (172 - 137 * a) + ' 176 ' + (70 + sweep * 37) + ' S261 ' + (60 - a * 129) + ' 368 ' + (63 + a * 110)
          : variant === 1
            ? 'M-48 ' + (106 + a * 50) + ' Q42 ' + (-45 + a * 196) + ' 119 89 T249 ' + (54 + a * 120) + ' T380 ' + (51 - a * 20)
            : 'M-48 ' + (42 + a * 99) + ' C101 ' + (116 + 116 * a) + ' 81 ' + (-110 + 270 * a) + ' 175 84 S241 ' + (124 - 260 * a) + ' 360 ' + (24 + 94 * a);
        return <path key={i} opacity={alpha} d={curve}/>;
      })}
    </g>
  </svg>;
});
