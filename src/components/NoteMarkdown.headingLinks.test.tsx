import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../lib/api';
import { createHeadingIndex, extractHeadings } from '../lib/headingLinks';
import { Editor } from './Editor';
import { NoteMarkdown } from './NoteMarkdown';

const files: VaultFile[] = [
  { path: 'Philosophy/Meditations.md', kind: 'note' },
  { path: 'Programming/C# Notes.md', kind: 'note' },
  { path: 'Notes/Current.md', kind: 'note' },
];

describe('NoteMarkdown heading wikilinks', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders Note › Heading, aliases, same-note headings, and Title-wins # links', () => {
    const readHeadings = createHeadingIndex();
    const headings = readHeadings(new Map([
      ['Philosophy/Meditations.md', '## 🏛 On Anger!\n\nBody'],
      ['Programming/C# Notes.md', '## Generics'],
      ['Notes/Current.md', '# Intro\n## Local Section'],
    ]));
    const onOpenLink = vi.fn();

    render(
      <NoteMarkdown
        path="Notes/Current.md"
        body={[
          '[[Meditations#on anger]]',
          '[[Philosophy/Meditations#on anger|Stoic Anger]]',
          '[[#Local Section]]',
          '[[C# Notes]]',
          '[[Meditations#Unwritten Heading]]',
        ].join('\n\n')}
        files={files}
        headings={headings}
        onOpenLink={onOpenLink}
      />,
    );

    const resolved = screen.getByRole('link', { name: 'Meditations › on anger' });
    expect(resolved).toHaveClass('wikilink');
    expect(resolved).not.toHaveClass('is-missing-heading');

    const aliased = screen.getByRole('link', { name: 'Stoic Anger' });
    expect(aliased).toHaveClass('wikilink');

    const sameNote = screen.getByRole('link', { name: 'Local Section' });
    expect(sameNote).toHaveClass('wikilink');

    // Title-wins `#` rule: C# Notes.md stays "C# Notes", not "C › Notes"
    const hashTitle = screen.getByRole('link', { name: 'C# Notes' });
    expect(hashTitle).toHaveClass('wikilink');
    expect(hashTitle).not.toHaveClass('is-missing');

    // Missing heading renders dashed/muted indicator yet still opens the note on click
    const missingHeading = screen.getByRole('link', { name: 'Meditations › Unwritten Heading' });
    expect(missingHeading).toHaveClass('is-missing-heading');
    fireEvent.click(missingHeading);
    expect(onOpenLink).toHaveBeenCalledWith('Meditations#Unwritten Heading', 'Notes/Current.md', false);
  });

  it('scrolls smoothly to a matching heading using loose heading key matching', () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;

    render(
      <NoteMarkdown
        path="Philosophy/Meditations.md"
        body={'# Book I\n\n## 🏛 On Anger!\n\nStay steady.'}
        files={files}
        scrollToHeading={{ heading: 'on anger', token: 1 }}
        onOpenLink={vi.fn()}
      />,
    );

    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    expect(screen.getByRole('heading', { name: '🏛 On Anger!' })).toHaveClass('is-heading-target');
  });

  it('renders heading wikilinks and missing-heading class in Editor live preview', () => {
    const { container } = render(
      <Editor
        live
        initial={'First line\n\nSee [[Meditations#Missing]] and [[Meditations#On Anger]].'}
        lineSeparator={"\n"}
        resolvePreviewLink={(dest) => ({
          noteExists: true,
          target: 'Meditations',
          heading: dest.split('#')[1],
          missingHeading: dest.endsWith('Missing'),
        })}
      />,
    );

    const missing = container.querySelector('[data-wikilink="Meditations#Missing"]');
    const valid = container.querySelector('[data-wikilink="Meditations#On Anger"]');
    expect(missing).toHaveClass('cm-note-link-missing-heading');
    expect(valid).toHaveClass('cm-note-link');
    expect(valid).not.toHaveClass('cm-note-link-missing-heading');
    expect(valid?.querySelector('.cm-note-link-sep')?.textContent).toBe(' › ');
  });

  it('extracts headings consistently for Editor live preview & scroll helpers', () => {
    const headings = extractHeadings('# Top\n## 🏛 On Anger!');
    expect(headings).toHaveLength(2);
    expect(headings[1]?.key).toBe('on anger');
  });
});

vi.mock('../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/api')>();
  return {
    ...actual,
    readNote: vi.fn(() => Promise.resolve('# Intro\n## Draft Heading\n')),
    writeNote: vi.fn(() => Promise.resolve(undefined)),
  };
});

describe('NoteView settled heading-rename timing', () => {
  it('never fires onHeadingSettled during typing/autosave, and fires once when leaving/closing editor', async () => {
    vi.useFakeTimers();
    const { NoteView } = await import('./NoteView');
    const onHeadingSettled = vi.fn();
    const onEditingChange = vi.fn();
    const onSaved = vi.fn();

    const { rerender } = render(
      <NoteView
        path="Notes/Current.md"
        files={files}
        editing
        onEditingChange={onEditingChange}
        onRename={vi.fn()}
        onSaved={onSaved}
        onHeadingSettled={onHeadingSettled}
        onUnsaved={vi.fn()}
        onOpenLink={vi.fn()}
        onOpenNote={vi.fn()}
        onOpenPeriod={vi.fn()}
        onQuestToggle={vi.fn()}
        onQuestProgress={vi.fn()}
        onQuestChange={vi.fn()}
        onStartTimer={vi.fn()}
        onTaskChanged={vi.fn()}
        onDeleteDailyTask={vi.fn()}
        linkTargets={[]}
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });

    // Mid-session timer tick (autosave window) must never trigger settled heading rewrites
    await act(async () => {
      vi.advanceTimersByTime(1000);
      await Promise.resolve();
    });
    expect(onHeadingSettled).not.toHaveBeenCalled();

    // Clicking Done settles headings once
    const doneButton = screen.getByRole('button', { name: /read|done/i });
    await act(async () => {
      fireEvent.click(doneButton);
      await Promise.resolve();
    });

    expect(onHeadingSettled).toHaveBeenCalledTimes(1);
    expect(onHeadingSettled).toHaveBeenCalledWith(
      'Notes/Current.md',
      expect.arrayContaining([expect.objectContaining({ text: 'Draft Heading' })]),
      expect.arrayContaining([expect.objectContaining({ text: 'Draft Heading' })]),
    );

    rerender(
      <NoteView
        path="Notes/Current.md"
        files={files}
        editing={false}
        onEditingChange={onEditingChange}
        onRename={vi.fn()}
        onSaved={onSaved}
        onHeadingSettled={onHeadingSettled}
        onUnsaved={vi.fn()}
        onOpenLink={vi.fn()}
        onOpenNote={vi.fn()}
        onOpenPeriod={vi.fn()}
        onQuestToggle={vi.fn()}
        onQuestProgress={vi.fn()}
        onQuestChange={vi.fn()}
        onStartTimer={vi.fn()}
        onTaskChanged={vi.fn()}
        onDeleteDailyTask={vi.fn()}
        linkTargets={[]}
      />,
    );
    vi.useRealTimers();
  });
});

describe('NoteMarkdown GFM table-escaped wikilink aliases', () => {
  it('keeps table column count intact when rendering [[Note#Heading\\|Label]] inside a GFM table cell', () => {
    const md = '| Topic | Link |\n| --- | --- |\n| Focus | [[Meditations#Book I\\|Marcus]] |\n';
    const { container } = render(
      <NoteMarkdown
        path="Daily.md"
        body={md}
        files={[{ path: 'Meditations.md', kind: 'note' }]}
        headings={new Map([['Meditations.md', extractHeadings('# Book I\n')]])}
        onOpenLink={vi.fn()}
      />,
    );
    const cells = container.querySelectorAll('tbody td');
    expect(cells).toHaveLength(2);
    const link = cells[1]?.querySelector('a.wikilink');
    expect(link).not.toBeNull();
    expect(link?.textContent).toBe('Marcus');
    expect(link?.getAttribute('data-wikilink')).toBe('Meditations#Book I');
  });
});

describe('NoteMarkdown ^block-id rendering, validation, and jumps', () => {
  it('strips ^id from rendered headings/paragraphs, validates block links, and scrolls+highlights target block', () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const adhdBody = '#### ADHD refocused after trip ^head01\n\nFind keystone habits ^para02\n';
    const noteBody = 'See [[ADHD#^para02]] and [[ADHD#^missing99]] and [[ADHD^para02|Keystone]]\n';
    const files = [{ path: 'ADHD.md', kind: 'note' as const }, { path: 'Daily.md', kind: 'note' as const }];
    const texts = new Map([['ADHD.md', adhdBody], ['Daily.md', noteBody]]);

    const first = render(
      <NoteMarkdown path="Daily.md" body={noteBody} files={files} texts={texts} onOpenLink={vi.fn()} />,
    );
    const valid = first.container.querySelector('a[data-wikilink="ADHD#^para02"]');
    const missing = first.container.querySelector('a[data-wikilink="ADHD#^missing99"]');
    const aliased = first.container.querySelector('a[data-wikilink="ADHD^para02"]');
    expect(valid).not.toHaveClass('is-missing-heading');
    expect(missing).toHaveClass('is-missing-heading');
    expect(aliased?.textContent).toBe('Keystone');
    first.unmount();

    // Render target note with incoming block jump -> strips raw ^head01/^para02 and highlights target block!
    const target = render(
      <NoteMarkdown
        path="ADHD.md"
        body={adhdBody}
        files={files}
        texts={texts}
        scrollToHeading={{ blockId: 'para02', token: 42 }}
        onOpenLink={vi.fn()}
      />,
    );
    expect(target.getByRole('heading', { level: 4 }).textContent).toBe('ADHD refocused after trip');
    const targetPara = target.container.querySelector('[data-block-id="para02"]');
    expect(targetPara).not.toBeNull();
    expect(targetPara?.textContent?.trim()).toBe('Find keystone habits');
    expect(targetPara).toHaveClass('is-heading-target');
    expect(scrollIntoView).toHaveBeenCalled();
    target.unmount();
  });
});
