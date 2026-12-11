import { expect, it, vi } from 'vitest';
import { calendarTaskLookup } from './taskRefs';

it('reads each linked note once per grid snapshot and refuses duplicate focus IDs', () => {
  const text = [
    '### Tasks',
    '- [ ] #daily/code — first <!-- focus-id: unique -->',
    '- [ ] #daily/code — second <!-- focus-id: duplicate -->',
    '- [ ] #daily/code — third <!-- focus-id: duplicate -->',
  ].join('\r\n');
  const read = vi.fn((path: string) => path === 'moved.md' ? text : undefined);
  const lookup = calendarTaskLookup('Work', read);
  const link = { vault: 'Work', note: 'moved.md', id: 'unique' };
  expect(lookup({ ...link, vault: 'Other' })).toBeUndefined();
  expect(read).not.toHaveBeenCalled();
  expect(lookup(link)?.task.label).toBe('first');
  expect(lookup(link)?.ref.text).toBe(text.split('\r\n')[1]);
  expect(lookup({ ...link, id: 'duplicate' })).toBeUndefined();
  expect(lookup({ ...link, id: 'missing' })).toBeUndefined();
  expect(read).toHaveBeenCalledOnce();
  expect(lookup({ ...link, note: 'gone.md' })).toBeUndefined();
  expect(lookup({ ...link, note: 'gone.md' })).toBeUndefined();
  expect(read).toHaveBeenCalledTimes(2);
});
