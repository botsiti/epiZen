//! Strictly validated `epizen://clip` deep-link route for creating Note and Library Markdown notes.
//!
//! Security model (matching ADR-0006 `epizen://capture`):
//! - External `epizen://clip` URLs NEVER write directly to the vault.
//! - Every parameter is strictly whitelisted, bounded, and validated in Rust before durable
//!   enqueueing under `config_dir/clip-inbox/pending/` for cold-start or warm delivery.
//! - The main Epizen window shows a pre-filled Clip Review dialog where the user explicitly
//!   confirms saving (`⌘↵` / click) or discards (`Esc`) with zero disk writes.
//! - On commit, Rust re-validates destination confinement, rejects symlinks and hidden
//!   dot-segments, and atomically creates a non-colliding `.md` file via `Vault::create_note`
//!   (`create_new`), guaranteeing existing vault notes can never be overwritten.

use std::collections::HashSet;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::{Shared, SharedSettings, Vault, VaultError, run_blocking_result, validate_external_url};

pub const PENDING_EVENT: &str = "epizen://clip-pending";

/// Maximum total UTF-8 byte length of a raw `epizen://clip?...` URI.
pub const MAX_CLIP_URI_BYTES: usize = 64 * 1024;
/// Maximum decoded UTF-8 byte length for inline `content=...` in the URI.
pub const MAX_CLIP_INLINE_CONTENT_BYTES: usize = 24 * 1024;
/// Maximum UTF-8 byte length for clipboard-backed or committed clip Markdown.
pub const MAX_CLIP_CONTENT_BYTES: usize = 512 * 1024;
/// Maximum decoded UTF-8 byte length for `title=...`.
pub const MAX_CLIP_TITLE_BYTES: usize = 200;
/// Maximum character length for a sanitized `.md` filename stem (leaving room for ` (999).md`).
pub const MAX_CLIP_FILENAME_STEM_CHARS: usize = 120;
/// Maximum decoded UTF-8 byte length for a vault-relative `folder=...`.
pub const MAX_CLIP_FOLDER_BYTES: usize = 240;
/// Maximum folder nesting depth (`a/b/c/...`).
pub const MAX_CLIP_FOLDER_DEPTH: usize = 8;
/// Maximum number of unreviewed clip requests waiting in `clip-inbox/pending/`.
pub const MAX_PENDING_CLIPS: usize = 64;
const MAX_CLIP_COLLISION_ATTEMPTS: usize = 1000;

static CLIP_LOCK: Mutex<()> = Mutex::new(());

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn epizen_read_clipboard_utf8(out_buf: *mut u8, out_cap: usize, out_len: *mut usize) -> i32;
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ClipKind {
    Note,
    Library,
}

/// Canonical Library media kinds matching `KINDS` in `src/lib/library.ts`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum LibraryMediaKind {
    Book,
    Film,
    Album,
    Podcast,
    Video,
}

impl LibraryMediaKind {
    /// Parses canonical names as well as folder/plural aliases used across Epizen & web clippers.
    pub fn parse_alias(raw: &str) -> Result<Self, String> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "book" | "books" => Ok(Self::Book),
            "film" | "films" | "kino" => Ok(Self::Film),
            "album" | "albums" | "music" => Ok(Self::Album),
            "podcast" | "podcasts" => Ok(Self::Podcast),
            "video" | "videos" | "youtube" => Ok(Self::Video),
            _ => Err(
                "Unsupported library media kind. Use book, film (kino), album (music), podcast, or video (youtube)."
                    .to_owned(),
            ),
        }
    }

    /// Exact vault folder under `Rating/` matching `src/lib/library.ts`.
    pub const fn vault_folder(self) -> &'static str {
        match self {
            Self::Book => "Rating/books",
            Self::Film => "Rating/kino",
            Self::Album => "Rating/music",
            Self::Podcast => "Rating/podcasts",
            Self::Video => "Rating/youtube",
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ClipSource {
    Inline,
    Clipboard,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedClipDeepLink {
    pub kind: ClipKind,
    pub media: Option<LibraryMediaKind>,
    pub folder: Option<String>,
    pub title: String,
    pub source: ClipSource,
    pub content: Option<String>,
    pub url: Option<String>,
    pub open: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PendingClipRequest {
    pub version: u32,
    pub id: String,
    pub created_at_ms: u64,
    pub kind: ClipKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media: Option<LibraryMediaKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder: Option<String>,
    pub title: String,
    pub source: ClipSource,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    pub open: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitClipRequest {
    pub root: String,
    pub kind: ClipKind,
    #[serde(default)]
    pub media: Option<LibraryMediaKind>,
    #[serde(default)]
    pub folder: Option<String>,
    pub title: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CommittedClipNote {
    pub path: String,
    pub content: String,
    pub size: u64,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn unique_clip_id() -> String {
    static SEQ: AtomicU64 = AtomicU64::new(1);
    let n = SEQ.fetch_add(1, Ordering::Relaxed);
    format!("clip-{:x}-{n:x}", now_ms())
}

fn is_windows_reserved_name(stem: &str) -> bool {
    let base = stem.split('.').next().unwrap_or(stem);
    matches!(
        base.to_ascii_uppercase().as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

fn is_disallowed_content_control(c: char) -> bool {
    c == '\0' || (c.is_control() && c != '\n' && c != '\r' && c != '\t')
}

/// Validates a vault-relative destination folder for `kind=note`.
/// Rejects traversal (`..`), leading/trailing slashes, backslashes, NUL/control chars,
/// hidden dot-segments (`.git`, `.epizen`), invalid filename characters, and excessive depth.
pub fn validate_clip_folder(raw: &str) -> Result<String, String> {
    if raw.is_empty() {
        return Err("Clip folder cannot be empty.".to_owned());
    }
    if raw.len() > MAX_CLIP_FOLDER_BYTES {
        return Err("Clip folder path is too long.".to_owned());
    }
    if raw.chars().any(|c| c == '\0' || c.is_control()) {
        return Err("Clip folder contains invalid control characters.".to_owned());
    }
    if raw.starts_with('/') || raw.ends_with('/') || raw.contains('\\') || raw.contains(':') {
        return Err("Clip folder must be a relative vault path without leading slashes or backslashes.".to_owned());
    }

    let segments: Vec<&str> = raw.split('/').collect();
    if segments.len() > MAX_CLIP_FOLDER_DEPTH {
        return Err("Clip folder nesting depth exceeds the 8-level limit.".to_owned());
    }

    let mut clean_segments = Vec::with_capacity(segments.len());
    for seg in segments {
        if seg.is_empty() {
            return Err("Clip folder contains an empty path segment.".to_owned());
        }
        if seg == "." || seg == ".." || seg.starts_with('.') {
            return Err("Clip folder cannot contain dot-segments or hidden folders.".to_owned());
        }
        if seg != seg.trim() || seg.ends_with('.') {
            return Err("Clip folder segments cannot start or end with spaces or trailing dots.".to_owned());
        }
        if seg.chars().any(|c| matches!(c, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '#' | '^' | '[' | ']')) {
            return Err("Clip folder contains characters that are not allowed in vault paths.".to_owned());
        }
        if is_windows_reserved_name(seg) {
            return Err("Clip folder uses a reserved system name.".to_owned());
        }
        clean_segments.push(seg);
    }

    Ok(clean_segments.join("/"))
}

/// Sanitizes a clip title into a safe `.md` filename stem (matching `src/lib/text.ts` rules).
/// Strips a trailing `.md`, replaces forbidden/wikilink characters, removes leading dots,
/// caps length at 120 characters, and rejects reserved or empty results.
pub fn sanitize_clip_title(raw: &str) -> Result<String, String> {
    if raw.chars().any(|c| c == '\0' || c.is_control()) {
        return Err("Clip title cannot contain line breaks or control characters.".to_owned());
    }
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Clip title is required.".to_owned());
    }
    if trimmed.len() > MAX_CLIP_TITLE_BYTES {
        return Err("Clip title exceeds the 200-byte limit.".to_owned());
    }

    // Strip a trailing ".md" suffix (case-insensitive) using ASCII byte comparison
    // so multi-byte UTF-8 endings (e.g. emoji or accented characters) never slice mid-char.
    let without_ext = if trimmed.len() > 3
        && trimmed.as_bytes()[trimmed.len() - 3..].eq_ignore_ascii_case(b".md")
    {
        &trimmed[..trimmed.len() - 3]
    } else {
        trimmed
    };

    let mut collapsed = String::with_capacity(without_ext.len());
    let mut prev_space = false;
    for ch in without_ext.chars() {
        let forbidden = matches!(
            ch,
            '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '#' | '^' | '[' | ']'
        );
        if forbidden || ch.is_whitespace() {
            if !prev_space {
                collapsed.push(' ');
                prev_space = true;
            }
        } else {
            collapsed.push(ch);
            prev_space = false;
        }
    }

    let cleaned = collapsed.trim().trim_start_matches('.').trim().trim_end_matches('.').trim();
    if cleaned.is_empty() {
        return Err("Clip title does not contain any valid filename characters.".to_owned());
    }

    let truncated: String = cleaned.chars().take(MAX_CLIP_FILENAME_STEM_CHARS).collect();
    let final_stem = truncated.trim().trim_end_matches('.').trim();
    if final_stem.is_empty() || final_stem == "." || final_stem == ".." || is_windows_reserved_name(final_stem) {
        return Err("Clip title resolves to an invalid or reserved filename.".to_owned());
    }

    Ok(final_stem.to_owned())
}

/// Validates and normalizes clip Markdown content, enforcing UTF-8 byte ceiling and control-char safety.
pub fn normalize_clip_content(raw: &str, max_bytes: usize) -> Result<String, String> {
    if raw.chars().any(is_disallowed_content_control) {
        return Err("Clip content contains unsupported control characters.".to_owned());
    }
    let normalized = raw.replace("\r\n", "\n").replace('\r', "\n");
    if normalized.trim().is_empty() {
        return Err("Clip content cannot be empty.".to_owned());
    }
    let mut with_newline = normalized;
    if !with_newline.ends_with('\n') {
        with_newline.push('\n');
    }
    if with_newline.len() > max_bytes {
        return Err(format!(
            "Clip content exceeds the {} KB limit.",
            max_bytes / 1024
        ));
    }
    Ok(with_newline)
}

fn parse_open_flag(raw: &str) -> Result<bool, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "1" | "true" => Ok(true),
        "0" | "false" => Ok(false),
        _ => Err("Clip parameter \"open\" must be 1, 0, true, or false.".to_owned()),
    }
}

/// Strictly validates an `epizen://clip` deep link.
/// Enforces exact parameter whitelist, byte ceilings, path confinement, and source rules.
pub fn parse_clip_deep_link(raw_url: &str) -> Result<ParsedClipDeepLink, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_CLIP_URI_BYTES || trimmed.chars().any(|c| c.is_control()) {
        return Err("Clip link is empty, contains control characters, or exceeds the 64 KB URI limit.".to_owned());
    }

    let parsed = reqwest::Url::parse(trimmed).map_err(|_| "Malformed clip URL.".to_owned())?;
    if parsed.scheme() != "epizen" || parsed.host_str() != Some("clip") {
        return Err("Only epizen://clip links are accepted here.".to_owned());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Clip links may not carry credentials.".to_owned());
    }
    if parsed.port().is_some() {
        return Err("Clip links may not specify a port.".to_owned());
    }
    if !parsed.path().is_empty() && parsed.path() != "/" {
        return Err("Clip links may not include a URL path.".to_owned());
    }
    if parsed.fragment().is_some() {
        return Err("Clip links may not include a URL fragment.".to_owned());
    }

    let mut seen_keys: HashSet<String> = HashSet::new();
    let mut kind: Option<ClipKind> = None;
    let mut media: Option<LibraryMediaKind> = None;
    let mut folder: Option<String> = None;
    let mut title: Option<String> = None;
    let mut source: Option<ClipSource> = None;
    let mut content: Option<String> = None;
    let mut url: Option<String> = None;
    let mut open: Option<bool> = None;

    for (key, value) in parsed.query_pairs() {
        let key_str = key.as_ref();
        if !seen_keys.insert(key_str.to_owned()) {
            return Err(format!("Duplicate clip parameter \"{key_str}\"."));
        }
        match key_str {
            "kind" => {
                kind = Some(match value.trim().to_ascii_lowercase().as_str() {
                    "note" => ClipKind::Note,
                    "library" => ClipKind::Library,
                    _ => return Err("Clip parameter \"kind\" must be \"note\" or \"library\".".to_owned()),
                });
            }
            "media" => {
                let candidate = value.trim();
                if !candidate.is_empty() {
                    media = Some(LibraryMediaKind::parse_alias(candidate)?);
                }
            }
            "folder" => {
                if !value.is_empty() {
                    folder = Some(validate_clip_folder(value.as_ref())?);
                }
            }
            "title" => {
                title = Some(sanitize_clip_title(value.as_ref())?);
            }
            "source" => {
                source = Some(match value.trim().to_ascii_lowercase().as_str() {
                    "inline" => ClipSource::Inline,
                    "clipboard" => ClipSource::Clipboard,
                    _ => return Err("Clip parameter \"source\" must be \"inline\" or \"clipboard\".".to_owned()),
                });
            }
            "content" => {
                if !value.is_empty() {
                    if value.len() > MAX_CLIP_INLINE_CONTENT_BYTES {
                        return Err("Inline clip content exceeds the 24 KB limit. Use source=clipboard for longer clips.".to_owned());
                    }
                    content = Some(normalize_clip_content(value.as_ref(), MAX_CLIP_INLINE_CONTENT_BYTES)?);
                }
            }
            "url" => {
                let candidate = value.trim();
                if !candidate.is_empty() {
                    url = Some(validate_external_url(candidate)?);
                }
            }
            "open" => {
                open = Some(parse_open_flag(value.as_ref())?);
            }
            "file" | "files" | "path" | "attachment" | "command" | "vault" => {
                return Err(format!("Clip links cannot pass local parameter \"{key_str}\"."));
            }
            _ => {
                return Err(format!("Unsupported clip parameter \"{key_str}\"."));
            }
        }
    }

    let kind = kind.ok_or_else(|| "Clip link must include kind=note or kind=library.".to_owned())?;
    let title = title.ok_or_else(|| "Clip link must include a valid title.".to_owned())?;
    let source = source.unwrap_or(ClipSource::Inline);

    match kind {
        ClipKind::Library => {
            if media.is_none() {
                return Err("Library clip links must specify a valid media kind.".to_owned());
            }
            if folder.is_some() {
                return Err("Library clip links cannot override the Rating/<media> destination folder.".to_owned());
            }
        }
        ClipKind::Note => {
            if media.is_some() {
                return Err("Note clip links cannot specify a library media kind.".to_owned());
            }
            if folder.is_none() && title.eq_ignore_ascii_case("agents") {
                return Err("Clip links cannot target vault-root AGENTS.md.".to_owned());
            }
        }
    }

    match source {
        ClipSource::Inline => {
            if content.is_none() {
                return Err("Inline clip links must include non-empty content (or set source=clipboard).".to_owned());
            }
        }
        ClipSource::Clipboard => {
            if content.is_some() {
                return Err("Clip links with source=clipboard cannot also carry inline content.".to_owned());
            }
        }
    }

    Ok(ParsedClipDeepLink {
        kind,
        media,
        folder,
        title,
        source,
        content,
        url,
        open: open.unwrap_or(true),
    })
}

fn valid_clip_id(id: &str) -> Result<&str, String> {
    if id.is_empty()
        || id.len() > 80
        || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("Invalid clip request identifier.".to_owned());
    }
    Ok(id)
}

fn ensure_private_dir(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|err| err.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).map_err(|err| err.to_string())?;
    }
    Ok(())
}

fn pending_dir(config_dir: &Path) -> Result<PathBuf, String> {
    let root = config_dir.join("clip-inbox");
    ensure_private_dir(&root)?;
    let dir = root.join("pending");
    ensure_private_dir(&dir)?;
    Ok(dir)
}

fn count_pending_json(dir: &Path) -> Result<usize, String> {
    let mut count = 0usize;
    for entry in fs::read_dir(dir).map_err(|err| err.to_string())? {
        let entry = entry.map_err(|err| err.to_string())?;
        if entry.path().extension().and_then(|e| e.to_str()) == Some("json") {
            count += 1;
        }
    }
    Ok(count)
}

fn atomic_write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let parent = path.parent().ok_or_else(|| "Invalid clip inbox path.".to_owned())?;
    ensure_private_dir(parent)?;
    let bytes = serde_json::to_vec_pretty(value).map_err(|err| err.to_string())?;
    static TMP_SEQ: AtomicU64 = AtomicU64::new(0);
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = parent.join(format!(".epizen-clip-{}-{seq}.tmp", std::process::id()));
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(&tmp).map_err(|err| err.to_string())?;
    if let Err(err) = file.write_all(&bytes).and_then(|()| file.sync_all()) {
        drop(file);
        let _ = fs::remove_file(&tmp);
        return Err(err.to_string());
    }
    drop(file);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600)).map_err(|err| {
            let _ = fs::remove_file(&tmp);
            err.to_string()
        })?;
    }
    fs::rename(&tmp, path).map_err(|err| {
        let _ = fs::remove_file(&tmp);
        err.to_string()
    })
}

/// Validates and durably enqueues an `epizen://clip` deep link for explicit user review.
pub fn enqueue_clip_deep_link(config_dir: &Path, raw_url: &str) -> Result<PendingClipRequest, String> {
    let parsed = parse_clip_deep_link(raw_url)?;
    let pending = PendingClipRequest {
        version: 1,
        id: unique_clip_id(),
        created_at_ms: now_ms(),
        kind: parsed.kind,
        media: parsed.media,
        folder: parsed.folder,
        title: parsed.title,
        source: parsed.source,
        content: parsed.content,
        url: parsed.url,
        open: parsed.open,
    };
    let _guard = CLIP_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let id = valid_clip_id(&pending.id)?;
    let dir = pending_dir(config_dir)?;
    if count_pending_json(&dir)? >= MAX_PENDING_CLIPS {
        return Err("Too many pending clips waiting for review. Review or discard existing clips first.".to_owned());
    }
    let path = dir.join(format!("{id}.json"));
    atomic_write_json(&path, &pending)?;
    Ok(pending)
}

/// Lists all durably queued clip requests (oldest first) for cold-start or warm draining.
pub fn list_pending_clips(config_dir: &Path) -> Result<Vec<PendingClipRequest>, String> {
    let _guard = CLIP_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let dir = pending_dir(config_dir)?;
    let mut items = Vec::new();
    for entry in fs::read_dir(&dir).map_err(|err| err.to_string())? {
        let entry = entry.map_err(|err| err.to_string())?;
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        if let Ok(bytes) = fs::read(&path)
            && let Ok(item) = serde_json::from_slice::<PendingClipRequest>(&bytes)
        {
            items.push(item);
        }
    }
    items.sort_by_key(|item| (item.created_at_ms, item.id.clone()));
    Ok(items)
}

/// Removes a pending clip descriptor once saved or discarded.
pub fn remove_pending_clip(config_dir: &Path, clip_id: &str) -> Result<(), String> {
    let _guard = CLIP_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let id = valid_clip_id(clip_id)?;
    let path = pending_dir(config_dir)?.join(format!("{id}.json"));
    if path.exists() {
        fs::remove_file(path).map_err(|err| err.to_string())?;
    }
    Ok(())
}

/// Rejects any symlink along the destination folder chain inside the vault root.
fn reject_folder_symlinks(vault_root: &Path, relative_folder: &str) -> Result<(), String> {
    if relative_folder.is_empty() {
        return Ok(());
    }
    let mut current = vault_root.to_path_buf();
    for part in relative_folder.split('/') {
        current.push(part);
        match fs::symlink_metadata(&current) {
            Ok(meta) => {
                if meta.file_type().is_symlink() {
                    return Err("Clip destination cannot traverse a symbolic link.".to_owned());
                }
                if !meta.is_dir() {
                    return Err("Clip destination folder conflicts with an existing file.".to_owned());
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => break,
            Err(err) => return Err(err.to_string()),
        }
    }
    Ok(())
}

/// Commits a user-confirmed clip to the vault with strict defense-in-depth validation
/// and atomic collision deduplication (`Title.md` -> `Title (2).md`).
pub fn commit_clip_note_to_vault(vault: &Vault, request: &CommitClipRequest) -> Result<CommittedClipNote, String> {
    let folder = match request.kind {
        ClipKind::Library => {
            let media = request
                .media
                .ok_or_else(|| "Library clips require a valid media kind.".to_owned())?;
            if let Some(custom) = request.folder.as_deref()
                && !custom.trim().is_empty()
                && custom.trim() != media.vault_folder()
            {
                return Err("Library clips must be saved inside their Rating/<media> folder.".to_owned());
            }
            media.vault_folder().to_owned()
        }
        ClipKind::Note => {
            if request.media.is_some() {
                return Err("Note clips cannot specify a library media kind.".to_owned());
            }
            match request.folder.as_deref() {
                Some(raw) if !raw.is_empty() => validate_clip_folder(raw)?,
                _ => String::new(),
            }
        }
    };

    let stem = sanitize_clip_title(&request.title)?;
    if request.kind == ClipKind::Note && folder.is_empty() && stem.eq_ignore_ascii_case("agents") {
        return Err("Cannot save a clip directly to vault-root AGENTS.md.".to_owned());
    }
    let normalized = normalize_clip_content(&request.content, MAX_CLIP_CONTENT_BYTES)?;

    let vault_root = PathBuf::from(vault.root());
    reject_folder_symlinks(&vault_root, &folder)?;

    for attempt in 1..=MAX_CLIP_COLLISION_ATTEMPTS {
        let filename = if attempt == 1 {
            format!("{stem}.md")
        } else {
            format!("{stem} ({attempt}).md")
        };
        let relative_path = if folder.is_empty() {
            filename
        } else {
            format!("{folder}/{filename}")
        };
        match vault.create_note(&relative_path, &normalized) {
            Ok(()) => {
                let size = normalized.len() as u64;
                return Ok(CommittedClipNote {
                    path: relative_path,
                    content: normalized,
                    size,
                });
            }
            Err(VaultError::Exists(_)) => continue,
            Err(err) => return Err(err.to_string()),
        }
    }

    Err("Could not find a unique filename for this clip after 1000 attempts.".to_owned())
}

#[cfg(target_os = "macos")]
pub fn read_clipboard_text() -> Result<Option<String>, String> {
    let mut buf = vec![0u8; MAX_CLIP_CONTENT_BYTES];
    let mut len: usize = 0;
    let status = unsafe { epizen_read_clipboard_utf8(buf.as_mut_ptr(), buf.len(), &mut len) };
    match status {
        0 => Ok(None),
        1 => {
            buf.truncate(len);
            let text = String::from_utf8(buf).map_err(|_| "Clipboard does not contain valid UTF-8 text.".to_owned())?;
            if text.trim().is_empty() {
                return Ok(None);
            }
            Ok(Some(normalize_clip_content(&text, MAX_CLIP_CONTENT_BYTES)?))
        }
        -2 => Err(format!(
            "Clipboard content exceeds the {} KB clip limit.",
            MAX_CLIP_CONTENT_BYTES / 1024
        )),
        _ => Err("Could not read text from the clipboard.".to_owned()),
    }
}

#[cfg(not(target_os = "macos"))]
pub fn read_clipboard_text() -> Result<Option<String>, String> {
    Ok(None)
}

#[tauri::command]
pub fn clip_list_pending(
    window: tauri::WebviewWindow,
    settings: SharedSettings<'_>,
) -> Result<Vec<PendingClipRequest>, String> {
    crate::require_main_window(&window)?;
    list_pending_clips(&settings.config_dir())
}

#[tauri::command]
pub fn clip_ack_pending(
    window: tauri::WebviewWindow,
    settings: SharedSettings<'_>,
    clip_id: String,
) -> Result<(), String> {
    crate::require_main_window(&window)?;
    remove_pending_clip(&settings.config_dir(), &clip_id)
}

#[tauri::command]
pub fn clip_read_clipboard(window: tauri::WebviewWindow) -> Result<Option<String>, String> {
    crate::require_main_window(&window)?;
    read_clipboard_text()
}

#[tauri::command]
pub async fn clip_commit_note(
    window: tauri::WebviewWindow,
    state: Shared<'_>,
    request: CommitClipRequest,
) -> Result<CommittedClipNote, String> {
    crate::require_main_window(&window)?;
    let state = std::sync::Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        let vault = guard.vault_for_note(Some(&request.root))?;
        commit_clip_note_to_vault(vault, &request)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_note_and_library_clip_links() {
        let note = parse_clip_deep_link(
            "epizen://clip?kind=note&folder=Clippings%2FArticles&title=Calm%20Tools&content=%23%20Calm%20Tools%0A%0ABody&url=https%3A%2F%2Fexample.org%2Fcalm&open=1",
        )
        .unwrap();
        assert_eq!(note.kind, ClipKind::Note);
        assert_eq!(note.media, None);
        assert_eq!(note.folder.as_deref(), Some("Clippings/Articles"));
        assert_eq!(note.title, "Calm Tools");
        assert_eq!(note.source, ClipSource::Inline);
        assert_eq!(note.content.as_deref(), Some("# Calm Tools\n\nBody\n"));
        assert_eq!(note.url.as_deref(), Some("https://example.org/calm"));
        assert!(note.open);

        let clipboard_note = parse_clip_deep_link(
            "epizen://clip?kind=note&title=Long%20Essay&source=clipboard&open=0",
        )
        .unwrap();
        assert_eq!(clipboard_note.kind, ClipKind::Note);
        assert_eq!(clipboard_note.folder, None);
        assert_eq!(clipboard_note.source, ClipSource::Clipboard);
        assert_eq!(clipboard_note.content, None);
        assert!(!clipboard_note.open);

        // Library media kinds & aliases match src/lib/library.ts folders exactly
        let cases = [
            ("book", LibraryMediaKind::Book, "Rating/books"),
            ("books", LibraryMediaKind::Book, "Rating/books"),
            ("film", LibraryMediaKind::Film, "Rating/kino"),
            ("kino", LibraryMediaKind::Film, "Rating/kino"),
            ("album", LibraryMediaKind::Album, "Rating/music"),
            ("music", LibraryMediaKind::Album, "Rating/music"),
            ("podcast", LibraryMediaKind::Podcast, "Rating/podcasts"),
            ("podcasts", LibraryMediaKind::Podcast, "Rating/podcasts"),
            ("video", LibraryMediaKind::Video, "Rating/youtube"),
            ("youtube", LibraryMediaKind::Video, "Rating/youtube"),
        ];
        for (param, expected_kind, expected_folder) in cases {
            let url = format!("epizen://clip?kind=library&media={param}&title=Sample&source=clipboard");
            let parsed = parse_clip_deep_link(&url).unwrap();
            assert_eq!(parsed.kind, ClipKind::Library);
            assert_eq!(parsed.media, Some(expected_kind));
            assert_eq!(parsed.media.unwrap().vault_folder(), expected_folder);
            assert!(parsed.open);
        }
    }

    #[test]
    fn rejects_unknown_duplicate_and_forbidden_parameters() {
        assert!(parse_clip_deep_link("epizen://other?kind=note&title=A&content=B").is_err());
        assert!(parse_clip_deep_link("epizen://clip/extra?kind=note&title=A&content=B").is_err());
        assert!(parse_clip_deep_link("epizen://clip?kind=note&title=A&content=B#frag").is_err());
        assert!(parse_clip_deep_link("epizen://user:pass@clip?kind=note&title=A&content=B").is_err());
        assert!(parse_clip_deep_link("epizen://clip?kind=note&title=A&content=B&path=/etc/passwd").is_err());
        assert!(parse_clip_deep_link("epizen://clip?kind=note&title=A&content=B&file=/tmp/x.md").is_err());
        assert!(parse_clip_deep_link("epizen://clip?kind=note&title=A&content=B&vault=/other").is_err());
        assert!(parse_clip_deep_link("epizen://clip?kind=note&title=A&content=B&unknown=1").is_err());
        // Duplicate parameters rejected
        assert!(parse_clip_deep_link("epizen://clip?kind=note&kind=note&title=A&content=B").is_err());
        // Mismatched kind/media/folder/source combinations
        assert!(parse_clip_deep_link("epizen://clip?kind=library&title=Book&source=clipboard").is_err());
        assert!(parse_clip_deep_link("epizen://clip?kind=library&media=book&folder=Custom&title=Book&source=clipboard").is_err());
        assert!(parse_clip_deep_link("epizen://clip?kind=note&media=book&title=Note&source=clipboard").is_err());
        assert!(parse_clip_deep_link("epizen://clip?kind=note&title=Note").is_err());
        assert!(parse_clip_deep_link("epizen://clip?kind=note&title=Note&source=clipboard&content=Sneaky").is_err());
        assert!(parse_clip_deep_link("epizen://clip?kind=note&title=Note&content=Hi&open=maybe").is_err());
        // Unsafe external URLs
        assert!(parse_clip_deep_link("epizen://clip?kind=note&title=A&content=B&url=javascript:alert(1)").is_err());
        assert!(parse_clip_deep_link("epizen://clip?kind=note&title=A&content=B&url=file:///etc/passwd").is_err());
        assert!(parse_clip_deep_link("epizen://clip?kind=note&title=A&content=B&url=https://u:p@example.org").is_err());
    }

    #[test]
    fn rejects_path_traversal_dotfolders_backslashes_and_control_chars() {
        let bad_folders = [
            "../outside",
            "a/../b",
            "/etc/passwd",
            "Clippings/",
            "a//b",
            "a\\b",
            ".git",
            ".epizen",
            "Notes/.hidden",
            "a/b/c/d/e/f/g/h/i",
            "C:drive",
            "Folder.",
            "CON",
        ];
        for bad in bad_folders {
            assert!(validate_clip_folder(bad).is_err(), "expected folder to fail: {bad}");
        }
        // Encoded NUL and traversal in URI
        assert!(parse_clip_deep_link("epizen://clip?kind=note&folder=..%2Fsecret&title=A&content=B").is_err());
        assert!(parse_clip_deep_link("epizen://clip?kind=note&folder=foo%00bar&title=A&content=B").is_err());
        assert!(parse_clip_deep_link("epizen://clip?kind=note&folder=.git&title=A&content=B").is_err());
        assert!(parse_clip_deep_link("epizen://clip?kind=note&folder=a%5Cb&title=A&content=B").is_err());
        assert!(parse_clip_deep_link("epizen://clip?kind=note&title=Hi%00There&content=B").is_err());
        assert!(parse_clip_deep_link("epizen://clip?kind=note&title=Hi%0AThere&content=B").is_err());
        assert!(parse_clip_deep_link("epizen://clip?kind=note&title=A&content=Hello%00World").is_err());
    }

    #[test]
    fn sanitizes_titles_and_enforces_size_limits() {
        assert_eq!(sanitize_clip_title("  My: Essay / Part #1 [Draft].md  ").unwrap(), "My Essay Part 1 Draft");
        assert_eq!(sanitize_clip_title("...Hidden Leading Dots").unwrap(), "Hidden Leading Dots");
        assert!(sanitize_clip_title("...").is_err());
        assert!(sanitize_clip_title("///").is_err());
        assert!(sanitize_clip_title("CON").is_err());

        let long_title = "a".repeat(MAX_CLIP_TITLE_BYTES + 1);
        assert!(sanitize_clip_title(&long_title).is_err());

        let exact_inline = "x".repeat(MAX_CLIP_INLINE_CONTENT_BYTES - 1);
        let ok_url = format!("epizen://clip?kind=note&title=Ok&content={exact_inline}");
        assert!(parse_clip_deep_link(&ok_url).is_ok());

        let over_inline = "x".repeat(MAX_CLIP_INLINE_CONTENT_BYTES + 1);
        let bad_url = format!("epizen://clip?kind=note&title=TooBig&content={over_inline}");
        assert!(parse_clip_deep_link(&bad_url).is_err());

        let over_uri = format!("epizen://clip?kind=note&title=Huge&content={}", "a".repeat(MAX_CLIP_URI_BYTES));
        assert!(parse_clip_deep_link(&over_uri).is_err());
    }

    #[test]
    fn commits_notes_with_atomic_deduplication_library_confinement_and_symlink_rejection() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(dir.path()).unwrap();

        // First note creates Clippings/Calm Tools.md
        let first = commit_clip_note_to_vault(
            &vault,
            &CommitClipRequest {
                root: vault.root(),
                kind: ClipKind::Note,
                media: None,
                folder: Some("Clippings".to_owned()),
                title: "Calm: Tools?".to_owned(),
                content: "# Calm Tools\nFirst".to_owned(),
            },
        )
        .unwrap();
        assert_eq!(first.path, "Clippings/Calm Tools.md");

        // Second note with same title deduplicates to Calm Tools (2).md without overwriting first
        let second = commit_clip_note_to_vault(
            &vault,
            &CommitClipRequest {
                root: vault.root(),
                kind: ClipKind::Note,
                media: None,
                folder: Some("Clippings".to_owned()),
                title: "Calm Tools".to_owned(),
                content: "# Calm Tools\nSecond".to_owned(),
            },
        )
        .unwrap();
        assert_eq!(second.path, "Clippings/Calm Tools (2).md");
        assert_eq!(vault.read_note("Clippings/Calm Tools.md").unwrap(), "# Calm Tools\nFirst\n");
        assert_eq!(vault.read_note("Clippings/Calm Tools (2).md").unwrap(), "# Calm Tools\nSecond\n");

        // Library note lands strictly inside Rating/books
        let book = commit_clip_note_to_vault(
            &vault,
            &CommitClipRequest {
                root: vault.root(),
                kind: ClipKind::Library,
                media: Some(LibraryMediaKind::Book),
                folder: None,
                title: "Dune".to_owned(),
                content: "---\nAuthor: Frank Herbert\n---\n".to_owned(),
            },
        )
        .unwrap();
        assert_eq!(book.path, "Rating/books/Dune.md");

        // Rejects custom folder override on Library clip
        assert!(commit_clip_note_to_vault(
            &vault,
            &CommitClipRequest {
                root: vault.root(),
                kind: ClipKind::Library,
                media: Some(LibraryMediaKind::Book),
                folder: Some("Other".to_owned()),
                title: "Dune".to_owned(),
                content: "Body".to_owned(),
            },
        )
        .is_err());

        // Rejects symlinked folder even if target is outside or inside vault
        #[cfg(unix)]
        {
            let outside = tempfile::tempdir().unwrap();
            std::os::unix::fs::symlink(outside.path(), dir.path().join("LinkedFolder")).unwrap();
            assert!(commit_clip_note_to_vault(
                &vault,
                &CommitClipRequest {
                    root: vault.root(),
                    kind: ClipKind::Note,
                    media: None,
                    folder: Some("LinkedFolder".to_owned()),
                    title: "Escape".to_owned(),
                    content: "Nope".to_owned(),
                },
            )
            .is_err());
        }
    }

    #[test]
    fn enqueues_lists_and_removes_pending_clips_for_cold_start() {
        let cfg = tempfile::tempdir().unwrap();
        let req = enqueue_clip_deep_link(
            cfg.path(),
            "epizen://clip?kind=library&media=kino&title=Stalker&source=clipboard",
        )
        .unwrap();
        assert_eq!(req.kind, ClipKind::Library);
        assert_eq!(req.media, Some(LibraryMediaKind::Film));
        assert_eq!(req.source, ClipSource::Clipboard);

        let listed = list_pending_clips(cfg.path()).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, req.id);

        remove_pending_clip(cfg.path(), &req.id).unwrap();
        assert!(list_pending_clips(cfg.path()).unwrap().is_empty());
    }

    #[test]
    fn handles_multibyte_utf8_titles_without_panicking() {
        assert_eq!(sanitize_clip_title("🎉").unwrap(), "🎉");
        assert_eq!(sanitize_clip_title("Note 🎉").unwrap(), "Note 🎉");
        assert_eq!(sanitize_clip_title("éé").unwrap(), "éé");
        assert_eq!(sanitize_clip_title("あa").unwrap(), "あa");
        assert_eq!(sanitize_clip_title("日本語🎉.MD").unwrap(), "日本語🎉");
        assert_eq!(sanitize_clip_title("Café.md").unwrap(), "Café");

        let parsed = parse_clip_deep_link(
            "epizen://clip?kind=note&title=%F0%9F%8E%89&content=Hello",
        )
        .unwrap();
        assert_eq!(parsed.title, "🎉");
    }

    #[test]
    fn rejects_vault_root_agents_md_via_clip_and_caps_pending_queue_with_private_perms() {
        // Vault-root AGENTS.md (any casing) is blocked at parse and commit time.
        for title in ["AGENTS", "agents", "Agents.md"] {
            let url = format!("epizen://clip?kind=note&title={title}&content=override");
            assert!(parse_clip_deep_link(&url).is_err(), "expected root {title} to fail");
        }
        // Subfolder AGENTS note is not vault-root.
        assert!(parse_clip_deep_link("epizen://clip?kind=note&folder=Clippings&title=AGENTS&content=ok").is_ok());

        let vault_dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(vault_dir.path()).unwrap();
        assert!(commit_clip_note_to_vault(
            &vault,
            &CommitClipRequest {
                root: vault.root(),
                kind: ClipKind::Note,
                media: None,
                folder: None,
                title: "AGENTS".to_owned(),
                content: "override".to_owned(),
            },
        )
        .is_err());

        // Cap pending queue at MAX_PENDING_CLIPS (64) and enforce 0o700/0o600 permissions.
        let cfg = tempfile::tempdir().unwrap();
        let mut last_id = String::new();
        for i in 0..MAX_PENDING_CLIPS {
            let url = format!("epizen://clip?kind=note&folder=Clippings&title=Note%20{i}&content=Body%20{i}");
            last_id = enqueue_clip_deep_link(cfg.path(), &url).unwrap().id;
        }
        assert!(
            enqueue_clip_deep_link(
                cfg.path(),
                "epizen://clip?kind=note&folder=Clippings&title=Overflow&content=Body",
            )
            .is_err()
        );

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let dir = cfg.path().join("clip-inbox").join("pending");
            assert_eq!(fs::metadata(&dir).unwrap().permissions().mode() & 0o777, 0o700);
            let file = dir.join(format!("{last_id}.json"));
            assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        }
    }
}
