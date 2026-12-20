import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import { PROPOSE_NOTE_SYNTHESIS_TOOL, type SynthesisPort } from '../../lib/assistant/synthesis';
import { createLinkIndex } from '../../lib/linkIndex';
import { linkResolver } from '../../lib/links';
import { createRelationshipIndex } from '../../lib/relationships';
import { INLINE_SYNTHESIS_SHORTCUT_LABEL, InlineSynthesisBar } from './InlineSynthesisBar';

const files: VaultFile[] = [
  { path: 'Notes/Core.md', kind: 'note' },
  { path: 'Notes/Systems Thinking.md', kind: 'note' },
];
const texts = new Map<string, string>([
  ['Notes/Core.md', '---\nrelated_to: "[[Systems Thinking]]"\n---\nFeedback loops reinforce steady habits.'],
  ['Notes/Systems Thinking.md', 'Leverage points shift system behavior.'],
]);
const resolve = linkResolver(files);
const links = createLinkIndex()(texts, files, false, resolve);
const relationships = createRelationshipIndex()(texts, files, resolve);

const baseContextInput = {
  notePath: 'Notes/Core.md',
  noteText: texts.get('Notes/Core.md')!,
  selection: 'Feedback loops',
  files,
  texts,
  links,
  relationships,
};

const flush = () => Promise.resolve();

function makeSuccessPort(): SynthesisPort {
  return {
    connection: vi.fn(() => Promise.resolve({ configured: true })),
    respond: vi.fn(() =>
      Promise.resolve({
        output: [
          {
            type: 'function_call',
            call_id: 'syn-1',
            name: PROPOSE_NOTE_SYNTHESIS_TOOL,
            arguments: JSON.stringify({
              title: 'Leverage Through Feedback Loops',
              summary: 'Synthesizes Core with Systems Thinking.',
              markdown: 'Combining [[Core]] and [[Systems Thinking]] shows that small daily feedback loops act as high-leverage interventions.',
            }),
          },
        ],
      }),
    ),
  };
}

describe('InlineSynthesisBar component', () => {
  it('shows context metadata, shortcut badge, all 4 wisdom presets, and a calm setup hint when AI is unconfigured', async () => {
    const onOpenSettings = vi.fn();
    const onClose = vi.fn();
    const port: SynthesisPort = {
      connection: vi.fn(() => Promise.resolve({ configured: false })),
      respond: vi.fn(() => Promise.resolve({})),
    };

    render(
      <InlineSynthesisBar
        contextInput={baseContextInput}
        settings={{ enabled: false, provider: 'codex', model: 'gpt-6.1-sol', effort: 'default' }}
        port={port}
        onInsertAtCursor={vi.fn()}
        onAppendSection={vi.fn()}
        onCreateEvergreen={vi.fn()}
        onOpenSettings={onOpenSettings}
        onClose={onClose}
      />,
    );

    expect(screen.getByText(INLINE_SYNTHESIS_SHORTCUT_LABEL)).toBeInTheDocument();
    expect(screen.getByTestId('synthesis-context-meta')).toHaveTextContent('1 linked note');
    expect(screen.getByTestId('synthesis-context-meta')).toHaveTextContent('Selection included');
    expect(screen.getByTestId('synthesis-preset-neighborhood')).toBeInTheDocument();
    expect(screen.getByTestId('synthesis-preset-distill')).toBeInTheDocument();
    expect(screen.getByTestId('synthesis-preset-tensions')).toBeInTheDocument();
    expect(screen.getByTestId('synthesis-preset-evergreen')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId('synthesis-preset-neighborhood'));
      await flush();
    });

    expect(screen.getByTestId('synthesis-setup-hint')).toHaveTextContent(/Settings/i);
    expect(screen.queryByTestId('synthesis-preview')).not.toBeInTheDocument();
    expect(port.respond).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('synthesis-open-settings-btn'));
    expect(onClose).toHaveBeenCalled();
    expect(onOpenSettings).toHaveBeenCalled();
  });

  it('shows preview first without silent overwrites and supports Insert, Append, Create Evergreen, Copy, and Discard (Esc)', async () => {
    const port = makeSuccessPort();
    const onInsertAtCursor = vi.fn(() => Promise.resolve());
    const onAppendSection = vi.fn(() => Promise.resolve());
    const onCreateEvergreen = vi.fn(() => Promise.resolve());
    const onClose = vi.fn();

    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const { rerender } = render(
      <InlineSynthesisBar
        contextInput={baseContextInput}
        settings={{ enabled: true, provider: 'codex', model: 'gpt-6.1-sol', effort: 'medium' }}
        port={port}
        onInsertAtCursor={onInsertAtCursor}
        onAppendSection={onAppendSection}
        onCreateEvergreen={onCreateEvergreen}
        onClose={onClose}
      />,
    );

    fireEvent.change(screen.getByTestId('synthesis-prompt-input'), {
      target: { value: 'Highlight practical leverage' },
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('synthesis-run-btn'));
      await flush();
    });

    // Preview is visible; zero silent writes happened.
    expect(screen.getByTestId('synthesis-preview')).toBeInTheDocument();
    expect(screen.getByTestId('synthesis-preview-markdown')).toHaveTextContent('[[Systems Thinking]]');
    expect(onInsertAtCursor).not.toHaveBeenCalled();
    expect(onAppendSection).not.toHaveBeenCalled();
    expect(onCreateEvergreen).not.toHaveBeenCalled();

    // Copy action
    await act(async () => {
      fireEvent.click(screen.getByTestId('synthesis-action-copy'));
      await flush();
    });
    expect(writeText).toHaveBeenCalledWith(
      'Combining [[Core]] and [[Systems Thinking]] shows that small daily feedback loops act as high-leverage interventions.',
    );
    expect(screen.getByTestId('synthesis-action-copy')).toHaveTextContent('Copied');

    // Insert at cursor
    await act(async () => {
      fireEvent.click(screen.getByTestId('synthesis-action-insert'));
      await flush();
    });
    expect(onInsertAtCursor).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Append section
    await act(async () => {
      fireEvent.click(screen.getByTestId('synthesis-action-append'));
      await flush();
    });
    expect(onAppendSection).toHaveBeenCalledWith(
      'Leverage Through Feedback Loops',
      'Combining [[Core]] and [[Systems Thinking]] shows that small daily feedback loops act as high-leverage interventions.',
    );

    // Create Evergreen note
    await act(async () => {
      fireEvent.click(screen.getByTestId('synthesis-action-create-evergreen'));
      await flush();
    });
    expect(onCreateEvergreen).toHaveBeenCalledWith(
      'Leverage Through Feedback Loops',
      'Combining [[Core]] and [[Systems Thinking]] shows that small daily feedback loops act as high-leverage interventions.',
    );

    // Discard via Escape
    rerender(
      <InlineSynthesisBar
        contextInput={baseContextInput}
        settings={{ enabled: true, provider: 'codex', model: 'gpt-6.1-sol', effort: 'medium' }}
        port={port}
        onInsertAtCursor={onInsertAtCursor}
        onAppendSection={onAppendSection}
        onCreateEvergreen={onCreateEvergreen}
        onClose={onClose}
      />,
    );
    const closesBeforeEsc = onClose.mock.calls.length;
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose.mock.calls.length).toBe(closesBeforeEsc + 1);
  });
});
