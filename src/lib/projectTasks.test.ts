import { describe, expect, it } from 'vitest';
import { day } from './dates';
import { dueLabel, groupTasks, openTasks, projectTasks, taskWeek, updateTask } from './projectTasks';
import type { Project } from './projects';

const yearEnd = day(2026, 11, 31);
const north: Project = {
  id: 'north',
  details: { name: 'Café', business: 'Press', phase: 'active', category: 'studio', brief: '', next: '', pinned: true },
  sources: [], shared: false, documents: {},
  tasks: [
    { id: 'one', title: 'Prep the room', done: false },
    { id: 'two', title: 'Print the postcards', due: '2027-01-01', done: false },
    { id: 'three', title: 'Collect the film', due: '2026-12-27', done: false },
    { id: 'four', title: 'Book the room', due: '2026-12-28', done: true },
  ],
};
const east: Project = {
  ...north, id: 'east', details: { ...north.details, name: 'London', pinned: false },
  tasks: [
    { id: 'five', title: 'Order prints', due: '2027-01-01', done: false },
    { id: 'six', title: 'Review the photos', due: '2026-12-31', done: false },
    { id: 'seven', title: 'Close the gallery', due: '2027-03-31', done: false },
    { id: 'eight', title: 'Open the show', due: '2027-02-01', done: false },
  ],
};
const entries = projectTasks([north, east]);

describe('private project tasks', () => {
  it('orders date groups around midnight and keeps project order for ties', () => {
    const groups = groupTasks(entries, yearEnd);
    expect(groups.map(({ label, rows }) => [label, rows.map(e => e.task.id)])).toEqual([
      ['Overdue', ['three']], ['Today', ['six']], ['Tomorrow', ['two', 'five']],
      ['Upcoming', ['eight', 'seven']], ['No date', ['one']], ['Completed', ['four']],
    ]);
    expect(dueLabel('2027-01-01', yearEnd)).toBe('Tomorrow');
    expect(dueLabel('2027-02-01', yearEnd)).toBe('1 Feb 2027');
    expect(dueLabel('2026-12-31', yearEnd)).toBe('Today');
    expect(groupTasks(entries, day(2027, 0, 1), 'press TODAY').flatMap(g => g.rows)).toHaveLength(2);
  });

  it('matches task or business words without normalizing stored text or modifying shared details', () => {
    const [found] = groupTasks(entries, yearEnd, 'postcards Cafe\u0301 PRESS');
    expect(found?.rows).toHaveLength(1);
    const original = structuredClone(north);
    expect(updateTask(found!.rows[0]!, { due: '2027-02-18' })).toEqual({
      type: 'task', project: 'north', task: 'two', title: 'Print the postcards', due: '2027-02-18', done: false,
    });
    expect(north).toEqual(original);
    expect(projectTasks([{ ...north, tasks: undefined }])).toEqual([]);
  });

  it('counts one Monday to Sunday across a year boundary without any UTC conversion', () => {
    const week = taskWeek(entries.filter(e => !e.task.done), yearEnd, openTasks);
    expect(week.label).toBe('28 Dec 2026 – 3 Jan 2027');
    expect(week.days.map(d => d.count)).toEqual([0, 0, 0, 1, 2, 0, 0]);
    expect(week.days[4]!.iso).toBe('2027-01-01');
    const leap = taskWeek([], yearEnd, { ...openTasks, selected: '2028-02-29' });
    expect(leap.days[1]!.iso).toBe('2028-02-29');
    const upcoming = taskWeek(entries, yearEnd, { ...openTasks, week: '2027-02-03' });
    expect(upcoming.days[0]!.count).toBe(1);
  });
});
