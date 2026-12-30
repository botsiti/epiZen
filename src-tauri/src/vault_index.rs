//! Incremental per-note summary metadata for Notebook Navigator (`NoteNavMeta`) with an
//! app-owned, outside-vault `(path, modified, size)` binary stamp cache.
//!
//! Nothing is ever written inside the vault. Cache files live under
//! `<EPIZEN_CONFIG_DIR>/caches/nav-index-<sha256>.bin` with `0o600` permissions on Unix,
//! verified via `Settings::directory_outside_vault` and written atomically via temp + rename.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
#[cfg(test)]
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::settings::Settings;
use crate::vault::{self, FileKind, FileStamp, NoteText, Vault, VaultError, VaultFile};

const CACHE_MAGIC: &[u8; 4] = b"EZN1";
// v3 rebuilds old excerpts and tags containing highlight markup. Stamp layout is unchanged.
const CACHE_VERSION: u32 = 3;
const MAX_CACHE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_CACHE_ENTRIES: usize = 250_000;
const MIN_ENCODED_ENTRY_BYTES: usize = 42;
const MAX_TITLE_CHARS: usize = 160;
const MAX_EXCERPT_CHARS: usize = 220;
const EXCERPT_ACCUM_LIMIT: usize = 260;
const MAX_PROPS: usize = 24;
const MAX_PROP_VALUE_CHARS: usize = 120;
const MAX_PROP_LIST_ITEMS: usize = 8;

/// Aligned with `vault.rs` and `media.rs` so extracted covers never 403/415.
const IMAGE_EXTENSIONS: &[&str] = &[
    "svg", "png", "jpg", "jpeg", "gif", "webp",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CachedNavEntry {
    pub(crate) stamp: FileStamp,
    pub(crate) meta: NoteNavMeta,
}

/// Process-wide or Tauri-managed in-memory `NoteNavMeta` cache keyed by canonical cache file path.
/// Serves warm reloads directly from RAM, avoids re-encoding `EZN1` when stamps match, and
/// coalesces async outside-vault disk writes so `update_nav_index_entries` finishes in `< 0.5ms`.
#[derive(Default)]
pub struct NavIndexMemCache {
    vaults: HashMap<PathBuf, Arc<VaultSlot>>,
}

#[derive(Default)]
struct VaultSlot {
    state: Mutex<VaultMemState>,
    /// Serializes all disk writes (`write_cache_bytes`) for this vault so an older
    /// generation can never overwrite a newer generation on disk.
    /// Strict lock hierarchy: ALWAYS acquire `disk` before `state` (never `state` before `disk`).
    disk: Mutex<()>,
}

#[derive(Default)]
struct VaultMemState {
    loaded: bool,
    entries: HashMap<String, CachedNavEntry>,
    /// Monotonic generation of the latest explicit incremental upsert or removal per note path,
    /// ensuring older full-vault scans/hydrations never overwrite newer live edits or resurrect
    /// freshly deleted notes.
    mutation_gen: HashMap<String, u64>,
    encoded_ezn1: Option<Arc<Vec<u8>>>,
    generation: u64,
    persisted_generation: u64,
    flushing: bool,
}

impl NavIndexMemCache {
    fn slot_for(cache: &RwLock<Self>, path: &Path) -> Arc<VaultSlot> {
        if let Some(existing) = cache
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .vaults
            .get(path)
            .cloned()
        {
            return existing;
        }
        let mut guard = cache.write().unwrap_or_else(|p| p.into_inner());
        Arc::clone(
            guard
                .vaults
                .entry(path.to_path_buf())
                .or_insert_with(|| Arc::new(VaultSlot::default())),
        )
    }
}

pub(crate) fn current_generation(
    vault: &Vault,
    settings: &Settings,
    mem_cache: &RwLock<NavIndexMemCache>,
) -> u64 {
    let Ok(path) = cache_path_for(settings, &vault.root()) else {
        return 0;
    };
    let slot = NavIndexMemCache::slot_for(mem_cache, &path);
    let guard = slot.state.lock().unwrap_or_else(|p| p.into_inner());
    guard.generation
}

#[cfg(test)]
fn default_mem_cache() -> &'static RwLock<NavIndexMemCache> {
    static DEFAULT: OnceLock<RwLock<NavIndexMemCache>> = OnceLock::new();
    DEFAULT.get_or_init(|| RwLock::new(NavIndexMemCache::default()))
}

fn ensure_encoded_ezn1(state: &mut VaultMemState) -> Arc<Vec<u8>> {
    if let Some(bytes) = &state.encoded_ezn1 {
        return Arc::clone(bytes);
    }
    let mut refs: Vec<&CachedNavEntry> = state.entries.values().collect();
    refs.sort_by(|a, b| a.meta.path.cmp(&b.meta.path));
    let encoded = Arc::new(encode_cache_refs(&refs));
    state.encoded_ezn1 = Some(Arc::clone(&encoded));
    encoded
}

fn preserve_newer_mutations(
    guard: &VaultMemState,
    next_map: &mut HashMap<String, CachedNavEntry>,
    scan_start_gen: u64,
) {
    for (path, &mgen) in &guard.mutation_gen {
        if mgen > scan_start_gen {
            if let Some(live) = guard.entries.get(path) {
                next_map.insert(path.clone(), live.clone());
            } else {
                next_map.remove(path);
            }
        }
    }
}

/// Persists at least `min_gen` synchronously under `slot.disk`, always reading the LATEST
/// merged snapshot from `slot.state` after acquiring `slot.disk` so concurrent writers can
/// never reorder or clobber a newer generation on disk.
fn flush_slot_sync(slot: &VaultSlot, path: &Path, root: &str, min_gen: u64) -> io::Result<()> {
    let _disk = slot.disk.lock().unwrap_or_else(|p| p.into_inner());
    loop {
        let (target_gen, bytes) = {
            let mut guard = slot.state.lock().unwrap_or_else(|p| p.into_inner());
            if guard.persisted_generation >= min_gen {
                return Ok(());
            }
            let target_gen = guard.generation;
            let bytes = ensure_encoded_ezn1(&mut guard);
            (target_gen, bytes)
        };
        write_cache_bytes(path, root, &bytes)?;
        let mut guard = slot.state.lock().unwrap_or_else(|p| p.into_inner());
        guard.persisted_generation = guard.persisted_generation.max(target_gen);
        if guard.persisted_generation >= min_gen {
            return Ok(());
        }
    }
}

fn drain_async_flush(slot: &VaultSlot, path: &Path, root: &str) {
    let _disk = slot.disk.lock().unwrap_or_else(|p| p.into_inner());
    loop {
        let (target_gen, bytes) = {
            let mut guard = slot.state.lock().unwrap_or_else(|p| p.into_inner());
            if guard.persisted_generation >= guard.generation {
                guard.flushing = false;
                break;
            }
            let target_gen = guard.generation;
            let bytes = ensure_encoded_ezn1(&mut guard);
            (target_gen, bytes)
        };
        let _ = write_cache_bytes(path, root, &bytes);
        let mut guard = slot.state.lock().unwrap_or_else(|p| p.into_inner());
        guard.persisted_generation = guard.persisted_generation.max(target_gen);
        if guard.persisted_generation >= guard.generation {
            guard.flushing = false;
            break;
        }
    }
}

fn schedule_mem_flush(slot: Arc<VaultSlot>, path: PathBuf, root: String) {
    {
        let mut guard = slot.state.lock().unwrap_or_else(|p| p.into_inner());
        if guard.flushing || guard.persisted_generation >= guard.generation {
            return;
        }
        guard.flushing = true;
    }
    let slot_bg = Arc::clone(&slot);
    let path_bg = path.clone();
    let root_bg = root.clone();
    let spawned = std::thread::Builder::new()
        .name("epizen-nav-cache".into())
        .spawn(move || drain_async_flush(&slot_bg, &path_bg, &root_bg));
    if spawned.is_err() {
        // Fallback inline if OS refused thread spawn.
        drain_async_flush(&slot, &path, &root);
    }
}

pub(crate) enum BootstrapNav {
    Ready(Arc<Vec<u8>>),
    DeferredCold,
}

fn is_zero_u16(value: &u16) -> bool {
    *value == 0
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteNavMeta {
    pub path: String,
    pub modified: u64,
    pub size: u64,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub fm_created_ms: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub fm_created_day: Option<String>,
    #[serde(skip_serializing_if = "String::is_empty", default)]
    pub excerpt: String,
    #[serde(skip_serializing_if = "Option::is_none", default)]
    pub raw_cover: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub tags: Vec<String>,
    #[serde(skip_serializing_if = "is_zero_u16", default)]
    pub fm_tag_count: u16,
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    pub props: Vec<(String, String)>,
    #[serde(skip_serializing_if = "is_zero_u16", default)]
    pub tasks_total: u16,
    #[serde(skip_serializing_if = "is_zero_u16", default)]
    pub tasks_open: u16,
}

/// Resolves the cache file path `<config_dir>/caches/nav-index-<sha256>.bin`,
/// refusing any settings directory that resides inside the vault.
pub fn cache_path_for(settings: &Settings, root: &str) -> io::Result<PathBuf> {
    let base = settings.directory_outside_vault(root)?;
    let canonical_root = Path::new(root).canonicalize()?;
    let hash = Sha256::digest(canonical_root.to_string_lossy().as_bytes());
    let dir = base.join("caches");
    Ok(dir.join(format!("nav-index-{hash:x}.bin")))
}

/// Stores a complete set of freshly extracted entries (from single-pass small-vault open or
/// Phase B cold open) in memory, encodes `EZN1` once, and schedules an async outside-vault flush.
pub(crate) fn store_hydrated_nav_entries(
    vault: &Vault,
    settings: &Settings,
    mem_cache: &RwLock<NavIndexMemCache>,
    entries: Vec<CachedNavEntry>,
    scan_start_gen: u64,
    persist_sync: bool,
) -> Arc<Vec<u8>> {
    let root = vault.root();
    let cache_path = cache_path_for(settings, &root).ok();
    let Some(path) = cache_path else {
        let mut sorted = entries;
        sorted.sort_by(|a, b| a.meta.path.cmp(&b.meta.path));
        let refs: Vec<&CachedNavEntry> = sorted.iter().collect();
        return Arc::new(encode_cache_refs(&refs));
    };
    let slot = NavIndexMemCache::slot_for(mem_cache, &path);
    let (bytes, target_gen) = {
        let mut guard = slot.state.lock().unwrap_or_else(|p| p.into_inner());
        let mut next_map: HashMap<String, CachedNavEntry> = HashMap::with_capacity(entries.len());
        for entry in entries {
            next_map.insert(entry.meta.path.clone(), entry);
        }
        preserve_newer_mutations(&guard, &mut next_map, scan_start_gen);
        guard.entries = next_map;
        guard.loaded = true;
        guard.encoded_ezn1 = None;
        guard.generation = guard.generation.saturating_add(1);
        let bytes = ensure_encoded_ezn1(&mut guard);
        (bytes, guard.generation)
    };
    if persist_sync {
        let _ = flush_slot_sync(&slot, &path, &root, target_gen);
    } else {
        schedule_mem_flush(slot, path, root);
    }
    bytes
}

/// Phase A nav-index loader for `bootstrap_workspace` returning raw `EZN1` binary bytes directly
/// for `EZB2` IPC framing:
/// - Warm in-memory hit: validates stamps in RAM and returns cached `Arc<Vec<u8>>` (`< 1ms`).
/// - Warm disk cache hit: reuses the exact raw `EZN1` bytes read from disk with zero clones or re-encode.
/// - Cold cache on large vaults (`misses > defer_cold_threshold`): returns `DeferredCold` immediately
///   so Phase A paints in `< 25ms` and Phase B extracts `NoteNavMeta` in the same single disk pass.
pub(crate) fn bootstrap_nav_index_ezn1(
    vault: &Vault,
    settings: &Settings,
    mem_cache: &RwLock<NavIndexMemCache>,
    walked_notes: &[(VaultFile, PathBuf, Option<FileStamp>)],
    active_notes: &[NoteText],
    scan_start_gen: u64,
    defer_cold_threshold: usize,
) -> Result<BootstrapNav, VaultError> {
    let root = vault.root();
    let cache_path = cache_path_for(settings, &root).ok();

    let mut note_count = 0usize;
    for (file, _, _) in walked_notes {
        if file.kind == FileKind::Note {
            note_count += 1;
        }
    }

    let Some(path) = cache_path else {
        if note_count > defer_cold_threshold {
            return Ok(BootstrapNav::DeferredCold);
        }
        let targets: Vec<(&VaultFile, &PathBuf, Option<FileStamp>)> = walked_notes
            .iter()
            .filter(|(f, _, _)| f.kind == FileKind::Note)
            .map(|(f, p, s)| (f, p, *s))
            .collect();
        let mut extracted = extract_parallel(&targets)?;
        extracted.sort_by(|a, b| a.meta.path.cmp(&b.meta.path));
        let refs: Vec<&CachedNavEntry> = extracted.iter().collect();
        return Ok(BootstrapNav::Ready(Arc::new(encode_cache_refs(&refs))));
    };

    let slot = NavIndexMemCache::slot_for(mem_cache, &path);

    // 1. Check in-memory cache first (warm process reload or second open).
    let (was_loaded, mem_misses, mem_had_stale) = {
        let mut guard = slot.state.lock().unwrap_or_else(|p| p.into_inner());
        if !guard.loaded
            && guard.generation == scan_start_gen
            && guard.mutation_gen.is_empty()
            && let Some(raw_arc) = guard.encoded_ezn1.clone()
            && validate_ezn1_stamps_sorted(&raw_arc, walked_notes, note_count)
        {
            return Ok(BootstrapNav::Ready(raw_arc));
        }
        if guard.loaded {
            let mut misses: Vec<(&VaultFile, &PathBuf, Option<FileStamp>)> = Vec::new();
            let mut matched = 0usize;
            for (file, real, stamp) in walked_notes {
                if file.kind != FileKind::Note {
                    continue;
                }
                if let Some(live_stamp) = *stamp
                    && let Some(entry) = guard.entries.get(file.path.as_str())
                    && entry.stamp == live_stamp
                {
                    matched += 1;
                    continue;
                }
                misses.push((file, real, *stamp));
            }
            let had_stale = guard.entries.len() != note_count || matched + misses.len() != note_count;
            if misses.is_empty() && !had_stale {
                return Ok(BootstrapNav::Ready(ensure_encoded_ezn1(&mut guard)));
            }
            (true, misses, had_stale)
        } else {
            (false, Vec::new(), false)
        }
    };

    if was_loaded {
        if mem_misses.len() > defer_cold_threshold {
            return Ok(BootstrapNav::DeferredCold);
        }
        let extracted = if mem_misses.is_empty() {
            Vec::new()
        } else {
            extract_parallel(&mem_misses)?
        };
        let bytes = {
            let mut guard = slot.state.lock().unwrap_or_else(|p| p.into_inner());
            if mem_had_stale {
                let present: HashSet<&str> = walked_notes
                    .iter()
                    .filter(|(f, _, _)| f.kind == FileKind::Note)
                    .map(|(f, _, _)| f.path.as_str())
                    .collect();
                let newer_mutated: HashSet<String> = guard
                    .mutation_gen
                    .iter()
                    .filter(|&(_, &g)| g > scan_start_gen)
                    .map(|(k, _)| k.clone())
                    .collect();
                guard
                    .entries
                    .retain(|k, _| present.contains(k.as_str()) || newer_mutated.contains(k));
            }
            for entry in extracted {
                if guard
                    .mutation_gen
                    .get(&entry.meta.path)
                    .is_some_and(|&g| g > scan_start_gen)
                {
                    continue;
                }
                guard.entries.insert(entry.meta.path.clone(), entry);
            }
            guard.encoded_ezn1 = None;
            guard.generation = guard.generation.saturating_add(1);
            ensure_encoded_ezn1(&mut guard)
        };
        schedule_mem_flush(slot, path, root);
        return Ok(BootstrapNav::Ready(bytes));
    }

    // 2. First load in this process: try outside-vault EZN1 disk cache.
    // Fast path: read raw bytes and validate sorted (path, FileStamp) in-place with ZERO heap
    // allocations before touching decode_cache (cuts cold-process warm open from ~5.4ms to <1.5ms!).
    match read_cache_bytes(&path) {
        Ok(raw_bytes) => {
            if validate_ezn1_stamps_sorted(&raw_bytes, walked_notes, note_count) {
                let fast_hit = {
                    let mut guard = slot.state.lock().unwrap_or_else(|p| p.into_inner());
                    if !guard.loaded && guard.generation == scan_start_gen && guard.mutation_gen.is_empty() {
                        let raw_arc = Arc::new(raw_bytes);
                        guard.encoded_ezn1 = Some(Arc::clone(&raw_arc));
                        return Ok(BootstrapNav::Ready(raw_arc));
                    } else if guard.loaded {
                        Some(ensure_encoded_ezn1(&mut guard))
                    } else {
                        None
                    }
                };
                if let Some(bytes) = fast_hit {
                    return Ok(BootstrapNav::Ready(bytes));
                }
            }
            let Some(mut disk_map) = decode_cache(&raw_bytes) else {
                if note_count <= defer_cold_threshold {
                    let targets: Vec<(&VaultFile, &PathBuf, Option<FileStamp>)> = walked_notes
                        .iter()
                        .filter(|(f, _, _)| f.kind == FileKind::Note)
                        .map(|(f, p, s)| (f, p, *s))
                        .collect();
                    let extracted = extract_parallel(&targets)?;
                    let bytes =
                        store_hydrated_nav_entries(vault, settings, mem_cache, extracted, scan_start_gen, false);
                    return Ok(BootstrapNav::Ready(bytes));
                }
                return Ok(BootstrapNav::DeferredCold);
            };
            let mut misses: Vec<(&VaultFile, &PathBuf, Option<FileStamp>)> = Vec::new();
            let mut hit_count = 0usize;
            for (file, real, stamp) in walked_notes {
                if file.kind != FileKind::Note {
                    continue;
                }
                if let Some(live_stamp) = *stamp
                    && let Some(entry) = disk_map.get(file.path.as_str())
                    && entry.stamp == live_stamp
                {
                    hit_count += 1;
                    continue;
                }
                misses.push((file, real, *stamp));
            }
            let had_stale = disk_map.len() != note_count || hit_count + misses.len() != note_count;

            if misses.len() > defer_cold_threshold {
                return Ok(BootstrapNav::DeferredCold);
            }

            // 100% warm cache hit: reuse raw disk EZN1 bytes directly with zero clones or re-encode!
            if misses.is_empty() && !had_stale {
                let (bytes, needs_flush) = {
                    let mut guard = slot.state.lock().unwrap_or_else(|p| p.into_inner());
                    if !guard.loaded && guard.generation == scan_start_gen && guard.mutation_gen.is_empty() {
                        let raw_arc = Arc::new(raw_bytes);
                        guard.entries = disk_map;
                        guard.encoded_ezn1 = Some(Arc::clone(&raw_arc));
                        guard.loaded = true;
                        (raw_arc, false)
                    } else if !guard.loaded {
                        preserve_newer_mutations(&guard, &mut disk_map, scan_start_gen);
                        guard.entries = disk_map;
                        guard.loaded = true;
                        guard.encoded_ezn1 = None;
                        guard.generation = guard.generation.saturating_add(1);
                        (ensure_encoded_ezn1(&mut guard), true)
                    } else {
                        (ensure_encoded_ezn1(&mut guard), false)
                    }
                };
                if needs_flush {
                    schedule_mem_flush(slot, path, root);
                }
                return Ok(BootstrapNav::Ready(bytes));
            }

            // Small delta: move hits out of `disk_map` with zero clones via `.remove()`,
            // extract only misses in parallel, and schedule async persistence.
            let mut merged: HashMap<String, CachedNavEntry> = HashMap::with_capacity(note_count);
            for (file, _, stamp) in walked_notes {
                if file.kind != FileKind::Note {
                    continue;
                }
                if let Some(live_stamp) = *stamp
                    && let Some(entry) = disk_map.get(file.path.as_str())
                    && entry.stamp == live_stamp
                    && let Some(owned) = disk_map.remove(file.path.as_str())
                {
                    merged.insert(owned.meta.path.clone(), owned);
                }
            }
            if !misses.is_empty() {
                for entry in extract_parallel(&misses)? {
                    merged.insert(entry.meta.path.clone(), entry);
                }
            }
            let bytes = {
                let mut guard = slot.state.lock().unwrap_or_else(|p| p.into_inner());
                preserve_newer_mutations(&guard, &mut merged, scan_start_gen);
                guard.entries = merged;
                guard.loaded = true;
                guard.encoded_ezn1 = None;
                guard.generation = guard.generation.saturating_add(1);
                ensure_encoded_ezn1(&mut guard)
            };
            schedule_mem_flush(slot, path, root);
            Ok(BootstrapNav::Ready(bytes))
        }
        Err(_) => {
            // Cold cache: seed active-tab notes already read in Phase A so Phase B doesn't re-read them,
            // and defer full-vault extraction to Phase B's single parallel pass!
            if !active_notes.is_empty() {
                let mut stamp_by_path: HashMap<&str, (&VaultFile, Option<FileStamp>)> =
                    HashMap::with_capacity(active_notes.len());
                for (file, _, stamp) in walked_notes {
                    if file.kind == FileKind::Note
                        && active_notes.iter().any(|n| n.path == file.path)
                    {
                        stamp_by_path.insert(file.path.as_str(), (file, *stamp));
                    }
                }
                let mut guard = slot.state.lock().unwrap_or_else(|p| p.into_inner());
                for note in active_notes {
                    if guard
                        .mutation_gen
                        .get(&note.path)
                        .is_some_and(|&g| g > scan_start_gen)
                    {
                        continue;
                    }
                    if let Some((file, Some(stamp))) = stamp_by_path.get(note.path.as_str()) {
                        let meta = extract_note_nav_meta(
                            &note.path,
                            &note.text,
                            file.modified.unwrap_or_else(|| stamp.modified_ms()),
                            file.size.unwrap_or(stamp.size),
                        );
                        guard.entries.insert(note.path.clone(), CachedNavEntry { stamp: *stamp, meta });
                    }
                }
            }
            if note_count <= defer_cold_threshold {
                let targets: Vec<(&VaultFile, &PathBuf, Option<FileStamp>)> = walked_notes
                    .iter()
                    .filter(|(f, _, _)| f.kind == FileKind::Note)
                    .map(|(f, p, s)| (f, p, *s))
                    .collect();
                let extracted = extract_parallel(&targets)?;
                let bytes =
                    store_hydrated_nav_entries(vault, settings, mem_cache, extracted, scan_start_gen, false);
                return Ok(BootstrapNav::Ready(bytes));
            }
            Ok(BootstrapNav::DeferredCold)
        }
    }
}

/// Phase B single-pass hydration for `read_vault_notes_binary`:
/// - If Phase A already delivered warm nav metadata (`mem_cache.loaded == true`), reads remaining
///   note bodies only and returns `nav_ezn1 = None`.
/// - If Phase A deferred cold nav extraction, extracts `NoteNavMeta` in the EXACT SAME single
///   parallel disk read pass as reading note bodies, caches & persists `EZN1` asynchronously, and
///   returns `nav_ezn1 = Some(bytes)` so JS receives both bodies and nav metadata in one `EZB2` frame!
pub(crate) type HydratedNotesNav = (Vec<NoteText>, Option<Arc<Vec<u8>>>);

pub(crate) fn hydrate_notes_and_nav_ezn1(
    vault: &Vault,
    settings: &Settings,
    mem_cache: &RwLock<NavIndexMemCache>,
    excluded: &HashSet<&str>,
) -> Result<HydratedNotesNav, VaultError> {
    let root = vault.root();
    let cache_path = cache_path_for(settings, &root).ok();
    let (already_loaded, scan_start_gen) = cache_path
        .as_deref()
        .map(|p| {
            let slot = NavIndexMemCache::slot_for(mem_cache, p);
            let guard = slot.state.lock().unwrap_or_else(|e| e.into_inner());
            (guard.loaded || guard.encoded_ezn1.is_some(), guard.generation)
        })
        .unwrap_or((false, 0));

    if already_loaded {
        let notes = vault.read_notes_excluding(excluded)?;
        return Ok((notes, None));
    }

    // Cold path: use the stamp from each opened note rather than statting
    // every file (including attachments) again before the guarded read.
    let walked = vault.note_read_targets(excluded)?;
    let (notes, mut extracted) =
        Vault::read_notes_and_extract_from_walked(&walked, excluded, |file, text, stamp| {
            let meta = extract_note_nav_meta(
                &file.path,
                text,
                file.modified.unwrap_or_else(|| stamp.modified_ms()),
                file.size.unwrap_or(stamp.size),
            );
            CachedNavEntry { stamp, meta }
        });

    // Merge the few excluded active-tab notes (seeded during Phase A, or extracted on demand if missing).
    if !excluded.is_empty() {
        let seeded: HashMap<String, CachedNavEntry> = cache_path
            .as_deref()
            .map(|p| {
                let slot = NavIndexMemCache::slot_for(mem_cache, p);
                let guard = slot.state.lock().unwrap_or_else(|e| e.into_inner());
                excluded
                    .iter()
                    .filter_map(|&path| guard.entries.get(path).map(|e| (path.to_owned(), e.clone())))
                    .collect()
            })
            .unwrap_or_default();

        for (file, real, stamp) in &walked {
            if file.kind != FileKind::Note || !excluded.contains(file.path.as_str()) {
                continue;
            }
            if let Some(hit) = seeded.get(file.path.as_str())
                && stamp.is_none_or(|live| live == hit.stamp)
            {
                extracted.push(hit.clone());
            } else if let Some((text, live_stamp)) = vault::read_verified_note_with_stamp(real) {
                let s = stamp.unwrap_or(live_stamp);
                let meta = extract_note_nav_meta(
                    &file.path,
                    &text,
                    file.modified.unwrap_or_else(|| s.modified_ms()),
                    file.size.unwrap_or(s.size),
                );
                extracted.push(CachedNavEntry { stamp: s, meta });
            }
        }
    }

    let bytes = store_hydrated_nav_entries(vault, settings, mem_cache, extracted, scan_start_gen, false);
    Ok((notes, Some(bytes)))
}

/// Loads cached summaries for `walked_notes`, extracts only missing or stale `(mtime_secs, mtime_nanos, ino, size)`
/// entries in parallel via `std::thread::scope`, and atomically persists the updated cache
/// strictly outside the vault.
pub(crate) fn build_or_load_nav_index_with_cache(
    vault: &Vault,
    settings: &Settings,
    mem_cache: &RwLock<NavIndexMemCache>,
    walked_notes: &[(VaultFile, PathBuf, Option<FileStamp>)],
    scan_start_gen: u64,
    persist_sync: bool,
) -> Result<(Vec<NoteNavMeta>, Arc<Vec<u8>>), VaultError> {
    let root = vault.root();
    let cache_path = cache_path_for(settings, &root).ok();

    let mut note_count = 0usize;
    for (file, _, _) in walked_notes {
        if file.kind == FileKind::Note {
            note_count += 1;
        }
    }

    let Some(path) = cache_path else {
        let targets: Vec<(&VaultFile, &PathBuf, Option<FileStamp>)> = walked_notes
            .iter()
            .filter(|(f, _, _)| f.kind == FileKind::Note)
            .map(|(f, p, s)| (f, p, *s))
            .collect();
        let mut extracted = extract_parallel(&targets)?;
        extracted.sort_by(|a, b| a.meta.path.cmp(&b.meta.path));
        let refs: Vec<&CachedNavEntry> = extracted.iter().collect();
        let bytes = Arc::new(encode_cache_refs(&refs));
        return Ok((extracted.into_iter().map(|e| e.meta).collect(), bytes));
    };

    let slot = NavIndexMemCache::slot_for(mem_cache, &path);

    let maybe_mem_map = {
        let mut guard = slot.state.lock().unwrap_or_else(|p| p.into_inner());
        if guard.loaded {
            let mut all_hit = guard.entries.len() == note_count;
            if all_hit {
                for (file, _, stamp) in walked_notes {
                    if file.kind != FileKind::Note {
                        continue;
                    }
                    if !stamp
                        .is_some_and(|s| guard.entries.get(file.path.as_str()).is_some_and(|e| e.stamp == s))
                    {
                        all_hit = false;
                        break;
                    }
                }
            }
            if all_hit {
                let bytes = ensure_encoded_ezn1(&mut guard);
                let mut metas: Vec<NoteNavMeta> = guard.entries.values().map(|e| e.meta.clone()).collect();
                metas.sort_by(|a, b| a.path.cmp(&b.path));
                return Ok((metas, bytes));
            }
            Some(guard.entries.clone())
        } else {
            None
        }
    };

    let mut cached_map: HashMap<String, CachedNavEntry> = match maybe_mem_map {
        Some(map) => map,
        None => read_cache_file(&path).ok().unwrap_or_default(),
    };

    let mut hits: Vec<CachedNavEntry> = Vec::with_capacity(note_count);
    let mut misses: Vec<(&VaultFile, &PathBuf, Option<FileStamp>)> = Vec::new();

    for (file, real, stamp) in walked_notes {
        if file.kind != FileKind::Note {
            continue;
        }
        if let Some(live_stamp) = *stamp
            && cached_map
                .get(file.path.as_str())
                .is_some_and(|e| e.stamp == live_stamp)
            && let Some(entry) = cached_map.remove(file.path.as_str())
        {
            hits.push(entry);
            continue;
        }
        misses.push((file, real, *stamp));
    }

    let had_stale = !cached_map.is_empty();
    let dirty = !misses.is_empty() || had_stale;

    if !misses.is_empty() {
        hits.extend(extract_parallel(&misses)?);
    }

    let (metas, bytes, target_gen, should_persist) = {
        let mut guard = slot.state.lock().unwrap_or_else(|p| p.into_inner());
        let mut next_map: HashMap<String, CachedNavEntry> = HashMap::with_capacity(hits.len());
        for entry in hits {
            next_map.insert(entry.meta.path.clone(), entry);
        }
        // Preserve any concurrent incremental upsert or deletion that arrived after `scan_start_gen`.
        let had_concurrent = guard.generation > scan_start_gen;
        preserve_newer_mutations(&guard, &mut next_map, scan_start_gen);
        guard.entries = next_map;
        guard.loaded = true;
        guard.encoded_ezn1 = None;
        let should_persist = dirty || had_concurrent;
        if should_persist {
            guard.generation = guard.generation.saturating_add(1);
        }
        let bytes = ensure_encoded_ezn1(&mut guard);
        let mut metas: Vec<NoteNavMeta> = guard.entries.values().map(|e| e.meta.clone()).collect();
        metas.sort_by(|a, b| a.path.cmp(&b.path));
        (metas, bytes, guard.generation, should_persist)
    };

    if should_persist {
        if persist_sync {
            let _ = flush_slot_sync(&slot, &path, &root, target_gen);
        } else {
            schedule_mem_flush(slot, path, root);
        }
    }

    Ok((metas, bytes))
}

#[cfg(test)]
pub(crate) fn build_or_load_nav_index(
    vault: &Vault,
    settings: &Settings,
    walked_notes: &[(VaultFile, PathBuf, Option<FileStamp>)],
    persist_sync: bool,
) -> Result<Vec<NoteNavMeta>, VaultError> {
    let scan_start_gen = current_generation(vault, settings, default_mem_cache());
    build_or_load_nav_index_with_cache(
        vault,
        settings,
        default_mem_cache(),
        walked_notes,
        scan_start_gen,
        persist_sync,
    )
    .map(|(metas, _)| metas)
}

/// Walks the vault once and builds/loads its `NoteNavMeta` summary index.
#[cfg(test)]
pub fn read_vault_nav_index(vault: &Vault, settings: &Settings) -> Result<Vec<NoteNavMeta>, VaultError> {
    let scan_start_gen = current_generation(vault, settings, default_mem_cache());
    let (entries, _) = vault.walk_with_paths(false)?;
    build_or_load_nav_index_with_cache(
        vault,
        settings,
        default_mem_cache(),
        &entries,
        scan_start_gen,
        true,
    )
    .map(|(metas, _)| metas)
}

/// Walks the vault once and returns raw `EZN1` binary bytes from `NavIndexMemCache` for binary IPC.
pub(crate) fn read_vault_nav_index_ezn1(
    vault: &Vault,
    settings: &Settings,
    mem_cache: &RwLock<NavIndexMemCache>,
) -> Result<Arc<Vec<u8>>, VaultError> {
    let scan_start_gen = current_generation(vault, settings, mem_cache);
    let (entries, _) = vault.walk_with_paths(false)?;
    build_or_load_nav_index_with_cache(vault, settings, mem_cache, &entries, scan_start_gen, false)
        .map(|(_, bytes)| bytes)
}

/// Incrementally upserts/removes entries in `NavIndexMemCache` (`< 0.5ms`) and either flushes
/// synchronously (`persist_sync = true`) or coalesces an async outside-vault disk write (`false`).
pub fn update_nav_index_entries_cached(
    vault: &Vault,
    settings: &Settings,
    mem_cache: &RwLock<NavIndexMemCache>,
    upserts: Vec<NoteNavMeta>,
    removed: Vec<String>,
    persist_sync: bool,
) -> io::Result<()> {
    let root = vault.root();
    let path = cache_path_for(settings, &root)?;

    let mut prepared_upserts: Vec<CachedNavEntry> = Vec::with_capacity(upserts.len());
    for mut entry in upserts {
        if vault::plain_path(&entry.path, FileKind::Note).is_err() {
            continue;
        }
        let Ok(stamp) = vault.note_stamp(&entry.path) else {
            continue;
        };
        entry.modified = stamp.modified_ms();
        entry.size = stamp.size;
        if entry.excerpt.chars().count() > MAX_EXCERPT_CHARS {
            entry.excerpt = truncate_excerpt(&entry.excerpt);
        }
        if let Some(title) = entry.title.take() {
            let trimmed = title.trim();
            if !trimmed.is_empty() {
                entry.title = Some(take_chars(trimmed, MAX_TITLE_CHARS));
            }
        }
        if entry.props.len() > MAX_PROPS {
            entry.props.truncate(MAX_PROPS);
        }
        prepared_upserts.push(CachedNavEntry { stamp, meta: entry });
    }
    let valid_removed: Vec<String> = removed
        .into_iter()
        .filter(|del| vault::plain_path(del, FileKind::Note).is_ok())
        .collect();

    let slot = NavIndexMemCache::slot_for(mem_cache, &path);

    // Load cache into memory once if not decoded yet (outside lock, preferring already-cached RAM bytes).
    let (needs_load, seed_start_gen, ram_ezn1) = {
        let guard = slot.state.lock().unwrap_or_else(|p| p.into_inner());
        (!guard.loaded, guard.generation, guard.encoded_ezn1.clone())
    };
    let disk_seed = if needs_load {
        ram_ezn1
            .as_deref()
            .and_then(|bytes| decode_cache(bytes))
            .or_else(|| read_cache_file(&path).ok())
    } else {
        None
    };

    let (target_gen, should_flush) = {
        let mut guard = slot.state.lock().unwrap_or_else(|p| p.into_inner());
        if !guard.loaded
            && let Some(mut seed) = disk_seed
        {
            preserve_newer_mutations(&guard, &mut seed, seed_start_gen);
            for (k, v) in guard.entries.drain() {
                seed.entry(k).or_insert(v);
            }
            guard.entries = seed;
            guard.loaded = true;
        }
        guard.generation = guard.generation.saturating_add(1);
        let next_gen = guard.generation;
        for del in valid_removed {
            guard.entries.remove(&del);
            guard.mutation_gen.insert(del, next_gen);
        }
        for cached in prepared_upserts {
            let key = cached.meta.path.clone();
            guard.entries.insert(key.clone(), cached);
            guard.mutation_gen.insert(key, next_gen);
        }
        guard.encoded_ezn1 = None;
        // Never persist a partial 1-entry cache file before the full vault index is loaded;
        // mutations stay staged in `guard.entries` + `guard.mutation_gen` so the cold scan
        // merges and persists the complete index without clobbering or truncating the vault.
        (next_gen, guard.loaded)
    };

    if should_flush {
        if persist_sync {
            flush_slot_sync(&slot, &path, &root, target_gen)?;
        } else {
            schedule_mem_flush(slot, path, root);
        }
    }
    Ok(())
}

/// Incrementally upserts/removes entries in the outside-vault stamp cache without rescanning,
/// always stat-ing the real file on disk so Rust records the true filesystem stamp rather than
/// trusting frontend wall-clock timestamps.
#[cfg(test)]
pub fn update_nav_index_entries(
    vault: &Vault,
    settings: &Settings,
    upserts: Vec<NoteNavMeta>,
    removed: Vec<String>,
) -> io::Result<()> {
    update_nav_index_entries_cached(vault, settings, default_mem_cache(), upserts, removed, true)
}

fn extract_parallel(
    misses: &[(&VaultFile, &PathBuf, Option<FileStamp>)],
) -> Result<Vec<CachedNavEntry>, VaultError> {
    let extract_chunk = |chunk: &[(&VaultFile, &PathBuf, Option<FileStamp>)]| -> Vec<CachedNavEntry> {
        chunk
            .iter()
            .filter_map(|(file, real, stamp)| {
                let (text, live_stamp) = vault::read_verified_note_with_stamp(real)?;
                let resolved_stamp = (*stamp).unwrap_or(live_stamp);
                let meta = extract_note_nav_meta(
                    &file.path,
                    &text,
                    file.modified.unwrap_or_else(|| resolved_stamp.modified_ms()),
                    file.size.unwrap_or(resolved_stamp.size),
                );
                Some(CachedNavEntry {
                    stamp: resolved_stamp,
                    meta,
                })
            })
            .collect()
    };

    let budget = (misses.len() / 64).min(8);
    let workers = if budget < 2 {
        1
    } else {
        std::thread::available_parallelism()
            .map_or(1, usize::from)
            .min(budget)
    };

    if workers == 1 {
        return Ok(extract_chunk(misses));
    }

    std::thread::scope(|scope| {
        let chunk_size = misses.len().div_ceil(workers);
        let jobs: Vec<_> = misses
            .chunks(chunk_size)
            .map(|chunk| {
                (
                    chunk,
                    std::thread::Builder::new().spawn_scoped(scope, move || extract_chunk(chunk)),
                )
            })
            .collect();
        let mut out = Vec::with_capacity(misses.len());
        for (chunk, job) in jobs {
            match job {
                Ok(handle) => match handle.join() {
                    Ok(extracted) => out.extend(extracted),
                    Err(_) => {
                        return Err(VaultError::Io(io::Error::other(
                            "nav index extractor worker panicked",
                        )));
                    }
                },
                Err(_) => out.extend(extract_chunk(chunk)),
            }
        }
        Ok(out)
    })
}

/// Pure single-pass extractor mirrored identically in `src/lib/navigator/extractMeta.ts`.
pub fn extract_note_nav_meta(path: &str, text: &str, modified: u64, size: u64) -> NoteNavMeta {
    let source = text.strip_prefix('\u{FEFF}').unwrap_or(text);
    let (fm_entries, body) = match split_frontmatter(source) {
        Some((header, body_slice)) => match parse_frontmatter_entries(header) {
            Some(entries) => (entries, body_slice),
            None => (Vec::new(), source),
        },
        None => (Vec::new(), source),
    };

    let mut title: Option<String> = None;
    let mut is_periodic = false;
    let mut tags: Vec<String> = Vec::new();
    let mut seen_tags: HashSet<String> = HashSet::new();
    let mut props: Vec<(String, String)> = Vec::new();
    let mut raw_cover: Option<String> = None;
    // Priority slots filled in a single pass:
    // cover: [cover, image, thumbnail, thumb, banner]
    // date:  [createdat, created_at, created, addedat, date]
    let mut cover_slots: [Option<&str>; 5] = [None; 5];
    let mut date_slots: [Option<&str>; 5] = [None; 5];

    for (key, value) in &fm_entries {
        let is_tag_key = key.eq_ignore_ascii_case("tags") || key.eq_ignore_ascii_case("tag");
        let is_css_key = key.eq_ignore_ascii_case("cssclasses") || key.eq_ignore_ascii_case("cssclass");

        if title.is_none()
            && key.eq_ignore_ascii_case("title")
            && let FmValue::Scalar(s) = value
        {
            let trimmed = s.trim();
            if !trimmed.is_empty() {
                title = Some(take_chars(trimmed, MAX_TITLE_CHARS));
            }
        }
        if !is_periodic && key.eq_ignore_ascii_case("period") && !value.is_empty() {
            is_periodic = true;
        }
        if is_tag_key || is_css_key {
            let mut check_periodic = |raw: &str| {
                let norm = raw.trim().trim_start_matches('#');
                if norm.eq_ignore_ascii_case("daily")
                    || norm.eq_ignore_ascii_case("weekly")
                    || norm.eq_ignore_ascii_case("monthly")
                    || norm.eq_ignore_ascii_case("quarterly")
                    || norm.eq_ignore_ascii_case("yearly")
                {
                    is_periodic = true;
                }
            };
            match value {
                FmValue::Scalar(s) => {
                    for part in s.split(|c: char| c.is_whitespace() || c == ',') {
                        if !part.is_empty() {
                            check_periodic(part);
                        }
                    }
                }
                FmValue::List(items) => {
                    for item in items {
                        check_periodic(item);
                    }
                }
            }
        }
        if is_tag_key {
            match value {
                FmValue::Scalar(s) => {
                    for part in s.split(|c: char| c.is_whitespace() || c == ',') {
                        push_tag_if_valid(part, &mut tags, &mut seen_tags);
                    }
                }
                FmValue::List(items) => {
                    for item in items {
                        push_tag_if_valid(item, &mut tags, &mut seen_tags);
                    }
                }
            }
        }
        if let FmValue::Scalar(val) = value {
            if cover_slots[0].is_none() && key.eq_ignore_ascii_case("cover") {
                cover_slots[0] = Some(val.as_str());
            } else if cover_slots[1].is_none() && key.eq_ignore_ascii_case("image") {
                cover_slots[1] = Some(val.as_str());
            } else if cover_slots[2].is_none() && key.eq_ignore_ascii_case("thumbnail") {
                cover_slots[2] = Some(val.as_str());
            } else if cover_slots[3].is_none() && key.eq_ignore_ascii_case("thumb") {
                cover_slots[3] = Some(val.as_str());
            } else if cover_slots[4].is_none() && key.eq_ignore_ascii_case("banner") {
                cover_slots[4] = Some(val.as_str());
            }

            if date_slots[0].is_none() && key.eq_ignore_ascii_case("createdat") {
                date_slots[0] = Some(val.as_str());
            } else if date_slots[1].is_none() && key.eq_ignore_ascii_case("created_at") {
                date_slots[1] = Some(val.as_str());
            } else if date_slots[2].is_none() && key.eq_ignore_ascii_case("created") {
                date_slots[2] = Some(val.as_str());
            } else if date_slots[3].is_none() && key.eq_ignore_ascii_case("addedat") {
                date_slots[3] = Some(val.as_str());
            } else if date_slots[4].is_none() && key.eq_ignore_ascii_case("date") {
                date_slots[4] = Some(val.as_str());
            }
        }
        if props.len() < MAX_PROPS && !is_tag_key {
            let formatted = match value {
                FmValue::Scalar(s) => {
                    let trimmed = s.trim();
                    if trimmed.is_empty() {
                        None
                    } else {
                        Some(take_chars(trimmed, MAX_PROP_VALUE_CHARS))
                    }
                }
                FmValue::List(items) => {
                    let clean: Vec<&str> = items
                        .iter()
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                        .take(MAX_PROP_LIST_ITEMS)
                        .collect();
                    if clean.is_empty() {
                        None
                    } else {
                        Some(take_chars(&clean.join(", "), MAX_PROP_VALUE_CHARS))
                    }
                }
            };
            if let Some(val) = formatted {
                props.push((key.clone(), val));
            }
        }
    }

    let fm_tag_count = tags.len().min(u16::MAX as usize) as u16;

    // Cover from frontmatter in strict priority order.
    for val in cover_slots.into_iter().flatten() {
        if let Some(clean) = normalize_cover_target(val, false) {
            raw_cover = Some(clean);
            break;
        }
    }

    // Creation date from frontmatter in strict priority order.
    let mut fm_created_ms: Option<i64> = None;
    let mut fm_created_day: Option<String> = None;
    let date_limit = if is_periodic { 4 } else { 5 };
    for val in date_slots[..date_limit].iter().flatten() {
        if let Some((ms, day)) = parse_fm_date(val) {
            fm_created_ms = ms;
            fm_created_day = Some(day);
            break;
        }
    }

    // Single-pass body scanner: fenced code, display math, comments, tasks, cover embed,
    // inline #tags, and stripped excerpt.
    let mut fence: Option<(char, usize)> = None;
    let mut in_math = false;
    let mut in_html_comment = false;
    let mut in_obs_comment = false;
    let mut tasks_total: u16 = 0;
    let mut tasks_open: u16 = 0;
    let mut excerpt_buf = String::with_capacity(256);
    let mut excerpt_chars: usize = 0;

    for raw_line in body.split('\n') {
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);

        if let Some((f_char, f_len)) = fence {
            if is_closing_fence(line, f_char, f_len) {
                fence = None;
            }
            continue;
        }

        if in_math {
            if line.trim().ends_with("$$") {
                in_math = false;
            }
            continue;
        }

        if let Some(opened) = open_fence(line) {
            fence = Some(opened);
            continue;
        }

        let trimmed_raw = line.trim();
        if let Some(after_open) = trimmed_raw.strip_prefix("$$") {
            if !after_open.contains("$$") {
                in_math = true;
            }
            continue;
        }

        let clean_line = strip_comments_line(line, &mut in_html_comment, &mut in_obs_comment);
        let clean_line = strip_inline_formatting(&clean_line);
        if clean_line.trim().is_empty() {
            continue;
        }

        // 1. GFM task list item count.
        if let Some(is_open) = parse_task_line(&clean_line) {
            tasks_total = tasks_total.saturating_add(1);
            if is_open {
                tasks_open = tasks_open.saturating_add(1);
            }
        }

        // 2. First body image embed as cover if frontmatter didn't supply one.
        if raw_cover.is_none()
            && let Some(cover) = find_first_image_embed(&clean_line)
        {
            raw_cover = Some(cover);
        }

        // 3. Inline #tags (masked against inline code, URLs, wikilinks, and markdown link destinations).
        if clean_line.contains('#') {
            extract_inline_tags(&clean_line, &mut tags, &mut seen_tags);
        }

        // 4. Clean excerpt accumulation (stop once past accumulation limit).
        if excerpt_chars < EXCERPT_ACCUM_LIMIT && !is_horizontal_rule(&clean_line) {
            let piece = strip_line_for_excerpt(&clean_line);
            if !piece.is_empty() {
                if !excerpt_buf.is_empty() {
                    excerpt_buf.push(' ');
                    excerpt_chars += 1;
                }
                excerpt_chars += piece.chars().count();
                excerpt_buf.push_str(&piece);
            }
        }
    }

    let excerpt = truncate_excerpt(&excerpt_buf);

    NoteNavMeta {
        path: path.to_owned(),
        modified,
        size,
        title,
        fm_created_ms,
        fm_created_day,
        excerpt,
        raw_cover,
        tags,
        fm_tag_count,
        props,
        tasks_total,
        tasks_open,
    }
}

#[derive(Debug, Clone)]
enum FmValue {
    Scalar(String),
    List(Vec<String>),
}

impl FmValue {
    fn is_empty(&self) -> bool {
        match self {
            Self::Scalar(s) => s.trim().is_empty(),
            Self::List(items) => items.iter().all(|s| s.trim().is_empty()),
        }
    }
}

fn split_frontmatter(source: &str) -> Option<(&str, &str)> {
    let first_nl = if source.starts_with("---\n") {
        3
    } else if source.starts_with("---\r\n") {
        4
    } else {
        return None;
    };
    let mut pos = first_nl + 1;
    let bytes = source.as_bytes();
    while pos <= bytes.len() {
        let line_end = source[pos..]
            .find('\n')
            .map_or(bytes.len(), |rel| pos + rel);
        let line_end_no_cr = if line_end > pos && bytes[line_end - 1] == b'\r' {
            line_end - 1
        } else {
            line_end
        };
        let line = &source[pos..line_end_no_cr];
        if let Some(rest) = line.strip_prefix("---")
            && rest.bytes().all(|b| b == b' ' || b == b'\t')
        {
            let header = if pos > first_nl + 1 {
                let end = if bytes[pos - 1] == b'\n' && pos >= 2 && bytes[pos - 2] == b'\r' {
                    pos - 2
                } else {
                    pos - 1
                };
                &source[first_nl + 1..end]
            } else {
                ""
            };
            let body_start = if line_end == bytes.len() {
                bytes.len()
            } else {
                line_end + 1
            };
            return Some((header, &source[body_start..]));
        }
        if line_end == bytes.len() {
            break;
        }
        pos = line_end + 1;
    }
    None
}

fn parse_frontmatter_entries(header: &str) -> Option<Vec<(String, FmValue)>> {
    let mut entries: Vec<(String, FmValue)> = Vec::new();
    let lines: Vec<&str> = header
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
        .collect();
    let mut i = 0;

    while i < lines.len() {
        let line = lines[i];
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            i += 1;
            continue;
        }
        if line.starts_with(' ') || line.starts_with('\t') {
            // Indented continuation belonging to previous key.
            if let Some((_, last_val)) = entries.last_mut()
                && let Some(item_raw) = trimmed.strip_prefix('-')
                && (item_raw.is_empty()
                    || item_raw.starts_with(' ')
                    || item_raw.starts_with('\t'))
            {
                let item = parse_yaml_scalar(item_raw.trim())?;
                match last_val {
                    FmValue::List(items) => {
                        if let Some(v) = item {
                            items.push(v);
                        }
                    }
                    FmValue::Scalar(s) if s.is_empty() => {
                        let mut items = Vec::new();
                        if let Some(v) = item {
                            items.push(v);
                        }
                        *last_val = FmValue::List(items);
                    }
                    _ => {}
                }
            }
            i += 1;
            continue;
        }

        // Top-level key: value
        if trimmed.starts_with('-') || trimmed.starts_with('[') || trimmed.starts_with('{') {
            return None;
        }
        let colon = line.find(':')?;
        let after_colon = &line[colon + 1..];
        if !after_colon.is_empty() && !after_colon.starts_with(' ') && !after_colon.starts_with('\t') {
            return None;
        }
        let key = line[..colon].trim();
        if key.is_empty() || key.contains(['[', ']', '{', '}']) {
            return None;
        }
        let rest = after_colon.trim();

        if rest.is_empty() {
            entries.push((key.to_owned(), FmValue::Scalar(String::new())));
            i += 1;
            continue;
        }

        if matches!(rest, "|" | "|-" | "|+" | ">" | ">-" | ">+") {
            let mut parts: Vec<&str> = Vec::new();
            i += 1;
            while i < lines.len() {
                let next_line = lines[i];
                if next_line.trim().is_empty() {
                    i += 1;
                    continue;
                }
                if !next_line.starts_with(' ') && !next_line.starts_with('\t') {
                    break;
                }
                parts.push(next_line.trim());
                i += 1;
            }
            entries.push((key.to_owned(), FmValue::Scalar(parts.join(" "))));
            continue;
        }

        if rest.starts_with('[') {
            let items = parse_yaml_flow_list(rest)?;
            entries.push((key.to_owned(), FmValue::List(items)));
            i += 1;
            continue;
        }

        if rest.starts_with('{') {
            if !is_valid_flow_map(rest) {
                return None;
            }
            i += 1;
            continue;
        }

        let scalar = parse_yaml_scalar(rest)?;
        entries.push((key.to_owned(), FmValue::Scalar(scalar.unwrap_or_default())));
        i += 1;
    }

    Some(entries)
}

fn parse_yaml_flow_list(raw: &str) -> Option<Vec<String>> {
    let trimmed = raw.trim();
    // Strip optional trailing comment outside quotes.
    let inner_end = find_flow_list_end(trimmed)?;
    let inner = &trimmed[1..inner_end];
    let mut items = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    let mut escaped = false;

    for ch in inner.chars() {
        if let Some(q) = quote {
            if q == '"' && escaped {
                cur.push('\\');
                cur.push(ch);
                escaped = false;
                continue;
            }
            if q == '"' && ch == '\\' {
                escaped = true;
                continue;
            }
            if ch == q {
                quote = None;
                cur.push(ch);
            } else {
                cur.push(ch);
            }
        } else if ch == '"' || ch == '\'' {
            quote = Some(ch);
            cur.push(ch);
        } else if ch == ',' {
            if let Some(v) = parse_yaml_scalar(cur.trim())? {
                items.push(v);
            }
            cur.clear();
        } else {
            cur.push(ch);
        }
    }
    if quote.is_some() {
        return None;
    }
    if !cur.trim().is_empty()
        && let Some(v) = parse_yaml_scalar(cur.trim())?
    {
        items.push(v);
    }
    Some(items)
}

fn is_valid_flow_map(trimmed: &str) -> bool {
    let mut quote: Option<char> = None;
    let mut escaped = false;
    let mut depth = 0usize;
    for (idx, ch) in trimmed.char_indices() {
        if let Some(q) = quote {
            if q == '"' && escaped {
                escaped = false;
            } else if q == '"' && ch == '\\' {
                escaped = true;
            } else if ch == q {
                quote = None;
            }
        } else if ch == '"' || ch == '\'' {
            quote = Some(ch);
        } else if ch == '{' {
            depth += 1;
        } else if ch == '}' {
            depth = depth.saturating_sub(1);
            if depth == 0 {
                let tail = trimmed[idx + 1..].trim();
                return tail.is_empty() || tail.starts_with('#');
            }
        }
    }
    false
}

fn find_flow_list_end(trimmed: &str) -> Option<usize> {
    let mut quote: Option<char> = None;
    let mut escaped = false;
    for (idx, ch) in trimmed.char_indices() {
        if idx == 0 {
            continue;
        }
        if let Some(q) = quote {
            if q == '"' && escaped {
                escaped = false;
            } else if q == '"' && ch == '\\' {
                escaped = true;
            } else if ch == q {
                quote = None;
            }
        } else if ch == '"' || ch == '\'' {
            quote = Some(ch);
        } else if ch == ']' {
            let tail = trimmed[idx + 1..].trim();
            if tail.is_empty() || tail.starts_with('#') {
                return Some(idx);
            }
            return None;
        }
    }
    None
}

fn parse_yaml_scalar(raw: &str) -> Option<Option<String>> {
    let s = raw.trim();
    if s.is_empty() {
        return Some(None);
    }
    if let Some(rest) = s.strip_prefix('"') {
        let mut out = String::new();
        let mut escaped = false;
        let mut closed = false;
        let mut chars = rest.chars();
        while let Some(ch) = chars.next() {
            if escaped {
                out.push(match ch {
                    'n' => '\n',
                    't' => '\t',
                    'r' => '\r',
                    other => other,
                });
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                closed = true;
                let tail = chars.as_str().trim();
                if !tail.is_empty() && !tail.starts_with('#') {
                    return None;
                }
                break;
            } else {
                out.push(ch);
            }
        }
        if !closed {
            return None;
        }
        return Some(Some(out));
    }
    if let Some(rest) = s.strip_prefix('\'') {
        let mut out = String::new();
        let mut closed = false;
        let mut chars = rest.chars().peekable();
        while let Some(ch) = chars.next() {
            if ch == '\'' {
                if chars.peek() == Some(&'\'') {
                    chars.next();
                    out.push('\'');
                } else {
                    closed = true;
                    let tail: String = chars.collect();
                    let t = tail.trim();
                    if !t.is_empty() && !t.starts_with('#') {
                        return None;
                    }
                    break;
                }
            } else {
                out.push(ch);
            }
        }
        if !closed {
            return None;
        }
        return Some(Some(out));
    }

    // Unquoted scalar: strip inline comment preceded by whitespace.
    let mut cut = s.len();
    let bytes = s.as_bytes();
    for idx in 1..bytes.len() {
        if bytes[idx] == b'#' && (bytes[idx - 1] == b' ' || bytes[idx - 1] == b'\t') {
            cut = idx;
            break;
        }
    }
    let val = s[..cut].trim();
    if val.is_empty() || val.eq_ignore_ascii_case("null") || val == "~" {
        return Some(None);
    }
    Some(Some(val.to_owned()))
}

fn is_leap_year(year: i32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || year % 400 == 0
}

fn days_in_month(year: i32, month: u32) -> u32 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => if is_leap_year(year) { 29 } else { 28 },
        _ => 0,
    }
}

/// Howard Hinnant's civil-from-epoch-days inverse (exact Gregorian UTC days since 1970-01-01).
fn days_from_civil(year: i32, month: u32, day: u32) -> i64 {
    let y = i64::from(year) - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let m = i64::from(month);
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + i64::from(day) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn parse_ascii_digits(slice: &str) -> Option<u32> {
    if !slice.is_empty() && slice.bytes().all(|b| b.is_ascii_digit()) {
        slice.parse().ok()
    } else {
        None
    }
}

/// Parses ISO-8601 / civil date scalar from frontmatter.
/// Returns `(Option<epoch_ms>, "YYYY-MM-DD")`.
fn parse_fm_date(raw: &str) -> Option<(Option<i64>, String)> {
    let s = raw.trim();
    if s.len() < 10 {
        return None;
    }
    let b = s.as_bytes();
    if b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    let year: i32 = parse_ascii_digits(s.get(0..4)?)? as i32;
    let month: u32 = parse_ascii_digits(s.get(5..7)?)?;
    let day: u32 = parse_ascii_digits(s.get(8..10)?)?;
    if !(1900..=2999).contains(&year) || !(1..=12).contains(&month) || day == 0 || day > days_in_month(year, month) {
        return None;
    }
    let day_str = s.get(0..10)?.to_owned();
    if s.len() == 10 {
        return Some((None, day_str));
    }
    let sep = b[10];
    if sep != b'T' && sep != b't' && sep != b' ' {
        return None;
    }
    let rest = s.get(11..)?;
    if rest.len() < 5 || rest.as_bytes()[2] != b':' {
        return None;
    }
    let hour: u32 = parse_ascii_digits(rest.get(0..2)?)?;
    let minute: u32 = parse_ascii_digits(rest.get(3..5)?)?;
    if hour > 23 || minute > 59 {
        return None;
    }
    let mut cursor = 5;
    let mut second: u32 = 0;
    let mut millis: u32 = 0;
    if rest.as_bytes().get(cursor) == Some(&b':') {
        second = parse_ascii_digits(rest.get(cursor + 1..cursor + 3)?)?;
        if second > 59 {
            return None;
        }
        cursor += 3;
        if rest.as_bytes().get(cursor) == Some(&b'.') {
            cursor += 1;
            let frac_start = cursor;
            while cursor < rest.len() && rest.as_bytes()[cursor].is_ascii_digit() {
                cursor += 1;
            }
            if cursor == frac_start {
                return None;
            }
            let frac = rest.get(frac_start..cursor)?;
            let mut m = 0u32;
            for idx in 0..3 {
                m *= 10;
                if let Some(d) = frac.as_bytes().get(idx) {
                    m += u32::from(d - b'0');
                }
            }
            millis = m;
        }
    }
    let tz = rest.get(cursor..)?;
    if tz.is_empty() {
        return Some((None, day_str));
    }
    let offset_minutes: i64 = if tz.eq_ignore_ascii_case("z") {
        0
    } else {
        let sign = match tz.as_bytes().first() {
            Some(b'+') => 1i64,
            Some(b'-') => -1i64,
            _ => return None,
        };
        let tz_digits = tz.get(1..)?;
        let (oh, om): (u32, u32) = if tz_digits.len() == 5 && tz_digits.as_bytes()[2] == b':' {
            (
                parse_ascii_digits(tz_digits.get(0..2)?)?,
                parse_ascii_digits(tz_digits.get(3..5)?)?,
            )
        } else if tz_digits.len() == 4 {
            (
                parse_ascii_digits(tz_digits.get(0..2)?)?,
                parse_ascii_digits(tz_digits.get(2..4)?)?,
            )
        } else {
            return None;
        };
        if oh > 23 || om > 59 {
            return None;
        }
        sign * (i64::from(oh) * 60 + i64::from(om))
    };

    let days = days_from_civil(year, month, day);
    let secs = days * 86_400
        + i64::from(hour) * 3_600
        + i64::from(minute) * 60
        + i64::from(second)
        - offset_minutes * 60;
    let epoch_ms = secs * 1_000 + i64::from(millis);
    Some((Some(epoch_ms), day_str))
}

fn is_external_url(s: &str) -> bool {
    let lower = s.trim_start().to_ascii_lowercase();
    lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("data:")
}

fn has_image_extension(target: &str) -> bool {
    let clean = target.split(['?', '#']).next().unwrap_or(target).trim();
    let Some(dot) = clean.rfind('.') else {
        return false;
    };
    let ext = clean[dot + 1..].to_ascii_lowercase();
    IMAGE_EXTENSIONS.contains(&ext.as_str())
}

fn normalize_cover_target(raw: &str, require_image_ext: bool) -> Option<String> {
    let mut s = raw.trim();
    if let Some(inner) = s.strip_prefix("![[").and_then(|t| t.strip_suffix("]]")) {
        s = inner;
    } else if let Some(inner) = s.strip_prefix("[[").and_then(|t| t.strip_suffix("]]")) {
        s = inner;
    }
    if let Some((before_pipe, _)) = s.split_once('|') {
        s = before_pipe;
    }
    if let Some((before_hash, _)) = s.split_once('#') {
        s = before_hash;
    }
    let clean = s.trim();
    if clean.is_empty() || is_external_url(clean) {
        return None;
    }
    if require_image_ext && !has_image_extension(clean) {
        return None;
    }
    Some(clean.to_owned())
}

fn is_tag_char(ch: char) -> bool {
    ch.is_alphanumeric() || matches!(ch, '_' | '-' | '/')
}

pub fn is_valid_tag(tag: &str) -> bool {
    if tag.is_empty() {
        return false;
    }
    if tag.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    for segment in tag.split('/') {
        if segment.is_empty() {
            return false;
        }
        if !segment
            .chars()
            .all(|ch| ch.is_alphanumeric() || matches!(ch, '_' | '-'))
        {
            return false;
        }
    }
    true
}

fn push_tag_if_valid(raw: &str, tags: &mut Vec<String>, seen: &mut HashSet<String>) {
    let clean = raw.trim().trim_start_matches('#');
    if is_valid_tag(clean) && seen.insert(clean.to_owned()) {
        tags.push(clean.to_owned());
    }
}

fn open_fence(line: &str) -> Option<(char, usize)> {
    let trimmed = line.trim_start_matches([' ', '\t']);
    let first = trimmed.chars().next()?;
    if first != '`' && first != '~' {
        return None;
    }
    let count = trimmed.chars().take_while(|&c| c == first).count();
    if count < 3 {
        return None;
    }
    if first == '`' && trimmed[count..].contains('`') {
        return None;
    }
    Some((first, count))
}

fn is_closing_fence(line: &str, f_char: char, f_len: usize) -> bool {
    let trimmed = line.trim_start_matches([' ', '\t']);
    let count = trimmed.chars().take_while(|&c| c == f_char).count();
    count >= f_len && trimmed[count..].bytes().all(|b| b == b' ' || b == b'\t')
}

fn has_closing_backticks(bytes: &[u8], start: usize, ticks: usize) -> bool {
    let mut j = start;
    while j < bytes.len() {
        if bytes[j] == b'`' {
            let run = bytes[j..].iter().take_while(|&&b| b == b'`').count();
            if run == ticks {
                return true;
            }
            j += run;
        } else {
            j += 1;
        }
    }
    false
}

fn strip_comments_line<'a>(line: &'a str, in_html: &mut bool, in_obs: &mut bool) -> Cow<'a, str> {
    if !*in_html && !*in_obs && !line.contains("<!--") && !line.contains("%%") {
        return Cow::Borrowed(line);
    }
    let mut out = String::with_capacity(line.len());
    let mut i = 0;
    let mut in_code: usize = 0;
    let bytes = line.as_bytes();
    while i < bytes.len() {
        if *in_html {
            if line[i..].starts_with("-->") {
                *in_html = false;
                i += 3;
            } else {
                i += next_char_len(line, i);
            }
            continue;
        }
        if *in_obs {
            if line[i..].starts_with("%%") {
                *in_obs = false;
                i += 2;
            } else {
                i += next_char_len(line, i);
            }
            continue;
        }
        if bytes[i] == b'`' {
            let ticks = bytes[i..].iter().take_while(|&&b| b == b'`').count();
            if in_code == 0 {
                if has_closing_backticks(bytes, i + ticks, ticks) {
                    in_code = ticks;
                }
            } else if in_code == ticks {
                in_code = 0;
            }
            out.push_str(&line[i..i + ticks]);
            i += ticks;
            continue;
        }
        if in_code > 0 {
            let len = next_char_len(line, i);
            out.push_str(&line[i..i + len]);
            i += len;
            continue;
        }
        if line[i..].starts_with("<!--") {
            *in_html = true;
            out.push(' ');
            i += 4;
            continue;
        }
        if line[i..].starts_with("%%") {
            *in_obs = true;
            out.push(' ');
            i += 2;
            continue;
        }
        let len = next_char_len(line, i);
        out.push_str(&line[i..i + len]);
        i += len;
    }
    Cow::Owned(out)
}

#[inline]
fn next_char_len(s: &str, idx: usize) -> usize {
    s[idx..].chars().next().map_or(1, char::len_utf8)
}

fn parse_task_line(line: &str) -> Option<bool> {
    let rest = line.trim_start_matches([' ', '\t']);
    let after_marker = if let Some(r) = rest.strip_prefix(['-', '*', '+']) {
        r
    } else {
        let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
        if digits == 0 {
            return None;
        }
        let after_digits = &rest[digits..];
        after_digits
            .strip_prefix('.')
            .or_else(|| after_digits.strip_prefix(')'))?
    };
    if !after_marker.starts_with([' ', '\t']) {
        return None;
    }
    let after_space = after_marker.trim_start_matches([' ', '\t']);
    let bytes = after_space.as_bytes();
    if bytes.len() < 3 || bytes[0] != b'[' || bytes[2] != b']' {
        return None;
    }
    let state = match bytes[1] {
        b' ' => true,
        b'x' | b'X' => false,
        _ => return None,
    };
    if bytes.len() > 3 && bytes[3] != b' ' && bytes[3] != b'\t' {
        return None;
    }
    Some(state)
}

fn find_first_image_embed(line: &str) -> Option<String> {
    let bytes = line.as_bytes();
    let mut i = 0;
    let mut in_code: usize = 0;

    while i < bytes.len() {
        if bytes[i] == b'`' {
            let ticks = bytes[i..].iter().take_while(|&&b| b == b'`').count();
            if in_code == 0 {
                in_code = ticks;
            } else if in_code == ticks {
                in_code = 0;
            }
            i += ticks;
            continue;
        }
        if in_code > 0 {
            i += next_char_len(line, i);
            continue;
        }
        if line[i..].starts_with("![[")
            && let Some(rel_end) = line[i + 3..].find("]]")
        {
            let inner = &line[i + 3..i + 3 + rel_end];
            if let Some(cover) = normalize_cover_target(inner, true) {
                return Some(cover);
            }
            i += 3 + rel_end + 2;
            continue;
        }
        if line[i..].starts_with("![")
            && !line[i..].starts_with("![[")
            && let Some(alt_end) = line[i + 2..].find("](")
        {
            let dest_start = i + 2 + alt_end + 2;
            if let Some(paren_end) = line[dest_start..].find(')') {
                let raw_dest = line[dest_start..dest_start + paren_end].trim();
                let target = if let Some(inner) = raw_dest.strip_prefix('<').and_then(|t| t.strip_suffix('>')) {
                    inner
                } else {
                    raw_dest.split_whitespace().next().unwrap_or("")
                };
                let target = target.split(['?', '#']).next().unwrap_or(target).trim();
                if !target.is_empty() && !is_external_url(target) && has_image_extension(target) {
                    return Some(target.to_owned());
                }
                i = dest_start + paren_end + 1;
                continue;
            }
        }
        i += next_char_len(line, i);
    }
    None
}

fn is_tag_boundary(ch: Option<char>) -> bool {
    match ch {
        None => true,
        Some(c) => c.is_whitespace() || matches!(c, '(' | '[' | '>' | '{' | ',' | ';' | ':'),
    }
}

// Keep in sync with inlineFormatting.ts. Strip formatting wrappers, not the
// text they enclose, without creating an allocation for ordinary Markdown.
fn strip_inline_formatting(line: &str) -> Cow<'_, str> {
    let mut out = String::new();
    let mut from = 0;
    let mut pos = 0;
    while let Some(offset) = line[pos..].find('<') {
        let start = pos + offset;
        pos = start + 1;
        let rest = line[pos..].strip_prefix('/').unwrap_or(&line[pos..]);
        let len = rest.bytes().take_while(u8::is_ascii_alphabetic).count();
        let name = &rest[..len];
        if !rest[len..].starts_with([' ', '\t', '/', '>'])
            || !["span", "mark", "font", "strong", "em", "b", "i", "u", "s", "del", "sub", "sup", "small", "br"]
                .iter()
                .any(|tag| name.eq_ignore_ascii_case(tag))
        {
            continue;
        }
        let mut quote = None;
        for (i, b) in line.as_bytes()[pos..].iter().copied().enumerate() {
            if let Some(q) = quote {
                if b == q {
                    quote = None;
                }
            } else if b == b'"' || b == b'\'' {
                quote = Some(b);
            } else if b == b'<' {
                break;
            } else if b == b'>' {
                out.push_str(&line[from..start]);
                if name.eq_ignore_ascii_case("br") {
                    out.push(' ');
                }
                pos += i + 1;
                from = pos;
                break;
            }
        }
    }
    if from == 0 {
        return Cow::Borrowed(line);
    }
    out.push_str(&line[from..]);
    Cow::Owned(out)
}

fn extract_inline_tags(line: &str, tags: &mut Vec<String>, seen: &mut HashSet<String>) {
    let bytes = line.as_bytes();
    let mut i = 0;
    let mut in_code: usize = 0;
    let mut prev_char: Option<char> = None;

    while i < bytes.len() {
        if bytes[i] == b'`' {
            let ticks = bytes[i..].iter().take_while(|&&b| b == b'`').count();
            if in_code == 0 {
                in_code = ticks;
            } else if in_code == ticks {
                in_code = 0;
            }
            i += ticks;
            prev_char = Some('`');
            continue;
        }
        if in_code > 0 {
            let ch = line[i..].chars().next().unwrap();
            i += ch.len_utf8();
            prev_char = Some(ch);
            continue;
        }
        // Skip wikilinks `[[...]]`
        if line[i..].starts_with("[[")
            && prev_char != Some('\\')
            && let Some(end) = line[i + 2..].find("]]")
        {
            i += 2 + end + 2;
            prev_char = Some(']');
            continue;
        }
        // Skip markdown link destinations `](...)`
        if line[i..].starts_with("](")
            && let Some(end) = line[i + 2..].find(')')
        {
            i += 2 + end + 1;
            prev_char = Some(')');
            continue;
        }
        // Skip URLs `scheme://...`
        if bytes[i].is_ascii_alphabetic()
            && !prev_char.is_some_and(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
            && let Some(url_len) = match_url_prefix(&line[i..])
        {
            i += url_len;
            prev_char = line[..i].chars().next_back();
            continue;
        }
        if bytes[i] == b'#' && prev_char != Some('\\') && is_tag_boundary(prev_char) {
            let start = i + 1;
            let mut end = start;
            for ch in line[start..].chars() {
                if is_tag_char(ch) {
                    end += ch.len_utf8();
                } else {
                    break;
                }
            }
            if end > start {
                let candidate = &line[start..end];
                if is_valid_tag(candidate) && seen.insert(candidate.to_owned()) {
                    tags.push(candidate.to_owned());
                }
                prev_char = candidate.chars().next_back();
                i = end;
                continue;
            }
        }
        let ch = line[i..].chars().next().unwrap();
        i += ch.len_utf8();
        prev_char = Some(ch);
    }
}

fn match_url_prefix(s: &str) -> Option<usize> {
    let bytes = s.as_bytes();
    let mut j = 0;
    while j < bytes.len()
        && (bytes[j].is_ascii_alphanumeric() || matches!(bytes[j], b'+' | b'-' | b'.'))
    {
        j += 1;
    }
    if j == 0 || !s[j..].starts_with("://") {
        return None;
    }
    let mut end = j + 3;
    while end < bytes.len() {
        let ch = s[end..].chars().next().unwrap();
        if ch.is_whitespace() || matches!(ch, ')' | ']' | '>' | '"' | '\'') {
            break;
        }
        end += ch.len_utf8();
    }
    Some(end)
}

fn is_horizontal_rule(line: &str) -> bool {
    let t = line.trim();
    if t.len() < 3 {
        return false;
    }
    let mut marker: Option<char> = None;
    let mut count = 0usize;
    for ch in t.chars() {
        if ch == ' ' || ch == '\t' {
            continue;
        }
        if matches!(ch, '-' | '*' | '_') {
            if let Some(m) = marker {
                if m != ch {
                    return false;
                }
            } else {
                marker = Some(ch);
            }
            count += 1;
        } else {
            return false;
        }
    }
    count >= 3
}

fn wikilink_label(inner: &str) -> String {
    if let Some((target, alias)) = inner.split_once('|') {
        let a = alias.trim();
        if !a.is_empty() {
            return a.to_owned();
        }
        return target_stem(target);
    }
    target_stem(inner)
}

fn target_stem(target: &str) -> String {
    let no_hash = target.split('#').next().unwrap_or(target).trim();
    let base = no_hash.rsplit('/').next().unwrap_or(no_hash).trim();
    if base.len() >= 3 && base.as_bytes()[base.len() - 3..].eq_ignore_ascii_case(b".md") {
        base[..base.len() - 3].to_owned()
    } else {
        base.to_owned()
    }
}

fn strip_line_for_excerpt(line: &str) -> String {
    let mut s = line.trim();
    // Strip leading blockquote markers and callout header `[!type]+/-`
    loop {
        if let Some(after_gt) = s.strip_prefix('>') {
            s = after_gt.trim_start_matches([' ', '\t']);
            if s.starts_with("[!")
                && let Some(end) = s.find(']')
            {
                let mut rest = &s[end + 1..];
                if let Some(r) = rest.strip_prefix('+').or_else(|| rest.strip_prefix('-')) {
                    rest = r;
                }
                s = rest.trim_start_matches([' ', '\t']);
            }
            continue;
        }
        break;
    }
    // Strip heading prefix `#{1,6} `
    let hashes = s.bytes().take_while(|&b| b == b'#').count();
    if (1..=6).contains(&hashes)
        && s.as_bytes()
            .get(hashes)
            .is_some_and(|&b| b == b' ' || b == b'\t')
    {
        s = s[hashes..].trim_start_matches([' ', '\t']);
    }
    // Strip list prefix `- `, `* `, `+ `, `1. `, `1) `
    if let Some(rest) = s.strip_prefix(['-', '*', '+'])
        && rest.starts_with([' ', '\t'])
    {
        s = rest.trim_start_matches([' ', '\t']);
    } else {
        let digits = s.bytes().take_while(u8::is_ascii_digit).count();
        if digits > 0
            && let Some(after_d) = s[digits..]
                .strip_prefix('.')
                .or_else(|| s[digits..].strip_prefix(')'))
            && after_d.starts_with([' ', '\t'])
        {
            s = after_d.trim_start_matches([' ', '\t']);
        }
    }
    // Strip task checkbox `[ ] `, `[x] `, `[X] `
    if s.len() >= 3
        && s.as_bytes()[0] == b'['
        && matches!(s.as_bytes()[1], b' ' | b'x' | b'X')
        && s.as_bytes()[2] == b']'
    {
        let after_box = &s[3..];
        if after_box.is_empty() || after_box.starts_with([' ', '\t']) {
            s = after_box.trim_start_matches([' ', '\t']);
        }
    }

    // Inline stripping pass: embeds, wikilinks, markdown links, Dataview fields, emphasis marks.
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    let bytes = s.as_bytes();
    while i < bytes.len() {
        // Embed wikilink `![[...]]` -> drop
        if s[i..].starts_with("![[")
            && let Some(end) = s[i + 3..].find("]]")
        {
            out.push(' ');
            i += 3 + end + 2;
            continue;
        }
        // Embed markdown image `![alt](dest)` -> drop
        if s[i..].starts_with("![")
            && let Some(alt_end) = s[i + 2..].find("](")
            && let Some(dest_end) = s[i + 2 + alt_end + 2..].find(')')
        {
            out.push(' ');
            i += 2 + alt_end + 2 + dest_end + 1;
            continue;
        }
        // Wikilink `[[target|alias]]` -> label
        if s[i..].starts_with("[[")
            && let Some(end) = s[i + 2..].find("]]")
        {
            out.push_str(&wikilink_label(&s[i + 2..i + 2 + end]));
            i += 2 + end + 2;
            continue;
        }
        // Inline Dataview field `[key:: val]` -> drop
        if bytes[i] == b'['
            && let Some(end) = s[i + 1..].find(']')
            && let inner = &s[i + 1..i + 1 + end]
            && let Some((k, _)) = inner.split_once("::")
            && !k.is_empty()
            && k.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        {
            out.push(' ');
            i += 1 + end + 1;
            continue;
        }
        // Markdown link `[label](url)` -> label
        if bytes[i] == b'['
            && let Some(label_end) = s[i + 1..].find("](")
            && let label = &s[i + 1..i + 1 + label_end]
            && !label.contains('[')
            && let Some(url_end) = s[i + 1 + label_end + 2..].find(')')
        {
            out.push_str(label);
            i += 1 + label_end + 2 + url_end + 1;
            continue;
        }
        // Strip formatting tokens: `**`, `__`, `==`, `~~`, `*`, `~`, `` ` ``
        if s[i..].starts_with("__") || s[i..].starts_with("==") {
            i += 2;
            continue;
        }
        if matches!(bytes[i], b'*' | b'~' | b'`') {
            i += 1;
            continue;
        }
        let len = next_char_len(s, i);
        out.push_str(&s[i..i + len]);
        i += len;
    }

    let plain = collapse_ws(&out);
    if let Some((prefix, rest)) = plain.split_once('#') {
        let label = prefix.trim().trim_end_matches(':').trim();
        if (label.is_empty() || label.eq_ignore_ascii_case("tags") || label.eq_ignore_ascii_case("tag"))
            && rest.split('#').all(|tag| is_valid_tag(tag.trim_end().trim_end_matches([',', ';'])))
        {
            return String::new();
        }
    }
    plain
}

fn collapse_ws(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut prev_space = true;
    for ch in input.chars() {
        if ch.is_whitespace() {
            if !prev_space {
                out.push(' ');
                prev_space = true;
            }
        } else {
            out.push(ch);
            prev_space = false;
        }
    }
    if out.ends_with(' ') {
        out.pop();
    }
    out
}

fn take_chars(s: &str, max_chars: usize) -> String {
    s.chars().take(max_chars).collect()
}

fn truncate_excerpt(raw: &str) -> String {
    let clean = collapse_ws(raw);
    let total = clean.chars().count();
    if total <= MAX_EXCERPT_CHARS {
        return clean;
    }
    // Cut within MAX_EXCERPT_CHARS - 1 so adding '…' never exceeds MAX_EXCERPT_CHARS.
    let limit = MAX_EXCERPT_CHARS - 1;
    let mut cut: String = clean.chars().take(limit).collect();
    if let Some(space_byte) = cut.rfind(' ') {
        let space_chars = cut[..space_byte].chars().count();
        if space_chars > 132 {
            cut.truncate(space_byte);
        }
    }
    while let Some(last) = cut.chars().next_back() {
        if last.is_whitespace() || matches!(last, ',' | ';' | ':' | '.' | '—' | '-') {
            cut.pop();
        } else {
            break;
        }
    }
    cut.push('…');
    cut
}

// --- Binary stamp cache codec (magic "EZN1", little-endian, bounds-checked) ---

fn encode_cache_refs(entries: &[&CachedNavEntry]) -> Vec<u8> {
    let mut buf = Vec::with_capacity(12 + entries.len() * 212);
    buf.extend_from_slice(CACHE_MAGIC);
    buf.extend_from_slice(&CACHE_VERSION.to_le_bytes());
    buf.extend_from_slice(&(entries.len() as u32).to_le_bytes());
    for entry in entries {
        let e = &entry.meta;
        write_str(&mut buf, &e.path);
        buf.extend_from_slice(&entry.stamp.mtime_secs.to_le_bytes());
        buf.extend_from_slice(&entry.stamp.mtime_nanos.to_le_bytes());
        buf.extend_from_slice(&entry.stamp.ino.to_le_bytes());
        buf.extend_from_slice(&e.modified.to_le_bytes());
        buf.extend_from_slice(&e.size.to_le_bytes());
        write_opt_str(&mut buf, e.title.as_deref());
        match e.fm_created_ms {
            Some(ms) => {
                buf.push(1);
                buf.extend_from_slice(&ms.to_le_bytes());
            }
            None => buf.push(0),
        }
        write_opt_str(&mut buf, e.fm_created_day.as_deref());
        write_str(&mut buf, &e.excerpt);
        write_opt_str(&mut buf, e.raw_cover.as_deref());
        buf.extend_from_slice(&(e.tags.len() as u32).to_le_bytes());
        for tag in &e.tags {
            write_str(&mut buf, tag);
        }
        buf.extend_from_slice(&e.fm_tag_count.to_le_bytes());
        buf.extend_from_slice(&(e.props.len() as u32).to_le_bytes());
        for (k, v) in &e.props {
            write_str(&mut buf, k);
            write_str(&mut buf, v);
        }
        buf.extend_from_slice(&e.tasks_total.to_le_bytes());
        buf.extend_from_slice(&e.tasks_open.to_le_bytes());
    }
    buf
}

fn decode_cache(bytes: &[u8]) -> Option<HashMap<String, CachedNavEntry>> {
    if bytes.len() < 12 || &bytes[0..4] != CACHE_MAGIC {
        return None;
    }
    let mut cursor = 4usize;
    let version = read_u32(bytes, &mut cursor)?;
    if version != CACHE_VERSION {
        return None;
    }
    let count = read_u32(bytes, &mut cursor)? as usize;
    if count > MAX_CACHE_ENTRIES {
        return None;
    }
    let mut map = HashMap::with_capacity(count.min(bytes.len() / MIN_ENCODED_ENTRY_BYTES));
    for _ in 0..count {
        let path = read_str(bytes, &mut cursor)?;
        let mtime_secs = read_i64(bytes, &mut cursor)?;
        let mtime_nanos = read_u32(bytes, &mut cursor)?;
        let ino = read_u64(bytes, &mut cursor)?;
        let modified = read_u64(bytes, &mut cursor)?;
        let size = read_u64(bytes, &mut cursor)?;
        let title = read_opt_str(bytes, &mut cursor)?;
        let has_ms = read_u8(bytes, &mut cursor)?;
        let fm_created_ms = match has_ms {
            0 => None,
            1 => Some(read_i64(bytes, &mut cursor)?),
            _ => return None,
        };
        let fm_created_day = read_opt_str(bytes, &mut cursor)?;
        let excerpt = read_str(bytes, &mut cursor)?;
        let raw_cover = read_opt_str(bytes, &mut cursor)?;
        let tag_count = read_u32(bytes, &mut cursor)? as usize;
        if tag_count > 10_000 {
            return None;
        }
        let mut tags = Vec::with_capacity(tag_count.min(bytes.len().saturating_sub(cursor) / 4));
        for _ in 0..tag_count {
            tags.push(read_str(bytes, &mut cursor)?);
        }
        let fm_tag_count = read_u16(bytes, &mut cursor)?;
        let prop_count = read_u32(bytes, &mut cursor)? as usize;
        if prop_count > 1_000 {
            return None;
        }
        let mut props = Vec::with_capacity(prop_count.min(bytes.len().saturating_sub(cursor) / 8));
        for _ in 0..prop_count {
            let k = read_str(bytes, &mut cursor)?;
            let v = read_str(bytes, &mut cursor)?;
            props.push((k, v));
        }
        let tasks_total = read_u16(bytes, &mut cursor)?;
        let tasks_open = read_u16(bytes, &mut cursor)?;
        let stamp = FileStamp {
            mtime_secs,
            mtime_nanos,
            ino,
            size,
        };
        map.insert(
            path.clone(),
            CachedNavEntry {
                stamp,
                meta: NoteNavMeta {
                    path,
                    modified,
                    size,
                    title,
                    fm_created_ms,
                    fm_created_day,
                    excerpt,
                    raw_cover,
                    tags,
                    fm_tag_count,
                    props,
                    tasks_total,
                    tasks_open,
                },
            },
        );
    }
    if cursor != bytes.len() {
        return None;
    }
    Some(map)
}

fn write_str(buf: &mut Vec<u8>, s: &str) {
    buf.extend_from_slice(&(s.len() as u32).to_le_bytes());
    buf.extend_from_slice(s.as_bytes());
}

fn write_opt_str(buf: &mut Vec<u8>, opt: Option<&str>) {
    match opt {
        Some(s) => {
            buf.push(1);
            write_str(buf, s);
        }
        None => buf.push(0),
    }
}

fn read_u8(bytes: &[u8], cursor: &mut usize) -> Option<u8> {
    let val = *bytes.get(*cursor)?;
    *cursor += 1;
    Some(val)
}

fn read_u16(bytes: &[u8], cursor: &mut usize) -> Option<u16> {
    let end = cursor.checked_add(2)?;
    let slice: [u8; 2] = bytes.get(*cursor..end)?.try_into().ok()?;
    *cursor = end;
    Some(u16::from_le_bytes(slice))
}

fn read_u32(bytes: &[u8], cursor: &mut usize) -> Option<u32> {
    let end = cursor.checked_add(4)?;
    let slice: [u8; 4] = bytes.get(*cursor..end)?.try_into().ok()?;
    *cursor = end;
    Some(u32::from_le_bytes(slice))
}

fn read_u64(bytes: &[u8], cursor: &mut usize) -> Option<u64> {
    let end = cursor.checked_add(8)?;
    let slice: [u8; 8] = bytes.get(*cursor..end)?.try_into().ok()?;
    *cursor = end;
    Some(u64::from_le_bytes(slice))
}

fn read_i64(bytes: &[u8], cursor: &mut usize) -> Option<i64> {
    let end = cursor.checked_add(8)?;
    let slice: [u8; 8] = bytes.get(*cursor..end)?.try_into().ok()?;
    *cursor = end;
    Some(i64::from_le_bytes(slice))
}

fn read_str(bytes: &[u8], cursor: &mut usize) -> Option<String> {
    let len = read_u32(bytes, cursor)? as usize;
    let end = cursor.checked_add(len)?;
    let slice = bytes.get(*cursor..end)?;
    *cursor = end;
    std::str::from_utf8(slice).ok().map(str::to_owned)
}

fn read_opt_str(bytes: &[u8], cursor: &mut usize) -> Option<Option<String>> {
    match read_u8(bytes, cursor)? {
        0 => Some(None),
        1 => Some(Some(read_str(bytes, cursor)?)),
        _ => None,
    }
}

fn skip_str(bytes: &[u8], cursor: &mut usize) -> Option<()> {
    let len = read_u32(bytes, cursor)? as usize;
    let end = cursor.checked_add(len)?;
    let slice = bytes.get(*cursor..end)?;
    std::str::from_utf8(slice).ok()?;
    *cursor = end;
    Some(())
}

fn skip_opt_str(bytes: &[u8], cursor: &mut usize) -> Option<()> {
    match read_u8(bytes, cursor)? {
        0 => Some(()),
        1 => skip_str(bytes, cursor),
        _ => None,
    }
}

/// Zero-allocation stamp validation of a raw `EZN1` v3 cache buffer against sorted `walked_notes`.
/// Returns `true` only when every note path and full `(mtime_secs, mtime_nanos, ino, size)` stamp
/// matches 1-to-1 and the buffer is structurally valid UTF-8 to its exact end.
fn validate_ezn1_stamps_sorted(
    bytes: &[u8],
    walked_notes: &[(VaultFile, PathBuf, Option<FileStamp>)],
    note_count: usize,
) -> bool {
    if bytes.len() < 12 || &bytes[0..4] != CACHE_MAGIC {
        return false;
    }
    let mut cursor = 4usize;
    if read_u32(bytes, &mut cursor) != Some(CACHE_VERSION) {
        return false;
    }
    let Some(count) = read_u32(bytes, &mut cursor).map(|c| c as usize) else {
        return false;
    };
    if count != note_count || count > MAX_CACHE_ENTRIES {
        return false;
    }
    for (file, _, stamp_opt) in walked_notes {
        if file.kind != FileKind::Note {
            continue;
        }
        let Some(live_stamp) = *stamp_opt else {
            return false;
        };
        let Some(path_len) = read_u32(bytes, &mut cursor).map(|n| n as usize) else {
            return false;
        };
        let Some(path_end) = cursor.checked_add(path_len) else {
            return false;
        };
        let Some(path_slice) = bytes.get(cursor..path_end) else {
            return false;
        };
        if path_slice != file.path.as_bytes() {
            return false;
        }
        cursor = path_end;

        let Some(mtime_secs) = read_i64(bytes, &mut cursor) else { return false };
        let Some(mtime_nanos) = read_u32(bytes, &mut cursor) else { return false };
        let Some(ino) = read_u64(bytes, &mut cursor) else { return false };
        let Some(_modified) = read_u64(bytes, &mut cursor) else { return false };
        let Some(size) = read_u64(bytes, &mut cursor) else { return false };
        if live_stamp.mtime_secs != mtime_secs
            || live_stamp.mtime_nanos != mtime_nanos
            || live_stamp.ino != ino
            || live_stamp.size != size
        {
            return false;
        }
        if skip_opt_str(bytes, &mut cursor).is_none() { return false; }
        match read_u8(bytes, &mut cursor) {
            Some(0) => {}
            Some(1) => {
                if read_i64(bytes, &mut cursor).is_none() { return false; }
            }
            _ => return false,
        }
        if skip_opt_str(bytes, &mut cursor).is_none() { return false; }
        if skip_str(bytes, &mut cursor).is_none() { return false; }
        if skip_opt_str(bytes, &mut cursor).is_none() { return false; }
        let Some(tag_count) = read_u32(bytes, &mut cursor).map(|n| n as usize) else { return false };
        if tag_count > 10_000 { return false; }
        for _ in 0..tag_count {
            if skip_str(bytes, &mut cursor).is_none() { return false; }
        }
        if read_u16(bytes, &mut cursor).is_none() { return false; }
        let Some(prop_count) = read_u32(bytes, &mut cursor).map(|n| n as usize) else { return false };
        if prop_count > 1_000 { return false; }
        for _ in 0..prop_count {
            if skip_str(bytes, &mut cursor).is_none() { return false; }
            if skip_str(bytes, &mut cursor).is_none() { return false; }
        }
        if read_u16(bytes, &mut cursor).is_none() { return false; }
        if read_u16(bytes, &mut cursor).is_none() { return false; }
    }
    cursor == bytes.len()
}

fn read_cache_bytes(path: &Path) -> io::Result<Vec<u8>> {
    let (file, meta) = vault::open_no_follow_read(path)?;
    if meta.len() > MAX_CACHE_BYTES {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "invalid nav index cache"));
    }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    file.take(MAX_CACHE_BYTES + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_CACHE_BYTES {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "nav index cache too large"));
    }
    Ok(bytes)
}

fn read_cache_file(path: &Path) -> io::Result<HashMap<String, CachedNavEntry>> {
    let bytes = read_cache_bytes(path)?;
    decode_cache(&bytes)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "corrupt nav index cache"))
}

/// Atomically writes the rebuildable outside-vault `EZN1` cache with `0o600` permissions and
/// canonical confinement (`directory_outside_vault`). Omits `F_BARRIERFSYNC` / `sync_parent_dir`
/// strictly on this rebuildable cache file while vault note writes keep full crash-safe barriers.
fn write_cache_bytes(path: &Path, vault_root: &str, bytes: &[u8]) -> io::Result<()> {
    let dir = path
        .parent()
        .ok_or_else(|| io::Error::other("Invalid nav index cache location."))?;
    fs::create_dir_all(dir)?;
    // Re-verify confinement after directory creation so symlinks cannot escape into the vault.
    let canonical_dir = dir.canonicalize()?;
    let canonical_vault = Path::new(vault_root).canonicalize()?;
    if canonical_dir.starts_with(&canonical_vault) {
        return Err(io::Error::other("Keep Epizen caches outside the vault."));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&canonical_dir, fs::Permissions::from_mode(0o700));
    }

    static WRITES: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let seq = WRITES.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let temp = canonical_dir.join(format!(
        ".nav-index-{}-{seq}.tmp",
        std::process::id()
    ));

    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&temp)?;
    let write_res = (|| -> io::Result<()> {
        file.write_all(bytes)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            file.set_permissions(fs::Permissions::from_mode(0o600))?;
        }
        Ok(())
    })();
    drop(file);
    if let Err(err) = write_res {
        let _ = fs::remove_file(&temp);
        return Err(err);
    }
    let target = canonical_dir.join(
        path.file_name()
            .ok_or_else(|| io::Error::other("Invalid nav index cache filename."))?,
    );
    if let Err(err) = fs::rename(&temp, &target) {
        let _ = fs::remove_file(&temp);
        return Err(err);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn highlight_styles_are_not_tags_or_excerpt_text() {
        let text = concat!(
            "---\ntags: [frontmatter, cafe]\n---\n",
            "<span style=\"background:#ADCCFFA6\">Tags:</span> #anxiety #psychology\n",
            "<mark title='a > b' style='background: #affad1'>Keep this</mark> ",
            "<span style=\"color:#ABF7F7A6\">word</span> #real/tag. Привет!\n",
            "==Tags:== #ещё\n",
        );
        let meta = extract_note_nav_meta("Highlight.md", text, 1, 1);
        assert_eq!(meta.tags, ["frontmatter", "cafe", "anxiety", "psychology", "real/tag", "ещё"]);
        assert_eq!(meta.fm_tag_count, 2);
        assert_eq!(meta.excerpt, "Keep this word #real/tag. Привет!");
        assert_eq!(strip_inline_formatting("A < B and 3 > 2"), "A < B and 3 > 2");
    }

    #[test]
    fn extracts_utf8_bom_crlf_frontmatter_excerpt_cover_tags_props_and_tasks() {
        let note = concat!(
            "\u{FEFF}---\r\n",
            "title: \"  Calm Liquid Glass  \"\r\n",
            "createdAt: 2026-08-01T14:30:00Z\r\n",
            "status: active\r\n",
            "tags:\r\n",
            "  - \"#design/macos\"\r\n",
            "  - evergreen\r\n",
            "---\r\n",
            "<!-- secret comment #ignored -->\r\n",
            "%% obsidian comment #also-ignored %%\r\n",
            "> [!tldr]+ Summary\r\n",
            "> Quiet surfaces over [[Design System|matte paper]].\r\n",
            "\r\n",
            "![[cover-shot.png|320]]\r\n",
            "\r\n",
            "```rust\r\n",
            "// #not-a-tag\r\n",
            "- [ ] fake task inside code\r\n",
            "```\r\n",
            "$$\r\n",
            "x = #math_ignored\r\n",
            "$$\r\n",
            "- [ ] Ship navigator #ui/sidebar [minutes:: 45]\r\n",
            "- [x] Verify parity #design/macos https://example.com/#anchor\r\n",
        );

        let meta = extract_note_nav_meta("Design/Glass.md", note, 1_700_000_000_000, note.len() as u64);
        assert_eq!(meta.title.as_deref(), Some("Calm Liquid Glass"));
        assert_eq!(meta.fm_created_ms, Some(1_785_594_600_000));
        assert_eq!(meta.fm_created_day.as_deref(), Some("2026-08-01"));
        assert_eq!(meta.raw_cover.as_deref(), Some("cover-shot.png"));
        assert_eq!(meta.tags, vec!["design/macos", "evergreen", "ui/sidebar"]);
        assert_eq!(meta.fm_tag_count, 2);
        assert_eq!(meta.tasks_total, 2);
        assert_eq!(meta.tasks_open, 1);
        assert!(meta.excerpt.contains("Quiet surfaces over matte paper."));
        assert!(!meta.excerpt.contains("[!tldr]"));
        assert!(!meta.excerpt.contains("not-a-tag"));
        assert!(!meta.excerpt.contains("secret comment"));
        assert!(!meta.excerpt.contains("obsidian comment"));
        assert!(!meta.excerpt.contains("minutes::"));
        assert!(meta.excerpt.chars().count() <= MAX_EXCERPT_CHARS);
        assert!(meta.props.iter().any(|(k, v)| k == "status" && v == "active"));
    }

    #[test]
    fn handles_malformed_yaml_without_losing_body_metadata() {
        let note = "---\nnot valid yaml line\n---\n# Fallback Heading\n- [ ] Real task #recovery\n";
        let meta = extract_note_nav_meta("Broken.md", note, 10, note.len() as u64);
        assert_eq!(meta.title, None);
        assert!(meta.props.is_empty());
        assert_eq!(meta.fm_tag_count, 0);
        assert_eq!(meta.tags, vec!["recovery"]);
        assert_eq!(meta.tasks_total, 1);
        assert_eq!(meta.tasks_open, 1);
        assert!(meta.excerpt.contains("Fallback Heading"));
    }

    #[test]
    fn treats_date_as_created_only_for_non_periodic_notes() {
        let periodic = "---\ndate: 2026-08-01T21:11\ntags:\n  - Daily\n---\nDaily note.\n";
        let p_meta = extract_note_nav_meta("Calendar/01.08.2026.md", periodic, 1, 1);
        assert_eq!(p_meta.fm_created_day, None);
        assert_eq!(p_meta.fm_created_ms, None);

        let regular = "---\ndate: 2026-08-01\ntags: [essay]\n---\nEssay body.\n";
        let r_meta = extract_note_nav_meta("Notes/Essay.md", regular, 1, 1);
        assert_eq!(r_meta.fm_created_day.as_deref(), Some("2026-08-01"));
        assert_eq!(r_meta.fm_created_ms, None);
    }

    #[test]
    fn enforces_outside_vault_confinement_and_0600_cache_permissions() {
        let dir = tempfile::tempdir().unwrap();
        let vault_dir = dir.path().join("vault");
        fs::create_dir_all(&vault_dir).unwrap();
        let vault = Vault::open(&vault_dir).unwrap();
        vault.create_note("Alpha.md", "# Alpha\nBody text #one\n").unwrap();

        // Inside-vault config dir must be refused.
        let bad_settings = Settings::new(vault_dir.join(".epizen-config"));
        assert!(cache_path_for(&bad_settings, &vault.root()).is_err());

        // Outside-vault config dir succeeds, writes 0o600 cache, leaves vault untouched.
        let good_settings = Settings::new(dir.path().join("config"));
        let first = read_vault_nav_index(&vault, &good_settings).unwrap();
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].path, "Alpha.md");
        assert!(!vault_dir.join("caches").exists());

        let cache_file = cache_path_for(&good_settings, &vault.root()).unwrap();
        assert!(cache_file.exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&cache_file).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }

        // Cache hit keeps exact entry; editing note invalidates (mtime, size) stamp.
        let second = read_vault_nav_index(&vault, &good_settings).unwrap();
        assert_eq!(second, first);

        let old_text = vault.read_note("Alpha.md").unwrap();
        vault
            .write_note("Alpha.md", "# Alpha\nUpdated body #two\n- [ ] New task\n", &old_text)
            .unwrap();
        let third = read_vault_nav_index(&vault, &good_settings).unwrap();
        assert_eq!(third.len(), 1);
        assert_eq!(third[0].tags, vec!["two"]);
        assert_eq!(third[0].tasks_open, 1);

        // Incremental update_nav_index_entries upserts and deletes cleanly.
        let mut custom = third[0].clone();
        custom.excerpt = "Custom live update".to_owned();
        update_nav_index_entries(&vault, &good_settings, vec![custom.clone()], vec![]).unwrap();
        let cached = read_cache_file(&cache_file).unwrap();
        assert_eq!(cached.get("Alpha.md").unwrap().meta.excerpt, "Custom live update");

        update_nav_index_entries(&vault, &good_settings, vec![], vec!["Alpha.md".to_owned()]).unwrap();
        let cached_after = read_cache_file(&cache_file).unwrap();
        assert!(!cached_after.contains_key("Alpha.md"));
    }

    #[test]
    fn extracts_demo_vault_fixtures_cleanly() {
        let demo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../demo-vault");
        if !demo.is_dir() {
            return;
        }
        let vault = Vault::open(&demo).unwrap();
        let tmp_cfg = tempfile::tempdir().unwrap();
        let settings = Settings::new(tmp_cfg.path());
        let entries = read_vault_nav_index(&vault, &settings).unwrap();
        assert!(entries.len() > 50);

        let podcast = entries
            .iter()
            .find(|e| e.path == "Rating/podcasts/Rhythm Without a Clock.md")
            .expect("podcast note");
        assert_eq!(podcast.raw_cover.as_deref(), Some("rhythm-without-a-clock.svg"));
        assert!(podcast.excerpt.contains("Two good questions in it."));

        let day = entries
            .iter()
            .find(|e| e.path == "Calendar/2026/days 2026/01.08.2026.md")
            .expect("daily note");
        assert_eq!(day.fm_created_day, None, "periodic daily note date is not a creation timestamp");
        assert_eq!(day.tasks_total, 6);
        assert_eq!(day.tasks_open, 2);
        assert!(day.tags.contains(&"Daily".to_owned()));
        assert!(day.tags.contains(&"daily/book".to_owned()));
    }

    #[test]
    fn bench_10k_cold_and_warm_cache() {
        let dir = tempfile::tempdir().unwrap();
        let vault_dir = dir.path().join("vault10k");
        fs::create_dir_all(&vault_dir).unwrap();
        for folder_idx in 0..20 {
            let sub = vault_dir.join(format!("Folder{folder_idx:02}"));
            fs::create_dir_all(&sub).unwrap();
            for i in 0..500usize {
                let idx: usize = folder_idx * 500 + i;
                let content = format!(
                    "---\ntags: [topic/t{}, area{}]\nstatus: active\ncreatedAt: 2026-06-15T10:00:00Z\n---\n# Note {idx}\nQuiet prose about [[Note {}]] with #inline/tag{}.\n- [ ] Task one\n- [x] Done task\n",
                    idx % 25,
                    folder_idx,
                    idx.saturating_sub(1),
                    idx % 10,
                );
                fs::write(sub.join(format!("Note-{idx:05}.md")), content).unwrap();
            }
        }

        let vault = Vault::open(&vault_dir).unwrap();
        let settings = Settings::new(dir.path().join("config"));
        let (walked, _) = vault.walk_with_paths(false).unwrap();
        assert_eq!(walked.len(), 10_000);

        let cold_start = Instant::now();
        let cold = build_or_load_nav_index(&vault, &settings, &walked, true).unwrap();
        let cold_ms = cold_start.elapsed().as_millis();
        assert_eq!(cold.len(), 10_000);

        let warm_start = Instant::now();
        let warm = build_or_load_nav_index(&vault, &settings, &walked, true).unwrap();
        let warm_ms = warm_start.elapsed().as_millis();
        assert_eq!(warm.len(), 10_000);
        assert_eq!(warm[0], cold[0]);
        assert_eq!(warm[9_999], cold[9_999]);

        // Debug builds run slower than release; guard generously while verifying warm << cold.
        let warm_budget_ms: u128 = if cfg!(debug_assertions) { 500 } else { 40 };
        assert!(
            warm_ms < warm_budget_ms,
            "warm 10k cache validation took {warm_ms}ms (cold {cold_ms}ms, budget {warm_budget_ms}ms)"
        );
    }

    #[test]
    fn extract_note_nav_meta_handles_multibyte_utf8_wikilinks() {
        let note = "See [[Привет]], [[🔥]], [[Café!]], [[日本語a]], [[Привет.MD]], and [[Заметки#Раздел|Алиас]].";
        let meta = extract_note_nav_meta("Utf8.md", note, 1, note.len() as u64);
        assert_eq!(
            meta.excerpt,
            "See Привет, 🔥, Café!, 日本語a, Привет, and Алиас."
        );
    }

    #[test]
    fn parse_fm_date_rejects_multibyte_and_signed_garbage_without_panicking() {
        for bad in [
            "2026-08-01T10:00+🔥",
            "2026-08-01T10:00+中a",
            "2026-08-01T10:00-aéa",
            "2026-08-01T10:00+-5:-3",
            "2026-+5-+1",
            "2026-08-01T+1:00Z",
        ] {
            assert_eq!(parse_fm_date(bad), None, "expected None for {bad}");
        }
        assert_eq!(
            parse_fm_date("2026-08-01T10:00+02:30"),
            Some((Some(1_785_569_400_000), "2026-08-01".to_owned()))
        );
    }

    #[test]
    fn handles_inline_code_comments_escaped_flow_list_flow_map_comment_and_cover_extensions() {
        let note = concat!(
            "---\n",
            "title: \"Quote Test\"\n",
            "meta: {a: 1, b: \"x#y\"} # trailing flow map comment\n",
            "tags: [\"alpha\", \"a\\\"b\", \"beta/sub\"]\n",
            "---\n",
            "Use `<!--` and `%%` inside code spans without swallowing the note.\n",
            "![[unsupported.avif]]\n",
            "![[unsupported.heic]]\n",
            "![[supported.webp]]\n",
            "- [ ] Visible task #kept\n",
        );
        let meta = extract_note_nav_meta("Edge.md", note, 1, note.len() as u64);
        assert_eq!(meta.title.as_deref(), Some("Quote Test"));
        assert!(meta.tags.contains(&"alpha".to_owned()));
        assert!(meta.tags.contains(&"beta/sub".to_owned()));
        assert!(meta.tags.contains(&"kept".to_owned()));
        assert_eq!(meta.raw_cover.as_deref(), Some("supported.webp"));
        assert_eq!(meta.tasks_total, 1);
        assert_eq!(meta.tasks_open, 1);
        assert!(meta.excerpt.contains("without swallowing the note."));
    }

    #[test]
    fn decode_cache_rejects_crafted_huge_count_without_oom() {
        let mut crafted = Vec::new();
        crafted.extend_from_slice(CACHE_MAGIC);
        crafted.extend_from_slice(&CACHE_VERSION.to_le_bytes());
        crafted.extend_from_slice(&(250_000u32).to_le_bytes());
        assert!(decode_cache(&crafted).is_none());
    }

    #[test]
    fn detects_same_ms_equal_size_edit_via_inode_and_real_disk_stamp_hits_warm() {
        let dir = tempfile::tempdir().unwrap();
        let vault_dir = dir.path().join("vault");
        let cfg_dir = dir.path().join("cfg");
        fs::create_dir_all(&vault_dir).unwrap();
        let note_path = vault_dir.join("Task.md");
        fs::write(&note_path, "- [ ] Toggle me\n").unwrap();
        let fixed_time = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_750_000_000);
        {
            let f = fs::File::options().write(true).open(&note_path).unwrap();
            f.set_modified(fixed_time).unwrap();
        }

        let vault = Vault::open(&vault_dir).unwrap();
        let settings = Settings::new(&cfg_dir);
        let first = read_vault_nav_index(&vault, &settings).unwrap();
        assert_eq!(first[0].tasks_open, 1);

        // Equal-size edit via Vault::write_note (RENAME_SWAP changes inode), then clamp mtime back
        // to the exact same timestamp to simulate same-ms / coarse-FS modification.
        vault
            .write_note("Task.md", "- [x] Toggle me\n", "- [ ] Toggle me\n")
            .unwrap();
        {
            let f = fs::File::options().write(true).open(&note_path).unwrap();
            f.set_modified(fixed_time).unwrap();
        }

        let second = read_vault_nav_index(&vault, &settings).unwrap();
        assert_eq!(second[0].tasks_open, 0);

        // Passing a bogus JS Date.now() timestamp to update_nav_index_entries must still record
        // the real filesystem stamp so the subsequent load is a 100% cache hit.
        let mut custom = second[0].clone();
        custom.modified = 9_999_999_999_999;
        custom.size = 999_999;
        custom.excerpt = "Stamped from disk".to_owned();
        update_nav_index_entries(&vault, &settings, vec![custom], vec![]).unwrap();

        let third = read_vault_nav_index(&vault, &settings).unwrap();
        assert_eq!(third[0].excerpt, "Stamped from disk");
        assert_eq!(third[0].size, "- [x] Toggle me\n".len() as u64);
    }

    #[test]
    fn concurrent_background_persist_and_incremental_updates_never_lose_entries() {
        let dir = tempfile::tempdir().unwrap();
        let vault_dir = dir.path().join("vault");
        let cfg_dir = dir.path().join("cfg");
        fs::create_dir_all(&vault_dir).unwrap();
        for i in 0..500usize {
            fs::write(
                vault_dir.join(format!("Note-{i:04}.md")),
                format!("# Note {i}\nBody {i}\n"),
            )
            .unwrap();
        }
        let vault = Arc::new(Vault::open(&vault_dir).unwrap());
        let settings = Arc::new(Settings::new(&cfg_dir));
        let (walked, _) = vault.walk_with_paths(false).unwrap();

        // Trigger async background persist on cold cache (no cache file yet).
        let _ = build_or_load_nav_index(&vault, &settings, &walked, false).unwrap();

        // Concurrently fire 8 incremental update_nav_index_entries threads immediately.
        let mut handles = Vec::new();
        for t in 0..8usize {
            let v = Arc::clone(&vault);
            let s = Arc::clone(&settings);
            handles.push(std::thread::spawn(move || {
                let path = format!("Note-{t:04}.md");
                let mut meta = extract_note_nav_meta(&path, &format!("# Note {t}\nUpdated {t}"), 0, 0);
                meta.excerpt = format!("Live thread update {t}");
                update_nav_index_entries(&v, &s, vec![meta], vec![]).unwrap();
            }));
        }
        for h in handles {
            h.join().unwrap();
        }

        // Wait briefly for the detached background writer to settle, then verify all 500 entries
        // and all 8 incremental updates survived in the cache file.
        let cache_file = cache_path_for(&settings, &vault.root()).unwrap();
        let mut final_map = HashMap::new();
        for _ in 0..50 {
            if let Ok(map) = read_cache_file(&cache_file)
                && map.len() == 500
            {
                final_map = map;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert_eq!(final_map.len(), 500, "cold-start cache must retain all 500 entries");
        for t in 0..8usize {
            let key = format!("Note-{t:04}.md");
            assert_eq!(
                final_map.get(&key).map(|e| e.meta.excerpt.as_str()),
                Some(format!("Live thread update {t}").as_str()),
                "incremental update for {key} was lost"
            );
        }
    }

    #[test]
    fn concurrent_cold_scan_never_overwrites_newer_live_edits_or_resurrects_deletions() {
        // Test BOTH worst-case deterministic interleaving (updates land AFTER walk_with_paths
        // and BEFORE build_or_load_nav_index_with_cache enters) AND true multi-threaded races.
        for delay_scan_ms in [0u64, 5u64] {
            let dir = tempfile::tempdir().unwrap();
            let vault_dir = dir.path().join("vault");
            let cfg_dir = dir.path().join("cfg");
            fs::create_dir_all(&vault_dir).unwrap();
            for i in 0..300usize {
                fs::write(
                    vault_dir.join(format!("Note-{i:04}.md")),
                    format!("# Note {i}\nOriginal {i}\n"),
                )
                .unwrap();
            }
            let vault = Arc::new(Vault::open(&vault_dir).unwrap());
            let settings = Arc::new(Settings::new(&cfg_dir));
            let mem = Arc::new(RwLock::new(NavIndexMemCache::default()));

            // Mirror production `read_vault_nav_index_ezn1` / `bootstrap_workspace`: capture
            // `scan_start_gen` strictly BEFORE `walk_with_paths`.
            let scan_start_gen = current_generation(&vault, &settings, &mem);
            let (walked, _) = vault.walk_with_paths(false).unwrap();

            let v_scan = Arc::clone(&vault);
            let s_scan = Arc::clone(&settings);
            let m_scan = Arc::clone(&mem);
            let scan_handle = std::thread::spawn(move || {
                if delay_scan_ms > 0 {
                    std::thread::sleep(std::time::Duration::from_millis(delay_scan_ms));
                }
                build_or_load_nav_index_with_cache(
                    &v_scan,
                    &s_scan,
                    &m_scan,
                    &walked,
                    scan_start_gen,
                    false,
                )
                .unwrap();
            });

            let mut upd_handles = Vec::new();
            for t in 0..6usize {
                let v = Arc::clone(&vault);
                let s = Arc::clone(&settings);
                let m = Arc::clone(&mem);
                upd_handles.push(std::thread::spawn(move || {
                    if delay_scan_ms == 0 && t % 2 == 1 {
                        std::thread::yield_now();
                    }
                    let path = format!("Note-{t:04}.md");
                    let mut meta = extract_note_nav_meta(&path, &format!("# Note {t}\nOriginal {t}\n"), 0, 0);
                    meta.tags.push(format!("live-tag-{t}"));
                    let removed = if t == 0 { vec!["Note-0299.md".to_owned()] } else { vec![] };
                    update_nav_index_entries_cached(&v, &s, &m, vec![meta], removed, t % 2 == 0).unwrap();
                }));
            }
            scan_handle.join().unwrap();
            for h in upd_handles {
                h.join().unwrap();
            }

            // Wait for async flush to settle and assert disk cache has all 6 tag edits and Note-0299 removed.
            let cache_file = cache_path_for(&settings, &vault.root()).unwrap();
            let slot = NavIndexMemCache::slot_for(&mem, &cache_file);
            for _ in 0..200 {
                let done = {
                    let g = slot.state.lock().unwrap();
                    !g.flushing && g.persisted_generation >= g.generation
                };
                if done {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(5));
            }

            let final_map = read_cache_file(&cache_file).expect("final cache file must exist");
            assert_eq!(
                final_map.len(),
                299,
                "deleted Note-0299.md must not be resurrected (delay_scan_ms={delay_scan_ms})"
            );
            assert!(!final_map.contains_key("Note-0299.md"));
            for t in 0..6usize {
                let key = format!("Note-{t:04}.md");
                assert!(
                    final_map
                        .get(&key)
                        .is_some_and(|e| e.meta.tags.iter().any(|tag| tag == &format!("live-tag-{t}"))),
                    "tag-only live update for {key} must survive concurrent cold scan (delay_scan_ms={delay_scan_ms})"
                );
            }
        }
    }

    #[test]
    fn single_pass_cold_open_and_ezb2_warm_hit_produce_complete_nav_index() {
        let dir = tempfile::tempdir().unwrap();
        let vault_dir = dir.path().join("vault");
        let cfg_dir = dir.path().join("cfg");
        fs::create_dir_all(&vault_dir).unwrap();
        for i in 0..80usize {
            fs::write(
                vault_dir.join(format!("Note-{i:03}.md")),
                format!("---\ntags: [t{}]\n---\n# Note {i}\nBody {i}\n- [ ] Task\n", i % 5),
            )
            .unwrap();
        }
        let vault = Vault::open(&vault_dir).unwrap();
        let settings = Settings::new(&cfg_dir);
        let mem = RwLock::new(NavIndexMemCache::default());

        // Phase A cold open with threshold 32 defers bulk extraction cleanly.
        let (walked, _) = vault.walk_with_paths(true).unwrap();
        let active = vault.read_notes_batch(&["Note-000.md".to_owned()], &[], &[]).unwrap();
        let phase_a = bootstrap_nav_index_ezn1(&vault, &settings, &mem, &walked, &active, current_generation(&vault, &settings, &mem), 32).unwrap();
        assert!(matches!(phase_a, BootstrapNav::DeferredCold));

        // Phase B extracts all remaining notes in the same single pass and returns EZN1 bytes.
        let excluded: HashSet<&str> = ["Note-000.md"].into_iter().collect();
        let (remaining_notes, nav_ezn1) = hydrate_notes_and_nav_ezn1(&vault, &settings, &mem, &excluded).unwrap();
        assert_eq!(remaining_notes.len(), 79);
        let ezn1 = nav_ezn1.expect("Phase B must emit EZN1 bytes on cold open");
        let decoded = decode_cache(&ezn1).expect("valid EZN1 v3 payload");
        assert_eq!(decoded.len(), 80);
        assert!(decoded.contains_key("Note-000.md"));
        assert!(decoded.contains_key("Note-079.md"));

        // Subsequent Phase A hits warm memory cache immediately without re-extracting.
        let phase_a_warm = bootstrap_nav_index_ezn1(&vault, &settings, &mem, &walked, &active, current_generation(&vault, &settings, &mem), 32).unwrap();
        let BootstrapNav::Ready(warm_ezn1) = phase_a_warm else {
            panic!("expected warm Ready hit after Phase B");
        };
        assert_eq!(decode_cache(&warm_ezn1).unwrap().len(), 80);
    }

    #[test]
    #[ignore = "10,000-note release performance benchmark; run with --release --ignored --nocapture"]
    fn bench_10k_perf_targets_release() {
        let dir = tempfile::tempdir().unwrap();
        let vault_dir = dir.path().join("vault10k");
        let cfg_dir = dir.path().join("cfg");
        fs::create_dir_all(&vault_dir).unwrap();
        for folder_idx in 0..20 {
            let sub = vault_dir.join(format!("Folder{folder_idx:02}"));
            fs::create_dir_all(&sub).unwrap();
            for i in 0..500usize {
                let idx = folder_idx * 500 + i;
                let content = format!(
                    "---\ntitle: Note {idx}\nstatus: active\npriority: p{}\ncreatedAt: 2026-06-15T10:00:00Z\ntags: [topic/t{}, area{}]\n---\n# Note {idx}\nQuiet prose about [[Note {}]] with #inline/tag{}.\n- [ ] Task one\n- [x] Done task\n",
                    idx % 3,
                    idx % 25,
                    folder_idx,
                    idx.saturating_sub(1),
                    idx % 10,
                );
                fs::write(sub.join(format!("Note-{idx:05}.md")), content).unwrap();
            }
        }
        let vault = Vault::open(&vault_dir).unwrap();
        let settings = Settings::new(&cfg_dir);
        let mem = RwLock::new(NavIndexMemCache::default());

        // 1. Phase A Cold Open (walk + active tab read + DeferredCold check + EZB2 frame)
        let t_phase_a_cold = Instant::now();
        let (mut walked, mut folders) = vault.walk_with_paths(true).unwrap();
        walked.sort_by(|a, b| a.0.path.cmp(&b.0.path));
        folders.sort();
        let mut files: Vec<VaultFile> = walked.iter().map(|(f, _, _)| f.clone()).collect();
        files.sort_by(|a, b| a.path.cmp(&b.path));
        let active = vault.read_notes_batch(&["Folder00/Note-00000.md".to_owned()], &[], &[]).unwrap();
        let nav_cold = bootstrap_nav_index_ezn1(&vault, &settings, &mem, &walked, &active, current_generation(&vault, &settings, &mem), 256).unwrap();
        assert!(matches!(nav_cold, BootstrapNav::DeferredCold));
        let meta_bytes = serde_json::to_vec(&files).unwrap();
        let _frame_a = vault::encode_snapshot_frame_v2(&meta_bytes, &[], &active);
        let phase_a_cold_ms = t_phase_a_cold.elapsed().as_secs_f64() * 1000.0;

        // 2. Phase B Single-Pass Cold Hydration (read 9,999 notes + extract 10k nav + EZN1 + EZB2)
        let t_phase_b = Instant::now();
        let excluded: HashSet<&str> = ["Folder00/Note-00000.md"].into_iter().collect();
        let (rem_notes, nav_ezn1) = hydrate_notes_and_nav_ezn1(&vault, &settings, &mem, &excluded).unwrap();
        assert_eq!(rem_notes.len(), 9_999);
        let ezn1_bytes = nav_ezn1.expect("Phase B EZN1");
        let _frame_b = vault::encode_snapshot_frame_v2(b"{}", &ezn1_bytes, &rem_notes);
        let phase_b_single_pass_ms = t_phase_b.elapsed().as_secs_f64() * 1000.0;

        // Wait for async disk persist to finish so we can benchmark warm cold-process disk load too.
        let cache_file = cache_path_for(&settings, &vault.root()).unwrap();
        for _ in 0..100 {
            if cache_file.exists() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }

        // 3. Warm Nav + EZB2 IPC (in-memory hit)
        let t_warm_mem = Instant::now();
        let BootstrapNav::Ready(warm_ezn1_mem) =
            bootstrap_nav_index_ezn1(&vault, &settings, &mem, &walked, &active, current_generation(&vault, &settings, &mem), 256).unwrap()
        else {
            panic!("expected warm mem hit");
        };
        let _frame_warm_mem = vault::encode_snapshot_frame_v2(&meta_bytes, &warm_ezn1_mem, &active);
        let warm_mem_nav_ipc_ms = t_warm_mem.elapsed().as_secs_f64() * 1000.0;

        // 4. Warm Nav + EZB2 IPC (fresh process reading EZN1 from disk)
        let fresh_mem = RwLock::new(NavIndexMemCache::default());
        let t_warm_disk = Instant::now();
        let BootstrapNav::Ready(warm_ezn1_disk) =
            bootstrap_nav_index_ezn1(&vault, &settings, &fresh_mem, &walked, &active, current_generation(&vault, &settings, &fresh_mem), 256).unwrap()
        else {
            panic!("expected warm disk hit");
        };
        let _frame_warm_disk = vault::encode_snapshot_frame_v2(&meta_bytes, &warm_ezn1_disk, &active);
        let warm_disk_nav_ipc_ms = t_warm_disk.elapsed().as_secs_f64() * 1000.0;

        // 5. Incremental update_nav_index_entries(1) via in-memory cache + coalesced async persist
        let mut update_samples = Vec::with_capacity(15);
        for i in 0..15usize {
            let p = format!("Folder00/Note-{i:05}.md");
            let meta = extract_note_nav_meta(&p, "# Updated\nQuick edit\n", 0, 0);
            let t0 = Instant::now();
            update_nav_index_entries_cached(&vault, &settings, &mem, vec![meta], vec![], false).unwrap();
            update_samples.push(t0.elapsed().as_secs_f64() * 1000.0);
        }
        update_samples.sort_by(|a, b| a.total_cmp(b));
        let update_p50_ms = update_samples[update_samples.len() / 2];

        // 6. Flat 5,000-note folder walk (work-stealing / parallel lstat)
        let flat_dir = dir.path().join("flat5k");
        fs::create_dir_all(&flat_dir).unwrap();
        for i in 0..5_000usize {
            fs::write(flat_dir.join(format!("Flat-{i:04}.md")), "# Flat\nBody\n").unwrap();
        }
        let flat_vault = Vault::open(&flat_dir).unwrap();
        let t_flat = Instant::now();
        let (flat_walked, _) = flat_vault.walk_with_paths(true).unwrap();
        let flat_5k_walk_ms = t_flat.elapsed().as_secs_f64() * 1000.0;
        assert_eq!(flat_walked.len(), 5_000);

        // 7. Media warm cache hit & 304 hit benchmark
        let media_vault_dir = dir.path().join("media_vault");
        let media_cache_dir = dir.path().join("media_cache");
        fs::create_dir_all(&media_vault_dir).unwrap();
        // Minimal valid 1x1 PNG
        let tiny_png: &[u8] = &[
            0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D, 0x49, 0x48,
            0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00,
            0x00, 0x90, 0x77, 0x53, 0xDE, 0x00, 0x00, 0x00, 0x0C, 0x49, 0x44, 0x41, 0x54, 0x08,
            0xD7, 0x63, 0xF8, 0xCF, 0xC0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xDD, 0x8D,
            0xB0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
        ];
        fs::write(media_vault_dir.join("cover.png"), tiny_png).unwrap();
        let m_vault = Vault::open(&media_vault_dir).unwrap();
        let m_cache = crate::media::MediaCache::new(media_cache_dir);
        let req = crate::media::MediaRequest { path: "cover.png".into(), width: Some(160) };
        let cold_m = crate::media::serve_media(&m_vault, &m_cache, &req, None);
        assert_eq!(cold_m.status, 200);
        let etag = cold_m.etag.clone().unwrap();

        let t_m_warm = Instant::now();
        for _ in 0..200 {
            let r = crate::media::serve_media(&m_vault, &m_cache, &req, None);
            assert_eq!(r.status, 200);
        }
        let media_warm_ms = (t_m_warm.elapsed().as_secs_f64() * 1000.0) / 200.0;

        let t_m_304 = Instant::now();
        for _ in 0..200 {
            let r = crate::media::serve_media(&m_vault, &m_cache, &req, Some(&etag));
            assert_eq!(r.status, 304);
        }
        let media_304_ms = (t_m_304.elapsed().as_secs_f64() * 1000.0) / 200.0;

        println!("=== Commit 7 Rust 10k Performance Benchmarks (--release) ===");
        println!("Phase A cold open (10k):           {phase_a_cold_ms:.2} ms (baseline: 509.8 ms)");
        println!("Phase B single-pass read+nav:      {phase_b_single_pass_ms:.2} ms (total cold I/O: {:.2} ms vs 660.2 ms)", phase_a_cold_ms + phase_b_single_pass_ms);
        println!("Warm nav+EZB2 IPC (in-memory):     {warm_mem_nav_ipc_ms:.2} ms (baseline: 45.14 ms)");
        println!("Warm nav+EZB2 IPC (cold-proc disk):{warm_disk_nav_ipc_ms:.2} ms (EZN1: {:.2} MB vs 6.84 MB JSON)", ezn1_bytes.len() as f64 / (1024.0 * 1024.0));
        println!("update_nav_index_entries(1) p50:   {update_p50_ms:.4} ms (baseline: 12.87 ms)");
        println!("Flat 5k folder walk:               {flat_5k_walk_ms:.2} ms");
        println!("media::serve_media warm / 304:     {media_warm_ms:.4} ms / {media_304_ms:.4} ms (baseline: 0.057 ms / 0.017 ms)");
    }
}
