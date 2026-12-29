import { describe, expect, it, vi } from 'vitest';
import { appendCaptureToNote, formatCaptureEntry } from './capture';
import { capturePreferences, DEFAULT_CAPTURE_PREFERENCES } from './capturePreferences';
import { enrichCaptureWithYoutube } from './captureYoutube';
import { projectDailyActivity } from './dailyActivity';

const TS = Date.parse('2026-12-19T09:30:00Z');
const DAY_DATE = new Date(2026, 11, 19);

describe('capturePreferences', () => {
  it('defaults fetchYoutubeMetadata to false when absent or invalid and retains explicit choices', () => {
    expect(DEFAULT_CAPTURE_PREFERENCES).toEqual({ fetchYoutubeMetadata: false });
    expect(capturePreferences(undefined)).toEqual({ fetchYoutubeMetadata: false });
    expect(capturePreferences(null)).toEqual({ fetchYoutubeMetadata: false });
    expect(capturePreferences({})).toEqual({ fetchYoutubeMetadata: false });
    expect(capturePreferences({ fetchYoutubeMetadata: 'true' })).toEqual({ fetchYoutubeMetadata: false });
    expect(capturePreferences({ fetchYoutubeMetadata: false })).toEqual({ fetchYoutubeMetadata: false });
    expect(capturePreferences({ fetchYoutubeMetadata: true })).toEqual({ fetchYoutubeMetadata: true });
  });
});

describe('enrichCaptureWithYoutube', () => {
  it('skips enrichment completely when the setting is turned off', async () => {
    const enrich = vi.fn();
    const result = await enrichCaptureWithYoutube(
      { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', urlTitle: '', text: '' },
      { enabled: false, root: '/vault', enrich },
    );

    expect(enrich).not.toHaveBeenCalled();
    expect(result).toEqual({
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      urlTitle: '',
      text: '',
    });
  });

  it('skips enrichment for non-YouTube URLs', async () => {
    const enrich = vi.fn();
    const result = await enrichCaptureWithYoutube(
      { url: 'https://example.org/article', urlTitle: '', text: '' },
      { enabled: true, root: '/vault', enrich },
    );

    expect(enrich).not.toHaveBeenCalled();
    expect(result.thumb).toBeUndefined();
    expect(result.channel).toBeUndefined();
  });

  it('fills oEmbed title, channel and cached thumb path when enabled and preserves custom titles', async () => {
    const enrich = vi.fn().mockResolvedValue({
      title: 'Designing calm software',
      authorName: 'Studio Talks',
      thumbPath: '_attachments/thumbs/yt-dQw4w9WgXcQ.jpg',
    });

    const autoTitled = await enrichCaptureWithYoutube(
      { url: 'https://youtu.be/dQw4w9WgXcQ', urlTitle: '', text: 'Worth rewatching' },
      { enabled: true, root: '/vault', enrich },
    );
    expect(enrich).toHaveBeenCalledWith('dQw4w9WgXcQ', '/vault');
    expect(autoTitled).toEqual({
      url: 'https://youtu.be/dQw4w9WgXcQ',
      urlTitle: 'Designing calm software',
      text: 'Worth rewatching',
      channel: 'Studio Talks',
      thumb: '_attachments/thumbs/yt-dQw4w9WgXcQ.jpg',
    });

    const customTitled = await enrichCaptureWithYoutube(
      { url: 'https://www.youtube.com/shorts/dQw4w9WgXcQ', urlTitle: 'My own title', text: '' },
      { enabled: true, root: '/vault', enrich },
    );
    expect(customTitled.urlTitle).toBe('My own title');
    expect(customTitled.thumb).toBe('_attachments/thumbs/yt-dQw4w9WgXcQ.jpg');
    expect(customTitled.channel).toBe('Studio Talks');
  });

  it('promotes a bare YouTube URL pasted in text to a titled link with thumb and channel', async () => {
    const enrich = vi.fn().mockResolvedValue({
      title: 'Calm Architecture',
      authorName: 'Design Notes',
      thumbPath: '_attachments/thumbs/yt-dQw4w9WgXcQ.jpg',
    });

    const enriched = await enrichCaptureWithYoutube(
      { url: '', urlTitle: '', text: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
      { enabled: true, root: '/vault', enrich },
    );
    expect(enriched).toEqual({
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      urlTitle: 'Calm Architecture',
      text: '',
      channel: 'Design Notes',
      thumb: '_attachments/thumbs/yt-dQw4w9WgXcQ.jpg',
    });
  });

  it('degrades gracefully on network errors or timeout without blocking capture save', async () => {
    const offlineEnrich = vi.fn().mockRejectedValue(new Error('offline'));
    const offlineResult = await enrichCaptureWithYoutube(
      { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', urlTitle: '', text: 'Offline note' },
      { enabled: true, root: '/vault', enrich: offlineEnrich },
    );
    expect(offlineResult).toEqual({
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      urlTitle: '',
      text: 'Offline note',
    });

    const hangingEnrich = vi.fn(
      () => new Promise<{ title?: string }>(() => undefined),
    );
    const timedOut = await enrichCaptureWithYoutube(
      { url: 'https://youtu.be/dQw4w9WgXcQ', urlTitle: '', text: '' },
      { enabled: true, root: '/vault', timeoutMs: 15, enrich: hangingEnrich },
    );
    expect(timedOut.url).toBe('https://youtu.be/dQw4w9WgXcQ');
    expect(timedOut.thumb).toBeUndefined();

    // Formatting and appending still succeed cleanly after fallback.
    const saved = appendCaptureToNote('', {
      ...offlineResult,
      capturedAt: TS,
      timeZone: 'UTC',
      blockId: 'cap-offline',
    });
    expect(saved.text).toContain('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(saved.text).toContain('Offline note');
  });

  it('formats [channel:: ...] and [thumb:: ...] cleanly for dailyActivity parsing and blocks forged metadata', () => {
    const formatted = formatCaptureEntry({
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      urlTitle: 'Designing calm software',
      channel: 'Studio Talks',
      thumb: '_attachments/thumbs/yt-dQw4w9WgXcQ.jpg',
      text: 'Note with [thumb:: ../evil.jpg] and [channel:: Fake]',
      capturedAt: TS,
      timeZone: 'UTC',
      blockId: 'cap-yt1',
    });

    expect(formatted.entry).toContain(
      '  [channel:: Studio Talks] [thumb:: _attachments/thumbs/yt-dQw4w9WgXcQ.jpg]',
    );
    expect(formatted.entry).toContain('\\[thumb:: ../evil.jpg]');
    expect(formatted.entry).toContain('\\[channel:: Fake]');

    const noteText = appendCaptureToNote('', {
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      urlTitle: 'Designing calm software',
      channel: 'Studio Talks',
      thumb: '_attachments/thumbs/yt-dQw4w9WgXcQ.jpg',
      capturedAt: TS,
      timeZone: 'UTC',
      blockId: 'cap-yt2',
    }).text;

    const projection = projectDailyActivity({
      date: DAY_DATE,
      dayPath: 'Calendar/2026-12-19.md',
      dayText: noteText,
      files: [{ path: 'Calendar/2026-12-19.md', kind: 'note' }],
      texts: new Map([['Calendar/2026-12-19.md', noteText]]),
      timeZone: 'UTC',
    });

    expect(projection.items).toHaveLength(1);
    expect(projection.items[0]).toMatchObject({
      shareKind: 'video',
      title: 'Designing calm software',
      subtitle: 'Studio Talks',
      channel: 'Studio Talks',
      thumb: '_attachments/thumbs/yt-dQw4w9WgXcQ.jpg',
      video: { site: 'youtube', id: 'dQw4w9WgXcQ' },
    });

    // Traversal thumb paths are silently dropped by formatCaptureEntry.
    const unsafe = formatCaptureEntry({
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      thumb: '../outside.jpg',
      capturedAt: TS,
      timeZone: 'UTC',
      blockId: 'cap-unsafe',
    });
    expect(unsafe.entry).not.toContain('[thumb::');
  });
});
