//! Pure-Rust GitHub Git sync over HTTPS (`api.github.com` / `codeload.github.com` allowlist only).
//! Uses `reqwest` + `rustls` + `sha2` + `flate2` with zero native `libgit2` / OpenSSL dependencies
//! so it cross-compiles cleanly to macOS, iOS, and Android.
//!
//! Safety invariants:
//! 1. Network requests are strictly confined to `https://api.github.com` (and validated single-hop
//!    tarball downloads on `https://codeload.github.com`).
//! 2. Vault file paths are strictly confined inside the active vault (no `..`, leading `/`, `\`,
//!    NUL, symlinks, or dot-segments like `.git` or `.obsidian`), Unicode NFC-normalized, and
//!    protected against case-insensitive APFS collisions.
//! 3. Concurrent edits NEVER silently overwrite user prose: pull writes verify pre-pull CAS hashes,
//!    deletions move into recoverable `.trash/`, and divergent files are preserved as unique
//!    conflict copies (`Note (conflict YYYY-MM-DD-HHmm).md`).
//! 4. Personal access tokens and sync metadata are stored strictly outside the vault directory:
//!    - macOS: macOS Keychain (`security-framework`), zeroized in memory (`Zeroizing<String>`).
//!    - iOS: iOS Keychain (`SecItemAdd`/`SecItemCopyMatching`/`SecItemDelete` with
//!      `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`, excluded from iCloud/iTunes backup).
//!    - Android / Linux: per-vault atomic `0o600` temp-file+rename inside a `0o700` private dir
//!      (paired with `android:allowBackup="false"` and `dataExtractionRules` excluding `git-sync/`
//!      on Android; zeroized in memory via `Zeroizing<String>`).

use crate::{Settings, Shared, SharedSettings, Vault, VaultError, run_blocking_result};
use flate2::read::GzDecoder;
use futures_util::stream::{self, StreamExt};
use icu_normalizer::ComposingNormalizer;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap, VecDeque};
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex as StdMutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use zeroize::Zeroizing;

const GITHUB_API_HOST: &str = "api.github.com";
const GITHUB_CODELOAD_HOST: &str = "codeload.github.com";
const GITHUB_API_BASE: &str = "https://api.github.com";
const MAX_SYNC_FILE_BYTES: usize = 5 * 1024 * 1024;
const MAX_JSON_RESPONSE_BYTES: usize = 10 * 1024 * 1024;
const MAX_BLOB_JSON_BYTES: usize = (MAX_SYNC_FILE_BYTES * 4 / 3) + 64 * 1024;
const MAX_TARBALL_BYTES: usize = 128 * 1024 * 1024;
const MAX_TARBALL_UNPACKED_BYTES: u64 = 256 * 1024 * 1024;
const MAX_REL_PATH_BYTES: usize = 512;
const MAX_FILENAME_BYTES: usize = 255;
const TARBALL_PULL_THRESHOLD: usize = 25;
const PUSH_TREE_BATCH_SIZE: usize = 200;
const BLOB_CONCURRENCY: usize = 8;
const MAX_SUBTREE_FETCHES: usize = 500;
const MAX_TREE_ENTRIES: usize = 25_000;
const USER_AGENT: &str = "Epizen-Sync/1.0";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BaseEntry {
    pub local_sha256: String,
    pub remote_blob_sha: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StatCacheEntry {
    pub size: u64,
    pub mtime_secs: i64,
    pub mtime_nanos: u32,
    pub local_sha256: String,
    pub git_blob_sha1: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VaultSyncConfig {
    pub owner: String,
    pub repo: String,
    pub branch: String,
    pub last_commit_sha: Option<String>,
    pub last_sync_at: Option<String>,
    #[serde(default)]
    pub last_conflicts: Vec<String>,
    #[serde(default)]
    pub base_entries: BTreeMap<String, BaseEntry>,
    #[serde(default)]
    pub stat_cache: BTreeMap<String, StatCacheEntry>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitSyncStatus {
    pub connected: bool,
    pub owner: Option<String>,
    pub repo: Option<String>,
    pub branch: Option<String>,
    pub has_token: bool,
    pub last_commit_sha: Option<String>,
    pub last_sync_at: Option<String>,
    pub conflicts: Vec<String>,
    pub pending_local_changes: usize,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitSyncResult {
    pub pulled: usize,
    pub pushed: usize,
    pub deleted_local: usize,
    pub conflicts: Vec<String>,
    pub commit_sha: Option<String>,
    pub synced_at: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub skipped: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct MergePlan {
    pub pull_download: Vec<String>,
    pub pull_conflict: Vec<String>,
    pub pull_delete: Vec<String>,
    pub push_upload: Vec<String>,
    pub push_delete: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalFileEntry {
    pub sha256: String,
    pub git_blob_sha1: String,
    pub disk_rel: String,
}

#[derive(Debug, Clone, Default)]
pub struct LocalScanResult {
    pub files: BTreeMap<String, LocalFileEntry>,
    pub skipped_oversized: BTreeSet<String>,
    pub skipped_excluded: Vec<String>,
    pub stat_cache: BTreeMap<String, StatCacheEntry>,
}

impl LocalScanResult {
    fn sha256_map(&self) -> BTreeMap<String, String> {
        self.files
            .iter()
            .map(|(k, v)| (k.clone(), v.sha256.clone()))
            .collect()
    }
}

#[derive(Debug, Clone, Default)]
struct RemoteTreeScan {
    files: BTreeMap<String, String>,
    skipped_oversized: BTreeSet<String>,
}

enum RemoteHeadState {
    Empty,
    Ready {
        commit_sha: String,
        tree_sha: String,
        remote: RemoteTreeScan,
    },
}

fn vault_sync_lock(vault_root: &str) -> Arc<tokio::sync::Mutex<()>> {
    static LOCKS: OnceLock<StdMutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> =
        OnceLock::new();
    let map = LOCKS.get_or_init(|| StdMutex::new(HashMap::new()));
    let key = vault_key(vault_root);
    let mut guard = map.lock().unwrap_or_else(|e| e.into_inner());
    Arc::clone(
        guard
            .entry(key)
            .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(()))),
    )
}

fn require_main_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Git sync commands are only allowed from the main workspace.".into());
    }
    Ok(())
}

/// Normalizes a string to Unicode NFC so macOS/iOS APFS NFD filenames match GitHub NFC paths.
pub fn nfc_normalize(input: &str) -> String {
    if input.is_ascii() {
        return input.to_owned();
    }
    ComposingNormalizer::new_nfc().normalize(input).into_owned()
}

/// Validates a 40-character lowercase hexadecimal Git object SHA before URL interpolation.
pub fn validate_git_sha(sha: &str) -> Result<&str, String> {
    if sha.len() == 40 && sha.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        Ok(sha)
    } else {
        Err("GitHub returned an invalid Git object SHA.".into())
    }
}

/// Strictly validates that a URL targets `https://api.github.com` with no credentials or custom port.
pub fn validate_github_api_url(raw: &str) -> Result<reqwest::Url, String> {
    validate_allowed_github_url(raw, &[GITHUB_API_HOST])
}

fn validate_tarball_redirect_url(raw: &str) -> Result<reqwest::Url, String> {
    validate_allowed_github_url(raw, &[GITHUB_API_HOST, GITHUB_CODELOAD_HOST])
}

fn validate_allowed_github_url(raw: &str, allowed_hosts: &[&str]) -> Result<reqwest::Url, String> {
    if raw.is_empty() || raw.len() > 2048 || raw.chars().any(char::is_control) {
        return Err("Invalid GitHub API URL.".into());
    }
    let parsed = reqwest::Url::parse(raw).map_err(|_| "Invalid GitHub API URL.".to_owned())?;
    if parsed.scheme() != "https" {
        return Err("Git sync requires HTTPS.".into());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("GitHub API URLs may not contain embedded credentials.".into());
    }
    if parsed.port().is_some() {
        return Err("Git sync only connects to the default HTTPS port.".into());
    }
    match parsed.host_str() {
        Some(host)
            if allowed_hosts
                .iter()
                .any(|allowed| host.eq_ignore_ascii_case(allowed)) =>
        {
            Ok(parsed)
        }
        _ => Err("Git sync only communicates with api.github.com.".into()),
    }
}

pub fn validate_repo_part(value: &str, label: &str) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.len() > 100 {
        return Err(format!("Enter a valid GitHub {label}."));
    }
    if trimmed == "." || trimmed == ".." || trimmed.contains("..") {
        return Err(format!("Invalid GitHub {label}."));
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err(format!("GitHub {label} contains unsupported characters."));
    }
    Ok(trimmed.to_owned())
}

pub fn validate_branch_name(branch: &str) -> Result<String, String> {
    let trimmed = branch.trim();
    if trimmed.is_empty() || trimmed.len() > 120 {
        return Err("Enter a valid branch name (for example, main).".into());
    }
    if trimmed.starts_with('/')
        || trimmed.ends_with('/')
        || trimmed.contains("..")
        || trimmed.contains("//")
        || trimmed.ends_with(".lock")
    {
        return Err("Invalid Git branch name.".into());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/'))
    {
        return Err("Git branch name contains unsupported characters.".into());
    }
    Ok(trimmed.to_owned())
}

/// Validates a vault-relative path for Git sync, returning the Unicode NFC-normalized path.
/// Rejects `..`, leading `/`, `\`, NUL, control characters, and dot-segments (`.git`, `.obsidian`, etc.).
pub fn validate_sync_relative_path(rel: &str) -> Result<String, String> {
    if rel.is_empty() || rel.len() > MAX_REL_PATH_BYTES {
        return Err("Invalid vault path length.".into());
    }
    if rel.starts_with('/')
        || rel.ends_with('/')
        || rel.contains('\\')
        || rel.contains('\0')
        || rel.chars().any(char::is_control)
    {
        return Err(format!("Path '{rel}' escapes vault boundaries."));
    }
    if rel.as_bytes().get(1) == Some(&b':') && rel.as_bytes()[0].is_ascii_alphabetic() {
        return Err(format!("Path '{rel}' must be relative to the vault."));
    }
    let normalized = nfc_normalize(rel);
    if normalized.len() > MAX_REL_PATH_BYTES {
        return Err("Invalid vault path length.".into());
    }
    let mut clean_segments = Vec::new();
    for segment in normalized.split('/') {
        if segment.is_empty()
            || segment == "."
            || segment == ".."
            || segment.starts_with('.')
            || segment.len() > MAX_FILENAME_BYTES
        {
            return Err(format!("Path '{rel}' contains a disallowed segment."));
        }
        clean_segments.push(segment);
    }
    let candidate = Path::new(&normalized);
    if candidate.is_absolute()
        || candidate
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err(format!("Path '{rel}' is not strictly vault-relative."));
    }
    Ok(clean_segments.join("/"))
}

fn truncate_utf8(s: &str, max_bytes: usize) -> &str {
    if s.len() <= max_bytes {
        return s;
    }
    let mut end = max_bytes;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    &s[..end]
}

/// Formats a conflict-safe copy name clamped within `NAME_MAX` (255 UTF-8 bytes):
/// `Folder/Note.md` -> `Folder/Note (conflict 2026-12-20-1430).md`.
pub fn conflict_copy_path(rel: &str, timestamp: &str) -> String {
    let (dir, filename) = match rel.rsplit_once('/') {
        Some((d, f)) => (Some(d), f),
        None => (None, rel),
    };
    let stamped = match filename.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() && !ext.is_empty() => {
            let suffix = format!(" (conflict {timestamp}).{ext}");
            let max_stem = MAX_FILENAME_BYTES.saturating_sub(suffix.len()).max(1);
            let clamped_stem = truncate_utf8(stem, max_stem);
            format!("{clamped_stem}{suffix}")
        }
        _ => {
            let suffix = format!(" (conflict {timestamp})");
            let max_stem = MAX_FILENAME_BYTES.saturating_sub(suffix.len()).max(1);
            let clamped_stem = truncate_utf8(filename, max_stem);
            format!("{clamped_stem}{suffix}")
        }
    };
    match dir {
        Some(d) => format!("{d}/{stamped}"),
        None => stamped,
    }
}

/// Returns a unique non-existing conflict copy path, failing cleanly after 999 collisions
/// instead of silently overwriting the first conflict copy.
pub fn unique_conflict_path(
    vault_root: &Path,
    rel: &str,
    timestamp: &str,
) -> Result<String, String> {
    let base = conflict_copy_path(rel, timestamp);
    if fs::symlink_metadata(vault_root.join(&base)).is_err() {
        return Ok(base);
    }
    for n in 2..=999 {
        let candidate = conflict_copy_path(rel, &format!("{timestamp}-{n}"));
        if fs::symlink_metadata(vault_root.join(&candidate)).is_err() {
            return Ok(candidate);
        }
    }
    Err(format!(
        "Too many conflict copies already exist for '{rel}' at timestamp '{timestamp}'."
    ))
}

/// Builds a hidden, unique, `NAME_MAX`-clamped temporary filename beside `target`.
pub fn hidden_sync_temp_name(file_name: &str, pid: u32, seq: u64) -> String {
    let suffix = format!(".epizen-sync-{pid}-{seq}.tmp");
    // Leading '.' takes 1 byte.
    let max_stem = MAX_FILENAME_BYTES.saturating_sub(suffix.len() + 1).max(1);
    let stem = truncate_utf8(file_name, max_stem);
    format!(".{stem}{suffix}")
}

/// Detects case-folded (`to_lowercase()`) collisions across remote paths and between
/// remote and local paths so case-insensitive APFS volumes never overwrite or `push_delete` siblings.
pub fn detect_case_collisions(
    remote_files: &BTreeMap<String, String>,
    local_files: &BTreeMap<String, String>,
) -> (BTreeSet<String>, BTreeSet<String>) {
    let mut remote_groups: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for path in remote_files.keys() {
        remote_groups
            .entry(nfc_normalize(path).to_lowercase())
            .or_default()
            .push(path.clone());
    }

    let mut secondary_remote_collisions = BTreeSet::new();
    let mut protected_paths = BTreeSet::new();

    for paths in remote_groups.values() {
        if paths.len() > 1 {
            // Keep first lexicographic entry as primary; materialize remaining siblings as conflict copies
            // and protect all colliding paths from destructive push/pull deletes.
            for (idx, p) in paths.iter().enumerate() {
                protected_paths.insert(p.clone());
                if idx > 0 {
                    secondary_remote_collisions.insert(p.clone());
                }
            }
        }
    }

    // Also detect remote/local differing-case collisions (e.g. local `Note.md`, remote `note.md`)
    let mut local_by_lower: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for path in local_files.keys() {
        local_by_lower
            .entry(nfc_normalize(path).to_lowercase())
            .or_default()
            .push(path.clone());
    }
    for (lower, locals) in &local_by_lower {
        if locals.len() > 1 {
            for p in locals {
                protected_paths.insert(p.clone());
            }
        }
        if let Some(remotes) = remote_groups.get(lower) {
            for r in remotes {
                if locals.iter().any(|l| l != r) {
                    protected_paths.insert(r.clone());
                    secondary_remote_collisions.insert(r.clone());
                    for l in locals {
                        protected_paths.insert(l.clone());
                    }
                }
            }
        }
    }

    (secondary_remote_collisions, protected_paths)
}

/// Pure 3-way merge planner comparing local hashes, remote Git blob SHAs, and last synced base.
#[allow(dead_code)]
pub fn plan_sync_merge(
    local_hashes: &BTreeMap<String, String>,
    remote_shas: &BTreeMap<String, String>,
    base_entries: &BTreeMap<String, BaseEntry>,
) -> MergePlan {
    plan_sync_merge_with_skips(local_hashes, remote_shas, base_entries, &BTreeSet::new())
}

/// 3-way merge planner that excludes skipped paths (oversized >5 MB files or case-collision
/// protected paths) from destructive `push_delete` / `pull_delete` operations.
pub fn plan_sync_merge_with_skips(
    local_hashes: &BTreeMap<String, String>,
    remote_shas: &BTreeMap<String, String>,
    base_entries: &BTreeMap<String, BaseEntry>,
    skipped_protected: &BTreeSet<String>,
) -> MergePlan {
    let mut plan = MergePlan::default();
    let mut all_paths = BTreeSet::new();
    all_paths.extend(local_hashes.keys().cloned());
    all_paths.extend(remote_shas.keys().cloned());
    all_paths.extend(base_entries.keys().cloned());

    for path in all_paths {
        if skipped_protected.contains(&path) {
            continue;
        }
        let local = local_hashes.get(&path);
        let remote = remote_shas.get(&path);
        let base = base_entries.get(&path);

        match (local, remote, base) {
            // New on remote only -> pull
            (None, Some(_), None) => plan.pull_download.push(path),
            // New locally only -> push
            (Some(_), None, None) => plan.push_upload.push(path),
            // New on BOTH sides with no shared base -> conflict-safe reconcile
            (Some(_), Some(_), None) => plan.pull_conflict.push(path),
            // Exists on all three
            (Some(l_hash), Some(r_sha), Some(b)) => {
                let local_changed = l_hash != &b.local_sha256;
                let remote_changed = r_sha != &b.remote_blob_sha;
                match (local_changed, remote_changed) {
                    (false, false) => {}
                    (false, true) => plan.pull_download.push(path),
                    (true, false) => plan.push_upload.push(path),
                    (true, true) => plan.pull_conflict.push(path),
                }
            }
            // Deleted on remote, still present locally
            (Some(l_hash), None, Some(b)) => {
                if l_hash == &b.local_sha256 {
                    plan.pull_delete.push(path);
                } else {
                    // User edited local prose -> preserve by pushing back.
                    plan.push_upload.push(path);
                }
            }
            // Deleted locally, still present on remote
            (None, Some(r_sha), Some(b)) => {
                if r_sha == &b.remote_blob_sha {
                    plan.push_delete.push(path);
                } else {
                    plan.pull_download.push(path);
                }
            }
            // Deleted on both sides -> nothing to do
            (None, None, Some(_)) | (None, None, None) => {}
        }
    }

    plan
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut hex = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{b:02x}");
    }
    hex
}

/// Computes the exact Git blob object SHA-1 (`sha1("blob <len>\0" || bytes)`), matching
/// `git hash-object` / GitHub Trees API blob SHAs with zero extra dependencies.
pub fn git_blob_sha1(bytes: &[u8]) -> String {
    let header = format!("blob {}\0", bytes.len());
    let digest = sha1_digest_two_parts(header.as_bytes(), bytes);
    let mut hex = String::with_capacity(40);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{b:02x}");
    }
    hex
}

fn sha1_digest_two_parts(a: &[u8], b: &[u8]) -> [u8; 20] {
    let mut state: [u32; 5] = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0];
    let total_len = (a.len() as u64 + b.len() as u64) * 8;
    let mut buf = [0u8; 64];
    let mut buf_len = 0usize;

    let mut feed = |chunk: &[u8]| {
        let mut offset = 0usize;
        if buf_len > 0 {
            let take = (64 - buf_len).min(chunk.len());
            buf[buf_len..buf_len + take].copy_from_slice(&chunk[..take]);
            buf_len += take;
            offset += take;
            if buf_len == 64 {
                sha1_compress(&mut state, &buf);
                buf_len = 0;
            }
        }
        while offset + 64 <= chunk.len() {
            let mut block = [0u8; 64];
            block.copy_from_slice(&chunk[offset..offset + 64]);
            sha1_compress(&mut state, &block);
            offset += 64;
        }
        if offset < chunk.len() {
            let rem = chunk.len() - offset;
            buf[..rem].copy_from_slice(&chunk[offset..]);
            buf_len = rem;
        }
    };

    feed(a);
    feed(b);

    buf[buf_len] = 0x80;
    buf_len += 1;
    if buf_len > 56 {
        buf[buf_len..64].fill(0);
        sha1_compress(&mut state, &buf);
        buf_len = 0;
    }
    buf[buf_len..56].fill(0);
    buf[56..64].copy_from_slice(&total_len.to_be_bytes());
    sha1_compress(&mut state, &buf);

    let mut out = [0u8; 20];
    for (idx, word) in state.iter().enumerate() {
        out[idx * 4..idx * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

fn sha1_compress(state: &mut [u32; 5], block: &[u8; 64]) {
    let mut w = [0u32; 80];
    for i in 0..16 {
        w[i] = u32::from_be_bytes([
            block[i * 4],
            block[i * 4 + 1],
            block[i * 4 + 2],
            block[i * 4 + 3],
        ]);
    }
    for i in 16..80 {
        w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
    }

    let [mut a, mut b, mut c, mut d, mut e] = *state;
    for (i, &wi) in w.iter().enumerate() {
        let (f, k) = match i {
            0..=19 => ((b & c) | ((!b) & d), 0x5A827999u32),
            20..=39 => (b ^ c ^ d, 0x6ED9EBA1u32),
            40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDCu32),
            _ => (b ^ c ^ d, 0xCA62C1D6u32),
        };
        let temp = a
            .rotate_left(5)
            .wrapping_add(f)
            .wrapping_add(e)
            .wrapping_add(k)
            .wrapping_add(wi);
        e = d;
        d = c;
        c = b.rotate_left(30);
        b = a;
        a = temp;
    }

    state[0] = state[0].wrapping_add(a);
    state[1] = state[1].wrapping_add(b);
    state[2] = state[2].wrapping_add(c);
    state[3] = state[3].wrapping_add(d);
    state[4] = state[4].wrapping_add(e);
}

fn is_syncable_file(rel: &str) -> bool {
    let lower = rel.to_ascii_lowercase();
    lower.ends_with(".md")
        || lower.ends_with(".base")
        || lower.ends_with(".txt")
        || lower.ends_with(".canvas")
        || lower.ends_with(".json")
        || lower.ends_with(".png")
        || lower.ends_with(".jpg")
        || lower.ends_with(".jpeg")
        || lower.ends_with(".webp")
        || lower.ends_with(".gif")
        || lower.ends_with(".svg")
}

fn is_agents_md_root(rel: &str) -> bool {
    !rel.contains('/') && rel.eq_ignore_ascii_case("agents.md")
}

/// Resolves a validated vault-relative path safely inside `vault_root`, refusing symlinks.
pub fn resolve_confined_path(vault_root: &Path, rel: &str) -> Result<PathBuf, String> {
    let clean = validate_sync_relative_path(rel)?;
    let canon_root = fs::canonicalize(vault_root)
        .map_err(|err| format!("Couldn’t resolve vault root: {err}"))?;
    let mut current = canon_root.clone();
    for segment in clean.split('/') {
        current.push(segment);
        if let Ok(meta) = fs::symlink_metadata(&current)
            && meta.file_type().is_symlink()
        {
            return Err(format!("Refusing symlink inside vault at '{clean}'."));
        }
    }
    if !current.starts_with(&canon_root) {
        return Err(format!("Path '{clean}' escapes the vault directory."));
    }
    Ok(current)
}

fn file_mtime_parts(meta: &fs::Metadata) -> (i64, u32) {
    match meta.modified() {
        Ok(time) => match time.duration_since(UNIX_EPOCH) {
            Ok(d) => (d.as_secs() as i64, d.subsec_nanos()),
            Err(e) => (-(e.duration().as_secs() as i64), e.duration().subsec_nanos()),
        },
        Err(_) => (0, 0),
    }
}

fn scan_local_vault_cached(
    vault_root: &Path,
    prev_cache: &BTreeMap<String, StatCacheEntry>,
) -> Result<LocalScanResult, String> {
    let canon_root = fs::canonicalize(vault_root)
        .map_err(|err| format!("Couldn’t access vault folder: {err}"))?;
    let mut result = LocalScanResult::default();
    scan_dir_recursive(&canon_root, &canon_root, prev_cache, &mut result)?;
    Ok(result)
}

fn scan_dir_recursive(
    root: &Path,
    dir: &Path,
    prev_cache: &BTreeMap<String, StatCacheEntry>,
    out: &mut LocalScanResult,
) -> Result<(), String> {
    let entries = fs::read_dir(dir).map_err(|err| err.to_string())?;
    for entry in entries.filter_map(Result::ok) {
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        if name_str.starts_with('.') {
            continue;
        }
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            scan_dir_recursive(root, &path, prev_cache, out)?;
        } else if meta.is_file() {
            let Ok(rel_path) = path.strip_prefix(root) else {
                continue;
            };
            let raw_rel = rel_path
                .components()
                .filter_map(|c| match c {
                    Component::Normal(s) => s.to_str(),
                    _ => None,
                })
                .collect::<Vec<_>>()
                .join("/");
            let Ok(rel) = validate_sync_relative_path(&raw_rel) else {
                continue;
            };
            if !is_syncable_file(&rel) {
                out.skipped_excluded.push(rel);
                continue;
            }
            let size = meta.len();
            if size as usize > MAX_SYNC_FILE_BYTES {
                out.skipped_oversized.insert(rel);
                continue;
            }
            let (mtime_secs, mtime_nanos) = file_mtime_parts(&meta);
            if let Some(cached) = prev_cache.get(&rel)
                && cached.size == size
                && cached.mtime_secs == mtime_secs
                && cached.mtime_nanos == mtime_nanos
            {
                out.stat_cache.insert(rel.clone(), cached.clone());
                out.files.insert(
                    rel,
                    LocalFileEntry {
                        sha256: cached.local_sha256.clone(),
                        git_blob_sha1: cached.git_blob_sha1.clone(),
                        disk_rel: raw_rel,
                    },
                );
                continue;
            }
            match fs::read(&path) {
                Ok(bytes) => {
                    if bytes.len() > MAX_SYNC_FILE_BYTES {
                        out.skipped_oversized.insert(rel);
                        continue;
                    }
                    let sha256 = sha256_hex(&bytes);
                    let blob_sha1 = git_blob_sha1(&bytes);
                    out.stat_cache.insert(
                        rel.clone(),
                        StatCacheEntry {
                            size: bytes.len() as u64,
                            mtime_secs,
                            mtime_nanos,
                            local_sha256: sha256.clone(),
                            git_blob_sha1: blob_sha1.clone(),
                        },
                    );
                    out.files.insert(
                        rel,
                        LocalFileEntry {
                            sha256,
                            git_blob_sha1: blob_sha1,
                            disk_rel: raw_rel,
                        },
                    );
                }
                Err(_) => {
                    // Unreadable local file must never be treated as deleted on remote!
                    out.skipped_oversized.insert(rel);
                }
            }
        }
    }
    Ok(())
}

fn fsync_dir(dir: &Path) {
    if let Ok(handle) = fs::File::open(dir) {
        let _ = handle.sync_all();
    }
}

fn open_new_nofollow_file(path: &Path, mode: Option<u32>) -> io::Result<fs::File> {
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW);
        if let Some(m) = mode {
            opts.mode(m);
        }
    }
    #[cfg(not(unix))]
    let _ = mode;
    opts.open(path)
}

fn ensure_confined_parent_dirs(vault_root: &Path, target: &Path) -> Result<PathBuf, String> {
    let canon_root = fs::canonicalize(vault_root)
        .map_err(|err| format!("Couldn’t resolve vault root: {err}"))?;
    let parent = target
        .parent()
        .ok_or_else(|| "Target file has no parent folder.".to_owned())?;
    let rel_parent = parent
        .strip_prefix(&canon_root)
        .map_err(|_| "Target parent escapes vault root.".to_owned())?;
    let mut cur = canon_root;
    for comp in rel_parent.components() {
        let Component::Normal(seg) = comp else {
            return Err("Target parent contains disallowed component.".into());
        };
        cur.push(seg);
        match fs::symlink_metadata(&cur) {
            Ok(meta) => {
                if meta.file_type().is_symlink() || !meta.is_dir() {
                    return Err(format!("Refusing symlink/non-dir parent at '{}'.", cur.display()));
                }
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                fs::create_dir(&cur).map_err(|e| format!("Couldn’t create folder: {e}"))?;
            }
            Err(err) => return Err(format!("Couldn’t inspect folder: {err}")),
        }
    }
    Ok(cur)
}

fn write_confined_file(vault_root: &Path, rel: &str, bytes: &[u8]) -> Result<(), String> {
    static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);
    let target = resolve_confined_path(vault_root, rel)?;
    let parent = ensure_confined_parent_dirs(vault_root, &target)?;
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("synced");
    let pid = std::process::id();

    let (tmp_path, mut tmp_file) = loop {
        let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let candidate = parent.join(hidden_sync_temp_name(file_name, pid, seq));
        match open_new_nofollow_file(&candidate, None) {
            Ok(file) => break (candidate, file),
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists && seq < 1_000_000 => continue,
            Err(err) => return Err(format!("Couldn’t create temp sync file: {err}")),
        }
    };

    if let Err(err) = tmp_file.write_all(bytes).and_then(|()| tmp_file.sync_data()) {
        drop(tmp_file);
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Couldn’t write synced file: {err}"));
    }
    drop(tmp_file);

    // Re-check target is not a symlink right before atomic rename.
    if let Ok(meta) = fs::symlink_metadata(&target)
        && meta.file_type().is_symlink()
    {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Refusing symlink inside vault at '{rel}'."));
    }

    fs::rename(&tmp_path, &target).map_err(|err| {
        let _ = fs::remove_file(&tmp_path);
        format!("Couldn’t replace synced file: {err}")
    })?;
    fsync_dir(&parent);
    Ok(())
}

/// Applies a pulled file with CAS verification against pre-pull disk bytes.
/// If the local file changed concurrently during sync, preserves local edits and writes
/// the incoming remote bytes to a unique conflict copy instead of overwriting.
/// Publishes a confined file exclusively (without ever replacing an existing entry).
/// Returns `Ok(true)` if newly published, or `Ok(false)` if an entry already existed at `rel`.
fn write_confined_file_exclusive(
    vault_root: &Path,
    rel: &str,
    bytes: &[u8],
) -> Result<bool, String> {
    static TEMP_SEQ: AtomicU64 = AtomicU64::new(0);
    let target = resolve_confined_path(vault_root, rel)?;
    let parent = ensure_confined_parent_dirs(vault_root, &target)?;
    if fs::symlink_metadata(&target).is_ok() {
        return Ok(false);
    }
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("synced");
    let pid = std::process::id();

    let (tmp_path, mut tmp_file) = loop {
        let seq = TEMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let candidate = parent.join(hidden_sync_temp_name(file_name, pid, seq));
        match open_new_nofollow_file(&candidate, None) {
            Ok(file) => break (candidate, file),
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists && seq < 1_000_000 => continue,
            Err(err) => return Err(format!("Couldn’t create temp sync file: {err}")),
        }
    };

    if let Err(err) = tmp_file.write_all(bytes).and_then(|()| tmp_file.sync_data()) {
        drop(tmp_file);
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Couldn’t write synced file: {err}"));
    }
    drop(tmp_file);

    if let Ok(meta) = fs::symlink_metadata(&target)
        && meta.file_type().is_symlink()
    {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Refusing symlink inside vault at '{rel}'."));
    }

    match crate::vault::link_exclusive_temp(&tmp_path, &target, rel) {
        Ok(()) => {
            fsync_dir(&parent);
            Ok(true)
        }
        Err(err) if err.is_exists() => Ok(false),
        Err(err) => Err(format!("Couldn’t publish synced file '{rel}': {err}")),
    }
}

/// Writes `remote_bytes` to a unique conflict copy using exclusive publication so concurrent
/// conflict writers never overwrite one another.
fn write_conflict_copy_exclusive(
    vault_root: &Path,
    rel: &str,
    remote_bytes: &[u8],
    conflict_stamp: &str,
) -> Result<String, String> {
    for _ in 0..1000 {
        let copy_rel = unique_conflict_path(vault_root, rel, conflict_stamp)?;
        if write_confined_file_exclusive(vault_root, &copy_rel, remote_bytes)? {
            return Ok(copy_rel);
        }
    }
    Err(format!("Couldn’t allocate a unique conflict copy for '{rel}'."))
}

fn apply_pulled_file_cas(
    vault_root: &Path,
    rel: &str,
    disk_rel: Option<&str>,
    pre_pull_sha256: Option<&str>,
    remote_bytes: &[u8],
    conflict_stamp: &str,
) -> Result<Option<String>, String> {
    let target_rel = disk_rel.unwrap_or(rel);
    if let Some(expected_hash) = pre_pull_sha256 {
        let target = resolve_confined_path(vault_root, target_rel)?;
        let current_bytes = match fs::read(&target) {
            Ok(bytes) => bytes,
            // Expected file vanished or became unreadable after scan -> never overwrite/recreate blindly.
            Err(_) => {
                let copy_rel =
                    write_conflict_copy_exclusive(vault_root, rel, remote_bytes, conflict_stamp)?;
                return Ok(Some(copy_rel));
            }
        };
        if sha256_hex(&current_bytes) != expected_hash {
            let copy_rel =
                write_conflict_copy_exclusive(vault_root, rel, remote_bytes, conflict_stamp)?;
            return Ok(Some(copy_rel));
        }
        // Route existing UTF-8 Markdown notes through Vault::write_note for atomic swap + CAS
        // under the shared per-root path lock table.
        if target_rel.to_ascii_lowercase().ends_with(".md")
            && let (Ok(expected_text), Ok(remote_text)) = (
                std::str::from_utf8(&current_bytes),
                std::str::from_utf8(remote_bytes),
            )
            && let Ok(vault) = Vault::open(vault_root)
        {
            match vault.write_note(target_rel, remote_text, expected_text) {
                Ok(()) => return Ok(None),
                Err(VaultError::Changed(_) | VaultError::NotFound(_)) => {
                    let copy_rel = write_conflict_copy_exclusive(
                        vault_root,
                        rel,
                        remote_bytes,
                        conflict_stamp,
                    )?;
                    return Ok(Some(copy_rel));
                }
                Err(err) => return Err(format!("Couldn’t save synced note '{rel}': {err}")),
            }
        }
        // Non-.md (or non-UTF-8) existing file: re-verify under shared path lock before replacing.
        let lock_arcs = Vault::open(vault_root)
            .ok()
            .map(|vault| vault.lock_paths(&[target_rel.to_owned()]))
            .unwrap_or_default();
        let _guards: Vec<_> = lock_arcs
            .iter()
            .map(|m| m.lock().unwrap_or_else(|p| p.into_inner()))
            .collect();
        match fs::read(&target) {
            Ok(rechecked) if sha256_hex(&rechecked) == expected_hash => {
                write_confined_file(vault_root, target_rel, remote_bytes)?;
                return Ok(None);
            }
            _ => {
                let copy_rel =
                    write_conflict_copy_exclusive(vault_root, rel, remote_bytes, conflict_stamp)?;
                return Ok(Some(copy_rel));
            }
        }
    }

    // Expected-absent pull: publish exclusively so a local file created after scan (e.g., an
    // auto-created Daily Note) is never overwritten. Preserve remote bytes as a conflict copy.
    if target_rel.to_ascii_lowercase().ends_with(".md")
        && let Ok(remote_text) = std::str::from_utf8(remote_bytes)
        && let Ok(vault) = Vault::open(vault_root)
    {
        match vault.create_note_if_absent(target_rel, remote_text) {
            Ok(true) => return Ok(None),
            Ok(false) => {
                let copy_rel =
                    write_conflict_copy_exclusive(vault_root, rel, remote_bytes, conflict_stamp)?;
                return Ok(Some(copy_rel));
            }
            Err(err) => return Err(format!("Couldn’t save synced note '{rel}': {err}")),
        }
    }

    let lock_arcs = Vault::open(vault_root)
        .ok()
        .map(|vault| vault.lock_paths(&[target_rel.to_owned()]))
        .unwrap_or_default();
    let _guards: Vec<_> = lock_arcs
        .iter()
        .map(|m| m.lock().unwrap_or_else(|p| p.into_inner()))
        .collect();
    if write_confined_file_exclusive(vault_root, target_rel, remote_bytes)? {
        Ok(None)
    } else {
        let copy_rel =
            write_conflict_copy_exclusive(vault_root, rel, remote_bytes, conflict_stamp)?;
        Ok(Some(copy_rel))
    }
}

/// Moves a remotely deleted file into recoverable `.trash/` (never permanent `fs::remove_file`),
/// verifying pre-pull SHA-256 first so concurrent local edits are never lost.
fn trash_synced_file_cas(
    vault_root: &Path,
    rel: &str,
    disk_rel: Option<&str>,
    expected_sha256: &str,
) -> Result<bool, String> {
    static TRASH_SEQ: AtomicU64 = AtomicU64::new(0);
    let target_rel = disk_rel.unwrap_or(rel);
    let target = resolve_confined_path(vault_root, target_rel)?;
    if !target.is_file() {
        return Ok(false);
    }
    let current_bytes = fs::read(&target).map_err(|err| err.to_string())?;
    if sha256_hex(&current_bytes) != expected_sha256 {
        // File changed locally after scan -> do NOT delete!
        return Ok(false);
    }
    if target_rel.to_ascii_lowercase().ends_with(".md")
        && let Ok(expected_text) = std::str::from_utf8(&current_bytes)
        && let Ok(vault) = Vault::open(vault_root)
    {
        match vault.trash_note(target_rel, expected_text) {
            Ok(_) => return Ok(true),
            Err(VaultError::Changed(_)) => return Ok(false),
            Err(err) => return Err(format!("Couldn’t move '{rel}' to .trash: {err}")),
        }
    }
    // Non-.md files: move safely into .trash/epizen-sync-{pid}-{seq}/{filename}
    let canon_root = fs::canonicalize(vault_root)
        .map_err(|err| format!("Couldn’t resolve vault root: {err}"))?;
    let trash_root = canon_root.join(".trash");
    match fs::create_dir(&trash_root) {
        Ok(()) => (),
        Err(err) if err.kind() == io::ErrorKind::AlreadyExists => (),
        Err(err) => return Err(err.to_string()),
    }
    let meta = fs::symlink_metadata(&trash_root).map_err(|err| err.to_string())?;
    if !meta.is_dir() || meta.file_type().is_symlink() {
        return Err("Refusing symlinked .trash directory.".into());
    }
    let folder = loop {
        let seq = TRASH_SEQ.fetch_add(1, Ordering::Relaxed);
        let candidate = trash_root.join(format!("epizen-sync-{}-{seq}", std::process::id()));
        match fs::create_dir(&candidate) {
            Ok(()) => break candidate,
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(err.to_string()),
        }
    };
    let dest = folder.join(
        target
            .file_name()
            .ok_or_else(|| format!("Invalid filename for '{rel}'."))?,
    );
    fs::rename(&target, &dest).map_err(|err| {
        let _ = fs::remove_dir(&folder);
        format!("Couldn’t move '{rel}' to .trash: {err}")
    })?;
    if let Some(parent) = target.parent() {
        fsync_dir(parent);
    }
    Ok(true)
}

fn ensure_outside_vault(config_dir: &Path, vault_root: &str) -> Result<(), String> {
    let vault_canon = fs::canonicalize(vault_root).unwrap_or_else(|_| PathBuf::from(vault_root));
    let config_canon = fs::canonicalize(config_dir).unwrap_or_else(|_| config_dir.to_path_buf());
    if config_canon.starts_with(&vault_canon) {
        return Err("Sync state and credentials must stay outside the vault folder.".into());
    }
    Ok(())
}

fn ensure_private_sync_dir(config_dir: &Path, vault_root: &str) -> Result<PathBuf, String> {
    ensure_outside_vault(config_dir, vault_root)?;
    let dir = config_dir.join("git-sync");
    fs::create_dir_all(&dir).map_err(|err| format!("Couldn’t prepare git-sync dir: {err}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))
            .map_err(|err| format!("Couldn’t enforce 0700 permissions on git-sync dir: {err}"))?;
    }
    Ok(dir)
}

fn write_atomic_private_file(dir: &Path, final_path: &Path, bytes: &[u8]) -> Result<(), String> {
    static PRIV_SEQ: AtomicU64 = AtomicU64::new(0);
    let pid = std::process::id();
    let base = final_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("sync");
    let (tmp_path, mut tmp_file) = loop {
        let seq = PRIV_SEQ.fetch_add(1, Ordering::Relaxed);
        let candidate = dir.join(format!(".{base}.{pid}.{seq}.tmp"));
        match open_new_nofollow_file(&candidate, Some(0o600)) {
            Ok(file) => break (candidate, file),
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists && seq < 1_000_000 => continue,
            Err(err) => return Err(format!("Couldn’t create private temp file: {err}")),
        }
    };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Err(err) = tmp_file.set_permissions(fs::Permissions::from_mode(0o600)) {
            drop(tmp_file);
            let _ = fs::remove_file(&tmp_path);
            return Err(format!("Couldn’t enforce 0600 permissions on private file: {err}"));
        }
    }
    if let Err(err) = tmp_file.write_all(bytes).and_then(|()| tmp_file.sync_data()) {
        drop(tmp_file);
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("Couldn’t write private file: {err}"));
    }
    drop(tmp_file);
    fs::rename(&tmp_path, final_path).map_err(|err| {
        let _ = fs::remove_file(&tmp_path);
        format!("Couldn’t replace private file: {err}")
    })?;
    fsync_dir(dir);
    Ok(())
}

fn vault_key(vault_root: &str) -> String {
    sha256_hex(vault_root.as_bytes())[..24].to_owned()
}

fn sync_state_path(config_dir: &Path, vault_root: &str) -> Result<PathBuf, String> {
    let dir = ensure_private_sync_dir(config_dir, vault_root)?;
    Ok(dir.join(format!("{}.json", vault_key(vault_root))))
}

fn load_sync_config(config_dir: &Path, vault_root: &str) -> Result<Option<VaultSyncConfig>, String> {
    let path = sync_state_path(config_dir, vault_root)?;
    match fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|err| format!("Couldn’t read Git sync state: {err}")),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err.to_string()),
    }
}

fn save_sync_config(
    config_dir: &Path,
    vault_root: &str,
    config: &VaultSyncConfig,
) -> Result<(), String> {
    let dir = ensure_private_sync_dir(config_dir, vault_root)?;
    let path = dir.join(format!("{}.json", vault_key(vault_root)));
    let data = serde_json::to_vec_pretty(config).map_err(|err| err.to_string())?;
    write_atomic_private_file(&dir, &path, &data)
}

fn delete_sync_config(config_dir: &Path, vault_root: &str) -> Result<(), String> {
    let path = sync_state_path(config_dir, vault_root)?;
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(err.to_string()),
    }
}

/// Decides which PAT to use when connecting/updating a repository.
/// Refuses to carry over an existing PAT when `owner` or `repo` changes without a new token.
pub fn resolve_connect_token(
    existing: Option<&VaultSyncConfig>,
    owner: &str,
    repo: &str,
    provided: Option<&str>,
    stored: Option<Zeroizing<String>>,
) -> (Option<Zeroizing<String>>, bool) {
    let trimmed_provided = provided
        .map(str::trim)
        .filter(|t| !t.is_empty())
        .map(|t| Zeroizing::new(t.to_owned()));
    if trimmed_provided.is_some() {
        return (trimmed_provided, false);
    }
    let repo_identity_changed = existing
        .is_some_and(|cfg| !cfg.owner.is_empty() && (cfg.owner != owner || cfg.repo != repo));
    if repo_identity_changed {
        // Never leak a previous repo's PAT to a different owner/repo.
        return (None, true);
    }
    (stored, false)
}

#[cfg(all(not(any(test, feature = "e2e")), target_os = "ios"))]
mod ios_keychain {
    use core_foundation::base::{CFType, TCFType};
    use core_foundation::boolean::CFBoolean;
    use core_foundation::data::CFData;
    use core_foundation::dictionary::CFMutableDictionary;
    use core_foundation::string::{CFString, CFStringRef};
    use security_framework_sys::access_control::kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly;
    use security_framework_sys::base::{errSecItemNotFound, errSecSuccess};
    use security_framework_sys::item::{
        kSecAttrAccount, kSecAttrService, kSecClass, kSecClassGenericPassword, kSecMatchLimit,
        kSecReturnData, kSecValueData,
    };
    use security_framework_sys::keychain_item::{SecItemAdd, SecItemCopyMatching, SecItemDelete};
    use std::ptr;
    use zeroize::Zeroizing;

    #[link(name = "Security", kind = "framework")]
    unsafe extern "C" {
        static kSecAttrAccessible: CFStringRef;
        static kSecMatchLimitOne: CFStringRef;
    }

    const SERVICE: &str = "dev.epizen.desktop.gitsync";

    fn base_query(account: &str) -> CFMutableDictionary<CFType, CFType> {
        let mut dict: CFMutableDictionary<CFType, CFType> = CFMutableDictionary::new();
        // SAFETY: Security.framework CFStringRef constants are valid static immutable CFTypeRefs.
        unsafe {
            dict.set(
                CFType::wrap_under_get_rule(kSecClass as _),
                CFType::wrap_under_get_rule(kSecClassGenericPassword as _),
            );
            dict.set(
                CFType::wrap_under_get_rule(kSecAttrService as _),
                CFString::new(SERVICE).as_CFType(),
            );
            dict.set(
                CFType::wrap_under_get_rule(kSecAttrAccount as _),
                CFString::new(account).as_CFType(),
            );
        }
        dict
    }

    pub fn store(account: &str, token: Option<&str>) -> Result<(), String> {
        let delete_query = base_query(account);
        // SAFETY: `delete_query` is a valid CFDictionaryRef.
        let del_status = unsafe { SecItemDelete(delete_query.as_concrete_TypeRef()) };
        if del_status != errSecSuccess && del_status != errSecItemNotFound {
            return Err("Couldn’t clear previous GitHub token in iOS Keychain.".into());
        }
        let Some(val) = token.map(str::trim).filter(|t| !t.is_empty()) else {
            return Ok(());
        };
        let mut add_query = base_query(account);
        // SAFETY: Keychain constants are valid CFTypeRefs; `ThisDeviceOnly` excludes backups.
        unsafe {
            add_query.set(
                CFType::wrap_under_get_rule(kSecAttrAccessible as _),
                CFType::wrap_under_get_rule(kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as _),
            );
            add_query.set(
                CFType::wrap_under_get_rule(kSecValueData as _),
                CFData::from_buffer(val.as_bytes()).as_CFType(),
            );
        }
        let status = unsafe { SecItemAdd(add_query.as_concrete_TypeRef(), ptr::null_mut()) };
        if status == errSecSuccess {
            Ok(())
        } else {
            Err("Couldn’t save the GitHub token in iOS Keychain.".into())
        }
    }

    pub fn load(account: &str) -> Result<Option<Zeroizing<String>>, String> {
        let mut query = base_query(account);
        // SAFETY: Keychain constants are valid static CFTypeRefs.
        unsafe {
            query.set(
                CFType::wrap_under_get_rule(kSecReturnData as _),
                CFBoolean::true_value().as_CFType(),
            );
            query.set(
                CFType::wrap_under_get_rule(kSecMatchLimit as _),
                CFType::wrap_under_get_rule(kSecMatchLimitOne as _),
            );
        }
        let mut result: core_foundation::base::CFTypeRef = ptr::null();
        let status = unsafe { SecItemCopyMatching(query.as_concrete_TypeRef(), &mut result) };
        if status == errSecItemNotFound {
            return Ok(None);
        }
        if status != errSecSuccess || result.is_null() {
            return Err("Couldn’t read the GitHub token from iOS Keychain.".into());
        }
        // SAFETY: `SecItemCopyMatching` with `kSecReturnData=true` returns an owned CFDataRef.
        let data = unsafe { CFData::wrap_under_create_rule(result as _) };
        let raw = data.bytes().to_vec();
        String::from_utf8(raw)
            .map(|s| Some(Zeroizing::new(s)))
            .map_err(|_| "Stored GitHub token is unreadable. Re-enter it.".to_owned())
    }
}

/// Stores the GitHub PAT strictly outside the vault:
/// - macOS: macOS Keychain (`security-framework`).
/// - iOS: iOS Keychain (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`, never backed up).
/// - Android/Linux/tests: per-vault atomic `0o600` file inside `0o700` `git-sync/` directory.
pub fn store_token(config_dir: &Path, vault_root: &str, token: Option<&str>) -> Result<(), String> {
    ensure_outside_vault(config_dir, vault_root)?;
    let account = vault_key(vault_root);
    #[cfg(all(not(any(test, feature = "e2e")), target_os = "macos"))]
    {
        let res = match token {
            Some(val) if !val.trim().is_empty() => security_framework::passwords::set_generic_password(
                "dev.epizen.desktop.gitsync",
                &account,
                val.trim().as_bytes(),
            ),
            _ => security_framework::passwords::delete_generic_password(
                "dev.epizen.desktop.gitsync",
                &account,
            ),
        };
        return match res {
            Ok(()) => Ok(()),
            Err(err) if err.code() == -25300 => Ok(()),
            Err(_) => Err("Couldn’t save the GitHub token in macOS Keychain.".into()),
        };
    }
    #[cfg(all(not(any(test, feature = "e2e")), target_os = "ios"))]
    {
        return ios_keychain::store(&account, token);
    }
    #[cfg(any(test, feature = "e2e", not(any(target_os = "macos", target_os = "ios"))))]
    {
        let dir = ensure_private_sync_dir(config_dir, vault_root)?;
        let token_file = dir.join(format!("token-{account}.secret"));
        // Clean any legacy shared tokens.json entry for this account if present.
        let legacy_file = dir.join("tokens.json");
        if legacy_file.is_file()
            && let Ok(bytes) = fs::read(&legacy_file)
            && let Ok(mut map) = serde_json::from_slice::<BTreeMap<String, String>>(&bytes)
            && map.remove(&account).is_some()
        {
            if map.is_empty() {
                let _ = fs::remove_file(&legacy_file);
            } else if let Ok(updated) = serde_json::to_vec(&map) {
                let _ = write_atomic_private_file(&dir, &legacy_file, &updated);
            }
        }
        match token.map(str::trim).filter(|val| !val.is_empty()) {
            Some(val) => write_atomic_private_file(&dir, &token_file, val.as_bytes()),
            None => match fs::remove_file(&token_file) {
                Ok(()) => Ok(()),
                Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(()),
                Err(err) => Err(err.to_string()),
            },
        }
    }
}

pub fn load_token(config_dir: &Path, vault_root: &str) -> Result<Option<Zeroizing<String>>, String> {
    ensure_outside_vault(config_dir, vault_root)?;
    let account = vault_key(vault_root);
    #[cfg(all(not(any(test, feature = "e2e")), target_os = "macos"))]
    {
        return match security_framework::passwords::get_generic_password(
            "dev.epizen.desktop.gitsync",
            &account,
        ) {
            Ok(bytes) => String::from_utf8(bytes)
                .map(|s| Some(Zeroizing::new(s)))
                .map_err(|_| "Stored GitHub token is unreadable. Re-enter it.".to_owned()),
            Err(err) if err.code() == -25300 => Ok(None),
            Err(_) => Err("Couldn’t read the GitHub token from macOS Keychain.".into()),
        };
    }
    #[cfg(all(not(any(test, feature = "e2e")), target_os = "ios"))]
    {
        return ios_keychain::load(&account);
    }
    #[cfg(any(test, feature = "e2e", not(any(target_os = "macos", target_os = "ios"))))]
    {
        let dir = config_dir.join("git-sync");
        let token_file = dir.join(format!("token-{account}.secret"));
        match fs::read(&token_file) {
            Ok(bytes) => {
                let text = String::from_utf8(bytes)
                    .map_err(|_| "Stored GitHub token is unreadable. Re-enter it.".to_owned())?;
                let trimmed = text.trim();
                if trimmed.is_empty() {
                    return Ok(None);
                }
                return Ok(Some(Zeroizing::new(trimmed.to_owned())));
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => {}
            Err(err) => return Err(err.to_string()),
        }
        // Fallback read for legacy tokens.json created by earlier builds.
        let legacy_file = dir.join("tokens.json");
        let map: BTreeMap<String, String> = match fs::read(&legacy_file) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
            Err(_) => return Ok(None),
        };
        Ok(map.get(&account).map(|v| Zeroizing::new(v.clone())))
    }
}

pub fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

pub fn base64_decode(input: &str) -> Result<Vec<u8>, String> {
    let mut vals = Vec::with_capacity(input.len());
    for byte in input.bytes() {
        if byte.is_ascii_whitespace() {
            continue;
        }
        let v = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' => 64,
            _ => return Err("Invalid base64 data from GitHub.".into()),
        };
        vals.push(v);
    }
    if !vals.len().is_multiple_of(4) {
        return Err("Malformed base64 length from GitHub.".into());
    }
    let mut out = Vec::with_capacity((vals.len() / 4) * 3);
    for chunk in vals.as_chunks::<4>().0 {
        if chunk[0] == 64 || chunk[1] == 64 {
            return Err("Invalid base64 padding.".into());
        }
        out.push((chunk[0] << 2) | (chunk[1] >> 4));
        if chunk[2] != 64 {
            out.push((chunk[1] << 4) | (chunk[2] >> 2));
            if chunk[3] != 64 {
                out.push((chunk[2] << 6) | chunk[3]);
            }
        }
    }
    Ok(out)
}

fn now_utc_iso_and_stamp() -> (String, String) {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let hour = rem / 3600;
    let minute = (rem % 3600) / 60;
    let second = rem % 60;
    let (year, month, day) = civil_from_days(days);
    let iso = format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}Z");
    let stamp = format!("{year:04}-{month:02}-{day:02}-{hour:02}{minute:02}");
    (iso, stamp)
}

fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    let year = y + if m <= 2 { 1 } else { 0 };
    (year, m, d)
}

fn build_http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(USER_AGENT)
        .build()
        .map_err(|err| format!("Couldn’t initialize HTTPS client: {}", err.without_url()))
}

fn format_reqwest_error(err: reqwest::Error) -> String {
    let clean = err.without_url();
    if clean.is_timeout() {
        return "GitHub request timed out. Check your internet connection and try again.".into();
    }
    if clean.is_connect() {
        return "Couldn’t reach api.github.com. You appear to be offline or blocked by a firewall."
            .into();
    }
    format!("GitHub request failed: {clean}")
}

async fn read_response_bytes_capped(
    mut resp: reqwest::Response,
    max_bytes: usize,
) -> Result<Vec<u8>, String> {
    if let Some(len) = resp.content_length()
        && len > max_bytes as u64
    {
        return Err(format!(
            "GitHub response exceeded the {} MiB safety limit.",
            max_bytes / (1024 * 1024)
        ));
    }
    let mut buf = Vec::new();
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|err| format!("Couldn’t read GitHub response: {}", err.without_url()))?
    {
        if buf.len().saturating_add(chunk.len()) > max_bytes {
            return Err(format!(
                "GitHub response exceeded the {} MiB safety limit.",
                max_bytes / (1024 * 1024)
            ));
        }
        buf.extend_from_slice(&chunk);
    }
    Ok(buf)
}

struct GithubHttpError {
    status: u16,
    message: String,
}

fn parse_retry_after_secs(headers: &reqwest::header::HeaderMap) -> Option<u64> {
    if let Some(val) = headers
        .get("retry-after")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u64>().ok())
    {
        return Some(val);
    }
    let remaining = headers
        .get("x-ratelimit-remaining")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u64>().ok());
    if remaining == Some(0)
        && let Some(reset) = headers
            .get("x-ratelimit-reset")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.trim().parse::<u64>().ok())
    {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        return Some(reset.saturating_sub(now));
    }
    None
}

async fn github_request_raw(
    client: &reqwest::Client,
    method: reqwest::Method,
    path: &str,
    token: Option<&str>,
    body: Option<serde_json::Value>,
    max_bytes: usize,
) -> Result<serde_json::Value, GithubHttpError> {
    let url = validate_github_api_url(&format!("{GITHUB_API_BASE}{path}")).map_err(|message| {
        GithubHttpError {
            status: 0,
            message,
        }
    })?;
    let payload_bytes = match body {
        Some(payload) => Some(serde_json::to_vec(&payload).map_err(|err| GithubHttpError {
            status: 0,
            message: err.to_string(),
        })?),
        None => None,
    };

    for attempt in 0..3u8 {
        let mut req = client
            .request(method.clone(), url.clone())
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28");
        if let Some(tok) = token.filter(|t| !t.trim().is_empty()) {
            req = req.header("Authorization", format!("Bearer {}", tok.trim()));
        }
        if let Some(ref bytes) = payload_bytes {
            req = req
                .header("Content-Type", "application/json")
                .body(bytes.clone());
        }
        let resp = req.send().await.map_err(|err| GithubHttpError {
            status: 0,
            message: format_reqwest_error(err),
        })?;
        let status = resp.status();
        let headers = resp.headers().clone();

        if status.is_redirection() {
            return Err(GithubHttpError {
                status: status.as_u16(),
                message: "Unexpected network redirect from api.github.com (possible captive portal or Wi-Fi login page)."
                    .into(),
            });
        }

        if (status.as_u16() == 429 || status.as_u16() == 403)
            && let Some(wait_secs) = parse_retry_after_secs(&headers)
        {
            if attempt < 2 && wait_secs <= 5 {
                tokio::time::sleep(Duration::from_secs(wait_secs.max(1))).await;
                continue;
            }
            return Err(GithubHttpError {
                status: status.as_u16(),
                message: format!(
                    "GitHub API rate limit reached. Try again in about {} seconds.",
                    wait_secs.max(1)
                ),
            });
        }

        let raw_bytes = read_response_bytes_capped(resp, max_bytes)
            .await
            .map_err(|message| GithubHttpError {
                status: status.as_u16(),
                message,
            })?;
        let text = String::from_utf8_lossy(&raw_bytes);
        if !status.is_success() {
            let msg = serde_json::from_str::<serde_json::Value>(&text)
                .ok()
                .and_then(|v| v.get("message").and_then(|m| m.as_str()).map(str::to_owned))
                .unwrap_or_else(|| format!("HTTP {}", status.as_u16()));
            return Err(GithubHttpError {
                status: status.as_u16(),
                message: format!("GitHub API error ({}): {msg}", status.as_u16()),
            });
        }
        return serde_json::from_slice(&raw_bytes).map_err(|_| GithubHttpError {
            status: status.as_u16(),
            message: "Received an unexpected non-JSON response from api.github.com (possible captive portal)."
                .into(),
        });
    }

    Err(GithubHttpError {
        status: 429,
        message: "GitHub API rate limit reached. Please retry shortly.".into(),
    })
}

async fn github_request(
    client: &reqwest::Client,
    method: reqwest::Method,
    path: &str,
    token: Option<&str>,
    body: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    github_request_raw(client, method, path, token, body, MAX_JSON_RESPONSE_BYTES)
        .await
        .map_err(|e| e.message)
}

#[derive(Deserialize)]
struct GitRefResponse {
    object: GitRefObject,
}

#[derive(Deserialize)]
struct GitRefObject {
    sha: String,
}

#[derive(Deserialize)]
struct GitCommitResponse {
    tree: GitTreeRef,
}

#[derive(Deserialize)]
struct GitTreeRef {
    sha: String,
}

#[derive(Deserialize)]
struct GitTreeResponse {
    #[serde(default)]
    truncated: bool,
    tree: Vec<GitTreeItem>,
}

#[derive(Deserialize)]
struct GitTreeItem {
    path: String,
    #[serde(rename = "type")]
    kind: String,
    sha: String,
    size: Option<usize>,
}

#[derive(Deserialize)]
struct GitBlobResponse {
    content: String,
    encoding: String,
}

fn parse_remote_tree_response(val: serde_json::Value) -> Result<RemoteTreeScan, String> {
    let tree: GitTreeResponse = serde_json::from_value(val).map_err(|e| e.to_string())?;
    if tree.truncated {
        return Err(
            "GitHub returned a truncated file tree; aborting sync to prevent accidental deletions."
                .into(),
        );
    }
    let mut scan = RemoteTreeScan::default();
    for item in tree.tree {
        if item.kind != "blob" {
            continue;
        }
        let Ok(clean) = validate_sync_relative_path(&item.path) else {
            continue;
        };
        if !is_syncable_file(&clean) {
            continue;
        }
        if item.size.is_some_and(|s| s > MAX_SYNC_FILE_BYTES) {
            scan.skipped_oversized.insert(clean);
            continue;
        }
        validate_git_sha(&item.sha)?;
        scan.files.insert(clean, item.sha);
    }
    Ok(scan)
}

async fn fetch_remote_tree_by_subtrees(
    client: &reqwest::Client,
    config: &VaultSyncConfig,
    token: Option<&str>,
    root_tree_sha: &str,
) -> Result<RemoteTreeScan, String> {
    validate_git_sha(root_tree_sha)?;
    let mut scan = RemoteTreeScan::default();
    let mut queue: VecDeque<(String, String)> = VecDeque::new();
    queue.push_back((String::new(), root_tree_sha.to_owned()));
    let mut fetched = 0usize;

    while let Some((prefix, sha)) = queue.pop_front() {
        fetched += 1;
        if fetched > MAX_SUBTREE_FETCHES {
            return Err("Repository folder tree is too deep to sync safely.".into());
        }
        let val = github_request(
            client,
            reqwest::Method::GET,
            &format!("/repos/{}/{}/git/trees/{sha}", config.owner, config.repo),
            token,
            None,
        )
        .await?;
        let tree: GitTreeResponse = serde_json::from_value(val).map_err(|e| e.to_string())?;
        if tree.truncated {
            return Err(
                "GitHub returned a truncated directory tree; aborting sync to prevent accidental deletions."
                    .into(),
            );
        }
        for item in tree.tree {
            let joined = if prefix.is_empty() {
                item.path
            } else {
                format!("{prefix}/{}", item.path)
            };
            if item.kind == "tree" {
                if validate_sync_relative_path(&joined).is_ok() {
                    validate_git_sha(&item.sha)?;
                    queue.push_back((joined, item.sha));
                }
                continue;
            }
            if item.kind != "blob" {
                continue;
            }
            let Ok(clean) = validate_sync_relative_path(&joined) else {
                continue;
            };
            if !is_syncable_file(&clean) {
                continue;
            }
            if item.size.is_some_and(|s| s > MAX_SYNC_FILE_BYTES) {
                scan.skipped_oversized.insert(clean);
                continue;
            }
            validate_git_sha(&item.sha)?;
            scan.files.insert(clean, item.sha);
            if scan.files.len() > MAX_TREE_ENTRIES {
                return Err("Repository exceeds maximum supported sync file count.".into());
            }
        }
    }
    Ok(scan)
}

async fn fetch_remote_head_and_tree(
    client: &reqwest::Client,
    config: &VaultSyncConfig,
    token: Option<&str>,
) -> Result<RemoteHeadState, String> {
    let ref_val = match github_request_raw(
        client,
        reqwest::Method::GET,
        &format!(
            "/repos/{}/{}/git/ref/heads/{}",
            config.owner, config.repo, config.branch
        ),
        token,
        None,
        MAX_JSON_RESPONSE_BYTES,
    )
    .await
    {
        Ok(val) => val,
        Err(err) if err.status == 409 => return Ok(RemoteHeadState::Empty),
        Err(err)
            if err.status == 404
                && (err.message.contains("Not Found")
                    || err.message.contains("Git Repository is empty")) =>
        {
            return Ok(RemoteHeadState::Empty);
        }
        Err(err) => return Err(err.message),
    };

    let git_ref: GitRefResponse = serde_json::from_value(ref_val).map_err(|e| e.to_string())?;
    let commit_sha = validate_git_sha(&git_ref.object.sha)?.to_owned();

    let commit_val = github_request(
        client,
        reqwest::Method::GET,
        &format!(
            "/repos/{}/{}/git/commits/{commit_sha}",
            config.owner, config.repo
        ),
        token,
        None,
    )
    .await?;
    let commit: GitCommitResponse =
        serde_json::from_value(commit_val).map_err(|e| e.to_string())?;
    let tree_sha = validate_git_sha(&commit.tree.sha)?.to_owned();

    let tree_val = github_request(
        client,
        reqwest::Method::GET,
        &format!(
            "/repos/{}/{}/git/trees/{tree_sha}?recursive=1",
            config.owner, config.repo
        ),
        token,
        None,
    )
    .await?;

    let is_truncated = tree_val
        .get("truncated")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let remote = if is_truncated {
        fetch_remote_tree_by_subtrees(client, config, token, &tree_sha).await?
    } else {
        parse_remote_tree_response(tree_val)?
    };

    Ok(RemoteHeadState::Ready {
        commit_sha,
        tree_sha,
        remote,
    })
}

fn decode_git_blob_json(val: serde_json::Value) -> Result<Vec<u8>, String> {
    let blob: GitBlobResponse = serde_json::from_value(val).map_err(|e| e.to_string())?;
    if blob.encoding != "base64" {
        return Err(format!("Unsupported blob encoding '{}'.", blob.encoding));
    }
    let decoded = base64_decode(&blob.content)?;
    if decoded.len() > MAX_SYNC_FILE_BYTES {
        return Err(format!(
            "Remote file exceeds the {} MiB sync limit.",
            MAX_SYNC_FILE_BYTES / (1024 * 1024)
        ));
    }
    Ok(decoded)
}

async fn fetch_blob_bytes(
    client: &reqwest::Client,
    config: &VaultSyncConfig,
    token: Option<&str>,
    blob_sha: &str,
) -> Result<Vec<u8>, String> {
    validate_git_sha(blob_sha)?;
    let val = github_request_raw(
        client,
        reqwest::Method::GET,
        &format!(
            "/repos/{}/{}/git/blobs/{blob_sha}",
            config.owner, config.repo
        ),
        token,
        None,
        MAX_BLOB_JSON_BYTES,
    )
    .await
    .map_err(|e| e.message)?;
    decode_git_blob_json(val)
}

/// Fetches a commit tarball in 1 HTTP call (plus validated single-hop `codeload.github.com`
/// redirect) and extracts only the requested vault-relative paths in memory with strict path
/// confinement, symlink rejection, and byte caps.
async fn fetch_tarball_wanted_files(
    client: &reqwest::Client,
    config: &VaultSyncConfig,
    token: Option<&str>,
    commit_sha: &str,
    wanted: &BTreeSet<String>,
) -> Result<BTreeMap<String, Vec<u8>>, String> {
    validate_git_sha(commit_sha)?;
    let initial_url = validate_github_api_url(&format!(
        "{GITHUB_API_BASE}/repos/{}/{}/tarball/{commit_sha}",
        config.owner, config.repo
    ))?;

    let mut req = client
        .get(initial_url)
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28");
    if let Some(tok) = token.filter(|t| !t.trim().is_empty()) {
        req = req.header("Authorization", format!("Bearer {}", tok.trim()));
    }
    let resp = req.send().await.map_err(format_reqwest_error)?;

    let final_resp = if resp.status().is_redirection() {
        let loc = resp
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|v| v.to_str().ok())
            .ok_or("GitHub tarball redirect missing Location header.")?;
        let redirect_url = validate_tarball_redirect_url(loc)?;
        // Never forward Authorization header to codeload if redirected (codeload URL has signed token or public access)
        let mut r2 = client.get(redirect_url.clone());
        if redirect_url
            .host_str()
            .is_some_and(|h| h.eq_ignore_ascii_case(GITHUB_API_HOST))
            && let Some(tok) = token.filter(|t| !t.trim().is_empty())
        {
            r2 = r2.header("Authorization", format!("Bearer {}", tok.trim()));
        }
        r2.send().await.map_err(format_reqwest_error)?
    } else {
        resp
    };

    if !final_resp.status().is_success() {
        return Err(format!(
            "GitHub tarball download failed (HTTP {}).",
            final_resp.status().as_u16()
        ));
    }

    let gz_bytes = read_response_bytes_capped(final_resp, MAX_TARBALL_BYTES).await?;
    let wanted_clone = wanted.clone();
    run_blocking_result(move || extract_tar_gz_wanted(&gz_bytes, &wanted_clone)).await
}

fn parse_tar_octal(field: &[u8]) -> Result<u64, String> {
    let end = field
        .iter()
        .position(|&b| b == 0)
        .unwrap_or(field.len());
    let trimmed = std::str::from_utf8(&field[..end])
        .map_err(|_| "Invalid tar header encoding.")?
        .trim();
    if trimmed.is_empty() {
        return Ok(0);
    }
    u64::from_str_radix(trimmed, 8).map_err(|_| "Invalid tar numeric field.".to_owned())
}

fn parse_pax_path(data: &[u8]) -> Option<String> {
    let mut i = 0usize;
    while i < data.len() {
        let space = data[i..].iter().position(|&b| b == b' ')?;
        let len_str = std::str::from_utf8(&data[i..i + space]).ok()?;
        let rec_len: usize = len_str.parse().ok()?;
        if rec_len == 0 || i + rec_len > data.len() {
            break;
        }
        let body = &data[i + space + 1..i + rec_len];
        if let Some(val) = body.strip_prefix(b"path=") {
            let trimmed = val.strip_suffix(b"\n").unwrap_or(val);
            if let Ok(s) = std::str::from_utf8(trimmed) {
                return Some(s.to_owned());
            }
        }
        i += rec_len;
    }
    None
}

fn extract_tar_gz_wanted(
    gz_bytes: &[u8],
    wanted: &BTreeSet<String>,
) -> Result<BTreeMap<String, Vec<u8>>, String> {
    let mut decoder = GzDecoder::new(gz_bytes);
    let mut out = BTreeMap::new();
    let mut header = [0u8; 512];
    let mut next_long_name: Option<String> = None;
    let mut total_unpacked: u64 = 0;

    loop {
        if !read_exact_or_eof(&mut decoder, &mut header)? {
            break;
        }
        if header.iter().all(|&b| b == 0) {
            break;
        }
        let typeflag = header[156];
        let size = parse_tar_octal(&header[124..136])?;
        total_unpacked = total_unpacked.saturating_add(size);
        if total_unpacked > MAX_TARBALL_UNPACKED_BYTES {
            return Err("Tarball exceeds maximum safe unpacked size.".into());
        }
        let padded_rem = (512 - (size % 512)) % 512;

        // PAX extended header ('x') or GNU longname ('L')
        if typeflag == b'x' || typeflag == b'L' {
            if size > 64 * 1024 {
                return Err("Tarball metadata header exceeds limit.".into());
            }
            let mut meta_buf = vec![0u8; size as usize];
            decoder
                .read_exact(&mut meta_buf)
                .map_err(|e| format!("Truncated tarball metadata: {e}"))?;
            skip_exact(&mut decoder, padded_rem)?;
            if typeflag == b'x' {
                next_long_name = parse_pax_path(&meta_buf);
            } else {
                let end = meta_buf
                    .iter()
                    .position(|&b| b == 0)
                    .unwrap_or(meta_buf.len());
                next_long_name = std::str::from_utf8(&meta_buf[..end]).ok().map(str::to_owned);
            }
            continue;
        }

        let raw_name = if let Some(long) = next_long_name.take() {
            long
        } else {
            let name_end = header[0..100].iter().position(|&b| b == 0).unwrap_or(100);
            let name_part = std::str::from_utf8(&header[0..name_end]).unwrap_or("");
            let prefix_end = header[345..500]
                .iter()
                .position(|&b| b == 0)
                .unwrap_or(155);
            let prefix_part = std::str::from_utf8(&header[345..345 + prefix_end]).unwrap_or("");
            if prefix_part.is_empty() {
                name_part.to_owned()
            } else {
                format!("{prefix_part}/{name_part}")
            }
        };

        // Only regular files (typeflag 0 or '0') are eligible; skip symlinks/hardlinks/dirs safely.
        let is_regular = typeflag == 0 || typeflag == b'0';
        let stripped = raw_name
            .split_once('/')
            .map(|(_, rest)| rest)
            .unwrap_or("");

        if is_regular
            && !stripped.is_empty()
            && size <= MAX_SYNC_FILE_BYTES as u64
            && let Ok(clean) = validate_sync_relative_path(stripped)
            && wanted.contains(&clean)
        {
            let mut content = vec![0u8; size as usize];
            decoder
                .read_exact(&mut content)
                .map_err(|e| format!("Truncated tarball file '{clean}': {e}"))?;
            skip_exact(&mut decoder, padded_rem)?;
            out.insert(clean, content);
            if out.len() == wanted.len() {
                break;
            }
        } else {
            skip_exact(&mut decoder, size.saturating_add(padded_rem))?;
        }
    }

    Ok(out)
}

fn read_exact_or_eof<R: Read>(reader: &mut R, buf: &mut [u8]) -> Result<bool, String> {
    let mut read_total = 0usize;
    while read_total < buf.len() {
        let n = reader
            .read(&mut buf[read_total..])
            .map_err(|e| format!("Failed reading tarball: {e}"))?;
        if n == 0 {
            if read_total == 0 {
                return Ok(false);
            }
            return Err("Unexpected EOF in tarball header.".into());
        }
        read_total += n;
    }
    Ok(true)
}

fn skip_exact<R: Read>(reader: &mut R, mut remaining: u64) -> Result<(), String> {
    let mut scratch = [0u8; 8192];
    while remaining > 0 {
        let to_read = (remaining as usize).min(scratch.len());
        let n = reader
            .read(&mut scratch[..to_read])
            .map_err(|e| format!("Failed skipping tarball entry: {e}"))?;
        if n == 0 {
            return Err("Unexpected EOF skipping tarball entry.".into());
        }
        remaining -= n as u64;
    }
    Ok(())
}

/// Applies conflict resolution to `config.base_entries` after writing a remote conflict copy,
/// advancing `remote_blob_sha` so subsequent `run_push` does not deadlock and repeated pulls
/// do not spawn duplicate conflict copies for the same remote SHA.
fn record_conflict_base_advance(
    base_entries: &mut BTreeMap<String, BaseEntry>,
    rel: &str,
    remote_blob_sha: &str,
) {
    let prior_local = base_entries
        .get(rel)
        .map(|b| b.local_sha256.clone())
        .unwrap_or_default();
    base_entries.insert(
        rel.to_owned(),
        BaseEntry {
            local_sha256: prior_local,
            remote_blob_sha: remote_blob_sha.to_owned(),
        },
    );
}

struct PullExecution {
    pulled: usize,
    deleted_local: usize,
    conflicts: Vec<String>,
    skipped: Vec<String>,
    warnings: Vec<String>,
    commit_sha: Option<String>,
    tree_sha: Option<String>,
    remote_files: BTreeMap<String, String>,
    remote_oversized: BTreeSet<String>,
    local_scan: LocalScanResult,
}

async fn run_pull_with_client(
    client: &reqwest::Client,
    vault_root: &Path,
    config_dir: &Path,
    config: &mut VaultSyncConfig,
    token: Option<&str>,
    preloaded_head: Option<RemoteHeadState>,
    preloaded_local: Option<LocalScanResult>,
) -> Result<PullExecution, String> {
    let head_state = match preloaded_head {
        Some(state) => state,
        None => fetch_remote_head_and_tree(client, config, token).await?,
    };
    let mut local_scan = match preloaded_local {
        Some(scan) => scan,
        None => {
            let root_buf = vault_root.to_path_buf();
            let cache_clone = config.stat_cache.clone();
            run_blocking_result(move || scan_local_vault_cached(&root_buf, &cache_clone)).await?
        }
    };

    let mut skipped: Vec<String> = local_scan
        .skipped_oversized
        .iter()
        .map(|p| format!("{p} (>5 MB)"))
        .chain(
            local_scan
                .skipped_excluded
                .iter()
                .map(|p| format!("{p} (unsupported type)")),
        )
        .collect();

    let (commit_sha, tree_sha, remote_scan) = match head_state {
        RemoteHeadState::Empty => {
            config.stat_cache = local_scan.stat_cache.clone();
            let cfg_dir = config_dir.to_path_buf();
            let root_str = vault_root.to_string_lossy().into_owned();
            let cfg_snap = config.clone();
            run_blocking_result(move || save_sync_config(&cfg_dir, &root_str, &cfg_snap)).await?;
            return Ok(PullExecution {
                pulled: 0,
                deleted_local: 0,
                conflicts: Vec::new(),
                skipped,
                warnings: Vec::new(),
                commit_sha: None,
                tree_sha: None,
                remote_files: BTreeMap::new(),
                remote_oversized: BTreeSet::new(),
                local_scan,
            });
        }
        RemoteHeadState::Ready {
            commit_sha,
            tree_sha,
            remote,
        } => (commit_sha, tree_sha, remote),
    };

    for oversized in &remote_scan.skipped_oversized {
        if !local_scan.skipped_oversized.contains(oversized) {
            skipped.push(format!("{oversized} (>5 MB on remote)"));
        }
    }

    let local_sha_map = local_scan.sha256_map();
    let (secondary_collisions, case_protected) =
        detect_case_collisions(&remote_scan.files, &local_sha_map);

    let mut protected = local_scan.skipped_oversized.clone();
    protected.extend(remote_scan.skipped_oversized.iter().cloned());
    protected.extend(case_protected.iter().cloned());

    let plan = plan_sync_merge_with_skips(
        &local_sha_map,
        &remote_scan.files,
        &config.base_entries,
        &protected,
    );
    let (synced_iso, conflict_stamp) = now_utc_iso_and_stamp();

    let mut pulled = 0usize;
    let mut deleted_local = 0usize;
    let mut conflicts = Vec::new();
    let mut warnings = Vec::new();
    if !secondary_collisions.is_empty() {
        warnings.push(format!(
            "Detected {} case-colliding path(s); saved colliding copies safely without overwriting.",
            secondary_collisions.len()
        ));
    }

    // Zero-HTTP reconcile: check local Git blob SHA-1 on pull_conflict before fetching anything!
    let mut true_conflicts: Vec<String> = Vec::new();
    for rel in &plan.pull_conflict {
        let Some(blob_sha) = remote_scan.files.get(rel) else {
            continue;
        };
        if let Some(local_entry) = local_scan.files.get(rel)
            && &local_entry.git_blob_sha1 == blob_sha
        {
            config.base_entries.insert(
                rel.clone(),
                BaseEntry {
                    local_sha256: local_entry.sha256.clone(),
                    remote_blob_sha: blob_sha.clone(),
                },
            );
            continue;
        }
        true_conflicts.push(rel.clone());
    }

    // Collect all remote files that actually need content download.
    let mut download_set = BTreeSet::new();
    download_set.extend(plan.pull_download.iter().cloned());
    download_set.extend(true_conflicts.iter().cloned());
    download_set.extend(secondary_collisions.iter().cloned());

    let mut downloaded_bytes: BTreeMap<String, Vec<u8>> = if download_set.len() > TARBALL_PULL_THRESHOLD {
        fetch_tarball_wanted_files(client, config, token, &commit_sha, &download_set).await?
    } else {
        BTreeMap::new()
    };

    // Fetch any remaining wanted files concurrently (bounded to BLOB_CONCURRENCY = 8).
    let missing_blobs: Vec<(String, String)> = download_set
        .iter()
        .filter(|rel| !downloaded_bytes.contains_key(*rel))
        .filter_map(|rel| {
            remote_scan
                .files
                .get(rel)
                .map(|sha| (rel.clone(), sha.clone()))
        })
        .collect();

    if !missing_blobs.is_empty() {
        let results = stream::iter(missing_blobs)
            .map(|(rel, sha)| {
                let cfg = config.clone();
                let tok = token.map(str::to_owned);
                async move {
                    let bytes = fetch_blob_bytes(client, &cfg, tok.as_deref(), &sha).await?;
                    Ok::<(String, Vec<u8>), String>((rel, bytes))
                }
            })
            .buffer_unordered(BLOB_CONCURRENCY)
            .collect::<Vec<_>>()
            .await;

        for item in results {
            let (rel, bytes) = item?;
            downloaded_bytes.insert(rel, bytes);
        }
    }

    let mut applied_since_checkpoint = 0usize;
    let mut agents_md_touched = false;

    // 1. Apply clean pulls with CAS check.
    for rel in &plan.pull_download {
        let (Some(blob_sha), Some(bytes)) = (remote_scan.files.get(rel), downloaded_bytes.get(rel))
        else {
            continue;
        };
        let pre_entry = local_scan.files.get(rel).cloned();
        let root_buf = vault_root.to_path_buf();
        let rel_c = rel.clone();
        let bytes_c = bytes.clone();
        let stamp_c = conflict_stamp.clone();
        let apply_res = run_blocking_result(move || {
            apply_pulled_file_cas(
                &root_buf,
                &rel_c,
                pre_entry.as_ref().map(|e| e.disk_rel.as_str()),
                pre_entry.as_ref().map(|e| e.sha256.as_str()),
                &bytes_c,
                &stamp_c,
            )
        })
        .await;

        match apply_res {
            Ok(Some(copy_rel)) => {
                // Local file changed mid-sync: preserved local, wrote remote to conflict copy!
                conflicts.push(copy_rel);
                record_conflict_base_advance(&mut config.base_entries, rel, blob_sha);
                if is_agents_md_root(rel) {
                    agents_md_touched = true;
                }
                pulled += 1;
            }
            Ok(None) => {
                let hash = sha256_hex(bytes);
                let gsha = git_blob_sha1(bytes);
                config.base_entries.insert(
                    rel.clone(),
                    BaseEntry {
                        local_sha256: hash.clone(),
                        remote_blob_sha: blob_sha.clone(),
                    },
                );
                local_scan.files.insert(
                    rel.clone(),
                    LocalFileEntry {
                        sha256: hash,
                        git_blob_sha1: gsha,
                        disk_rel: rel.clone(),
                    },
                );
                if is_agents_md_root(rel) {
                    agents_md_touched = true;
                }
                pulled += 1;
            }
            Err(err) => {
                // Checkpoint progress made so far before returning error!
                let cfg_dir = config_dir.to_path_buf();
                let root_str = vault_root.to_string_lossy().into_owned();
                let cfg_snap = config.clone();
                let _ = run_blocking_result(move || save_sync_config(&cfg_dir, &root_str, &cfg_snap))
                    .await;
                return Err(err);
            }
        }

        applied_since_checkpoint += 1;
        if applied_since_checkpoint >= 25 {
            applied_since_checkpoint = 0;
            let cfg_dir = config_dir.to_path_buf();
            let root_str = vault_root.to_string_lossy().into_owned();
            let cfg_snap = config.clone();
            run_blocking_result(move || save_sync_config(&cfg_dir, &root_str, &cfg_snap)).await?;
        }
    }

    // 2. Apply divergent conflicts (preserve local untouched, save remote conflict copy, advance base).
    for rel in &true_conflicts {
        let (Some(blob_sha), Some(remote_bytes)) =
            (remote_scan.files.get(rel), downloaded_bytes.get(rel))
        else {
            continue;
        };
        let remote_hash = sha256_hex(remote_bytes);
        if local_scan.files.get(rel).map(|e| &e.sha256) == Some(&remote_hash) {
            config.base_entries.insert(
                rel.clone(),
                BaseEntry {
                    local_sha256: remote_hash,
                    remote_blob_sha: blob_sha.clone(),
                },
            );
            continue;
        }
        let root_buf = vault_root.to_path_buf();
        let rel_c = rel.clone();
        let bytes_c = remote_bytes.clone();
        let stamp_c = conflict_stamp.clone();
        let copy_rel = run_blocking_result(move || {
            write_conflict_copy_exclusive(&root_buf, &rel_c, &bytes_c, &stamp_c)
        })
        .await?;
        record_conflict_base_advance(&mut config.base_entries, rel, blob_sha);
        if is_agents_md_root(rel) {
            agents_md_touched = true;
        }
        conflicts.push(copy_rel);
        pulled += 1;
    }

    // 3. Materialize secondary case-colliding remote siblings as conflict copies without overwriting.
    for rel in &secondary_collisions {
        let Some(remote_bytes) = downloaded_bytes.get(rel) else {
            continue;
        };
        let root_buf = vault_root.to_path_buf();
        let rel_c = rel.clone();
        let bytes_c = remote_bytes.clone();
        let stamp_c = conflict_stamp.clone();
        let copy_rel = run_blocking_result(move || {
            write_conflict_copy_exclusive(&root_buf, &rel_c, &bytes_c, &stamp_c)
        })
        .await?;
        conflicts.push(copy_rel);
        pulled += 1;
    }

    // 4. Move remotely deleted files into recoverable `.trash/` with CAS verification.
    for rel in &plan.pull_delete {
        let Some(pre_entry) = local_scan.files.get(rel).cloned() else {
            config.base_entries.remove(rel);
            continue;
        };
        let root_buf = vault_root.to_path_buf();
        let rel_c = rel.clone();
        let trashed = run_blocking_result(move || {
            trash_synced_file_cas(
                &root_buf,
                &rel_c,
                Some(&pre_entry.disk_rel),
                &pre_entry.sha256,
            )
        })
        .await?;
        if trashed {
            deleted_local += 1;
            local_scan.files.remove(rel);
            local_scan.stat_cache.remove(rel);
            config.base_entries.remove(rel);
        }
    }

    if agents_md_touched {
        warnings.push(
            "AGENTS.md was created or updated from GitHub. Review its instructions before enabling Agent Access."
                .into(),
        );
    }

    config.last_commit_sha = Some(commit_sha.clone());
    config.last_sync_at = Some(synced_iso);
    config.last_conflicts = conflicts.clone();
    config.stat_cache = local_scan.stat_cache.clone();

    let cfg_dir = config_dir.to_path_buf();
    let root_str = vault_root.to_string_lossy().into_owned();
    let cfg_snap = config.clone();
    run_blocking_result(move || save_sync_config(&cfg_dir, &root_str, &cfg_snap)).await?;

    Ok(PullExecution {
        pulled,
        deleted_local,
        conflicts,
        skipped,
        warnings,
        commit_sha: Some(commit_sha),
        tree_sha: Some(tree_sha),
        remote_files: remote_scan.files,
        remote_oversized: remote_scan.skipped_oversized,
        local_scan,
    })
}

async fn bootstrap_empty_repo(
    client: &reqwest::Client,
    vault_root: &Path,
    config: &mut VaultSyncConfig,
    token: &str,
    first_rel: &str,
    first_disk_rel: &str,
    commit_message: &str,
) -> Result<(String, String, String, String), String> {
    let root_buf = vault_root.to_path_buf();
    let disk_rel = first_disk_rel.to_owned();
    let bytes = run_blocking_result(move || {
        let target = resolve_confined_path(&root_buf, &disk_rel)?;
        fs::read(&target).map_err(|err| format!("Couldn’t read '{disk_rel}': {err}"))
    })
    .await?;
    let local_hash = sha256_hex(&bytes);
    let blob_sha = git_blob_sha1(&bytes);
    let encoded_path = first_rel
        .split('/')
        .map(|seg| {
            url_encode_path_segment(seg)
        })
        .collect::<Vec<_>>()
        .join("/");
    let resp = github_request(
        client,
        reqwest::Method::PUT,
        &format!(
            "/repos/{}/{}/contents/{encoded_path}",
            config.owner, config.repo
        ),
        Some(token),
        Some(serde_json::json!({
            "message": commit_message,
            "content": base64_encode(&bytes),
            "branch": config.branch,
        })),
    )
    .await?;
    let commit_sha = resp
        .get("commit")
        .and_then(|c| c.get("sha"))
        .and_then(|v| v.as_str())
        .ok_or("GitHub initial commit response missing SHA.")?;
    let commit_sha = validate_git_sha(commit_sha)?.to_owned();
    let tree_sha = resp
        .get("commit")
        .and_then(|c| c.get("tree"))
        .and_then(|t| t.get("sha"))
        .and_then(|v| v.as_str())
        .ok_or("GitHub initial commit response missing tree SHA.")?;
    let tree_sha = validate_git_sha(tree_sha)?.to_owned();
    config.base_entries.insert(
        first_rel.to_owned(),
        BaseEntry {
            local_sha256: local_hash.clone(),
            remote_blob_sha: blob_sha.clone(),
        },
    );
    Ok((commit_sha, tree_sha, local_hash, blob_sha))
}

fn url_encode_path_segment(segment: &str) -> String {
    let mut out = String::with_capacity(segment.len());
    for byte in segment.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            use std::fmt::Write;
            let _ = write!(&mut out, "%{byte:02X}");
        }
    }
    out
}

struct PreloadedPushState {
    commit_sha: Option<String>,
    tree_sha: Option<String>,
    remote_files: BTreeMap<String, String>,
    remote_oversized: BTreeSet<String>,
    local_scan: LocalScanResult,
}

async fn run_push_with_client(
    client: &reqwest::Client,
    vault_root: &Path,
    config_dir: &Path,
    config: &mut VaultSyncConfig,
    token: &str,
    commit_message: Option<String>,
    preloaded: Option<PreloadedPushState>,
) -> Result<(usize, Option<String>), String> {
    if token.trim().is_empty() {
        return Err("Add a GitHub Personal Access Token before pushing changes.".into());
    }

    let (mut parent_commit_sha, mut base_tree_sha, mut remote_files, remote_oversized, local_scan) =
        match preloaded {
            Some(data) => (
                data.commit_sha,
                data.tree_sha,
                data.remote_files,
                data.remote_oversized,
                data.local_scan,
            ),
            None => {
                let head = fetch_remote_head_and_tree(client, config, Some(token)).await?;
                let root_buf = vault_root.to_path_buf();
                let cache_clone = config.stat_cache.clone();
                let scan = run_blocking_result(move || scan_local_vault_cached(&root_buf, &cache_clone))
                    .await?;
                match head {
                    RemoteHeadState::Empty => (None, None, BTreeMap::new(), BTreeSet::new(), scan),
                    RemoteHeadState::Ready {
                        commit_sha,
                        tree_sha,
                        remote,
                    } => (
                        Some(commit_sha),
                        Some(tree_sha),
                        remote.files,
                        remote.skipped_oversized,
                        scan,
                    ),
                }
            }
        };

    let message = commit_message
        .map(|m| m.trim().to_owned())
        .filter(|m| !m.is_empty())
        .unwrap_or_else(|| "Sync vault from Epizen".to_owned());

    let mut bootstrapped_count = 0usize;
    if parent_commit_sha.is_none() {
        let Some((first_rel, first_entry)) = local_scan.files.iter().next() else {
            return Ok((0, None));
        };
        let (init_commit, init_tree, _, init_blob_sha) = bootstrap_empty_repo(
            client,
            vault_root,
            config,
            token,
            first_rel,
            &first_entry.disk_rel,
            &message,
        )
        .await?;
        parent_commit_sha = Some(init_commit);
        base_tree_sha = Some(init_tree);
        remote_files.insert(first_rel.clone(), init_blob_sha);
        bootstrapped_count = 1;
    }

    let parent_commit_sha = parent_commit_sha.ok_or("Missing remote head commit SHA.")?;
    let mut current_tree_sha = base_tree_sha.ok_or("Missing remote base tree SHA.")?;

    let local_sha_map = local_scan.sha256_map();
    let (_, case_protected) = detect_case_collisions(&remote_files, &local_sha_map);
    let mut protected = local_scan.skipped_oversized.clone();
    protected.extend(remote_oversized.iter().cloned());
    protected.extend(case_protected.iter().cloned());

    let plan = plan_sync_merge_with_skips(
        &local_sha_map,
        &remote_files,
        &config.base_entries,
        &protected,
    );

    if !plan.pull_conflict.is_empty() || !plan.pull_download.is_empty() {
        return Err(
            "Remote repository has newer changes. Pull or Sync first to preserve all edits.".into(),
        );
    }
    if plan.push_upload.is_empty() && plan.push_delete.is_empty() {
        let (synced_iso, _) = now_utc_iso_and_stamp();
        config.last_commit_sha = Some(parent_commit_sha.clone());
        config.last_sync_at = Some(synced_iso);
        config.stat_cache = local_scan.stat_cache;
        let cfg_dir = config_dir.to_path_buf();
        let root_str = vault_root.to_string_lossy().into_owned();
        let cfg_snap = config.clone();
        run_blocking_result(move || save_sync_config(&cfg_dir, &root_str, &cfg_snap)).await?;
        return Ok((bootstrapped_count, Some(parent_commit_sha)));
    }

    // Read upload payloads off the Tokio async executor and split into inline UTF-8 vs binary blobs.
    let upload_targets: Vec<(String, String)> = plan
        .push_upload
        .iter()
        .map(|rel| {
            let disk = local_scan
                .files
                .get(rel)
                .map(|e| e.disk_rel.clone())
                .unwrap_or_else(|| rel.clone());
            (rel.clone(), disk)
        })
        .collect();
    let root_buf = vault_root.to_path_buf();
    let loaded_uploads = run_blocking_result(move || {
        let mut text_items: Vec<(String, String, String, String)> = Vec::new();
        let mut binary_items: Vec<(String, Vec<u8>, String, String)> = Vec::new();
        for (rel, disk_rel) in upload_targets {
            let target = resolve_confined_path(&root_buf, &disk_rel)?;
            let bytes =
                fs::read(&target).map_err(|err| format!("Couldn’t read '{rel}': {err}"))?;
            if bytes.len() > MAX_SYNC_FILE_BYTES {
                continue;
            }
            let local_hash = sha256_hex(&bytes);
            let blob_sha = git_blob_sha1(&bytes);
            match String::from_utf8(bytes) {
                Ok(text) => text_items.push((rel, text, local_hash, blob_sha)),
                Err(err) => binary_items.push((rel, err.into_bytes(), local_hash, blob_sha)),
            }
        }
        Ok((text_items, binary_items))
    })
    .await?;

    let (text_items, binary_items) = loaded_uploads;
    let mut tree_entries: Vec<serde_json::Value> = Vec::with_capacity(
        text_items.len() + binary_items.len() + plan.push_delete.len(),
    );
    let mut uploaded_entries: Vec<(String, String, String)> =
        Vec::with_capacity(text_items.len() + binary_items.len());

    // Inline UTF-8 text files directly into POST /git/trees (zero POST /git/blobs calls!).
    for (rel, text, local_hash, blob_sha) in text_items {
        tree_entries.push(serde_json::json!({
            "path": rel,
            "mode": "100644",
            "type": "blob",
            "content": text,
        }));
        uploaded_entries.push((rel, local_hash, blob_sha));
    }

    // Upload binary blobs with bounded concurrency (8 in-flight).
    if !binary_items.is_empty() {
        let owner = config.owner.clone();
        let repo = config.repo.clone();
        let tok = token.to_owned();
        let blob_results = stream::iter(binary_items)
            .map(|(rel, bytes, local_hash, _expected_sha)| {
                let owner = owner.clone();
                let repo = repo.clone();
                let tok = tok.clone();
                async move {
                    let blob_resp = github_request(
                        client,
                        reqwest::Method::POST,
                        &format!("/repos/{owner}/{repo}/git/blobs"),
                        Some(&tok),
                        Some(serde_json::json!({
                            "content": base64_encode(&bytes),
                            "encoding": "base64",
                        })),
                    )
                    .await?;
                    let blob_sha = blob_resp
                        .get("sha")
                        .and_then(|v| v.as_str())
                        .ok_or("GitHub blob response missing SHA.")?;
                    let blob_sha = validate_git_sha(blob_sha)?.to_owned();
                    Ok::<(String, String, String), String>((rel, local_hash, blob_sha))
                }
            })
            .buffer_unordered(BLOB_CONCURRENCY)
            .collect::<Vec<_>>()
            .await;

        for res in blob_results {
            let (rel, local_hash, blob_sha) = res?;
            tree_entries.push(serde_json::json!({
                "path": rel,
                "mode": "100644",
                "type": "blob",
                "sha": blob_sha,
            }));
            uploaded_entries.push((rel, local_hash, blob_sha));
        }
    }

    for rel in &plan.push_delete {
        tree_entries.push(serde_json::json!({
            "path": rel,
            "mode": "100644",
            "type": "blob",
            "sha": serde_json::Value::Null,
        }));
    }

    // Batch POST /git/trees in chunks of up to 200 entries so 5,000-note pushes never blow payload limits.
    for chunk in tree_entries.chunks(PUSH_TREE_BATCH_SIZE) {
        let tree_resp = github_request(
            client,
            reqwest::Method::POST,
            &format!("/repos/{}/{}/git/trees", config.owner, config.repo),
            Some(token),
            Some(serde_json::json!({
                "base_tree": current_tree_sha,
                "tree": chunk,
            })),
        )
        .await?;
        let next_tree = tree_resp
            .get("sha")
            .and_then(|v| v.as_str())
            .ok_or("GitHub tree response missing SHA.")?;
        current_tree_sha = validate_git_sha(next_tree)?.to_owned();
    }

    let commit_resp = github_request(
        client,
        reqwest::Method::POST,
        &format!("/repos/{}/{}/git/commits", config.owner, config.repo),
        Some(token),
        Some(serde_json::json!({
            "message": message,
            "tree": current_tree_sha,
            "parents": [parent_commit_sha],
        })),
    )
    .await?;
    let new_commit_sha = commit_resp
        .get("sha")
        .and_then(|v| v.as_str())
        .ok_or("GitHub commit response missing SHA.")?;
    let new_commit_sha = validate_git_sha(new_commit_sha)?.to_owned();

    // Update ref with force=false so non-fast-forward updates are rejected safely.
    github_request(
        client,
        reqwest::Method::PATCH,
        &format!(
            "/repos/{}/{}/git/refs/heads/{}",
            config.owner, config.repo, config.branch
        ),
        Some(token),
        Some(serde_json::json!({
            "sha": new_commit_sha,
            "force": false,
        })),
    )
    .await?;

    let pushed = bootstrapped_count + uploaded_entries.len() + plan.push_delete.len();
    for (rel, local_sha256, remote_blob_sha) in uploaded_entries {
        config.base_entries.insert(
            rel,
            BaseEntry {
                local_sha256,
                remote_blob_sha,
            },
        );
    }
    for rel in &plan.push_delete {
        config.base_entries.remove(rel);
    }
    let (synced_iso, _) = now_utc_iso_and_stamp();
    config.last_commit_sha = Some(new_commit_sha.clone());
    config.last_sync_at = Some(synced_iso);
    config.stat_cache = local_scan.stat_cache;

    let cfg_dir = config_dir.to_path_buf();
    let root_str = vault_root.to_string_lossy().into_owned();
    let cfg_snap = config.clone();
    run_blocking_result(move || save_sync_config(&cfg_dir, &root_str, &cfg_snap)).await?;
    Ok((pushed, Some(new_commit_sha)))
}

fn current_vault_root(state: &Shared<'_>) -> Result<String, String> {
    let guard = state.read().unwrap_or_else(|e| e.into_inner());
    guard.vault().map(Vault::root)
}

fn status_for_vault(config_dir: &Path, vault_root: &str) -> Result<GitSyncStatus, String> {
    let config = load_sync_config(config_dir, vault_root)?;
    let has_token = load_token(config_dir, vault_root)?.is_some();
    let Some(cfg) = config else {
        return Ok(GitSyncStatus {
            connected: false,
            owner: None,
            repo: None,
            branch: None,
            has_token,
            last_commit_sha: None,
            last_sync_at: None,
            conflicts: Vec::new(),
            pending_local_changes: 0,
        });
    };
    let local_scan =
        scan_local_vault_cached(Path::new(vault_root), &cfg.stat_cache).unwrap_or_default();
    let mut pending = 0usize;
    for (rel, entry) in &local_scan.files {
        if cfg.base_entries.get(rel).map(|e| &e.local_sha256) != Some(&entry.sha256) {
            pending += 1;
        }
    }
    for rel in cfg.base_entries.keys() {
        if !local_scan.files.contains_key(rel) && !local_scan.skipped_oversized.contains(rel) {
            pending += 1;
        }
    }
    Ok(GitSyncStatus {
        connected: true,
        owner: Some(cfg.owner),
        repo: Some(cfg.repo),
        branch: Some(cfg.branch),
        has_token,
        last_commit_sha: cfg.last_commit_sha,
        last_sync_at: cfg.last_sync_at,
        conflicts: cfg.last_conflicts,
        pending_local_changes: pending,
    })
}

#[tauri::command]
pub async fn git_sync_status(
    window: tauri::WebviewWindow,
    state: Shared<'_>,
    settings: SharedSettings<'_>,
) -> Result<GitSyncStatus, String> {
    require_main_window(&window)?;
    let root = current_vault_root(&state)?;
    let config_dir = settings.config_dir();
    run_blocking_result(move || status_for_vault(&config_dir, &root)).await
}

#[tauri::command]
pub async fn git_sync_connect(
    window: tauri::WebviewWindow,
    state: Shared<'_>,
    settings: SharedSettings<'_>,
    owner: String,
    repo: String,
    branch: String,
    token: Option<String>,
) -> Result<GitSyncStatus, String> {
    require_main_window(&window)?;
    let root = current_vault_root(&state)?;
    let sync_lock = vault_sync_lock(&root);
    let _sync_guard = sync_lock.lock().await;
    let config_dir = settings.config_dir();
    let owner = validate_repo_part(&owner, "owner")?;
    let repo = validate_repo_part(&repo, "repository")?;
    let branch = validate_branch_name(&branch)?;

    let (existing_cfg, stored_token) = {
        let cfg_dir = config_dir.clone();
        let root_c = root.clone();
        run_blocking_result(move || {
            let cfg = load_sync_config(&cfg_dir, &root_c)?;
            let tok = load_token(&cfg_dir, &root_c)?;
            Ok((cfg, tok))
        })
        .await?
    };

    let (effective_token, clear_old_token) = resolve_connect_token(
        existing_cfg.as_ref(),
        &owner,
        &repo,
        token.as_deref(),
        stored_token,
    );

    // Verify repository accessibility over HTTPS against api.github.com before saving.
    let client = build_http_client()?;
    github_request(
        &client,
        reqwest::Method::GET,
        &format!("/repos/{owner}/{repo}"),
        effective_token.as_deref().map(String::as_str),
        None,
    )
    .await?;

    let mut cfg = existing_cfg.unwrap_or_default();
    let repo_changed = cfg.owner != owner || cfg.repo != repo || cfg.branch != branch;
    cfg.owner = owner;
    cfg.repo = repo;
    cfg.branch = branch;
    if repo_changed {
        cfg.last_commit_sha = None;
        cfg.base_entries.clear();
        cfg.last_conflicts.clear();
    }

    run_blocking_result(move || {
        save_sync_config(&config_dir, &root, &cfg)?;
        if let Some(tok) = effective_token.as_deref() {
            store_token(&config_dir, &root, Some(tok.as_str()))?;
        } else if clear_old_token {
            store_token(&config_dir, &root, None)?;
        }
        status_for_vault(&config_dir, &root)
    })
    .await
}

#[tauri::command]
pub async fn git_sync_disconnect(
    window: tauri::WebviewWindow,
    state: Shared<'_>,
    settings: SharedSettings<'_>,
) -> Result<GitSyncStatus, String> {
    require_main_window(&window)?;
    let root = current_vault_root(&state)?;
    let sync_lock = vault_sync_lock(&root);
    let _sync_guard = sync_lock.lock().await;
    let config_dir = settings.config_dir();
    run_blocking_result(move || {
        delete_sync_config(&config_dir, &root)?;
        store_token(&config_dir, &root, None)?;
        status_for_vault(&config_dir, &root)
    })
    .await
}

#[tauri::command]
pub async fn git_sync_pull(
    window: tauri::WebviewWindow,
    state: Shared<'_>,
    settings: SharedSettings<'_>,
) -> Result<GitSyncResult, String> {
    require_main_window(&window)?;
    let root = current_vault_root(&state)?;
    let sync_lock = vault_sync_lock(&root);
    let _sync_guard = sync_lock.lock().await;
    let config_dir = settings.config_dir();
    let (mut cfg, token) = {
        let cfg_dir = config_dir.clone();
        let root_c = root.clone();
        run_blocking_result(move || {
            let cfg = load_sync_config(&cfg_dir, &root_c)?
                .ok_or("Connect a GitHub repository in Vault Sync first.")?;
            let token = load_token(&cfg_dir, &root_c)?;
            Ok((cfg, token))
        })
        .await?
    };
    let client = build_http_client()?;
    let pull = run_pull_with_client(
        &client,
        Path::new(&root),
        &config_dir,
        &mut cfg,
        token.as_deref().map(String::as_str),
        None,
        None,
    )
    .await?;
    let (synced_at, _) = now_utc_iso_and_stamp();
    Ok(GitSyncResult {
        pulled: pull.pulled,
        pushed: 0,
        deleted_local: pull.deleted_local,
        conflicts: pull.conflicts,
        commit_sha: pull.commit_sha,
        synced_at,
        skipped: pull.skipped,
        warnings: pull.warnings,
    })
}

#[tauri::command]
pub async fn git_sync_push(
    window: tauri::WebviewWindow,
    state: Shared<'_>,
    settings: SharedSettings<'_>,
    commit_message: Option<String>,
) -> Result<GitSyncResult, String> {
    require_main_window(&window)?;
    let root = current_vault_root(&state)?;
    let sync_lock = vault_sync_lock(&root);
    let _sync_guard = sync_lock.lock().await;
    let config_dir = settings.config_dir();
    let (mut cfg, token) = {
        let cfg_dir = config_dir.clone();
        let root_c = root.clone();
        run_blocking_result(move || {
            let cfg = load_sync_config(&cfg_dir, &root_c)?
                .ok_or("Connect a GitHub repository in Vault Sync first.")?;
            let token = load_token(&cfg_dir, &root_c)?
                .ok_or("Add a GitHub Personal Access Token before pushing.")?;
            Ok((cfg, token))
        })
        .await?
    };
    let client = build_http_client()?;
    let (pushed, commit_sha) = run_push_with_client(
        &client,
        Path::new(&root),
        &config_dir,
        &mut cfg,
        token.as_str(),
        commit_message,
        None,
    )
    .await?;
    let (synced_at, _) = now_utc_iso_and_stamp();
    Ok(GitSyncResult {
        pulled: 0,
        pushed,
        deleted_local: 0,
        conflicts: cfg.last_conflicts,
        commit_sha,
        synced_at,
        skipped: Vec::new(),
        warnings: Vec::new(),
    })
}

#[tauri::command]
pub async fn git_sync_now(
    window: tauri::WebviewWindow,
    state: Shared<'_>,
    settings: SharedSettings<'_>,
    commit_message: Option<String>,
) -> Result<GitSyncResult, String> {
    require_main_window(&window)?;
    let root = current_vault_root(&state)?;
    let sync_lock = vault_sync_lock(&root);
    let _sync_guard = sync_lock.lock().await;
    let config_dir = settings.config_dir();
    let (mut cfg, token) = {
        let cfg_dir = config_dir.clone();
        let root_c = root.clone();
        run_blocking_result(move || {
            let cfg = load_sync_config(&cfg_dir, &root_c)?
                .ok_or("Connect a GitHub repository in Vault Sync first.")?;
            let token = load_token(&cfg_dir, &root_c)?;
            Ok((cfg, token))
        })
        .await?
    };

    // Single shared HTTPS client, single remote tree fetch, and single local scan across pull+push.
    let client = build_http_client()?;
    let pull = run_pull_with_client(
        &client,
        Path::new(&root),
        &config_dir,
        &mut cfg,
        token.as_deref().map(String::as_str),
        None,
        None,
    )
    .await?;

    let mut commit_sha = pull.commit_sha;
    let mut pushed = 0usize;
    if let Some(tok) = token.as_deref().filter(|t| !t.trim().is_empty()) {
        let (p_count, pushed_sha) = run_push_with_client(
            &client,
            Path::new(&root),
            &config_dir,
            &mut cfg,
            tok.as_str(),
            commit_message,
            Some(PreloadedPushState {
                commit_sha: commit_sha.clone(),
                tree_sha: pull.tree_sha,
                remote_files: pull.remote_files,
                remote_oversized: pull.remote_oversized,
                local_scan: pull.local_scan,
            }),
        )
        .await?;
        pushed = p_count;
        if pushed_sha.is_some() {
            commit_sha = pushed_sha;
        }
    }
    let (synced_at, _) = now_utc_iso_and_stamp();
    Ok(GitSyncResult {
        pulled: pull.pulled,
        pushed,
        deleted_local: pull.deleted_local,
        conflicts: pull.conflicts,
        commit_sha,
        synced_at,
        skipped: pull.skipped,
        warnings: pull.warnings,
    })
}

#[allow(dead_code)]
fn _settings_ref(_: &Settings) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_strict_github_api_host_allowlist_and_https_only() {
        assert!(validate_github_api_url("https://api.github.com/repos/org/notes").is_ok());
        assert!(validate_github_api_url("http://api.github.com/repos/org/notes").is_err());
        assert!(validate_github_api_url("https://api.github.com.evil.example/repos/a/b").is_err());
        assert!(validate_github_api_url("https://github.com/org/notes").is_err());
        assert!(validate_github_api_url("https://127.0.0.1/repos/a/b").is_err());
        assert!(validate_github_api_url("https://user:pass@api.github.com/repos/a/b").is_err());
        assert!(validate_github_api_url("https://api.github.com:8443/repos/a/b").is_err());
        assert!(validate_github_api_url("file:///etc/passwd").is_err());
        assert!(validate_tarball_redirect_url("https://codeload.github.com/org/repo/legacy.tar.gz/abc").is_ok());
        assert!(validate_tarball_redirect_url("https://evil.example/tarball").is_err());
    }

    #[test]
    fn validates_repo_branch_and_git_sha_formats() {
        assert_eq!(validate_repo_part("example-org", "owner").unwrap(), "example-org");
        assert_eq!(validate_branch_name("main").unwrap(), "main");
        assert_eq!(validate_branch_name("sync/mobile-v1").unwrap(), "sync/mobile-v1");
        assert!(validate_repo_part("../etc", "owner").is_err());
        assert!(validate_repo_part("org/repo", "owner").is_err());
        assert!(validate_branch_name("main..dev").is_err());
        assert!(validate_branch_name("/leading").is_err());
        assert!(validate_branch_name("branch?token=1").is_err());

        let valid_sha = "0123456789abcdef0123456789abcdef01234567";
        assert_eq!(validate_git_sha(valid_sha).unwrap(), valid_sha);
        assert!(validate_git_sha("../../orgs/x").is_err());
        assert!(validate_git_sha("0123456789ABCDEF0123456789abcdef01234567").is_err());
        assert!(validate_git_sha("short").is_err());
    }

    #[test]
    fn enforces_strict_vault_path_confinement_and_nfc_normalization() {
        assert_eq!(
            validate_sync_relative_path("Periodic/Daily/2026-12-20.md").unwrap(),
            "Periodic/Daily/2026-12-20.md"
        );
        // NFD "Cafe\u{301}.md" normalizes to NFC "Caf\u{e9}.md"
        assert_eq!(
            validate_sync_relative_path("Notes/Cafe\u{301}.md").unwrap(),
            "Notes/Caf\u{e9}.md"
        );
        assert!(validate_sync_relative_path("").is_err());
        assert!(validate_sync_relative_path("/etc/passwd").is_err());
        assert!(validate_sync_relative_path("../escape.md").is_err());
        assert!(validate_sync_relative_path("Notes/../../escape.md").is_err());
        assert!(validate_sync_relative_path("Notes\\win.md").is_err());
        assert!(validate_sync_relative_path("Notes/nul\0.md").is_err());
        assert!(validate_sync_relative_path(".git/config").is_err());
        assert!(validate_sync_relative_path(".obsidian/app.json").is_err());
        assert!(validate_sync_relative_path("Notes/.hidden.md").is_err());
        assert!(validate_sync_relative_path("C:drive.md").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlinks_inside_vault_root_and_temp_file_symlink_trap() {
        use std::os::unix::fs::symlink;
        let tmp = tempfile::tempdir().unwrap();
        let vault = tmp.path().join("vault");
        let outside = tmp.path().join("outside.txt");
        fs::create_dir_all(&vault).unwrap();
        fs::write(&outside, "untouched-secret").unwrap();
        symlink(&outside, vault.join("link.md")).unwrap();
        // Legacy deterministic temp-file symlink trap:
        symlink(&outside, vault.join("Note.epizen-sync.tmp")).unwrap();

        assert!(resolve_confined_path(&vault, "link.md").is_err());
        assert!(resolve_confined_path(&vault, "safe/note.md").is_ok());

        // Writing Note.md must use hidden unique temp file and NEVER follow Note.epizen-sync.tmp!
        write_confined_file(&vault, "Note.md", b"synced note content").unwrap();
        assert_eq!(fs::read_to_string(&outside).unwrap(), "untouched-secret");
        assert_eq!(
            fs::read_to_string(vault.join("Note.md")).unwrap(),
            "synced note content"
        );
    }

    #[test]
    fn names_conflict_copies_and_temp_files_within_name_max_and_hidden() {
        assert_eq!(
            conflict_copy_path("Journal/Today.md", "2026-12-20-1430"),
            "Journal/Today (conflict 2026-12-20-1430).md"
        );
        assert_eq!(
            conflict_copy_path("Note.md", "2026-12-20-1430"),
            "Note (conflict 2026-12-20-1430).md"
        );
        assert_eq!(
            conflict_copy_path("Scratch", "2026-12-20-1430"),
            "Scratch (conflict 2026-12-20-1430)"
        );

        // Long 240-byte filename must stay <= 255 UTF-8 bytes
        let long_name = format!("{}.md", "é".repeat(120));
        let conflict = conflict_copy_path(&long_name, "2026-12-20-1430");
        assert!(conflict.len() <= MAX_FILENAME_BYTES);
        let temp_name = hidden_sync_temp_name(&long_name, 12345, 7);
        assert!(temp_name.starts_with('.'));
        assert!(temp_name.len() <= MAX_FILENAME_BYTES);

        let tmp = tempfile::tempdir().unwrap();
        let first = unique_conflict_path(tmp.path(), "Note.md", "2026-12-20-1430").unwrap();
        assert_eq!(first, "Note (conflict 2026-12-20-1430).md");
        fs::write(tmp.path().join(&first), "first copy").unwrap();
        let second = unique_conflict_path(tmp.path(), "Note.md", "2026-12-20-1430").unwrap();
        assert_eq!(second, "Note (conflict 2026-12-20-1430-2).md");
    }

    #[test]
    fn rejects_truncated_remote_tree_and_oversized_decoded_blob() {
        let truncated_json = serde_json::json!({
            "truncated": true,
            "tree": [
                {
                    "path": "Note.md",
                    "type": "blob",
                    "sha": "0123456789abcdef0123456789abcdef01234567",
                    "size": 10
                }
            ]
        });
        assert!(parse_remote_tree_response(truncated_json).is_err());

        // Oversized decoded blob (> 5 MiB) must be rejected even if size was omitted from tree.
        let oversized = vec![b'A'; MAX_SYNC_FILE_BYTES + 16];
        let blob_json = serde_json::json!({
            "encoding": "base64",
            "content": base64_encode(&oversized),
        });
        assert!(decode_git_blob_json(blob_json).is_err());
    }

    #[test]
    fn computes_exact_git_blob_sha1_matching_git_hash_object() {
        // Known git hash-object vectors:
        // printf "" | git hash-object --stdin => e69de29bb2d1d6434b8b29ae775ad8c2e48c5391
        assert_eq!(
            git_blob_sha1(b""),
            "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391"
        );
        // printf "hello world\n" | git hash-object --stdin => 3b18e512dba79e4c8300dd08aeb37f8e728b8dad
        assert_eq!(
            git_blob_sha1(b"hello world\n"),
            "3b18e512dba79e4c8300dd08aeb37f8e728b8dad"
        );
    }

    #[test]
    fn plans_three_way_merge_without_overwriting_local_prose_or_deleting_oversized_files() {
        let mut local = BTreeMap::new();
        let mut remote = BTreeMap::new();
        let mut base = BTreeMap::new();

        remote.insert("RemoteNew.md".into(), "r1".into());
        local.insert("LocalNew.md".into(), "l2".into());
        local.insert("RemoteEdit.md".into(), "h3".into());
        remote.insert("RemoteEdit.md".into(), "r3-new".into());
        base.insert(
            "RemoteEdit.md".into(),
            BaseEntry {
                local_sha256: "h3".into(),
                remote_blob_sha: "r3-old".into(),
            },
        );
        local.insert("LocalEdit.md".into(), "h4-new".into());
        remote.insert("LocalEdit.md".into(), "r4".into());
        base.insert(
            "LocalEdit.md".into(),
            BaseEntry {
                local_sha256: "h4-old".into(),
                remote_blob_sha: "r4".into(),
            },
        );
        local.insert("BothEdit.md".into(), "h5-local".into());
        remote.insert("BothEdit.md".into(), "r5-remote".into());
        base.insert(
            "BothEdit.md".into(),
            BaseEntry {
                local_sha256: "h5-base".into(),
                remote_blob_sha: "r5-base".into(),
            },
        );
        local.insert("KeepMyProse.md".into(), "h6-edited".into());
        base.insert(
            "KeepMyProse.md".into(),
            BaseEntry {
                local_sha256: "h6-base".into(),
                remote_blob_sha: "r6-base".into(),
            },
        );
        local.insert("CleanDelete.md".into(), "h7-same".into());
        base.insert(
            "CleanDelete.md".into(),
            BaseEntry {
                local_sha256: "h7-same".into(),
                remote_blob_sha: "r7-base".into(),
            },
        );
        // Oversized synced file (>5 MB locally -> absent from `local`, present in `skipped_oversized`)
        remote.insert("Media/Huge.png".into(), "r8-old".into());
        base.insert(
            "Media/Huge.png".into(),
            BaseEntry {
                local_sha256: "h8-old".into(),
                remote_blob_sha: "r8-old".into(),
            },
        );
        let mut skipped = BTreeSet::new();
        skipped.insert("Media/Huge.png".to_owned());

        let plan = plan_sync_merge_with_skips(&local, &remote, &base, &skipped);
        assert_eq!(plan.pull_download, vec!["RemoteEdit.md", "RemoteNew.md"]);
        assert_eq!(plan.pull_conflict, vec!["BothEdit.md"]);
        assert_eq!(plan.pull_delete, vec!["CleanDelete.md"]);
        assert_eq!(
            plan.push_upload,
            vec!["KeepMyProse.md", "LocalEdit.md", "LocalNew.md"]
        );
        // Oversized file MUST NEVER be scheduled for push_delete!
        assert!(plan.push_delete.is_empty());
    }

    #[test]
    fn protects_case_collisions_and_resolves_conflict_without_deadlock() {
        let mut remote = BTreeMap::new();
        remote.insert("Note.md".into(), "1111111111111111111111111111111111111111".into());
        remote.insert("note.md".into(), "2222222222222222222222222222222222222222".into());
        let local = BTreeMap::new();
        let (secondary, protected) = detect_case_collisions(&remote, &local);
        assert_eq!(secondary.len(), 1);
        assert!(secondary.contains("note.md"));
        assert!(protected.contains("Note.md"));
        assert!(protected.contains("note.md"));

        // Conflict base advancement prevents push deadlock and repeated conflict copies:
        let mut base = BTreeMap::new();
        base.insert(
            "BothEdit.md".into(),
            BaseEntry {
                local_sha256: "h-base".into(),
                remote_blob_sha: "r-base".into(),
            },
        );
        let mut loc = BTreeMap::new();
        loc.insert("BothEdit.md".into(), "h-local".into());
        loc.insert("CleanNew.md".into(), "h-clean".into());
        let mut rem = BTreeMap::new();
        rem.insert("BothEdit.md".into(), "r-remote".into());

        let first = plan_sync_merge(&loc, &rem, &base);
        assert_eq!(first.pull_conflict, vec!["BothEdit.md"]);
        record_conflict_base_advance(&mut base, "BothEdit.md", "r-remote");

        // Second plan immediately after pull_conflict must NOT deadlock run_push or duplicate conflict!
        let second = plan_sync_merge(&loc, &rem, &base);
        assert!(second.pull_conflict.is_empty());
        assert!(second.pull_download.is_empty());
        assert_eq!(second.push_upload, vec!["BothEdit.md", "CleanNew.md"]);
    }

    #[test]
    fn refuses_pat_carryover_when_owner_or_repo_changes() {
        let existing = VaultSyncConfig {
            owner: "alice".into(),
            repo: "private-vault".into(),
            branch: "main".into(),
            ..Default::default()
        };
        let stored = Some(Zeroizing::new("github_pat_example_test_value_12345".into()));

        // Same owner/repo with blank token keeps stored token
        let (tok, clear) = resolve_connect_token(Some(&existing), "alice", "private-vault", None, stored.clone());
        assert_eq!(tok.as_deref().map(String::as_str), Some("github_pat_example_test_value_12345"));
        assert!(!clear);

        // Different repo with blank token refuses carryover and marks old token for clearing
        let (tok2, clear2) = resolve_connect_token(Some(&existing), "bob", "other-vault", None, stored);
        assert!(tok2.is_none());
        assert!(clear2);
    }

    #[test]
    fn stores_tokens_strictly_outside_the_vault_with_0700_and_0600_perms() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = tmp.path().join("vault");
        let config = tmp.path().join("app-config");
        fs::create_dir_all(&vault).unwrap();
        fs::create_dir_all(&config).unwrap();

        let secret = "github_pat_example_test_value_12345";
        store_token(&config, &vault.to_string_lossy(), Some(secret)).unwrap();
        assert_eq!(
            load_token(&config, &vault.to_string_lossy())
                .unwrap()
                .as_deref()
                .map(String::as_str),
            Some(secret)
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let sync_dir = config.join("git-sync");
            let dir_mode = fs::metadata(&sync_dir).unwrap().permissions().mode() & 0o777;
            assert_eq!(dir_mode, 0o700);
            let token_file = sync_dir.join(format!("token-{}.secret", vault_key(&vault.to_string_lossy())));
            let file_mode = fs::metadata(&token_file).unwrap().permissions().mode() & 0o777;
            assert_eq!(file_mode, 0o600);
        }
        assert_eq!(fs::read_dir(&vault).unwrap().count(), 0);

        let bad_config = vault.join("nested-config");
        fs::create_dir_all(&bad_config).unwrap();
        assert!(store_token(&bad_config, &vault.to_string_lossy(), Some(secret)).is_err());

        store_token(&config, &vault.to_string_lossy(), None).unwrap();
        assert!(load_token(&config, &vault.to_string_lossy()).unwrap().is_none());
    }

    #[test]
    fn cas_pull_preserves_mid_sync_local_edits_and_delete_uses_trash() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = tmp.path().join("vault");
        fs::create_dir_all(&vault).unwrap();
        let note = vault.join("Daily.md");
        fs::write(&note, "version-1").unwrap();
        let pre_hash = sha256_hex(b"version-1");

        // Simulate user editing Daily.md while remote blob is downloading:
        fs::write(&note, "version-1 + local mid-sync edit").unwrap();
        let conflict_copy = apply_pulled_file_cas(
            &vault,
            "Daily.md",
            Some("Daily.md"),
            Some(&pre_hash),
            b"remote-version-2",
            "2026-12-21-1000",
        )
        .unwrap();
        assert!(conflict_copy.is_some());
        assert_eq!(
            fs::read_to_string(&note).unwrap(),
            "version-1 + local mid-sync edit"
        );
        assert_eq!(
            fs::read_to_string(vault.join(conflict_copy.unwrap())).unwrap(),
            "remote-version-2"
        );

        // Remote delete moves unchanged file to .trash instead of permanent deletion
        let clean = vault.join("Old.md");
        fs::write(&clean, "to-trash").unwrap();
        let clean_hash = sha256_hex(b"to-trash");
        assert!(trash_synced_file_cas(&vault, "Old.md", Some("Old.md"), &clean_hash).unwrap());
        assert!(!clean.exists());
        assert!(vault.join(".trash").is_dir());
    }

    #[test]
    fn expected_absent_pull_preserves_local_file_appeared_after_scan() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().to_path_buf();

        // Markdown note created locally after pre-pull scan (pre_pull_sha256 == None):
        let daily_dir = vault.join("Daily");
        fs::create_dir_all(&daily_dir).unwrap();
        let local_daily = daily_dir.join("2026-12-25.md");
        fs::write(&local_daily, "# Local auto daily\n").unwrap();

        let conflict = apply_pulled_file_cas(
            &vault,
            "Daily/2026-12-25.md",
            None,
            None,
            b"# Remote daily\n",
            "2026-12-25-0900",
        )
        .unwrap();
        let copy_rel = conflict.expect("local file created after scan must yield conflict copy");
        assert_eq!(fs::read_to_string(&local_daily).unwrap(), "# Local auto daily\n");
        assert_eq!(fs::read_to_string(vault.join(&copy_rel)).unwrap(), "# Remote daily\n");

        // Non-Markdown binary file created locally after scan also never gets overwritten:
        let asset = vault.join("cover.png");
        fs::write(&asset, b"local-png-bytes").unwrap();
        let asset_conflict = apply_pulled_file_cas(
            &vault,
            "cover.png",
            None,
            None,
            b"remote-png-bytes",
            "2026-12-25-0900",
        )
        .unwrap();
        let asset_copy = asset_conflict.expect("non-md expected-absent collision must yield conflict");
        assert_eq!(fs::read(&asset).unwrap(), b"local-png-bytes");
        assert_eq!(fs::read(vault.join(&asset_copy)).unwrap(), b"remote-png-bytes");

        // Genuine absent pull succeeds cleanly with no conflict copy:
        let clean = apply_pulled_file_cas(
            &vault,
            "Daily/2026-12-26.md",
            None,
            None,
            b"# Fresh remote note\n",
            "2026-12-25-0900",
        )
        .unwrap();
        assert!(clean.is_none());
        assert_eq!(fs::read_to_string(daily_dir.join("2026-12-26.md")).unwrap(), "# Fresh remote note\n");
    }

    #[test]
    fn vanished_expected_file_is_treated_as_conflict_instead_of_silently_recreating() {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().to_path_buf();
        let note = vault.join("Gone.md");
        fs::write(&note, "before-delete").unwrap();
        let pre_hash = sha256_hex(b"before-delete");
        // Simulate local delete/move before pull apply runs:
        fs::remove_file(&note).unwrap();

        let conflict = apply_pulled_file_cas(
            &vault,
            "Gone.md",
            Some("Gone.md"),
            Some(&pre_hash),
            b"remote-update",
            "2026-12-25-0915",
        )
        .unwrap();
        let copy_rel = conflict.expect("vanished expected file must become conflict copy");
        assert!(!note.exists(), "deleted original path must not be silently recreated");
        assert_eq!(fs::read_to_string(vault.join(&copy_rel)).unwrap(), "remote-update");
    }

    #[test]
    fn concurrent_create_note_and_expected_absent_pull_never_lose_either_copy() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_path_buf();
        let vault_handle = Arc::new(Vault::open(&root).unwrap());
        let barrier = Arc::new(std::sync::Barrier::new(2));

        let v1 = Arc::clone(&vault_handle);
        let b1 = Arc::clone(&barrier);
        let t_local = std::thread::spawn(move || {
            b1.wait();
            v1.create_note("Race.md", "local-body")
        });

        let r2 = root.clone();
        let b2 = Arc::clone(&barrier);
        let t_pull = std::thread::spawn(move || {
            b2.wait();
            apply_pulled_file_cas(&r2, "Race.md", None, None, b"remote-body", "2026-12-25-0930")
        });

        let local_res = t_local.join().unwrap();
        let pull_res = t_pull.join().unwrap().unwrap();
        let primary = fs::read_to_string(root.join("Race.md")).unwrap();

        match (local_res, pull_res) {
            (Ok(()), Some(copy_rel)) => {
                assert_eq!(primary, "local-body");
                assert_eq!(fs::read_to_string(root.join(copy_rel)).unwrap(), "remote-body");
            }
            (Err(err), None) => {
                assert!(err.is_exists(), "losing creator must get typed Exists, got {err}");
                assert_eq!(primary, "remote-body");
            }
            other => panic!("unexpected race outcome: {other:?}"),
        }
    }

    #[test]
    fn roundtrips_base64_including_multiline_github_blobs() {
        for sample in [
            b"".as_slice(),
            b"a",
            b"ab",
            b"abc",
            b"# Heading\n\n- [x] Synced \xf0\x9f\x8c\xbf\n",
        ] {
            let enc = base64_encode(sample);
            let dec = base64_decode(&enc).unwrap();
            assert_eq!(dec, sample);
        }
        let multiline = "SGVsbG8g\nV29ybGQh\n";
        assert_eq!(base64_decode(multiline).unwrap(), b"Hello World!");
    }

    #[test]
    fn scans_local_vault_with_stat_cache_and_reports_excluded_extensions_and_agents_root() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = tmp.path().join("vault");
        fs::create_dir_all(vault.join("Notes")).unwrap();
        fs::write(vault.join("Notes/Hello.md"), "# Hello\n").unwrap();
        fs::write(vault.join("Notes/Report.pdf"), b"%PDF-1.7").unwrap();
        fs::write(vault.join(".hidden.md"), "ignored").unwrap();

        let first = scan_local_vault_cached(&vault, &BTreeMap::new()).unwrap();
        assert!(first.files.contains_key("Notes/Hello.md"));
        assert_eq!(first.skipped_excluded, vec!["Notes/Report.pdf".to_owned()]);
        assert!(!first.files.contains_key(".hidden.md"));

        // Second scan reuses stat_cache cleanly
        let second = scan_local_vault_cached(&vault, &first.stat_cache).unwrap();
        assert_eq!(second.files["Notes/Hello.md"].sha256, first.files["Notes/Hello.md"].sha256);
        assert_eq!(
            second.files["Notes/Hello.md"].git_blob_sha1,
            git_blob_sha1(b"# Hello\n")
        );

        assert!(is_agents_md_root("AGENTS.md"));
        assert!(is_agents_md_root("agents.md"));
        assert!(!is_agents_md_root("Docs/AGENTS.md"));
    }

    #[test]
    fn extracts_only_regular_confined_files_from_tarball_and_skips_symlinks_and_traversal() {
        use flate2::Compression;
        use flate2::write::GzEncoder;

        fn push_tar_entry(tar: &mut Vec<u8>, name: &str, typeflag: u8, data: &[u8]) {
            let mut header = [0u8; 512];
            header[..name.len()].copy_from_slice(name.as_bytes());
            let size_oct = format!("{:011o}\0", data.len());
            header[124..136].copy_from_slice(size_oct.as_bytes());
            header[156] = typeflag;
            tar.extend_from_slice(&header);
            tar.extend_from_slice(data);
            let pad = (512 - (data.len() % 512)) % 512;
            tar.extend(std::iter::repeat_n(0u8, pad));
        }

        let mut tar_raw = Vec::new();
        push_tar_entry(&mut tar_raw, "org-repo-abc123/Notes/Safe.md", b'0', b"# Safe");
        push_tar_entry(&mut tar_raw, "org-repo-abc123/Notes/Symlink.md", b'2', b"");
        push_tar_entry(&mut tar_raw, "org-repo-abc123/../Escape.md", b'0', b"evil");
        tar_raw.extend(std::iter::repeat_n(0u8, 1024));

        let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(&tar_raw).unwrap();
        let gz = encoder.finish().unwrap();

        let mut wanted = BTreeSet::new();
        wanted.insert("Notes/Safe.md".to_owned());
        wanted.insert("Notes/Symlink.md".to_owned());
        let extracted = extract_tar_gz_wanted(&gz, &wanted).unwrap();
        assert_eq!(extracted.len(), 1);
        assert_eq!(extracted["Notes/Safe.md"], b"# Safe");
    }
}
