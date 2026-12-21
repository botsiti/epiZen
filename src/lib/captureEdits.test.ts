import { describe, expect, it } from 'vitest';
import { deleteCaptureFromNote, editCaptureInNote, readCaptureFields, removeCaptureFromNote, restoreCaptureInNote, type CaptureRef } from './captureEdits';
import { parseCapturesSection } from './dailyActivity';

const LINK = '- 09:12 [Release notes](https://example.com/notes) #work [captured:: 2026-12-19T09:12:41+03:00] ^cap-aaaaaaaaaaaa';
const TEXT = '- 10:05 call the plumber about the sink #home [captured:: 2026-12-19T10:05:00+03:00] ^cap-bbbbbbbbbbbb';
const FILE = '- 11:30 [[_attachments/2026-12-19 scan.pdf|scan.pdf]] [captured:: 2026-12-19T11:30:00+03:00] ^cap-cccccccccccc';

const NOTE = [
  '---',
  'done: 40',
  '---',
  '',
  '## Saturday',
  '',
  '### Tasks',
  '- [ ] #daily/code — write the changelog [minutes::30]',
  '',
  '### Captures',
  '',
  LINK,
  '  worth a second read',
  TEXT,
  FILE,
  '  signed copy',
  '',
  '### stream of consciousness',
  'Quiet morning.',
  '',
].join('\n');

/** The ref the page holds for a capture, as the Activity projection builds it. */
function refOf(text: string, title: string): CaptureRef {
  const item = parseCapturesSection(text, 'Calendar/19.12.2026.md', [{ path: '_attachments/2026-12-19 scan.pdf', kind: 'attachment' }], 'UTC').items
    .find((entry) => entry.title === title);
  if (!item?.capture) throw new Error(`no capture titled ${title}`);
  return item.capture.ref;
}

const lines = (text: string) => text.split('\n');

describe('reading a capture for its editor', () => {
  it('reads a link capture: title, address, time and caption', () => {
    expect(readCaptureFields(LINK, ['  worth a second read'])).toEqual({
      kind: 'link', title: 'Release notes', titleEditable: true, url: 'https://example.com/notes', note: 'worth a second read', time: '09:12',
    });
  });

  it('reads words without their trailing tags, timestamp or block ID', () => {
    expect(readCaptureFields(TEXT, [])).toMatchObject({ kind: 'text', title: 'call the plumber about the sink', url: '', note: '', time: '10:05' });
  });

  it('reads a single attachment by its label, and a batch as not renamable', () => {
    expect(readCaptureFields(FILE, ['  signed copy'])).toMatchObject({ kind: 'files', title: 'scan.pdf', titleEditable: true, note: 'signed copy' });
    expect(readCaptureFields('- 08:00 [[a.png|a]] · [[b.png|b]] ^cap-dd', [])).toMatchObject({ kind: 'files', titleEditable: false });
  });

  it('hands the Activity row a ref that finds the capture again', () => {
    const item = parseCapturesSection(NOTE, 'd.md', [], 'UTC').items[0]!;
    expect(item.capture?.ref).toEqual({ line: 11, raw: `${LINK}\n  worth a second read`, blockId: 'cap-aaaaaaaaaaaa' });
    expect(item.capture?.fields).toMatchObject({ kind: 'link', title: 'Release notes' });
  });
});

describe('editing a capture in place', () => {
  it('rewrites only the link, leaving every other byte of the note alone', () => {
    const next = editCaptureInNote(NOTE, refOf(NOTE, 'Release notes'), { title: 'Release notes v2', url: 'https://example.org/v2' });
    const expected = lines(NOTE);
    expected[11] = '- 09:12 [Release notes v2](https://example.org/v2) #work [captured:: 2026-12-19T09:12:41+03:00] ^cap-aaaaaaaaaaaa';
    expect(next).toBe(expected.join('\n'));
  });

  it('moves the time and the timestamp together, keeping the day and offset', () => {
    const next = editCaptureInNote(NOTE, refOf(NOTE, 'call the plumber about the sink'), { time: '07:45' });
    expect(lines(next)[13]).toBe('- 07:45 call the plumber about the sink #home [captured:: 2026-12-19T07:45:00+03:00] ^cap-bbbbbbbbbbbb');
    expect(lines(next).filter((_, i) => i !== 13)).toEqual(lines(NOTE).filter((_, i) => i !== 13));
  });

  it('moves a Z timestamp by the minutes the shown time moved', () => {
    const text = '### Captures\n\n- 12:00 lunch idea [captured:: 2026-12-19T09:00:00Z] ^cap-z1\n';
    const next = editCaptureInNote(text, refOf(text, 'lunch idea'), { time: '12:30' });
    expect(next).toBe('### Captures\n\n- 12:30 lunch idea [captured:: 2026-12-19T09:30:00Z] ^cap-z1\n');
  });

  it('rewrites words and keeps their tags', () => {
    const next = editCaptureInNote(NOTE, refOf(NOTE, 'call the plumber about the sink'), { title: 'plumber booked for Monday' });
    expect(lines(next)[13]).toBe('- 10:05 plumber booked for Monday #home [captured:: 2026-12-19T10:05:00+03:00] ^cap-bbbbbbbbbbbb');
  });

  it('turns words into a titled link when an address is added, and back when it is cleared', () => {
    const linked = editCaptureInNote(NOTE, refOf(NOTE, 'call the plumber about the sink'), { url: 'https://example.com/plumber' });
    expect(lines(linked)[13]).toBe('- 10:05 [call the plumber about the sink](https://example.com/plumber) #home [captured:: 2026-12-19T10:05:00+03:00] ^cap-bbbbbbbbbbbb');
    const words = editCaptureInNote(NOTE, refOf(NOTE, 'Release notes'), { url: '' });
    expect(lines(words)[11]).toBe('- 09:12 Release notes #work [captured:: 2026-12-19T09:12:41+03:00] ^cap-aaaaaaaaaaaa');
  });

  it('replaces the caption lines, neutralizing list marks and fields, and can remove them', () => {
    const next = editCaptureInNote(NOTE, refOf(NOTE, 'Release notes'), { note: 'first line\n\n- not a task\n[minutes::5] stays text' });
    expect(lines(next).slice(11, 15)).toEqual([LINK, '  first line', '  \\- not a task', '  [minutes\\::5] stays text']);
    const bare = editCaptureInNote(NOTE, refOf(NOTE, 'Release notes'), { note: '' });
    expect(lines(bare).slice(11, 13)).toEqual([LINK, TEXT]);
  });

  it('renames a single attachment by its link label, never its file', () => {
    const next = editCaptureInNote(NOTE, refOf(NOTE, 'scan.pdf'), { title: 'Signed lease' });
    expect(lines(next)[14]).toBe('- 11:30 [[_attachments/2026-12-19 scan.pdf|Signed lease]] [captured:: 2026-12-19T11:30:00+03:00] ^cap-cccccccccccc');
  });

  it('keeps a title free of link syntax and words free of fields or block IDs', () => {
    const titled = editCaptureInNote(NOTE, refOf(NOTE, 'Release notes'), { title: 'a [b] | c' });
    expect(lines(titled)[11]).toContain('[a b c](https://example.com/notes)');
    const words = editCaptureInNote(NOTE, refOf(NOTE, 'call the plumber about the sink'), { title: 'x [captured:: now] ^evil' });
    expect(lines(words)[13]).toBe('- 10:05 x [captured\\:: now] \\^evil #home [captured:: 2026-12-19T10:05:00+03:00] ^cap-bbbbbbbbbbbb');
  });

  it('returns the note unchanged when nothing changed', () => {
    expect(editCaptureInNote(NOTE, refOf(NOTE, 'Release notes'), { title: 'Release notes', time: '09:12' })).toBe(NOTE);
  });

  it('refuses bad input without writing', () => {
    const ref = refOf(NOTE, 'Release notes');
    expect(() => editCaptureInNote(NOTE, ref, { url: 'javascript:alert(1)' })).toThrow(/http or https/);
    expect(() => editCaptureInNote(NOTE, ref, { url: 'https://user:pw@example.com' })).toThrow(/http or https/);
    expect(() => editCaptureInNote(NOTE, ref, { time: '25:00' })).toThrow(/HH:MM/);
    expect(() => editCaptureInNote(NOTE, ref, { time: '' })).toThrow(/keeps its time/);
    expect(() => editCaptureInNote(NOTE, refOf(NOTE, 'call the plumber about the sink'), { title: '' })).toThrow(/Delete it instead/);
  });

  it('refuses a capture that changed on disk since the page showed it', () => {
    const ref = refOf(NOTE, 'Release notes');
    const changed = NOTE.replace('worth a second read', 'edited elsewhere');
    expect(() => editCaptureInNote(changed, ref, { title: 'x' })).toThrow(/changed in the note/);
    expect(() => deleteCaptureFromNote(NOTE.replace(LINK, ''), ref)).toThrow(/changed in the note/);
  });

  it('finds a capture that moved down the note by its block ID', () => {
    const ref = refOf(NOTE, 'call the plumber about the sink');
    const moved = NOTE.replace('### Tasks\n', '### Tasks\n- [ ] #daily/code — another task\n');
    const next = editCaptureInNote(moved, ref, { title: 'plumber done' });
    expect(next).toContain('- 10:05 plumber done #home');
    expect(next.replace('plumber done', 'call the plumber about the sink')).toBe(moved);
  });

  it('keeps CRLF line endings and a BOM, and refuses mixed endings', () => {
    const crlf = `\uFEFF${NOTE.replace(/\n/g, '\r\n')}`;
    const next = editCaptureInNote(crlf, refOf(crlf, 'Release notes'), { title: 'Notes' });
    expect(next.startsWith('\uFEFF')).toBe(true);
    expect(next.replace(/\r\n/g, '')).not.toContain('\n');
    expect(next).toBe(crlf.replace('[Release notes]', '[Notes]'));
    expect(() => editCaptureInNote(`${NOTE}\r\nextra`, refOf(NOTE, 'Release notes'), { title: 'x' })).toThrow(/mixed line endings/);
  });
});

describe('deleting a capture', () => {
  it('takes out the bullet and its caption, leaving its neighbours byte for byte', () => {
    const next = deleteCaptureFromNote(NOTE, refOf(NOTE, 'Release notes'));
    expect(next).toBe(NOTE.replace(`${LINK}\n  worth a second read\n`, ''));
    const last = deleteCaptureFromNote(NOTE, refOf(NOTE, 'scan.pdf'));
    expect(last).toBe(NOTE.replace(`${FILE}\n  signed copy\n`, ''));
  });

  it('leaves one blank line where the only capture was, and keeps the heading', () => {
    const text = '### Captures\n\n- 09:00 only one [captured:: 2026-12-19T09:00:00+00:00] ^cap-one\n\n### stream of consciousness\n';
    expect(deleteCaptureFromNote(text, refOf(text, 'only one'))).toBe('### Captures\n\n### stream of consciousness\n');
  });

  it('never touches look-alike bullets outside Captures', () => {
    const text = `### Tasks\n${TEXT}\n\n### Captures\n\n${TEXT}\n`;
    const next = deleteCaptureFromNote(text, refOf(text, 'call the plumber about the sink'));
    expect(next).toBe(`### Tasks\n${TEXT}\n\n### Captures\n\n`);
  });
});

describe('restoreCaptureInNote (Undo)', () => {
  it('puts a deleted capture back byte for byte, with CRLF and BOM kept', () => {
    for (const text of [NOTE, `\uFEFF${NOTE.replace(/\n/g, '\r\n')}`]) {
      for (const title of ['Release notes', 'call the plumber about the sink', 'scan.pdf']) {
        const { text: after, removed } = removeCaptureFromNote(text, refOf(text, title));
        expect(after).toBe(deleteCaptureFromNote(text, refOf(text, title)));
        expect(restoreCaptureInNote(after, removed)).toBe(text);
      }
    }
  });

  it('brings back the blank line a lone capture took with it', () => {
    const text = `### Captures\n\n${TEXT}\n\n### stream of consciousness\nQuiet.\n`;
    const { text: after, removed } = removeCaptureFromNote(text, refOf(text, 'call the plumber about the sink'));
    expect(removed.joinedBlank).toBe(true);
    expect(after).toBe('### Captures\n\n### stream of consciousness\nQuiet.\n');
    expect(restoreCaptureInNote(after, removed)).toBe(text);
  });

  it('returns to its line after other edits, or after the last capture when that line moved', () => {
    const { text: after, removed } = removeCaptureFromNote(NOTE, refOf(NOTE, 'call the plumber about the sink'));
    // A line added above the captures shifts everything; the old line is now inside another capture.
    const shifted = after.replace('### Tasks\n', '### Tasks\n- [ ] a new task\n');
    const restored = restoreCaptureInNote(shifted, removed);
    expect(restored.split('\n').filter((line) => line === TEXT)).toHaveLength(1);
    expect(restored.replace(`${TEXT}\n`, '')).toBe(shifted);
    expect(parseCapturesSection(restored, 'day.md', [], 'UTC').items.map((item) => item.blockId)).toContain('cap-bbbbbbbbbbbb');
  });

  it('leaves a capture that is already back alone, and refuses a note without Captures', () => {
    const { text: after, removed } = removeCaptureFromNote(NOTE, refOf(NOTE, 'Release notes'));
    const back = restoreCaptureInNote(after, removed);
    expect(restoreCaptureInNote(back, removed)).toBe(back);
    expect(() => restoreCaptureInNote('# Just a note\n', removed)).toThrow(/Captures heading/);
  });

  it('preserves a blank line before a following heading when restoring at span.end', () => {
    const text = `### Captures\n\n${TEXT}\n### stream of consc\nQuiet.\n`;
    const { text: after, removed } = removeCaptureFromNote(text, refOf(text, 'call the plumber about the sink'));
    const restored = restoreCaptureInNote(after, removed);
    expect(restored).toBe(`### Captures\n\n${TEXT}\n\n### stream of consc\nQuiet.\n`);
  });
});
