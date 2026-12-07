import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { newConversation } from '../../lib/assistant/conversation';
import { DEFAULT_ASSISTANT, type ChatMessage } from '../../lib/assistant/types';
import { AssistantPanel } from './AssistantPanel';
import type { AssistantController, AssistantSnapshot } from './controller';
import type { VoiceControls } from './useVoice';

const markdownRenders = vi.hoisted(() => ({ count: 0 }));

vi.mock('react-markdown', () => ({
  default: ({ children }: { children: string }) => {
    markdownRenders.count += 1;
    return <p>{children}</p>;
  },
}));

vi.mock('./Spike', () => ({
  Spike: () => <span data-testid="spike-mark" />,
}));

beforeEach(() => {
  markdownRenders.count = 0;
});

function makeController(setDraft = vi.fn()): AssistantController {
  return {
    setDraft,
    send: vi.fn(),
    stop: vi.fn(),
    newChat: vi.fn(),
    select: vi.fn(),
    exportConversation: vi.fn(),
    checkConnection: vi.fn(),
    load: vi.fn(),
    review: vi.fn(),
    resume: vi.fn(),
    finishInterrupted: vi.fn(),
  } as unknown as AssistantController;
}

function makeVoice(overrides: Partial<VoiceControls> = {}): VoiceControls {
  return {
    level: 0,
    phase: 'idle',
    error: undefined,
    seconds: 0,
    canRetry: false,
    start: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn(),
    pauseRecording: vi.fn(),
    cancel: vi.fn(),
    retry: vi.fn(),
    speak: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

it('keeps earlier messages rendered while typing and updates speech controls when recording starts', () => {
  const controller = makeController();
  const speak = vi.fn().mockResolvedValue(undefined);
  const pauseRecording = vi.fn();
  const baseVoice = makeVoice({ speak, pauseRecording });
  const messages: ChatMessage[] = [
    { id: 'm1', role: 'user', text: 'Hello Spike', created: '2026-11-08T10:00:00Z' },
    { id: 'm2', role: 'assistant', text: 'Ready to help with your notes.', created: '2026-11-08T10:00:02Z' },
  ];
  const baseThread = { ...newConversation('/copy'), messages, draft: '' };
  const baseSnapshot: AssistantSnapshot = {
    thread: baseThread,
    conversations: [],
    loaded: true,
    configured: true,
    busy: false,
    switching: false,
  };
  const onSaveSettings = vi.fn().mockResolvedValue(undefined);
  const onOpenNote = vi.fn();
  const onClose = vi.fn();

  const view = render(
    <AssistantPanel
      controller={controller}
      snapshot={baseSnapshot}
      settings={{ ...DEFAULT_ASSISTANT, enabled: true }}
      profileExists={false}
      voice={baseVoice}
      onSaveSettings={onSaveSettings}
      onOpenNote={onOpenNote}
      onClose={onClose}
    />,
  );

  expect(markdownRenders.count).toBe(2);
  expect(screen.getByRole('button', { name: 'Read aloud' })).toBeEnabled();

  view.rerender(
    <AssistantPanel
      controller={controller}
      snapshot={{ ...baseSnapshot, thread: { ...baseThread, draft: 'A new question' } }}
      settings={{ ...DEFAULT_ASSISTANT, enabled: true }}
      profileExists={false}
      voice={baseVoice}
      onSaveSettings={onSaveSettings}
      onOpenNote={onOpenNote}
      onClose={onClose}
    />,
  );
  expect(markdownRenders.count).toBe(2);

  view.rerender(
    <AssistantPanel
      controller={controller}
      snapshot={{ ...baseSnapshot, thread: { ...baseThread, draft: 'A new question...' } }}
      settings={{ ...DEFAULT_ASSISTANT, enabled: true }}
      profileExists={false}
      voice={{ ...baseVoice, phase: 'recording', seconds: 4 }}
      onSaveSettings={onSaveSettings}
      onOpenNote={onOpenNote}
      onClose={onClose}
    />,
  );
  expect(screen.getByRole('button', { name: 'Read aloud' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Send voice message' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('status')).toHaveTextContent('Listening · 4s');
});

it('shows calm /language and /english slash suggestions when language is enabled and draft starts with /l or /e', async () => {
  const user = userEvent.setup();
  const setDraft = vi.fn();
  const controller = makeController(setDraft);

  const thread = { ...newConversation('/copy'), draft: '/e' };
  const snapshot: AssistantSnapshot = {
    thread,
    conversations: [],
    loaded: true,
    configured: true,
    busy: false,
    switching: false,
  };

  const features = { periodic: true, cbt: true, quests: true, library: true, calendar: true, language: true };
  const view = render(
    <AssistantPanel
      controller={controller}
      snapshot={snapshot}
      settings={{ ...DEFAULT_ASSISTANT, enabled: true }}
      features={features}
      profileExists={false}
      voice={makeVoice()}
      onSaveSettings={vi.fn().mockResolvedValue(undefined)}
      onOpenNote={vi.fn()}
      onClose={vi.fn()}
    />,
  );

  expect(screen.getByRole('group', { name: 'Language commands' })).toBeVisible();
  expect(screen.getByRole('button', { name: '/language' })).toBeVisible();
  expect(screen.getByRole('button', { name: '/english check' })).toBeVisible();
  expect(screen.getByRole('button', { name: '/english test' })).toBeVisible();

  await user.click(screen.getByRole('button', { name: '/english write an essay about...' }));
  expect(setDraft).toHaveBeenCalledWith('/english write an essay about ');

  view.rerender(
    <AssistantPanel
      controller={controller}
      snapshot={snapshot}
      settings={{ ...DEFAULT_ASSISTANT, enabled: true }}
      features={{ ...features, language: false }}
      profileExists={false}
      voice={makeVoice()}
      onSaveSettings={vi.fn().mockResolvedValue(undefined)}
      onOpenNote={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  expect(screen.queryByRole('group', { name: 'Language commands' })).not.toBeInTheDocument();
});
