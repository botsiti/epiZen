import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { updateSettings } from '../../lib/api';
import { useAutosave } from '../useAutosave';
import { PreferenceIcon } from './icons';
import './interfaceZoom.css';

const min = 70, max = 160;
type Direction = -1 | 0 | 1;
const ZoomContext = createContext<{ percent: number; adjust: (step: Direction) => void } | undefined>(undefined);

function shortcut(event: KeyboardEvent): Direction | undefined {
  if (!event.metaKey || event.ctrlKey || event.altKey || event.isComposing || event.defaultPrevented) return;
  if (event.key === '+' || event.key === '=' || event.code === 'Equal' || event.code === 'NumpadAdd') return 1;
  if (event.key === '-' || event.code === 'Minus' || event.code === 'NumpadSubtract') return -1;
  if (!event.shiftKey && (event.key === '0' || event.code === 'Digit0' || event.code === 'Numpad0')) return 0;
}

async function applyZoom(percent: number) {
  // Page zoom scales the viewport, fixed layers and pointer coordinates together.
  if (isTauri()) await getCurrentWebview().setZoom(percent / 100);
  else document.documentElement.style.zoom = percent === 100 ? '' : String(percent / 100);
}

export function InterfaceZoom({ initial, children }: { initial: unknown; children: ReactNode }) {
  const [percent, setPercent] = useState(() => typeof initial === 'number' && initial >= min && initial <= max && initial % 10 === 0 ? initial : 100);
  const current = useRef(percent);
  const [applyFailed, setApplyFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const { schedule } = useAutosave('preferences', 250);
  const save = useCallback((at: number) => {
    schedule(async () => {
      try {
        await updateSettings({ interfaceZoom: at });
        setSaveFailed(false);
        return undefined;
      } catch {
        setSaveFailed(true);
        return 'Interface zoom';
      }
    });
  }, [schedule]);
  const apply = useCallback((at: number) => {
    setApplyFailed(false);
    void applyZoom(at).catch(() => { if (current.current === at) setApplyFailed(true); });
  }, []);
  const adjust = useCallback((direction: Direction) => {
    const next = direction === 0 ? 100 : Math.max(min, Math.min(max, current.current + direction * 10));
    if (next === current.current) return;
    current.current = next;
    setPercent(next);
    apply(next);
    save(next);
  }, [apply, save]);

  useEffect(() => {
    if (current.current !== 100) apply(current.current);
    const press = (event: KeyboardEvent) => {
      const step = shortcut(event);
      if (step === undefined || document.querySelector('[data-recording-shortcut="true"]')) return;
      event.preventDefault();
      event.stopPropagation();
      adjust(step);
    };
    window.addEventListener('keydown', press, true);
    return () => window.removeEventListener('keydown', press, true);
  }, [adjust, apply]);

  return <ZoomContext.Provider value={{ percent, adjust }}>
    {children}
    {(saveFailed || applyFailed) && <div role="alert" className="interface-zoom-error">
      {applyFailed ? 'Couldn’t apply interface zoom.' : 'Couldn’t save interface zoom.'}
      <button type="button" onClick={() => { if (applyFailed) apply(percent); if (saveFailed) save(percent); }}>Retry</button>
    </div>}
  </ZoomContext.Provider>;
}

export function InterfaceZoomControl() {
  const zoom = useContext(ZoomContext);
  if (!zoom) return null;
  const { percent, adjust } = zoom;
  return <div className="preference-row">
    <span className="preference-copy"><strong>Interface zoom</strong>
      <small>⌘+ to zoom in, ⌘− to zoom out, ⌘0 to reset.</small></span>
    <div className="preference-control font-controls" role="group" aria-label="Interface zoom">
      <div className="font-stepper">
        <button type="button" disabled={percent === min} aria-label="Zoom out" onClick={() => adjust(-1)}>−</button>
        <span className="interface-zoom-value" aria-live="polite">{percent}%</span>
        <button type="button" disabled={percent === max} aria-label="Zoom in" onClick={() => adjust(1)}>+</button>
      </div>
      <button type="button" className="font-reset" disabled={percent === 100} onClick={() => adjust(0)} aria-label="Reset interface zoom" title="Reset to 100% (⌘0)">
        <PreferenceIcon name="restore" />
      </button>
    </div>
  </div>;
}
