import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { onMenu } from '../../lib/api';
import type { BusinessProps, BusinessVisit } from '../projects/BusinessWorkspace';
import { ErrorBoundary } from '../ErrorBoundary';
import { loadScreen } from './loadScreen';

const BusinessHost = loadScreen(async () => (await import('../projects/BusinessWorkspace')).default, props =>
  <div className="business-fallback" role="status">Opening Business…
    <button type="button" onClick={props.onLife}>Back to Life</button>
  </div>);

/** Keyed by vault. Only navigation survives a return to Life. No open files,
 * agent previews or background scans are kept in the inactive workspace. */
export function BusinessLayer({ active, ...props }: BusinessProps & { active: boolean }) {
  const [visit, remember] = useState<BusinessVisit>();
  const restore = useRef(false);
  const toggle = props.sidebar?.toggle;
  // The native View menu owns ⌘7 on macOS. The Life shortcuts are suspended here.
  useEffect(() => {
    if (!active || !toggle) return;
    let gone = false;
    let stop: (() => void) | undefined;
    const allowed = () => !gone && !document.querySelector('[aria-modal="true"], dialog[open], [data-recording-shortcut="true"]');
    const keydown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || !event.metaKey || event.ctrlKey || event.shiftKey || event.altKey
        || (event.key !== '7' && event.code !== 'Digit7')) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && allowed()) toggle();
    };
    window.addEventListener('keydown', keydown, true);
    onMenu(item => { if (item === 'left-sidebar' && allowed()) toggle(); })
      .then(unlisten => { if (gone) unlisten(); else stop = unlisten; })
      .catch(() => undefined); // Web keyboard handling remains available without the native menu.
    return () => {
      gone = true;
      stop?.();
      window.removeEventListener('keydown', keydown, true);
    };
  }, [active, toggle]);
  useLayoutEffect(() => {
    if (active || !restore.current) return;
    restore.current = false;
    document.querySelector<HTMLElement>('.app [data-testid="workspace-business"]')?.focus({ preventScroll: true });
  }, [active]);
  const back = () => { restore.current = true; props.onLife(); };
  if (!active) return null;
  return <div className="business-layer">
    <ErrorBoundary label="Business" frame={message => <div className="business-fallback">{message}
      <button type="button" onClick={back}>Back to Life</button></div>}>
      <BusinessHost {...props} initial={visit} remember={remember} onLife={back}/>
    </ErrorBoundary>
  </div>;
}
