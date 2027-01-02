import { useEffect, useRef, useState } from 'react';
import { assistantConnection, assistantRespond, projectDocument } from '../../lib/api';
import type { Project, ProjectDocument, ProjectItem } from '../../lib/projects';
import { projectAnswer, projectBrief, projectRequest, type ProjectAnswer, type ProjectAssistant, type QuestionSource } from '../../lib/assistant/projectQuestion';
import type { Mutate } from './ProjectSheets';
import { Sheet } from './ProjectUI';
import { Symbol } from './Symbol';
import { DocumentPreview } from './DocumentPreview';

export function ReadDocument({ root, project, owner, item, close, save, busy, error, reveal, ask, copy, task }: {
  root: string; project?: Project; owner: string; item: ProjectItem; close: () => void; busy: boolean;
  error?: string; save: Mutate; reveal: () => void; ask: () => void; copy: () => void; task?: (title: string) => void;
}) {
  const [doc, setDoc] = useState<ProjectDocument>();
  const [problem, fail] = useState('');
  const [retry, tryAgain] = useState(0);
  useEffect(() => {
    let active = true;
    void projectDocument(root, owner, item.id).then(result => { if (active) setDoc(result); })
      .catch((reason: unknown) => { if (active) fail(String(reason)); });
    return () => { active = false; };
  }, [root, owner, item.id, retry]);
  const grant = project?.documents[item.id];
  const shared = !!grant && doc?.fingerprint === grant;
  const bundle = item.kind === 'skill' || item.kind === 'plugin';
  return <Sheet title={item.name} wide onClose={close} busy={busy} error={error}
    footer={<>
      <button type="button" className="biz-btn" onClick={reveal}><Symbol name="reveal"/>Finder</button>
      {bundle && <button type="button" className="biz-btn" disabled={busy} onClick={copy}><Symbol name="copy"/>Copy to…</button>}
      {project && doc && <button type="button" className="biz-btn" disabled={busy} onClick={ask}>Ask…</button>}
      <button type="button" className="biz-btn is-primary" onClick={close} disabled={busy}>Done</button>
    </>}>
    <p className="biz-path">{project?.sources.find(s => s.id === item.source && s.folder)?.name ?? project?.details.name ?? 'Global'} / {item.relative}</p>
    {problem ? <p role="alert">{problem} <button type="button" className="biz-btn" onClick={() => { fail(''); tryAgain(n => n + 1); }}>Retry</button></p> :
      !doc ? <p role="status">Opening document…</p> :
      <>
        {project?.shared && <div className="biz-sharing">
          <span>{shared ? 'The connector can read this version.' : grant ? 'This version has changed. Connector access is paused.' : 'Private. Review the text before sharing this version with connected agents.'}</span>
          <button type="button" className="biz-btn" disabled={busy} onClick={() => void save({
            type: 'document', project: project.id, item: item.id, fingerprint: shared ? undefined : doc.fingerprint,
          }, shared ? 'Document access removed.' : 'This document version is shared.')}>
            {shared ? 'Stop sharing' : 'Share this version'}
          </button>
        </div>}
        <DocumentPreview text={doc.text} onTask={busy ? undefined : task}/>
      </>}
  </Sheet>;
}

interface AskProps {
  root: string;
  project: Project;
  items: ProjectItem[];
  initial?: ProjectItem;
  assistant: ProjectAssistant;
  close: () => void;
  configure: () => void;
}

export function AskProject({ root, project, items, initial, assistant, close, configure }: AskProps) {
  const [question, setQuestion] = useState('');
  const [selected, setSelected] = useState<string[]>(initial ? [initial.id] : []);
  const [preview, setPreview] = useState<QuestionSource[]>();
  const [answer, setAnswer] = useState<ProjectAnswer>();
  const [error, fail] = useState('');
  const [busy, setBusy] = useState(false);
  const cancel = useRef<AbortController | null>(null);
  useEffect(() => () => cancel.current?.abort(), []);
  const candidates = items.filter(item => item.preview);
  const provider = assistant.provider === 'openai' ? 'OpenAI API' : 'Codex';
  const ask = async () => {
    if (busy || !question.trim()) return;
    const controller = new AbortController();
    cancel.current = controller;
    setBusy(true);
    fail('');
    try {
      if (!preview) {
        const picked = candidates.filter(item => selected.includes(item.id));
        const sources = [projectBrief(project.details), ...await Promise.all(picked.map(async item => {
          const doc = await projectDocument(root, project.id, item.id);
          return { title: item.relative, text: doc.text };
        }))];
        controller.signal.throwIfAborted();
        projectRequest(assistant, question, sources);
        setPreview(sources);
      } else {
        const connection = await assistantConnection(assistant.provider);
        controller.signal.throwIfAborted();
        if (!connection.configured) throw new Error('Connect ' + provider + ' in Settings → Synthesis to ask a question.');
        const response = await assistantRespond(projectRequest(assistant, question, preview), controller.signal);
        controller.signal.throwIfAborted();
        setAnswer(projectAnswer(response, preview));
      }
    } catch (reason) { if (!controller.signal.aborted) fail(reason instanceof Error ? reason.message : String(reason)); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  };
  if (!assistant.enabled) return <Sheet title="Ask about this project" onClose={close} footer={<>
    <button type="button" className="biz-btn" onClick={close}>Cancel</button>
    <button type="button" className="biz-btn is-primary" onClick={configure}>Open settings</button></>}>
    <p>Enable an assistant in Settings → Synthesis. You’ll choose which sources to include and review each question before sending.</p>
  </Sheet>;
  return <Sheet title={answer ? 'Project answer' : preview ? 'Review question' : 'Ask about this project'} wide onClose={close} error={error}
    footer={<>
      {!answer && !busy && <button type="button" className="biz-link" onClick={configure}>AI settings</button>}
      {preview && !answer && !busy && <button type="button" className="biz-btn" onClick={() => { setPreview(undefined); fail(''); }}>Back</button>}
      <button type="button" className="biz-btn" onClick={close}>{answer ? 'Done' : 'Cancel'}</button>
      {answer ? <button type="button" className="biz-btn is-primary" onClick={() => { setAnswer(undefined); setPreview(undefined); setQuestion(''); }}>New question</button> :
        <button type="button" className="biz-btn is-primary" onClick={() => void ask()} disabled={!question.trim() || busy}>
          {busy ? preview ? 'Asking…' : 'Reading…' : preview ? 'Send to ' + provider : 'Review question'}
        </button>}
    </>}>
    {preview ? <>
      <p className="biz-question">{question}</p>
      {answer ? <>
        <p className="biz-answer" data-testid="project-answer">{answer.answer}</p>
        <p className="biz-caption">{answer.sources.length ? 'Cited by ' + provider + ' · ' + answer.sources.join(' · ') : 'No sources cited'}</p>
      </> : <p>{provider} · {assistant.model}. Sending includes the question and the text below. {assistant.provider === 'openai' && 'API usage is billed separately.'}</p>}
      {preview.map(({ title, text }, index) => <details className="biz-reference" key={index} open={index === 0 && !answer}>
        <summary>{title} · {text.length.toLocaleString()} characters</summary><pre className="biz-preview">{text}</pre>
      </details>)}
    </> : <>
      <div className="biz-fields"><label>Question<textarea data-initial-focus="" placeholder="What should I work on next?" rows={3} value={question} maxLength={2000}
        onChange={e => setQuestion(e.target.value)} disabled={busy}/></label></div>
      <h3>Include in this question</h3>
      <p className="biz-caption">The brief for {project.details.name} and up to five documents. These choices don’t grant ongoing access to the connector.</p>
      <div className="biz-ask-sources">{candidates.map(item => <label className="biz-check" key={item.id}>
        <input type="checkbox" checked={selected.includes(item.id)} disabled={busy || (selected.length >= 5 && !selected.includes(item.id))}
          onChange={e => setSelected(e.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id))}/>
        <span>{item.relative}</span>
      </label>)}</div>
    </>}
  </Sheet>;
}
