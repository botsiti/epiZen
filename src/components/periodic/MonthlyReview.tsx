import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type CSSProperties } from 'react';
import { WheelOfLife, SphereRating } from './WheelOfLife';
import { SPHERES } from '../../lib/categories';
import type { VaultFile } from '../../lib/api';
import { resolveLink } from '../../lib/links';
import { addExpensePhoto, editExpenseText, expensePhotos, expenseText, removeExpensePhoto } from '../../lib/expensePhotos';
import { readMonthlySection, readSphere, readSpending, spendingValue, sphereValue, wheelWriter, writeMonthlySection, type MonthlyField, type MonthlySection } from '../../lib/monthlyReview';
import { useSaveTimer } from '../useSaveTimer';
import { flushBeforeClose, trackSave } from '../../lib/saving';
import type { PeriodicActions } from './types';
import { SphereSymbol } from '../SphereSymbol';
import { VaultImage } from '../VaultImage';
import './monthlyReview.css';

interface Props {
  path: string;
  text: string;
  tab: string;
  files?: VaultFile[];
  onImportPhoto?: PeriodicActions['onImportExpensePhoto'];
  onSave: PeriodicActions['onSetMonthlySection'];
  onRecover: PeriodicActions['onRecoverMonthlySection'];
}

/** Don't parse an editor or subscribe to close until it's been opened. Once visited,
 * keep it mounted so switching tabs can't interrupt drafts or pending writes. */
function ReviewPanel({ active, children, ...attributes }: { active: boolean; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  const [visited, setVisited] = useState(active);
  if (active && !visited) setVisited(true);
  return visited ? <div hidden={!active} {...attributes}>{children}</div> : null;
}

export function MonthlyReview({ path, text, tab, files = [], onSave, onRecover, onImportPhoto }: Props) {
  return <div className={['Reflection', 'Decisions', 'Expenses', 'Wheel of Life'].includes(tab) ? 'monthly-review is-open' : 'monthly-review'} data-testid="monthly-review">
    <ReviewPanel active={tab === 'Reflection'}>
      <ReviewField field="summary" path={path} text={text} onSave={onSave} onRecover={onRecover} title="The month in your own words" hint="What happened, what mattered, and what would you like to remember?" />
    </ReviewPanel>
    <ReviewPanel active={tab === 'Decisions'}>
      <ReviewField field="decisions" path={path} text={text} onSave={onSave} onRecover={onRecover} title="Decisions" hint="What did you decide and why?" />
    </ReviewPanel>
    <ReviewPanel active={tab === 'Expenses'}>
      <ExpenseEditor path={path} text={text} files={files} active={tab === 'Expenses'} onSave={onSave} onRecover={onRecover} onImportPhoto={onImportPhoto} />
    </ReviewPanel>
    <ReviewPanel active={tab === 'Wheel of Life'}>
      <WheelReview key={path} path={path} text={text} onSave={onSave} onRecover={onRecover} />
    </ReviewPanel>
  </div>;
}

function WheelReview(props: Pick<Props, 'path' | 'text' | 'onSave' | 'onRecover'>) {
  const [sphere, setSphere] = useState<string>(SPHERES[0].name);
  const [previews, setPreviews] = useState<Record<string, { rating: string; failed: boolean }>>({});
  const preview = useCallback((name: string, rating: string, failed: boolean) => {
    setPreviews(before => before[name]?.rating === rating && before[name]?.failed === failed
      ? before : { ...before, [name]: { rating, failed } });
  }, []);
  const areas = useMemo(() => SPHERES.map(({ name, color }) => {
    const field = `sphere:${name}` as const;
    const section = readMonthlySection(props.text, field);
    return { name, color, field, section, rating: readSphere(section.value).rating };
  }), [props.text]);
  const ratings = areas.map(item => previews[item.name]?.rating ?? item.rating);
  const [writeArea] = useState(wheelWriter);
  const saveArea: Props['onSave'] = (field, value, expected) => writeArea(props.text, field, value, expected, props.onSave);
  const [all, setAll] = useState(false);
  const fieldsId = useId();
  const wheel = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const fields = useRef<HTMLDivElement>(null);
  const reposition = useRef(false);

  useLayoutEffect(() => {
    if (!reposition.current) return;
    reposition.current = false;
    const target = all ? toggle.current : wheel.current;
    target?.scrollIntoView?.({ block: 'start' });
  }, [all]);

  function select(name: string) {
    setSphere(name);
    if (!all) return;
    const index = SPHERES.findIndex(item => item.name === name);
    const input = fields.current?.children[index]?.querySelector('textarea');
    input?.focus({ preventScroll: true });
    input?.scrollIntoView?.({ block: 'center' });
  }

  return <section ref={wheel} className="card glass monthly-areas">
    <h2>Wheel of Life</h2>
    <div className={all ? 'monthly-area-layout is-all' : 'monthly-area-layout'}>
      <WheelOfLife ratings={ratings} selected={sphere} onSelect={select} />
      <div className="monthly-area-list" role="group" aria-label="Choose a life area">
        {areas.map((item, index) => (
          <button key={item.name} type="button" className={sphere === item.name ? 'monthly-area is-selected' : 'monthly-area'}
            data-sphere={item.name} aria-pressed={sphere === item.name} onClick={() => select(item.name)}
            aria-label={`${item.name}, ${ratings[index] ? `${ratings[index]} out of 10` : 'not rated'}${previews[item.name]?.failed ? ', not saved' : ''}`}>
            <span className="monthly-area-symbol" style={{ color: item.color }}><SphereSymbol name={item.name} size={16} /></span>
            <span>{item.name}{previews[item.name]?.failed && <small className="wheel-unsaved">Not saved</small>}</span>
            <strong>{ratings[index] || '—'}<small> / 10</small></strong>
          </button>
        ))}
      </div>
      <div className="wheel-comments-bar">
        {all && <h3>Comments</h3>}
        <button ref={toggle} type="button" className="wheel-comments-toggle" aria-expanded={all} aria-controls={fieldsId}
          onClick={() => { reposition.current = true; setAll(!all); }}>
          {all ? 'Hide comments' : 'Show all comments'}
          <span aria-hidden="true" className={all ? 'chevron is-open' : 'chevron'} />
        </button>
      </div>
      <div className="monthly-area-detail" ref={fields} id={fieldsId}>
        {areas.map(item => (
          <ReviewPanel key={item.name} active={all || sphere === item.name} style={{ '--area-color': item.color } as CSSProperties}
            onFocus={() => setSphere(item.name)}>
            <ReviewField {...props} onSave={saveArea} title={item.name} field={item.field} section={item.section} all={all} onPreview={preview} />
          </ReviewPanel>
        ))}
      </div>
    </div>
  </section>;
}

interface FieldProps {
  field: MonthlyField;
  path: string;
  text: string;
  onSave: Props['onSave'];
  onRecover: Props['onRecover'];
  title: string;
  section?: MonthlySection;
  hint?: string;
  all?: boolean;
  onPreview?: (name: string, rating: string, failed: boolean) => void;
}

type DraftProps = Pick<FieldProps, 'path' | 'text' | 'field' | 'onSave' | 'onRecover' | 'section'> & Pick<Props, 'onImportPhoto'>;

function useMonthlyDraft({ field, path, text, onSave, onRecover, onImportPhoto, section: prepared }: DraftProps) {
  const section = useMemo(() => {
    const current = prepared ?? readMonthlySection(text, field);
    if (field === 'spending' && !current.problem) {
      try { readSpending(current.value); }
      catch (err) { return { ...current, problem: String((err as Error).message) }; }
    }
    return current;
  }, [text, field, prepared]);
  const [draft, setDraft] = useState(section.value);
  const [base, setBase] = useState(section);
  const [status, setStatus] = useState<{ saving?: boolean; message?: string; failed?: boolean }>({});
  const state = useRef({ draft, base, source: text });
  const lastSource = useRef(text);
  const callbacks = useRef({ onSave, onRecover, onImportPhoto });
  const [seenText, setSeenText] = useState(text);
  const mounted = useRef(false);
  const pending = useRef<Promise<string | undefined> | undefined>(undefined);
  const pendingPhoto = useRef<Promise<string | undefined> | undefined>(undefined);
  const [addingPhoto, setAddingPhoto] = useState(false);
  const timer = useSaveTimer(450);
  if (text !== seenText) {
    setSeenText(text);
    if (section.snapshot !== base.snapshot && (draft === base.value || draft === section.value)) {
      setBase(section);
      setDraft(section.value);
    }
  }
  useLayoutEffect(() => {
    callbacks.current = { onSave, onRecover, onImportPhoto };
    const source = text === lastSource.current ? state.current.source : text;
    lastSource.current = text;
    state.current = { draft, base, source };
  }, [draft, base, text, onSave, onRecover, onImportPhoto]);

  const persist = useCallback(async (recover = false): Promise<string | undefined> => {
    while (pendingPhoto.current) {
      const problem = await pendingPhoto.current;
      if (problem) return path;
    }
    while (pending.current) {
      const problem = await pending.current;
      if (problem) return path;
    }
    const { draft: entered, base: seen, source } = state.current;
    let value = entered;
    if (value === seen.value) return undefined;
    if (seen.problem) {
      if (recover || !mounted.current) callbacks.current.onRecover(field, value, source, seen.snapshot, seen.problem);
      else setStatus({ message: seen.problem, failed: true });
      return path;
    }
    if (field === 'spending') {
      try { const fields = spendingInputs(value); value = spendingValue(fields.amount, fields.currency); }
      catch (err) {
        const message = (err as Error).message;
        if (recover || !mounted.current) callbacks.current.onRecover(field, value, source, seen.snapshot, message);
        else setStatus({ message, failed: true });
        return path;
      }
    }
    if (mounted.current) setStatus({ saving: true });
    const work = callbacks.current.onSave(field, value, seen.snapshot).catch((err: unknown) => err instanceof Error ? err.message : String(err));
    pending.current = work;
    const problem = await work;
    pending.current = undefined;
    if (problem) {
      if (recover || !mounted.current) callbacks.current.onRecover(field, state.current.draft, source, seen.snapshot, problem);
      else setStatus({ message: problem, failed: true });
      return path;
    }
    // Future saves start from the section we just wrote, even before React renders the updated note.
    let savedText: string;
    try {
      // Only after the conditional write succeeded, account for a sibling that created
      // the shared heading between the original edit and this render.
      const expected = field.startsWith('sphere:') && !seen.snapshot ? readMonthlySection(source, field).snapshot : seen.snapshot;
      savedText = writeMonthlySection(source, field, value, expected);
    }
    catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      callbacks.current.onRecover(field, state.current.draft, source, seen.snapshot, message);
      return path;
    }
    // Markdown sections may trim whitespace or normalize amounts on disk. Keep the exact
    // input as the clean editor baseline so a pause never moves the caret or drops a blank line.
    const updated = { ...readMonthlySection(savedText, field), value: entered };
    state.current.base = updated;
    state.current.source = savedText;
    if (mounted.current) {
      setBase(updated);
      setStatus(state.current.draft === entered ? { message: 'Saved' } : {});
    }
    return undefined;
  }, [field, path]);

  useEffect(() => {
    mounted.current = true;
    const unregister = flushBeforeClose(() => persist(true));
    return () => {
      mounted.current = false;
      unregister();
      void trackSave(persist(true));
    };
  }, [persist]);

  useEffect(() => {
    if (draft === base.value || addingPhoto || status.failed) timer.cancel();
    else timer.schedule(() => { void persist(); });
  }, [draft, base.value, persist, addingPhoto, status.failed, timer]);

  const update = (edit: string | ((draft: string) => string)) => {
    const value = typeof edit === 'string' ? edit : edit(state.current.draft);
    state.current.draft = value;
    setDraft(value);
    setStatus({});
  };
  const addPhoto = (file: File | undefined) => {
    if (!file || pendingPhoto.current) return;
    setAddingPhoto(true);
    setStatus({});
    const work = (async (): Promise<string | undefined> => {
      try {
        if (file.size > 10 * 1024 * 1024) throw new Error('Choose a photo smaller than 10 MB.');
        if (!callbacks.current.onImportPhoto) throw new Error('Photo upload is unavailable.');
        const bytes = new Uint8Array(await file.arrayBuffer());
        const saved = await callbacks.current.onImportPhoto(bytes);
        const value = addExpensePhoto(state.current.draft, saved);
        state.current.draft = value;
        if (mounted.current) { setDraft(value); setStatus({}); }
        return undefined;
      } catch (err) {
        const problem = err instanceof Error ? err.message : String(err);
        if (mounted.current) setStatus({ message: problem, failed: true });
        else callbacks.current.onRecover(field, state.current.draft, state.current.source, state.current.base.snapshot, `The photo could not be added: ${problem}`);
        return problem;
      }
    })();
    pendingPhoto.current = work;
    void work.then(() => { if (pendingPhoto.current === work) pendingPhoto.current = undefined; if (mounted.current) setAddingPhoto(false); });
    void trackSave(work.then((problem) => problem ? path : undefined));
  };
  return { draft, dirty: draft !== base.value, problem: section.problem, status, persist, update, addPhoto, addingPhoto };
}

function ExpenseEditor({ path, text, files, active, onSave, onRecover, onImportPhoto }: Omit<Props, 'tab' | 'files'> & { files: VaultFile[]; active: boolean }) {
  const props = { path, text, onSave, onRecover };
  const total = useMonthlyDraft({ ...props, field: 'spending' });
  const journal = useMonthlyDraft({ ...props, field: 'expenses', onImportPhoto });
  const { amount, currency } = spendingInputs(total.draft);
  const saving = total.status.saving || journal.status.saving;
  const problem = total.problem || (total.status.failed && total.status.message)
    || journal.problem || (journal.status.failed && journal.status.message);
  const message = problem || (saving ? 'Saving…' : total.dirty || journal.dirty ? '' : journal.status.message || total.status.message);
  return <section className="card glass monthly-field money-field" data-field="expenses" aria-label="Monthly expenses">
    <h2>Expenses</h2>
    <div className="money-total-inputs">
      <label><span className="money-label">Amount spent</span>
        <input inputMode="decimal" aria-label="Amount spent" placeholder="0" value={amount}
          onChange={(event) => total.update(`**Amount:** ${event.target.value}\n**Currency:** ${currency}`)} /></label>
      <label><span className="money-label" title="Optional three-letter currency code">Currency</span>
        <input aria-label="Spending currency" placeholder="—" maxLength={3} value={currency}
          onChange={(event) => total.update(`**Amount:** ${amount}\n**Currency:** ${event.target.value.toUpperCase()}`)} /></label>
    </div>
    <label className="money-writing"><span className="money-label">Reflection</span>
      <textarea aria-label="Money reflection" rows={4} value={expenseText(journal.draft)}
        onChange={(event) => journal.update((draft) => editExpenseText(draft, event.target.value))} />
    </label>
    {active && expensePhotos(journal.draft).length > 0 && <ExpenseImages text={journal.draft} path={path} files={files} disabled={journal.addingPhoto}
      onRemove={(index) => journal.update((draft) => removeExpensePhoto(draft, index))} />}
    <div className="money-actions">
      <label className="money-photo-add" title="PNG, JPEG, GIF or WebP · up to 10 MB"><span aria-hidden="true">+</span>{journal.addingPhoto ? 'Adding…' : 'Add photo'}
        <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" aria-label="Add photo" disabled={journal.addingPhoto || Boolean(journal.problem)}
          onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; journal.addPhoto(file); }} />
      </label>
      <span role="status" className="monthly-status">{message}</span>
      {(total.status.failed || journal.status.failed) && <button type="button" onClick={() => { void total.persist(); void journal.persist(); }}>Retry</button>}
    </div>
  </section>;
}

function ReviewField({ all, onPreview, title, hint, ...props }: FieldProps) {
  const { field } = props;
  const { draft, problem, status, persist, update } = useMonthlyDraft(props);
  const current = field.startsWith('sphere:') ? readSphere(draft) : undefined;
  useEffect(() => { onPreview?.(title, current?.rating ?? '', !!status.failed); }, [onPreview, title, current?.rating, status.failed]);
  const label = current ? `${title} reflection` : title;
  const notes = current?.notes ?? draft;
  const feedback = <span role="status" className={status.failed ? 'monthly-status is-error' : 'monthly-status'}>
    {status.saving ? 'Saving…' : status.message}
  </span>;
  return <div className={current ? 'monthly-field is-area' : 'card glass monthly-field'} data-testid="monthly-field" data-field={field}>
    {current ? <SphereRating key={all ? 'compact' : 'full'} title={title} rating={current.rating} compact={!!all}
      onRate={(rating) => update(sphereValue(rating, current.notes))} /> : (
      <div className="monthly-field-head"><div><h2>{title}</h2><p className="monthly-hint">{hint}</p></div>{feedback}</div>
    )}
    <div className={all ? 'wheel-comment-text' : undefined}>
      {all && <span aria-hidden="true">{notes}{' '}</span>}
      <textarea aria-label={label} value={notes} onChange={(event) => update(current ? sphereValue(current.rating, event.target.value) : event.target.value)}
        placeholder={all ? 'Add a comment…' : current ? 'Write a reflection…' : 'Write here…'} rows={all ? 2 : current ? 6 : 10} />
    </div>
    {current && feedback}
    {problem && <p className="monthly-problem" role="alert">{problem}</p>}
    {status.failed && <button type="button" className="quiet-button" onClick={() => void persist()}>Retry</button>}
  </div>;
}

/** Show local Obsidian image embeds using the same vault resolver as ordinary notes. */
function ExpenseImages({ text, path, files, disabled, onRemove }: { text: string; path: string; files: VaultFile[]; disabled: boolean; onRemove: (index: number) => void }) {
  return <div className="money-photo-grid" aria-label="Expense photos">{expensePhotos(text).map(({ target }, i) => {
    const file = resolveLink(target, files, path);
    return <figure className="money-photo" key={`${target}:${i}`}>
      {file?.kind === 'image' ? <VaultImage path={file.path} alt={target} thumbWidth={640} className="money-photo-image" /> : <span className="money-photo-missing">Photo unavailable</span>}
      <figcaption><span title={target}>Photo {i + 1}</span><button type="button" aria-label={`Remove photo ${i + 1}`} title="Remove from this month; keep the file" disabled={disabled} onClick={() => onRemove(i)}>Remove</button></figcaption>
    </figure>;
  })}</div>;
}

function spendingInputs(value: string) {
  return { amount: /^\*\*Amount:\*\* (.*)$/m.exec(value)?.[1] ?? '', currency: /^\*\*Currency:\*\* (.*)$/m.exec(value)?.[1] ?? '' };
}
