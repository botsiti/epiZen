import { CompletionContext, type CompletionResult } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { describe, expect, it } from 'vitest';
import { wikilinkSource } from './completion';
import { extractHeadings } from './headingLinks';

const source = wikilinkSource(() => [
  { label: 'Glasshouse Weather', detail: 'Rating/music' },
  { label: '25.10.2026', detail: 'today' },
]);

function complete(doc: string, pos = doc.length) {
  const state = EditorState.create({ doc });
  return source(new CompletionContext(state, pos, false)) as CompletionResult | null;
}

describe('wikilinkSource', () => {
  it('offers notes after [[ and closes the link', () => {
    const result = complete('**Listened:** [[Glass');
    expect(result?.from).toBe('**Listened:** [['.length);
    expect(result?.options.map((option) => option.label)).toEqual(['Glasshouse Weather', '25.10.2026']);
    expect(result?.options[0]?.apply).toBe('Glasshouse Weather]]');
  });

  it("doesn't add ]] when the link is closed already", () => {
    expect(complete('[[Glass]]', '[[Glass'.length)?.options[0]?.apply).toBe('Glasshouse Weather');
  });

  it('stays out of the way outside a link, and after its | alias or # heading', () => {
    expect(complete('plain text')).toBeNull();
    expect(complete('[[Glasshouse Weather|alb')).toBeNull();
    expect(complete('[[Glasshouse Weather#Tra')).toBeNull();
  });

  it('autocompletes headings after [[Note# and [[#, and falls back to # note titles when no note matches left of #', () => {
    const withHeadings = wikilinkSource(
      () => [
        { label: 'Meditations', detail: 'Philosophy' },
        { label: 'C# Notes', detail: 'Programming' },
      ],
      (noteQuery, doc) => {
        if (!noteQuery) return extractHeadings(doc);
        if (noteQuery === 'Meditations') return extractHeadings('# Book I\n## 🏛 On Anger!\n### Practice');
        if (noteQuery === 'C# Notes') return extractHeadings('## Generics');
        return [];
      },
    );
    const run = (doc: string, pos = doc.length) =>
      withHeadings(new CompletionContext(EditorState.create({ doc }), pos, false)) as CompletionResult | null;

    const noteHeading = run('See [[Meditations#On');
    expect(noteHeading?.from).toBe('See [[Meditations#'.length);
    expect(noteHeading?.options.map((o) => ({ label: o.label, detail: o.detail, apply: o.apply }))).toEqual([
      { label: 'Book I', detail: 'H1', apply: 'Book I]]' },
      { label: '🏛 On Anger!', detail: 'H2', apply: '🏛 On Anger!]]' },
      { label: 'Practice', detail: 'H3', apply: 'Practice]]' },
    ]);

    const sameNote = run('# Intro\n## Local Heading\nLink: [[#Loc');
    expect(sameNote?.from).toBe('# Intro\n## Local Heading\nLink: [[#'.length);
    expect(sameNote?.options.map((o) => o.label)).toEqual(['Intro', 'Local Heading']);

    // Already followed by | or ]] -> do not append extra ]]
    expect(run('[[Meditations#On|Anger]]', '[[Meditations#On'.length)?.options[1]?.apply).toBe('🏛 On Anger!');

    // Typing [[C# falls back to note targets because no note named "C" exists
    const hashTitle = run('[[C#');
    expect(hashTitle?.from).toBe('[['.length);
    expect(hashTitle?.options.map((o) => o.label)).toContain('C# Notes');

    // Typing [[C# Notes# completes headings of C# Notes
    const hashTitleHeading = run('[[C# Notes#Gen');
    expect(hashTitleHeading?.from).toBe('[[C# Notes#'.length);
    expect(hashTitleHeading?.options.map((o) => o.label)).toEqual(['Generics']);
  });

  it('invalidates note validFor on #, ^, and |, suppresses inside aliases, and keeps wiki mode with suffixes', () => {
    const withHeadings = wikilinkSource(
      () => [
        { label: 'ADHD', insert: 'ADHD', markdown: '[ADHD](ADHD.md)' },
      ],
      (noteQuery) => (noteQuery === 'ADHD' ? extractHeadings('#### ADHD refocused after trip\n') : []),
    );
    const run = (doc: string, pos = doc.length) =>
      withHeadings(new CompletionContext(EditorState.create({ doc }), pos, false)) as CompletionResult | null;

    const noteRes = run('[[ADHD');
    expect(noteRes).not.toBeNull();
    const validFor = noteRes!.validFor as RegExp;
    expect(validFor.test('ADHD')).toBe(true);
    expect(validFor.test('ADHD#')).toBe(false);
    expect(validFor.test('ADHD^')).toBe(false);
    expect(validFor.test('ADHD|')).toBe(false);

    const headRes = run('[[ADHD#');
    expect(headRes?.options[0]).toMatchObject({ label: 'ADHD refocused after trip', detail: 'H4' });
    const headValid = headRes!.validFor as RegExp;
    expect(headValid.test('refocused')).toBe(true);
    expect(headValid.test('^abc')).toBe(false);
    expect(headValid.test('refocused|Alias')).toBe(false);

    expect(run('[[ADHD|Alias')).toBeNull();
    expect(run('[[ADHD\\|TableAlias')).toBeNull();
    expect(run('[[ADHD^')).toBeNull();
    expect(run('[[ADHD#^')).toBeNull();

    const withAliasSuffix = run('[[ADH|Custom]]', '[[ADH'.length);
    expect(withAliasSuffix?.options[0]?.apply).toBe('ADHD');
  });
});
