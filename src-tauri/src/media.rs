//! Custom `epizen-media://` protocol and disk-cached macOS ImageIO thumbnails.
//!
//! All vault paths are strictly validated through `Vault::image_path` (canonical containment,
//! no traversal, no escaping symlinks, image extensions only). Generated thumbnails live
//! strictly outside the vault under `~/Library/Caches/dev.epizen.desktop/thumbs/`.

use crate::{Vault, VaultError, VaultState};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::RwLock;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

const MIN_THUMB_PX: u32 = 16;
const MAX_THUMB_PX: u32 = 2048;
const MAX_CACHE_FILES: usize = 1500;
const MAX_CACHE_BYTES: u64 = 128 * 1024 * 1024;
const PRUNE_EVERY_WRITES: u64 = 32;
const IMMUTABLE_CACHE_CONTROL: &str = "public, max-age=31536000, immutable";

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn epizen_render_thumbnail(
        file_path_utf8: *const std::ffi::c_char,
        max_pixel_size: u32,
        out_data: *mut *mut u8,
        out_len: *mut usize,
        out_is_png: *mut u8,
    ) -> i32;
    fn epizen_free_bytes(ptr: *mut u8);
}

pub struct MediaCache {
    dir: PathBuf,
    writes: AtomicU64,
    max_files: usize,
    max_bytes: u64,
}

impl MediaCache {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            writes: AtomicU64::new(0),
            max_files: MAX_CACHE_FILES,
            max_bytes: MAX_CACHE_BYTES,
        }
    }

    #[cfg(test)]
    fn with_limits(dir: PathBuf, max_files: usize, max_bytes: u64) -> Self {
        Self {
            dir,
            writes: AtomicU64::new(0),
            max_files,
            max_bytes,
        }
    }

    /// True only when the cache directory is strictly outside the active vault root (ADR-0001).
    fn outside_vault(&self, vault_root: &str) -> bool {
        let root = Path::new(vault_root);
        !self.dir.starts_with(root)
    }

    fn read_cached(&self, key: &str) -> Option<(Vec<u8>, &'static str)> {
        let jpg = self.dir.join(format!("{key}.jpg"));
        if let Ok(bytes) = fs::read(&jpg) {
            return Some((bytes, "image/jpeg"));
        }
        let png = self.dir.join(format!("{key}.png"));
        if let Ok(bytes) = fs::read(&png) {
            return Some((bytes, "image/png"));
        }
        None
    }

    fn store_cached(&self, key: &str, bytes: &[u8], is_png: bool) {
        if fs::create_dir_all(&self.dir).is_err() {
            return;
        }
        let ext = if is_png { "png" } else { "jpg" };
        let final_path = self.dir.join(format!("{key}.{ext}"));
        let seq = self.writes.fetch_add(1, Ordering::Relaxed);
        let tmp_path = self.dir.join(format!(".tmp-{}-{seq}.{ext}", std::process::id()));
        if fs::write(&tmp_path, bytes).is_ok() {
            if fs::rename(&tmp_path, &final_path).is_err() {
                let _ = fs::remove_file(&tmp_path);
            }
        } else {
            let _ = fs::remove_file(&tmp_path);
        }
        if seq.is_multiple_of(PRUNE_EVERY_WRITES) {
            self.prune();
        }
    }

    fn prune(&self) {
        let Ok(entries) = fs::read_dir(&self.dir) else { return };
        let mut files: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
        let mut total_bytes: u64 = 0;
        for entry in entries.flatten() {
            let path = entry.path();
            if path.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with('.')) {
                continue;
            }
            let Ok(meta) = entry.metadata() else { continue };
            if !meta.is_file() { continue; }
            let size = meta.len();
            let modified = meta.modified().unwrap_or(UNIX_EPOCH);
            total_bytes = total_bytes.saturating_add(size);
            files.push((path, size, modified));
        }
        if files.len() <= self.max_files && total_bytes <= self.max_bytes {
            return;
        }
        // Evict oldest files first down to 80% of the cap.
        files.sort_by_key(|(_, _, modified)| *modified);
        let target_files = (self.max_files * 4) / 5;
        let target_bytes = (self.max_bytes * 4) / 5;
        let mut remaining_files = files.len();
        for (path, size, _) in files {
            if remaining_files <= target_files && total_bytes <= target_bytes {
                break;
            }
            if fs::remove_file(&path).is_ok() {
                remaining_files = remaining_files.saturating_sub(1);
                total_bytes = total_bytes.saturating_sub(size);
            }
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub struct MediaRequest {
    pub path: String,
    pub width: Option<u32>,
}

#[derive(Debug)]
pub struct MediaResponse {
    pub status: u16,
    pub content_type: &'static str,
    pub etag: Option<String>,
    pub cache_control: Option<&'static str>,
    pub body: Vec<u8>,
}

pub(crate) fn percent_decode(input: &str) -> Result<String, u16> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return Err(400);
            }
            let hi = hex_val(bytes[i + 1]).ok_or(400u16)?;
            let lo = hex_val(bytes[i + 2]).ok_or(400u16)?;
            let decoded = (hi << 4) | lo;
            if decoded == 0 {
                return Err(400);
            }
            out.push(decoded);
            i += 3;
        } else {
            if bytes[i] == 0 {
                return Err(400);
            }
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| 400u16)
}

fn hex_val(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

pub fn parse_media_request(uri_path: &str, query: Option<&str>) -> Result<MediaRequest, u16> {
    let trimmed = uri_path.strip_prefix('/').unwrap_or(uri_path);
    if trimmed.is_empty() {
        return Err(400);
    }
    let path = percent_decode(trimmed)?;
    let mut width = None;
    if let Some(q) = query {
        for pair in q.split('&') {
            if let Some(raw_w) = pair.strip_prefix("w=")
                && let Ok(parsed) = raw_w.parse::<u32>()
                && parsed > 0
            {
                width = Some(parsed.clamp(MIN_THUMB_PX, MAX_THUMB_PX));
            }
        }
    }
    Ok(MediaRequest { path, width })
}

fn mime_for_path(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => "application/octet-stream",
    }
}

fn supports_thumbnail(path: &Path) -> bool {
    !matches!(
        path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str(),
        "svg" | "gif"
    )
}

#[cfg(target_os = "macos")]
fn render_native_thumbnail(path: &Path, max_px: u32) -> Option<(Vec<u8>, bool)> {
    let c_path = std::ffi::CString::new(path.as_os_str().as_encoded_bytes()).ok()?;
    let mut out_ptr: *mut u8 = std::ptr::null_mut();
    let mut out_len: usize = 0;
    let mut out_is_png: u8 = 0;
    // SAFETY: `c_path` is a valid NUL-terminated UTF-8 path; outputs are valid pointers and freed via `epizen_free_bytes`.
    let rc = unsafe {
        epizen_render_thumbnail(c_path.as_ptr(), max_px, &mut out_ptr, &mut out_len, &mut out_is_png)
    };
    if rc != 0 || out_ptr.is_null() || out_len == 0 {
        if !out_ptr.is_null() {
            // SAFETY: pointer was allocated by `epizen_render_thumbnail`.
            unsafe { epizen_free_bytes(out_ptr); }
        }
        return None;
    }
    // SAFETY: `out_ptr` points to `out_len` initialized bytes allocated by `malloc`.
    let bytes = unsafe { std::slice::from_raw_parts(out_ptr, out_len).to_vec() };
    // SAFETY: releases the buffer allocated in `epizen_render_thumbnail`.
    unsafe { epizen_free_bytes(out_ptr); }
    Some((bytes, out_is_png != 0))
}

#[cfg(not(target_os = "macos"))]
fn render_native_thumbnail(_path: &Path, _max_px: u32) -> Option<(Vec<u8>, bool)> {
    None
}

fn cache_key(real: &Path, modified: SystemTime, size: u64, width: Option<u32>) -> String {
    let dur = modified.duration_since(UNIX_EPOCH).unwrap_or_default();
    let mut hasher = Sha256::new();
    hasher.update(real.as_os_str().as_encoded_bytes());
    hasher.update(b"|");
    hasher.update(dur.as_secs().to_le_bytes());
    hasher.update(dur.subsec_nanos().to_le_bytes());
    hasher.update(size.to_le_bytes());
    hasher.update(width.unwrap_or(0).to_le_bytes());
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(32);
    for byte in &digest[..16] {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    hex
}

pub fn serve_media(
    vault: &Vault,
    cache: &MediaCache,
    req: &MediaRequest,
    if_none_match: Option<&str>,
) -> MediaResponse {
    let real = match vault.image_path(&req.path) {
        Ok(path) => path,
        Err(VaultError::NotFound(_)) => return error_response(404),
        Err(VaultError::InvalidPath(_) | VaultError::WrongKind(_)) => return error_response(403),
        Err(_) => return error_response(500),
    };
    let Ok(meta) = fs::metadata(&real) else {
        return error_response(404);
    };
    let modified = meta.modified().unwrap_or(UNIX_EPOCH);
    let size = meta.len();
    let effective_width = req.width.filter(|_| supports_thumbnail(&real));
    let key = cache_key(&real, modified, size, effective_width);
    let etag = format!("\"{key}\"");

    if if_none_match.is_some_and(|tag| tag.trim() == etag) {
        return MediaResponse {
            status: 304,
            content_type: "application/octet-stream",
            etag: Some(etag),
            cache_control: Some(IMMUTABLE_CACHE_CONTROL),
            body: Vec::new(),
        };
    }

    if let Some(max_px) = effective_width {
        let can_disk_cache = cache.outside_vault(&vault.root());
        if can_disk_cache && let Some((bytes, mime)) = cache.read_cached(&key) {
            return MediaResponse {
                status: 200,
                content_type: mime,
                etag: Some(etag),
                cache_control: Some(IMMUTABLE_CACHE_CONTROL),
                body: bytes,
            };
        }
        if let Some((bytes, is_png)) = render_native_thumbnail(&real, max_px) {
            if can_disk_cache {
                cache.store_cached(&key, &bytes, is_png);
            }
            return MediaResponse {
                status: 200,
                content_type: if is_png { "image/png" } else { "image/jpeg" },
                etag: Some(etag),
                cache_control: Some(IMMUTABLE_CACHE_CONTROL),
                body: bytes,
            };
        }
    }

    match fs::read(&real) {
        Ok(bytes) => MediaResponse {
            status: 200,
            content_type: mime_for_path(&real),
            etag: Some(etag),
            cache_control: Some(IMMUTABLE_CACHE_CONTROL),
            body: bytes,
        },
        Err(_) => error_response(404),
    }
}

fn error_response(status: u16) -> MediaResponse {
    MediaResponse {
        status,
        content_type: "text/plain",
        etag: None,
        cache_control: None,
        body: Vec::new(),
    }
}

pub fn handle_protocol_request(
    app: &tauri::AppHandle,
    request: &tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    let uri = request.uri();
    let parsed = match parse_media_request(uri.path(), uri.query()) {
        Ok(req) => req,
        Err(status) => return build_http_response(error_response(status)),
    };
    let if_none_match = request
        .headers()
        .get("if-none-match")
        .and_then(|v| v.to_str().ok());
    let state = app.state::<RwLock<VaultState>>();
    let cache = app.state::<MediaCache>();
    let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
    let response = match guard.vault() {
        Ok(vault) => serve_media(vault, &cache, &parsed, if_none_match),
        Err(_) => error_response(404),
    };
    build_http_response(response)
}

fn build_http_response(resp: MediaResponse) -> tauri::http::Response<Vec<u8>> {
    let mut builder = tauri::http::Response::builder()
        .status(resp.status)
        .header("content-type", resp.content_type);
    if let Some(etag) = resp.etag {
        builder = builder.header("etag", etag);
    }
    if let Some(cc) = resp.cache_control {
        builder = builder.header("cache-control", cc);
    }
    builder.body(resp.body).unwrap_or_else(|_| {
        tauri::http::Response::builder()
            .status(500)
            .body(Vec::new())
            .expect("valid fallback response")
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    unsafe extern "C" {
        fn epizen_write_oriented_jpeg_for_test(
            file_path_utf8: *const std::ffi::c_char,
            width: u32,
            height: u32,
            orientation: i32,
        ) -> i32;
        fn epizen_image_dimensions_for_test(
            bytes: *const u8,
            len: usize,
            out_width: *mut u32,
            out_height: *mut u32,
        ) -> i32;
    }

    #[test]
    fn rejects_traversal_hidden_non_image_and_escaping_symlink() {
        let vault_dir = tempfile::tempdir().unwrap();
        let outside_dir = tempfile::tempdir().unwrap();
        let cache_dir = tempfile::tempdir().unwrap();
        let outside_img = outside_dir.path().join("secret.png");
        fs::write(&outside_img, b"\x89PNG\r\n\x1a\nsecret").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(&outside_img, vault_dir.path().join("escape.png")).unwrap();
        fs::create_dir_all(vault_dir.path().join(".hidden")).unwrap();
        fs::write(vault_dir.path().join(".hidden/secret.png"), b"\x89PNG\r\n\x1a\n").unwrap();
        fs::write(vault_dir.path().join("note.md"), "# Secret").unwrap();

        let vault = Vault::open(vault_dir.path()).unwrap();
        let cache = MediaCache::new(cache_dir.path().to_path_buf());

        for bad in ["../outside.png", "/etc/passwd.png", ".hidden/secret.png", "escape.png", "note.md"] {
            let req = MediaRequest { path: bad.into(), width: Some(128) };
            let resp = serve_media(&vault, &cache, &req, None);
            assert_eq!(resp.status, 403, "expected 403 for {bad}");
            assert!(resp.body.is_empty());
        }
        assert_eq!(fs::read_dir(cache_dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn parses_encoded_unicode_paths_and_clamps_width() {
        let req = parse_media_request("/Rating/kino/_attachments/My%20Cover%20%D0%A4.jpg", Some("w=384&v=1")).unwrap();
        assert_eq!(req.path, "Rating/kino/_attachments/My Cover Ф.jpg");
        assert_eq!(req.width, Some(384));

        let huge = parse_media_request("/a.jpg", Some("w=999999")).unwrap();
        assert_eq!(huge.width, Some(MAX_THUMB_PX));

        let tiny = parse_media_request("/a.jpg", Some("w=4")).unwrap();
        assert_eq!(tiny.width, Some(MIN_THUMB_PX));

        assert_eq!(parse_media_request("/bad%00.jpg", None), Err(400));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn generates_exif_oriented_thumbnails_hits_cache_and_enforces_bounds() {
        let vault_dir = tempfile::tempdir().unwrap();
        let cache_dir = tempfile::tempdir().unwrap();
        let img_path = vault_dir.path().join("covers/rotated.jpg");
        fs::create_dir_all(img_path.parent().unwrap()).unwrap();

        // Create a landscape 600x200 JPEG tagged with EXIF Orientation 6 (90° CW -> portrait 200x600).
        let c_path = std::ffi::CString::new(img_path.as_os_str().as_encoded_bytes()).unwrap();
        let rc = unsafe { epizen_write_oriented_jpeg_for_test(c_path.as_ptr(), 600, 200, 6) };
        assert_eq!(rc, 0, "failed to create EXIF-oriented test JPEG");

        let vault = Vault::open(vault_dir.path()).unwrap();
        let cache = MediaCache::with_limits(cache_dir.path().to_path_buf(), 2, 1024 * 1024);
        let req = MediaRequest { path: "covers/rotated.jpg".into(), width: Some(120) };

        // Cache miss -> generates oriented portrait thumbnail on disk.
        let first = serve_media(&vault, &cache, &req, None);
        assert_eq!(first.status, 200);
        assert_eq!(first.content_type, "image/jpeg");
        assert_eq!(first.cache_control, Some(IMMUTABLE_CACHE_CONTROL));
        assert!(first.etag.is_some());

        let mut tw = 0u32;
        let mut th = 0u32;
        let dim_rc = unsafe {
            epizen_image_dimensions_for_test(first.body.as_ptr(), first.body.len(), &mut tw, &mut th)
        };
        assert_eq!(dim_rc, 0);
        assert!(th > tw, "EXIF orientation 6 must produce portrait thumbnail, got {tw}x{th}");
        assert!(th <= 120 && tw <= 120, "thumbnail exceeded max size: {tw}x{th}");

        // Cache file must exist strictly in cache_dir, never inside the vault.
        let cached_files: Vec<_> = fs::read_dir(cache_dir.path()).unwrap().flatten().collect();
        assert_eq!(cached_files.len(), 1);
        assert!(!vault_dir.path().join("thumbs").exists());

        // Cache hit returns identical bytes, and matching ETag returns 304.
        let second = serve_media(&vault, &cache, &req, None);
        assert_eq!(second.status, 200);
        assert_eq!(second.body, first.body);

        let not_modified = serve_media(&vault, &cache, &req, first.etag.as_deref());
        assert_eq!(not_modified.status, 304);
        assert!(not_modified.body.is_empty());

        // Pruning bounds cache growth cleanly.
        for w in [64u32, 96, 160, 200] {
            let r = MediaRequest { path: "covers/rotated.jpg".into(), width: Some(w) };
            assert_eq!(serve_media(&vault, &cache, &r, None).status, 200);
        }
        cache.prune();
        let after_prune = fs::read_dir(cache_dir.path()).unwrap().count();
        assert!(after_prune <= 2, "expected pruned cache <= 2 files, got {after_prune}");
    }
}
