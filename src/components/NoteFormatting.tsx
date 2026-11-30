import { useState, type CSSProperties } from 'react';
import type { Command } from '@codemirror/view';
import { wrap } from './workspace/markdownKeys';

const highlights = { Yellow: '#fff88f', Mint: '#affad1', Cyan: '#b1ffff' };
const inks = { Green: '#00b050', Blue: '#0070c0', Purple: '#5f497a', Red: '#ff0000' };

function highlight(color: string) {
  return wrap(`<span style="background:${color}">`, '</span>', /<span style="background:#[\da-f]+">$/i);
}

function ink(color: string) {
  return wrap(`<font color="${color}">`, '</font>', /<font color="#[\da-f]+">$/i);
}

const palettes = [
  { label: 'Highlight', colors: highlights, command: highlight },
  { label: 'Text colour', colors: inks, command: ink },
];

export function NoteFormatting({ apply }: { apply: (command: Command) => void }) {
  const [custom, setCustom] = useState('');
  const hex = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i.test(custom);
  return <details className="note-format">
    <summary>Format text</summary>
    <div className="note-format-controls">
      {palettes.map(({ label, colors, command }) => (
        <div className="note-format-row" role="group" aria-label={label} key={label}>
          <span>{label}</span>
          {Object.entries(colors).map(([name, color]) => (
            <button type="button" className="note-format-swatch" key={name} aria-label={`${label} · ${name}`}
              title={`${name} (${color})`} style={{ '--swatch': color } as CSSProperties} onClick={() => apply(command(color))} />
          ))}
        </div>
      ))}
      <div className="note-format-row">
        <input aria-label="Custom hex colour" placeholder="#rrggbb" value={custom} maxLength={9} spellCheck={false} onChange={(event) => setCustom(event.target.value)} />
        <button type="button" disabled={!hex} onClick={() => apply(highlight(custom))}>Highlight</button>
        <button type="button" disabled={!hex} onClick={() => apply(ink(custom))}>Text colour</button>
      </div>
      <div className="note-format-row">
        <button type="button" onClick={() => apply(wrap('**'))}><strong>Bold</strong></button>
        <button type="button" onClick={() => apply(wrap('<u>', '</u>'))}><u>Underline</u></button>
        <button type="button" onClick={() => apply(wrap('<sup>', '</sup>'))}>Superscript</button>
      </div>
    </div>
  </details>;
}
