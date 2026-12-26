//! Custom `epizen-media://` protocol and disk-cached macOS ImageIO thumbnails.
//!
//! All vault paths are strictly validated through `Vault::image_path` (canonical containment,
//! no traversal, no escaping symlinks, image extensions only). Generated thumbnails live
//! strictly outside the vault under `~/Library/Caches/dev.epizen.desktop/thumbs/`.

use crate::{SharedVault, VaultError};
#[cfg(test)]
use crate::Vault;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

const MIN_THUMB_PX: u32 = 16;
const MAX_THUMB_PX: u32 = 2048;
const MAX_MEDIA_BYTES: u64 = 32 * 1024 * 1024;
const MAX_CACHE_FILES: usize = 1500;
const MAX_CACHE_BYTES: u64 = 128 * 1024 * 1024;
const PRUNE_EVERY_WRITES: u64 = 32;
const IMMUTABLE_CACHE_CONTROL: &str = "public, max-age=31536000, immutable";
const SVG_CSP: &str = "default-src 'none'; sandbox";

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

type SingleflightResult = Option<(Vec<u8>, bool)>;
type SingleflightSlot = Arc<(Mutex<Option<SingleflightResult>>, Condvar)>;

const TOUCH_MTIME_INTERVAL_SECS: u64 = 3600;

pub struct MediaCache {
    dir: PathBuf,
    writes: AtomicU64,
    pruning: Arc<AtomicBool>,
    inflight: Mutex<HashMap<String, SingleflightSlot>>,
    outside_cache: Mutex<HashMap<String, bool>>,
    max_files: usize,
    max_bytes: u64,
}

fn canonicalize_or_ancestor(path: &Path) -> Option<PathBuf> {
    if let Ok(canon) = fs::canonicalize(path) {
        return Some(canon);
    }
    let mut missing = Vec::new();
    let mut cursor = path;
    loop {
        let name = cursor.file_name()?.to_os_string();
        missing.push(name);
        cursor = cursor.parent()?;
        if cursor.as_os_str().is_empty() {
            return None;
        }
        if let Ok(mut canon) = fs::canonicalize(cursor) {
            for part in missing.into_iter().rev() {
                canon.push(part);
            }
            return Some(canon);
        }
    }
}

fn ensure_private_cache_dir(dir: &Path) -> bool {
    if fs::create_dir_all(dir).is_err() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if fs::set_permissions(dir, fs::Permissions::from_mode(0o700)).is_err() {
            return false;
        }
    }
    true
}

fn touch_mtime_if_stale(path: &Path, modified: Option<SystemTime>) {
    let stale = match modified {
        Some(ts) => SystemTime::now()
            .duration_since(ts)
            .is_ok_and(|age| age.as_secs() >= TOUCH_MTIME_INTERVAL_SECS),
        None => true,
    };
    if stale && let Ok(file) = fs::OpenOptions::new().write(true).open(path) {
        let _ = file.set_modified(SystemTime::now());
    }
}

fn prune_dir(dir: &Path, max_files: usize, max_bytes: u64) {
    let Ok(entries) = fs::read_dir(dir) else { return };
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
    if files.len() <= max_files && total_bytes <= max_bytes {
        return;
    }
    // Evict least-recently-used (oldest modified/touched) files down to 80% of the cap.
    files.sort_by_key(|(_, _, modified)| *modified);
    let target_files = (max_files * 4) / 5;
    let target_bytes = (max_bytes * 4) / 5;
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

impl MediaCache {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            writes: AtomicU64::new(0),
            pruning: Arc::new(AtomicBool::new(false)),
            inflight: Mutex::new(HashMap::new()),
            outside_cache: Mutex::new(HashMap::new()),
            max_files: MAX_CACHE_FILES,
            max_bytes: MAX_CACHE_BYTES,
        }
    }

    #[cfg(test)]
    fn with_limits(dir: PathBuf, max_files: usize, max_bytes: u64) -> Self {
        Self {
            dir,
            writes: AtomicU64::new(0),
            pruning: Arc::new(AtomicBool::new(false)),
            inflight: Mutex::new(HashMap::new()),
            outside_cache: Mutex::new(HashMap::new()),
            max_files,
            max_bytes,
        }
    }

    /// True only when the canonicalized cache directory is strictly outside the active vault root (ADR-0001).
    /// Cached per vault root to avoid 2× `fs::canonicalize()` syscalls on every thumbnail hit.
    fn outside_vault(&self, vault_root: &str) -> bool {
        if let Some(&cached) = self
            .outside_cache
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .get(vault_root)
        {
            return cached;
        }
        let result = (|| {
            let cache_canon = canonicalize_or_ancestor(&self.dir)?;
            let vault_canon = canonicalize_or_ancestor(Path::new(vault_root))?;
            Some(!cache_canon.starts_with(&vault_canon))
        })()
        .unwrap_or(false);
        self.outside_cache
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .insert(vault_root.to_owned(), result);
        result
    }

    fn read_cached(&self, key: &str) -> Option<(Vec<u8>, &'static str)> {
        for (ext, mime) in [("jpg", "image/jpeg"), ("png", "image/png")] {
            let path = self.dir.join(format!("{key}.{ext}"));
            let Ok(mut file) = fs::File::open(&path) else {
                continue;
            };
            let meta = file.metadata().ok();
            let capacity = meta.as_ref().map_or(0, |m| m.len().min(MAX_MEDIA_BYTES) as usize);
            let mut bytes = Vec::with_capacity(capacity);
            if file.read_to_end(&mut bytes).is_ok() {
                touch_mtime_if_stale(&path, meta.and_then(|m| m.modified().ok()));
                return Some((bytes, mime));
            }
        }
        None
    }

    /// Coalesces concurrent thumbnail renders for the same cache key so only one native decode runs.
    fn render_singleflight(
        &self,
        key: &str,
        render: impl FnOnce() -> SingleflightResult,
    ) -> SingleflightResult {
        let (slot, leader) = {
            let mut map = self.inflight.lock().unwrap_or_else(|p| p.into_inner());
            if let Some(existing) = map.get(key) {
                (Arc::clone(existing), false)
            } else {
                let created: SingleflightSlot = Arc::new((Mutex::new(None), Condvar::new()));
                map.insert(key.to_owned(), Arc::clone(&created));
                (created, true)
            }
        };

        if !leader {
            let (lock, cvar) = &*slot;
            let mut guard = lock.lock().unwrap_or_else(|p| p.into_inner());
            while guard.is_none() {
                guard = cvar.wait(guard).unwrap_or_else(|p| p.into_inner());
            }
            return guard.clone().flatten();
        }

        struct Cleanup<'a> {
            cache: &'a MediaCache,
            key: String,
            slot: SingleflightSlot,
            finished: bool,
        }
        impl Drop for Cleanup<'_> {
            fn drop(&mut self) {
                if !self.finished {
                    let (lock, cvar) = &*self.slot;
                    *lock.lock().unwrap_or_else(|p| p.into_inner()) = Some(None);
                    cvar.notify_all();
                }
                let mut map = self.cache.inflight.lock().unwrap_or_else(|p| p.into_inner());
                map.remove(&self.key);
            }
        }

        let mut guard = Cleanup {
            cache: self,
            key: key.to_owned(),
            slot: Arc::clone(&slot),
            finished: false,
        };
        let result = render();
        {
            let (lock, cvar) = &*slot;
            *lock.lock().unwrap_or_else(|p| p.into_inner()) = Some(result.clone());
            cvar.notify_all();
        }
        guard.finished = true;
        result
    }

    fn store_cached(&self, key: &str, bytes: &[u8], is_png: bool) {
        if !ensure_private_cache_dir(&self.dir) {
            return;
        }
        let ext = if is_png { "png" } else { "jpg" };
        let final_path = self.dir.join(format!("{key}.{ext}"));
        let seq = self.writes.fetch_add(1, Ordering::Relaxed);
        let tmp_path = self.dir.join(format!(".tmp-{}-{seq}.{ext}", std::process::id()));
        let mut opts = fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let wrote = opts.open(&tmp_path).and_then(|mut file| file.write_all(bytes));
        if wrote.is_ok() {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600));
            }
            if fs::rename(&tmp_path, &final_path).is_err() {
                let _ = fs::remove_file(&tmp_path);
            }
        } else {
            let _ = fs::remove_file(&tmp_path);
        }
        if seq.is_multiple_of(PRUNE_EVERY_WRITES) {
            self.schedule_prune();
        }
    }

    fn schedule_prune(&self) {
        if self
            .pruning
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            return;
        }
        let dir = self.dir.clone();
        let max_files = self.max_files;
        let max_bytes = self.max_bytes;
        let flag = Arc::clone(&self.pruning);
        let _ = std::thread::Builder::new()
            .name("epizen-media-prune".to_owned())
            .spawn(move || {
                prune_dir(&dir, max_files, max_bytes);
                flag.store(false, Ordering::Release);
            });
    }

    #[cfg(test)]
    fn prune(&self) {
        prune_dir(&self.dir, self.max_files, self.max_bytes);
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

fn matches_raster_magic(mime: &str, header: &[u8]) -> bool {
    match mime {
        "image/png" => header.starts_with(b"\x89PNG\r\n\x1a\n"),
        "image/jpeg" => header.len() >= 3 && header[0] == 0xFF && header[1] == 0xD8 && header[2] == 0xFF,
        "image/gif" => header.starts_with(b"GIF87a") || header.starts_with(b"GIF89a"),
        "image/webp" => header.len() >= 12 && &header[0..4] == b"RIFF" && &header[8..12] == b"WEBP",
        "image/svg+xml" => true,
        _ => false,
    }
}

fn read_magic_prefix(file: &mut fs::File) -> std::io::Result<([u8; 16], usize)> {
    let mut header = [0u8; 16];
    let mut filled = 0;
    while filled < header.len() {
        let n = file.read(&mut header[filled..])?;
        if n == 0 {
            break;
        }
        filled += n;
    }
    Ok((header, filled))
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

#[cfg(test)]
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
    serve_resolved_media(&vault.root(), &real, cache, req, if_none_match)
}

fn serve_resolved_media(
    vault_root: &str,
    real: &Path,
    cache: &MediaCache,
    req: &MediaRequest,
    if_none_match: Option<&str>,
) -> MediaResponse {
    // Cheap lstat first so `304 If-None-Match` and warm thumbnail cache hits skip opening the
    // original vault file altogether (ETag/cache key includes canonical path, mtime nanos, size, width).
    let Ok(stat_meta) = fs::symlink_metadata(real) else {
        return error_response(404);
    };
    if stat_meta.file_type().is_symlink() || !stat_meta.is_file() {
        return error_response(404);
    }
    let modified = stat_meta.modified().unwrap_or(UNIX_EPOCH);
    let size = stat_meta.len();
    if size > MAX_MEDIA_BYTES {
        return error_response(413);
    }
    let mime = mime_for_path(real);
    let effective_width = req.width.filter(|_| supports_thumbnail(real));
    let key = cache_key(real, modified, size, effective_width);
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

    let can_disk_cache = effective_width.is_some() && cache.outside_vault(vault_root);
    if effective_width.is_some()
        && can_disk_cache
        && let Some((bytes, cached_mime)) = cache.read_cached(&key)
    {
        return MediaResponse {
            status: 200,
            content_type: cached_mime,
            etag: Some(etag),
            cache_control: Some(IMMUTABLE_CACHE_CONTROL),
            body: bytes,
        };
    }

    // Cache miss or raw original request: open once with O_NOFOLLOW_ANY and verify magic bytes
    // and payload from the same FD (eliminating the double-open TOCTOU window).
    let (mut file, fd_meta) = match crate::vault::open_no_follow_read(real) {
        Ok(pair) => pair,
        Err(_) => return error_response(404),
    };
    let fd_size = fd_meta.len();
    if fd_size > MAX_MEDIA_BYTES {
        return error_response(413);
    }
    let (header, header_len) = match read_magic_prefix(&mut file) {
        Ok(pair) => pair,
        Err(_) => return error_response(404),
    };
    if !matches_raster_magic(mime, &header[..header_len]) {
        return error_response(415);
    }

    if let Some(max_px) = effective_width
        && let Some((bytes, is_png)) = cache.render_singleflight(&key, || {
            if can_disk_cache && let Some((cached, cached_mime)) = cache.read_cached(&key) {
                return Some((cached, cached_mime == "image/png"));
            }
            let rendered = render_native_thumbnail(real, max_px)?;
            if can_disk_cache {
                cache.store_cached(&key, &rendered.0, rendered.1);
            }
            Some(rendered)
        })
    {
        return MediaResponse {
            status: 200,
            content_type: if is_png { "image/png" } else { "image/jpeg" },
            etag: Some(etag),
            cache_control: Some(IMMUTABLE_CACHE_CONTROL),
            body: bytes,
        };
    }

    let mut bytes = Vec::with_capacity((fd_size as usize).max(header_len));
    bytes.extend_from_slice(&header[..header_len]);
    let remaining_cap = MAX_MEDIA_BYTES.saturating_sub(header_len as u64) + 1;
    match file.take(remaining_cap).read_to_end(&mut bytes) {
        Ok(_) => {
            if bytes.len() as u64 > MAX_MEDIA_BYTES {
                return error_response(413);
            }
            if !matches_raster_magic(mime, &bytes) {
                return error_response(415);
            }
            MediaResponse {
                status: 200,
                content_type: mime,
                etag: Some(etag),
                cache_control: Some(IMMUTABLE_CACHE_CONTROL),
                body: bytes,
            }
        }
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
    let state = app.state::<SharedVault>();
    let cache = app.state::<MediaCache>();
    // Resolve canonical path under SharedVault::read(), then drop the lock immediately before
    // any disk cache read or 45ms macOS ImageIO decode.
    let resolved = {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        match guard.vault() {
            Ok(vault) => match vault.image_path(&parsed.path) {
                Ok(real) => Ok((vault.root(), real)),
                Err(VaultError::NotFound(_)) => Err(404),
                Err(VaultError::InvalidPath(_) | VaultError::WrongKind(_)) => Err(403),
                Err(_) => Err(500),
            },
            Err(_) => Err(404),
        }
    };
    let response = match resolved {
        Ok((vault_root, real)) => serve_resolved_media(&vault_root, &real, &cache, &parsed, if_none_match),
        Err(status) => error_response(status),
    };
    build_http_response(response)
}

fn build_http_response(resp: MediaResponse) -> tauri::http::Response<Vec<u8>> {
    let mut builder = tauri::http::Response::builder()
        .status(resp.status)
        .header("content-type", resp.content_type)
        .header("x-content-type-options", "nosniff");
    if resp.content_type == "image/svg+xml" {
        builder = builder.header("content-security-policy", SVG_CSP);
    }
    if let Some(etag) = resp.etag {
        builder = builder.header("etag", etag);
    }
    if let Some(cc) = resp.cache_control {
        builder = builder.header("cache-control", cc);
    }
    builder.body(resp.body).unwrap_or_else(|_| {
        tauri::http::Response::builder()
            .status(500)
            .header("x-content-type-options", "nosniff")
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

    #[test]
    fn enforces_svg_sandbox_headers_size_cap_magic_bytes_and_cache_confinement() {
        let vault_dir = tempfile::tempdir().unwrap();
        let cache_dir = tempfile::tempdir().unwrap();

        fs::write(vault_dir.path().join("diagram.svg"), b"<svg xmlns='http://www.w3.org/2000/svg'/>").unwrap();
        fs::write(vault_dir.path().join("fake.jpg"), b"<html><body>not a jpeg</body></html>").unwrap();
        let huge = fs::File::create(vault_dir.path().join("huge.png")).unwrap();
        huge.set_len(MAX_MEDIA_BYTES + 1).unwrap();

        let vault = Vault::open(vault_dir.path()).unwrap();
        let cache = MediaCache::new(cache_dir.path().to_path_buf());

        // SVG responses carry nosniff + sandbox CSP.
        let svg_resp = serve_media(&vault, &cache, &MediaRequest { path: "diagram.svg".into(), width: None }, None);
        assert_eq!(svg_resp.status, 200);
        let http_svg = build_http_response(svg_resp);
        assert_eq!(http_svg.headers().get("x-content-type-options").unwrap(), "nosniff");
        assert_eq!(http_svg.headers().get("content-security-policy").unwrap(), SVG_CSP);

        // Disguised HTML with .jpg extension is rejected with 415.
        let fake_resp = serve_media(&vault, &cache, &MediaRequest { path: "fake.jpg".into(), width: None }, None);
        assert_eq!(fake_resp.status, 415);
        assert!(fake_resp.body.is_empty());

        // Files larger than 32 MiB are rejected with 413 before fs::read.
        let huge_resp = serve_media(&vault, &cache, &MediaRequest { path: "huge.png".into(), width: None }, None);
        assert_eq!(huge_resp.status, 413);
        assert!(huge_resp.body.is_empty());

        // Symlinked cache directory pointing inside the vault is rejected by outside_vault.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let inside = vault_dir.path().join("nested_cache");
            fs::create_dir_all(&inside).unwrap();
            let link_parent = tempfile::tempdir().unwrap();
            let symlink_cache = link_parent.path().join("thumbs-link");
            std::os::unix::fs::symlink(&inside, &symlink_cache).unwrap();
            let trapped = MediaCache::new(symlink_cache);
            assert!(!trapped.outside_vault(&vault.root()));

            // Cache dir and files get 0o700 / 0o600 permissions.
            cache.store_cached("permcheck", b"\xFF\xD8\xFFtest", false);
            assert_eq!(fs::metadata(cache_dir.path()).unwrap().permissions().mode() & 0o777, 0o700);
            assert_eq!(
                fs::metadata(cache_dir.path().join("permcheck.jpg")).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
    }

    #[test]
    fn singleflight_deduplicates_concurrent_renders() {
        let cache_dir = tempfile::tempdir().unwrap();
        let cache = Arc::new(MediaCache::new(cache_dir.path().to_path_buf()));
        let calls = Arc::new(AtomicU64::new(0));
        let barrier = Arc::new(std::sync::Barrier::new(4));

        let mut handles = Vec::new();
        for _ in 0..4 {
            let cache = Arc::clone(&cache);
            let calls = Arc::clone(&calls);
            let barrier = Arc::clone(&barrier);
            handles.push(std::thread::spawn(move || {
                barrier.wait();
                cache.render_singleflight("same-key", || {
                    calls.fetch_add(1, Ordering::SeqCst);
                    std::thread::sleep(std::time::Duration::from_millis(25));
                    Some((b"\xFF\xD8\xFFok".to_vec(), false))
                })
            }));
        }
        for handle in handles {
            let res = handle.join().unwrap();
            assert_eq!(res, Some((b"\xFF\xD8\xFFok".to_vec(), false)));
        }
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn single_fd_read_serves_exact_full_payload_without_dropping_magic_header() {
        let vault_dir = tempfile::tempdir().unwrap();
        let cache_dir = tempfile::tempdir().unwrap();
        let mut png = b"\x89PNG\r\n\x1a\n".to_vec();
        png.extend_from_slice(b"0123456789abcdef-exact-payload-tail");
        fs::write(vault_dir.path().join("sample.png"), &png).unwrap();

        let vault = Vault::open(vault_dir.path()).unwrap();
        let cache = MediaCache::new(cache_dir.path().to_path_buf());
        let resp = serve_media(&vault, &cache, &MediaRequest { path: "sample.png".into(), width: None }, None);
        assert_eq!(resp.status, 200);
        assert_eq!(resp.content_type, "image/png");
        assert_eq!(resp.body, png);
    }
}
