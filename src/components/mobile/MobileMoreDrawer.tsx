import { useEffect, useRef } from 'react';

export type MobileModuleId =
  | 'sync'
  | 'calendar'
  | 'habits'
  | 'quests'
  | 'library'
  | 'cbt'
  | 'language'
  | 'epibase'
  | 'graph'
  | 'settings';

export interface MobileMoreDrawerProps {
  open: boolean;
  onClose: () => void;
  onSelect: (module: MobileModuleId) => void;
}

const MODULES: { id: MobileModuleId; label: string; icon: string; featured?: boolean }[] = [
  { id: 'sync', label: 'Vault Sync & Storage (GitHub / iCloud)', icon: '⇄', featured: true },
  { id: 'calendar', label: 'Calendar', icon: '📅' },
  { id: 'habits', label: 'Habits', icon: '✓' },
  { id: 'quests', label: 'Quests', icon: '✦' },
  { id: 'library', label: 'Library', icon: '▤' },
  { id: 'cbt', label: 'CBT', icon: '◎' },
  { id: 'language', label: 'Language', icon: 'Aa' },
  { id: 'epibase', label: 'epiBase', icon: '⊞' },
  { id: 'graph', label: 'Graph', icon: '☍' },
  { id: 'settings', label: 'Settings', icon: '⚙' },
];

export function MobileMoreDrawer({ open, onClose, onSelect }: MobileMoreDrawerProps) {
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="mobile-sheet-backdrop" role="presentation" onClick={onClose}>
      <section
        className="mobile-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="More Workspace Modules"
        data-testid="mobile-more-drawer"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mobile-sheet-head">
          <h2>Workspace</h2>
          <button type="button" className="mobile-icon-btn" aria-label="Close More menu" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="mobile-more-grid">
          {MODULES.map((mod) => (
            <button
              key={mod.id}
              type="button"
              className={`mobile-more-tile ${mod.featured ? 'is-featured' : ''}`}
              onClick={() => {
                onSelect(mod.id);
                onClose();
              }}
              data-testid={`mobile-more-${mod.id}`}
            >
              <span aria-hidden="true">{mod.icon}</span>
              <span>{mod.label}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
