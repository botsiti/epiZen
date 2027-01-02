import { useState } from 'react';
import { DEFAULT_FONT_SIZE, MAX_FONT_SIZE, MIN_FONT_SIZE, fontName, noteFontSize, typographySettings, type Typography } from '../../lib/typography';
import { Select } from '../Select';
import { PreferenceIcon } from './icons';
import './typographyPreferences.css';

const fonts = ['Avenir Next', 'Baskerville', 'Charter', 'Georgia', 'Helvetica Neue', 'New York', 'Palatino', 'Times New Roman', 'Verdana'];
const monoFonts = ['Menlo', 'Monaco', 'Courier', 'Courier New'];
const rows = [
  { key: 'interfaceFont', label: 'Interface font', sample: 'Menus and navigation' },
  { key: 'textFont', label: 'Text font', sample: 'Reading and editing' },
  { key: 'monospaceFont', label: 'Monospace font', sample: 'Code and snippets' },
] as const;

function Reset({ label, disabled, reset }: { label: string; disabled: boolean; reset: () => void }) {
  const title = 'Reset ' + label.toLowerCase();
  return <button type="button" className="font-reset" aria-label={title} title={title} disabled={disabled} onClick={reset}>
    <PreferenceIcon name="restore" />
  </button>;
}

function FontRow({ row, value, change }: {
  row: typeof rows[number]; value?: string; change: (font?: string) => void;
}) {
  const [custom, setCustom] = useState<string>();
  const mono = row.key === 'monospaceFont';
  const fallback = mono ? 'var(--font-system-mono)' : 'var(--font-system)';
  const presets = mono ? monoFonts : fonts;
  const options = [
    { value: '', label: mono ? 'System monospace' : 'System default' },
    ...presets.map(name => ({ value: name, label: name })),
    ...(value && !presets.includes(value) ? [{ value, label: value }] : []),
    { value: ':custom', label: 'Custom…' },
  ];
  const preview = fontName(custom ?? value);
  const invalid = !!custom?.trim() && !preview;
  const select = (name: string) => {
    if (name === ':custom') {
      setCustom(value && !presets.includes(value) ? value : '');
      return;
    }
    setCustom(undefined);
    change(name || undefined);
  };
  return <div className="preference-row">
    <span className="preference-copy">
      <strong>{row.label}</strong>
      <small style={{ fontFamily: preview ? `"${preview}", ${fallback}` : fallback }}>{row.sample}</small>
    </span>
    <div className="preference-control">
      <div className="font-controls">
        <Select aria-label={row.label} value={custom === undefined ? value ?? '' : ':custom'} options={options} align="end" onChange={select} />
        <Reset label={row.label} disabled={!value && custom === undefined} reset={() => select('')} />
      </div>
      {custom !== undefined && <div className="font-custom">
        <input type="text" autoFocus aria-label={'Custom ' + row.label.toLowerCase()} placeholder="Installed family name"
          value={custom} aria-invalid={invalid} maxLength={96} onChange={event => setCustom(event.target.value)}
          onBlur={() => { if (preview) select(preview); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
            if (event.key === 'Escape') { event.stopPropagation(); setCustom(undefined); }
          }} />
        {invalid && <small role="alert">Enter a single font family name.</small>}
      </div>}
    </div>
  </div>;
}

export function TypographyPreferences({ value = {}, onChange }: { value?: Typography; onChange: (value?: Typography) => void }) {
  const [draft, setDraft] = useState<string>();
  const size = value.fontSize ?? DEFAULT_FONT_SIZE;
  const change = (patch: Partial<Typography>) => onChange(typographySettings({ ...value, ...patch }));
  const resize = (next: number) => {
    setDraft(undefined);
    change({ fontSize: noteFontSize(next) });
  };
  return <section className="preferences-section font-preferences" aria-label="Fonts">
    <h3>Fonts</h3>
    <div className="preferences-card">
      {rows.map(row => <FontRow key={row.key} row={row} value={value[row.key]} change={name => change({ [row.key]: name })} />)}
      <div className="preference-row">
        <span className="preference-copy">
          <strong>Font size</strong>
          <span className="font-size-sample" style={{ fontSize: size, fontFamily: value.textFont ? `"${value.textFont}", var(--font-system)` : 'var(--font-system)' }}>
            The first line of your note
          </span>
        </span>
        <div className="preference-control font-controls">
          <div className="font-stepper">
            <button type="button" aria-label="Decrease font size" disabled={size <= MIN_FONT_SIZE} onClick={() => resize(size - .5)}>−</button>
            <input type="number" aria-label="Font size" min={MIN_FONT_SIZE} max={MAX_FONT_SIZE} step={.5}
              value={draft ?? size} onChange={event => setDraft(event.target.value)}
              onBlur={() => { if (draft) resize(Number(draft)); else setDraft(undefined); }}
              onKeyDown={event => {
                if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
                if (event.key === 'Escape') { event.stopPropagation(); setDraft(undefined); }
              }} />
            <button type="button" aria-label="Increase font size" disabled={size >= MAX_FONT_SIZE} onClick={() => resize(size + .5)}>+</button>
          </div>
          <Reset label="Font size" disabled={size === DEFAULT_FONT_SIZE && draft === undefined} reset={() => resize(DEFAULT_FONT_SIZE)} />
        </div>
      </div>
    </div>
    <p className="preferences-footnote">Choose Custom to use a font installed on this Mac. Missing fonts fall back to the system font.</p>
  </section>;
}
