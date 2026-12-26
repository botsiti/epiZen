//! Incremental per-note summary metadata for Notebook Navigator (`NoteNavMeta`) with an
//! app-owned, outside-vault `(path, modified, size)` binary stamp cache.
//!
//! Nothing is ever written inside the vault. Cache files live under
//! `<EPIZEN_CONFIG_DIR>/caches/nav-index-<sha256>.bin` with `0o600` permissions on Unix,
//! verified via `Settings::directory_outside_vault` and written atomically via temp + rename.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::settings::Settings;
use crate::vault::{self, FileKind, Vault, VaultError, VaultFile};

const CACHE_MAGIC: &[u8; 4] = b"EZN1";
const CACHE_VERSION: u32 = 1;
const MAX_CACHE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_CACHE_ENTRIES: usize = 250_000;
const MAX_TITLE_CHARS: usize = 160;
const MAX_EXCERPT_CHARS: usize = 220;
const EXCERPT_ACCUM_LIMIT: usize = 260;
const MAX_PROPS: usize = 24;
const MAX_PROP_VALUE_CHARS: usize = 120;
const MAX_PROP_LIST_ITEMS: usize = 8;

const IMAGE_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "heic",
];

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

/// Loads cached summaries for `walked_notes`, extracts only missing or stale `(modified, size)`
/// entries in parallel via `std::thread::scope`, and atomically persists the updated cache
/// strictly outside the vault.
pub fn build_or_load_nav_index(
    vault: &Vault,
    settings: &Settings,
    walked_notes: &[(VaultFile, PathBuf)],
    persist_sync: bool,
) -> Result<Vec<NoteNavMeta>, VaultError> {
    let root = vault.root();
    let cache_path = cache_path_for(settings, &root).ok();
    let cached_map = cache_path
        .as_deref()
        .and_then(|path| read_cache_file(path).ok())
        .unwrap_or_default();

    let mut hits: Vec<NoteNavMeta> = Vec::with_capacity(walked_notes.len());
    let mut misses: Vec<(&VaultFile, &PathBuf)> = Vec::new();
    let mut present_paths: HashSet<&str> = HashSet::with_capacity(walked_notes.len());

    for (file, real) in walked_notes {
        if file.kind != FileKind::Note {
            continue;
        }
        present_paths.insert(file.path.as_str());
        if let (Some(modified), Some(size)) = (file.modified, file.size)
            && let Some(entry) = cached_map.get(file.path.as_str())
            && entry.modified == modified
            && entry.size == size
        {
            hits.push(entry.clone());
            continue;
        }
        misses.push((file, real));
    }

    let had_stale = cached_map.len() != present_paths.len()
        || cached_map.keys().any(|k| !present_paths.contains(k.as_str()));
    let dirty = !misses.is_empty() || had_stale;

    if !misses.is_empty() {
        let extracted = extract_parallel(&misses);
        hits.extend(extracted);
    }

    hits.sort_by(|a, b| a.path.cmp(&b.path));

    if dirty && let Some(path) = cache_path {
        if persist_sync {
            let _ = write_cache_file(&path, &root, &hits);
        } else {
            let snapshot = hits.clone();
            let root_owned = root.clone();
            let _ = std::thread::Builder::new()
                .name("epizen-nav-cache".into())
                .spawn(move || {
                    let _ = write_cache_file(&path, &root_owned, &snapshot);
                });
        }
    }

    Ok(hits)
}

/// Walks the vault once and builds/loads its `NoteNavMeta` summary index.
pub fn read_vault_nav_index(vault: &Vault, settings: &Settings) -> Result<Vec<NoteNavMeta>, VaultError> {
    let (entries, _) = vault.walk_with_paths(false)?;
    build_or_load_nav_index(vault, settings, &entries, true)
}

/// Incrementally upserts/removes entries in the outside-vault stamp cache without rescanning.
pub fn update_nav_index_entries(
    vault: &Vault,
    settings: &Settings,
    upserts: Vec<NoteNavMeta>,
    removed: Vec<String>,
) -> io::Result<()> {
    let root = vault.root();
    let path = cache_path_for(settings, &root)?;
    let mut map = read_cache_file(&path).unwrap_or_default();

    for del in removed {
        if vault::plain_path(&del, FileKind::Note).is_ok() {
            map.remove(&del);
        }
    }
    for mut entry in upserts {
        if vault::plain_path(&entry.path, FileKind::Note).is_err() {
            continue;
        }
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
        map.insert(entry.path.clone(), entry);
    }

    let mut entries: Vec<NoteNavMeta> = map.into_values().collect();
    entries.sort_by(|a, b| a.path.cmp(&b.path));
    write_cache_file(&path, &root, &entries)
}

fn extract_parallel(misses: &[(&VaultFile, &PathBuf)]) -> Vec<NoteNavMeta> {
    let extract_chunk = |chunk: &[(&VaultFile, &PathBuf)]| -> Vec<NoteNavMeta> {
        chunk
            .iter()
            .filter_map(|(file, real)| {
                let text = vault::read_verified_note(real)?;
                Some(extract_note_nav_meta(
                    &file.path,
                    &text,
                    file.modified.unwrap_or(0),
                    file.size.unwrap_or(text.len() as u64),
                ))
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
        return extract_chunk(misses);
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
        jobs.into_iter()
            .flat_map(|(chunk, job)| match job {
                Ok(handle) => handle.join().expect("nav index extractor panicked"),
                Err(_) => extract_chunk(chunk),
            })
            .collect()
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

    for (key, value) in &fm_entries {
        let lower = key.to_ascii_lowercase();
        if lower == "title"
            && title.is_none()
            && let FmValue::Scalar(s) = value
        {
            let trimmed = s.trim();
            if !trimmed.is_empty() {
                title = Some(take_chars(trimmed, MAX_TITLE_CHARS));
            }
        }
        if lower == "period" && !value.is_empty() {
            is_periodic = true;
        }
        if matches!(lower.as_str(), "tags" | "tag" | "cssclasses" | "cssclass") {
            let mut check_periodic = |raw: &str| {
                let norm = raw.trim().trim_start_matches('#').to_ascii_lowercase();
                if matches!(
                    norm.as_str(),
                    "daily" | "weekly" | "monthly" | "quarterly" | "yearly"
                ) {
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
        if matches!(lower.as_str(), "tags" | "tag") {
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
        if props.len() < MAX_PROPS && !matches!(lower.as_str(), "tags" | "tag") {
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
    for cover_key in ["cover", "image", "thumbnail", "thumb", "banner"] {
        if let Some((_, FmValue::Scalar(val))) = fm_entries
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(cover_key))
            && let Some(clean) = normalize_cover_target(val, false)
        {
            raw_cover = Some(clean);
            break;
        }
    }

    // Creation date from frontmatter in strict priority order.
    let mut fm_created_ms: Option<i64> = None;
    let mut fm_created_day: Option<String> = None;
    let date_keys: &[&str] = if is_periodic {
        &["createdat", "created_at", "created", "addedat"]
    } else {
        &["createdat", "created_at", "created", "addedat", "date"]
    };
    for candidate_key in date_keys {
        if let Some((_, FmValue::Scalar(val))) = fm_entries
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(candidate_key))
            && let Some((ms, day)) = parse_fm_date(val)
        {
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
            if !rest.ends_with('}') {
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
                cur.push(match ch {
                    'n' => '\n',
                    't' => '\t',
                    'r' => '\r',
                    other => other,
                });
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
    let year: i32 = s.get(0..4)?.parse().ok()?;
    let month: u32 = s.get(5..7)?.parse().ok()?;
    let day: u32 = s.get(8..10)?.parse().ok()?;
    if !(1900..=2999).contains(&year) || !(1..=12).contains(&month) || day == 0 || day > days_in_month(year, month) {
        return None;
    }
    let day_str = s[0..10].to_owned();
    if s.len() == 10 {
        return Some((None, day_str));
    }
    let sep = b[10];
    if sep != b'T' && sep != b't' && sep != b' ' {
        return None;
    }
    let rest = &s[11..];
    if rest.len() < 5 || rest.as_bytes()[2] != b':' {
        return None;
    }
    let hour: u32 = rest.get(0..2)?.parse().ok()?;
    let minute: u32 = rest.get(3..5)?.parse().ok()?;
    if hour > 23 || minute > 59 {
        return None;
    }
    let mut cursor = 5;
    let mut second: u32 = 0;
    let mut millis: u32 = 0;
    if rest.as_bytes().get(cursor) == Some(&b':') {
        second = rest.get(cursor + 1..cursor + 3)?.parse().ok()?;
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
            let frac = &rest[frac_start..cursor];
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
    let tz = &rest[cursor..];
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
        let tz_digits = &tz[1..];
        let (oh, om): (i64, i64) = if tz_digits.len() == 5 && tz_digits.as_bytes()[2] == b':' {
            (tz_digits[0..2].parse().ok()?, tz_digits[3..5].parse().ok()?)
        } else if tz_digits.len() == 4 {
            (tz_digits[0..2].parse().ok()?, tz_digits[2..4].parse().ok()?)
        } else {
            return None;
        };
        if oh > 23 || om > 59 {
            return None;
        }
        sign * (oh * 60 + om)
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

fn strip_comments_line(line: &str, in_html: &mut bool, in_obs: &mut bool) -> String {
    if !*in_html && !*in_obs && !line.contains("<!--") && !line.contains("%%") {
        return line.to_owned();
    }
    let mut out = String::with_capacity(line.len());
    let mut i = 0;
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
    out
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
    if base.len() >= 3 && base[base.len() - 3..].eq_ignore_ascii_case(".md") {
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

    collapse_ws(&out)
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

fn encode_cache(entries: &[NoteNavMeta]) -> Vec<u8> {
    let mut buf = Vec::with_capacity(12 + entries.len() * 192);
    buf.extend_from_slice(CACHE_MAGIC);
    buf.extend_from_slice(&CACHE_VERSION.to_le_bytes());
    buf.extend_from_slice(&(entries.len() as u32).to_le_bytes());
    for e in entries {
        write_str(&mut buf, &e.path);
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

fn decode_cache(bytes: &[u8]) -> Option<HashMap<String, NoteNavMeta>> {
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
    let mut map = HashMap::with_capacity(count);
    for _ in 0..count {
        let path = read_str(bytes, &mut cursor)?;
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
        let mut tags = Vec::with_capacity(tag_count);
        for _ in 0..tag_count {
            tags.push(read_str(bytes, &mut cursor)?);
        }
        let fm_tag_count = read_u16(bytes, &mut cursor)?;
        let prop_count = read_u32(bytes, &mut cursor)? as usize;
        if prop_count > 1_000 {
            return None;
        }
        let mut props = Vec::with_capacity(prop_count);
        for _ in 0..prop_count {
            let k = read_str(bytes, &mut cursor)?;
            let v = read_str(bytes, &mut cursor)?;
            props.push((k, v));
        }
        let tasks_total = read_u16(bytes, &mut cursor)?;
        let tasks_open = read_u16(bytes, &mut cursor)?;
        map.insert(
            path.clone(),
            NoteNavMeta {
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
    let slice: [u8; 2] = bytes.get(*cursor..*cursor + 2)?.try_into().ok()?;
    *cursor += 2;
    Some(u16::from_le_bytes(slice))
}

fn read_u32(bytes: &[u8], cursor: &mut usize) -> Option<u32> {
    let slice: [u8; 4] = bytes.get(*cursor..*cursor + 4)?.try_into().ok()?;
    *cursor += 4;
    Some(u32::from_le_bytes(slice))
}

fn read_u64(bytes: &[u8], cursor: &mut usize) -> Option<u64> {
    let slice: [u8; 8] = bytes.get(*cursor..*cursor + 8)?.try_into().ok()?;
    *cursor += 8;
    Some(u64::from_le_bytes(slice))
}

fn read_i64(bytes: &[u8], cursor: &mut usize) -> Option<i64> {
    let slice: [u8; 8] = bytes.get(*cursor..*cursor + 8)?.try_into().ok()?;
    *cursor += 8;
    Some(i64::from_le_bytes(slice))
}

fn read_str(bytes: &[u8], cursor: &mut usize) -> Option<String> {
    let len = read_u32(bytes, cursor)? as usize;
    let slice = bytes.get(*cursor..*cursor + len)?;
    *cursor += len;
    std::str::from_utf8(slice).ok().map(str::to_owned)
}

fn read_opt_str(bytes: &[u8], cursor: &mut usize) -> Option<Option<String>> {
    match read_u8(bytes, cursor)? {
        0 => Some(None),
        1 => Some(Some(read_str(bytes, cursor)?)),
        _ => None,
    }
}

fn read_cache_file(path: &Path) -> io::Result<HashMap<String, NoteNavMeta>> {
    let meta = fs::symlink_metadata(path)?;
    if meta.file_type().is_symlink() || !meta.is_file() || meta.len() > MAX_CACHE_BYTES {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "invalid nav index cache"));
    }
    let file = vault::open_no_follow_read(path)?;
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    file.take(MAX_CACHE_BYTES + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_CACHE_BYTES {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "nav index cache too large"));
    }
    decode_cache(&bytes)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "corrupt nav index cache"))
}

fn write_cache_file(path: &Path, vault_root: &str, entries: &[NoteNavMeta]) -> io::Result<()> {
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

    let bytes = encode_cache(entries);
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
        file.write_all(&bytes)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            file.set_permissions(fs::Permissions::from_mode(0o600))?;
        }
        vault::barrier_sync(&file)?;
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
    vault::sync_parent_dir(&target);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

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
        assert_eq!(cached.get("Alpha.md").unwrap().excerpt, "Custom live update");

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
}
