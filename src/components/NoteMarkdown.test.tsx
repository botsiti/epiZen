import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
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
