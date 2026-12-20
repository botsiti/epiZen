import { render, screen, within } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { VaultFile } from '../../lib/api';
import { appendCaptureToNote } from '../../lib/capture';
import { enrichCaptureWithYoutube } from '../../lib/captureYoutube';
import { projectDailyActivity } from '../../lib/dailyActivity';
import { DailyActivitySection } from '../periodic/DailyActivity';

vi.mock('../VaultImage', () => ({
  VaultImage: ({ path, className, alt }: { path: string; className?: string; alt?: string }) => (
    <img src={`vault://${path}`} alt={alt ?? ''} className={className} data-vault-path={path} />
  ),
}));

beforeAll(() => {
  document.documentElement.dataset.motion = 'off';
});

const DATE = new Date(2026, 11, 19);
const DAY_PATH = 'Calendar/2026-12-19.md';
const TS = Date.parse('2026-12-19T09:30:00Z');

describe('YouTube capture enrichment on the Daily Activity Visual Shelf', () => {
  it('saves an enriched YouTube capture with title + [thumb:: ...] and renders its cached thumbnail card on the shelf', async () => {
    const enriched = await enrichCaptureWithYoutube(
      { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', urlTitle: '', text: '' },
      {
        enabled: true,
        root: '/vault',
        enrich: vi.fn().mockResolvedValue({
          title: 'Designing calm software',
          authorName: 'Studio Talks',
          thumbPath: '_attachments/thumbs/yt-dQw4w9WgXcQ.jpg',
        }),
      },
    );

    const saved = appendCaptureToNote('---\ndone: 0\n---\n', {
      ...enriched,
      capturedAt: TS,
      timeZone: 'UTC',
      blockId: 'cap-yt-shelf',
    });

    expect(saved.text).toContain('[thumb:: _attachments/thumbs/yt-dQw4w9WgXcQ.jpg]');

    const files: VaultFile[] = [
      { path: DAY_PATH, kind: 'note' },
      { path: '_attachments/thumbs/yt-dQw4w9WgXcQ.jpg', kind: 'image' },
    ];
    const projection = projectDailyActivity({
      date: DATE,
      dayPath: DAY_PATH,
      dayText: saved.text,
      files,
      texts: new Map([[DAY_PATH, saved.text]]),
      libraryEnabled: false,
      timeZone: 'UTC',
    });

    render(
      <DailyActivitySection
        projection={projection}
        vaultRoot="/vault"
        onOpenNote={vi.fn()}
        onAddCapture={vi.fn()}
      />,
    );

    const shelf = screen.getByTestId('activity-shelf');
    expect(within(shelf).getByText('Designing calm software')).toBeVisible();
    expect(within(shelf).getByText('Studio Talks · 09:30')).toBeVisible();
    const img = shelf.querySelector('img');
    expect(img).not.toBeNull();
    expect(img).toHaveAttribute('data-vault-path', '_attachments/thumbs/yt-dQw4w9WgXcQ.jpg');
  });

  it('saves and renders cleanly when enrichment fails offline', async () => {
    const fallback = await enrichCaptureWithYoutube(
      { url: 'https://youtu.be/dQw4w9WgXcQ', urlTitle: '', text: '' },
      {
        enabled: true,
        root: '/vault',
        enrich: vi.fn().mockRejectedValue(new Error('network unavailable')),
      },
    );

    const saved = appendCaptureToNote('---\ndone: 0\n---\n', {
      ...fallback,
      capturedAt: TS,
      timeZone: 'UTC',
      blockId: 'cap-yt-offline',
    });

    const projection = projectDailyActivity({
      date: DATE,
      dayPath: DAY_PATH,
      dayText: saved.text,
      files: [{ path: DAY_PATH, kind: 'note' }],
      texts: new Map([[DAY_PATH, saved.text]]),
      libraryEnabled: false,
      timeZone: 'UTC',
    });

    render(
      <DailyActivitySection
        projection={projection}
        vaultRoot="/vault"
        onOpenNote={vi.fn()}
        onAddCapture={vi.fn()}
      />,
    );

    const shelf = screen.getByTestId('activity-shelf');
    expect(shelf.querySelector('img')).toBeNull();
    expect(within(shelf).getByText('YouTube')).toBeVisible();
  });
});
