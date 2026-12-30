import { useEffect, useRef, useState } from 'react';
import { useFileSearch, type SearchVault } from './useFileSearch';
import { openClicks } from './clicks';

interface Props { vault: SearchVault; query: string; onOpen: (path: string, newTab?: boolean) => void }
export function EmbeddedSearch(props: Props) {
  const section = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (!section.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: '200px' });
    observer.observe(section.current);
    return () => observer.disconnect();
  }, []);
  return <section ref={section} className="embedded-search" aria-label={'Search results for ' + props.query}>
    <code>{props.query}</code>
    {visible && <QueryResults {...props} />}
  </section>;
}

function QueryResults({ vault, query, onOpen }: Props) {
  const result = useFileSearch(vault, { query, matchCase: false, sort: 'name-asc', detailLimit: 0 }, true);
  const paths = result.allPaths ?? result.matches.map(({ path }) => path);
  const [limit, setLimit] = useState(50);
  return <>
    {result.error ? <p role="status">{result.error}</p> : <>
      <ul>{paths.slice(0, limit).map((path) => <li key={path}><a href="#" className="wikilink" data-wikilink={'/' + path} {...openClicks((newTab) => onOpen(path, newTab))}>{path}</a></li>)}</ul>
      {paths.length > limit && <button type="button" onClick={() => setLimit(limit + 50)}>Show more files</button>}
      {result.busy ? <p role="status">Searching…</p> : !paths.length && <p>No matching files.</p>}
    </>}
    {result.readErrors && <p role="status">Some bases or canvases could only be searched by filename.</p>}
  </>;
}
