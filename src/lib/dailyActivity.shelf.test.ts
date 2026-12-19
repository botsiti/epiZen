import { describe, expect, it } from 'vitest';
import type { VaultFile } from './api';
import { editCaptureInNote, readCaptureFields } from './captureEdits';
import {
  activityFilterOptions,
  activityKind,
  activityKindCounts,
  daySummary,
  filterActivityByKind,
  noteExcerpt,
  projectDailyActivity,
  vaultImagePath,
  youtubeVideoId,
  type ActivityItem,
} from './dailyActivity';
import { day } from './dates';

const DATE = day(2026, 11, 19);
const DAY_PATH = 'Calendar/19.12.2026.md';
const at = (clock: string) => `[captured:: 2026-12-19T${clock}:00+00:00]`;

function project(captures: string[], extra: { files?: VaultFile[]; texts?: [string, string][] } = {}) {
  const dayText = ['### Captures', ...captures, ''].join('\n');
  const files: VaultFile[] = [
    { path: DAY_PATH, kind: 'note' },
    { path: '_attachments/2026-12-19-0812 harbour.jpg', kind: 'image' },
    { path: '_attachments/2026-12-19-0815 ferry.jpg', kind: 'image' },
    { path: '_attachments/thumbs/yt-dQw4w9WgXcQ.jpg', kind: 'image' },
    { path: '_attachments/menu.pdf', kind: 'attachment' },
    ...(extra.files ?? []),
  ];
  return projectDailyActivity({ date: DATE, dayPath: DAY_PATH, dayText, files, texts: new Map(extra.texts ?? []), libraryEnabled: false, timeZone: 'UTC' });
}

describe('YouTube links', () => {
  it('reads the video ID from watch, youtu.be, shorts, embed and live links', () => {
    for (const url of [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s',
      'https://m.youtube.com/watch?feature=share&v=dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ?si=abc',
      'https://www.youtube.com/shorts/dQw4w9WgXcQ',
      'https://www.youtube.com/embed/dQw4w9WgXcQ',
      'https://www.youtube.com/live/dQw4w9WgXcQ',
      'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
    ]) {
      expect(youtubeVideoId(url), url).toBe('dQw4w9WgXcQ');
    }
  });

  it('refuses look-alike hosts, malformed IDs and other pages', () => {
    for (const url of [
      'https://www.youtube.com/watch?v=short',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ/../x',
      'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ',
      'https://notyoutube.com/watch?v=dQw4w9WgXcQ',
      'https://www.youtube.com/channel/UCabcdefghijk',
      'https://www.youtube.com/playlist?list=PL123',
      'ftp://youtu.be/dQw4w9WgXcQ',
      'not a url',
    ]) {
      expect(youtubeVideoId(url), url).toBeUndefined();
    }
  });
});

describe('capture share kinds', () => {
  it('classifies photos, videos, web clips and plain words', () => {
    const { items } = project([
      `- 08:12 ![[_attachments/2026-12-19-0812 harbour.jpg]] ${at('08:12')} ^cap-photo`,
      `- 09:30 [Never Gonna Give You Up](https://www.youtube.com/watch?v=dQw4w9WgXcQ) ${at('09:30')} ^cap-video`,
      '  [channel:: Rick Astley] [thumb:: _attachments/thumbs/yt-dQw4w9WgXcQ.jpg]',
      `- 10:00 [A calmer web](https://example.com/calm) ${at('10:00')} ^cap-clip`,
      '  worth a second read',
      `- 11:00 call the plumber ${at('11:00')} ^cap-text`,
      `- 11:30 [Studio visit](https://vimeo.com/123456789) ${at('11:30')} ^cap-vimeo`,
      `- 12:00 [[_attachments/menu.pdf]] ${at('12:00')} ^cap-file`,
    ]);
    const by = (block: string) => items.find((item) => item.blockId === block)!;
    expect(by('cap-photo').shareKind).toBe('photo');
    expect(by('cap-clip').shareKind).toBe('clip');
    expect(by('cap-clip').caption).toBe('worth a second read');
    expect(by('cap-text').shareKind).toBe('text');
    expect(by('cap-file').shareKind).toBe('text');
    expect(by('cap-vimeo')).toMatchObject({ shareKind: 'video', video: { site: 'vimeo' } });
    expect(by('cap-vimeo').thumb).toBeUndefined();

    const video = by('cap-video');
    expect(video).toMatchObject({
      shareKind: 'video',
      video: { site: 'youtube', id: 'dQw4w9WgXcQ' },
      thumb: '_attachments/thumbs/yt-dQw4w9WgXcQ.jpg',
      channel: 'Rick Astley',
      title: 'Never Gonna Give You Up',
      subtitle: 'Rick Astley',
    });
    // Metadata is not a caption, and the editor never shows it as the capture's note.
    expect(video.caption).toBeUndefined();
    expect(video.capture?.fields.note).toBe('');
  });

  it('keeps only a plain vault image path from a thumb field', () => {
    expect(vaultImagePath('_attachments/thumbs/yt-dQw4w9WgXcQ.jpg')).toBe('_attachments/thumbs/yt-dQw4w9WgXcQ.jpg');
    for (const bad of ['/etc/passwd.jpg', '../outside.jpg', '_attachments/../../x.jpg', 'https://i.ytimg.com/vi/x/hq.jpg', '.hidden/x.jpg', 'a\\b.jpg', 'note.md', 'thumbs/x.svg', '']) {
      expect(vaultImagePath(bad), bad).toBeUndefined();
    }
    const { items } = project([
      `- 09:30 [Talk](https://youtu.be/dQw4w9WgXcQ) ${at('09:30')} ^cap-video`,
      '  [thumb:: ../../secrets.jpg]',
    ]);
    expect(items[0]!.thumb).toBeUndefined();
    expect(items[0]!.caption).toBeUndefined();
  });

  it('gives a created note a clean excerpt and word count from its text', () => {
    const path = 'Notes/Interview questions.md';
    const { items } = project([], {
      files: [{ path, kind: 'note', created: Date.parse('2026-12-19T15:10:00Z') }],
      texts: [[path, '---\ntags: [work]\n---\n# Questions\n\n- [ ] Ask about **on-call** with [[People/Alex|Alex]]\n> See [the brief](https://example.com)\n']],
    });
    expect(items[0]).toMatchObject({ category: 'note', excerpt: 'Questions Ask about on-call with Alex See the brief', wordCount: 9 });
    expect(noteExcerpt('word '.repeat(60), 40).excerpt).toMatch(/^(word ){7}word…$/);
    expect(noteExcerpt('---\na: 1\n---\n')).toEqual({ words: 0 });
  });
});

describe('filter buckets and the day summary', () => {
  let seq = 0;
  const item = (over: Partial<ActivityItem>): ActivityItem => ({
    id: String((seq += 1)),
    category: 'shared',
    verb: 'Shared',
    title: 'x',
    provenance: 'date-only',
    provenanceLabel: '',
    details: [],
    order: 0,
    ...over,
  });
  const photo = (images = 1) => item({ shareKind: 'photo', attachments: Array.from({ length: images }, (_, i) => ({ target: `p${i}.jpg`, path: `p${i}.jpg`, label: `p${i}`, kind: 'image' as const })) });
  const video = () => item({ shareKind: 'video', video: { site: 'youtube', id: 'dQw4w9WgXcQ' } });
  const clip = () => item({ shareKind: 'clip', url: 'https://example.com' });
  const thought = () => item({ shareKind: 'text' });
  const created = () => item({ category: 'note', verb: 'Created' });
  const album = () => item({ category: 'library', verb: 'Listened', mediaKind: 'album' });
  const book = () => item({ category: 'library', verb: 'Finished', mediaKind: 'book' });

  it('counts each row in exactly one bucket and filters by it', () => {
    const items = [photo(), photo(3), video(), clip(), thought(), created(), album()];
    expect(activityKindCounts(items)).toEqual({ all: 7, photo: 2, video: 1, clip: 1, library: 1, note: 2 });
    expect(filterActivityByKind(items, 'note').map(activityKind)).toEqual(['note', 'note']);
    expect(filterActivityByKind(items, 'all')).toHaveLength(7);
  });

  it('offers pills only for buckets that have rows, and none on a one-kind day', () => {
    expect(activityFilterOptions(activityKindCounts([photo(), created(), created()]))).toEqual(['all', 'photo', 'note']);
    expect(activityFilterOptions(activityKindCounts([created(), thought()]))).toEqual([]);
    expect(activityFilterOptions(activityKindCounts([]))).toEqual([]);
  });

  it('reads a light day as a quiet one', () => {
    expect(daySummary([created()])?.text).toBe('A quiet day: a new note.');
    expect(daySummary([photo(), thought()])?.text).toBe('A quiet day: a photo and a thought.');
    expect(daySummary([])).toBeUndefined();
  });

  it('reads a typical day in plain English, leaving out empty kinds', () => {
    expect(daySummary([photo(2), video(), album(), created(), created()])?.text).toBe('A day of 2 photos, a video, an album and 2 new notes.');
    const summary = daySummary([photo(), clip(), clip(), book()]);
    expect(summary?.lead).toBe('A day of');
    expect(summary?.parts).toEqual(['a photo', '2 saved links', 'a book']);
  });

  it('counts every photo of a batch on a busy day', () => {
    const busy = [photo(4), photo(), video(), video(), video(), clip(), album(), album(), book(), thought(), thought(), created(), created(), created()];
    expect(daySummary(busy)?.text).toBe('A day of 5 photos, 3 videos, a saved link, 2 albums, a book, 2 thoughts and 3 new notes.');
  });
});

describe('capture metadata lines in the editor', () => {
  const bullet = `- 09:30 [Talk](https://youtu.be/dQw4w9WgXcQ) ${at('09:30')} ^cap-video`;
  const meta = '  [channel:: Studio] [thumb:: _attachments/thumbs/yt-dQw4w9WgXcQ.jpg]';

  it('keeps metadata out of the note field and in the note when the caption changes', () => {
    expect(readCaptureFields(bullet, ['  first look', meta]).note).toBe('first look');
    const text = `### Captures\n${bullet}\n  first look\n${meta}\n`;
    const ref = { line: 1, raw: `${bullet}\n  first look\n${meta}`, blockId: 'cap-video' };
    expect(editCaptureInNote(text, ref, { note: 'second look' })).toBe(`### Captures\n${bullet}\n  second look\n${meta}\n`);
    // Typed field syntax is escaped so it can never pose as metadata.
    expect(editCaptureInNote(text, ref, { note: '[thumb:: x.jpg]' })).toBe(`### Captures\n${bullet}\n  [thumb\\:: x.jpg]\n${meta}\n`);
  });
});
