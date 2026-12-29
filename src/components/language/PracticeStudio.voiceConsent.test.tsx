import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assistantTranscribe, openExternalUrl } from '../../lib/api';
import type { VoiceSettings } from '../../lib/assistant/voice';
import { DEFAULT_LANGUAGE_SETTINGS, type LanguageLesson } from '../../lib/language';
import { PracticeStudio } from './PracticeStudio';

vi.mock('../../lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/api')>();
  return {
    ...actual,
    assistantTranscribe: vi.fn(),
    openExternalUrl: vi.fn(() => Promise.resolve()),
  };
});

class FakeMediaRecorder {
  static isTypeSupported = vi.fn((type: string) => type === 'audio/webm');
  state: 'inactive' | 'recording' = 'inactive';
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onerror: (() => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(_stream: MediaStream, opts?: { mimeType?: string }) {
    this.mimeType = opts?.mimeType ?? 'audio/webm';
  }
  start() { this.state = 'recording'; }
  stop() {
    if (this.state !== 'recording') return;
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: this.mimeType }) });
    this.onstop?.();
  }
}

const speakingLesson: LanguageLesson = {
  path: 'English/Lessons/2026-12-29 Speaking.md',
  language: 'en',
  date: '2026-12-29',
  mode: 'speaking',
  strand: 'meaning-focused-output',
  title: 'Speaking practice',
  topic: 'Calm software',
  cefrTarget: 'B2',
  status: 'draft',
  prompt: 'Describe how calm tools protect deep focus.',
  response: '',
  wordCount: 0,
  targetConcepts: [],
  pushedOutputTargets: [],
  drills: [],
};

describe('PracticeStudio cloud audio consent modal', () => {
  const originalMediaDevices = navigator.mediaDevices;
  const originalMediaRecorder = globalThis.MediaRecorder;

  beforeEach(() => {
    vi.mocked(assistantTranscribe).mockReset();
    vi.mocked(openExternalUrl).mockClear();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(() => Promise.resolve({ getTracks: () => [{ stop: vi.fn() }] } as unknown as MediaStream)),
      },
    });
    Object.defineProperty(globalThis, 'MediaRecorder', {
      configurable: true,
      value: FakeMediaRecorder,
    });
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: originalMediaDevices });
    Object.defineProperty(globalThis, 'MediaRecorder', { configurable: true, value: originalMediaRecorder });
  });

  it('gates cloud audio upload behind a dialog naming OpenRouter and upstream model, links privacy policy, and uploads only after opt-in', async () => {
    const user = userEvent.setup();
    vi.mocked(assistantTranscribe).mockResolvedValue('Calm software minimizes interruptions.');
    const onAcceptVoiceConsent = vi.fn<(next: VoiceSettings) => Promise<void>>().mockResolvedValue(undefined);
    const onChangeLesson = vi.fn();

    render(
      <PracticeStudio
        lesson={speakingLesson}
        existsOnDisk={false}
        settings={DEFAULT_LANGUAGE_SETTINGS}
        aiConfig={{ enabled: true, provider: 'codex', model: 'gpt-6.1-sol', effort: 'default' }}
        voiceSettings={{ provider: 'openrouter', model: 'microsoft/mai-transcribe-2' }}
        onAcceptVoiceConsent={onAcceptVoiceConsent}
        showStudyNotes={false}
        appendedIssueIds={new Set()}
        onChangeLesson={onChangeLesson}
        onSaveDraft={vi.fn().mockResolvedValue(undefined)}
        onFinishAndCheck={vi.fn().mockResolvedValue(undefined)}
        onRetryAiCheck={vi.fn().mockResolvedValue(undefined)}
        onCancelAi={vi.fn()}
        onRecoverConflict={vi.fn().mockResolvedValue(undefined)}
        onDismissConflict={vi.fn()}
        onOpenNote={vi.fn()}
        onOpenStudyNoteSheet={vi.fn()}
        onAppendToStudyNote={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId('speaking-record'));
    await user.click(screen.getByTestId('speaking-send'));

    // Must NOT upload before consent.
    expect(assistantTranscribe).not.toHaveBeenCalled();
    const modal = screen.getByTestId('voice-cloud-consent-modal');
    expect(modal).toHaveAttribute('aria-modal', 'true');
    expect(modal).toHaveTextContent(/OpenRouter \(openrouter\.ai\)/i);
    expect(modal).toHaveTextContent(/microsoft\/mai-transcribe-2/i);
    expect(modal).toHaveTextContent(/20 MB/i);

    const privacyLink = screen.getByRole('link', { name: 'OpenRouter Privacy Policy' });
    expect(privacyLink).toHaveAttribute('href', 'https://openrouter.ai/privacy');
    await user.click(privacyLink);
    expect(openExternalUrl).toHaveBeenCalledWith('https://openrouter.ai/privacy');

    // Confirm starts disabled until explicit opt-in checkbox is checked.
    expect(screen.getByTestId('voice-consent-confirm')).toBeDisabled();

    // Escape cancels safely with zero uploads.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('voice-cloud-consent-modal')).toBeNull();
    expect(assistantTranscribe).not.toHaveBeenCalled();

    // Retry re-opens consent; checking opt-in and confirming persists consent and uploads.
    await user.click(screen.getByTestId('speaking-retry'));
    await user.click(screen.getByTestId('voice-consent-checkbox'));
    expect(screen.getByTestId('voice-consent-confirm')).toBeEnabled();
    await user.click(screen.getByTestId('voice-consent-confirm'));

    expect(onAcceptVoiceConsent).toHaveBeenCalledTimes(1);
    const savedVoice = onAcceptVoiceConsent.mock.calls[0]?.[0];
    expect(savedVoice?.provider).toBe('openrouter');
    expect(savedVoice?.model).toBe('microsoft/mai-transcribe-2');
    expect(savedVoice?.cloudConsent?.provider).toBe('openrouter');
    expect(savedVoice?.cloudConsent?.version).toBe(1);
    expect(savedVoice?.cloudConsent?.model).toBe('microsoft/mai-transcribe-2');
    expect(assistantTranscribe).toHaveBeenCalledTimes(1);
    expect(onChangeLesson).toHaveBeenCalledWith(expect.objectContaining({
      response: 'Calm software minimizes interruptions.',
    }));
  });
});
