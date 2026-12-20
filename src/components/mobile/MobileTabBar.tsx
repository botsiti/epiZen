export type MobileTabId = 'today' | 'periodic' | 'notes' | 'more';

export interface MobileTabBarProps {
  active: MobileTabId;
  onSelect: (tab: MobileTabId) => void;
  onQuickCapture: () => void;
}

export function MobileTabBar({ active, onSelect, onQuickCapture }: MobileTabBarProps) {
  return (
    <nav className="mobile-tabbar" aria-label="Mobile Navigation" data-testid="mobile-tabbar">
      <button
        type="button"
        className={`mobile-tab ${active === 'today' ? 'is-active' : ''}`}
        aria-current={active === 'today' ? 'page' : undefined}
        onClick={() => onSelect('today')}
        data-testid="mobile-tab-today"
      >
        <span className="mobile-tab-icon" aria-hidden="true">☀</span>
        <span>Today</span>
      </button>

      <button
        type="button"
        className={`mobile-tab ${active === 'periodic' ? 'is-active' : ''}`}
        aria-current={active === 'periodic' ? 'page' : undefined}
        onClick={() => onSelect('periodic')}
        data-testid="mobile-tab-periodic"
      >
        <span className="mobile-tab-icon" aria-hidden="true">◫</span>
        <span>Periodic</span>
      </button>

      <button
        type="button"
        className="mobile-tab mobile-tab-capture"
        aria-label="Quick Capture"
        onClick={onQuickCapture}
        data-testid="mobile-tab-capture"
      >
        +
      </button>

      <button
        type="button"
        className={`mobile-tab ${active === 'notes' ? 'is-active' : ''}`}
        aria-current={active === 'notes' ? 'page' : undefined}
        onClick={() => onSelect('notes')}
        data-testid="mobile-tab-notes"
      >
        <span className="mobile-tab-icon" aria-hidden="true">☰</span>
        <span>Notes</span>
      </button>

      <button
        type="button"
        className={`mobile-tab ${active === 'more' ? 'is-active' : ''}`}
        aria-current={active === 'more' ? 'page' : undefined}
        onClick={() => onSelect('more')}
        data-testid="mobile-tab-more"
      >
        <span className="mobile-tab-icon" aria-hidden="true">⋯</span>
        <span>More</span>
      </button>
    </nav>
  );
}
