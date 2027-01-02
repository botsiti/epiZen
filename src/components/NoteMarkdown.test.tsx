import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { extractHeadings } from '../lib/headingLinks';
import { NoteMarkdown } from './NoteMarkdown';

const props = { path: 'note.md', files: [], onOpenLink: vi.fn() };

describe('note highlights', () => {
  it('renders Obsidian highlights and colored text with nested Markdown', () => {
    const { container } = render(<NoteMarkdown {...props} body={'==sage **strong**== and <mark style="background: #FFF3A3A6;">gold *words*</mark> and <font color="#00b050">green</font>'} />);
    const marks = container.querySelectorAll('mark');
    expect(marks).toHaveLength(2);
    expect(marks[0]).toHaveTextContent('sage strong');
    expect(marks[0]?.querySelector('strong')).toHaveTextContent('strong');
    expect(marks[1]).toHaveTextContent('gold words');
    expect(marks[1]?.querySelector('em')).toHaveTextContent('words');
    expect(marks[1]).toHaveStyle({ backgroundColor: '#FFF3A3A6' });
    expect(screen.getByText('green')).toHaveStyle({ color: '#00b050' });
    expect(screen.getByText('green').tagName).toBe('SPAN');
  });

  it('renders the study legend in its original colours without displaying its markup', () => {
    const body = [
      '<span style="background:#fff88f">Новая подтема или пункт</span>',
      '<span style="background:#affad1">Пункты внутри подтемы</span>',
      '<span style="background:#b1ffff">Знать наизусть</span> — ф<sup></sup>акт',
      '<font color="#00b050">Новый термин темы</font> — <font color="#0070c0">Уже</font>',
      '<font color="#5f497a">Воздействие</font>  ',
      '<font color="#ff0000">Негативное воздействие</font>',
      '<u>Подчеркивание</u> и **Жирный** x<sup>2</sup>',
    ].join('\n');
    const { container } = render(<NoteMarkdown {...props} body={body} />);
    ['#fff88f', '#affad1', '#b1ffff'].forEach((color, index) => {
      expect(container.querySelectorAll('mark')[index]).toHaveStyle({ backgroundColor: color, color: '#171a1d' });
    });
    ['#00b050', '#0070c0', '#5f497a', '#ff0000'].forEach((color, index) => {
      expect(container.querySelectorAll('.note-colored-text')[index]).toHaveStyle({ color });
    });
    expect(container.querySelector('u')).toHaveTextContent('Подчеркивание');
    expect(container.querySelector('strong')).toHaveTextContent('Жирный');
    expect(container.querySelectorAll('sup')[1]).toHaveTextContent('2');
    expect(container).toHaveTextContent('факт');
    expect(container.textContent).not.toMatch(/[<>]/);
    expect(container.querySelectorAll('br')).toHaveLength(6);
  });

  it('allows nested formatting but keeps unsupported attributes, styles and code literal', () => {
    const body = '<span style="background-color:#abc"><span style="color:#123"><u>**term**</u></span></span> '
      + '<span style="background:#abc; display:none">visible</span> <u title="example">literal</u> `<sup>2</sup>`';
    const { container } = render(<NoteMarkdown {...props} body={body} />);
    expect(container.querySelector('mark span u strong')).toHaveTextContent('term');
    expect(container.querySelector('mark span')).toHaveStyle({ color: '#123' });
    expect(container.textContent).toContain('<span style="background:#abc; display:none">visible</span>');
    expect(container.textContent).toContain('<u title="example">literal</u>');
    expect(container.querySelector('code')).toHaveTextContent('<sup>2</sup>');
  });

  it('leaves code, escaped delimiters, incomplete and unsafe HTML as text', () => {
    const body = '`==code==` and \\==literal== and <mark style="background: url(evil)">unsafe</mark>\n\n<mark style="background: #fff;">unfinished';
    const { container } = render(<NoteMarkdown {...props} body={body} />);
    expect(container.querySelector('code')).toHaveTextContent('==code==');
    expect(container.querySelector('mark')).toBeNull();
    expect(container).toHaveTextContent('==literal==');
    expect(container).toHaveTextContent('<mark style="background: url(evil)">unsafe</mark>');
    expect(container).toHaveTextContent('<mark style="background: #fff;">unfinished');
  });

  it('updates the rendered highlight as text changes', () => {
    const { container, rerender } = render(<NoteMarkdown {...props} body="==in progress" />);
    expect(container.querySelector('mark')).toBeNull();
    rerender(<NoteMarkdown {...props} body="==in progress== and <mark>also highlighted</mark>" />);
    expect(container.querySelector('mark')).toHaveTextContent('in progress');
    expect(container.querySelectorAll('mark')[1]).toHaveTextContent('also highlighted');
  });
});

describe('section-chunked progressive NoteMarkdown for long notes', () => {
  function buildLongNote(sections = 200): string {
    const parts: string[] = [];
    for (let s = 0; s < sections; s += 1) {
      parts.push(`## Section ${s}`);
      parts.push(`Paragraph ${s} with [[Target Note]] and **bold** plus ==highlight==.`);
      parts.push('```ts\n// # Not a heading inside fence\nconst value = ' + s + ';\n```');
      for (let p = 0; p < 44; p += 1) {
        parts.push(`Line ${p} in section ${s}: steady prose with [ref link][shared-ref].`);
      }
      if (s === sections - 1) {
        parts.push('Final anchored insight ^lateblk01');
      }
      parts.push('');
    }
    parts.push('[shared-ref]: https://example.com/shared');
    return parts.join('\n');
  }

  it('never splits fenced code blocks and keeps short notes single-pass', () => {
    const shortView = render(<NoteMarkdown {...props} body={'# Short\n\nJust a few lines.\n'} />);
    expect(shortView.container.querySelectorAll('.note-md-chunk')).toHaveLength(0);
    shortView.unmount();

    // Long note with a multi-hundred-line fenced code block containing heading-like lines stays intact.
    const fencedLines = ['# Opening', '', '```ts'];
    for (let i = 0; i < 300; i += 1) fencedLines.push(`// # Fake heading ${i}\nconst n${i} = ${i};`);
    fencedLines.push('```', '', '## After Fence', 'After fence prose.');
    const longFenceView = render(<NoteMarkdown {...props} body={fencedLines.join('\n')} />);
    expect(longFenceView.container.querySelectorAll('.note-md-chunk').length).toBeGreaterThanOrEqual(2);
    expect(longFenceView.container.querySelectorAll('pre code')).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: /Fake heading/i })).toBeNull();
    longFenceView.unmount();
  });

  it('targets the exact duplicate outline heading by source line before other chunks load', () => {
    const header = '---\r\ntitle: Index\r\n---\r\n';
    const body = '## **Review**\r\n' + 'Prose.\r\n\r\n'.repeat(300) + '## **Review** ^latest';
    const [first, last] = extractHeadings(header + body);
    const { container } = render(
      <NoteMarkdown {...props} body={body} firstLine={4} scrollToHeading={{ heading: last!.text, line: last!.line, token: 1 }} />,
    );
    expect(container.querySelector('.note-md-chunk.is-pending')).toBeInTheDocument();
    const [early, late] = screen.getAllByRole('heading', { name: 'Review' });
    expect(early).toHaveAttribute('data-outline-line', String(first!.line));
    expect(early).not.toHaveClass('is-heading-target');
    expect(late).toHaveAttribute('data-outline-line', String(last!.line));
    expect(late).toHaveAttribute('data-block-id', 'latest');
    expect(late).toHaveClass('is-heading-target');
  });

  it('renders a 10,000-line note first paint in < 50ms and resolves late heading/block jumps immediately', async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const body10k = buildLongNote(200);
    expect(body10k.split('\n').length).toBeGreaterThanOrEqual(10_000);

    // Warm up remark/react-markdown once on a small chunk.
    const warm = render(<NoteMarkdown {...props} body="## Warm\n\n[[Target Note]]" />);
    warm.unmount();

    // Measure pure 10,000-line first paint (best of 2 to avoid parallel-worker GC jitter).
    let firstPaintMs = Number.POSITIVE_INFINITY;
    for (let run = 0; run < 2; run += 1) {
      const t0 = performance.now();
      const view = render(
        <NoteMarkdown
          {...props}
          files={[{ path: 'Target Note.md', kind: 'note' }]}
          body={body10k}
        />,
      );
      firstPaintMs = Math.min(firstPaintMs, performance.now() - t0);
      expect(view.container.querySelectorAll('.note-md-chunk').length).toBeGreaterThan(2);
      expect(screen.getByRole('heading', { name: 'Section 0' })).toBeInTheDocument();
      // Reference-style link defined at EOF still resolves inside Section 0!
      expect(view.container.querySelector('a[href="https://example.com/shared"]')).not.toBeNull();
      view.unmount();
    }
    expect(firstPaintMs).toBeLessThan(process.env.CI ? 150 : 50);

    // Late heading jump target in the last section renders and scrolls immediately on first paint!
    const jumpView = render(
      <NoteMarkdown
        {...props}
        files={[{ path: 'Target Note.md', kind: 'note' }]}
        body={body10k}
        scrollToHeading={{ heading: 'Section 199', token: 7 }}
      />,
    );
    const targetHeading = screen.getByRole('heading', { name: 'Section 199' });
    expect(targetHeading).toHaveClass('is-heading-target');
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    jumpView.unmount();

    // Late block-id jump in a 10,000-line note also scrolls & highlights on first paint!
    scrollIntoView.mockClear();
    const blockJump = render(
      <NoteMarkdown
        {...props}
        body={body10k}
        scrollToHeading={{ blockId: 'lateblk01', token: 9 }}
      />,
    );
    const blockEl = blockJump.container.querySelector('[data-block-id="lateblk01"]');
    expect(blockEl).not.toBeNull();
    expect(blockEl).toHaveClass('is-heading-target');
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    blockJump.unmount();
  });
});
