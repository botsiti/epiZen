import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { PreferenceIcon } from './icons';
import { SECTIONS, type Section } from './settingsSections';

interface Props {
  section: Section;
  query: string;
  onQuery: (query: string) => void;
  onNavigate: (section: Section) => void;
  error?: string;
  onRetry: () => void;
}

export function SettingsToolbar({ section, query, onQuery, onNavigate, error, onRetry }: Props) {
  const id = useId();
  const nav = useRef<HTMLElement>(null);
  const finder = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const term = query.trim().toLowerCase();
  const words = term.split(/\s+/);
  const shown = SECTIONS.filter((item) => {
    const text = `${item.title} ${item.words}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  if (term) shown.sort((a, b) => Number(b.title.toLowerCase().startsWith(term)) - Number(a.title.toLowerCase().startsWith(term)));
  const browsing = expanded || !!term;
  useLayoutEffect(() => {
    const directory = nav.current;
    const current = directory?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!directory || !current || !directory.clientHeight) return;
    const viewport = directory.getBoundingClientRect();
    const item = current.getBoundingClientRect();
    if (item.top < viewport.top) directory.scrollTop += item.top - viewport.top;
    else if (item.bottom > viewport.bottom) directory.scrollTop += item.bottom - viewport.bottom;
  }, [section, browsing, query]);
  const choose = (target: Section) => { setExpanded(false); onNavigate(target); };
  const directoryKey = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setExpanded(false);
      onQuery('');
      (term || !expanded ? finder : picker).current?.focus();
      return;
    }
    const buttons = Array.from(nav.current?.querySelectorAll('button') ?? []);
    const index = buttons.findIndex((button) => button === event.target);
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      if (index === 0 && event.key === 'ArrowUp') finder.current?.focus();
      else buttons[index + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
    }
  };
  const searchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') { onQuery(''); setExpanded(false); }
    if (event.key === 'ArrowDown') { event.preventDefault(); setExpanded(true); requestAnimationFrame(() => nav.current?.querySelector('button')?.focus()); }
    if (event.key === 'Enter' && query.trim() && shown[0]) { event.preventDefault(); choose(shown[0].id); }
  };
  const groups = term ? ['Search results'] : ['Application', 'Core Plugins'];
  return <aside className="settings-toolbar">
    <div className="settings-toolbar-line">
      <div className="settings-wordmark"><PreferenceIcon name="settings" /><h1>Settings</h1></div>
      <button type="button" ref={picker} className="settings-browse" aria-label="Browse settings sections" aria-controls={id} aria-expanded={browsing}
        onKeyDown={(event) => {
          if (event.key === 'Escape') { onQuery(''); setExpanded(false); }
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            setExpanded(true);
            requestAnimationFrame(() => nav.current?.querySelector<HTMLButtonElement>(term ? 'button' : '[aria-current="page"]')?.focus());
          }
        }}
        onClick={() => { if (browsing) onQuery(''); setExpanded(!browsing); }}><PreferenceIcon name="sections" />Sections<PreferenceIcon name="configure" /></button>
      <div className="settings-finder">
        <PreferenceIcon name="search" />
        <input ref={finder} type="search" aria-label="Search settings" aria-controls={id} placeholder="Search settings" value={query}
          onChange={(event) => onQuery(event.target.value)} onKeyDown={searchKey} />
        {query && (
          <button
            type="button"
            tabIndex={-1}
            className="settings-finder-clear"
            aria-label="Clear search"
            onClick={() => { onQuery(''); finder.current?.focus(); }}
          >
            <PreferenceIcon name="remove" />
          </button>
        )}
      </div>
    </div>
    {error && <div className="preferences-error"><span role="alert">{error}</span><button type="button" className="preferences-commit" onClick={onRetry}>Retry</button></div>}
    <nav onKeyDown={directoryKey} ref={nav} id={id} aria-label="Settings sections" className="settings-directory" data-expanded={browsing}>
      {groups.map((group) => {
        const items = term ? shown : shown.filter((item) => item.group === group);
        return items.length > 0 && <div className="settings-nav-group" role="group" aria-label={group} key={group}>
          <h2>{group}{term && ` · ${shown.length}`}</h2>
          {items.map((item) => <button type="button" key={item.id} aria-current={section === item.id ? 'page' : undefined}
            data-testid={`settings-nav-${item.id}`} onClick={() => choose(item.id)}><PreferenceIcon name={item.id} />{item.id === 'plugins' && !term ? 'Manage all' : item.title}</button>)}
        </div>;
      })}
      {!shown.length && <span role="status" className="settings-no-match">No matching settings.</span>}
    </nav>
  </aside>;
}
