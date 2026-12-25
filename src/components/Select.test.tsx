import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { PortalHostProvider } from './Layer';
import { Select, type SelectOption } from './Select';

const OPTIONS: readonly SelectOption[] = [
  { value: 'alpha', label: 'Alpha' },
  { value: 'beta', label: 'Beta', disabled: true },
  { value: 'gamma', label: 'Gamma' },
  { value: 'delta', label: 'Delta' },
  { value: 'delta-two', label: 'Delta Two' },
];

function Controlled({
  initial = 'alpha',
  options = OPTIONS,
  onChange,
  disabled,
  align,
}: {
  initial?: string;
  options?: readonly SelectOption[];
  onChange?: (next: string) => void;
  disabled?: boolean;
  align?: 'start' | 'end';
}) {
  const [value, setValue] = useState(initial);
  return (
    <Select
      aria-label="Fruit choice"
      data-testid="fruit-select"
      value={value}
      options={options}
      disabled={disabled}
      align={align}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

describe('Select', () => {
  it('supports keyboard navigation, Home/End, Enter/Space selection, Escape cancel, and keeps focus on trigger', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const parentEscape = vi.fn();
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') parentEscape();
    });

    render(<Controlled onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: 'Fruit choice' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveAttribute('data-value', 'alpha');

    trigger.focus();
    await user.keyboard('{ArrowDown}');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const listbox = screen.getByRole('listbox', { name: 'Fruit choice' });
    expect(trigger).toHaveAttribute('aria-controls', listbox.id);

    // ArrowDown skips disabled "Beta" and moves to "Gamma"
    await user.keyboard('{ArrowDown}');
    const gammaOpt = screen.getByRole('option', { name: 'Gamma' });
    expect(trigger).toHaveAttribute('aria-activedescendant', gammaOpt.id);

    // End jumps to last enabled option, Home jumps back to first enabled option
    await user.keyboard('{End}');
    expect(trigger).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { name: 'Delta Two' }).id);
    await user.keyboard('{Home}');
    expect(trigger).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { name: 'Alpha' }).id);

    // Escape closes without changing value, keeps focus on trigger, and blocks parent Escape listener
    await user.keyboard('{ArrowDown}{Escape}');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveAttribute('data-value', 'alpha');
    expect(trigger).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
    expect(parentEscape).not.toHaveBeenCalled();

    // Space opens, ArrowDown to Gamma, Enter commits once and keeps focus on trigger
    await user.keyboard(' ');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveAttribute('data-value', 'gamma');
    expect(trigger).toHaveFocus();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('gamma');

    // Re-selecting the already chosen option does not fire onChange again
    await user.click(trigger);
    await user.click(screen.getByRole('option', { name: 'Gamma' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(trigger).toHaveFocus();
  });

  it('supports buffered typeahead across enabled options and ignores disabled options', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: 'Fruit choice' });

    trigger.focus();
    await user.keyboard('{Enter}');
    // Typing 'b' does not highlight disabled Beta
    await user.keyboard('b');
    expect(trigger).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { name: 'Alpha' }).id);

    // Clicking disabled Beta does not commit or close
    await user.click(screen.getByRole('option', { name: 'Beta' }));
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(onChange).not.toHaveBeenCalled();

    // Multi-character buffered typeahead moves to Delta Two
    await user.keyboard('delta t');
    expect(trigger).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { name: 'Delta Two' }).id);
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('delta-two');
  });

  it('dismisses on outside pointer down, Tab, and respects inherited disabled fieldsets', async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <div>
        <fieldset disabled={false}>
          <Controlled />
        </fieldset>
        <button type="button">Outside target</button>
      </div>,
    );
    const trigger = screen.getByRole('combobox', { name: 'Fruit choice' });
    const outside = screen.getByRole('button', { name: 'Outside target' });

    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    fireEvent.pointerDown(outside);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    // Tab closes and advances focus naturally
    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await user.tab();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(outside).toHaveFocus();

    // Inherited disabled fieldset prevents opening
    rerender(
      <div>
        <fieldset disabled>
          <Controlled />
        </fieldset>
        <button type="button">Outside target</button>
      </div>,
    );
    expect(trigger).toBeDisabled();
    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('displays arbitrary saved values not present in options without mutating state', () => {
    const onChange = vi.fn();
    render(<Controlled initial="legacy-saved-id" onChange={onChange} />);
    const trigger = screen.getByRole('combobox', { name: 'Fruit choice' });
    expect(trigger).toHaveTextContent('legacy-saved-id');
    expect(trigger).toHaveAttribute('data-value', 'legacy-saved-id');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('flips above and clamps within viewport bounds based on anchor geometry', async () => {
    const user = userEvent.setup();
    const originalInnerWidth = window.innerWidth;
    const originalInnerHeight = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 400 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 300 });

    try {
      render(<Controlled align="end" />);
      const trigger = screen.getByRole('combobox', { name: 'Fruit choice' });
      vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
        x: 340,
        y: 260,
        top: 260,
        bottom: 292,
        left: 340,
        right: 396,
        width: 56,
        height: 32,
        toJSON: () => ({}),
      });

      await user.click(trigger);
      const menu = screen.getByRole('listbox', { name: 'Fruit choice' });
      expect(menu).toHaveAttribute('data-placement', 'top');
      const left = Number.parseFloat(menu.style.left);
      const top = Number.parseFloat(menu.style.top);
      expect(left).toBeGreaterThanOrEqual(8);
      expect(left).toBeLessThanOrEqual(400 - 8);
      expect(top).toBeGreaterThanOrEqual(8);
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalInnerWidth });
      Object.defineProperty(window, 'innerHeight', { configurable: true, value: originalInnerHeight });
    }
  });

  it('mounts inside a modal-owned portal host when provided', async () => {
    const user = userEvent.setup();
    function ModalHarness() {
      const [host, setHost] = useState<HTMLDivElement | null>(null);
      return (
        <div role="dialog" aria-label="Sample modal" data-testid="modal-root">
          <PortalHostProvider host={host}>
            <Controlled />
          </PortalHostProvider>
          <div ref={setHost} data-testid="modal-host" />
        </div>
      );
    }

    render(<ModalHarness />);
    await user.click(screen.getByRole('combobox', { name: 'Fruit choice' }));
    const listbox = screen.getByRole('listbox', { name: 'Fruit choice' });
    expect(screen.getByTestId('modal-host')).toContainElement(listbox);
  });
});
