import { useEffect, useRef, useState } from 'react';
import { parse, stringify } from 'yaml';
import { Layer } from '../Layer';
import { cellType, PROPERTY_TYPES, propertyType, stringList, type PropertyType } from '../../lib/bases/propertyTypes';
import { textIdentity } from '../../lib/text';
import { trackSave } from '../../lib/saving';

export function ColumnPropertyEditor({ anchor, label, type, editableType, onClose, onSave }: {
  anchor: HTMLElement; label: string; type?: PropertyType; editableType: boolean;
  onClose: () => void; onSave: (label: string, type: PropertyType) => boolean;
}) {
  const [name, setName] = useState(label);
  const [format, setFormat] = useState(type ?? 'auto');
  const [position, setPosition] = useState(() => anchor.getBoundingClientRect());
  const panel = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const place = () => setPosition(anchor.getBoundingClientRect());
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !anchor.contains(event.target)) onClose();
    };
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', outside);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', outside);
    };
  }, [anchor, onClose]);
  const close = () => { onClose(); anchor.focus(); };
  const left = Math.max(8, Math.min(position.left, window.innerWidth - 252));
  const top = position.bottom + 194 > window.innerHeight ? Math.max(8, position.top - 184) : position.bottom + 4;
  return <Layer><form ref={panel} className="base-column-editor" aria-label={'Edit ' + label} style={{ top, left }}
    onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}
    onSubmit={(event) => { event.preventDefault(); if (name.trim() && onSave(name.trim(), format)) close(); }}>
    <label>Display name<input autoFocus value={name} onChange={(e) => setName(e.target.value)} required /></label>
    {editableType && <label>Property type<select value={format} onChange={(e) => setFormat(propertyType(e.target.value) ?? 'auto')}>
      {PROPERTY_TYPES.map(([key, title]) => <option key={key} value={key}>{title}</option>)}
    </select></label>}
    <div><button type="button" className="quiet-button" onClick={close}>Cancel</button><button type="submit" className="base-primary">Done</button></div>
  </form></Layer>;
}

export function BasePropertyEditor({ initial, label, path, preferred, suggestions, onSave, onCancel }: {
  initial: unknown; label: string; path: string; preferred?: PropertyType; suggestions: string[];
  onSave: (before: unknown, value: unknown) => Promise<void>; onCancel: () => void;
}) {
  const format = cellType(initial, preferred);
  const [items, setItems] = useState(() => stringList(initial) ? initial : typeof initial === 'string' && format === 'list' && initial ? [initial] : []);
  const [startingText] = useState(() => format === 'list' || initial == null ? '' : format === 'yaml' ? stringify(initial).trimEnd() : typeof initial === 'string' || typeof initial === 'number' || typeof initial === 'boolean' ? String(initial) : '');
  const [text, setText] = useState(startingText);
  const [startingItems] = useState(items);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [choice, setChoice] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  const shown = format === 'list' ? suggestions.filter((item) => (!text || textIdentity(item).includes(textIdentity(text))) && !items.some((old) => textIdentity(old) === textIdentity(item))).slice(0, 5) : [];
  const append = (value: string) => {
    const item = value.trim();
    if (!item) return items;
    return items.some((old) => textIdentity(old) === textIdentity(item)) ? items : [...items, item];
  };
  const add = (value: string) => { setItems(append(value)); setText(''); setChoice(-1); input.current?.focus(); };
  const save = async () => {
    if (busy) return;
    if (text === startingText && items === startingItems) { onCancel(); return; }
    setBusy(true); setError(undefined);
    try {
      const value: unknown = format === 'list' ? append(text) : text === '' ? null : format === 'number' ? Number(text) : format === 'checkbox' ? text === 'true' : format === 'yaml' ? parse(text, { maxAliasCount: 50 }) : text;
      if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Enter a number.');
      const write = onSave(initial, value);
      void trackSave(write.then(() => undefined, () => path));
      await write;
      onCancel();
    } catch (error) { setError(String(error)); }
    finally { setBusy(false); }
  };
  return <form className="base-cell-editor" onSubmit={(event) => { event.preventDefault(); void save(); }}
    onKeyDown={(event) => {
      if (event.key === 'Escape') { event.stopPropagation(); if (!busy) onCancel(); }
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) { event.preventDefault(); void save(); }
    }}>
    {format === 'list' ? <>
      <div className="base-tag-field">
        {items.map((item, index) => <span className="base-tag" key={index}>{item}<button type="button" aria-label={'Remove ' + item} disabled={busy} onClick={() => setItems(items.filter((_, i) => i !== index))}>×</button></span>)}
        <input ref={input} autoFocus aria-label={label} disabled={busy} placeholder="Add a tag…" value={text} onChange={(e) => { setText(e.target.value); setChoice(-1); }} onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'ArrowDown' && shown.length) { event.preventDefault(); setChoice((choice + 1) % shown.length); }
          if (event.key === 'ArrowUp' && shown.length) { event.preventDefault(); setChoice(choice > 0 ? choice - 1 : -1); }
          if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && (text.trim() || choice >= 0)) { event.preventDefault(); add(shown[choice] ?? text); }
          if (event.key === 'Backspace' && !text && items.length) { event.preventDefault(); setItems(items.slice(0, -1)); }
        }} />
      </div>
      {shown.length > 0 && <div className="base-tag-suggestions" role="group" aria-label="Suggested tags">{shown.map((item, index) =>
        <button type="button" key={item} aria-pressed={choice === index} disabled={busy} onClick={() => add(item)}>{item}</button>)}</div>}
    </> : format === 'yaml' || format === 'text' && startingText.includes('\n') ? <textarea autoFocus aria-label={label} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} />
      : format === 'checkbox' ? <label><input autoFocus type="checkbox" aria-label={label} checked={text === 'true'} disabled={busy} onChange={(e) => setText(String(e.target.checked))} />{label}</label>
      : <input autoFocus aria-label={label} type={format === 'number' || format === 'date' ? format : 'text'} step={format === 'number' ? 'any' : undefined} value={text} disabled={busy} onChange={(e) => setText(e.target.value)} />}
    {error && <p role="alert">{error}</p>}
    <div className="base-cell-actions"><button type="button" className="base-text-action" disabled={busy} onClick={onCancel}>Cancel</button>
      <button type="submit" className="base-primary" disabled={busy}>{busy ? 'Saving…' : 'Done'}</button></div>
  </form>;
}
