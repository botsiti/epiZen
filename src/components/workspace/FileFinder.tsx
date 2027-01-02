import './sidebarSearch.css';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { textIdentity } from '../../lib/text';
import { stripInlineFormatting } from '../../lib/inlineFormatting';
import type { SearchSort, SearchLocation, SearchSnippet } from '../../lib/fileSearch';
import { PreferenceIcon } from '../settings/icons';
import { LibraryDialog } from '../library/LibraryDialog';
import { usePluginDisplay } from './PluginDisplay';
import { useFileSearch, type SearchVault } from './useFileSearch';

interface Props extends SearchVault {
  mode: 'recent' | 'search'; recent: readonly string[]; initialQuery?: string; fullText?: boolean; folder?: string; history?: readonly string[];
  onRemember?: (query: string) => void; focus?: object; onOpen: (path: string, location?: SearchLocation) => void; onClose: () => void;
}
const sortLabels: Record<SearchSort, string> = {
  'name-asc': 'Filename A–Z', 'name-desc': 'Filename Z–A', 'modified-desc': 'Recently modified',
  'modified-asc': 'Earliest modified', 'created-desc': 'Recently created', 'created-asc': 'Earliest created',
};

export function FileFinder(props: Props) {
  return props.mode === 'recent' ? <RecentFiles {...props} /> : <SidebarSearch {...props} />;
}

function RecentFiles({ files, recent, onOpen, onClose }: Props) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(50);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const matches = useMemo(() => {
    const needle = textIdentity(query);
    const available = new Set(files.map(({ path }) => path));
    return recent.filter((path) => available.has(path) && textIdentity(path).includes(needle));
  }, [files, query, recent]);
  const title = 'Open recent files';
  return <LibraryDialog title={title} onClose={onClose}><div className="add-body file-finder">
    <input ref={input} type="search" aria-label={title} placeholder="Filter recently opened files…" value={query} onChange={(event) => { setQuery(event.target.value); setLimit(50); }} onKeyDown={(event) => {
      if (event.key === 'ArrowDown') { event.preventDefault(); list.current?.querySelector('button')?.focus(); }
      if (event.key === 'Enter' && matches[0]) { event.preventDefault(); onOpen(matches[0]); }
    }} />
    <div className="file-finder-results" ref={list} onKeyDown={(event) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      const buttons = [...event.currentTarget.querySelectorAll('button')];
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      (event.key === 'ArrowUp' ? (buttons[at - 1] ?? input.current) : buttons[at + 1])?.focus();
    }}>
      {matches.slice(0, limit).map((path) => <button key={path} type="button" onClick={() => onOpen(path)}><span>{path}</span></button>)}
      {limit < matches.length && <button type="button" onClick={() => setLimit(limit + 50)}>Show more files</button>}
    </div>
    {!matches.length && <p className="muted" role="status">{query.trim() ? 'No matching files.' : 'No files opened yet.'}</p>}
  </div></LibraryDialog>;
}

const SEARCH_SCOPES = [
  ['file:', 'Filename'], ['content:', 'Contents'], ['path:', 'Vault path'],
  ['tag:', 'Tag'], ['line:()', 'Same line'], ['section:()', 'Section'],
  ['[]', 'Property'], ['block:()', 'Same block'], ['task:', 'Task'],
] as const;

function Snippet({ text, marks, prose }: Pick<SearchSnippet, 'text' | 'marks'> & { prose?: boolean }) {
  // Match and navigate using the original offsets. Only clean rendered prose.
  const readable = (part: string) => prose ? stripInlineFormatting(part).replace(/==([^=\n]+)==/g, '$1') : part;
  let cursor = 0;
  const segments = [];
  for (const [start, end] of marks.toSorted(([a], [b]) => a - b)) {
    if (end <= cursor) continue;
    const from = Math.max(cursor, start);
    const prefix = text.slice(cursor, from);
    cursor = end;
    segments.push(<Fragment key={end}>{readable(prefix)}<mark>{readable(text.slice(from, end))}</mark></Fragment>);
  }
  return <>{segments}{readable(text.slice(cursor))}</>;
}

function SidebarSearch({ focus, initialQuery = '', folder, fullText = false, history = [], onRemember, onOpen, onClose, ...vault }: Props) {
  const [includeText, setIncludeText] = useState(fullText || Boolean(folder));
  const [collapsed, setCollapsed] = useState(false);
  const [options, setOptions] = useState(false);
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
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
  const title = folder ? `Search in “${folder}”` : 'Search in all files';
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
  const search = useFileSearch({ ...vault, ...candidates }, { query, matchCase, sort, filenameOnly: !includeText, folder, detailLimit: limit });

  const { matches, allPaths } = search;
  const count = allPaths?.length ?? matches.length;
  // The keyboard command can reveal a hidden sidebar and lazy-load search together.
  // Give the field focus in the same commit that makes it visible.
  useLayoutEffect(() => { input.current?.focus(); }, [focus]);
  const change = (value: string) => { setQuery(value); setLimit(50); setCopyMessage(''); setOverrides({}); };
  const remember = () => { if (query.trim() && !search.error) onRemember?.(query.trim()); };
  const open = (path: string, location?: SearchLocation) => {
    remember();
    if (location) onOpen(path, location);
    else onOpen(path);
  };
  const copy = async () => {
    try {
      const paths = allPaths ?? matches.map(({ path }) => path);
      await navigator.clipboard.writeText(paths.map((path) => '- [[' + path + ']]').join('\n'));
      setCopyMessage('Results copied.');
    } catch { setCopyMessage('The clipboard is unavailable.'); }
  };
  return <section className="vault-search" aria-label={title} data-density={display.density} onKeyDown={(event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (query) { change(''); input.current?.focus(); }
      else onClose();
    }
  }}>
    <div className="vault-search-label vault-search-toolbar"><button type="button" className="vault-search-back" aria-label="Show files" title="Back to files" onClick={onClose}><PreferenceIcon name="configure" /></button>
      <span title={title}>{folder ? title : includeText ? 'Full text' : 'Filenames'}</span>
      <button type="button" aria-label="Match case" aria-pressed={matchCase} title="Match case" onClick={() => setMatchCase(!matchCase)}>Aa</button>
      <button type="button" aria-label="Search options" aria-expanded={options} title="Search options" onClick={() => setOptions(!options)}><PreferenceIcon name="settings" /></button>
    </div>
    <form className="vault-search-field" role="search" onSubmit={(event) => {
      event.preventDefault();
      const value = query.trim();
      if (!value) return;
      if (matches[0] && !search.busy) open(matches[0].path);
      else remember();
    }}>
      <PreferenceIcon name="search" />
      <input ref={input} type="search" aria-label={title} placeholder={includeText ? 'Find filenames and text…' : 'Find files…'} value={query} onChange={(event) => change(event.target.value)} onKeyDown={(event) => {
        if (event.key === 'ArrowDown') { event.preventDefault(); list.current?.querySelector('button')?.focus(); }
      }} />
      {query && <button type="button" aria-label="Clear search" onClick={() => { change(''); input.current?.focus(); }}><PreferenceIcon name="remove" /></button>}
    </form>
    {options && <div className="vault-search-options">
      {!folder && <label><input type="checkbox" checked={includeText} onChange={(e) => {
        setIncludeText(e.target.checked);
        change(query);
      }} />Include file contents</label>}
      <label><input type="checkbox" checked={collapsed} onChange={(e) => { setCollapsed(e.target.checked); setOverrides({}); }} />Collapse results</label>

      <label><input type="checkbox" checked={explain} onChange={(e) => setExplain(e.target.checked)} />Explain query</label>
      <label>Sort <select value={sort} onChange={(e) => setSort(e.target.value as SearchSort)}>{Object.entries(sortLabels).map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label>
      <label>Context <select value={context} onChange={(e) => setContext(e.target.value as typeof context)}><option value="line">Match</option><option value="more">More</option><option value="none">None</option></select></label>
      <small>Use OR for alternatives and − to exclude. Quotes match phrases with exact case.</small>
    </div>}
    <div className="vault-search-scroll" ref={list} onKeyDown={(event) => {
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
      const buttons = [...event.currentTarget.querySelectorAll('button')];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (index < 0) return;
      event.preventDefault();
      (event.key === 'ArrowUp' ? buttons[index - 1] ?? input.current : buttons[index + 1])?.focus();
    }}>
      {!query.trim() ? <>
        <div className="vault-search-label">Search by</div>
        {SEARCH_SCOPES.map(([insert, label]) => <button type="button" className="vault-search-scope" title={insert === "[]" ? "Match a [property] or [property:value]" : label} key={insert} onClick={() => {
          change(insert);
          input.current?.focus();
          requestAnimationFrame(() => input.current?.setSelectionRange(insert.length - Number(/[)\]]$/.test(insert)), insert.length - Number(/[)\]]$/.test(insert))));
        }}><code>{insert}</code><span>{label}</span></button>)}
        {history.length > 0 && <><div className="vault-search-label">Recent searches<button type="button" onClick={() => onRemember?.('')} aria-label="Clear recent searches">×</button></div>
          {history.map((item) => <button type="button" className="vault-search-recent" key={item} onClick={() => { change(item); input.current?.focus(); }}>{item}</button>)}</>}
      </> : <>

        {explain && search.description && <p className="vault-search-status">{search.description}</p>}
        <div className="file-search-count"><span role="status">{search.error || (search.busy ? 'Searching…' : count ? count + (count === 1 ? ' file' : ' files') : 'No matching files.')}</span>
          {matches.length > 0 && <button type="button" disabled={search.busy} onClick={() => void copy()}>Copy results</button>}</div>
        {!folder && !includeText && !count && !search.busy && !search.error && (
          <button type="button" className="vault-search-contents" onClick={() => {
            setIncludeText(true);
            change(query);
            input.current?.focus();
          }}>Search file contents</button>
        )}
        {copyMessage && <p role="status">{copyMessage}</p>}
        {search.readErrors && <p className="vault-search-status" role="status">Some bases or canvases could only be searched by filename.</p>}
        {matches.slice(0, limit).map(({ path, nameMarks, snippets, context: preview }) => {
          const expanded = overrides[path] ?? !collapsed;
          return <div className="vault-search-group" key={path}>
            <div className="vault-search-file">
              <PreferenceIcon name="note" />
              <button type="button" title={path} aria-label={path} onClick={() => open(path)}><strong><Snippet text={path} marks={nameMarks} /></strong></button>
              {snippets.length > 0 && context !== 'none' && <button type="button" aria-label={expanded ? 'Collapse matches' : 'Expand matches'} aria-expanded={expanded} onClick={() => setOverrides({ ...overrides, [path]: !expanded })}><span>{snippets.length}</span><span className={expanded ? 'chevron is-open' : 'chevron'} aria-hidden="true" /></button>}
            </div>
            {expanded && context === 'more' && preview && <p className="vault-search-status">{stripInlineFormatting(preview)}</p>}
            {expanded && context !== 'none' && snippets.map((snippet) => <button key={snippet.location.line + ':' + snippet.location.column} type="button" className="vault-search-snippet" title={'Go to line ' + snippet.location.line} onClick={() => open(path, snippet.location)}><Snippet {...snippet} prose /></button>)}
          </div>;
        })}
        {count > Math.min(matches.length, limit) && <button type="button" className="vault-search-contents" disabled={search.busy} onClick={() => setLimit(limit + 50)}>Show more files</button>}
      </>}
    </div>
  </section>;
}
