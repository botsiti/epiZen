import { useShortcuts } from '../workspace/useShortcuts';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import { PROPOSE_NOTE_SYNTHESIS_TOOL, type SynthesisPort } from '../../lib/assistant/synthesis';
import { createLinkIndex } from '../../lib/linkIndex';
import { linkResolver } from '../../lib/links';
import { createRelationshipIndex } from '../../lib/relationships';
import { createSynthesisConsent, type SynthesisConsent } from '../../lib/synthesisSettings';
import { InlineSynthesisBar } from './InlineSynthesisBar';

vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return {
    ...actual,
    assistantModels: vi.fn(() =>
      Promise.resolve({
        provider: 'codex' as const,
        source: 'curated' as const,
        models: [
          { id: 'gpt-6.1-sol', label: 'gpt-6.1-sol' },
          { id: 'gpt-6.2-sol', label: 'gpt-6.2-sol' },
          { id: 'gpt-6.3-astra', label: 'gpt-6.3-astra' },
        ],
        stale: false,
      }),
    ),
    openExternalUrl: vi.fn(() => Promise.resolve()),
    updateSettings: vi.fn(),
  };
});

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
  it('omits eyebrow clutter, uses one expandable context chip, shows all 4 compact modes, and links directly to Synthesis settings when unconfigured', async () => {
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

    // No noisy eyebrow label; context details start collapsed behind one quiet chip.
    expect(screen.queryByText(/INLINE SYNTHESIS/i)).toBeNull();
    expect(screen.queryByTestId('synthesis-context-details')).toBeNull();
    const chip = screen.getByTestId('synthesis-context-toggle');
    expect(chip).toHaveAttribute('aria-expanded', 'false');
    expect(chip).toHaveTextContent('1 linked note');

    // Expanding the chip reveals included sources, selection, and token budget.
    fireEvent.click(chip);
    expect(chip).toHaveAttribute('aria-expanded', 'true');
    const details = screen.getByTestId('synthesis-context-details');
    expect(details).toHaveTextContent(/tokens/i);
    expect(details).toHaveTextContent('Selection included');
    expect(details).toHaveTextContent('Systems Thinking');

    expect(screen.getByTestId('synthesis-preset-neighborhood')).toHaveTextContent('Linked notes');
    expect(screen.getByTestId('synthesis-preset-distill')).toHaveTextContent('Distill');
    expect(screen.getByTestId('synthesis-preset-tensions')).toHaveTextContent('Tensions');
    expect(screen.getByTestId('synthesis-preset-evergreen')).toHaveTextContent('Evergreen');

    await act(async () => {
      fireEvent.click(screen.getByTestId('synthesis-preset-neighborhood'));
      await flush();
    });

    expect(screen.getByTestId('synthesis-setup-hint')).toHaveTextContent(/Settings → Synthesis/i);
    expect(screen.queryByTestId('synthesis-preview')).not.toBeInTheDocument();
    expect(port.respond).not.toHaveBeenCalled();

    const settingsBtn = screen.getByTestId('synthesis-open-settings-btn');
    expect(settingsBtn).toHaveTextContent('Open Synthesis settings');
    fireEvent.click(settingsBtn);
    expect(onClose).toHaveBeenCalled();
    expect(onOpenSettings).toHaveBeenCalled();
  });

  it('orders Distill day first on Daily notes and supports serene loading with Cancel', async () => {
    let rejectPending: ((reason?: unknown) => void) | undefined;
    const port: SynthesisPort = {
      connection: vi.fn(() => Promise.resolve({ configured: true })),
      respond: vi.fn(
        (_req: unknown, signal?: AbortSignal) =>
          new Promise((_resolve, reject) => {
            rejectPending = reject;
            signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          }),
      ),
    };

    const dailyFiles: VaultFile[] = [{ path: 'Daily/2026-12-25.md', kind: 'note' }];
    const dailyText = '> [!tldr]\n> Shipped synthesis plugin.\n\n### Captures\n- 10:00 Quiet bulb icon feels calm [captured:: 2026-12-25T10:00:00Z] ^cap-111111111111';
    const dailyTexts = new Map<string, string>([['Daily/2026-12-25.md', dailyText]]);
    const dailyResolve = linkResolver(dailyFiles);

    render(
      <InlineSynthesisBar
        contextInput={{
          notePath: 'Daily/2026-12-25.md',
          noteText: dailyText,
          files: dailyFiles,
          texts: dailyTexts,
          links: createLinkIndex()(dailyTexts, dailyFiles, false, dailyResolve),
          relationships: createRelationshipIndex()(dailyTexts, dailyFiles, dailyResolve),
          activePeriod: { period: 'day', date: new Date(2026, 11, 25) },
          todayIso: '2026-12-25',
        }}
        settings={{ enabled: true, provider: 'codex', model: 'gpt-6.1-sol', effort: 'default' }}
        consent={createSynthesisConsent('codex')}
        port={port}
        canInsertAtCursor={false}
        onInsertAtCursor={vi.fn()}
        onAppendSection={vi.fn()}
        onCreateEvergreen={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const presetButtons = screen.getByRole('group', { name: 'Synthesis modes' }).querySelectorAll('button');
    expect(presetButtons[0]).toHaveTextContent('Distill day');
    expect(presetButtons[0]).toHaveAttribute('aria-pressed', 'true');

    await act(async () => {
      fireEvent.click(screen.getByTestId('synthesis-run-btn'));
      await flush();
    });

    expect(screen.getByTestId('synthesis-loading')).toHaveTextContent('Synthesizing…');
    expect(screen.getByTestId('synthesis-inline-model-select')).toBeDisabled();
    expect(screen.getByTestId('synthesis-cancel-btn')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId('synthesis-cancel-btn'));
      await flush();
    });

    expect(screen.queryByTestId('synthesis-loading')).toBeNull();
    expect(screen.queryByTestId('synthesis-error')).toBeNull();
    void rejectPending;
  });

  it('shows preview first without silent overwrites and supports Insert, Append, New note, Copy, and Discard (Esc)', async () => {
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
        consent={createSynthesisConsent('codex')}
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
        consent={createSynthesisConsent('codex')}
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

describe('InlineSynthesisBar modal isolation, shortcut suppression & Reading mode', () => {
  it('does not dismiss on Escape when a sibling [aria-modal="true"] dialog is open and suppresses workspace ⌘E', () => {
    const onClose = vi.fn();
    const onEditNote = vi.fn();
    const noop = () => undefined;

    function ShortcutHarness({ modalOpen }: { modalOpen: boolean }) {
      useShortcuts({
        newFolder: noop,
        revealCurrent: noop,
        showExplorer: noop,
        recentFiles: noop,
        searchFiles: noop,
        newTab: noop,
        closeTab: noop,
        closeOthers: noop,
        editNote: onEditNote,
        inlineSynthesis: noop,
        toggleLeftSidebar: noop,
        toggleRightSidebar: noop,
        collapseFolders: noop,
        newNote: noop,
        neighborhood: noop,
        settings: noop,
        home: noop,
        library: noop,
        today: noop,
        back: noop,
        forward: noop,
        cycle: noop,
        showTab: noop,
      });
      return (
        <>
          <InlineSynthesisBar
            contextInput={baseContextInput}
            settings={{ enabled: true, provider: 'codex', model: 'gpt-6.1-sol', effort: 'medium' }}
            canInsertAtCursor={false}
            onInsertAtCursor={vi.fn()}
            onAppendSection={vi.fn()}
            onCreateEvergreen={vi.fn()}
            onClose={onClose}
          />
          {modalOpen && <div role="dialog" aria-modal="true">Top Modal</div>}
        </>
      );
    }

    const { rerender } = render(<ShortcutHarness modalOpen={true} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();

    rerender(<ShortcutHarness modalOpen={false} />);
    fireEvent.keyDown(window, { key: 'e', metaKey: true });
    expect(onEditNote).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('hides Insert in Reading mode (canInsertAtCursor=false) while keeping Append and New note', async () => {
    const port: SynthesisPort = {
      connection: vi.fn().mockResolvedValue({ configured: true }),
      respond: vi.fn().mockResolvedValue({
        output: [
          {
            type: 'function_call',
            call_id: 'call_reading_1',
            name: PROPOSE_NOTE_SYNTHESIS_TOOL,
            arguments: JSON.stringify({
              title: 'Reading Summary',
              summary: 'Safe append only.',
              markdown: '- Insight',
            }),
          },
        ],
      }),
    };

    render(
      <InlineSynthesisBar
        contextInput={baseContextInput}
        settings={{ enabled: true, provider: 'codex', model: 'gpt-6.1-sol', effort: 'medium' }}
        consent={createSynthesisConsent('codex')}
        port={port}
        canInsertAtCursor={false}
        onInsertAtCursor={vi.fn()}
        onAppendSection={vi.fn()}
        onCreateEvergreen={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId('synthesis-run-btn'));
      await flush();
    });

    expect(screen.queryByTestId('synthesis-action-insert')).toBeNull();
    expect(screen.getByTestId('synthesis-action-append')).toBeInTheDocument();
    expect(screen.getByTestId('synthesis-action-create-evergreen')).toBeInTheDocument();
  });

  it('supports panel-only model override for both Run and preset paths, layers Escape, disables during runs, writes no settings, and resets on navigation/reopen', async () => {
    const user = userEvent.setup();
    const { updateSettings } = await import('../../lib/api');
    const port = makeSuccessPort();
    const onClose = vi.fn();

    const { rerender, unmount } = render(
      <InlineSynthesisBar
        contextInput={baseContextInput}
        settings={{ enabled: true, provider: 'codex', model: 'gpt-6.1-sol', effort: 'default' }}
        consent={createSynthesisConsent('codex')}
        port={port}
        onInsertAtCursor={vi.fn()}
        onAppendSection={vi.fn()}
        onCreateEvergreen={vi.fn()}
        onClose={onClose}
      />,
    );

    const picker = screen.getByRole('combobox', { name: 'Model for this Synthesis panel' });
    expect(picker).toHaveAttribute('data-value', '');
    expect(picker).toHaveTextContent('gpt-6.1-sol (default)');

    // Open picker then press Escape: closes picker ONLY, does NOT close InlineSynthesisBar
    await user.click(picker);
    expect(picker).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Escape}');
    expect(picker).toHaveAttribute('aria-expanded', 'false');
    expect(onClose).not.toHaveBeenCalled();

    // Select an override model: does NOT write settings and does NOT trigger a run
    await user.click(picker);
    await user.click(screen.getByRole('option', { name: 'gpt-6.3-astra' }));
    expect(picker).toHaveAttribute('data-value', 'gpt-6.3-astra');
    expect(updateSettings).not.toHaveBeenCalled();
    expect(port.respond).not.toHaveBeenCalled();

    // Run button uses the override model
    await user.click(screen.getByTestId('synthesis-run-btn'));
    expect(port.respond).toHaveBeenLastCalledWith(
      expect.objectContaining({ provider: 'codex', model: 'gpt-6.3-astra' }),
      expect.any(AbortSignal),
    );

    // Preset click also uses the override model
    await user.click(screen.getByTestId('synthesis-preset-tensions'));
    expect(port.respond).toHaveBeenLastCalledWith(
      expect.objectContaining({ provider: 'codex', model: 'gpt-6.3-astra' }),
      expect.any(AbortSignal),
    );

    // Navigating to a different note resets override back to vault default
    rerender(
      <InlineSynthesisBar
        contextInput={{ ...baseContextInput, notePath: 'Notes/Systems Thinking.md' }}
        settings={{ enabled: true, provider: 'codex', model: 'gpt-6.1-sol', effort: 'default' }}
        consent={createSynthesisConsent('codex')}
        port={port}
        onInsertAtCursor={vi.fn()}
        onAppendSection={vi.fn()}
        onCreateEvergreen={vi.fn()}
        onClose={onClose}
      />,
    );
    expect(screen.getByRole('combobox', { name: 'Model for this Synthesis panel' })).toHaveAttribute('data-value', '');

    // Switching provider resets override back to vault default
    await user.click(screen.getByRole('combobox', { name: 'Model for this Synthesis panel' }));
    await user.click(screen.getByRole('option', { name: 'gpt-6.2-sol' }));
    expect(screen.getByRole('combobox', { name: 'Model for this Synthesis panel' })).toHaveAttribute('data-value', 'gpt-6.2-sol');
    rerender(
      <InlineSynthesisBar
        contextInput={{ ...baseContextInput, notePath: 'Notes/Systems Thinking.md' }}
        settings={{ enabled: true, provider: 'openai', model: 'gpt-6.1-sol', effort: 'default' }}
        consent={createSynthesisConsent('openai')}
        port={port}
        onInsertAtCursor={vi.fn()}
        onAppendSection={vi.fn()}
        onCreateEvergreen={vi.fn()}
        onClose={onClose}
      />,
    );
    expect(screen.getByRole('combobox', { name: 'Model for this Synthesis panel' })).toHaveAttribute('data-value', '');

    // Closing (unmount) and reopening resets override
    await user.click(screen.getByRole('combobox', { name: 'Model for this Synthesis panel' }));
    await user.click(screen.getByRole('option', { name: 'gpt-6.2-sol' }));
    unmount();
    render(
      <InlineSynthesisBar
        contextInput={baseContextInput}
        settings={{ enabled: true, provider: 'codex', model: 'gpt-6.1-sol', effort: 'default' }}
        consent={createSynthesisConsent('codex')}
        port={port}
        onInsertAtCursor={vi.fn()}
        onAppendSection={vi.fn()}
        onCreateEvergreen={vi.fn()}
        onClose={onClose}
      />,
    );
    expect(screen.getByRole('combobox', { name: 'Model for this Synthesis panel' })).toHaveAttribute('data-value', '');

    // Second Escape when picker is closed closes InlineSynthesisBar
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('InlineSynthesisBar pre-send consent gate', () => {
  it('gates first preset send on a Daily note with full recipient, multi-note scope, privacy links, explicit opt-in, and safe cancellation', async () => {
    const user = userEvent.setup();
    const { openExternalUrl } = await import('../../lib/api');
    const port = makeSuccessPort();
    const onAcceptConsent = vi.fn<(c: SynthesisConsent) => Promise<void>>().mockResolvedValue(undefined);
    const onClose = vi.fn();

    const dailyFiles: VaultFile[] = [
      { path: 'Daily/2026-12-25.md', kind: 'note' },
      { path: 'Daily/2026-12-24.md', kind: 'note' },
      { path: 'Notes/Systems Thinking.md', kind: 'note' },
    ];
    const dailyText = [
      '---',
      'sleep: 7.5',
      'mood: 4',
      'related_to: "[[Systems Thinking]]"',
      '---',
      'Gratitude practice: Quiet morning walk.',
      '### Captures',
      '- 09:00 Stream of consciousness reflection [captured:: 2026-12-25T09:00:00Z] ^cap-222222222222',
    ].join('\n');
    const priorDailyText = '> [!tldr]\n> Earlier reflection on steady sleep.\n';
    const dailyTexts = new Map<string, string>([
      ['Daily/2026-12-25.md', dailyText],
      ['Daily/2026-12-24.md', priorDailyText],
      ['Notes/Systems Thinking.md', 'Leverage points shift system behavior.'],
    ]);
    const dailyResolve = linkResolver(dailyFiles);
    const periodicNotes = new Map<string, string>([
      ['day:2026-12-25', 'Daily/2026-12-25.md'],
      ['day:2026-12-24', 'Daily/2026-12-24.md'],
    ]);

    render(
      <InlineSynthesisBar
        contextInput={{
          notePath: 'Daily/2026-12-25.md',
          noteText: dailyText,
          files: dailyFiles,
          texts: dailyTexts,
          links: createLinkIndex()(dailyTexts, dailyFiles, false, dailyResolve),
          relationships: createRelationshipIndex()(dailyTexts, dailyFiles, dailyResolve),
          periodicNotes,
          activePeriod: { period: 'day', date: new Date(2026, 11, 25) },
          todayIso: '2026-12-25',
        }}
        settings={{ enabled: true, provider: 'codex', model: 'gpt-6.1-sol', effort: 'default' }}
        onAcceptConsent={onAcceptConsent}
        port={port}
        onInsertAtCursor={vi.fn()}
        onAppendSection={vi.fn()}
        onCreateEvergreen={vi.fn()}
        onClose={onClose}
      />,
    );

    // Clicking a preset must NOT transmit before explicit opt-in consent.
    await user.click(screen.getByTestId('synthesis-preset-distill'));
    expect(port.connection).not.toHaveBeenCalled();
    expect(port.respond).not.toHaveBeenCalled();
    expect(onAcceptConsent).not.toHaveBeenCalled();

    const modal = screen.getByTestId('synthesis-consent-modal');
    expect(modal).toHaveAttribute('aria-modal', 'true');
    expect(modal).toHaveTextContent(/Consumer ChatGPT via Codex CLI/i);
    expect(modal).toHaveTextContent(/--ephemeral/i);
    expect(modal).toHaveTextContent(/store: false/i);
    expect(modal).toHaveTextContent(/OpenAI API/i);
    expect(modal).toHaveTextContent(/Active note/i);
    expect(modal).toHaveTextContent(/sleep, mood, gratitude/i);
    expect(modal).toHaveTextContent(/up to 7 Daily notes/i);
    expect(modal).toHaveTextContent(/entire active month/i);
    expect(modal).toHaveTextContent(/Linked neighborhood notes/i);
    expect(screen.getByTestId('synthesis-consent-source-summary')).toHaveTextContent(/3 sources/i);

    // Privacy links are present and open externally.
    const privacyLink = screen.getByRole('link', { name: 'OpenAI Privacy Policy' });
    expect(privacyLink).toHaveAttribute('href', 'https://openai.com/policies/privacy-policy');
    await user.click(privacyLink);
    expect(openExternalUrl).toHaveBeenCalledWith('https://openai.com/policies/privacy-policy');

    // Confirm button starts disabled until explicit opt-in checkbox is checked.
    const confirmBtn = screen.getByTestId('synthesis-consent-confirm');
    const optInCheckbox = screen.getByTestId('synthesis-consent-checkbox');
    expect(optInCheckbox).not.toBeChecked();
    expect(confirmBtn).toBeDisabled();

    // Cancel closes the consent modal safely without sending or closing the bar.
    await user.click(screen.getByTestId('synthesis-consent-cancel'));
    expect(screen.queryByTestId('synthesis-consent-modal')).toBeNull();
    expect(port.respond).not.toHaveBeenCalled();
    expect(onAcceptConsent).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    // Escape while modal is open cancels ONLY the consent modal (keeps bar open).
    await user.click(screen.getByTestId('synthesis-preset-tensions'));
    expect(screen.getByTestId('synthesis-consent-modal')).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('synthesis-consent-modal')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(port.respond).not.toHaveBeenCalled();

    // Checking explicit opt-in and confirming persists consent and immediately executes the preset send.
    await user.click(screen.getByTestId('synthesis-preset-distill'));
    await user.click(screen.getByTestId('synthesis-consent-checkbox'));
    expect(screen.getByTestId('synthesis-consent-confirm')).toBeEnabled();
    await user.click(screen.getByTestId('synthesis-consent-confirm'));

    expect(onAcceptConsent).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'codex',
      version: 1,
    }));
    expect(screen.queryByTestId('synthesis-consent-modal')).toBeNull();
    expect(port.respond).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('synthesis-preview')).toBeInTheDocument();

    // Subsequent preset sends on the same consented provider proceed directly without re-prompting.
    await user.click(screen.getByTestId('synthesis-preset-tensions'));
    expect(screen.queryByTestId('synthesis-consent-modal')).toBeNull();
    expect(port.respond).toHaveBeenCalledTimes(2);
  });

  it('re-gates before sending when switching providers between Codex CLI and OpenAI API, and gates Enter/Synthesize submits', async () => {
    const user = userEvent.setup();
    const port = makeSuccessPort();
    let storedConsent: SynthesisConsent | undefined;
    const onAcceptConsent = vi.fn((next: SynthesisConsent) => {
      storedConsent = next;
      return Promise.resolve();
    });

    const { rerender } = render(
      <InlineSynthesisBar
        contextInput={baseContextInput}
        settings={{ enabled: true, provider: 'codex', model: 'gpt-6.1-sol', effort: 'default' }}
        consent={storedConsent}
        onAcceptConsent={onAcceptConsent}
        port={port}
        onInsertAtCursor={vi.fn()}
        onAppendSection={vi.fn()}
        onCreateEvergreen={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    // Pressing Enter in the prompt input on first use opens consent modal without sending.
    const input = screen.getByTestId('synthesis-prompt-input');
    await user.type(input, 'Summarize feedback loops{Enter}');
    expect(port.respond).not.toHaveBeenCalled();
    expect(screen.getByTestId('synthesis-consent-modal')).toHaveTextContent(/Consumer ChatGPT via Codex CLI/i);

    // Accept Codex consent.
    await user.click(screen.getByTestId('synthesis-consent-checkbox'));
    await user.click(screen.getByTestId('synthesis-consent-confirm'));
    expect(port.respond).toHaveBeenCalledTimes(1);
    expect(storedConsent?.provider).toBe('codex');

    // Switch provider to OpenAI API while prior consent was for Codex -> must re-gate before sending!
    rerender(
      <InlineSynthesisBar
        contextInput={baseContextInput}
        settings={{ enabled: true, provider: 'openai', model: 'gpt-6.1-sol', effort: 'default' }}
        consent={storedConsent}
        onAcceptConsent={onAcceptConsent}
        port={port}
        onInsertAtCursor={vi.fn()}
        onAppendSection={vi.fn()}
        onCreateEvergreen={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId('synthesis-run-btn'));
    expect(port.respond).toHaveBeenCalledTimes(1);
    const openaiModal = screen.getByTestId('synthesis-consent-modal');
    expect(openaiModal).toHaveTextContent(/OpenAI API \(api\.openai\.com\)/i);
    expect(openaiModal).toHaveTextContent(/store: false/i);
    expect(screen.getByRole('link', { name: 'OpenAI API Data & Enterprise Privacy' })).toHaveAttribute(
      'href',
      'https://openai.com/enterprise-privacy',
    );

    // Switching provider back while consent modal is open cancels the stale prompt safely.
    rerender(
      <InlineSynthesisBar
        contextInput={baseContextInput}
        settings={{ enabled: true, provider: 'codex', model: 'gpt-6.1-sol', effort: 'default' }}
        consent={undefined}
        onAcceptConsent={onAcceptConsent}
        port={port}
        onInsertAtCursor={vi.fn()}
        onAppendSection={vi.fn()}
        onCreateEvergreen={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByTestId('synthesis-consent-modal')).toBeNull();
    expect(port.respond).toHaveBeenCalledTimes(1);

    // Switch back to OpenAI API and confirm -> sends with OpenAI API.
    rerender(
      <InlineSynthesisBar
        contextInput={baseContextInput}
        settings={{ enabled: true, provider: 'openai', model: 'gpt-6.1-sol', effort: 'default' }}
        consent={storedConsent}
        onAcceptConsent={onAcceptConsent}
        port={port}
        onInsertAtCursor={vi.fn()}
        onAppendSection={vi.fn()}
        onCreateEvergreen={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    await user.click(screen.getByTestId('synthesis-preset-evergreen'));
    await user.click(screen.getByTestId('synthesis-consent-checkbox'));
    await user.click(screen.getByTestId('synthesis-consent-confirm'));
    expect(port.respond).toHaveBeenCalledTimes(2);
    expect(port.respond).toHaveBeenLastCalledWith(
      expect.objectContaining({ provider: 'openai' }),
      expect.any(AbortSignal),
    );
    expect(storedConsent?.provider).toBe('openai');
  });

  it('does not send when persisting consent fails', async () => {
    const user = userEvent.setup();
    const port = makeSuccessPort();
    const onAcceptConsent = vi.fn().mockRejectedValue(new Error('Settings file is read-only.'));

    render(
      <InlineSynthesisBar
        contextInput={baseContextInput}
        settings={{ enabled: true, provider: 'openai', model: 'gpt-6.1-sol', effort: 'default' }}
        onAcceptConsent={onAcceptConsent}
        port={port}
        onInsertAtCursor={vi.fn()}
        onAppendSection={vi.fn()}
        onCreateEvergreen={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId('synthesis-preset-neighborhood'));
    await user.click(screen.getByTestId('synthesis-consent-checkbox'));
    await user.click(screen.getByTestId('synthesis-consent-confirm'));

    expect(screen.getByTestId('synthesis-consent-error')).toHaveTextContent('Settings file is read-only.');
    expect(port.respond).not.toHaveBeenCalled();
  });

  it('preserves full Monthly note synthesis scope and accurately discloses whole-month Daily notes before sending', async () => {
    const user = userEvent.setup();
    const port = makeSuccessPort();
    const monthlyPath = 'Monthly/2026-12.md';
    const monthlyFiles: VaultFile[] = [{ path: monthlyPath, kind: 'note' }];
    const monthlyTexts = new Map<string, string>([
      [monthlyPath, '# December 2026\nMonthly themes and reflections.'],
    ]);
    const periodicNotes = new Map<string, string>();
    for (let day = 1; day <= 12; day += 1) {
      const iso = `2026-12-${String(day).padStart(2, '0')}`;
      const path = `Daily/${iso}.md`;
      monthlyFiles.push({ path, kind: 'note' });
      monthlyTexts.set(
        path,
        `> [!tldr]\n> Day ${day} highlight.\n\n### Captures\n- 09:00 Capture ${day} [captured:: ${iso}T09:00:00Z] ^cap-${String(day).padStart(12, '0')}`,
      );
      periodicNotes.set(`day:${iso}`, path);
    }
    const monthlyResolve = linkResolver(monthlyFiles);

    render(
      <InlineSynthesisBar
        contextInput={{
          notePath: monthlyPath,
          noteText: monthlyTexts.get(monthlyPath)!,
          files: monthlyFiles,
          texts: monthlyTexts,
          links: createLinkIndex()(monthlyTexts, monthlyFiles, false, monthlyResolve),
          relationships: createRelationshipIndex()(monthlyTexts, monthlyFiles, monthlyResolve),
          periodicNotes,
          activePeriod: { period: 'month', date: new Date(2026, 11, 1) },
          todayIso: '2026-12-12',
        }}
        settings={{ enabled: true, provider: 'openai', model: 'gpt-6.1-sol', effort: 'default' }}
        port={port}
        onInsertAtCursor={vi.fn()}
        onAppendSection={vi.fn()}
        onCreateEvergreen={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId('synthesis-run-btn'));
    expect(port.respond).not.toHaveBeenCalled();

    const modal = screen.getByTestId('synthesis-consent-modal');
    expect(modal).toHaveTextContent(/Daily notes from the entire active month/i);
    expect(modal).toHaveTextContent(/up to 31 days/i);
    expect(modal).not.toHaveTextContent(/Up to 7 prior Daily notes/i);
    expect(screen.getByTestId('synthesis-consent-source-summary')).toHaveTextContent(/13 sources/i);
    expect(screen.getByTestId('synthesis-consent-source-summary')).toHaveTextContent(/12 Daily notes from the active month/i);

    // After explicit opt-in, Monthly synthesis proceeds with all 12 Daily notes preserved in the payload.
    await user.click(screen.getByTestId('synthesis-consent-checkbox'));
    await user.click(screen.getByTestId('synthesis-consent-confirm'));
    expect(port.respond).toHaveBeenCalledTimes(1);
    const req = (port.respond as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as { input: Array<{ content: string }> };
    const payload = JSON.parse(req.input[0]!.content) as { periodicReflections: unknown[] };
    expect(payload.periodicReflections).toHaveLength(12);
  });
});
