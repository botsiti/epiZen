import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { redo, undo } from '@codemirror/commands';
import type { Command } from '@codemirror/view';
import { colorCommand, formatCommands, palettes, type Palette } from './editor/formatCommands';
import './editor/formatting.css';

const glyphs: Record<string, string> = { Bold: 'B', Italic: 'I', Strikethrough: 'S', Underline: 'U', Superscript: 'x²',
  'Inline code': '‹›', Highlight: 'ab', 'Insert Markdown link': '↗', 'Insert math block': '∑' };

export function NoteFormatting({ apply, density, returnFocus }: {
  apply: (command: Command) => void; density: string; returnFocus: () => void;
}) {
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
  return <div className="format-edge" ref={edge} data-open={!!palette} onMouseLeave={() => {
    if (!edge.current?.contains(document.activeElement)) setPalette(undefined);
  }} onBlur={(e) => {
    if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setPalette(undefined);
  }} onKeyDown={(e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setPalette(undefined); returnFocus(); }
  }}>
    <div className="note-format-tools" role="group" aria-label="Text formatting" data-density={density}
      onMouseDown={(e) => { if ((e.target as Element).closest('button')) e.preventDefault(); }}>
      <button type="button" aria-label="Undo" title="Undo (⌘Z)" onClick={() => run(undo)}>↶</button>
      <button type="button" aria-label="Redo" title="Redo (⇧⌘Z)" onClick={() => run(redo)}>↷</button>
      <span className="format-divider" />
      {formatCommands.map((command) => <button type="button" key={command.label} aria-label={command.label}
        title={command.label + ('keys' in command ? ' · ' + command.keys : '')} onClick={() => run(command.run)}>{glyphs[command.label]}</button>)}
      <span className="format-divider" />
      {(Object.keys(palettes) as Palette[]).map((name) => <button type="button" key={name} aria-label={name === 'Highlight' ? 'Highlight colors' : 'Text colors'}
        title={name === 'Highlight' ? 'Highlight colors' : 'Text colors'} aria-expanded={palette === name}
        onClick={(event) => { keyboardPalette.current = event.detail === 0; setCustom(''); setPalette(palette === name ? undefined : name); }}>{name === 'Highlight' ? '▧' : 'A'}<small>⌄</small></button>)}
      {palette && <div className="format-palette" role="group" aria-label={palette + ' palette'}>
        <strong>{palette === 'Highlight' ? 'Highlight color' : palette}</strong>
        <div className="format-swatches">{Object.entries(palettes[palette]).map(([name, color]) =>
          <button type="button" key={name} aria-label={palette + ' · ' + name} title={name} style={{ '--swatch': color } as CSSProperties}
            onClick={() => run(colorCommand(palette, color))} />)}</div>
        <div className="format-custom"><input placeholder="#rrggbb" aria-label="Custom hex colour" value={custom} maxLength={9}
          onChange={(e) => setCustom(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && valid) { e.preventDefault(); run(colorCommand(palette, custom)); } }} />
          <button type="button" disabled={!valid} onClick={() => run(colorCommand(palette, custom))}>Apply</button></div>
      </div>}
    </div>
  </div>;
}
