import { useRef, useState } from 'react';
import { LibraryDialog } from '../library/LibraryDialog';
import { textIdentity } from '../../lib/text';

export function WorkspaceCommands({ commands, onClose }: { commands: ReadonlyArray<{ name: string; run: () => void }>; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const shown = commands.filter(({ name }) => textIdentity(name).includes(textIdentity(query)));
  const open = (run: () => void) => { onClose(); run(); };
  return <LibraryDialog title="Commands" onClose={onClose}><div className="add-body workspace-commands">
    <input ref={input} autoFocus aria-label="Find a command" placeholder="Find a command…" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); list.current?.querySelector('button')?.focus(); }
      if (e.key === 'Enter' && shown[0]) { e.preventDefault(); open(shown[0].run); }
    }} />
    <div className="workspace-command-list" ref={list} onKeyDown={(e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const buttons = [...e.currentTarget.querySelectorAll('button')];
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      (e.key === 'ArrowUp' ? buttons[at - 1] ?? input.current : buttons[at + 1])?.focus();
    }}>
      {shown.map(({ name, run }) => <button key={name} className="quiet-button" type="button" onClick={() => open(run)}>{name}</button>)}
      {!shown.length && <p role="status">No commands found.</p>}
    </div>
  </div></LibraryDialog>;
}
