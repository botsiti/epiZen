import { useState, type FormEvent } from 'react';
import { libraryTemplateForPath, libraryTemplateHint, resolveNewNotePath } from '../lib/library';
import { noteNameProblem } from '../lib/text';
import { PreferenceIcon } from './settings/icons';
import './workspace/creation.css';

interface Props {
  initialName?: string;
  folders: string[];
  folder: string;
  libraryEnabled?: boolean;
  onCreate: (path: string) => Promise<void>;
}

/** A create-only operation: a taken name leaves the draft visible so it can be corrected. */
export function NewNote({ folders, folder, libraryEnabled = true, onCreate, initialName = '' }: Props) {
  const [name, setName] = useState(initialName);
  const [where, setWhere] = useState(folder);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const path = resolveNewNotePath(where, name);
  const templateSpec = libraryTemplateForPath(path, libraryEnabled);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const problem = noteNameProblem(name);
    if (problem) { setError(problem); return; }
    setBusy(true); setError(undefined);
    try { await onCreate(path); }
    catch (err) { setError(String(err)); }
    finally { setBusy(false); }
  };
  return <section className="screen creation-screen" data-testid="new-note">
    <h1>New note</h1>
    <form className="form creation-form" onSubmit={(event) => void submit(event)}>
      <fieldset disabled={busy}>
        <label className="field"><span>Note name</span><input value={name} onChange={(event) => setName(event.target.value)} autoFocus data-testid="new-note-name" /></label>
        <div className="field">
          <label className="field"><span>Location</span><select value={where} onChange={(event) => setWhere(event.target.value)} data-testid="new-note-folder"><option value="">Top of the vault</option>{[...new Set([...folders, folder])].filter(Boolean).map((item) => <option key={item}>{item}</option>)}</select></label>
          {templateSpec && (
            <p className="creation-template-hint" data-testid="new-note-template-hint">
              {libraryTemplateHint(templateSpec)}
            </p>
          )}
        </div>
      </fieldset>
      <div className="creation-preview"><PreferenceIcon name="note" /><span>{path}</span></div>
      {error && <p role="alert" className="form-error" data-testid="new-note-error">{error}</p>}
      <button type="submit" disabled={busy} className="quiet-button creation-submit" data-testid="new-note-create">{busy ? 'Creating…' : 'Create note'}</button>
    </form>
  </section>;
}
