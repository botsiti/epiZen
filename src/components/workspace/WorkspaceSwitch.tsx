import './workspaceSwitch.css';

export function WorkspaceSwitch({ business = false, onChange, disabled }: { business?: boolean; onChange: () => void; disabled?: boolean }) {
  return <div className="workspace-switch" role="group" aria-label="Workspace">
    <button type="button" disabled={disabled} aria-pressed={!business} onClick={business ? onChange : undefined} data-testid={business ? 'workspace-life' : undefined}>
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.55" aria-hidden="true">
        <path d="M4.6 14.7C2.5 10 5 5.9 10.1 5.1c2.6-.4 4.1-1 5.9-2.2 1.7 8.6-2.5 14.8-9 12.9" />
        <path d="M3 17.4c1.9-3.5 5.2-6.7 8.8-8.6" />
      </svg>Life
    </button>
    <button type="button" aria-pressed={business} onClick={business ? undefined : onChange} data-testid={business ? undefined : 'workspace-business'}>
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.55" aria-hidden="true">
        <rect x="2.1" y="5.6" width="15.8" height="10.9" rx="2.5" />
        <path d="M7 5.5V4.4c0-.9.6-1.6 1.5-1.6h3c.9 0 1.5.7 1.5 1.6v1.1M2.4 9.4c4 1.8 11.2 1.8 15.2 0" />
        <path d="M10 10.8v1.6" strokeLinecap="round" />
      </svg>Business
    </button>
  </div>;
}
