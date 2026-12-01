import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import type { GraphOptions } from '../../lib/graphOptions';
import { Layer } from '../Layer';
import './graph.css';

interface Props {
  options: GraphOptions;
  onChange: (next: GraphOptions) => void;
  onReset: () => void;
  local?: boolean;
}

const sections = ['Filters', 'Groups', 'Display', 'Forces'] as const;
type Section = typeof sections[number];
type ToggleKey = 'tags' | 'attachments' | 'existingOnly' | 'orphans' | 'incoming' | 'outgoing' | 'neighborLinks' | 'arrows';
type RangeKey = 'depth' | 'textFade' | 'nodeSize' | 'linkThickness' | 'centerForce' | 'repelForce' | 'linkForce' | 'linkDistance';
const icons = {
  settings: 'M3 5h5m4 0h5M8 3.5h4v3H8zM3 10h9m4 0h1m-5-1.5h4v3h-4zM3 15h3m4 0h7M6 13.5h4v3H6z',
  close: 'm5 5 10 10M15 5 5 15', up: 'm5.5 12 4.5-4.5 4.5 4.5', down: 'm5.5 8 4.5 4.5L14.5 8',
  remove: 'M4 6h12M8 6V3.5h4V6m-6 0 .8 10h6.4L14 6', plus: 'M10 4v12M4 10h12',
  reset: 'M3.5 4.5V9H8M3.7 8a6.5 6.5 0 1 1 .8 6', search: 'M13.5 8.5a5 5 0 1 1-10 0 5 5 0 1 1 10 0zM12.3 12.3l4.3 4.3',
};
function Glyph({ name }: { name: keyof typeof icons }) {
  return <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[name]} /></svg>;
}

/** Opens beside the graph toolbar, including a local graph inside a narrow, scrolling sidebar. */
export function GraphControls({ options, onChange, onReset, local = false }: Props) {
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<Section>('Filters');
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const name = local ? 'Local graph settings' : 'Graph settings';
  const id = useId();
  const close = () => { setOpen(false); trigger.current?.focus({ preventScroll: true }); };

  useLayoutEffect(() => {
    if (!open || !panel.current || !trigger.current) return;
    const node = panel.current, button = trigger.current;
    const place = () => {
      const anchor = button.getBoundingClientRect();
      const margin = 8, gap = 6;
      const below = window.innerHeight - margin - anchor.bottom - gap;
      const above = anchor.top - margin - gap;
      const useBelow = below >= Math.min(425, window.innerHeight * 0.6) || below >= above;
      const available = useBelow ? below : above;
      const width = Math.min(330, window.innerWidth - 2 * margin);
      node.style.width = `${width}px`;
      node.style.left = `${Math.max(margin, Math.min(anchor.right - width, window.innerWidth - width - margin))}px`;
      // At very short heights, use the viewport so the settings still have a scrollable body.
      const centered = available < 260;
      node.style.maxHeight = `${centered ? window.innerHeight - 2 * margin : available}px`;
      node.style.top = centered ? `${margin}px` : useBelow ? `${anchor.bottom + gap}px` : 'auto';
      node.style.bottom = !centered && !useBelow ? `${window.innerHeight - anchor.top + gap}px` : 'auto';
    };
    place();
    tabs.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus({ preventScroll: true });
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); document.removeEventListener('scroll', place, true); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent | FocusEvent) => {
      const target = event.target;
      if (target instanceof Node && !panel.current?.contains(target) && !trigger.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('focusin', outside); };
  }, [open]);

  const tabKey = (event: KeyboardEvent, index: number) => {
    let next: number;
    switch (event.key) {
      case 'ArrowRight': next = (index + 1) % sections.length; break;
      case 'ArrowLeft': next = (index + sections.length - 1) % sections.length; break;
      case 'Home': next = 0; break;
      case 'End': next = sections.length - 1; break;
      default: return;
    }
    event.preventDefault();
    setSection(sections[next]!);
    tabs.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };
  const toggle = (key: ToggleKey, label: string) => <label className="graph-inspector-row">
    <span>{label}</span><input className="graph-inspector-switch" type="checkbox" role="switch" checked={options[key]}
      onChange={(event) => onChange({ ...options, [key]: event.target.checked })} />
  </label>;
  const range = (key: RangeKey, label: string, min: number, max: number, step: number, shown: string) =>
    <label className="graph-inspector-range">
      <span>{label}</span><span className="graph-inspector-value" aria-hidden="true">{shown}</span>
      <input type="range" style={{ '--graph-slider-progress': percent((options[key] - min) / (max - min)) } as CSSProperties} aria-label={label} aria-valuetext={shown} min={min} max={max} step={step} value={options[key]}
        onChange={(event) => onChange({ ...options, [key]: Number(event.target.value) })} />
    </label>;

  return <>
    <button ref={trigger} type="button" className="graph-settings-trigger" title={name} aria-label={name} aria-expanded={open} aria-haspopup="dialog"
      aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}><Glyph name="settings" /></button>
    {open && <Layer><div ref={panel} id={id} className="graph-inspector" role="dialog" aria-labelledby={`${id}-title`} onKeyDown={(event) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    }}>
      <header className="graph-inspector-head"><h2 id={`${id}-title`}>{name}</h2>
        <button type="button" className="graph-inspector-icon" aria-label={`Close ${name.toLowerCase()}`} onClick={close}><Glyph name="close" /></button>
      </header>
      <div ref={tabs} className="graph-inspector-tabs" role="tablist" aria-label="Graph options">
        {sections.map((item, index) => <button type="button" key={item} id={`${id}-tab-${item}`} role="tab"
          aria-controls={`${id}-content`} aria-selected={section === item} tabIndex={section === item ? 0 : -1}
          onKeyDown={(event) => tabKey(event, index)} onClick={() => setSection(item)}>{item}</button>)}
      </div>
      <div key={section} className="graph-inspector-content" id={`${id}-content`} role="tabpanel" aria-labelledby={`${id}-tab-${section}`}>
        {section === 'Filters' && <>
          <label className="graph-inspector-query"><span>Filter files</span>
            <span><Glyph name="search" /><input type="search" value={options.query} placeholder="Name, path: or tag:" onChange={(e) => onChange({ ...options, query: e.target.value })} /></span>
          </label>
          {local && <fieldset className="graph-inspector-local"><legend>Local connections</legend>
            {range('depth', 'Depth', 1, 5, 1, `${options.depth} ${options.depth === 1 ? 'hop' : 'hops'}`)}
            {toggle('incoming', 'Incoming links')}{toggle('outgoing', 'Outgoing links')}{toggle('neighborLinks', 'Links between neighbors')}
          </fieldset>}
          <div className="graph-inspector-rows">
            {toggle('tags', 'Show tags')}{toggle('attachments', 'Show attachments')}
            {toggle('existingOnly', 'Existing files only')}{toggle('orphans', 'Show orphans')}
          </div>
          <ExcludedPaths paths={options.excludedPaths} onChange={(excludedPaths) => onChange({ ...options, excludedPaths })} />
        </>}
        {section === 'Groups' && <Groups groups={options.groups} onChange={(groups) => onChange({ ...options, groups })} />}
        {section === 'Display' && <>
          {toggle('arrows', 'Direction arrows')}
          {range('textFade', 'Text fade threshold', 0, 1, .01, percent(options.textFade))}
          {range('nodeSize', 'Node size', .5, 2, .05, scale(options.nodeSize))}
          {range('linkThickness', 'Link thickness', .25, 3, .05, scale(options.linkThickness))}
        </>}
        {section === 'Forces' && <>
          {range('centerForce', 'Center strength', 0, 1, .01, percent(options.centerForce))}
          {range('repelForce', 'Repel strength', 0, 1, .01, percent(options.repelForce))}
          {range('linkForce', 'Link strength', 0, 1, .01, percent(options.linkForce))}
          {range('linkDistance', 'Link distance', 20, 180, 1, `${options.linkDistance} px`)}
        </>}
      </div>
      <footer className="graph-inspector-footer"><button type="button" onClick={onReset}><Glyph name="reset" />Restore defaults</button></footer>
    </div></Layer>}
  </>;
}

const percent = (value: number) => `${Math.round(value * 100)}%`;
const scale = (value: number) => `${Number(value.toFixed(2))}×`;

function ExcludedPaths({ paths, onChange }: { paths: string[]; onChange: (paths: string[]) => void }) {
  const [draft, setDraft] = useState<string>();
  const hint = useId();
  return <details className="graph-inspector-exclusions">
    <summary>Excluded paths{paths.length > 0 && <span>{paths.length}</span>}</summary>
    <label><span>Path patterns</span>
      <textarea rows={3} spellCheck={false} placeholder="Archive/**" value={draft ?? paths.join('\n')} aria-describedby={hint}
        onBlur={() => setDraft(undefined)} onChange={({ target }) => {
          setDraft(target.value);
          onChange([...new Set(target.value.split('\n').map((path) => path.trim()).filter(Boolean))]);
        }} />
    </label>
    <p id={hint}>One pattern per line. Use * within a folder or ** across folders.</p>
  </details>;
}

const colors = ['#8fbcab', '#8fa4bc', '#bcac8f', '#b68fbc', '#8fb7bc', '#bc9a8f', '#b3bc8f', '#988fbc'];

function Groups({ groups, onChange }: { groups: GraphOptions['groups']; onChange: (groups: GraphOptions['groups']) => void }) {
  const list = useRef<HTMLOListElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const focusId = useRef<string | null | undefined>(undefined);
  useLayoutEffect(() => {
    if (focusId.current === undefined) return;
    const input = Array.from(list.current?.querySelectorAll<HTMLInputElement>('[data-group-query]') ?? []).find((el) => el.dataset.groupQuery === focusId.current);
    (input ?? add.current)?.focus();
    focusId.current = undefined;
  }, [groups]);
  const update = (id: string, edit: Partial<GraphOptions['groups'][number]>) => onChange(groups.map((group) => group.id === id ? { ...group, ...edit } : group));
  const move = (index: number, by: number) => {
    const reordered = [...groups];
    const [moved] = reordered.splice(index, 1);
    if (!moved) return;
    reordered.splice(index + by, 0, moved);
    focusId.current = moved.id;
    onChange(reordered);
  };
  return <div className="graph-inspector-groups">
    <p>{groups.length ? 'The first matching group sets the node color.' : 'Give matching nodes a shared color.'}</p>
    <ol ref={list}>{groups.map((group, index) => <li key={group.id}>
      <input type="color" value={group.color} aria-label={`Group ${index + 1} color`} title={`Group ${index + 1} color`} onChange={(e) => update(group.id, { color: e.target.value })} />
      <input type="text" aria-label={`Group ${index + 1} query`} data-group-query={group.id} value={group.query} placeholder="path:Research" spellCheck={false}
        onChange={(e) => update(group.id, { query: e.target.value })} />
      <button type="button" className="graph-inspector-icon" aria-label={`Move group ${index + 1} up`} title="Move up" disabled={index === 0} onClick={() => move(index, -1)}><Glyph name="up" /></button>
      <button type="button" className="graph-inspector-icon" aria-label={`Move group ${index + 1} down`} title="Move down" disabled={index === groups.length - 1} onClick={() => move(index, 1)}><Glyph name="down" /></button>
      <button type="button" className="graph-inspector-icon" aria-label={`Remove group ${index + 1}`} title="Remove group" onClick={() => {
        focusId.current = groups[index + 1]?.id ?? groups[index - 1]?.id ?? null;
        onChange(groups.filter((item) => item.id !== group.id));
      }}><Glyph name="remove" /></button>
    </li>)}</ol>
    <button ref={add} type="button" className="graph-inspector-add" onClick={() => {
      const id = crypto.randomUUID();
      focusId.current = id;
      onChange([...groups, { id, query: '', color: colors[groups.length % colors.length]! }]);
    }}><Glyph name="plus" />Add group</button>
  </div>;
}
