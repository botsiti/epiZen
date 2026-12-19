import { KINDS, LIBRARY_ROOT, type MediaKind } from './library';
import type { PendingClipRequest } from './api';

/** Byte limits mirrored from `src-tauri/src/clip.rs`. */
export const MAX_CLIP_URI_BYTES = 64 * 1024;
export const MAX_CLIP_INLINE_CONTENT_BYTES = 24 * 1024;
export const MAX_CLIP_CONTENT_BYTES = 512 * 1024;
export const MAX_CLIP_TITLE_BYTES = 200;
export const MAX_CLIP_FILENAME_STEM_CHARS = 120;
export const MAX_CLIP_FOLDER_BYTES = 240;
export const MAX_CLIP_FOLDER_DEPTH = 8;
const MAX_CLIP_COLLISION_ATTEMPTS = 1000;

const FORBIDDEN_PATH_CHAR = /[\\/:*?"<>|#^[\]]/;
const RESERVED_WINDOWS_NAME = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
const utf8Bytes = (value: string) => new TextEncoder().encode(value).length;

/** Exact vault folders under `Rating/` derived from `KINDS` in `src/lib/library.ts`. */
export const LIBRARY_MEDIA_FOLDER: Record<MediaKind, string> = Object.fromEntries(
  KINDS.map((spec) => [spec.kind, `${LIBRARY_ROOT}/${spec.folder}`]),
) as Record<MediaKind, string>;

export const LIBRARY_MEDIA_LABEL: Record<MediaKind, string> = Object.fromEntries(
  KINDS.map((spec) => [spec.kind, spec.tab]),
) as Record<MediaKind, string>;

export function normalizeLibraryMedia(raw: string): MediaKind | undefined {
  switch (raw.trim().toLowerCase()) {
    case 'book':
    case 'books':
      return 'book';
    case 'film':
    case 'films':
    case 'kino':
      return 'film';
    case 'album':
    case 'albums':
    case 'music':
      return 'album';
    case 'podcast':
    case 'podcasts':
      return 'podcast';
    case 'video':
    case 'videos':
    case 'youtube':
      return 'video';
    default:
      return undefined;
  }
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function isWindowsReservedName(segment: string): boolean {
  const base = segment.split('.')[0] ?? segment;
  return RESERVED_WINDOWS_NAME.test(base);
}

/** Validates a vault-relative folder path for `kind=note` (mirrors `validate_clip_folder` in Rust). */
export function validateClipFolder(raw: string): { ok: true; folder: string } | { ok: false; error: string } {
  if (!raw) return { ok: true, folder: '' };
  if (utf8Bytes(raw) > MAX_CLIP_FOLDER_BYTES) {
    return { ok: false, error: 'Clip folder path is too long.' };
  }
  if (hasControlChar(raw)) {
    return { ok: false, error: 'Clip folder contains invalid control characters.' };
  }
  if (raw.startsWith('/') || raw.endsWith('/') || raw.includes('\\') || raw.includes(':')) {
    return { ok: false, error: 'Use a relative vault folder without leading slashes or backslashes.' };
  }
  const segments = raw.split('/');
  if (segments.length > MAX_CLIP_FOLDER_DEPTH) {
    return { ok: false, error: 'Clip folder nesting depth exceeds the 8-level limit.' };
  }
  for (const seg of segments) {
    if (!seg) return { ok: false, error: 'Clip folder contains an empty path segment.' };
    if (seg === '.' || seg === '..' || seg.startsWith('.')) {
      return { ok: false, error: 'Clip folder cannot contain dot-segments or hidden folders.' };
    }
    if (seg !== seg.trim() || seg.endsWith('.')) {
      return { ok: false, error: 'Clip folder segments cannot start or end with spaces or trailing dots.' };
    }
    if (FORBIDDEN_PATH_CHAR.test(seg)) {
      return { ok: false, error: 'Clip folder contains characters that are not allowed in vault paths.' };
    }
    if (isWindowsReservedName(seg)) {
      return { ok: false, error: 'Clip folder uses a reserved system name.' };
    }
  }
  return { ok: true, folder: segments.join('/') };
}

/** Sanitizes a clip title into a safe `.md` filename stem (mirrors `sanitize_clip_title` in Rust). */
export function sanitizeClipTitle(raw: string): { ok: true; stem: string } | { ok: false; error: string } {
  if (hasControlChar(raw)) {
    return { ok: false, error: 'Title cannot contain line breaks or control characters.' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter a title for this clip.' };
  }
  if (utf8Bytes(trimmed) > MAX_CLIP_TITLE_BYTES) {
    return { ok: false, error: 'Title exceeds the 200-byte limit.' };
  }

  const withoutExt = trimmed.length > 3 && trimmed.toLowerCase().endsWith('.md')
    ? trimmed.slice(0, -3)
    : trimmed;

  const collapsed = withoutExt
    .replace(/[\\/:*?"<>|#^[\]\s]+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .trim()
    .replace(/\.+$/, '')
    .trim();

  if (!collapsed) {
    return { ok: false, error: 'Title does not contain any valid filename characters.' };
  }

  const truncated = [...collapsed]
    .slice(0, MAX_CLIP_FILENAME_STEM_CHARS)
    .join('')
    .trim()
    .replace(/\.+$/, '')
    .trim();

  if (!truncated || truncated === '.' || truncated === '..' || isWindowsReservedName(truncated)) {
    return { ok: false, error: 'Title resolves to an invalid or reserved filename.' };
  }

  return { ok: true, stem: truncated };
}

/** Resolves the initial vault-relative destination folder for a validated pending clip. */
export function resolveClipDestinationFolder(
  clip: Pick<PendingClipRequest, 'kind' | 'media' | 'folder'>,
  defaultNoteFolder = '',
): string {
  if (clip.kind === 'library') {
    return clip.media ? LIBRARY_MEDIA_FOLDER[clip.media] : `${LIBRARY_ROOT}/books`;
  }
  if (clip.folder) return clip.folder;
  const fallback = defaultNoteFolder.trim();
  if (!fallback) return '';
  const checked = validateClipFolder(fallback);
  return checked.ok ? checked.folder : '';
}

/**
 * Computes the unique non-colliding vault path preview (`Title.md` -> `Title (2).md`),
 * matching case-insensitively so previews align with macOS APFS and Rust `create_new`.
 */
export function resolveUniqueClipPath(
  folder: string,
  stem: string,
  existingPaths: ReadonlySet<string>,
): { path: string; deduplicated: boolean } | undefined {
  const lowerExisting = new Set<string>();
  for (const path of existingPaths) lowerExisting.add(path.toLowerCase());

  for (let attempt = 1; attempt <= MAX_CLIP_COLLISION_ATTEMPTS; attempt += 1) {
    const filename = attempt === 1 ? `${stem}.md` : `${stem} (${attempt}).md`;
    const candidate = folder ? `${folder}/${filename}` : filename;
    if (!lowerExisting.has(candidate.toLowerCase())) {
      return { path: candidate, deduplicated: attempt > 1 };
    }
  }
  return undefined;
}

export function formatClipBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb < 10 ? `${kb.toFixed(1)} KB` : `${Math.round(kb)} KB`;
}

export function formatClipHost(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).hostname.replace(/^www\./, '') || undefined;
  } catch {
    return undefined;
  }
}
