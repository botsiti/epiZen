import { captureEnrichYoutube, type YoutubeEnrichment } from './api';
import { validateExternalUrl, vaultImagePath, youtubeVideoId } from './dailyActivity';

/** Upper bound on waiting for YouTube oEmbed + thumbnail caching during capture save. */
export const YOUTUBE_ENRICH_TIMEOUT_MS = 4500;

export interface CaptureYoutubeInput {
  url?: string;
  urlTitle?: string;
  text?: string;
}

export interface CaptureYoutubeResult {
  url?: string;
  urlTitle?: string;
  text?: string;
  thumb?: string;
  channel?: string;
}

export interface EnrichYoutubeOptions {
  enabled: boolean;
  root: string;
  timeoutMs?: number;
  enrich?: (input: string, root: string) => Promise<YoutubeEnrichment>;
}

const BARE_URL = /\b(https?:\/\/[^\s<>()]+)\b/i;

function detectYoutubeTarget(input: CaptureYoutubeInput): {
  videoId: string;
  bareUrl?: string;
  textIsOnlyUrl: boolean;
} | undefined {
  const rawUrl = input.url?.trim();
  if (rawUrl) {
    const valid = validateExternalUrl(rawUrl);
    const id = valid ? youtubeVideoId(valid) : undefined;
    if (id) return { videoId: id, textIsOnlyUrl: false };
    return undefined;
  }
  const rawText = input.text?.trim();
  if (!rawText) return undefined;
  const match = BARE_URL.exec(rawText);
  if (!match) return undefined;
  const cleaned = match[1]!.replace(/[.,;:!?]+$/, '');
  const valid = validateExternalUrl(cleaned);
  const id = valid ? youtubeVideoId(valid) : undefined;
  if (!id || !valid) return undefined;
  return {
    videoId: id,
    bareUrl: valid,
    textIsOnlyUrl: rawText === cleaned,
  };
}

function cleanText(raw?: string): string | undefined {
  const trimmed = raw?.replace(/\s+/g, ' ').trim();
  return trimmed || undefined;
}

async function withBoundedWait<T>(promise: Promise<T>, timeoutMs: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Enriches a user-triggered capture draft with YouTube oEmbed title, channel and locally cached
 * thumbnail path when enabled. Never runs on render or in the background, and degrades cleanly
 * on offline/network/timeout errors so saving a capture is never blocked.
 */
export async function enrichCaptureWithYoutube(
  input: CaptureYoutubeInput,
  options: EnrichYoutubeOptions,
): Promise<CaptureYoutubeResult> {
  const passthrough: CaptureYoutubeResult = {
    url: input.url,
    urlTitle: input.urlTitle,
    text: input.text,
  };
  if (!options.enabled) return passthrough;

  const target = detectYoutubeTarget(input);
  if (!target) return passthrough;

  const fetcher = options.enrich ?? captureEnrichYoutube;
  const timeoutMs = options.timeoutMs ?? YOUTUBE_ENRICH_TIMEOUT_MS;

  let enriched: YoutubeEnrichment | undefined;
  try {
    enriched = await withBoundedWait(
      Promise.resolve().then(() => fetcher(target.videoId, options.root)),
      timeoutMs,
    );
  } catch {
    return passthrough;
  }
  if (!enriched) return passthrough;

  const title = cleanText(enriched.title);
  const channel = cleanText(enriched.authorName);
  const thumb = enriched.thumbPath ? vaultImagePath(enriched.thumbPath) : undefined;
  if (!title && !channel && !thumb) return passthrough;

  if (target.textIsOnlyUrl && target.bareUrl) {
    return {
      url: target.bareUrl,
      urlTitle: cleanText(input.urlTitle) ?? title,
      text: '',
      thumb,
      channel,
    };
  }

  return {
    url: input.url,
    urlTitle: cleanText(input.urlTitle) ?? (input.url?.trim() ? title : undefined),
    text: input.text,
    thumb,
    channel,
  };
}
