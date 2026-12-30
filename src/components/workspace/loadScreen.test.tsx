import { act, fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../ErrorBoundary';
import { loadScreen } from './loadScreen';

function Page({ title }: { title: string }) {
  return <h1>{title}</h1>;
}

it('shares a pending route import, ignores an unmounted consumer and reuses only the component', async () => {
  let complete!: (page: typeof Page) => void;
  const code = new Promise<typeof Page>(resolve => { complete = resolve; });
  const load = vi.fn(() => code);
  const Route = loadScreen(load, ({ title }) => <p>Loading {title}</p>);
  const first = render(<Route title="First vault"/>);
  const second = render(<Route title="Second vault"/>);
  expect(screen.getByText('Loading First vault')).toBeVisible();
  expect(load).toHaveBeenCalledOnce();
  first.unmount();
  second.rerender(<Route title="Latest selection"/>);
  await act(async () => { complete(Page); await code; });
  expect(screen.getAllByRole('heading')).toHaveLength(1);
  expect(screen.getByRole('heading')).toHaveTextContent('Latest selection');
  second.unmount();
  render(<Route title="Another vault"/>);
  expect(screen.getByRole('heading')).toHaveTextContent('Another vault');
  expect(load).toHaveBeenCalledOnce();
});

it('isolates a failed screen and allows loading it again through its boundary', async () => {
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    const load = vi.fn<() => Promise<typeof Page>>().mockRejectedValueOnce(new Error('Screen unavailable')).mockResolvedValue(Page);
    const Route = loadScreen(load);
    const navigate = vi.fn();
    render(<><button onClick={navigate}>Return</button><ErrorBoundary label="Projects"><Route title="Projects"/></ErrorBoundary></>);
    expect(await screen.findByRole('alert')).toHaveTextContent('Screen unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Return' }));
    expect(navigate).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Projects' })).toBeVisible();
    expect(load).toHaveBeenCalledTimes(2);
  } finally { consoleError.mockRestore(); }
});
