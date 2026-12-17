import { describe, expect, it } from 'vitest';
import { parseDay } from './day';
import { addBlock, addSubtask, addTaskWithBlock, addTaskWithFocusId, deleteBlock, deleteSubtask, deleteTask, editBlock, editSubtask, editTask, findTask, newTaskLabel, nextFocusId, setMinutes, withFocusId, type LineRef } from './timeblocks';
import { addTask } from './edits';
import { toggleTask } from './dashboard';

// A day as Senioro writes it (the brief's example), with a task the old way and an empty one.
const DAY = `---
mood: 4
---

### Tasks
- [x] #daily/kaizen — planning [minutes::13] <!-- focus-id: 20261027-01 -->
    - 10:56–11:09
- [ ] #daily/code — project skills [minutes::100] <!-- focus-id: 20261027-02 -->
    - 16:02–17:42
- [ ] #daily/sport — gym [minutes::40]
- [ ] #daily/book — read

**Gratitude practice:** tea
`;

const lines = (text: string) => text.split('\n');
const ref = (text: string, line: number): LineRef => ({ line, text: (lines(text)[line] ?? '').replace(/\r$/, '') });
/** Lines of `after` that aren't in `before` at the same place, once inserted lines are taken out. */
const changed = (before: string, after: string) => {
  const a = lines(before);
  const b = lines(after);
  return b.flatMap((line, i) => (line === a[i] ? [] : [[i, line] as const]));
};
const min = (h: number, m: number) => h * 60 + m;

describe('addBlock', () => {
  it('adds the block after the task’s blocks and adds its minutes, keeping the focus-id', () => {
    const after = addBlock(DAY, ref(DAY, 7), min(18, 0), min(18, 25));
    const out = lines(after);
    expect(out[7]).toBe('- [ ] #daily/code — project skills [minutes::125] <!-- focus-id: 20261027-02 -->');
    expect(out[9]).toBe('    - 18:00–18:25');
    // Only the task line changed, and one line came in under its last block.
    expect(out.filter((_, i) => i !== 7 && i !== 9)).toEqual(lines(DAY).filter((_, i) => i !== 7));
    expect(parseDay(after).tasks[1]?.blocks.map((b) => [b.start, b.end])).toEqual([
      [min(16, 2), min(17, 42)],
      [min(18, 0), min(18, 25)],
    ]);
  });

  it('puts the first block right under a task tracked the old way, keeping its unplaced minutes', () => {
    const after = addBlock(DAY, ref(DAY, 9), min(7, 0), min(7, 20));
    expect(lines(after)[9]).toBe('- [ ] #daily/sport — gym [minutes::60]');
    expect(lines(after)[10]).toBe('    - 07:00–07:20');
  });

  it('adds the minutes field when the task has none', () => {
    const after = addBlock(DAY, ref(DAY, 10), min(21, 0), min(21, 30));
    expect(lines(after)[10]).toBe('- [ ] #daily/book — read [minutes::30]');
    expect(lines(after)[11]).toBe('    - 21:00–21:30');
    const comment = '### Tasks\n- [ ] #daily/code — x <!-- focus-id: 1 -->\n';
    expect(addBlock(comment, ref(comment, 1), 60, 90)).toBe('### Tasks\n- [ ] #daily/code — x [minutes::30] <!-- focus-id: 1 -->\n    - 01:00–01:30\n');
  });

  it('honors explicit [minutes::0] instead of resurrecting stale blocks, and falls back to blocks only when the field is absent', () => {
    const zero = '### Tasks\n- [ ] #daily/code — backend [minutes::0]\n    - 14:00–19:00\n';
    expect(lines(addBlock(zero, ref(zero, 1), min(10, 5), min(10, 20)))[1]).toBe('- [ ] #daily/code — backend [minutes::15]');
    const missing = '### Tasks\n- [ ] #daily/code — backend\n    - 09:00–09:42\n';
    expect(lines(addBlock(missing, ref(missing, 1), min(10, 5), min(10, 47)))[1]).toBe('- [ ] #daily/code — backend [minutes::84]');
  });

  it('skips a range the task already has, and a block under a minute', () => {
    expect(addBlock(DAY, ref(DAY, 5), min(10, 56), min(11, 9))).toBe(DAY);
    expect(addBlock(DAY, ref(DAY, 5), min(12, 0), min(12, 0))).toBe(DAY);
  });

  it('preserves uninterrupted blocks crossing midnight without truncating at 23:59', () => {
    const toMidnight = addBlock(DAY, ref(DAY, 10), min(23, 30), 24 * 60);
    expect(lines(toMidnight)[10]).toBe('- [ ] #daily/book — read [minutes::30]');
    expect(lines(toMidnight)[11]).toBe('    - 23:30–00:00');
    const crossHour = addBlock(DAY, ref(DAY, 10), min(23, 39), min(24, 39));
    expect(lines(crossHour)[10]).toBe('- [ ] #daily/book — read [minutes::60]');
    expect(lines(crossHour)[11]).toBe('    - 23:39–00:39');
    expect(parseDay(crossHour).tasks[3]?.blocks).toEqual([{ start: min(23, 39), end: min(24, 39), line: 11 }]);
    const at2359 = addBlock(DAY, ref(DAY, 10), min(23, 59), min(24, 59));
    expect(lines(at2359)[10]).toBe('- [ ] #daily/book — read [minutes::60]');
    expect(lines(at2359)[11]).toBe('    - 23:59–00:59');
    // Replaying the same cross-midnight range is idempotent.
    expect(addBlock(crossHour, ref(crossHour, 10), min(23, 39), min(24, 39))).toBe(crossHour);
    // Rejects blocks >= 24h or starting outside 00:00–23:59.
    expect(() => addBlock(DAY, ref(DAY, 10), min(10, 0), min(10, 0) + 24 * 60)).toThrow(/under 24 hours/);
    expect(() => addBlock(DAY, ref(DAY, 10), 24 * 60, 24 * 60 + 30)).toThrow(/starts inside its day/);
  });

  it('keeps CRLF line endings, and keeps the task’s own indent', () => {
    const crlf = DAY.replace(/\n/g, '\r\n');
    const after = addBlock(crlf, ref(crlf, 7), min(18, 0), min(18, 25));
    expect(after).toBe(addBlock(DAY, ref(DAY, 7), min(18, 0), min(18, 25)).replace(/\n/g, '\r\n'));
    const nested = '### Tasks\n- [ ] #daily/code — parent\n  - [ ] #daily/code — child [minutes::5]\n';
    expect(lines(addBlock(nested, ref(nested, 2), 60, 75))[3]).toBe('      - 01:00–01:15');
  });

  it('finds the task again when lines above it came or went', () => {
    const shifted = DAY.replace('### Tasks\n', '### Tasks\n- [ ] #daily/code — new one [minutes::0]\n');
    const seen = ref(DAY, 7);
    expect(lines(addBlock(shifted, seen, min(18, 0), min(18, 25)))[10]).toBe('    - 18:00–18:25');
  });

  it('refuses a task that changed, two tasks that read the same, a habit, and mixed line endings', () => {
    expect(() => addBlock(DAY, { line: 7, text: '- [ ] #daily/code — something else' }, 60, 90)).toThrow(/changed/);
    const twice = '### Tasks\n- [ ] #daily/code — a\n- [ ] #daily/code — a\n';
    expect(() => addBlock(twice.replace('### Tasks\n', '### Tasks\n\n'), { line: 1, text: '- [ ] #daily/code — a' }, 60, 90)).toThrow(/read the same/);
    const habit = '> [!habits]\n> - [ ] no sweet\n';
    expect(() => addBlock(habit, ref(habit, 1), 60, 90)).toThrow(/changed/);
    expect(() => addBlock('### Tasks\r\n- [ ] #daily/code — a\n', { line: 1, text: '- [ ] #daily/code — a' }, 60, 90)).toThrow(/mixes line endings/);
    expect(() => addBlock('### Tasks\n- [ ] #daily/code — a [minutes::x]\n', { line: 1, text: '- [ ] #daily/code — a [minutes::x]' }, 60, 90)).toThrow(/whole number/);
  });
});

describe('subtasks', () => {
  const NESTED = '### Tasks\n- [ ] #daily/code — parent [minutes::30]\n    - 08:00–08:10\n    - [ ] #daily/code — child [minutes::20]\n        - 09:00–09:20\n';

  it('keep their blocks: the parent’s are only its own', () => {
    expect(parseDay(NESTED).tasks.map((task) => [task.label, task.blocks.map((b) => b.line)])).toEqual([
      ['parent', [2]],
      ['child', [4]],
    ]);
  });

  it('keep a new block of their parent’s above them', () => {
    // A new block for the parent goes after its own, above the subtask.
    expect(lines(addBlock(NESTED, ref(NESTED, 1), min(10, 0), min(10, 10))).slice(1, 5)).toEqual([
      '- [ ] #daily/code — parent [minutes::40]',
      '    - 08:00–08:10',
      '    - 10:00–10:10',
      '    - [ ] #daily/code — child [minutes::20]',
    ]);
  });

  it('adds, edits, toggles and deletes plain subtasks without touching time blocks or sibling tasks', () => {
    const withTask = addTask(DAY, 'code', 'prepare release', undefined, ['Draft notes', 'Run tests']);
    const parsed = parseDay(withTask);
    const parent = parsed.tasks.find((t) => t.label === 'prepare release')!;
    expect(parent.subtasks.map((s) => s.label)).toEqual(['Draft notes', 'Run tests']);

    // Adding a time block places it above the subtasks.
    const withTime = addBlock(withTask, ref(withTask, parent.line), min(15, 0), min(15, 20));
    const afterTime = parseDay(withTime).tasks.find((t) => t.label === 'prepare release')!;
    expect(afterTime.blocks).toHaveLength(1);
    expect(afterTime.subtasks.map((s) => s.label)).toEqual(['Draft notes', 'Run tests']);
    expect(afterTime.blocks[0]!.line).toBeLessThan(afterTime.subtasks[0]!.line);

    // Appending another subtask puts it after existing subtasks.
    const added = addSubtask(withTime, ref(withTime, afterTime.line), 'Publish tag');
    const afterAdd = parseDay(added).tasks.find((t) => t.label === 'prepare release')!;
    expect(afterAdd.subtasks.map((s) => s.label)).toEqual(['Draft notes', 'Run tests', 'Publish tag']);

    // Toggling one subtask flips only that single checkbox byte.
    const toggled = toggleTask(added, afterAdd.subtasks[1]!);
    expect(toggled.length).toBe(added.length);
    const afterToggle = parseDay(toggled).tasks.find((t) => t.label === 'prepare release')!;
    expect(afterToggle.subtasks.map((s) => s.done)).toEqual([false, true, false]);

    // Editing a checked subtask keeps its `[x]` state and indentation.
    const edited = editSubtask(toggled, ref(toggled, afterToggle.subtasks[1]!.line), 'Run full verification');
    expect(lines(edited)[afterToggle.subtasks[1]!.line]).toBe('    - [x] Run full verification');

    // Deleting a subtask removes only that line, leaving parent, blocks and sibling subtasks intact.
    const deleted = deleteSubtask(edited, ref(edited, afterToggle.subtasks[0]!.line));
    const afterDelete = parseDay(deleted).tasks.find((t) => t.label === 'prepare release')!;
    expect(afterDelete.blocks).toHaveLength(1);
    expect(afterDelete.subtasks.map((s) => s.label)).toEqual(['Run full verification', 'Publish tag']);

    // Preserves CRLF line endings cleanly.
    const crlf = withTask.replace(/\n/g, '\r\n');
    const crlfAdded = addSubtask(crlf, ref(crlf, parent.line), 'Ship it');
    expect(crlfAdded).not.toMatch(/(?<!\r)\n/);
    expect(parseDay(crlfAdded).tasks.find((t) => t.label === 'prepare release')?.subtasks.at(-1)?.label).toBe('Ship it');

    // Refuses empty or multiline subtask text.
    expect(() => addSubtask(withTask, ref(withTask, parent.line), '   ')).toThrow(/step/);
    expect(() => addSubtask(withTask, ref(withTask, parent.line), 'a\nb')).toThrow(/one line/);
  });
});

describe('findTask and addTaskWithBlock', () => {
  it('finds a task by focus-id after it changed, else by words and category', () => {
    const later = DAY.replace('project skills [minutes::100]', 'project skills, renamed [minutes::130]');
    expect(findTask(later, { label: 'project skills', category: 'code', focusId: '20261027-02' }).line).toBe(7);
    expect(findTask(DAY, { label: 'gym', category: 'sport' })).toEqual({ line: 9, text: '- [ ] #daily/sport — gym [minutes::40]' });
    expect(() => findTask(DAY, { label: 'gym', category: 'code' })).toThrow(/no longer in the note/);
  });

  it('tells two tasks that read the same apart by their line, or refuses', () => {
    const twice = '### Tasks\n- [ ] #daily/code — a\n- [ ] #daily/code — a\n';
    expect(findTask(twice, { label: 'a', category: 'code', line: 2 }).line).toBe(2);
    expect(() => findTask(twice, { label: 'a', category: 'code' })).toThrow(/Two tasks/);
  });

  it('adds a new task with [minutes::0] and its block in one change', () => {
    const after = addTaskWithBlock(DAY, 'sport', 'evening run', min(19, 0), min(19, 45));
    const out = lines(after);
    expect(out.slice(10, 13)).toEqual(['- [ ] #daily/book — read', '- [ ] #daily/sport — evening run [minutes::45]', '    - 19:00–19:45']);
    expect(out.filter((_, i) => i !== 11 && i !== 12)).toEqual(lines(DAY));
  });

  it('puts the block under the task when the note has it already', () => {
    expect(addTaskWithBlock(DAY, 'sport', 'gym', min(7, 0), min(7, 20))).toBe(addBlock(DAY, ref(DAY, 9), min(7, 0), min(7, 20)));
  });

  it('finds a new task whose words start with a dash, so a second block joins it', () => {
    const once = addTaskWithBlock(DAY, 'code', '- buy milk', 60, 90);
    expect(lines(once)[11]).toBe('- [ ] #daily/code — - buy milk [minutes::30]');
    const twice = addTaskWithBlock(once, 'code', '- buy milk', 120, 150);
    expect(lines(twice).filter((line) => line.includes('buy milk'))).toEqual(['- [ ] #daily/code — - buy milk [minutes::60]']);
    expect(findTask(twice, { label: newTaskLabel('- buy milk'), category: 'code' }).line).toBe(11);
  });

  it('refuses new words that the line would read differently', () => {
    expect(newTaskLabel('  deep   work ')).toBe('deep work');
    expect(() => addTaskWithBlock(DAY, 'code', 'x [minutes::5]', 60, 90)).toThrow(/field/);
    expect(() => addTaskWithBlock(DAY, 'code', 'x <!-- y -->', 60, 90)).toThrow(/comment/);
    expect(() => newTaskLabel('#daily/sport run')).toThrow(/tag/);
  });

  it('fills the template’s empty task', () => {
    const template = '### Tasks\n- [ ] \n\n**Gratitude practice:** \n';
    expect(addTaskWithBlock(template, 'code', 'spec', 60, 90)).toBe('### Tasks\n- [ ] #daily/code — spec [minutes::30]\n    - 01:00–01:30\n\n**Gratitude practice:** \n');
  });
});

describe('setMinutes', () => {
  it('rewrites the minutes of a task already on the list, and only that line', () => {
    expect(changed(DAY, setMinutes(DAY, ref(DAY, 9), 55))).toEqual([[9, '- [ ] #daily/sport — gym [minutes::55]']]);
  });

  it('adds the field to a task without one, before a trailing comment, and leaves blocks alone', () => {
    expect(changed(DAY, setMinutes(DAY, ref(DAY, 10), 30))).toEqual([[10, '- [ ] #daily/book — read [minutes::30]']]);
    expect(changed(DAY, setMinutes(DAY, ref(DAY, 7), 120))).toEqual([[7, '- [ ] #daily/code — project skills [minutes::120] <!-- focus-id: 20261027-02 -->']]);
  });

  it('refuses a task that changed, and minutes that are not a whole number of a day', () => {
    expect(() => setMinutes(DAY.replace('gym', 'swim'), ref(DAY, 9), 10)).toThrow(/changed/);
    expect(() => setMinutes(DAY, ref(DAY, 9), -5)).toThrow(/whole number/);
    expect(() => setMinutes(DAY, ref(DAY, 9), 2.5)).toThrow(/whole number/);
  });

  it('reconciles indented time blocks when reducing minutes or setting 0, leaving subtasks intact', () => {
    const note = `### Tasks
- [ ] #daily/code — build feature [minutes::360]
    - 09:00–10:00
    - 14:00–19:00
    - [ ] Ship tests
`;
    // Reducing 360 → 45 drops the 5h block and trims the first block to 45m, keeping the subtask.
    const trimmed = setMinutes(note, ref(note, 1), 45);
    expect(trimmed).toBe(`### Tasks
- [ ] #daily/code — build feature [minutes::45]
    - 09:00–09:45
    - [ ] Ship tests
`);
    // Setting 0 removes all indented time blocks while preserving the subtask.
    const zeroed = setMinutes(note, ref(note, 1), 0);
    expect(zeroed).toBe(`### Tasks
- [ ] #daily/code — build feature [minutes::0]
    - [ ] Ship tests
`);
    // Increasing above sum(blocks) keeps existing blocks intact.
    const increased = setMinutes(note, ref(note, 1), 400);
    expect(lines(increased)[1]).toBe('- [ ] #daily/code — build feature [minutes::400]');
    expect(lines(increased)[2]).toBe('    - 09:00–10:00');
    expect(lines(increased)[3]).toBe('    - 14:00–19:00');
  });
});

describe('deleteBlock and editBlock', () => {
  it('deletes a single block and decrements [minutes::N], keeping CRLF and sibling lines intact', () => {
    const note = '### Tasks\r\n- [ ] #daily/code — build [minutes::360]\r\n    - 09:00–10:00\r\n    - 14:00–19:00\r\n    - [ ] Keep step\r\n';
    const after = deleteBlock(note, ref(note, 1), 3);
    expect(after).toBe('### Tasks\r\n- [ ] #daily/code — build [minutes::60]\r\n    - 09:00–10:00\r\n    - [ ] Keep step\r\n');
    const empty = deleteBlock(after, ref(after, 1), 2);
    expect(empty).toBe('### Tasks\r\n- [ ] #daily/code — build [minutes::0]\r\n    - [ ] Keep step\r\n');
  });

  it('edits a single block (including cross-midnight) and adjusts [minutes::N] by the delta', () => {
    const note = '### Tasks\n- [ ] #daily/code — build [minutes::300]\n    - 14:00–19:00\n';
    const shortened = editBlock(note, ref(note, 1), 2, min(14, 0), min(14, 45));
    expect(shortened).toBe('### Tasks\n- [ ] #daily/code — build [minutes::45]\n    - 14:00–14:45\n');
    const cross = editBlock(shortened, ref(shortened, 1), 2, min(23, 39), min(24, 39));
    expect(cross).toBe('### Tasks\n- [ ] #daily/code — build [minutes::60]\n    - 23:39–00:39\n');
    expect(parseDay(cross).tasks[0]?.blocks).toEqual([{ start: min(23, 39), end: min(24, 39), line: 2 }]);
  });
});

// The Tasks section of demo-vault/Calendar/2026/days 2026/29.09.2026.md, as it is.
const REAL = `### Tasks
- [x] #daily/dog — long walk with the dog [minutes::41]
    - 08:50–09:31
- [x] #daily/code — fix the login bug [minutes::42]
    - 09:52–10:34
- [x] #daily/code — review a pull request [minutes::39]
    - 10:52–11:31
`;

describe('editTask', () => {
  it('rewrites the words, category and minutes on that one line, keeping the tick, the focus-id and trimming blocks when reduced', () => {
    const after = editTask(DAY, ref(DAY, 7), { words: 'project skills v2', category: 'business', minutes: 90 });
    expect(changed(DAY, after)).toEqual([
      [7, '- [ ] #daily/business — project skills v2 [minutes::90] <!-- focus-id: 20261027-02 -->'],
      [8, '    - 16:02–17:32'],
    ]);
    expect(changed(REAL, editTask(REAL, ref(REAL, 3), { words: 'fix the logout bug', category: 'code', minutes: 42 }))).toEqual([[3, '- [x] #daily/code — fix the logout bug [minutes::42]']]);
  });

  it('changes nothing when nothing changed, and writes no minutes a task never had', () => {
    expect(editTask(DAY, ref(DAY, 7), { words: ' project  skills ', category: 'CODE', minutes: 100 })).toBe(DAY);
    expect(changed(DAY, editTask(DAY, ref(DAY, 10), { words: 'read a book', category: 'book', minutes: 0 }))).toEqual([[10, '- [ ] #daily/book — read a book']]);
    expect(changed(DAY, editTask(DAY, ref(DAY, 10), { words: 'read', category: 'book', minutes: 25 }))).toEqual([[10, '- [ ] #daily/book — read [minutes::25]']]);
    expect(changed(DAY, editTask(DAY, ref(DAY, 9), { words: 'gym', category: 'sport', minutes: 0 }))).toEqual([[9, '- [ ] #daily/sport — gym [minutes::0]']]);
  });

  it('keeps other fields, comments and a block id, and writes a task without a category without one', () => {
    const odd = '### Tasks\n  - [ ] call mum [due::friday] [minutes::5] ^call\n';
    expect(editTask(odd, ref(odd, 1), { words: 'call mum and dad', minutes: 10 })).toBe('### Tasks\n  - [ ] call mum and dad [minutes::10] [due::friday] ^call\n');
  });

  it('refuses words that would read differently, a bad category, bad minutes, and a task that changed', () => {
    expect(() => editTask(DAY, ref(DAY, 9), { words: 'gym [minutes::5]', category: 'sport', minutes: 5 })).toThrow(/field/);
    expect(() => editTask(DAY, ref(DAY, 9), { words: '  ', category: 'sport', minutes: 5 })).toThrow(/Say what/);
    expect(() => editTask(DAY, ref(DAY, 9), { words: 'gym', category: 'two words', minutes: 5 })).toThrow(/one word/);
    expect(() => editTask(DAY, ref(DAY, 9), { words: 'gym', category: 'sport', minutes: 1.5 })).toThrow(/whole number/);
    expect(() => editTask(DAY.replace('gym', 'swim'), ref(DAY, 9), { words: 'gym', category: 'sport', minutes: 5 })).toThrow(/changed/);
  });

  it('keeps CRLF line endings', () => {
    const crlf = DAY.replace(/\n/g, '\r\n');
    expect(editTask(crlf, ref(crlf, 9), { words: 'swim', category: 'sport', minutes: 40 })).toBe(editTask(DAY, ref(DAY, 9), { words: 'swim', category: 'sport', minutes: 40 }).replace(/\n/g, '\r\n'));
  });
});

describe('deleteTask', () => {
  it('takes the task out with its blocks, and nothing else', () => {
    expect(deleteTask(DAY, ref(DAY, 7))).toBe(lines(DAY).filter((_, i) => i !== 7 && i !== 8).join('\n'));
    expect(deleteTask(REAL, ref(REAL, 3))).toBe(lines(REAL).filter((_, i) => i !== 3 && i !== 4).join('\n'));
    expect(deleteTask(DAY, ref(DAY, 10))).toBe(lines(DAY).filter((_, i) => i !== 10).join('\n'));
  });

  it('takes its subtasks too, but leaves a subtask’s parent and the blank line after', () => {
    const nested = '### Tasks\n- [ ] #daily/code — parent\n    - [ ] #daily/code — child\n\n        - 09:00–09:20\n\n**Gratitude practice:** tea\n';
    expect(deleteTask(nested, ref(nested, 1))).toBe('### Tasks\n\n**Gratitude practice:** tea\n');
    expect(deleteTask(nested, ref(nested, 2))).toBe('### Tasks\n- [ ] #daily/code — parent\n\n**Gratitude practice:** tea\n');
  });

  it('refuses a task that changed, and two that read the same where the line moved', () => {
    expect(() => deleteTask(DAY.replace('gym', 'swim'), ref(DAY, 9))).toThrow(/changed/);
    const twice = '### Tasks\n- [ ] #daily/code — a\n- [ ] #daily/code — a\n';
    expect(() => deleteTask(`x\n${twice}`, ref(twice, 1))).toThrow(/Two tasks/);
  });
});

describe('focus-ids, for a task planned in Calendar', () => {
  const OCT27 = new Date(2026, 9, 27);

  it('are the day and the next number after the note’s highest, as Senioro counts', () => {
    expect(nextFocusId(DAY, OCT27)).toBe('20261027-03');
    expect(nextFocusId(DAY, new Date(2026, 9, 28))).toBe('20261028-01');
    expect(nextFocusId('', new Date(2026, 0, 5))).toBe('20260105-01');
  });

  it('go on the end of a task’s line that has none, and that line only', () => {
    const { text, focusId } = withFocusId(DAY, ref(DAY, 9), OCT27);
    expect(focusId).toBe('20261027-03');
    expect(changed(DAY, text)).toEqual([[9, '- [ ] #daily/sport — gym [minutes::40] <!-- focus-id: 20261027-03 -->']]);
    const blockId = '### Tasks\n- [ ] #daily/code — x ^b1\n';
    expect(withFocusId(blockId, ref(blockId, 1), OCT27).text).toBe('### Tasks\n- [ ] #daily/code — x <!-- focus-id: 20261027-01 --> ^b1\n');
  });

  it('are kept when the task has one already', () => {
    expect(withFocusId(DAY, ref(DAY, 7), OCT27)).toEqual({ text: DAY, focusId: '20261027-02' });
  });

  it('come with a new task, or with the one the note has in those words', () => {
    const added = addTaskWithFocusId(DAY, 'sport', 'evening run', OCT27);
    expect(added.focusId).toBe('20261027-03');
    expect(lines(added.text)[11]).toBe('- [ ] #daily/sport — evening run <!-- focus-id: 20261027-03 -->');
    expect(addTaskWithFocusId(added.text, 'sport', 'evening run', OCT27)).toEqual(added);
    expect(addTaskWithFocusId(DAY, 'code', 'project skills', OCT27)).toEqual({ text: DAY, focusId: '20261027-02' });
  });
});
