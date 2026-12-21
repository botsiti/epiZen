//! Durable capture staging, atomic attachment copying, and phase-receipt recovery.
//!
//! All vault writes still pass exclusively through [`Vault`]. Staging lives outside the vault
//! under Epizen's app configuration directory (`capture-inbox/`), keeping the same versioned
//! batch envelope ready for native macOS Services (Phase 1) and a future signed Share extension
//! (Phase 2).

use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::{FileKind, Vault, VaultError};

pub const MAX_ITEMS_PER_BATCH: usize = 20;
pub const MAX_FILE_BYTES: u64 = 50 * 1024 * 1024;
pub const MAX_BATCH_BYTES: u64 = 100 * 1024 * 1024;
pub const MAX_PENDING_INBOX: usize = 64;
const MAX_COMPLETED_RECEIPTS: usize = 256;
const MAX_COLLISION_ATTEMPTS: usize = 1000;

static CAPTURE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StagedFileToken {
    pub id: String,
    pub batch_id: String,
    pub original_name: String,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PendingInboxBatch {
    pub version: u32,
    pub id: String,
    pub source: String,
    pub created_at_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url_title: Option<String>,
    #[serde(default)]
    pub files: Vec<StagedFileToken>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CopiedAttachment {
    pub item_id: String,
    pub vault_path: String,
    pub label: String,
    pub kind: FileKind,
    pub size: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitAttachmentsRequest {
    pub request_id: String,
    pub batch_id: String,
    pub root: String,
    /// Relative folder inside the vault (e.g. `Calendar/2026/days/_attachments` or `_attachments`).
    pub attachment_folder: String,
    /// Prefix such as `2026-12-17-1725`.
    pub timestamp_prefix: String,
    pub items: Vec<StagedFileToken>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum ReceiptPhase {
    Pending,
    AttachmentsCopied,
    Committed,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureReceipt {
    pub id: String,
    pub fingerprint: String,
    pub vault_root: String,
    pub phase: ReceiptPhase,
    #[serde(default)]
    pub copied_files: Vec<CopiedAttachment>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub destination_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub result_hash: Option<String>,
    pub created_at_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub committed_at_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn valid_token_id(id: &str) -> Result<&str, String> {
    if id.is_empty() || id.len() > 120 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return Err("Invalid capture identifier.".to_owned());
    }
    Ok(id)
}

fn inbox_root(config_dir: &Path) -> Result<PathBuf, String> {
    let dir = config_dir.join("capture-inbox");
    ensure_private_dir(&dir)?;
    Ok(dir)
}

fn staging_dir(config_dir: &Path, batch_id: &str) -> Result<PathBuf, String> {
    let batch_id = valid_token_id(batch_id)?;
    let dir = inbox_root(config_dir)?.join("staging").join(batch_id);
    ensure_private_dir(&dir)?;
    Ok(dir)
}

fn pending_dir(config_dir: &Path) -> Result<PathBuf, String> {
    let dir = inbox_root(config_dir)?.join("pending");
    ensure_private_dir(&dir)?;
    Ok(dir)
}

fn receipts_file(config_dir: &Path) -> Result<PathBuf, String> {
    Ok(inbox_root(config_dir)?.join("receipts.json"))
}

fn ensure_private_dir(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|err| format!("Couldn't prepare capture staging: {err}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    }
    Ok(())
}

fn atomic_write_json(path: &Path, value: &impl Serialize) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(value).map_err(|err| err.to_string())?;
    let parent = path.parent().ok_or_else(|| "Invalid staging path.".to_owned())?;
    ensure_private_dir(parent)?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|err| err.to_string())?;
    temp.write_all(&bytes).map_err(|err| err.to_string())?;
    crate::vault::barrier_sync(temp.as_file()).map_err(|err| err.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(temp.path(), fs::Permissions::from_mode(0o600));
    }
    temp.persist(path).map_err(|err| err.error.to_string())?;
    Ok(())
}

fn load_receipts(config_dir: &Path) -> Result<Vec<CaptureReceipt>, String> {
    let path = receipts_file(config_dir)?;
    match fs::read(&path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map_err(|_| "Capture receipt history is unreadable.".to_owned()),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(err) => Err(err.to_string()),
    }
}

fn save_receipts(config_dir: &Path, receipts: &mut Vec<CaptureReceipt>) -> Result<(), String> {
    // Bound completed receipts while preserving all active/failed ones for recovery.
    let completed_count = receipts.iter().filter(|r| r.phase == ReceiptPhase::Committed).count();
    if completed_count > MAX_COMPLETED_RECEIPTS {
        let mut to_drop = completed_count - MAX_COMPLETED_RECEIPTS;
        receipts.retain(|r| {
            if r.phase == ReceiptPhase::Committed && to_drop > 0 {
                to_drop -= 1;
                false
            } else {
                true
            }
        });
    }
    let path = receipts_file(config_dir)?;
    atomic_write_json(&path, receipts)
}

fn fingerprint_request(req: &CommitAttachmentsRequest) -> Result<String, String> {
    let bytes = serde_json::to_vec(req).map_err(|err| err.to_string())?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}

fn clean_display_name(raw: &str) -> String {
    let base = Path::new(raw)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("attachment");
    let cleaned: String = base
        .chars()
        .map(|c| if "|[]`".contains(c) { ' ' } else { c })
        .filter(|c| !c.is_control() && !"/\\:*?\"<>".contains(*c))
        .take(120)
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "attachment".to_owned()
    } else {
        trimmed.to_owned()
    }
}

/// Builds a vault-safe attachment path honoring the target folder, timestamp prefix, and collision suffix.
/// `.md` and `.base` extensions are made inert (`.md.txt` / `.base.txt`) so shared files never create
/// rogue indexed notes or bases.
pub fn build_attachment_path(
    folder: &str,
    timestamp_prefix: &str,
    original_name: &str,
    suffix: usize,
) -> String {
    let clean = clean_display_name(original_name);
    let (raw_stem, raw_ext) = match clean.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() && !ext.is_empty() && ext.len() <= 16 => (stem, ext),
        _ => (clean.as_str(), ""),
    };

    let mut slug = String::new();
    let mut prev_dash = false;
    for ch in raw_stem.chars() {
        if ch.is_alphanumeric() {
            for lower in ch.to_lowercase() {
                slug.push(lower);
            }
            prev_dash = false;
        } else if !prev_dash && !slug.is_empty() {
            slug.push('-');
            prev_dash = true;
        }
        if slug.chars().count() >= 64 {
            break;
        }
    }
    let slug = slug.trim_matches('-');
    let slug = if slug.is_empty() { "file" } else { slug };

    let ext_clean: String = raw_ext
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect();
    let safe_ext = match ext_clean.as_str() {
        "" => "bin".to_owned(),
        "md" => "md.txt".to_owned(),
        "base" => "base.txt".to_owned(),
        other => other.to_owned(),
    };

    let prefix: String = timestamp_prefix
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .take(24)
        .collect();
    let stem = if prefix.is_empty() {
        slug.to_owned()
    } else {
        format!("{prefix}-{slug}")
    };
    let numbered = if suffix <= 1 {
        format!("{stem}.{safe_ext}")
    } else {
        format!("{stem}-{suffix}.{safe_ext}")
    };

    let folder_clean = folder.trim().trim_matches('/');
    if folder_clean.is_empty() {
        numbered
    } else {
        format!("{folder_clean}/{numbered}")
    }
}

fn current_batch_usage(dir: &Path) -> Result<(usize, u64), String> {
    let mut count = 0usize;
    let mut total = 0u64;
    if !dir.exists() {
        return Ok((0, 0));
    }
    for entry in fs::read_dir(dir).map_err(|err| err.to_string())? {
        let entry = entry.map_err(|err| err.to_string())?;
        let meta = entry.metadata().map_err(|err| err.to_string())?;
        if meta.is_file() {
            count += 1;
                total = total.saturating_add(meta.len());
        }
    }
    Ok((count, total))
}

fn next_item_id(batch_dir: &Path) -> String {
    let stamp = now_ms();
    for seq in 0..10_000u32 {
        let candidate = format!("item-{stamp:x}-{seq:04x}");
        if !batch_dir.join(format!("{candidate}.bin")).exists() {
            return candidate;
        }
    }
    format!("item-{stamp:x}-overflow")
}

/// Stages bytes from an in-app drop or transfer into private app-owned temporary storage.
pub fn stage_file_bytes(
    config_dir: &Path,
    batch_id: &str,
    original_name: &str,
    bytes: &[u8],
) -> Result<StagedFileToken, String> {
    let _guard = CAPTURE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let batch_dir = staging_dir(config_dir, batch_id)?;
    let size = bytes.len() as u64;
    if size > MAX_FILE_BYTES {
        return Err(format!(
            "\"{}\" is larger than the 50 MB per-file limit.",
            clean_display_name(original_name)
        ));
    }
    let (count, used) = current_batch_usage(&batch_dir)?;
    if count >= MAX_ITEMS_PER_BATCH {
        return Err(format!("You can attach up to {MAX_ITEMS_PER_BATCH} files in one capture."));
    }
    if used.saturating_add(size) > MAX_BATCH_BYTES {
        return Err("Attached files exceed the 100 MB capture batch limit.".to_owned());
    }

    let id = next_item_id(&batch_dir);
    let dest = batch_dir.join(format!("{id}.bin"));
    let mut temp = tempfile::NamedTempFile::new_in(&batch_dir).map_err(|err| err.to_string())?;
    temp.write_all(bytes).map_err(|err| err.to_string())?;
    crate::vault::barrier_sync(temp.as_file()).map_err(|err| err.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(temp.path(), fs::Permissions::from_mode(0o600));
    }
    temp.persist(&dest).map_err(|err| err.error.to_string())?;
    let sha256 = format!("{:x}", Sha256::digest(bytes));
    Ok(StagedFileToken {
        id,
        batch_id: batch_id.to_owned(),
        original_name: clean_display_name(original_name),
        size,
        sha256,
    })
}

/// Streams local regular files (from native file picker or macOS Finder Services) into staging.
/// Rejects directories, packages, missing files, and files exceeding size/batch limits without
/// modifying any source file.
pub fn stage_native_paths(
    config_dir: &Path,
    batch_id: &str,
    paths: &[PathBuf],
) -> Result<Vec<StagedFileToken>, String> {
    let _guard = CAPTURE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let batch_dir = staging_dir(config_dir, batch_id)?;
    let (count, mut used) = current_batch_usage(&batch_dir)?;
    if count + paths.len() > MAX_ITEMS_PER_BATCH {
        return Err(format!("You can attach up to {MAX_ITEMS_PER_BATCH} files in one capture."));
    }

    let mut staged = Vec::with_capacity(paths.len());
    for source_path in paths {
        let meta = fs::metadata(source_path).map_err(|_| {
            format!(
                "Could not read \"{}\".",
                source_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("file")
            )
        })?;
        if !meta.is_file() {
            return Err(format!(
                "\"{}\" is a folder or package. Attach individual regular files instead.",
                source_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("selection")
            ));
        }
        let expected_size = meta.len();
        if expected_size > MAX_FILE_BYTES {
            return Err(format!(
                "\"{}\" is larger than the 50 MB per-file limit.",
                clean_display_name(&source_path.to_string_lossy())
            ));
        }
        if used.saturating_add(expected_size) > MAX_BATCH_BYTES {
            return Err("Attached files exceed the 100 MB capture batch limit.".to_owned());
        }

        let mut reader = fs::File::open(source_path)
            .map_err(|err| format!("Could not open file for capture: {err}"))?;
        let id = next_item_id(&batch_dir);
        let dest = batch_dir.join(format!("{id}.bin"));
        let mut temp = tempfile::NamedTempFile::new_in(&batch_dir).map_err(|err| err.to_string())?;
        let mut hasher = Sha256::new();
        let mut buf = [0u8; 64 * 1024];
        let mut total = 0u64;
        loop {
            let n = reader.read(&mut buf).map_err(|err| err.to_string())?;
            if n == 0 {
                break;
            }
            total = total.saturating_add(n as u64);
            if total > MAX_FILE_BYTES || used.saturating_add(total) > MAX_BATCH_BYTES {
                return Err("File grew past the capture size limit while reading.".to_owned());
            }
            hasher.update(&buf[..n]);
            temp.write_all(&buf[..n]).map_err(|err| err.to_string())?;
        }
        crate::vault::barrier_sync(temp.as_file()).map_err(|err| err.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(temp.path(), fs::Permissions::from_mode(0o600));
        }
        temp.persist(&dest).map_err(|err| err.error.to_string())?;

        used = used.saturating_add(total);
        staged.push(StagedFileToken {
            id,
            batch_id: batch_id.to_owned(),
            original_name: clean_display_name(
                source_path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("attachment"),
            ),
            size: total,
            sha256: format!("{:x}", hasher.finalize()),
        });
    }
    Ok(staged)
}

/// Removes a staged batch directory when cancelled or cleaned up after commit.
pub fn discard_staged_batch(config_dir: &Path, batch_id: &str) -> Result<(), String> {
    let _guard = CAPTURE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let batch_id = valid_token_id(batch_id)?;
    let dir = inbox_root(config_dir)?.join("staging").join(batch_id);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|err| err.to_string())?;
    }
    Ok(())
}

/// Phase 1–2 of attachment commit: validates/creates receipt, copies staged files into `vault`
/// with collision suffixes and digest checks, and persists `AttachmentsCopied` BEFORE the note edit.
pub fn copy_staged_attachments_to_vault(
    config_dir: &Path,
    vault: &Vault,
    req: &CommitAttachmentsRequest,
) -> Result<Vec<CopiedAttachment>, String> {
    let _guard = CAPTURE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let request_id = valid_token_id(&req.request_id)?;
    let batch_id = valid_token_id(&req.batch_id)?;
    if vault.root() != req.root {
        return Err("The open vault changed. Review your capture before saving.".to_owned());
    }
    if req.items.len() > MAX_ITEMS_PER_BATCH {
        return Err(format!("You can attach up to {MAX_ITEMS_PER_BATCH} files in one capture."));
    }

    let mark = fingerprint_request(req)?;
    let mut receipts = load_receipts(config_dir)?;
    if let Some(existing) = receipts.iter().find(|r| r.id == request_id) {
        if existing.fingerprint != mark {
            return Err("This capture request identifier belongs to a different batch.".to_owned());
        }
        if existing.phase == ReceiptPhase::Committed {
            return Err("This capture was already saved.".to_owned());
        }
        // Idempotent retry: reuse previously copied files that still match exact SHA-256 digests.
        let mut verified = Vec::new();
        for copied in &existing.copied_files {
            if vault
                .attachment_exists_with_digest(&copied.vault_path, &copied.sha256)
                .unwrap_or(false)
            {
                verified.push(copied.clone());
            }
        }
        if verified.len() == req.items.len() {
            return Ok(verified);
        }
    }

    let batch_dir = inbox_root(config_dir)?.join("staging").join(batch_id);
    let mut existing_receipt_idx = receipts.iter().position(|r| r.id == request_id);
    if existing_receipt_idx.is_none() {
        receipts.push(CaptureReceipt {
            id: request_id.to_owned(),
            fingerprint: mark,
            vault_root: req.root.clone(),
            phase: ReceiptPhase::Pending,
            copied_files: Vec::new(),
            destination_path: None,
            result_hash: None,
            created_at_ms: now_ms(),
            committed_at_ms: None,
            error: None,
        });
        save_receipts(config_dir, &mut receipts)?;
        existing_receipt_idx = Some(receipts.len() - 1);
    }

    let idx = existing_receipt_idx.expect("receipt exists");
    let mut copied = receipts[idx].copied_files.clone();

    for item in &req.items {
        let item_id = valid_token_id(&item.id)?;
        if let Some(prev) = copied.iter().find(|c| c.item_id == item_id)
            && vault
                .attachment_exists_with_digest(&prev.vault_path, &item.sha256)
                .unwrap_or(false)
        {
            continue;
        }
        let staged_path = batch_dir.join(format!("{item_id}.bin"));
        if !staged_path.is_file() {
            return Err(format!(
                "Staged copy of \"{}\" is missing. Re-attach the file and try again.",
                item.original_name
            ));
        }

        let mut created: Option<CopiedAttachment> = None;
        for suffix in 1..=MAX_COLLISION_ATTEMPTS {
            let candidate = build_attachment_path(
                &req.attachment_folder,
                &req.timestamp_prefix,
                &item.original_name,
                suffix,
            );
            let mut file = fs::File::open(&staged_path).map_err(|err| err.to_string())?;
            match vault.create_attachment_from_reader(&candidate, &mut file, MAX_FILE_BYTES) {
                Ok((kind, size, sha256)) => {
                    if sha256 != item.sha256 {
                        if let Ok(written) = vault.file_path(&candidate) {
                            let _ = fs::remove_file(written);
                        }
                        return Err(format!(
                            "Integrity check failed while copying \"{}\".",
                            item.original_name
                        ));
                    }
                    created = Some(CopiedAttachment {
                        item_id: item_id.to_owned(),
                        vault_path: candidate,
                        label: clean_display_name(&item.original_name),
                        kind,
                        size,
                        sha256,
                    });
                    break;
                }
                Err(VaultError::Exists(_)) => continue,
                Err(err) => {
                    receipts[idx].phase = ReceiptPhase::Failed;
                    receipts[idx].copied_files = copied;
                    receipts[idx].error = Some(err.to_string());
                    let _ = save_receipts(config_dir, &mut receipts);
                    return Err(err.to_string());
                }
            }
        }
        let record = created.ok_or_else(|| {
            format!(
                "Too many files named like \"{}\" already exist in that folder.",
                item.original_name
            )
        })?;
        copied.push(record);
        receipts[idx].copied_files = copied.clone();
        save_receipts(config_dir, &mut receipts)?;
    }

    receipts[idx].phase = ReceiptPhase::AttachmentsCopied;
    receipts[idx].error = None;
    save_receipts(config_dir, &mut receipts)?;
    Ok(copied)
}

/// Phase 3: persists completion BEFORE removing staged files so a crash can never duplicate or lose work.
pub fn mark_capture_committed(
    config_dir: &Path,
    request_id: &str,
    batch_id: Option<&str>,
    destination_path: &str,
    result_text: &str,
) -> Result<(), String> {
    let _guard = CAPTURE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let request_id = valid_token_id(request_id)?;
    let mut receipts = load_receipts(config_dir)?;
    let hash = format!("{:x}", Sha256::digest(result_text.as_bytes()));
    if let Some(receipt) = receipts.iter_mut().find(|r| r.id == request_id) {
        receipt.phase = ReceiptPhase::Committed;
        receipt.destination_path = Some(destination_path.to_owned());
        receipt.result_hash = Some(hash);
        receipt.committed_at_ms = Some(now_ms());
        receipt.error = None;
    } else {
        receipts.push(CaptureReceipt {
            id: request_id.to_owned(),
            fingerprint: String::new(),
            vault_root: String::new(),
            phase: ReceiptPhase::Committed,
            copied_files: Vec::new(),
            destination_path: Some(destination_path.to_owned()),
            result_hash: Some(hash),
            created_at_ms: now_ms(),
            committed_at_ms: Some(now_ms()),
            error: None,
        });
    }
    save_receipts(config_dir, &mut receipts)?;
    if let Some(batch) = batch_id
        && let Ok(valid) = valid_token_id(batch)
    {
        let dir = inbox_root(config_dir)?.join("staging").join(valid);
        let _ = fs::remove_dir_all(dir);
    }
    Ok(())
}

/// Records a note-write conflict or failure while preserving copied files and staging for recovery.
pub fn mark_capture_failed(
    config_dir: &Path,
    request_id: &str,
    error: &str,
) -> Result<Vec<CopiedAttachment>, String> {
    let _guard = CAPTURE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let request_id = valid_token_id(request_id)?;
    let mut receipts = load_receipts(config_dir)?;
    let mut copied = Vec::new();
    if let Some(receipt) = receipts.iter_mut().find(|r| r.id == request_id) {
        receipt.phase = ReceiptPhase::Failed;
        receipt.error = Some(error.to_owned());
        copied = receipt.copied_files.clone();
        save_receipts(config_dir, &mut receipts)?;
    }
    Ok(copied)
}

/// Durably enqueues a pending capture batch from native macOS Services, deep link, or Share extension.
pub fn enqueue_inbox_batch(config_dir: &Path, batch: &PendingInboxBatch) -> Result<(), String> {
    let _guard = CAPTURE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let id = valid_token_id(&batch.id)?;
    let dir = pending_dir(config_dir)?;
    let mut existing = 0usize;
    for entry in fs::read_dir(&dir).map_err(|err| err.to_string())? {
        let entry = entry.map_err(|err| err.to_string())?;
        if entry.path().extension().and_then(|e| e.to_str()) == Some("json") {
            existing += 1;
        }
    }
    if existing >= MAX_PENDING_INBOX {
        return Err("Too many pending captures waiting for review. Review or discard existing items first.".to_owned());
    }
    let path = dir.join(format!("{id}.json"));
    atomic_write_json(&path, batch)
}

/// Lists all durably queued inbox batches (oldest first) for cold-start or warm draining.
pub fn list_pending_inbox(config_dir: &Path) -> Result<Vec<PendingInboxBatch>, String> {
    let _guard = CAPTURE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let dir = pending_dir(config_dir)?;
    let mut batches = Vec::new();
    for entry in fs::read_dir(&dir).map_err(|err| err.to_string())? {
        let entry = entry.map_err(|err| err.to_string())?;
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("json") {
            continue;
        }
        if let Ok(bytes) = fs::read(&path)
            && let Ok(batch) = serde_json::from_slice::<PendingInboxBatch>(&bytes)
        {
            batches.push(batch);
        }
    }
    batches.sort_by_key(|b| (b.created_at_ms, b.id.clone()));
    Ok(batches)
}

/// Removes a pending inbox batch descriptor once acknowledged into Quick Entry or committed.
pub fn remove_pending_inbox(config_dir: &Path, batch_id: &str) -> Result<(), String> {
    let _guard = CAPTURE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
    let id = valid_token_id(batch_id)?;
    let path = pending_dir(config_dir)?.join(format!("{id}.json"));
    if path.exists() {
        fs::remove_file(path).map_err(|err| err.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_safe_attachment_paths_and_neutralizes_markdown_and_base_extensions() {
        assert_eq!(
            build_attachment_path("Calendar/2026/_attachments", "2026-12-17-1725", "Field notes.pdf", 1),
            "Calendar/2026/_attachments/2026-12-17-1725-field-notes.pdf"
        );
        assert_eq!(
            build_attachment_path("_attachments", "2026-12-17-1725", "Field notes.pdf", 2),
            "_attachments/2026-12-17-1725-field-notes-2.pdf"
        );
        // .md and .base become inert .txt attachments so they cannot inject rogue notes
        assert_eq!(
            build_attachment_path("_attachments", "2026-12-17-1725", "2026-12-17.md", 1),
            "_attachments/2026-12-17-1725-2026-12-17.md.txt"
        );
        assert_eq!(
            build_attachment_path("_attachments", "2026-12-17-1725", "Tasks.base", 1),
            "_attachments/2026-12-17-1725-tasks.base.txt"
        );
        // Unicode preserved cleanly, Markdown delimiters stripped
        let uni = build_attachment_path("_attachments", "2026-12-17-1725", "Café [draft]|v1.docx", 1);
        assert!(uni.starts_with("_attachments/2026-12-17-1725-café-draft-v1.docx"), "{uni}");
    }

    #[test]
    fn stages_copies_collides_and_recovers_idempotently_across_retries() {
        let cfg = tempfile::tempdir().unwrap();
        let vault_dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(vault_dir.path()).unwrap();

        // Stage two identically named files + one native file from disk
        let src_dir = tempfile::tempdir().unwrap();
        let native_pdf = src_dir.path().join("Report.pdf");
        fs::write(&native_pdf, b"%PDF-1.7 native").unwrap();
        let sub_dir = src_dir.path().join("a-folder");
        fs::create_dir(&sub_dir).unwrap();

        // Folders are rejected cleanly
        assert!(stage_native_paths(cfg.path(), "batch-err", &[sub_dir]).is_err());

        let t1 = stage_file_bytes(cfg.path(), "batch-1", "Report.pdf", b"%PDF-1.7 copy-one").unwrap();
        let t2 = stage_native_paths(cfg.path(), "batch-1", &[native_pdf]).unwrap().remove(0);

        let req = CommitAttachmentsRequest {
            request_id: "req-1".to_owned(),
            batch_id: "batch-1".to_owned(),
            root: vault.root(),
            attachment_folder: "Calendar/2026/_attachments".to_owned(),
            timestamp_prefix: "2026-12-17-1725".to_owned(),
            items: vec![t1.clone(), t2.clone()],
        };

        let copied = copy_staged_attachments_to_vault(cfg.path(), &vault, &req).unwrap();
        assert_eq!(copied.len(), 2);
        assert_eq!(copied[0].vault_path, "Calendar/2026/_attachments/2026-12-17-1725-report.pdf");
        assert_eq!(copied[1].vault_path, "Calendar/2026/_attachments/2026-12-17-1725-report-2.pdf");

        // Retry same request before commit reuses exact verified copies without creating -3 / -4!
        let retried = copy_staged_attachments_to_vault(cfg.path(), &vault, &req).unwrap();
        assert_eq!(retried, copied);

        // Reusing request_id with different payload is refused
        let mut tampered = req.clone();
        tampered.items.pop();
        assert!(copy_staged_attachments_to_vault(cfg.path(), &vault, &tampered).is_err());

        // Simulating a note conflict preserves copied files and records failure
        let preserved = mark_capture_failed(cfg.path(), "req-1", "note changed").unwrap();
        assert_eq!(preserved, copied);
        assert!(vault.attachment_exists_with_digest(&copied[0].vault_path, &copied[0].sha256).unwrap());

        // Marking committed cleans up staging and blocks replay
        mark_capture_committed(cfg.path(), "req-1", Some("batch-1"), "Calendar/2026-12-17.md", "note text").unwrap();
        assert!(!cfg.path().join("capture-inbox/staging/batch-1").exists());
        assert!(copy_staged_attachments_to_vault(cfg.path(), &vault, &req).is_err());
    }

    #[test]
    fn persists_and_drains_pending_inbox_batches_in_order() {
        let cfg = tempfile::tempdir().unwrap();
        let b2 = PendingInboxBatch {
            version: 1,
            id: "svc-2".to_owned(),
            source: "macos-service".to_owned(),
            created_at_ms: 200,
            text: Some("Second".to_owned()),
            url: None,
            url_title: None,
            files: vec![],
        };
        let b1 = PendingInboxBatch {
            version: 1,
            id: "svc-1".to_owned(),
            source: "macos-service".to_owned(),
            created_at_ms: 100,
            text: Some("First".to_owned()),
            url: Some("https://example.org".to_owned()),
            url_title: Some("Example".to_owned()),
            files: vec![],
        };
        enqueue_inbox_batch(cfg.path(), &b2).unwrap();
        enqueue_inbox_batch(cfg.path(), &b1).unwrap();
        let listed = list_pending_inbox(cfg.path()).unwrap();
        assert_eq!(listed.iter().map(|b| b.id.as_str()).collect::<Vec<_>>(), vec!["svc-1", "svc-2"]);
        remove_pending_inbox(cfg.path(), "svc-1").unwrap();
        let remaining = list_pending_inbox(cfg.path()).unwrap();
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].id, "svc-2");
    }

    #[test]
    fn removes_unverified_file_on_sha256_mismatch() {
        let cfg = tempfile::tempdir().unwrap();
        let vault_dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(vault_dir.path()).unwrap();

        let token = stage_file_bytes(cfg.path(), "batch-tamper", "Report.pdf", b"%PDF-1.7 original").unwrap();
        let staged = cfg
            .path()
            .join("capture-inbox/staging/batch-tamper")
            .join(format!("{}.bin", token.id));
        fs::write(&staged, b"%PDF-1.7 tampered").unwrap();

        let req = CommitAttachmentsRequest {
            request_id: "req-tamper".to_owned(),
            batch_id: "batch-tamper".to_owned(),
            root: vault.root(),
            attachment_folder: "_attachments".to_owned(),
            timestamp_prefix: "2026-12-21-1000".to_owned(),
            items: vec![token],
        };

        assert!(copy_staged_attachments_to_vault(cfg.path(), &vault, &req).is_err());
        assert!(vault.list_files().unwrap().is_empty());
    }
}
