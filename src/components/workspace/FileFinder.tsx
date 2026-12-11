import { useMemo, useRef, useState } from 'react';
import { textIdentity } from '../../lib/text';
import type { SearchSort } from '../../lib/fileSearch';
import { LibraryDialog } from '../library/LibraryDialog';
import { usePluginDisplay } from './PluginDisplay';
import { useFileSearch, type SearchVault } from './useFileSearch';

interface Props extends SearchVault {
  mode: 'recent' | 'search'; recent: readonly string[]; initialQuery?: string; folder?: string; history?: readonly string[];
  onRemember?: (query: string) => void; onOpen: (path: string) => void; onClose: () => void;
}
const sortLabels: Record<SearchSort, string> = {
  'name-asc': 'Filename A–Z', 'name-desc': 'Filename Z–A', 'modified-desc': 'Recently modified',
  'modified-asc': 'Earliest modified', 'created-desc': 'Recently created', 'created-asc': 'Earliest created',
};

export function FileFinder({ mode, recent, initialQuery = '', folder, history = [], onRemember, onOpen, onClose, ...vault }: Props) {
  const full = mode === 'search';
  const display = usePluginDisplay('search');
  const [query, setQuery] = useState(initialQuery);
  const [sort, setSort] = useState<SearchSort>('name-asc');
  const [matchCase, setMatchCase] = useState(false);
  const [context, setContext] = useState<'line' | 'more' | 'none'>('line');
  const [explain, setExplain] = useState(false);
  const [copyMessage, setCopyMessage] = useState('');
  const [limit, setLimit] = useState(50);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const title = !full ? 'Open recent files' : folder ? `Search in “${folder}”` : 'Search in all files';
  const { files: allFiles, texts: allTexts } = vault;
  const candidates = useMemo(() => {
    if (!folder) return { files: allFiles, texts: allTexts };
    const prefix = folder + '/';
    const files = allFiles.filter((file) => file.path.startsWith(prefix));
    const texts = new Map<string, string>();
    for (const { path } of files) {
      const text = allTexts.get(path);
      if (text !== undefined) texts.set(path, text);
    }
    return { files, texts };
  }, [folder, allFiles, allTexts]);
  const search = useFileSearch({ ...vault, ...candidates }, { query: full ? query : '', matchCase, sort });
  const matches = useMemo(() => {
    if (full) return search.matches;
    const available = new Set(vault.files.map(({ path }) => path));
    const needle = textIdentity(query);
    return recent.filter((p) => available.has(p) && textIdentity(p).includes(needle)).map((path) => ({ path, snippet: '', context: '' }));
  }, [full, search.matches, recent, vault.files, query]);
  const change = (value: string) => { setQuery(value); setLimit(50); setCopyMessage(''); };
  const remember = () => { if (full && query.trim() && !search.error) onRemember?.(query.trim()); };
  const close = () => { remember(); onClose(); };
  const open = (path: string) => { remember(); onOpen(path); };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(matches.map(({ path }) => '- [[' + path + ']]').join('\n'));
      setCopyMessage('Results copied.');
    } catch { setCopyMessage('The clipboard is unavailable.'); }
  };
  return <LibraryDialog title={title} onClose={close}><div className="add-body file-finder" data-density={display.density}>
    <input ref={input} data-initial-focus type="search" aria-label={title} placeholder={full ? 'Search text, file:name or path:folder…' : 'Filter recently opened files…'} value={query} onChange={(event) => change(event.target.value)} onKeyDown={(event) => {
      if (event.key === 'ArrowDown') { event.preventDefault(); list.current?.querySelector('button')?.focus(); }
      if (event.key === 'Enter' && matches[0]) { event.preventDefault(); open(matches[0].path); }
    }} />
    {full && <details className="file-search-options"><summary>Search options</summary>
      <label><input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} />Match case</label>
      <label>Sort <select value={sort} onChange={(e) => setSort(e.target.value as SearchSort)}>{Object.entries(sortLabels).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
      <label>Context <select value={context} onChange={(e) => setContext(e.target.value as typeof context)}><option value="line">Matching text</option><option value="more">More context</option><option value="none">Filenames only</option></select></label>
      <label><input type="checkbox" checked={explain} onChange={(e) => setExplain(e.target.checked)} />Explain search term</label>
      <p>Use <code>file:</code> for a name, <code>path:</code> for a folder, or <code>task-todo:</code> for an open task. Combine filters with spaces, <code>OR</code>, parentheses or a leading minus. Quotes keep phrases together.</p>
    </details>}
    {full && explain && search.description && <p className="muted">{search.description}</p>}
    {full && !query.trim() && history.length > 0 && <div className="file-search-history" aria-label="Recent searches">{history.map((saved) => <button type="button" key={saved} onClick={() => { change(saved); input.current?.focus(); }}>{saved}</button>)}</div>}
    {full && query.trim() && !search.error && <div className="file-search-count"><span role="status">{search.busy ? 'Searching…' : matches.length + (matches.length === 1 ? ' file' : ' files')}</span>
      {matches.length > 0 && <button type="button" disabled={search.busy} onClick={() => void copy()}>Copy results</button>}</div>}
    <div className={'file-finder-results' + (context === 'more' ? ' file-finder-expanded' : '')} ref={list} onKeyDown={(event) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      const buttons = [...event.currentTarget.querySelectorAll('button')];
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      (event.key === 'ArrowUp' ? (buttons[at - 1] ?? input.current) : buttons[at + 1])?.focus();
    }}>
      {matches.slice(0, limit).map((match) => <button key={match.path} type="button" onClick={() => open(match.path)}><span>{match.path}</span>{context !== 'none' && match.snippet && <small>{context === 'more' ? match.context : match.snippet}</small>}</button>)}
      {limit < matches.length && <button type="button" onClick={() => setLimit(limit + 50)}>Show more files</button>}
    </div>
    {!matches.length && !search.busy && !search.error && (query.trim() || !full) && <p className="muted" role="status">{query.trim() ? 'No matching files.' : 'No files opened yet.'}</p>}
    {search.error && <p role="status">{search.error}</p>}
    {copyMessage && <p role="status">{copyMessage}</p>}
    {full && search.readErrors && <p className="muted" role="status">Some bases or canvases could only be searched by filename.</p>}
  </div></LibraryDialog>;
}
