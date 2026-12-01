export function NoteViewToggle({ editing, onClick }: { editing: boolean; onClick: () => void }) {
  const action = editing ? 'Switch to reading mode' : 'Edit note';
  return <button type="button" className="note-view-toggle" aria-label={action} title={action + ' (⌘E)'}
    data-testid={editing ? 'edit-done' : 'edit-note'} onClick={onClick}>
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor"
      strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d={editing ? 'M10 5c-2-1.8-5-2.1-8-1v12c3-1 6-.7 8 1 2-1.7 5-2 8-1V4c-3-1.1-6-.8-8 1zm0 0v12'
        : 'M3 16.8l1-4.3L13.4 3a1.6 1.6 0 0 1 2.3 0l1.3 1.3a1.6 1.6 0 0 1 0 2.3l-9.5 9.3L3 16.8zm8.8-12.1 3.5 3.5'} />
    </svg>
  </button>;
}
