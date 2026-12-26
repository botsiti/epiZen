import { memo } from 'react';
import type { SidebarMode } from '../../lib/navigator/types';

export interface ModeSwitcherProps {
  mode: SidebarMode;
  effectiveMode?: SidebarMode;
  onChange: (mode: SidebarMode) => void;
}

const MODES: { id: SidebarMode; label: string; title: string }[] = [
  { id: 'classic', label: 'Classic Tree', title: 'Classic Tree' },
  { id: 'single', label: 'Single-Pane Navigator', title: 'Single-Pane Navigator' },
  { id: 'dual', label: 'Dual-Pane Navigator', title: 'Dual-Pane Navigator' },
];

export const ModeSwitcher = memo(function ModeSwitcher({ mode, effectiveMode, onChange }: ModeSwitcherProps) {
  const active = effectiveMode ?? mode;
  return (
    <div className="sidebar-mode-switch" role="group" aria-label="Sidebar mode" data-testid="sidebar-mode-switcher">
      {MODES.map((item) => (
        <button
          key={item.id}
          type="button"
          className="sidebar-mode-btn"
          aria-label={item.label}
          aria-pressed={active === item.id}
          title={item.id === 'dual' && mode === 'dual' && active === 'single' ? `${item.title} (folded on narrow window)` : item.title}
          onClick={() => onChange(item.id)}
          data-testid={`sidebar-mode-${item.id}`}
        >
          {item.id === 'classic' ? (
            <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
              <path d="M3 4h10M5.5 8h7.5M5.5 12h7.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          ) : item.id === 'single' ? (
            <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
              <rect x="2.5" y="2.5" width="11" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.35" />
              <path d="M5 6h6M5 9.5h4.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
            </svg>
          ) : (
            <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
              <rect x="2" y="2.5" width="12" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.35" />
              <path d="M6.5 2.5v11" fill="none" stroke="currentColor" strokeWidth="1.3" />
            </svg>
          )}
        </button>
      ))}
    </div>
  );
});
