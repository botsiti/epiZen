import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { findNodes, type Graph, type GraphNode } from '../lib/graph';
import { DEFAULT_GRAPH_OPTIONS, type GraphOptions } from '../lib/graphOptions';
import { parseNote } from '../lib/frontmatter';
import { plainLine } from '../lib/linkIndex';
import { GraphCanvas } from './graph/GraphCanvas';
import { playbackTimeline, replayCount } from './graph/graphDrawing';
import { GraphControls } from './graph/GraphControls';
import { useGraphReplay } from './graph/useGraphReplay';
import './graph/graphView.css';

export interface GraphActions {
  onOpen: (node: GraphNode, newTab: boolean) => void;
  onContextMenu: (node: GraphNode, x: number, y: number) => void;
  onLocal: (center: string) => void;
  onVault: () => void;
  textOf: (path: string) => string | undefined;
}
export interface GraphSettingsProps {
  options: GraphOptions;
  onChange: (options: GraphOptions) => void;
  saveError?: string;
  onRetry: () => void;
}
interface Props extends GraphActions, GraphSettingsProps {
  graph: Graph;
  center?: string;
  compact?: boolean;
}

const icons = {
  find: 'M13.5 8.5a5 5 0 1 1-10 0 5 5 0 0 1 10 0zM12.5 12.5l4 4',
  fit: 'M3 8V3h5m4 0h5v5m0 4v5h-5m-4 0H3v-5',
  expand: 'M8 3h9v9m0-9L5 15', plus: 'M4 10h12m-6-6v12', minus: 'M4 10h12',
  play: 'M6 3.5l10 6.5-10 6.5z', pause: 'M7 4v12m6-12v12', close: 'm5 5 10 10M15 5 5 15',
};
function Icon({ name }: { name: keyof typeof icons }) {
  return <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[name]}/></svg>;
}

function noteExcerpt(source?: string) {
  if (!source) return '';
  const body = parseNote(source).body.slice(0, 6000).replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[ \t]*$|(?![\s\S]))/gm, '');
  return body.split(/\r?\n/).filter(line => line.trim()).map(plainLine).join(' ').slice(0, 320);
}

export function GraphView({ graph, center, compact = false, options, onChange, saveError, onRetry, onOpen, onContextMenu, onLocal, onVault, textOf }: Props) {
  const [query, setQuery] = useState('');
  const host = useRef<HTMLDivElement>(null);
  const pointer = useRef<{id: string; point?: {x: number; y: number}} | undefined>(undefined);
  const [hover, setHover] = useState<typeof pointer.current>();
  const [modifier, setModifier] = useState(false);
  const [settled, setSettled] = useState(false);
  const [fit, setFit] = useState(0);
  const [zoom, setZoom] = useState({ by: 1, token: 0 });
  const [choice, setChoice] = useState(0);
  const matches = useMemo(() => findNodes(graph.nodes, query), [graph, query]);
  const match = matches[choice] ?? matches[0];
  const focused = match?.id ?? center;
  const replay = useGraphReplay(graph.nodes.length);
  const legend = useMemo(() => {
    if (!options.groups.length) return [];
    const used = new Set(graph.nodes.map(node => node.color));
    return options.groups.filter(group => group.query.trim() && used.has(group.color));
  }, [graph, options.groups]);
  // Ordinary graph browsing does not need a chronological sort. The
  // timeline stays fixed when scrubbing and is shared with the canvas.
  const playingHistory = replay.progress !== undefined;
  const history = useMemo(() => playingHistory ? playbackTimeline(graph.nodes) : undefined, [graph.nodes, playingHistory]);
  const shown = replayCount(graph.nodes.length, replay.progress);
  const playback = useMemo(() => history && { order: history.position, visible: shown }, [history, shown]);
  const time = history?.ordered[shown - 1]?.created;
  const dates = useMemo(() => playingHistory ? new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : undefined, [playingHistory]);
  const date = time === undefined || !Number.isFinite(time) ? (shown ? 'Undated' : 'Beginning') : dates?.format(time);
  const hidden = (node: GraphNode) => !!history && (history.position.get(node.id) ?? Infinity) >= shown;
  const visibleMatch = match && !hidden(match) ? match : undefined;
  // The canvas paints ordinary hover directly. Only an open note preview needs
  // a React update when the pointer changes nodes.
  const indicate = useCallback(() => {
    if (host.current) host.current.dataset.focus = pointer.current?.id ?? focused ?? '';
  }, [focused]);
  useLayoutEffect(() => { indicate(); setHover(modifier ? pointer.current : undefined); }, [indicate, modifier]);
  const pointAt = useCallback((id: string | undefined, point?: {x: number; y: number}) => {
    pointer.current = id ? { id, point } : undefined;
    indicate();
    if (modifier) setHover(pointer.current);
  }, [indicate, modifier]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => setModifier(e.metaKey || e.ctrlKey);
    const clear = () => setModifier(false);
    window.addEventListener('keydown', key); window.addEventListener('keyup', key); window.addEventListener('blur', clear);
    return () => { window.removeEventListener('keydown', key); window.removeEventListener('keyup', key); window.removeEventListener('blur', clear); };
  }, []);
  const previewNode = modifier && hover ? graph.nodes.find(n => n.id === hover.id && (!n.kind || n.kind === 'note')) : undefined;
  const open = (node: GraphNode, newTab: boolean) => {
    if (node.kind === 'tag') { onChange({ ...options, query: 'tag:' + node.title }); setQuery(''); }
    else onOpen(node, newTab);
  };
  const reset = () => { onChange({ ...DEFAULT_GRAPH_OPTIONS }); setQuery(''); replay.close(); setFit((n) => n + 1); };
  const zoomBy = (by: number) => setZoom((last) => ({ by, token: last.token + 1 }));
  const counts = replay.progress === undefined
    ? graph.nodes.length.toLocaleString() + ' nodes · ' + graph.links.length.toLocaleString() + ' links'
    : shown.toLocaleString() + ' of ' + graph.nodes.length.toLocaleString() + ' nodes';
  return <div className={compact ? 'graph is-local graph-explorer' : 'graph graph-explorer'} data-testid={compact ? 'local-graph' : 'graph'}
    ref={host} data-center={center} data-settled={settled} data-nodes={graph.nodes.length} data-links={graph.links.length}
    onPointerMove={(event) => { if ((event.metaKey || event.ctrlKey) !== modifier) setModifier(event.metaKey || event.ctrlKey); }}>
    <GraphCanvas graph={graph} center={center} focus={visibleMatch?.id} options={options} onOpen={open}
      onContextMenu={onContextMenu} onHover={pointAt} fitToken={fit} zoomRequest={zoom} replay={playback} onSettled={setSettled}/>
    <header className="graph-view-head">
      <div className="graph-view-title">
        {!compact && center && <button className="graph-breadcrumb" onClick={onVault}>‹ Vault graph</button>}
        {!compact && <h1>{center ? graph.nodes.find(n => n.id === center)?.title ?? 'Local graph' : 'Vault graph'}</h1>}
        <span>{compact && center ? graph.nodes.find(n => n.id === center)?.title : counts}</span>
        {!compact && legend.length > 0 && <details className="graph-color-key">
          <summary>{legend.slice(0, 4).map(group => <i key={group.id} style={{ background: group.color }} />)}
            {legend.length} {legend.length === 1 ? 'group' : 'groups'}</summary>
          <ul>{legend.map(group => <li key={group.id}><i style={{ background: group.color }} />{group.query}</li>)}</ul>
        </details>}
      </div>
      <div className="graph-view-tools">
        {!compact && <form className="graph-finder" onSubmit={(event) => { event.preventDefault(); if (visibleMatch) open(visibleMatch, false); }}>
          <Icon name="find"/><input aria-label="Find a note" data-testid="graph-search" type="search" placeholder="Find a node" value={query}
            onChange={e => { setChoice(0); setQuery(e.target.value); }} onKeyDown={e => {
              if (e.key === 'Escape') { setQuery(''); e.currentTarget.blur(); }
              if (matches.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault(); setChoice((index) => (index + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
              }
            }}/>
          {query.trim() && <div className="graph-find-result">{matches.length ? matches.map((node, i) =>
            <button type="button" key={node.id} data-current={node === match} data-testid={node === visibleMatch ? 'graph-open' : undefined}
              title={node.path ?? node.title} disabled={hidden(node)}
              onFocus={() => setChoice(i)} onClick={(event) => open(node, event.metaKey)}>
              <span>{node.title}<small>{node.path ?? node.kind}</small></span>{node === match && <b aria-hidden="true">↵</b>}
            </button>) : <span>No matching node</span>}</div>}
        </form>}
        {compact && center && <button className="graph-action" aria-label="Expand local graph" title="Expand local graph" onClick={() => onLocal(center)}><Icon name="expand"/></button>}
        <GraphControls options={options} onChange={onChange} onReset={reset} local={!!center}/>
      </div>
    </header>
    {!graph.nodes.length && <div className="graph-empty"><strong>No visible nodes</strong>
      {options.query ? <button type="button" onClick={() => onChange({ ...options, query: '' })}>Clear search filter</button> : <p>Check the filters in Graph settings.</p>}</div>}
    {saveError && <div className="graph-save-error" role="alert">{saveError} <button type="button" onClick={onRetry}>Retry</button></div>}
    {previewNode && <aside className="graph-note-peek" style={{
      left: `clamp(4px, ${(hover?.point?.x ?? 0) + 14}px, calc(100% - 270px))`,
      top: `clamp(4px, ${(hover?.point?.y ?? 0) + 18}px, calc(100% - 140px))`,
    }}>
      <strong>{previewNode.title}</strong><small>{previewNode.id}</small><p>{noteExcerpt(textOf(previewNode.id))}</p>
    </aside>}
    <footer className="graph-view-foot">
      <div className="graph-camera" aria-label="Graph navigation" role="group">
        <button aria-label="Zoom out" title="Zoom out (−)" onClick={() => zoomBy(1/1.3)}><Icon name="minus"/></button>
        <button aria-label="Fit graph" title="Fit graph to view" onClick={() => setFit(n => n + 1)}><Icon name="fit"/></button>
        <button aria-label="Zoom in" title="Zoom in (+)" onClick={() => zoomBy(1.3)}><Icon name="plus"/></button>
        {!compact && <details className="graph-guide" onKeyDown={e => {
          if (e.key === 'Escape') { e.currentTarget.open = false; e.currentTarget.querySelector('summary')?.focus(); }
        }} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}>
          <summary aria-label="Graph gestures" title="Graph gestures">?</summary>
          <dl>
            <dt>Move a node</dt><dd>Drag the dot</dd><dt>Pan</dt><dd>Drag empty space or use ↑↓←→</dd>
            <dt>Zoom</dt><dd>Scroll or press + / −</dd><dt>Preview a note</dt><dd>⌘ + hover</dd>
            <dt>Explore nearby</dt><dd>Right-click → Open local graph</dd>
          </dl>
        </details>}
      </div>
      {graph.nodes.length > 0 && <div className="graph-playback" data-active={replay.progress !== undefined}>
        <button aria-label={replay.playing ? 'Pause time-lapse' : 'Play time-lapse'} title="Play graph creation history" onClick={replay.toggle}>
          <Icon name={replay.playing ? 'pause' : 'play'}/>{!compact && replay.progress === undefined && 'Time-lapse'}
        </button>
        {replay.progress !== undefined && <>
          <span>{date}</span><input type="range" aria-label="Time-lapse position" min={0} max={1} step={0.001} value={replay.progress} onChange={e => replay.seek(Number(e.target.value))}/>
          <button aria-label="Close time-lapse" onClick={replay.close}><Icon name="close"/></button></>}
      </div>}
    </footer>
  </div>;
}
