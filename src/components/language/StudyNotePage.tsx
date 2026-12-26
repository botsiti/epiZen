import { useMemo, type JSX } from 'react';
import type { VaultFile } from '../../lib/api';
import { noteFolder } from '../../lib/links';
import { parseStudyNoteDocument } from '../../lib/language';
import { NoteViewToggle } from '../editor/NoteViewToggle';
import { SynthesisTrigger } from '../editor/SynthesisIcon';
import { NoteTitle } from '../workspace/NoteTitle';
import { StudyNoteCardBody } from './StudyNoteCardBody';

export { StudyNoteCardBody, type StudyNoteCardBodyProps } from './StudyNoteCardBody';

export interface StudyNotePageProps {
  path: string;
  text: string;
  files: VaultFile[];
  onOpenLink: (target: string, fromPath: string, newTab?: boolean) => void;
  onEdit: () => void;
  onOpenSynthesis?: () => void;
  synthesisActive?: boolean;
  onRename?: () => void;
}

/**
 * Full-page visual renderer for `type: language-study-note` Markdown files inside Epizen.
 * Underlying note remains 100% ordinary Obsidian Markdown; `NoteViewToggle` (⌘E) switches
 * straight to raw Live Preview / Source editing.
 */
export function StudyNotePage({
  path,
  text,
  files,
  onOpenLink,
  onEdit,
  onOpenSynthesis,
  synthesisActive,
  onRename,
}: StudyNotePageProps): JSX.Element | null {
  const doc = useMemo(() => parseStudyNoteDocument(text, path), [text, path]);
  if (!doc) return null;

  const folder = noteFolder(path);

  return (
    <article
      className="sn-page"
      data-testid="study-note-page"
      data-path={path}
    >
      <header className="sn-header">
        <div className="sn-header-top">
          <div className="sn-meta-row">
            {folder && <span className="kicker">{folder}</span>}
            <span className="sn-pill">{doc.category}</span>
            <span className="sn-pill is-band">{doc.cefr}</span>
            {doc.lastReviewed && (
              <span className="sn-date faint">Updated {doc.lastReviewed}</span>
            )}
          </div>
          <div className="sn-header-actions">
            {onOpenSynthesis && <SynthesisTrigger onClick={onOpenSynthesis} active={synthesisActive} />}
            <NoteViewToggle editing={false} onClick={onEdit} />
          </div>
        </div>

        <div className="sn-title-row">
          <NoteTitle title={doc.title} onRename={onRename} />
        </div>

        {doc.aliases.length > 0 && (
          <p className="sn-aliases faint">Also called: {doc.aliases.join(' · ')}</p>
        )}
      </header>

      <StudyNoteCardBody doc={doc} files={files} onOpenLink={onOpenLink} />
    </article>
  );
}
