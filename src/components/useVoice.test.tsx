import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createVoiceCloudConsent, type VoiceSettings } from '../lib/assistant/voice';
import type { AssistantProvider } from '../lib/assistant/types';
import { useVoice } from './useVoice';

type Transcriber = (
  audio: Uint8Array,
  mime: string,
  signal?: AbortSignal,
  provider?: AssistantProvider,
  voice?: VoiceSettings,
) => Promise<string>;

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

  start() {
    this.state = 'recording';
  }

  stop() {
    if (this.state !== 'recording') return;
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3, 4])], { type: this.mimeType }) });
    this.onstop?.();
  }
}

function VoiceHarness({
  provider = 'openai',
  voice,
  transcriber,
  onTranscript,
  onAcceptVoiceConsent,
}: {
  provider?: AssistantProvider;
  voice?: VoiceSettings;
  transcriber: Transcriber;
  onTranscript: (text: string) => Promise<void>;
  onAcceptVoiceConsent?: (next: VoiceSettings) => Promise<void> | void;
}) {
  const hook = useVoice(onTranscript, provider, voice, transcriber, onAcceptVoiceConsent);
  return (
    <div>
      <span data-testid="phase">{hook.phase}</span>
      <span data-testid="pending">{hook.pendingCloudConsent ? `${hook.pendingCloudConsent.provider}:${hook.pendingCloudConsent.model}` : 'none'}</span>
      <span data-testid="consent-error">{hook.consentError ?? ''}</span>
      <span data-testid="can-retry">{String(hook.canRetry)}</span>
      <button type="button" onClick={() => void hook.start()}>start</button>
      <button type="button" onClick={hook.stop}>stop</button>
      <button type="button" onClick={hook.retry}>retry</button>
      <button type="button" onClick={() => void hook.confirmCloudConsent()}>confirm</button>
      <button type="button" onClick={hook.cancelCloudConsent}>cancel-consent</button>
    </div>
  );
}

describe('useVoice defaults and first-use cloud audio consent', () => {
  const originalMediaDevices = navigator.mediaDevices;
  const originalMediaRecorder = globalThis.MediaRecorder;

  beforeEach(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(() =>
          Promise.resolve({
            getTracks: () => [{ stop: vi.fn() }],
          } as unknown as MediaStream),
        ),
      },
    });
    Object.defineProperty(globalThis, 'MediaRecorder', {
      configurable: true,
      value: FakeMediaRecorder,
    });
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: originalMediaDevices,
    });
    Object.defineProperty(globalThis, 'MediaRecorder', {
      configurable: true,
      value: originalMediaRecorder,
    });
  });

  it('defaults omitted voice settings to local on-device transcription even when assistant provider is openai', async () => {
    const user = userEvent.setup();
    const transcriber = vi.fn<Transcriber>().mockResolvedValue('Local transcript');
    const onTranscript = vi.fn().mockResolvedValue(undefined);

    render(<VoiceHarness provider="openai" transcriber={transcriber} onTranscript={onTranscript} />);
    await user.click(screen.getByText('start'));
    await user.click(screen.getByText('stop'));

    expect(screen.getByTestId('pending')).toHaveTextContent('none');
    expect(transcriber).toHaveBeenCalledTimes(1);
    expect(transcriber.mock.calls[0]?.[4]).toEqual({ provider: 'local', model: '' });
    expect(onTranscript).toHaveBeenCalledWith('Local transcript');
  });

  it('gates first cloud upload behind explicit consent, cancels safely, and re-gates on recipient switch', async () => {
    const user = userEvent.setup();
    const transcriber = vi.fn<Transcriber>().mockResolvedValue('Cloud transcript');
    const onTranscript = vi.fn().mockResolvedValue(undefined);
    let savedVoice: VoiceSettings = { provider: 'openai', model: 'gpt-transcribe' };
    const onAcceptVoiceConsent = vi.fn((next: VoiceSettings) => {
      savedVoice = next;
      return Promise.resolve();
    });

    const { rerender } = render(
      <VoiceHarness
        provider="openai"
        voice={savedVoice}
        transcriber={transcriber}
        onTranscript={onTranscript}
        onAcceptVoiceConsent={onAcceptVoiceConsent}
      />,
    );

    // Stopping a recording on unconsented OpenAI cloud must NOT upload yet.
    await user.click(screen.getByText('start'));
    await user.click(screen.getByText('stop'));
    expect(transcriber).not.toHaveBeenCalled();
    expect(onAcceptVoiceConsent).not.toHaveBeenCalled();
    expect(screen.getByTestId('pending')).toHaveTextContent('openai:gpt-transcribe');

    // Cancelling consent keeps the recording locally without uploading.
    await user.click(screen.getByText('cancel-consent'));
    expect(screen.getByTestId('pending')).toHaveTextContent('none');
    expect(screen.getByTestId('can-retry')).toHaveTextContent('true');
    expect(transcriber).not.toHaveBeenCalled();

    // Retry re-opens consent; confirming persists consent and immediately uploads with cloudConsent.
    await user.click(screen.getByText('retry'));
    expect(screen.getByTestId('pending')).toHaveTextContent('openai:gpt-transcribe');
    await user.click(screen.getByText('confirm'));

    expect(onAcceptVoiceConsent).toHaveBeenCalledTimes(1);
    const accepted = onAcceptVoiceConsent.mock.calls[0]?.[0];
    expect(accepted?.provider).toBe('openai');
    expect(accepted?.model).toBe('gpt-transcribe');
    expect(accepted?.cloudConsent?.provider).toBe('openai');
    expect(accepted?.cloudConsent?.version).toBe(1);
    expect(transcriber).toHaveBeenCalledTimes(1);
    expect(transcriber.mock.calls[0]?.[4]).toMatchObject({
      provider: 'openai',
      cloudConsent: { provider: 'openai', version: 1 },
    });
    expect(onTranscript).toHaveBeenCalledWith('Cloud transcript');

    // Switching voice provider to OpenRouter (even if OpenAI was previously consented) must re-gate!
    rerender(
      <VoiceHarness
        provider="codex"
        voice={{
          provider: 'openrouter',
          model: 'microsoft/mai-transcribe-2',
          cloudConsent: createVoiceCloudConsent('openai') as unknown as VoiceSettings['cloudConsent'],
        }}
        transcriber={transcriber}
        onTranscript={onTranscript}
        onAcceptVoiceConsent={onAcceptVoiceConsent}
      />,
    );
    await user.click(screen.getByText('start'));
    await user.click(screen.getByText('stop'));
    expect(transcriber).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('pending')).toHaveTextContent('openrouter:microsoft/mai-transcribe-2');
  });

  it('never uploads when saving cloud audio consent fails', async () => {
    const user = userEvent.setup();
    const transcriber = vi.fn<Transcriber>().mockResolvedValue('Should not happen');
    const onAcceptVoiceConsent = vi.fn().mockRejectedValue(new Error('Disk full'));

    render(
      <VoiceHarness
        provider="codex"
        voice={{ provider: 'openrouter', model: 'openai/whisper-1' }}
        transcriber={transcriber}
        onTranscript={vi.fn()}
        onAcceptVoiceConsent={onAcceptVoiceConsent}
      />,
    );

    await user.click(screen.getByText('start'));
    await user.click(screen.getByText('stop'));
    await user.click(screen.getByText('confirm'));

    expect(screen.getByTestId('consent-error')).toHaveTextContent('Disk full');
    expect(transcriber).not.toHaveBeenCalled();
  });

  it('re-prompts before upload when OpenRouter consent is unscoped or bound to a different model', async () => {
    const user = userEvent.setup();
    const transcriber = vi.fn<Transcriber>().mockResolvedValue('OpenRouter transcript');
    const onTranscript = vi.fn().mockResolvedValue(undefined);
    const onAcceptVoiceConsent = vi.fn<(next: VoiceSettings) => Promise<void>>().mockResolvedValue(undefined);

    const whisperConsent = createVoiceCloudConsent('openrouter', 'openai/whisper-1');

    // 1. Legacy/unscoped OpenRouter grant (no model) must re-prompt before uploading.
    const { rerender } = render(
      <VoiceHarness
        provider="codex"
        voice={{
          provider: 'openrouter',
          model: 'openai/whisper-1',
          cloudConsent: { provider: 'openrouter', version: 1, acceptedAt: '2026-12-29T12:00:00.000Z' },
        }}
        transcriber={transcriber}
        onTranscript={onTranscript}
        onAcceptVoiceConsent={onAcceptVoiceConsent}
      />,
    );
    await user.click(screen.getByText('start'));
    await user.click(screen.getByText('stop'));
    expect(transcriber).not.toHaveBeenCalled();
    expect(screen.getByTestId('pending')).toHaveTextContent('openrouter:openai/whisper-1');

    // 2. Grant bound to openai/whisper-1 uploads cleanly for openai/whisper-1.
    rerender(
      <VoiceHarness
        provider="codex"
        voice={{ provider: 'openrouter', model: 'openai/whisper-1', cloudConsent: whisperConsent }}
        transcriber={transcriber}
        onTranscript={onTranscript}
        onAcceptVoiceConsent={onAcceptVoiceConsent}
      />,
    );
    await user.click(screen.getByText('start'));
    await user.click(screen.getByText('stop'));
    expect(transcriber).toHaveBeenCalledTimes(1);

    // 3. Switching to microsoft/mai-transcribe-2 invalidates the whisper-1 grant and re-prompts before upload.
    rerender(
      <VoiceHarness
        provider="codex"
        voice={{ provider: 'openrouter', model: 'microsoft/mai-transcribe-2', cloudConsent: whisperConsent }}
        transcriber={transcriber}
        onTranscript={onTranscript}
        onAcceptVoiceConsent={onAcceptVoiceConsent}
      />,
    );
    await user.click(screen.getByText('start'));
    await user.click(screen.getByText('stop'));
    expect(transcriber).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('pending')).toHaveTextContent('openrouter:microsoft/mai-transcribe-2');

    await user.click(screen.getByText('confirm'));
    expect(onAcceptVoiceConsent).toHaveBeenCalledTimes(1);
    const saved = onAcceptVoiceConsent.mock.calls[0]?.[0];
    expect(saved?.cloudConsent?.provider).toBe('openrouter');
    expect(saved?.cloudConsent?.model).toBe('microsoft/mai-transcribe-2');
    expect(transcriber).toHaveBeenCalledTimes(2);
  });
});
