export function LeftSidebarToggle({ leftOpen, onToggleLeft, testId = 'left-sidebar-toggle' }: {
  leftOpen: boolean; onToggleLeft: () => void; testId?: string;
}) {
  return <button type="button" className={`tabbar-button tabbar-sidebar${leftOpen ? ' is-on' : ''}`} onClick={onToggleLeft} aria-pressed={leftOpen} aria-label="Left sidebar" aria-keyshortcuts="Meta+7" title={`${leftOpen ? 'Hide' : 'Show'} the left sidebar (⌘7)`} data-testid={testId}>
    <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
      <rect x="2" y="2.5" width="12" height="11" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
      <path d="M6 2.5v11" stroke="currentColor" strokeWidth="1.3" />
      {leftOpen && <rect x="2.7" y="3.2" width="2.7" height="9.6" rx="1" fill="currentColor" opacity="0.45" />}
    </svg>
  </button>;
}
