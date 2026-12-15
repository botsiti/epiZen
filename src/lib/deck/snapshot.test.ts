import { expect, it } from 'vitest';
import { taskRows } from './snapshot';

it('shows only open Daily tasks in note order and recognizes the running row', () => {
  const text = '- [ ] #daily/routine — hidden\n- [x] completed\n- [ ] Draft\n    - [ ] child\n- [ ] Review';
  const rows = taskRows(text, ['routine'], { vault: 'demo', path: 'day.md', day: '2026-10-10', line: 2, label: 'Draft' },
    'day.md', new Date(2026, 9, 10), 'demo');
  expect(rows.map(r => [r.task.label, r.active])).toEqual([['Draft', true], ['Review', false]]);
});
