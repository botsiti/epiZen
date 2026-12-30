export function CollapseFoldersButton({ onCollapse }: { onCollapse: () => void }) {
  return (
    <button type="button" className="icon-button" onClick={onCollapse}
      title="Collapse all folders (⌃3)" aria-label="Collapse all folders" aria-keyshortcuts="Control+3" data-testid="collapse-folders">
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <path d="m4 2.5 4 3.75 4-3.75M4 13.5l4-3.75 4 3.75" fill="none" stroke="currentColor"
          strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}
