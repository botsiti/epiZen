import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { assistantTranscribe } from '../lib/api';
import {
  createVoiceCloudConsent,
  hasVoiceCloudConsent,
  needsVoiceCloudConsent,
  type CloudVoiceProvider,
  type VoiceCloudConsent,
  type VoiceSettings,
} from '../lib/assistant/voice';
import type { AssistantProvider } from '../lib/assistant/types';

export type VoicePhase = 'idle' | 'requesting' | 'recording' | 'transcribing';
export interface PendingVoiceConsent {
  provider: CloudVoiceProvider;
  model: string;
}

const LIMIT = 20 * 1024 * 1024;

export function useVoice(
  onTranscript: (text: string) => Promise<void>,
  provider: AssistantProvider = 'openai',
  voice?: VoiceSettings,
  transcriber = assistantTranscribe,
  onAcceptVoiceConsent?: (next: VoiceSettings) => Promise<void> | void,
) {
  const [phase, setPhase] = useState<VoicePhase>('idle'), [error, setError] = useState<string>(), [seconds, setSeconds] = useState(0), [canRetry, setCanRetry] = useState(false);
  const [level, setLevel] = useState(0);
  const [seenVoiceConsent, setSeenVoiceConsent] = useState<VoiceCloudConsent | undefined>(voice?.cloudConsent);
  const [acceptedConsent, setAcceptedConsent] = useState<VoiceCloudConsent | undefined>(voice?.cloudConsent);
  if (voice?.cloudConsent !== seenVoiceConsent) {
    setSeenVoiceConsent(voice?.cloudConsent);
    setAcceptedConsent(voice?.cloudConsent);
  }
  const [pendingCloudConsent, setPendingCloudConsent] = useState<PendingVoiceConsent | undefined>();
  const [consentSaving, setConsentSaving] = useState(false);
  const [consentError, setConsentError] = useState<string>();

  const voiceProvider = voice?.provider ?? 'local';
  const voiceModel = voice?.model ?? '';
  if (pendingCloudConsent && (pendingCloudConsent.provider !== voiceProvider || (voiceProvider === 'openrouter' && pendingCloudConsent.model !== voiceModel))) {
    setPendingCloudConsent(undefined);
    setConsentError(undefined);
  }

  const effectiveVoice = useMemo<VoiceSettings>(() => {
    if (voiceProvider === 'local') return { provider: 'local', model: '' };
    const matchingConsent = hasVoiceCloudConsent({ provider: voiceProvider, model: voiceModel, cloudConsent: acceptedConsent }) ? acceptedConsent : undefined;
    return {
      provider: voiceProvider,
      model: voiceModel,
      ...(matchingConsent ? { cloudConsent: matchingConsent } : {}),
    };
  }, [voiceProvider, voiceModel, acceptedConsent]);

  const meter = useRef<{ context: AudioContext; timer: ReturnType<typeof setInterval> } | undefined>(undefined);
  const callback = useRef(onTranscript), alive = useRef(false), recorder = useRef<MediaRecorder | undefined>(undefined), stream = useRef<MediaStream | undefined>(undefined), saved = useRef<Blob | undefined>(undefined), request = useRef<AbortController | undefined>(undefined), timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined), limitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined), generation = useRef(0), recording = useRef(false), sendOnStop = useRef(true);
  useEffect(() => { callback.current = onTranscript; }, [onTranscript]);
  const clearCapture = useCallback(() => {
    if (meter.current) { clearInterval(meter.current.timer); void meter.current.context.close().catch(() => undefined); meter.current = undefined; }
    setLevel(0);
    stream.current?.getTracks().forEach((track) => track.stop()); stream.current = undefined;
    clearInterval(timer.current); clearTimeout(limitTimer.current); recording.current = false;
  }, []);
  const transcribe = useCallback(async (blob: Blob, overrideVoice?: VoiceSettings) => {
    const activeVoice = overrideVoice ?? effectiveVoice;
    if (needsVoiceCloudConsent(activeVoice)) {
      saved.current = blob;
      setError(undefined);
      setConsentError(undefined);
      setPendingCloudConsent({
        provider: activeVoice.provider as CloudVoiceProvider,
        model: activeVoice.model,
      });
      setPhase('idle');
      setCanRetry(true);
      return;
    }
    const token = ++generation.current; request.current?.abort(); const abort = new AbortController(); request.current = abort;
    setError(undefined); setPhase('transcribing'); setCanRetry(false);
    try {
      const text = await transcriber(new Uint8Array(await blob.arrayBuffer()), blob.type, abort.signal, provider, activeVoice);
      if (!alive.current || generation.current !== token) return;
      if (!text.trim()) throw new Error('No speech was detected. Try recording again.');
      // Keep the recording until its transcript has been handed to the lesson.
      await callback.current(text.trim()); saved.current = undefined;
    } catch (error) {
      if (alive.current && generation.current === token && !abort.signal.aborted) { setError(String(error)); setCanRetry(true); }
    } finally { if (alive.current && generation.current === token) setPhase('idle'); }
  }, [provider, effectiveVoice, transcriber]);

  const confirmCloudConsent = useCallback(async () => {
    if (!pendingCloudConsent || consentSaving) return;
    setConsentSaving(true);
    setConsentError(undefined);
    const consent = createVoiceCloudConsent(pendingCloudConsent.provider, pendingCloudConsent.model);
    const nextVoice: VoiceSettings = {
      provider: pendingCloudConsent.provider,
      model: pendingCloudConsent.model,
      cloudConsent: consent,
    };
    try {
      await onAcceptVoiceConsent?.(nextVoice);
      setAcceptedConsent(consent);
      setPendingCloudConsent(undefined);
      if (saved.current) {
        void transcribe(saved.current, nextVoice);
      }
    } catch (err) {
      setConsentError(err instanceof Error ? err.message : 'Couldn’t save your cloud audio consent.');
    } finally {
      setConsentSaving(false);
    }
  }, [pendingCloudConsent, consentSaving, onAcceptVoiceConsent, transcribe]);

  const cancelCloudConsent = useCallback(() => {
    if (consentSaving) return;
    setPendingCloudConsent(undefined);
    setConsentError(undefined);
    setCanRetry(Boolean(saved.current));
  }, [consentSaving]);

  const pauseRecording = useCallback(() => {
    setError(undefined); sendOnStop.current = false;
    if (recorder.current?.state === 'recording') recorder.current.stop();
    else { generation.current++; request.current?.abort(); setPhase('idle'); setCanRetry(Boolean(saved.current)); }
    clearCapture();
  }, [clearCapture]);
  const connection = `${provider}:${voiceProvider}:${voiceModel}`;
  const previousProvider = useRef(connection);
  useEffect(() => { if (previousProvider.current !== connection) { previousProvider.current = connection; pauseRecording(); } }, [connection, pauseRecording]);
  const cancel = useCallback(() => {
    generation.current++; request.current?.abort(); sendOnStop.current = false; setError(undefined);
    setPendingCloudConsent(undefined); setConsentError(undefined);
    if (recorder.current?.state === 'recording') recorder.current.stop();
    saved.current = undefined; setCanRetry(false);
    clearCapture(); setPhase('idle');
  }, [clearCapture]);
  const start = useCallback(async () => {
    if (recording.current) return;
    const token = ++generation.current; request.current?.abort(); setError(undefined); setCanRetry(false); setPhase('requesting');
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') throw new Error('Microphone recording is unavailable in this window. You can still type your response.');
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!alive.current || generation.current !== token) { media.getTracks().forEach((track) => track.stop()); return; }
      stream.current = media;
      // The meter reflects microphone energy, never an invented waveform. Recording works
      // even when Web Audio metering is unavailable.
      if (typeof AudioContext !== 'undefined') {
        try {
          const context = new AudioContext(), analyser = context.createAnalyser(); analyser.fftSize = 256;
          context.createMediaStreamSource(media).connect(analyser);
          void context.resume().catch(() => undefined);
          const samples = new Uint8Array(analyser.fftSize);
          const timer = setInterval(() => { analyser.getByteTimeDomainData(samples); const energy = Math.sqrt(samples.reduce((sum, value) => sum + ((value - 128) / 128) ** 2, 0) / samples.length); if (alive.current) setLevel(Math.min(1, energy * 5)); }, 80);
          meter.current = { context, timer };
        } catch { /* The recorder remains usable without an audio meter. */ }
      }
      const mime = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'].find((type) => MediaRecorder.isTypeSupported(type));
      if (!mime) throw new Error('This microphone format is unsupported. You can still type your response.');
      const device = new MediaRecorder(media, { mimeType: mime }); recorder.current = device;
      const chunks: Blob[] = []; let bytes = 0; sendOnStop.current = true;
      device.ondataavailable = (event) => {
        if (!alive.current || generation.current !== token) return;
        if (!event.data.size) return;
        bytes += event.data.size;
        if (bytes > LIMIT) { sendOnStop.current = false; setError('The recording reached 20 MB. Please record a shorter message.'); device.stop(); return; }
        chunks.push(event.data);
      };
      device.onerror = () => { if (!alive.current || generation.current !== token) return; sendOnStop.current = false; clearCapture(); setError('The microphone stopped unexpectedly. Try again.'); setPhase('idle'); };
      device.onstop = () => {
        if (!alive.current || generation.current !== token) return;
        clearCapture();
        const blob = new Blob(chunks, { type: device.mimeType || mime }); saved.current = blob;
        if (sendOnStop.current && blob.size) void transcribe(blob);
        else { setPhase('idle'); setCanRetry(blob.size > 0); }
      };
      device.start(1000); recording.current = true; setSeconds(0); setPhase('recording');
      const started = Date.now(); timer.current = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 1000);
      limitTimer.current = setTimeout(() => { if (device.state === 'recording') device.stop(); }, 5 * 60_000);
    } catch (error) {
      if (alive.current && generation.current === token) { clearCapture(); setError(error instanceof DOMException && error.name === 'NotAllowedError' ? 'Microphone access was declined. Allow Epizen in macOS Privacy & Security → Microphone, or type your message.' : String(error)); setPhase('idle'); }
    }
  }, [clearCapture, transcribe]);
  const stop = useCallback(() => { if (recorder.current?.state === 'recording') recorder.current.stop(); }, []);
  const retry = useCallback(() => { if (saved.current) void transcribe(saved.current); }, [transcribe]);
  const dispose = useCallback(() => { alive.current = false; generation.current++; request.current?.abort(); sendOnStop.current = false; if (recorder.current?.state === 'recording') recorder.current.stop(); clearCapture(); }, [clearCapture]);
  useEffect(() => { alive.current = true; return dispose; }, [dispose]);
  return {
    level,
    phase,
    error,
    seconds,
    canRetry,
    pendingCloudConsent,
    consentSaving,
    consentError,
    start,
    stop,
    pauseRecording,
    cancel,
    retry,
    confirmCloudConsent,
    cancelCloudConsent,
  };
}
