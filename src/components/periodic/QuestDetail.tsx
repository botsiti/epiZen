import { QuestTier, TierGem } from './QuestTier';
import { tierGuidance } from './questTiers';
import { useAutosave } from '../useAutosave';
import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { formatDate, parseDate } from '../../lib/dates';
import { editQuest, parseQuests, dueDate, earned, MYTHIC, penalty, progress, sphereColor, sphereXp, TIERS, type LogEntry, type Quest, type QuestChange, type QuestEntry } from '../../lib/quests';
import { VaultImage } from '../VaultImage';
import { SphereSymbol } from '../SphereSymbol';
import { CalendarGlyph } from '../calendar/CalendarGlyph';
import { spark } from './effects';
import { steps, timeChip } from './questTime';

// A quest's detail, after the vault's Obsidian quest modal (rpg-week.js, renderQuestModal): its art
// with the sphere and tier, the title, when it started and is due, what it has earned, its
// description, and its adventure log, where a chapter is added, rewritten or taken out.

interface Props {
  entry: QuestEntry;
  presets?: Record<Quest['tier'], number>;
  art?: string;
  today: Date;
  onToggle: (quest: Quest) => void;
  onProgress: (quest: Quest, value: number) => void;
  /** Settles with why the change wasn't written, if it wasn't. */
  onChange: (quest: Quest, change: QuestChange) => Promise<string | undefined>;
  onClose: () => void;
}

const SCOPES = { weekly: 'Weekly quest', monthly: 'Monthly quest', custom: 'Mythic quest' } as const;

/** `2026-08-16` as "Sunday, 16 Aug". */
const longDay = (iso: string) => {
  const date = parseDate(iso, 'YYYY-MM-DD');
  return date ? formatDate(date, 'dddd, D MMM') : iso;
};

/** ⌘ or Ctrl with Enter. */
const sends = (event: KeyboardEvent) => event.key === 'Enter' && (event.metaKey || event.ctrlKey);

export function QuestDetail({ entry, presets, art, today, onToggle, onProgress, onChange, onClose }: Props) {
  const { quest, period } = entry;
  const mythic = quest.scope === 'custom';
  const tier = TIERS[quest.tier];
  const frozen = quest.rewardRule !== undefined;
  const mainSphere = quest.spheres[0];
  const sphere = mainSphere?.displayName ?? mainSphere?.name;
  const tone = mainSphere?.color ?? (sphere ? sphereColor(sphere) : tier.color);
  const iso = formatDate(today, 'YYYY-MM-DD');
  const due = dueDate(quest, period);
  const lost = penalty(quest, iso, period);
  const when = timeChip(quest, due, iso);
  const share = progress(quest);
  const won = earned(quest);

  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState<{ entry: LogEntry; words: string }>();
  const [asking, setAsking] = useState<LogEntry>();
  const [deadline, setDeadline] = useState<string>();
  const [edit, setEdit] = useState<Extract<QuestChange, { kind: 'edit' }>>();
  const [deleting, setDeleting] = useState(false);
  const { schedule: scheduleQuest } = useAutosave();
  const { schedule: scheduleChapter } = useAutosave();
  const chapterBase = useRef(quest);
  const editBase = useRef<Quest>(quest);
  const deleteBase = useRef<Quest>(quest);
  const [discarding, setDiscarding] = useState(false);
  const requestClose = () => { if (busy) return; if (draft.trim() || problem && (edit || editing)) setDiscarding(true); else onClose(); };

  // A delete asks once; left alone, it stops asking.
  useEffect(() => {
    if (!asking) return;
    const timer = setTimeout(() => setAsking(undefined), 2400);
    return () => clearTimeout(timer);
  }, [asking]);

  // Escape puts away what is open in the dialog first, then the dialog.
  useEffect(() => {
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (busy) return;
      if (deleting) setDeleting(false);
      else if (draft.trim() || problem && (edit || editing)) setDiscarding(true);
      else if (deadline !== undefined) setDeadline(undefined);
      else onClose();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [editing, deadline, onClose, busy, deleting, edit, draft, problem]);

  const send = (change: QuestChange, after?: () => void, expected = quest) => {
    setBusy(true);
    void onChange(expected, change).catch((err: unknown) => err instanceof Error ? err.message : String(err)).then((why) => {
      setBusy(false);
      setProblem(why);
      if (!why) after?.();
    });
  };
  const addChapter = () => {
    if (!draft.trim() || busy) return;
    send({ kind: 'add-chapter', words: draft }, () => setDraft(''));
  };
  function updateQuest(next: Extract<QuestChange, { kind: 'edit' }>) {
    setEdit(next); setProblem(undefined);
    scheduleQuest(async () => {
      const base = editBase.current;
      try {
        const raw = editQuest(base.raw, { ...base, line: 0 }, next);
        const changed = parseQuests(base.path, raw)[0];
        if (!changed) throw new Error('The edited quest could not be read.');
        const why = await onChange(base, next);
        if (why) throw new Error(why);
        editBase.current = { ...changed, line: base.line, log: base.log };
        return undefined;
      } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); return base.path; }
    }, () => JSON.stringify(next, null, 2));
  }
  const beginChapter = (item: LogEntry) => { chapterBase.current = quest; setEditing({ entry: item, words: item.text }); };
  function updateChapter(item: LogEntry, words: string) {
    setEditing({ entry: item, words }); setProblem(undefined);
    scheduleChapter(async () => {
      const base = chapterBase.current;
      const entry = base.log.find(row => row.line === item.line);
      try {
        if (!entry) throw new Error('The chapter is missing.');
        const why = await onChange(base, { kind: 'edit-chapter', entry, words });
        if (why) throw new Error(why);
        chapterBase.current = { ...base, log: base.log.map(row => row === entry ? { ...row, text: words.trim() } : row) };
        return undefined;
      } catch (error) { setProblem(error instanceof Error ? error.message : String(error)); return base.path; }
    }, () => words);
  }
  const saveDeadline = (date?: string) => send({ kind: 'deadline', date }, () => setDeadline(undefined));
  const chapters = quest.log.filter((item) => item.xp === undefined).length;

  return createPortal(
    <div className="periodic-layer quest-dialog-backdrop" onMouseDown={(event) => event.target === event.currentTarget && requestClose()} data-testid="quest-detail">
      <div className={`quest-dialog${mythic ? ' is-mythic' : ''}${edit ? ' is-editing' : ''}`} role="dialog" aria-modal="true" aria-label={quest.title} style={{ '--tone': edit ? TIERS[edit.tier].color : tone, '--tier': mythic ? MYTHIC.color : tier.color } as CSSProperties}>
        <div className={art ? 'quest-dialog-art' : 'quest-dialog-art is-plain'}>
          {art && <><VaultImage path={art} alt="" thumbWidth={768} className="quest-art-image" /><span className="quest-veil" aria-hidden="true" /></>}
          {sphere && (
            <span className="quest-dialog-chip is-sphere">
              <SphereSymbol name={sphere} size={16} />
              <span>{sphere}</span>
            </span>
          )}
          <span className="quest-dialog-chip is-tier" title={mythic ? undefined : tierGuidance[quest.tier]}>{mythic ? `${MYTHIC.glyph} Mythic` : <><TierGem tier={quest.tier} /> {quest.tier}</>}</span>
          <button type="button" className="wizard-round is-small quest-dialog-close" onClick={requestClose} aria-label="Close" title="Close (Esc)" data-testid="quest-detail-close">
            <CalendarGlyph name="close" />
          </button>
          <span className="quest-dialog-scope">{SCOPES[quest.scope]}</span>
        </div>

        <div className="quest-dialog-body">
          <h2 className="quest-dialog-title" data-testid="quest-detail-title">
            {edit ? 'Edit quest' : quest.title}
          </h2>
          <div className="quest-manage" hidden={Boolean(edit)}><button type="button" className="quiet-chip" disabled={busy || Boolean(edit)} onClick={() => { setDeleting(false); editBase.current = quest; setEdit({ kind: 'edit', title: quest.title, description: quest.desc ?? '', xp: quest.xp, tier: quest.tier, target: quest.target }); }}>Edit quest</button><button type="button" className="quiet-chip" disabled={busy} onClick={() => { deleteBase.current = quest; setDeleting(true); }}>Delete quest</button></div>
          {discarding && <div className="quest-manage-confirm" role="alert"><p>Discard the unsaved changes?</p><button type="button" className="quiet-chip" onClick={() => setDiscarding(false)}>Keep editing</button><button type="button" className="primary-button" onClick={onClose}>Discard and close</button></div>}
          {deleting && <div className="quest-manage-confirm" role="alert"><h3>Delete this quest?</h3><p>Its adventure log will also be removed. The rest of the note stays as it is.</p><button type="button" className="quiet-chip" disabled={busy} onClick={() => setDeleting(false)}>Keep quest</button><button type="button" className="primary-button" disabled={busy} onClick={() => send({ kind: 'delete' }, onClose, deleteBase.current)}>Confirm deletion</button></div>}
          {edit && <form id="quest-edit-form" className="quest-edit-form" onSubmit={(event) => event.preventDefault()}>
            <label>Title<input autoFocus aria-label="Quest title" value={edit.title} onChange={(event) => updateQuest({ ...edit, title: event.target.value })} /></label>
            <label>Description<textarea aria-label="Quest description" value={edit.description} onChange={(event) => updateQuest({ ...edit, description: event.target.value })} /></label>
            <QuestTier tier={edit.tier} presets={presets} disabled={frozen}
              onPick={(tier, xp) => updateQuest({ ...edit, tier, xp })} />
            <div className="quest-edit-numbers">
              <label>XP reward<input aria-label="XP reward" type="number" min="0" step="1" disabled={frozen}
                value={Number.isFinite(edit.xp) ? edit.xp : ''} onChange={event => updateQuest({ ...edit, xp: event.target.valueAsNumber })} /></label>
              <label>Target · optional<input aria-label="Quest target" type="number" min={Math.max(1, quest.current ?? 0)}
                step="1" value={edit.target ?? ''} onChange={event => updateQuest({ ...edit, target: event.target.value === '' ? undefined : event.target.valueAsNumber })} /></label>
            </div>
            {frozen && <p className="faint">This quest has a fixed reward. Its tier and XP stay together.</p>}
          </form>}
          <div hidden={Boolean(edit)}>
          {quest.spheres.length > 1 && (
            <p className="quest-dialog-bonus">
              {quest.spheres.slice(1).map(({ name, weight, displayName, color }) => (
                <span key={name} className="chip" style={{ '--tone': color ?? sphereColor(name) } as CSSProperties} title={`+${sphereXp(quest.xp, weight)} XP once done`}>
                  {displayName ?? name} +{weight}%
                </span>
              ))}
            </p>
          )}

          <div className="quest-dialog-meta" data-testid="quest-detail-meta">
            {quest.start && <span>Started {formatDate(parseDate(quest.start, 'YYYY-MM-DD') ?? today, 'D MMM')}</span>}
            {deadline === undefined ? (
              <>
                {due && (
                  <span className={lost ? 'is-late' : undefined}>
                    {longDay(due)}
                    {quest.deadline ? '' : ' (end of its ' + (quest.scope === 'weekly' ? 'week' : 'month') + ')'}
                    {when ? ` · ${when}` : ''}
                  </span>
                )}
                {lost > 0 && <span className="is-late">−{lost} XP penalty</span>}
                <button type="button" className="quiet-chip" onClick={() => setDeadline(quest.deadline ?? due ?? iso)} data-testid="quest-deadline-edit">
                  {quest.deadline ? '✎ Edit deadline' : '+ Set deadline'}
                </button>
              </>
            ) : (
              <span className="quest-deadline-edit">
                <input
                  type="date"
                  value={deadline}
                  onChange={(event) => { setDeadline(event.target.value); if (event.target.value) saveDeadline(event.target.value); }}
                  onKeyDown={(event) => event.key === 'Enter' && deadline && saveDeadline(deadline)}
                  aria-label="Deadline"
                  data-testid="quest-deadline-field"
                />
                {problem && deadline && <button type="button" onClick={() => saveDeadline(deadline)}>Retry</button>}
                {quest.deadline && (
                  <button type="button" className="quiet-chip" disabled={busy} onClick={() => saveDeadline(undefined)} data-testid="quest-deadline-clear">
                    Clear
                  </button>
                )}
                <button type="button" className="quiet-chip" onClick={() => setDeadline(undefined)}>
                  Cancel
                </button>
              </span>
            )}
          </div>

          <div className="quest-dialog-grid">
            <div className="quest-earned card glass">
              <p className="tile-label">Earned</p>
              <p className="quest-earned-value" data-testid="quest-detail-earned">
                +{won}
                <span className="of"> XP</span>
              </p>
              <p className="faint">of {quest.xp} XP</p>
              {quest.target !== undefined && (
                <div className="quest-progress">
                  <span className="bar" aria-hidden="true">
                    <span style={{ width: `${share * 100}%`, background: tone }} />
                  </span>
                  <span className="quest-count">
                    {quest.current ?? 0} / {quest.target} ({Math.round(share * 100)}%)
                  </span>
                  {!quest.done && (
                    <span className="quest-steps">
                      <button type="button" className="step-button" onClick={() => onProgress(quest, (quest.current ?? 0) - 1)} aria-label="One less" disabled={!quest.current}>
                        −1
                      </button>
                      {steps(quest.target).map((step) => (
                        <button key={step} type="button" className="step-button" onClick={() => onProgress(quest, (quest.current ?? 0) + step)}>
                          +{step}
                        </button>
                      ))}
                    </span>
                  )}
                </div>
              )}
            </div>
            <div className="quest-about">
              <p className="tile-label">The quest</p>
              {quest.desc ? <p className="quest-about-text">“{quest.desc}”</p> : <p className="faint">No description in its note.</p>}
            </div>
          </div>

          <section className="quest-log-section">
            <div className="section-head">
              <h3 className="section-title">Adventure log</h3>
              <span className="section-note">{chapters === 1 ? '1 chapter' : `${chapters} chapters`}</span>
            </div>
            {quest.log.length ? (
              <ol className="quest-log" data-testid="quest-log">
                {quest.log.map((item) =>
                  item.xp !== undefined ? (
                    <li key={item.line} className="quest-log-entry is-stamp" data-testid="quest-stamp">
                      <span className="quest-log-dot" aria-hidden="true" />
                      <span className="quest-log-date">{item.date}</span>
                      <span className="quest-log-words">{item.text}</span>
                    </li>
                  ) : editing?.entry.line === item.line ? (
                    <li key={item.line} className="quest-log-entry is-editing">
                      <span className="quest-log-dot" aria-hidden="true" />
                      <span className="quest-log-date">{item.date}</span>
                      <div className="quest-log-editor">
                        <textarea
                          autoFocus
                          value={editing.words}
                          onChange={(event) => updateChapter(item, event.target.value)}
                          onKeyDown={(event) => {
                            if (!sends(event)) return;
                            event.preventDefault();
                            setEditing(undefined);
                          }}
                          aria-label="The chapter"
                          data-testid="chapter-edit-field"
                        />
                        <span className="quest-log-buttons">
                          <button type="button" className="quiet-chip" onClick={() => setEditing(undefined)}>
                            Done
                          </button>
                          {problem && <button type="button" onClick={() => updateChapter(editing.entry, editing.words)}>Retry</button>}
                        </span>
                      </div>
                    </li>
                  ) : (
                    <li key={item.line} className="quest-log-entry" data-testid="chapter" data-line={item.line}>
                      <span className="quest-log-dot" aria-hidden="true" />
                      <span className="quest-log-date">{item.date}</span>
                      <button type="button" className="quest-log-words" onClick={() => beginChapter(item)} title="Click to rewrite">
                        {item.text}
                      </button>
                      <span className="quest-log-actions">
                        <button type="button" className="quest-log-action" onClick={() => beginChapter(item)} aria-label="Rewrite this chapter" title="Rewrite" data-testid="chapter-edit">
                          ✎
                        </button>
                        <button
                          type="button"
                          className={asking?.line === item.line ? 'quest-log-action is-asking' : 'quest-log-action'}
                          disabled={busy}
                          onClick={() => (asking?.line === item.line ? send({ kind: 'delete-chapter', entry: item }, () => setAsking(undefined)) : setAsking(item))}
                          aria-label={asking?.line === item.line ? 'Delete it: click again' : 'Delete this chapter'}
                          title={asking?.line === item.line ? 'Click again to delete it' : 'Delete'}
                          data-testid="chapter-delete"
                        >
                          {asking?.line === item.line ? 'Delete?' : '×'}
                        </button>
                      </span>
                    </li>
                  ),
                )}
              </ol>
            ) : (
              <p className="faint">No chapters yet. Add the first one below.</p>
            )}
            <div className="quest-chapter-composer">
              <textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (!sends(event)) return;
                  event.preventDefault();
                  addChapter();
                }}
                placeholder="What did you do toward this quest? Add a chapter to the log…"
                aria-label="A new chapter"
                data-testid="chapter-field"
              />
              <span className="quest-log-buttons">
                <span className="faint">⌘ + Enter to add</span>
                <button type="button" className="primary-button" disabled={!draft.trim() || busy} onClick={addChapter} data-testid="chapter-add">
                  + Add chapter
                </button>
              </span>
            </div>
          </section>
          </div>
          {problem && (
            <p className="quest-dialog-problem" role="alert" data-testid="quest-detail-problem">
              {problem}
            </p>
          )}
        </div>

        <footer className="wizard-foot">
          {edit ? <><button type="button" className="primary-button" onClick={requestClose}>Done</button>{problem && <button type="button" onClick={() => updateQuest(edit)}>Retry</button>}</> : <>
          <span className="wizard-step">{quest.done ? (quest.doneOn ? `Done ${formatDate(parseDate(quest.doneOn, 'YYYY-MM-DD') ?? today, 'D MMM')}` : 'Done') : when ? `Open · ${when}` : 'Open'}</span>
          <button
            type="button"
            className="wizard-continue"
            onClick={(event) => {
              if (!quest.done) {
                const box = event.currentTarget.getBoundingClientRect();
                spark(box.left + box.width / 2, box.top + box.height / 2, tier.color);
              }
              onToggle(quest);
            }}
            data-testid="quest-detail-toggle"
          >
            {quest.done ? 'Reopen' : 'Mark complete'}
          </button>
          </>}
        </footer>
      </div>
    </div>,
    document.body,
  );
}
