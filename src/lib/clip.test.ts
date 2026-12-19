import { describe, expect, it } from 'vitest';
import {
  formatClipBytes,
  formatClipHost,
  LIBRARY_MEDIA_FOLDER,
  normalizeLibraryMedia,
  resolveClipDestinationFolder,
  resolveUniqueClipPath,
  sanitizeClipTitle,
  validateClipFolder,
} from './clip';
import { KINDS, LIBRARY_ROOT } from './library';

describe('clip helpers', () => {
  it('maps every library media kind and alias to src/lib/library.ts folders exactly', () => {
    for (const spec of KINDS) {
      expect(LIBRARY_MEDIA_FOLDER[spec.kind]).toBe(`${LIBRARY_ROOT}/${spec.folder}`);
    }
    expect(LIBRARY_MEDIA_FOLDER.book).toBe('Rating/books');
    expect(LIBRARY_MEDIA_FOLDER.film).toBe('Rating/kino');
    expect(LIBRARY_MEDIA_FOLDER.album).toBe('Rating/music');
    expect(LIBRARY_MEDIA_FOLDER.podcast).toBe('Rating/podcasts');
    expect(LIBRARY_MEDIA_FOLDER.video).toBe('Rating/youtube');

    expect(normalizeLibraryMedia('books')).toBe('book');
    expect(normalizeLibraryMedia('kino')).toBe('film');
    expect(normalizeLibraryMedia('music')).toBe('album');
    expect(normalizeLibraryMedia('podcasts')).toBe('podcast');
    expect(normalizeLibraryMedia('youtube')).toBe('video');
    expect(normalizeLibraryMedia('unknown')).toBeUndefined();
  });

  it('rejects traversal, hidden dotfolders, backslashes, control chars, and excessive nesting in folders', () => {
    expect(validateClipFolder('')).toEqual({ ok: true, folder: '' });
    expect(validateClipFolder('Clippings/Articles')).toEqual({ ok: true, folder: 'Clippings/Articles' });

    const invalid = [
      '../outside',
      'Notes/../Secret',
      '/etc/passwd',
      'Clippings/',
      'a//b',
      'a\\b',
      '.git',
      '.epizen',
      'Notes/.hidden',
      'a/b/c/d/e/f/g/h/i',
      'C:drive',
      'Folder.',
      'CON',
      'bad\0null',
    ];
    for (const folder of invalid) {
      expect(validateClipFolder(folder).ok, `expected "${folder}" to fail`).toBe(false);
    }
  });

  it('sanitizes titles safely and rejects invalid or reserved stems', () => {
    expect(sanitizeClipTitle('  My: Essay / Part #1 [Draft].md  ')).toEqual({
      ok: true,
      stem: 'My Essay Part 1 Draft',
    });
    expect(sanitizeClipTitle('...Hidden')).toEqual({ ok: true, stem: 'Hidden' });
    expect(sanitizeClipTitle('...').ok).toBe(false);
    expect(sanitizeClipTitle('CON').ok).toBe(false);
    expect(sanitizeClipTitle('Line 1\nLine 2').ok).toBe(false);
  });

  it('resolves destination folders and case-insensitive non-colliding filenames', () => {
    expect(resolveClipDestinationFolder({ kind: 'library', media: 'film' }, 'Inbox')).toBe('Rating/kino');
    expect(resolveClipDestinationFolder({ kind: 'note', folder: 'Clippings' }, 'Inbox')).toBe('Clippings');
    expect(resolveClipDestinationFolder({ kind: 'note' }, 'Inbox')).toBe('Inbox');
    expect(resolveClipDestinationFolder({ kind: 'note' }, '../unsafe')).toBe('');

    const existing = new Set(['Clippings/Calm Tools.md', 'clippings/calm tools (2).md']);
    expect(resolveUniqueClipPath('Clippings', 'Calm Tools', existing)).toEqual({
      path: 'Clippings/Calm Tools (3).md',
      deduplicated: true,
    });
    expect(resolveUniqueClipPath('', 'Fresh Note', existing)).toEqual({
      path: 'Fresh Note.md',
      deduplicated: false,
    });
  });

  it('formats byte sizes and source hosts cleanly', () => {
    expect(formatClipBytes(512)).toBe('512 B');
    expect(formatClipBytes(2560)).toBe('2.5 KB');
    expect(formatClipBytes(24 * 1024)).toBe('24 KB');
    expect(formatClipHost('https://www.example.org/articles/1')).toBe('example.org');
    expect(formatClipHost('not a url')).toBeUndefined();
  });
});
