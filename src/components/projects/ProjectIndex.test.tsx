import { render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Project } from '../../lib/projects';
import { ProjectIndex } from './ProjectIndex';
import { initialView, type ProjectView } from './projectViews';

const project: Project = {
  id: 'fieldwork', details: { name: 'Field guide', business: 'Press', phase: 'active', category: 'general',
    brief: '', next: '', pinned: false },
  documents: {}, shared: true, sources: [],
  tasks: [
    { id: 'proof', title: 'Private proof', done: true, due: '2026-12-01' },
    { id: 'maps', title: 'Trace the route', done: false },
    { id: 'press', title: 'Send to print', done: false, due: '2027-01-03' },
    { id: 'preflight', title: 'Check the colors', done: false, due: '2027-01-01' },
  ],
};

function index(p: Project, layout: ProjectView['layout']) {
  return <ProjectIndex projects={[p]} today={new Date(2026, 11, 31)} view={{ ...initialView, layout }} archive={false}
    busy={false} onView={vi.fn()} onOpen={vi.fn()} onAdd={vi.fn()} onCreate={vi.fn()} onEdit={vi.fn()}
    onPin={vi.fn()} onReveal={vi.fn()} onMove={vi.fn()}/>;
}

it.each(['gallery', 'rows', 'board'] as const)('shows progress and the earliest open deadline in %s', layout => {
  const { rerender } = render(index(project, layout));
  const card = within(screen.getByTestId('project-card'));
  expect(card.getByRole('progressbar', { name: 'Tasks completed' })).toHaveAttribute('aria-valuetext', '1 of 4 tasks completed');
  expect(card.getByText('Tomorrow')).toHaveAttribute('datetime', '2027-01-01');
  expect(card.queryByText('Check the colors')).toBeNull();

  rerender(index({ ...project, tasks: project.tasks?.map(task => ({ ...task, done: true })) }, layout));
  expect(card.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '4 of 4 tasks completed');
  expect(card.queryByText('Tomorrow')).toBeNull();

  rerender(index({ ...project, tasks: [] }, layout));
  expect(card.queryByRole('progressbar')).toBeNull();
  expect(card.getByRole('combobox', { name: 'Status for Field guide' })).toBeEnabled();
});
