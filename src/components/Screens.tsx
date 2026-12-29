/** Text the editor couldn't save after it was closed, kept on screen so it can be copied. */
export function Unsaved({ path, text, message }: { path: string; text: string; message: string }) {
  return (
    <section className="screen" data-testid="unsaved">
      <p className="eyebrow">Not saved</p>
      <h1>{path.replace(/\.md$/i, '')}</h1>
      <p className="muted">
        Epizen couldn't save your last edits: {message}. The note wasn't changed. Your text is below; copy it before
        you go.
      </p>
      <pre className="unsaved-text">{text}</pre>
    </section>
  );
}

export function Problem({ title, message, onBack }: { title: string; message: string; onBack?: () => void }) {
  return (
    <section className="screen" data-testid="problem">
      <h1>{title}</h1>
      <p className="muted">{message}</p>
      {onBack && (
        <button type="button" className="quiet-button" onClick={onBack}>
          Back
        </button>
      )}
    </section>
  );
}

export function MissingNote({ target, onBack }: { target: string; onBack?: () => void }) {
  return (
    <section className="screen" data-testid="missing-note">
      <h1>{target}</h1>
      <p className="muted">No note has this name.</p>
      {onBack && (
        <button type="button" className="quiet-button" onClick={onBack}>
          Back
        </button>
      )}
    </section>
  );
}

interface NoVaultProps {
  message?: string;
  onOpenFolder: () => void;
  onCreateVault?: () => void;
}

export function NoVault({ message, onOpenFolder, onCreateVault }: NoVaultProps) {
  return (
    <main className="screen screen-full" data-testid={message ? 'vault-error' : 'no-vault'}>
      <img className="welcome-mark" src="/brand/epizen.png" alt="" width="68" height="68" />
      <h1>{message ? "Couldn't open the vault" : 'No vault open'}</h1>
      {message && <p className="muted">{message}</p>}
      <div className="welcome-actions">
        <button type="button" className="quiet-button" onClick={onOpenFolder} data-testid="open-folder">
          Open a folder of notes…
        </button>
        {onCreateVault && <button type="button" className="quiet-button" onClick={onCreateVault} data-testid="create-vault">Start a new vault…</button>}
      </div>
    </main>
  );
}
