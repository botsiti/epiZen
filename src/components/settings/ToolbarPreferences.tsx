import { highlightInk } from '../../lib/highlights';
import { useState, type CSSProperties } from 'react';
import { colorNames, defaultTools, highlighterColors, markStyles, toolNames, type ToolId } from '../../lib/toolbar';
import type { PluginDisplays } from '../../lib/pluginDisplay';
import { ToolIcon } from '../editor/ToolIcon';
import './toolbarPreferences.css';

type Options = PluginDisplays['editingToolbar'];

export function ToolbarPreferences({ value, onChange, onHotkeys }: {
  value: Options; onChange: (value: Options) => void; onHotkeys?: () => void;
}) {
  const { tools, colors, primary } = value;
  const [picked, setPicked] = useState<ToolId>();
  const current = picked && tools.includes(picked) ? picked : undefined;
  const index = current ? tools.indexOf(current) : -1;
  const update = (patch: Partial<Options>) => onChange({ ...value, ...patch });
  const move = (offset: number) => {
    if (!current) return;
    const next = tools.filter(id => id !== current);
    next.splice(index + offset, 0, current);
    update({ tools: next });
  };
  const swatch = { '--mark-ink': highlightInk(colors[primary]), '--mark-color': colors[primary], '--swatch': colors[primary] } as CSSProperties;
  return <section className="toolbar-prefs" aria-label="Editing toolbar display settings" style={swatch}>
    <div className="tool-pref-row"><strong>Visibility</strong>
      <div className="tool-segment" role="group" aria-label="Toolbar visibility">
        <button type="button" aria-pressed={!value.pinned} onClick={() => update({ pinned: false })}>Auto-hide</button>
        <button type="button" aria-pressed={value.pinned} onClick={() => update({ pinned: true })}>Always visible</button>
      </div>
    </div>
    <div className="tool-pref-row"><strong>Layout</strong>
      <div className="tool-segment" role="group" aria-label="Editing toolbar layout">
        <button type="button" aria-pressed={value.density === 'comfortable'} onClick={() => update({ density: 'comfortable' })}>Comfortable</button>
        <button type="button" aria-pressed={value.density === 'compact'} onClick={() => update({ density: 'compact' })}>Compact</button>
      </div>
    </div>
    <div className="tool-config">
      <div className="tool-pref-row"><strong>Buttons</strong>
        <button type="button" className="tool-link" onClick={() => { update({ tools: defaultTools }); setPicked(undefined); }}>Reset buttons</button>
      </div>
      <div className="tool-preview" role="group" aria-label="Toolbar preview" data-density={value.density}>
        {tools.map(id => <button type="button" key={id} data-tool={id} aria-label={toolNames[id]} title={toolNames[id]}
          aria-pressed={current === id} onClick={() => setPicked(id === current ? undefined : id)}>
          <ToolIcon id={id} />
        </button>)}
      </div>
      <div className="tool-pref-row tool-actions">
        {current ? <>
          <span>{toolNames[current]}</span>
          <div>
            <button type="button" aria-label="Move earlier" disabled={index === 0} onClick={() => move(-1)}>←</button>
            <button type="button" aria-label="Move later" disabled={index === tools.length - 1} onClick={() => move(1)}>→</button>
            <button type="button" disabled={tools.length === 1} onClick={() => { update({ tools: tools.filter(id => id !== current) }); setPicked(undefined); }}>Remove</button>
          </div>
        </> : <span>Select a button to move or remove it.</span>}
      </div>
      <details>
        <summary>Add buttons</summary>
        <div className="tool-choices">
          {(Object.keys(toolNames) as ToolId[]).filter(id => !tools.includes(id)).map(id =>
            <button type="button" key={id} onClick={() => { update({ tools: [...tools, id] }); setPicked(id); }}>
              <ToolIcon id={id} />{toolNames[id]}
            </button>)}
          {tools.length === Object.keys(toolNames).length && <span>All buttons are shown.</span>}
        </div>
      </details>
    </div>
    <section className="tool-highlighter" aria-label="Highlighter">
      <div className="tool-pref-row"><h3>Highlighter</h3>
        {onHotkeys && <button className="tool-link" type="button" onClick={onHotkeys}>Color hotkeys →</button>}
      </div>
      <div className="mark-styles" role="group" aria-label="Highlight style">
        {(Object.keys(markStyles) as Options['style'][]).map(style =>
          <button type="button" key={style} data-highlighter={style} aria-pressed={value.style === style} onClick={() => update({ style })}>
            <mark className="mark-sample">{markStyles[style]}</mark>
          </button>)}
      </div>
      <div className="tool-pref-row"><strong>Default color</strong>
        <div className="tool-colors" role="group" aria-label="Default color">
          {colorNames.map(name => <button type="button" key={name} title={name} aria-label={name}
            aria-pressed={name === primary} style={{ '--swatch': colors[name] } as CSSProperties}
            onClick={() => update({ primary: name })} />)}
        </div>
      </div>
      <div className="tool-pref-row tool-custom">
        <label><span className="tool-color-edit"><input type="color" aria-label={`Customize ${primary}`} value={colors[primary]}
          onChange={event => update({ colors: { ...colors, [primary]: event.target.value } })} /></span>
          {primary} <span>{colors[primary].toUpperCase()}</span></label>
        {colors[primary] !== highlighterColors[primary] && <button className="tool-link" type="button"
          onClick={() => update({ colors: { ...colors, [primary]: highlighterColors[primary] } })}>Reset color</button>}
      </div>
    </section>
  </section>;
}
