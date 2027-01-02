import { useLayoutEffect, useRef, useState } from 'react';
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
