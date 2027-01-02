import { useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { useTaskColor } from '../CategoryColors';
import { formatDate, sameDay } from '../../lib/dates';
import { useEscape } from './useEscape';
import { Layer } from '../Layer';
import { Select } from '../Select';
import { projectInk } from '../projects/projectInk';
import { useProjectDraft } from '../projects/useProjects';
import { CalendarProjectStatus } from './CalendarProjectTasks';
import type { CalendarBusiness } from './calendarBusiness';

interface Props {
  business?: CalendarBusiness;
  daily: boolean;
  /** The days on screen, one to pick. */
  days: Date[];
  initial: Date;
  categories: string[];
  onCancel: () => void;
  onSave: (day: Date, category: string, words: string) => void;
}

/** A day can receive a daily note task or a private project due date. */
export function NewTask({ days, initial, categories, business, daily, onCancel, onSave }: Props) {
  const toneOf = useTaskColor();
  const input = useRef<HTMLInputElement>(null);
  const [day, setDay] = useState(initial);
  const [chosen, setChosen] = useState(categories[0] ?? 'code');
  const [words, setWords] = useState('');
  const [project, setProject] = useState(daily ? '' : business?.projects[0]?.id ?? '');
  const [saving, setSaving] = useState(false);
  const title = words.trim();
  const warning = useProjectDraft(!!project && !!title);
  // An unavailable or archived selection must never silently become a daily note write.
  const missing = !!project && !business?.projects.some(p => p.id === project);
  const tooLong = !!project && title.length > 500 && Array.from(title).length > 500;
  const ready = !!title && !saving && (project ? !missing && !tooLong && !business?.busy && !business?.loading : daily);
  const close = () => { if (!saving) onCancel(); };
  useEscape(close);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    if (!project) return onSave(day, chosen, words);
    setSaving(true);
    try {
      const saved = await business?.change({ type: 'task', project, title, due: formatDate(day, 'YYYY-MM-DD'), done: false });
      if (saved) onCancel();
    } finally { setSaving(false); }
  };
  return (
    <Layer>
      <div className="periodic-layer focus-menu-backdrop is-dim" onMouseDown={close}>
        <form className="new-task glass cal-new-task" inert={saving} onSubmit={event => void submit(event)} onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-label="New task" data-testid="new-task">
          <p className="kicker">New task</p>
          {days.length > 1 && (
            <div className="new-task-days" role="radiogroup" aria-label="Day">
              {days.map((date) => (
                <button
                  key={date.getTime()}
                  type="button"
                  role="radio"
                  aria-checked={sameDay(date, day)}
                  className={sameDay(date, day) ? 'new-task-day is-chosen' : 'new-task-day'}
                  onClick={() => {
                    setDay(date);
                    input.current?.focus({ preventScroll: true });
                  }}
                  data-testid="new-task-day"
                  data-date={formatDate(date, 'YYYY-MM-DD')}
                >
                  <span>{formatDate(date, 'ddd')}</span>
                  <strong>{date.getDate()}</strong>
                </button>
              ))}
            </div>
          )}
          {days.length === 1 && <p className="new-task-one">{formatDate(day, 'dddd, D MMMM')}</p>}
          {(!!business?.projects.length || project) && <div className="cal-project-destination">
            Project
            <Select aria-label="Project" value={project} onChange={value => {
              setProject(value);
              input.current?.focus({ preventScroll: true });
            }} options={[
              ...(daily ? [{ value: '', label: 'None · Daily note' }] : []),
              ...(missing ? [{ value: project, label: 'Project unavailable', disabled: true }] : []),
              ...(business?.projects ?? []).map(({ id, details }) => ({
                value: id, label: details.name, dotColor: projectInk(id),
              })),
            ]} />
          </div>}
          {project ? <p className="cal-project-hint">Private in Business. This task stays out of daily notes and Apple Calendar.</p> :
          <div className="composer-categories" role="radiogroup" aria-label="Category">
            {categories.map((name) => (
              <button
                key={name}
                type="button"
                role="radio"
                aria-checked={name === chosen}
                className={name === chosen ? 'chip is-chosen' : 'chip'}
                style={{ '--tone': toneOf(name) } as CSSProperties}
                onClick={() => {
                  setChosen(name);
                  input.current?.focus({ preventScroll: true });
                }}
                data-testid="new-task-category"
                data-category={name}
              >
                {name}
              </button>
            ))}
          </div>}
          <input ref={input} autoFocus value={words} onChange={(event) => setWords(event.target.value)} placeholder={project ? 'A project task' : `A ${chosen} task`} aria-label="Task" data-testid="new-task-text" />
          {tooLong && <p className="note-warning" role="alert">Use up to 500 characters for a project task.</p>}
          {warning && !tooLong && !business?.error && <p className="note-warning" role="alert">{warning}</p>}
          {business && <CalendarProjectStatus business={business} />}
          <div className="popover-actions">
            <button type="button" className="quiet-chip" onClick={close} disabled={saving}>
              Cancel
            </button>
            <button type="submit" className="primary-button" disabled={!ready} data-testid="new-task-add">
              {saving ? 'Saving…' : 'Add task'}
            </button>
          </div>
        </form>
      </div>
    </Layer>
  );
}
