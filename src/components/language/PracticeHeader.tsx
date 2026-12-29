import { useMemo, useState, type JSX } from 'react';
import { formatDate, parseDate } from '../../lib/dates';
import type { DailyCurriculumPlan, LanguageProfile, LanguageSettings } from '../../lib/language';
import type { RecallPattern } from '../../lib/language/recall';
import { Bar } from '../periodic/parts';

interface Props {
  profile: LanguageProfile;
  settings: LanguageSettings;
  curriculum?: DailyCurriculumPlan;
  patterns: RecallPattern[];
  showStudyNotes: boolean;
  canReview: boolean;
  hasGuide: boolean;
  busy: boolean;
  onStart: (button: HTMLElement) => void;
  onCheckIn: () => void;
  onProfile: () => void;
  onGuide: () => void;
  onOpenNote: (path: string) => void;
}

export function PracticeHeader({
  profile, settings, curriculum, patterns, showStudyNotes, canReview, hasGuide, busy,
  onStart, onCheckIn, onProfile, onGuide, onOpenNote,
}: Props): JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const count = patterns.length;
  const due = patterns.filter((pattern) => pattern.due).length;
  const nextDay = useMemo(() => {
    if (!canReview || due > 0) return undefined;
    let next: string | undefined;
    for (const { nextDue } of profile.ledger) {
      if (nextDue > (curriculum?.date ?? '') && (!next || nextDue < next)) next = nextDue;
    }
    return next && parseDate(next, 'YYYY-MM-DD');
  }, [canReview, due, profile.ledger, curriculum?.date]);
  const completed = curriculum?.completedToday.length ?? 0;
  const minutes = curriculum?.minutesCompletedToday ?? 0;
  const skills = [
    ['Grammar', profile.grammar],
    ['Vocabulary', profile.vocabulary],
    ['Reading', profile.reading],
    ['Writing', profile.writing],
    ['Speaking', profile.speaking],
  ] as const;

  return (
    <section className="lang-practice-header" data-testid="language-skill-strip" aria-label="English practice">
      <div className="lang-practice-line">
        <h2>English <span>{profile.overall.level}</span></h2>
        <span className="lang-practice-today count">
          <Bar share={Math.min(1, completed / Math.max(1, settings.dailyExercisesGoal))} />
          {completed} / {settings.dailyExercisesGoal} {settings.dailyExercisesGoal === 1 ? 'lesson' : 'lessons'}
          {minutes > 0 && ' · ' + minutes + 'm recorded'}
        </span>
      </div>
      <div className="lang-practice-tools">
        <button type="button" className="lang-inline-link" onClick={onProfile} data-testid="open-profile-link">Profile</button>
        <button type="button" className="lang-inline-link" disabled={busy} onClick={onCheckIn} data-testid="retake-checkin-button">Check in</button>
        <button type="button" className="lang-inline-link" disabled={busy} onClick={onGuide}
          data-testid={hasGuide ? undefined : 'create-curriculum-guide'}>{hasGuide ? 'Guide' : 'Create guide'}</button>
        <button type="button" className="lang-inline-link lang-practice-details" aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}>Skill estimates</button>
      </div>
      {expanded && (
          <div className="lang-practice-breakdown">
            <div className="lang-mini-skills">
              {skills.map(([label, score]) => (
                <div key={label} className="lang-mini-skill-row">
                  <span className="lang-mini-skill-name">{label}</span>
                  <span className="lang-mini-skill-band">{score.level}</span>
                  <Bar share={score.index / 100} />
                  <span className="lang-mini-skill-val count">{score.index}</span>
                </div>
              ))}
            </div>
            <div>
              <p>These are practice estimates. Your starting level and reviewed lessons guide the next exercises.</p>
              {canReview && <p>{curriculum?.dueEntries.length ?? 0} due in your profile. Each round covers up to three patterns.</p>}
              {canReview && showStudyNotes && curriculum && curriculum.dueStudyNotes.length > 0 && (
                <div className="lang-due-chips">
                  {curriculum.dueStudyNotes.slice(0, 3).map((note) => (
                    <button key={note.path} type="button" className="lang-inline-link" onClick={() => onOpenNote(note.path)}
                      data-testid="due-study-note-link">{note.title}</button>
                  ))}
                </div>
              )}
            </div>
          </div>
      )}
      {canReview && count > 0 && (
        <div className="lang-practice-cta">
          <div>
            <h3>{due > 0
              ? 'Revisit ' + due + (due === 1 ? ' pattern' : ' patterns')
              : nextDay ? 'Next review on ' + formatDate(nextDay, 'D MMM') : 'Practice from memory'}</h3>
            <p>{due > 0
              ? 'Recall each phrase, then write or say something new with it.'
              : nextDay ? 'Practice early without changing your review dates.'
                : 'Try a short round at ' + profile.overall.level + ' before starting your lesson.'}</p>
          </div>
          <button type="button" className={due ? 'primary-button' : 'nav-chip'} disabled={busy}
            onClick={(event) => onStart(event.currentTarget)} data-testid="start-recall">
            {due ? 'Start review' : 'Practice now'}
          </button>
        </div>
      )}
    </section>
  );
}
