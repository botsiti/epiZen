import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { toolNames } from '../lib/toolbar';
import { ToolIcon } from './editor/ToolIcon';
import { usePluginDisplay } from './workspace/PluginDisplay';
import { highlightSelection } from './editor/highlighter';
import type { Command } from '@codemirror/view';
import { colorCommand, formatCommands, palettes, toolCommand, type Palette } from './editor/formatCommands';
import './editor/formatting.css';

export function NoteFormatting({ apply, returnFocus }: {
  apply: (command: Command) => void; returnFocus: () => void;
}) {
  const preferences = usePluginDisplay('editingToolbar');
  const { density, pinned, tools, colors, primary } = preferences;
  const [palette, setPalette] = useState<Palette>();
  const [custom, setCustom] = useState('');
  const keyboardPalette = useRef(false);
  const edge = useRef<HTMLDivElement>(null);
  const valid = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(custom);
  useEffect(() => {
    if (!palette) return;
    if (keyboardPalette.current) edge.current?.querySelector<HTMLButtonElement>('.format-swatches button')?.focus({ preventScroll: true });
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setPalette(undefined); if (edge.current?.contains(document.activeElement)) returnFocus(); } };
    document.addEventListener('keydown', escape, true);
    const outside = (e: PointerEvent) => { if (!edge.current?.contains(e.target as Node)) setPalette(undefined); };
    document.addEventListener('pointerdown', outside);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape, true); };
  }, [palette, returnFocus]);
  const run = (command: Command) => { setPalette(undefined); apply(command); };
  return <div className="format-edge" ref={edge} data-open={!!palette} data-pinned={pinned} onBlur={(e) => {
    if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setPalette(undefined);
  }} onKeyDown={(e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setPalette(undefined); returnFocus(); }
  }}>
    <div className="note-format-tools" role="group" aria-label="Text formatting" data-density={density}
      onMouseDown={(e) => { if ((e.target as Element).closest('button')) e.preventDefault(); }}>
      {tools.map(id => {
        const label = toolNames[id];
        const name = id === 'highlights' ? 'Highlight' : id === 'ink' ? 'Text color' : undefined;
        const command = formatCommands.find(item => item.id === id);
        return <button type="button" key={id} aria-label={label} data-tool={id}
          style={id === 'highlight' ? { '--swatch': colors[primary] } as CSSProperties : undefined}
          title={label + (command && 'keys' in command ? ' · ' + command.keys : '')}
          aria-expanded={name ? palette === name : undefined}
          onClick={event => {
            if (id !== 'highlights' && id !== 'ink') return run(toolCommand(id, preferences));
            keyboardPalette.current = event.detail === 0;
            setCustom('');
            setPalette(palette === name ? undefined : name);
          }}><ToolIcon id={id} /></button>;
      })}
      {palette && <div className="format-palette" role="group" aria-label={palette + ' palette'}>
        <strong>{palette === 'Highlight' ? 'Highlight color' : palette}</strong>
        <div className="format-swatches">{Object.entries(palette === 'Highlight' ? colors : palettes[palette]).map(([name, color]) =>
          <button type="button" key={name} aria-label={palette + ' · ' + name} title={name} style={{ '--swatch': color } as CSSProperties}
            onClick={() => run(colorCommand(palette, color))} />)}</div>
        {palette === 'Highlight' && <button type="button" className="format-remove" onClick={() => run(highlightSelection(null))}>Remove highlight</button>}
        <div className="format-custom"><input placeholder="#rrggbb" aria-label="Custom hex colour" value={custom} maxLength={9}
          onChange={(e) => setCustom(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && valid) { e.preventDefault(); run(colorCommand(palette, custom)); } }} />
          <button type="button" disabled={!valid} onClick={() => run(colorCommand(palette, custom))}>Apply</button></div>
      </div>}
    </div>
  </div>;
}
