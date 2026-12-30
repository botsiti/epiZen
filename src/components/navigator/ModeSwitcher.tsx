import { memo } from 'react';
import type { SidebarMode } from '../../lib/navigator/types';
import { NavigatorGlyph } from './NavigatorGlyph';

export interface ModeSwitcherProps {
  mode: SidebarMode;
  effectiveMode?: SidebarMode;
  onChange: (mode: SidebarMode) => void;
}

const MODES: { id: SidebarMode; label: string }[] = [
  { id: 'classic', label: 'Classic Tree' },
  { id: 'single', label: 'Single-Pane Navigator' },
  { id: 'dual', label: 'Dual-Pane Navigator' },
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
          title={item.id === 'dual' && mode === 'dual' && active === 'single' ? `${item.label} (folded on narrow window)` : item.label}
          onClick={() => onChange(item.id)}
          data-testid={`sidebar-mode-${item.id}`}
        >
          <NavigatorGlyph name={item.id} size={16} />
        </button>
      ))}
    </div>
  );
});
