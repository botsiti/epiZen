//! Pure-Rust GitHub Git sync over HTTPS (`api.github.com` allowlist only).
//! Uses `reqwest` + `rustls` + `sha2` with zero native `libgit2` / OpenSSL dependencies so it
//! cross-compiles cleanly to macOS, iOS, and Android.
//!
//! Safety invariants:
//! 1. Network requests are strictly confined to `https://api.github.com` (no arbitrary URLs).
//! 2. Vault file paths are strictly confined inside the active vault (no `..`, leading `/`, `\`,
//!    NUL, symlinks, or dot-prefixed segments like `.git` or `.obsidian`).
//! 3. Concurrent edits NEVER silently overwrite user prose: divergent files are preserved as
//!    `Note (conflict YYYY-MM-DD-HHmm).md`.
//! 4. Personal access tokens and sync metadata are stored strictly outside the vault directory.

use crate::{Settings, Shared, SharedSettings, Vault, run_blocking_result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const GITHUB_API_HOST: &str = "api.github.com";
const GITHUB_API_BASE: &str = "https://api.github.com";
const MAX_SYNC_FILE_BYTES: usize = 5 * 1024 * 1024;
const MAX_REL_PATH_BYTES: usize = 512;
const USER_AGENT: &str = "Epizen-Sync/1.0";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BaseEntry {
    pub local_sha256: String,
    pub remote_blob_sha: String,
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
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct MergePlan {
    pub pull_download: Vec<String>,
    pub pull_conflict: Vec<String>,
    pub pull_delete: Vec<String>,
    pub push_upload: Vec<String>,
    pub push_delete: Vec<String>,
}

/// Strictly validates that a URL targets `https://api.github.com` with no credentials or custom port.
pub fn validate_github_api_url(raw: &str) -> Result<reqwest::Url, String> {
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
        Some(host) if host.eq_ignore_ascii_case(GITHUB_API_HOST) => Ok(parsed),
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

/// Validates a vault-relative path for Git sync.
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
    // Reject Windows-style drive prefixes like C:foo.md
    if rel.as_bytes().get(1) == Some(&b':') && rel.as_bytes()[0].is_ascii_alphabetic() {
        return Err(format!("Path '{rel}' must be relative to the vault."));
    }
    let mut clean_segments = Vec::new();
    for segment in rel.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." || segment.starts_with('.') {
            return Err(format!("Path '{rel}' contains a disallowed segment."));
        }
        clean_segments.push(segment);
    }
    let candidate = Path::new(rel);
    if candidate.is_absolute()
        || candidate
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err(format!("Path '{rel}' is not strictly vault-relative."));
    }
    Ok(clean_segments.join("/"))
}

/// Formats a conflict-safe copy name: `Folder/Note.md` -> `Folder/Note (conflict 2026-12-20-1430).md`.
pub fn conflict_copy_path(rel: &str, timestamp: &str) -> String {
    let (dir, filename) = match rel.rsplit_once('/') {
        Some((d, f)) => (Some(d), f),
        None => (None, rel),
    };
    let stamped = match filename.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() && !ext.is_empty() => {
            format!("{stem} (conflict {timestamp}).{ext}")
        }
        _ => format!("{filename} (conflict {timestamp})"),
    };
    match dir {
        Some(d) => format!("{d}/{stamped}"),
        None => stamped,
    }
}

pub fn unique_conflict_path(vault_root: &Path, rel: &str, timestamp: &str) -> String {
    let base = conflict_copy_path(rel, timestamp);
    if !vault_root.join(&base).exists() {
        return base;
    }
    for n in 2..=999 {
        let candidate = conflict_copy_path(rel, &format!("{timestamp}-{n}"));
        if !vault_root.join(&candidate).exists() {
            return candidate;
        }
    }
    base
}

/// Pure 3-way merge planner comparing local hashes, remote Git blob SHAs, and last synced base.
pub fn plan_sync_merge(
    local_hashes: &BTreeMap<String, String>,
    remote_shas: &BTreeMap<String, String>,
    base_entries: &BTreeMap<String, BaseEntry>,
) -> MergePlan {
    let mut plan = MergePlan::default();
    let mut all_paths = BTreeSet::new();
    all_paths.extend(local_hashes.keys().cloned());
    all_paths.extend(remote_shas.keys().cloned());
    all_paths.extend(base_entries.keys().cloned());

    for path in all_paths {
        let local = local_hashes.get(&path);
        let remote = remote_shas.get(&path);
        let base = base_entries.get(&path);

        match (local, remote, base) {
            // New on remote only -> pull
            (None, Some(_), None) => plan.pull_download.push(path),
            // New locally only -> push
            (Some(_), None, None) => plan.push_upload.push(path),
            // New on BOTH sides with no shared base -> conflict-safe download (identical check done after download)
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
                    // Local was untouched since base -> safe to mirror remote deletion
                    plan.pull_delete.push(path);
                } else {
                    // User edited local prose! Never delete -> re-upload to preserve user edits.
                    plan.push_upload.push(path);
                }
            }
            // Deleted locally, still present on remote
            (None, Some(r_sha), Some(b)) => {
                if r_sha == &b.remote_blob_sha {
                    // Remote was untouched -> propagate local deletion on push
                    plan.push_delete.push(path);
                } else {
                    // Remote changed while local deleted -> bring remote version back safely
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

fn scan_local_vault(vault_root: &Path) -> Result<BTreeMap<String, String>, String> {
    let canon_root = fs::canonicalize(vault_root)
        .map_err(|err| format!("Couldn’t access vault folder: {err}"))?;
    let mut files = BTreeMap::new();
    scan_dir_recursive(&canon_root, &canon_root, &mut files)?;
    Ok(files)
}

fn scan_dir_recursive(
    root: &Path,
    dir: &Path,
    out: &mut BTreeMap<String, String>,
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
            scan_dir_recursive(root, &path, out)?;
        } else if meta.is_file() {
            if meta.len() as usize > MAX_SYNC_FILE_BYTES {
                continue;
            }
            let Ok(rel_path) = path.strip_prefix(root) else {
                continue;
            };
            let rel = rel_path
                .components()
                .filter_map(|c| match c {
                    Component::Normal(s) => s.to_str(),
                    _ => None,
                })
                .collect::<Vec<_>>()
                .join("/");
            if !is_syncable_file(&rel) || validate_sync_relative_path(&rel).is_err() {
                continue;
            }
            if let Ok(bytes) = fs::read(&path) {
                out.insert(rel, sha256_hex(&bytes));
            }
        }
    }
    Ok(())
}

fn write_confined_file(vault_root: &Path, rel: &str, bytes: &[u8]) -> Result<(), String> {
    let target = resolve_confined_path(vault_root, rel)?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|err| format!("Couldn’t create folder: {err}"))?;
    }
    let tmp = target.with_extension("epizen-sync.tmp");
    fs::write(&tmp, bytes).map_err(|err| format!("Couldn’t write synced file: {err}"))?;
    fs::rename(&tmp, &target).map_err(|err| {
        let _ = fs::remove_file(&tmp);
        format!("Couldn’t replace synced file: {err}")
    })
}

fn ensure_outside_vault(config_dir: &Path, vault_root: &str) -> Result<(), String> {
    let vault_canon = fs::canonicalize(vault_root).unwrap_or_else(|_| PathBuf::from(vault_root));
    let config_canon = fs::canonicalize(config_dir).unwrap_or_else(|_| config_dir.to_path_buf());
    if config_canon.starts_with(&vault_canon) {
        return Err("Sync state and credentials must stay outside the vault folder.".into());
    }
    Ok(())
}

fn vault_key(vault_root: &str) -> String {
    sha256_hex(vault_root.as_bytes())[..24].to_owned()
}

fn sync_state_path(config_dir: &Path, vault_root: &str) -> Result<PathBuf, String> {
    ensure_outside_vault(config_dir, vault_root)?;
    let dir = config_dir.join("git-sync");
    fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    Ok(dir.join(format!("{}.json", vault_key(vault_root))))
}

fn load_sync_config(config_dir: &Path, vault_root: &str) -> Result<Option<VaultSyncConfig>, String> {
    let path = sync_state_path(config_dir, vault_root)?;
    match fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|err| format!("Couldn’t read Git sync state: {err}")),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(err.to_string()),
    }
}

fn save_sync_config(
    config_dir: &Path,
    vault_root: &str,
    config: &VaultSyncConfig,
) -> Result<(), String> {
    let path = sync_state_path(config_dir, vault_root)?;
    let data = serde_json::to_vec_pretty(config).map_err(|err| err.to_string())?;
    fs::write(&path, data).map_err(|err| err.to_string())
}

fn delete_sync_config(config_dir: &Path, vault_root: &str) -> Result<(), String> {
    let path = sync_state_path(config_dir, vault_root)?;
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(err.to_string()),
    }
}

/// Stores the GitHub PAT strictly outside the vault (macOS Keychain on macOS, 0600 file in app config dir on mobile/other).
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
    #[cfg(any(test, feature = "e2e", not(target_os = "macos")))]
    {
        let dir = config_dir.join("git-sync");
        fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
        let file = dir.join("tokens.json");
        let mut map: BTreeMap<String, String> = fs::read(&file)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        match token {
            Some(val) if !val.trim().is_empty() => {
                map.insert(account, val.trim().to_owned());
            }
            _ => {
                map.remove(&account);
            }
        }
        let bytes = serde_json::to_vec_pretty(&map).map_err(|err| err.to_string())?;
        fs::write(&file, bytes).map_err(|err| err.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&file, fs::Permissions::from_mode(0o600));
        }
        Ok(())
    }
}

pub fn load_token(config_dir: &Path, vault_root: &str) -> Result<Option<String>, String> {
    ensure_outside_vault(config_dir, vault_root)?;
    let account = vault_key(vault_root);
    #[cfg(all(not(any(test, feature = "e2e")), target_os = "macos"))]
    {
        return match security_framework::passwords::get_generic_password(
            "dev.epizen.desktop.gitsync",
            &account,
        ) {
            Ok(bytes) => String::from_utf8(bytes)
                .map(Some)
                .map_err(|_| "Stored GitHub token is unreadable. Re-enter it.".to_owned()),
            Err(err) if err.code() == -25300 => Ok(None),
            Err(_) => Err("Couldn’t read the GitHub token from macOS Keychain.".into()),
        };
    }
    #[cfg(any(test, feature = "e2e", not(target_os = "macos")))]
    {
        let file = config_dir.join("git-sync").join("tokens.json");
        let map: BTreeMap<String, String> = match fs::read(&file) {
            Ok(bytes) => serde_json::from_slice(&bytes).unwrap_or_default(),
            Err(_) => return Ok(None),
        };
        Ok(map.get(&account).cloned())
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
        .timeout(Duration::from_secs(25))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(USER_AGENT)
        .build()
        .map_err(|err| format!("Couldn’t initialize HTTPS client: {err}"))
}

async fn github_request(
    client: &reqwest::Client,
    method: reqwest::Method,
    path: &str,
    token: Option<&str>,
    body: Option<serde_json::Value>,
) -> Result<serde_json::Value, String> {
    let url = validate_github_api_url(&format!("{GITHUB_API_BASE}{path}"))?;
    let mut req = client
        .request(method, url)
        .header("Accept", "application/vnd.github+json")
        .header("X-GitHub-Api-Version", "2022-11-28");
    if let Some(tok) = token.filter(|t| !t.trim().is_empty()) {
        req = req.header("Authorization", format!("Bearer {}", tok.trim()));
    }
    if let Some(payload) = body {
        let bytes = serde_json::to_vec(&payload).map_err(|err| err.to_string())?;
        req = req
            .header("Content-Type", "application/json")
            .body(bytes);
    }
    let resp = req
        .send()
        .await
        .map_err(|err| format!("GitHub request failed: {err}"))?;
    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|err| format!("Couldn’t read GitHub response: {err}"))?;
    if !status.is_success() {
        let msg = serde_json::from_str::<serde_json::Value>(&text)
            .ok()
            .and_then(|v| v.get("message").and_then(|m| m.as_str()).map(str::to_owned))
            .unwrap_or_else(|| format!("HTTP {}", status.as_u16()));
        return Err(format!("GitHub API error ({}): {msg}", status.as_u16()));
    }
    serde_json::from_str(&text).map_err(|err| format!("Unexpected GitHub JSON: {err}"))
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

async fn fetch_remote_head_and_tree(
    client: &reqwest::Client,
    config: &VaultSyncConfig,
    token: Option<&str>,
) -> Result<(String, String, BTreeMap<String, String>), String> {
    let ref_val = github_request(
        client,
        reqwest::Method::GET,
        &format!("/repos/{}/{}/git/ref/heads/{}", config.owner, config.repo, config.branch),
        token,
        None,
    )
    .await?;
    let git_ref: GitRefResponse = serde_json::from_value(ref_val).map_err(|e| e.to_string())?;
    let commit_sha = git_ref.object.sha;

    let commit_val = github_request(
        client,
        reqwest::Method::GET,
        &format!("/repos/{}/{}/git/commits/{commit_sha}", config.owner, config.repo),
        token,
        None,
    )
    .await?;
    let commit: GitCommitResponse = serde_json::from_value(commit_val).map_err(|e| e.to_string())?;
    let tree_sha = commit.tree.sha;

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
    let tree: GitTreeResponse = serde_json::from_value(tree_val).map_err(|e| e.to_string())?;

    let mut remote_files = BTreeMap::new();
    for item in tree.tree {
        if item.kind != "blob" {
            continue;
        }
        if item.size.is_some_and(|s| s > MAX_SYNC_FILE_BYTES) {
            continue;
        }
        if !is_syncable_file(&item.path) {
            continue;
        }
        if let Ok(clean) = validate_sync_relative_path(&item.path) {
            remote_files.insert(clean, item.sha);
        }
    }
    Ok((commit_sha, tree_sha, remote_files))
}

async fn fetch_blob_bytes(
    client: &reqwest::Client,
    config: &VaultSyncConfig,
    token: Option<&str>,
    blob_sha: &str,
) -> Result<Vec<u8>, String> {
    let val = github_request(
        client,
        reqwest::Method::GET,
        &format!("/repos/{}/{}/git/blobs/{blob_sha}", config.owner, config.repo),
        token,
        None,
    )
    .await?;
    let blob: GitBlobResponse = serde_json::from_value(val).map_err(|e| e.to_string())?;
    if blob.encoding != "base64" {
        return Err(format!("Unsupported blob encoding '{}'.", blob.encoding));
    }
    base64_decode(&blob.content)
}

async fn run_pull(
    vault_root: &Path,
    config_dir: &Path,
    config: &mut VaultSyncConfig,
    token: Option<&str>,
) -> Result<(usize, usize, Vec<String>, String, String), String> {
    let client = build_http_client()?;
    let (commit_sha, tree_sha, remote_files) =
        fetch_remote_head_and_tree(&client, config, token).await?;
    let local_files = scan_local_vault(vault_root)?;
    let plan = plan_sync_merge(&local_files, &remote_files, &config.base_entries);
    let (synced_iso, conflict_stamp) = now_utc_iso_and_stamp();

    let mut pulled = 0usize;
    let mut deleted_local = 0usize;
    let mut conflicts = Vec::new();

    for rel in &plan.pull_download {
        let Some(blob_sha) = remote_files.get(rel) else {
            continue;
        };
        let bytes = fetch_blob_bytes(&client, config, token, blob_sha).await?;
        write_confined_file(vault_root, rel, &bytes)?;
        config.base_entries.insert(
            rel.clone(),
            BaseEntry {
                local_sha256: sha256_hex(&bytes),
                remote_blob_sha: blob_sha.clone(),
            },
        );
        pulled += 1;
    }

    for rel in &plan.pull_conflict {
        let Some(blob_sha) = remote_files.get(rel) else {
            continue;
        };
        let remote_bytes = fetch_blob_bytes(&client, config, token, blob_sha).await?;
        let remote_hash = sha256_hex(&remote_bytes);
        if local_files.get(rel) == Some(&remote_hash) {
            // Identical content on both sides -> record base without creating a duplicate conflict copy.
            config.base_entries.insert(
                rel.clone(),
                BaseEntry {
                    local_sha256: remote_hash,
                    remote_blob_sha: blob_sha.clone(),
                },
            );
            continue;
        }
        // Preserve user's local note untouched and save incoming remote copy alongside it.
        let copy_rel = unique_conflict_path(vault_root, rel, &conflict_stamp);
        write_confined_file(vault_root, &copy_rel, &remote_bytes)?;
        conflicts.push(copy_rel);
        pulled += 1;
    }

    for rel in &plan.pull_delete {
        let target = resolve_confined_path(vault_root, rel)?;
        if target.is_file() {
            fs::remove_file(&target).map_err(|err| err.to_string())?;
            deleted_local += 1;
        }
        config.base_entries.remove(rel);
    }

    config.last_commit_sha = Some(commit_sha.clone());
    config.last_sync_at = Some(synced_iso.clone());
    config.last_conflicts = conflicts.clone();
    save_sync_config(config_dir, &vault_root.to_string_lossy(), config)?;

    Ok((pulled, deleted_local, conflicts, commit_sha, tree_sha))
}

async fn run_push(
    vault_root: &Path,
    config_dir: &Path,
    config: &mut VaultSyncConfig,
    token: &str,
    commit_message: Option<String>,
) -> Result<(usize, Option<String>), String> {
    if token.trim().is_empty() {
        return Err("Add a GitHub Personal Access Token before pushing changes.".into());
    }
    let client = build_http_client()?;
    let (parent_commit_sha, base_tree_sha, remote_files) =
        fetch_remote_head_and_tree(&client, config, Some(token)).await?;
    let local_files = scan_local_vault(vault_root)?;
    let plan = plan_sync_merge(&local_files, &remote_files, &config.base_entries);

    if !plan.pull_conflict.is_empty() || !plan.pull_download.is_empty() {
        return Err("Remote repository has newer changes. Pull or Sync first to preserve all edits.".into());
    }
    if plan.push_upload.is_empty() && plan.push_delete.is_empty() {
        let (synced_iso, _) = now_utc_iso_and_stamp();
        config.last_commit_sha = Some(parent_commit_sha.clone());
        config.last_sync_at = Some(synced_iso);
        save_sync_config(config_dir, &vault_root.to_string_lossy(), config)?;
        return Ok((0, Some(parent_commit_sha)));
    }

    let mut tree_entries = Vec::new();
    let mut uploaded_entries: Vec<(String, String, String)> = Vec::new();

    for rel in &plan.push_upload {
        let target = resolve_confined_path(vault_root, rel)?;
        let bytes = fs::read(&target).map_err(|err| format!("Couldn’t read '{rel}': {err}"))?;
        let local_hash = sha256_hex(&bytes);
        let blob_resp = github_request(
            &client,
            reqwest::Method::POST,
            &format!("/repos/{}/{}/git/blobs", config.owner, config.repo),
            Some(token),
            Some(serde_json::json!({
                "content": base64_encode(&bytes),
                "encoding": "base64",
            })),
        )
        .await?;
        let blob_sha = blob_resp
            .get("sha")
            .and_then(|v| v.as_str())
            .ok_or("GitHub blob response missing SHA.")?
            .to_owned();
        tree_entries.push(serde_json::json!({
            "path": rel,
            "mode": "100644",
            "type": "blob",
            "sha": blob_sha,
        }));
        uploaded_entries.push((rel.clone(), local_hash, blob_sha));
    }

    for rel in &plan.push_delete {
        tree_entries.push(serde_json::json!({
            "path": rel,
            "mode": "100644",
            "type": "blob",
            "sha": serde_json::Value::Null,
        }));
    }

    let tree_resp = github_request(
        &client,
        reqwest::Method::POST,
        &format!("/repos/{}/{}/git/trees", config.owner, config.repo),
        Some(token),
        Some(serde_json::json!({
            "base_tree": base_tree_sha,
            "tree": tree_entries,
        })),
    )
    .await?;
    let new_tree_sha = tree_resp
        .get("sha")
        .and_then(|v| v.as_str())
        .ok_or("GitHub tree response missing SHA.")?
        .to_owned();

    let message = commit_message
        .map(|m| m.trim().to_owned())
        .filter(|m| !m.is_empty())
        .unwrap_or_else(|| "Sync vault from Epizen".to_owned());

    let commit_resp = github_request(
        &client,
        reqwest::Method::POST,
        &format!("/repos/{}/{}/git/commits", config.owner, config.repo),
        Some(token),
        Some(serde_json::json!({
            "message": message,
            "tree": new_tree_sha,
            "parents": [parent_commit_sha],
        })),
    )
    .await?;
    let new_commit_sha = commit_resp
        .get("sha")
        .and_then(|v| v.as_str())
        .ok_or("GitHub commit response missing SHA.")?
        .to_owned();

    // Update ref with force=false so non-fast-forward updates are rejected safely.
    github_request(
        &client,
        reqwest::Method::PATCH,
        &format!("/repos/{}/{}/git/refs/heads/{}", config.owner, config.repo, config.branch),
        Some(token),
        Some(serde_json::json!({
            "sha": new_commit_sha,
            "force": false,
        })),
    )
    .await?;

    let pushed = uploaded_entries.len() + plan.push_delete.len();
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
    save_sync_config(config_dir, &vault_root.to_string_lossy(), config)?;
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
    let local_files = scan_local_vault(Path::new(vault_root)).unwrap_or_default();
    let mut pending = 0usize;
    for (rel, hash) in &local_files {
        if cfg.base_entries.get(rel).map(|e| &e.local_sha256) != Some(hash) {
            pending += 1;
        }
    }
    for rel in cfg.base_entries.keys() {
        if !local_files.contains_key(rel) {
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
    state: Shared<'_>,
    settings: SharedSettings<'_>,
) -> Result<GitSyncStatus, String> {
    let root = current_vault_root(&state)?;
    let config_dir = settings.config_dir();
    run_blocking_result(move || status_for_vault(&config_dir, &root)).await
}

#[tauri::command]
pub async fn git_sync_connect(
    state: Shared<'_>,
    settings: SharedSettings<'_>,
    owner: String,
    repo: String,
    branch: String,
    token: Option<String>,
) -> Result<GitSyncStatus, String> {
    let root = current_vault_root(&state)?;
    let config_dir = settings.config_dir();
    let owner = validate_repo_part(&owner, "owner")?;
    let repo = validate_repo_part(&repo, "repository")?;
    let branch = validate_branch_name(&branch)?;

    let effective_token = match token {
        Some(ref t) if !t.trim().is_empty() => Some(t.trim().to_owned()),
        _ => load_token(&config_dir, &root)?,
    };

    // Verify repository accessibility over HTTPS against api.github.com before saving.
    let client = build_http_client()?;
    github_request(
        &client,
        reqwest::Method::GET,
        &format!("/repos/{owner}/{repo}"),
        effective_token.as_deref(),
        None,
    )
    .await?;

    let mut cfg = load_sync_config(&config_dir, &root)?.unwrap_or_default();
    let repo_changed = cfg.owner != owner || cfg.repo != repo || cfg.branch != branch;
    cfg.owner = owner;
    cfg.repo = repo;
    cfg.branch = branch;
    if repo_changed {
        cfg.last_commit_sha = None;
        cfg.base_entries.clear();
        cfg.last_conflicts.clear();
    }
    save_sync_config(&config_dir, &root, &cfg)?;
    if let Some(tok) = effective_token.as_deref() {
        store_token(&config_dir, &root, Some(tok))?;
    }
    status_for_vault(&config_dir, &root)
}

#[tauri::command]
pub async fn git_sync_disconnect(
    state: Shared<'_>,
    settings: SharedSettings<'_>,
) -> Result<GitSyncStatus, String> {
    let root = current_vault_root(&state)?;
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
    state: Shared<'_>,
    settings: SharedSettings<'_>,
) -> Result<GitSyncResult, String> {
    let root = current_vault_root(&state)?;
    let config_dir = settings.config_dir();
    let mut cfg = load_sync_config(&config_dir, &root)?
        .ok_or("Connect a GitHub repository in Vault Sync first.")?;
    let token = load_token(&config_dir, &root)?;
    let (pulled, deleted_local, conflicts, commit_sha, _) =
        run_pull(Path::new(&root), &config_dir, &mut cfg, token.as_deref()).await?;
    let (synced_at, _) = now_utc_iso_and_stamp();
    Ok(GitSyncResult {
        pulled,
        pushed: 0,
        deleted_local,
        conflicts,
        commit_sha: Some(commit_sha),
        synced_at,
    })
}

#[tauri::command]
pub async fn git_sync_push(
    state: Shared<'_>,
    settings: SharedSettings<'_>,
    commit_message: Option<String>,
) -> Result<GitSyncResult, String> {
    let root = current_vault_root(&state)?;
    let config_dir = settings.config_dir();
    let mut cfg = load_sync_config(&config_dir, &root)?
        .ok_or("Connect a GitHub repository in Vault Sync first.")?;
    let token = load_token(&config_dir, &root)?
        .ok_or("Add a GitHub Personal Access Token before pushing.")?;
    let (pushed, commit_sha) =
        run_push(Path::new(&root), &config_dir, &mut cfg, &token, commit_message).await?;
    let (synced_at, _) = now_utc_iso_and_stamp();
    Ok(GitSyncResult {
        pulled: 0,
        pushed,
        deleted_local: 0,
        conflicts: cfg.last_conflicts,
        commit_sha,
        synced_at,
    })
}

#[tauri::command]
pub async fn git_sync_now(
    state: Shared<'_>,
    settings: SharedSettings<'_>,
    commit_message: Option<String>,
) -> Result<GitSyncResult, String> {
    let root = current_vault_root(&state)?;
    let config_dir = settings.config_dir();
    let mut cfg = load_sync_config(&config_dir, &root)?
        .ok_or("Connect a GitHub repository in Vault Sync first.")?;
    let token = load_token(&config_dir, &root)?;
    let (pulled, deleted_local, conflicts, mut commit_sha, _) =
        run_pull(Path::new(&root), &config_dir, &mut cfg, token.as_deref()).await?;

    let mut pushed = 0usize;
    if let Some(tok) = token.as_deref().filter(|t| !t.trim().is_empty()) {
        let (p_count, pushed_sha) =
            run_push(Path::new(&root), &config_dir, &mut cfg, tok, commit_message).await?;
        pushed = p_count;
        if let Some(sha) = pushed_sha {
            commit_sha = sha;
        }
    }
    let (synced_at, _) = now_utc_iso_and_stamp();
    Ok(GitSyncResult {
        pulled,
        pushed,
        deleted_local,
        conflicts,
        commit_sha: Some(commit_sha),
        synced_at,
    })
}

// Keep unused Settings import clean if needed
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
    }

    #[test]
    fn validates_repo_and_branch_names() {
        assert_eq!(validate_repo_part("example-org", "owner").unwrap(), "example-org");
        assert_eq!(validate_branch_name("main").unwrap(), "main");
        assert_eq!(validate_branch_name("sync/mobile-v1").unwrap(), "sync/mobile-v1");
        assert!(validate_repo_part("../etc", "owner").is_err());
        assert!(validate_repo_part("org/repo", "owner").is_err());
        assert!(validate_branch_name("main..dev").is_err());
        assert!(validate_branch_name("/leading").is_err());
        assert!(validate_branch_name("branch?token=1").is_err());
    }

    #[test]
    fn enforces_strict_vault_path_confinement() {
        assert_eq!(
            validate_sync_relative_path("Periodic/Daily/2026-12-20.md").unwrap(),
            "Periodic/Daily/2026-12-20.md"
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
    fn refuses_symlinks_inside_vault_root() {
        use std::os::unix::fs::symlink;
        let tmp = tempfile::tempdir().unwrap();
        let vault = tmp.path().join("vault");
        let outside = tmp.path().join("outside.md");
        fs::create_dir_all(&vault).unwrap();
        fs::write(&outside, "secret").unwrap();
        symlink(&outside, vault.join("link.md")).unwrap();

        assert!(resolve_confined_path(&vault, "link.md").is_err());
        assert!(resolve_confined_path(&vault, "safe/note.md").is_ok());
    }

    #[test]
    fn names_conflict_copies_deterministically_without_clobbering() {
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

        let tmp = tempfile::tempdir().unwrap();
        let first = unique_conflict_path(tmp.path(), "Note.md", "2026-12-20-1430");
        assert_eq!(first, "Note (conflict 2026-12-20-1430).md");
        fs::write(tmp.path().join(&first), "first copy").unwrap();
        let second = unique_conflict_path(tmp.path(), "Note.md", "2026-12-20-1430");
        assert_eq!(second, "Note (conflict 2026-12-20-1430-2).md");
    }

    #[test]
    fn plans_three_way_merge_without_overwriting_local_prose() {
        let mut local = BTreeMap::new();
        let mut remote = BTreeMap::new();
        let mut base = BTreeMap::new();

        // 1. Remote-only new file -> pull
        remote.insert("RemoteNew.md".into(), "r1".into());
        // 2. Local-only new file -> push
        local.insert("LocalNew.md".into(), "l2".into());
        // 3. Remote updated, local unchanged -> pull
        local.insert("RemoteEdit.md".into(), "h3".into());
        remote.insert("RemoteEdit.md".into(), "r3-new".into());
        base.insert(
            "RemoteEdit.md".into(),
            BaseEntry {
                local_sha256: "h3".into(),
                remote_blob_sha: "r3-old".into(),
            },
        );
        // 4. Local updated, remote unchanged -> push
        local.insert("LocalEdit.md".into(), "h4-new".into());
        remote.insert("LocalEdit.md".into(), "r4".into());
        base.insert(
            "LocalEdit.md".into(),
            BaseEntry {
                local_sha256: "h4-old".into(),
                remote_blob_sha: "r4".into(),
            },
        );
        // 5. Both updated -> conflict copy (never overwrite!)
        local.insert("BothEdit.md".into(), "h5-local".into());
        remote.insert("BothEdit.md".into(), "r5-remote".into());
        base.insert(
            "BothEdit.md".into(),
            BaseEntry {
                local_sha256: "h5-base".into(),
                remote_blob_sha: "r5-base".into(),
            },
        );
        // 6. Remote deleted, local edited -> preserve local (push!)
        local.insert("KeepMyProse.md".into(), "h6-edited".into());
        base.insert(
            "KeepMyProse.md".into(),
            BaseEntry {
                local_sha256: "h6-base".into(),
                remote_blob_sha: "r6-base".into(),
            },
        );
        // 7. Remote deleted, local untouched -> safe pull_delete
        local.insert("CleanDelete.md".into(), "h7-same".into());
        base.insert(
            "CleanDelete.md".into(),
            BaseEntry {
                local_sha256: "h7-same".into(),
                remote_blob_sha: "r7-base".into(),
            },
        );

        let plan = plan_sync_merge(&local, &remote, &base);
        assert_eq!(plan.pull_download, vec!["RemoteEdit.md", "RemoteNew.md"]);
        assert_eq!(plan.pull_conflict, vec!["BothEdit.md"]);
        assert_eq!(plan.pull_delete, vec!["CleanDelete.md"]);
        assert_eq!(
            plan.push_upload,
            vec!["KeepMyProse.md", "LocalEdit.md", "LocalNew.md"]
        );
        assert!(plan.push_delete.is_empty());
    }

    #[test]
    fn stores_tokens_strictly_outside_the_vault() {
        let tmp = tempfile::tempdir().unwrap();
        let vault = tmp.path().join("vault");
        let config = tmp.path().join("app-config");
        fs::create_dir_all(&vault).unwrap();
        fs::create_dir_all(&config).unwrap();

        let secret = "github_pat_example_test_value_12345";
        store_token(&config, &vault.to_string_lossy(), Some(secret)).unwrap();
        assert_eq!(
            load_token(&config, &vault.to_string_lossy()).unwrap().as_deref(),
            Some(secret)
        );
        // Vault directory must remain completely clean of secrets and sync config!
        assert_eq!(fs::read_dir(&vault).unwrap().count(), 0);
        // Refuses storing credentials if config dir is placed inside the vault.
        let bad_config = vault.join("nested-config");
        fs::create_dir_all(&bad_config).unwrap();
        assert!(store_token(&bad_config, &vault.to_string_lossy(), Some(secret)).is_err());

        store_token(&config, &vault.to_string_lossy(), None).unwrap();
        assert!(load_token(&config, &vault.to_string_lossy()).unwrap().is_none());
    }

    #[test]
    fn roundtrips_base64_including_multiline_github_blobs() {
        for sample in [b"".as_slice(), b"a", b"ab", b"abc", b"# Heading\n\n- [x] Synced \xf0\x9f\x8c\xbf\n"] {
            let enc = base64_encode(sample);
            let dec = base64_decode(&enc).unwrap();
            assert_eq!(dec, sample);
        }
        let multiline = "SGVsbG8g\nV29ybGQh\n";
        assert_eq!(base64_decode(multiline).unwrap(), b"Hello World!");
    }
}
