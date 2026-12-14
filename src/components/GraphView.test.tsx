import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { buildGraph } from '../lib/graph';
import { DEFAULT_GRAPH_OPTIONS } from '../lib/graphOptions';
import { GraphView } from './GraphView';

vi.mock('./graph/GraphCanvas', () => ({
  GraphCanvas: ({ onHover }: { onHover: (id?: string) => void }) => (
    <div>
      <button onPointerEnter={() => onHover('A.md')} onPointerLeave={() => onHover()}>A</button>
      <button onPointerEnter={() => onHover('B.md')} onPointerLeave={() => onHover()}>B</button>
    </div>
  ),
}));

it('keeps hover focus, shortcut previews and the underlying search selection in sync', () => {
  const graph = buildGraph(['A.md', 'B.md'], new Map());
  const textOf = vi.fn((id: string) => 'Body of ' + id);
  render(<GraphView graph={graph} options={DEFAULT_GRAPH_OPTIONS} onRetry={vi.fn()} onChange={vi.fn()} onOpen={vi.fn()}
    onContextMenu={vi.fn()} onLocal={vi.fn()} onVault={vi.fn()} textOf={textOf} />);
  const view = screen.getByTestId('graph');
  fireEvent.change(screen.getByTestId('graph-search'), { target: { value: 'B' } });
  expect(view).toHaveAttribute('data-focus', 'B.md');
  const first = screen.getByText('A');
  fireEvent.pointerOver(first);
  expect(view).toHaveAttribute('data-focus', 'A.md');
  expect(textOf).not.toHaveBeenCalled();
  fireEvent.keyDown(window, { key: 'Meta', metaKey: true });
  expect(screen.getByText('Body of A.md')).toBeVisible();
  fireEvent.keyUp(window, { key: 'Meta' });
  expect(screen.queryByText('Body of A.md')).toBeNull();
  fireEvent.pointerOut(first);
  expect(view).toHaveAttribute('data-focus', 'B.md');
});
