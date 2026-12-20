export interface CapturePreferences {
  fetchYoutubeMetadata: boolean;
}

export const DEFAULT_CAPTURE_PREFERENCES: CapturePreferences = {
  fetchYoutubeMetadata: true,
};

export function capturePreferences(value?: unknown): CapturePreferences {
  const stored = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  return {
    fetchYoutubeMetadata: stored.fetchYoutubeMetadata !== false,
  };
}
