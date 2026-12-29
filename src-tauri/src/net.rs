//! Epizen's sole app-owned network boundary:
//! - public library lookups (`HOSTS` / `HOST_SUFFIXES`),
//! - opt-in YouTube capture enrichment (`YOUTUBE_HOSTS`, off by default),
//! - user-triggered authenticated assistant and cloud voice requests (`api.openai.com`, `openrouter.ai`),
//! - user-configured GitHub vault sync (`api.github.com` and auth-stripped single-hop tarball redirects to `codeload.github.com`).
//!
//! Every URL, and every redirect, must be `https` to one of [`HOSTS`] (or a subdomain in
//! [`HOST_SUFFIXES`]); anything else is refused before a connection is made. Answers are capped
//! at [`MAX_BYTES`] and time out. MusicBrainz is asked at most once a second, as it requests,
//! and every request says who is asking ([`USER_AGENT`]). A cover reaches the vault only through
//! [`Vault::create_file`], so it never replaces a file.

use std::collections::HashMap;
use std::fmt;
use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use reqwest::{Client, Url, redirect};
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;

use crate::vault::{Vault, VaultError};

/// MusicBrainz asks every client to name itself and give a way to reach its author.
pub const USER_AGENT: &str = concat!(
    "Epizen/",
    env!("CARGO_PKG_VERSION"),
    " ( https://github.com/botsiti/epiZen )"
);
/// The most one answer may be: a page of search results, or a cover.
pub const MAX_BYTES: usize = 15 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(20);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const JSON_TIMEOUT: Duration = Duration::from_secs(6);
const JSON_CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
const FOREGROUND_BUDGET: Duration = Duration::from_secs(9);
const MAX_REDIRECTS: usize = 5;
/// MusicBrainz's rate limit: one request a second.
const MUSICBRAINZ_GAP: Duration = Duration::from_secs(1);
/// Gentle spacing for iTunes Search API (~20 requests/min sustained).
const ITUNES_GAP: Duration = Duration::from_millis(350);
const MAX_RETRY_AFTER: Duration = Duration::from_secs(30);
const MAX_INLINE_RETRY_WAIT: Duration = Duration::from_secs(3);

/// The hosts a lookup may reach: MusicBrainz and the Cover Art Archive (albums), the iTunes
/// Search API (podcasts and their episodes), Open Library (books), English Wikipedia (films and
/// books) and Wikidata (who made them, their year and genres).
pub const HOSTS: &[&str] = &[
    "musicbrainz.org",
    "coverartarchive.org",
    "archive.org",
    "itunes.apple.com",
    "openlibrary.org",
    "covers.openlibrary.org",
    "en.wikipedia.org",
    "www.wikidata.org",
];
/// Subdomains allowed as a family: the Cover Art Archive redirects to archive.org's mirrors
/// (`ia800…`, `dn…ca.archive.org`), iTunes artwork lives on `is1-ssl.mzstatic.com` and its kin,
/// and Wikipedia's posters and covers on `upload.wikimedia.org` and `thumb.wikimedia.org`.
pub const HOST_SUFFIXES: &[&str] = &[".archive.org", ".mzstatic.com", ".wikimedia.org"];

/// Strict allowlist for user-triggered YouTube capture enrichment (kept separate from `HOSTS`).
pub const YOUTUBE_HOSTS: &[&str] = &["www.youtube.com", "i.ytimg.com"];
/// Hard size cap for cached YouTube thumbnails: 512 KiB.
pub const YOUTUBE_THUMB_MAX_BYTES: usize = 512 * 1024;
/// Hard size cap for YouTube oEmbed JSON payloads: 64 KiB.
pub const YOUTUBE_OEMBED_MAX_BYTES: usize = 64 * 1024;
const YOUTUBE_TIMEOUT: Duration = Duration::from_secs(4);
const YOUTUBE_CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
const YOUTUBE_MAX_REDIRECTS: usize = 2;

/// Strict allowlist for optional GitHub vault sync (`src-tauri/src/git_sync.rs`).
pub const GITHUB_API_HOST: &str = "api.github.com";
pub const GITHUB_CODELOAD_HOST: &str = "codeload.github.com";
pub const GITHUB_API_BASE: &str = "https://api.github.com";
pub const GITHUB_TIMEOUT: Duration = Duration::from_secs(30);
pub const GITHUB_CONNECT_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct YoutubeEnrichment {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumb_path: Option<String>,
}

#[derive(Debug)]
pub enum NetError {
    /// Not `https`, or not one of the hosts above.
    NotAllowed(String),
    TooLarge,
    Status(u16),
    NotJson(String),
    NotAnImage,
    Http(String),
    Vault(VaultError),
}

impl fmt::Display for NetError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotAllowed(url) => write!(
                f,
                "Epizen only looks things up over https at MusicBrainz, the Cover Art Archive, iTunes, Open Library, Wikipedia and Wikidata, not at {url}"
            ),
            Self::TooLarge => write!(
                f,
                "the answer was larger than {} MB",
                MAX_BYTES / 1024 / 1024
            ),
            Self::Status(404) => write!(f, "not found"),
            Self::Status(429) => write!(f, "the service is rate limiting requests; try again in a moment"),
            Self::Status(503) => write!(f, "the service is busy; try again in a moment"),
            Self::Status(code) => write!(f, "the service answered {code}"),
            Self::NotJson(err) => write!(f, "the answer wasn't readable: {err}"),
            Self::NotAnImage => write!(f, "that isn't a JPEG, PNG, GIF or WebP image"),
            Self::Http(err) => write!(f, "{err}"),
            Self::Vault(err) => write!(f, "{err}"),
        }
    }
}

impl std::error::Error for NetError {}

impl From<VaultError> for NetError {
    fn from(err: VaultError) -> Self {
        Self::Vault(err)
    }
}

impl From<reqwest::Error> for NetError {
    fn from(err: reqwest::Error) -> Self {
        if err.is_timeout() {
            return Self::Http("the service took too long to answer".to_owned());
        }
        if err.is_connect() {
            return Self::Http("couldn't reach the service; are you online?".to_owned());
        }
        // A redirect the policy refused carries our own reason.
        Self::Http(err.without_url().to_string())
    }
}

/// Parses `url` and checks it may be fetched.
pub fn allowed(url: &str) -> Result<Url, NetError> {
    let parsed = Url::parse(url).map_err(|_| NetError::NotAllowed(url.to_owned()))?;
    check(&parsed)?;
    Ok(parsed)
}

/// `https` on the default port, no user name or password, and a host from the list. An address
/// (`https://93.184.216.34/`) is never a listed host.
fn check(url: &Url) -> Result<(), NetError> {
    let refuse = || NetError::NotAllowed(url.as_str().to_owned());
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return Err(refuse());
    }
    // `domain` is `None` for an address; the url crate gives it lowercase, in punycode.
    let Some(host) = url.domain() else {
        return Err(refuse());
    };
    let listed = HOSTS.contains(&host)
        || HOST_SUFFIXES
            .iter()
            .any(|suffix| host.len() > suffix.len() && host.ends_with(suffix));
    if listed { Ok(()) } else { Err(refuse()) }
}

/// Per-host request spacing so MusicBrainz and iTunes stay within their published budgets.
fn host_gap(host: &str) -> Duration {
    match host {
        "musicbrainz.org" => MUSICBRAINZ_GAP,
        "itunes.apple.com" => ITUNES_GAP,
        _ => Duration::ZERO,
    }
}

/// How long a request to MusicBrainz waits so it comes at least a second after the last one.
#[cfg(test)]
fn wait_after(last: Option<Instant>, now: Instant) -> Duration {
    last.map_or(Duration::ZERO, |last| {
        MUSICBRAINZ_GAP.saturating_sub(now.saturating_duration_since(last))
    })
}

/// Parses an HTTP `Retry-After` header value (delta-seconds or IMF-fixdate) clamped to
/// [`MAX_RETRY_AFTER`].
pub fn parse_retry_after(value: &str, now_unix_secs: u64) -> Option<Duration> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(seconds) = trimmed.parse::<u64>() {
        return Some(Duration::from_secs(seconds).min(MAX_RETRY_AFTER));
    }
    let target = parse_http_date_unix(trimmed)?;
    let delta = target.saturating_sub(now_unix_secs);
    Some(Duration::from_secs(delta).min(MAX_RETRY_AFTER))
}

fn parse_http_date_unix(value: &str) -> Option<u64> {
    // IMF-fixdate: "Sun, 06 Nov 1994 08:49:37 GMT"
    let rest = value.split_once(", ")?.1.trim();
    let parts: Vec<&str> = rest.split_whitespace().collect();
    if parts.len() != 5 || !parts[4].eq_ignore_ascii_case("GMT") {
        return None;
    }
    let day: i64 = parts[0].parse().ok()?;
    let month: i64 = match parts[1] {
        "Jan" => 1,
        "Feb" => 2,
        "Mar" => 3,
        "Apr" => 4,
        "May" => 5,
        "Jun" => 6,
        "Jul" => 7,
        "Aug" => 8,
        "Sep" => 9,
        "Oct" => 10,
        "Nov" => 11,
        "Dec" => 12,
        _ => return None,
    };
    let year: i64 = parts[2].parse().ok()?;
    let time_parts: Vec<&str> = parts[3].split(':').collect();
    if time_parts.len() != 3 {
        return None;
    }
    let hour: i64 = time_parts[0].parse().ok()?;
    let minute: i64 = time_parts[1].parse().ok()?;
    let second: i64 = time_parts[2].parse().ok()?;
    if !(1..=31).contains(&day)
        || !(0..=23).contains(&hour)
        || !(0..=59).contains(&minute)
        || !(0..=60).contains(&second)
        || year < 1970
    {
        return None;
    }
    // Howard Hinnant's civil-from-days inverse (UTC).
    let y = year - if month <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let secs = days * 86_400 + hour * 3_600 + minute * 60 + second;
    u64::try_from(secs).ok()
}

#[derive(Debug, Default, Clone, Copy)]
struct ProviderSchedule {
    last_slot: Option<Instant>,
    cooldown_until: Option<Instant>,
    cooldown_status: u16,
}

impl ProviderSchedule {
    fn reserve_slot(&mut self, now: Instant, gap: Duration, budget: Option<Duration>) -> Result<Duration, NetError> {
        if let Some(until) = self.cooldown_until {
            if until > now {
                let cooldown_wait = until.saturating_duration_since(now);
                if budget.is_some_and(|limit| cooldown_wait > MAX_INLINE_RETRY_WAIT || cooldown_wait >= limit) {
                    let status = if self.cooldown_status == 429 { 429 } else { 503 };
                    return Err(NetError::Status(status));
                }
            } else {
                self.cooldown_until = None;
                self.cooldown_status = 0;
            }
        }
        let mut target = now;
        if let Some(until) = self.cooldown_until
            && until > target
        {
            target = until;
        }
        if !gap.is_zero()
            && let Some(last) = self.last_slot
        {
            let next_gap = last + gap;
            if next_gap > target {
                target = next_gap;
            }
        }
        let wait = target.saturating_duration_since(now);
        if budget.is_some_and(|limit| wait >= limit) {
            return Err(NetError::Status(503));
        }
        self.last_slot = Some(target);
        Ok(wait)
    }

    fn record_cooldown(&mut self, now: Instant, status: u16, delay: Duration) {
        let until = now + delay;
        if self.cooldown_until.is_none_or(|existing| until > existing) {
            self.cooldown_until = Some(until);
            self.cooldown_status = status;
        }
    }
}

fn jitter_millis(now_nanos: u32) -> Duration {
    Duration::from_millis(150 + u64::from(now_nanos % 300))
}

fn retry_delay_for_status(
    status: u16,
    retry_after: Option<Duration>,
    elapsed: Duration,
    jitter: Duration,
) -> (Duration, bool) {
    let base = retry_after.unwrap_or(if status == 429 {
        Duration::from_millis(1_500)
    } else {
        Duration::from_millis(1_000)
    });
    let delay = base.saturating_add(jitter).min(MAX_RETRY_AFTER);
    let can_retry = delay <= MAX_INLINE_RETRY_WAIT
        && elapsed.saturating_add(delay).saturating_add(Duration::from_secs(2)) <= FOREGROUND_BUDGET;
    (delay, can_retry)
}

/// The image formats a cover may be, told by its first bytes rather than by what the server says.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ImageFormat {
    Jpeg,
    Png,
    Gif,
    Webp,
}

impl ImageFormat {
    pub fn sniff(bytes: &[u8]) -> Option<Self> {
        if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
            Some(Self::Jpeg)
        } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            Some(Self::Png)
        } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
            Some(Self::Gif)
        } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP" {
            Some(Self::Webp)
        } else {
            None
        }
    }

    /// The extensions a file of this format may have; the first is the one Epizen gives it.
    fn extensions(self) -> &'static [&'static str] {
        match self {
            Self::Jpeg => &["jpg", "jpeg"],
            Self::Png => &["png"],
            Self::Gif => &["gif"],
            Self::Webp => &["webp"],
        }
    }
}

/// The path a cover is saved at: the one asked for, with its extension changed to match what
/// the bytes are (a `.jpg` that arrives as a PNG is saved as `.png`). The path must already end
/// in an image extension, so a cover can never be saved as a note.
pub fn image_path(path: &str, format: ImageFormat) -> Result<String, NetError> {
    let invalid = || NetError::Vault(VaultError::WrongKind(path.to_owned()));
    let name_start = path.rfind('/').map_or(0, |slash| slash + 1);
    let dot = path[name_start..]
        .rfind('.')
        .map(|dot| name_start + dot)
        .ok_or_else(invalid)?;
    let extension = path[dot + 1..].to_ascii_lowercase();
    let images = [
        ImageFormat::Jpeg,
        ImageFormat::Png,
        ImageFormat::Gif,
        ImageFormat::Webp,
    ];
    if dot == name_start
        || !images
            .iter()
            .any(|f| f.extensions().contains(&extension.as_str()))
    {
        return Err(invalid());
    }
    if format.extensions().contains(&extension.as_str()) {
        return Ok(path.to_owned());
    }
    Ok(format!("{}.{}", &path[..dot], format.extensions()[0]))
}

/// Saves a downloaded cover as a new file in the vault and returns the path it got.
pub fn store_image(vault: &Vault, path: &str, bytes: &[u8]) -> Result<String, NetError> {
    let format = ImageFormat::sniff(bytes).ok_or(NetError::NotAnImage)?;
    let path = image_path(path, format)?;
    vault.create_file(&path, bytes)?;
    Ok(path)
}

/// Validates a canonical 11-character YouTube video ID (`[A-Za-z0-9_-]{11}`).
pub fn is_valid_youtube_id(id: &str) -> bool {
    id.len() == 11
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Extracts and validates an 11-character YouTube video ID from either a bare ID or a strict
/// YouTube URL (`youtube.com/watch?v=`, `youtu.be/`, `youtube.com/shorts/`, `/embed/`, `/live/`).
pub fn parse_youtube_video_id(input: &str) -> Result<String, NetError> {
    let trimmed = input.trim();
    if is_valid_youtube_id(trimmed) {
        return Ok(trimmed.to_owned());
    }
    let refuse = || NetError::NotAllowed(trimmed.to_owned());
    let parsed = Url::parse(trimmed).map_err(|_| refuse())?;
    if !matches!(parsed.scheme(), "https" | "http")
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return Err(refuse());
    }
    let Some(raw_host) = parsed.domain() else {
        return Err(refuse());
    };
    let host = raw_host.strip_prefix("www.").unwrap_or(raw_host);
    let segments: Vec<&str> = parsed.path().split('/').filter(|s| !s.is_empty()).collect();
    let candidate = if host == "youtu.be" {
        segments.first().map(|s| (*s).to_owned())
    } else if matches!(
        host,
        "youtube.com" | "m.youtube.com" | "music.youtube.com" | "youtube-nocookie.com"
    ) {
        if segments.len() == 1 && segments[0] == "watch" {
            parsed
                .query_pairs()
                .find(|(k, _)| k == "v")
                .map(|(_, v)| v.into_owned())
        } else if matches!(
            segments.first().copied(),
            Some("shorts" | "embed" | "live" | "v")
        ) {
            segments.get(1).map(|s| (*s).to_owned())
        } else {
            None
        }
    } else {
        None
    };
    match candidate {
        Some(id) if is_valid_youtube_id(&id) => Ok(id),
        _ => Err(refuse()),
    }
}

/// Strict SSRF guard for YouTube capture enrichment: `https` on default port, no userinfo,
/// host strictly in [`YOUTUBE_HOSTS`] (`www.youtube.com` or `i.ytimg.com`).
pub fn check_youtube_url(url: &Url) -> Result<(), NetError> {
    let refuse = || NetError::NotAllowed(url.as_str().to_owned());
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some()
    {
        return Err(refuse());
    }
    let Some(host) = url.domain() else {
        return Err(refuse());
    };
    if YOUTUBE_HOSTS.contains(&host) {
        Ok(())
    } else {
        Err(refuse())
    }
}

/// Builds the sole permitted oEmbed endpoint URL for a strictly validated YouTube video ID.
pub fn youtube_oembed_url(video_id: &str) -> Result<Url, NetError> {
    if !is_valid_youtube_id(video_id) {
        return Err(NetError::NotAllowed(video_id.to_owned()));
    }
    let raw = format!(
        "https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3D{video_id}&format=json"
    );
    let url = Url::parse(&raw).map_err(|_| NetError::NotAllowed(raw))?;
    check_youtube_url(&url)?;
    Ok(url)
}

/// Builds the sole permitted thumbnail URL for a strictly validated YouTube video ID.
pub fn youtube_thumbnail_url(video_id: &str) -> Result<Url, NetError> {
    if !is_valid_youtube_id(video_id) {
        return Err(NetError::NotAllowed(video_id.to_owned()));
    }
    let raw = format!("https://i.ytimg.com/vi/{video_id}/hqdefault.jpg");
    let url = Url::parse(&raw).map_err(|_| NetError::NotAllowed(raw))?;
    check_youtube_url(&url)?;
    Ok(url)
}

fn sanitize_oembed_field(raw: Option<&str>, max_chars: usize) -> Option<String> {
    let cleaned = raw?
        .chars()
        .map(|ch| if ch.is_control() { ' ' } else { ch })
        .collect::<String>();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        return None;
    }
    Some(collapsed.chars().take(max_chars).collect())
}

/// Parses YouTube oEmbed JSON, keeping only sanitized `title` and `author_name`.
/// Ignores `thumbnail_url`, `html`, and all other untrusted fields.
pub fn parse_youtube_oembed(bytes: &[u8]) -> Result<(Option<String>, Option<String>), NetError> {
    if bytes.len() > YOUTUBE_OEMBED_MAX_BYTES {
        return Err(NetError::TooLarge);
    }
    let value: serde_json::Value =
        serde_json::from_slice(bytes).map_err(|err| NetError::NotJson(err.to_string()))?;
    let Some(obj) = value.as_object() else {
        return Err(NetError::NotJson("expected JSON object".to_owned()));
    };
    let title = sanitize_oembed_field(obj.get("title").and_then(serde_json::Value::as_str), 240);
    let author = sanitize_oembed_field(
        obj.get("author_name").and_then(serde_json::Value::as_str),
        120,
    );
    Ok((title, author))
}

/// Enforces the 512 KiB size cap and strict JPEG/PNG magic-byte verification for thumbnails.
pub fn validate_youtube_thumbnail(bytes: &[u8]) -> Result<ImageFormat, NetError> {
    if bytes.len() > YOUTUBE_THUMB_MAX_BYTES {
        return Err(NetError::TooLarge);
    }
    match ImageFormat::sniff(bytes) {
        Some(ImageFormat::Jpeg) => Ok(ImageFormat::Jpeg),
        Some(ImageFormat::Png) => Ok(ImageFormat::Png),
        _ => Err(NetError::NotAnImage),
    }
}

/// Vault-relative cache path for a YouTube thumbnail (`_attachments/thumbs/yt-<id>.jpg` or `.png`).
pub fn youtube_thumb_rel_path(video_id: &str, format: ImageFormat) -> Result<String, NetError> {
    if !is_valid_youtube_id(video_id) {
        return Err(NetError::NotAllowed(video_id.to_owned()));
    }
    match format {
        ImageFormat::Jpeg => Ok(format!("_attachments/thumbs/yt-{video_id}.jpg")),
        ImageFormat::Png => Ok(format!("_attachments/thumbs/yt-{video_id}.png")),
        _ => Err(NetError::NotAnImage),
    }
}

/// Returns the cached vault-relative path if this video's thumbnail already exists inside the vault.
pub fn find_cached_youtube_thumbnail(
    vault: &Vault,
    video_id: &str,
) -> Result<Option<String>, NetError> {
    if !is_valid_youtube_id(video_id) {
        return Err(NetError::NotAllowed(video_id.to_owned()));
    }
    for format in [ImageFormat::Jpeg, ImageFormat::Png] {
        let candidate = youtube_thumb_rel_path(video_id, format)?;
        if vault.has_confined_image(&candidate)? {
            return Ok(Some(candidate));
        }
    }
    Ok(None)
}

/// Validates and atomically caches a YouTube thumbnail under `_attachments/thumbs/yt-<id>.jpg`
/// (or `.png` if PNG magic bytes are received), without overwriting an existing file.
pub fn store_youtube_thumbnail(
    vault: &Vault,
    video_id: &str,
    bytes: &[u8],
) -> Result<String, NetError> {
    if !is_valid_youtube_id(video_id) {
        return Err(NetError::NotAllowed(video_id.to_owned()));
    }
    let format = validate_youtube_thumbnail(bytes)?;
    let path = youtube_thumb_rel_path(video_id, format)?;
    vault.create_image_if_absent_atomic(&path, bytes)?;
    Ok(path)
}

/// The HTTP clients and per-provider pacing/cooldown schedules shared by lookups.
/// Strictly validates that a URL targets `https://api.github.com` with no credentials or custom port.
pub fn check_github_api_url(raw: &str) -> Result<Url, String> {
    check_allowed_github_url(raw, &[GITHUB_API_HOST])
}

/// Strictly validates a single-hop GitHub tarball redirect target (`api.github.com` or `codeload.github.com`).
pub fn check_github_tarball_redirect_url(raw: &str) -> Result<Url, String> {
    check_allowed_github_url(raw, &[GITHUB_API_HOST, GITHUB_CODELOAD_HOST])
}

fn check_allowed_github_url(raw: &str, allowed_hosts: &[&str]) -> Result<Url, String> {
    if raw.is_empty() || raw.len() > 2048 || raw.chars().any(char::is_control) {
        return Err("Invalid GitHub API URL.".into());
    }
    let parsed = Url::parse(raw).map_err(|_| "Invalid GitHub API URL.".to_owned())?;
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

/// Returns true only when `url` is `https://api.github.com` (default port, no userinfo),
/// ensuring GitHub Personal Access Tokens are never forwarded to `codeload.github.com` or other hosts.
pub fn github_should_send_auth(url: &Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && url
            .host_str()
            .is_some_and(|host| host.eq_ignore_ascii_case(GITHUB_API_HOST))
}

pub fn format_github_reqwest_error(err: reqwest::Error) -> String {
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

pub struct Net {
    client: OnceLock<Client>,
    json_client: OnceLock<Client>,
    assistant_client: OnceLock<Client>,
    youtube_client: OnceLock<Client>,
    github_client: OnceLock<Client>,
    assistant_requests: Mutex<()>,
    /// Per-host spacing and Retry-After cooldown windows.
    providers: Mutex<HashMap<String, ProviderSchedule>>,
    /// Test-only: the e2e build answers from recorded responses and never goes on the network.
    #[cfg(feature = "e2e")]
    recorded: bool,
}

impl Net {
    /// Defers constructing `reqwest`/`rustls` clients (and parsing the macOS system root
    /// certificate store) until the first user-triggered network lookup or API call.
    pub fn new() -> Result<Self, NetError> {
        Ok(Self {
            client: OnceLock::new(),
            json_client: OnceLock::new(),
            assistant_client: OnceLock::new(),
            youtube_client: OnceLock::new(),
            github_client: OnceLock::new(),
            assistant_requests: Mutex::new(()),
            providers: Mutex::new(HashMap::new()),
            #[cfg(feature = "e2e")]
            recorded: true,
        })
    }

    fn build_lookup_client(timeout: Duration, connect_timeout: Duration) -> Result<Client, NetError> {
        Ok(Client::builder()
            .user_agent(USER_AGENT)
            .timeout(timeout)
            .connect_timeout(connect_timeout)
            .https_only(true)
            .redirect(redirect::Policy::custom(|attempt| {
                if attempt.previous().len() >= MAX_REDIRECTS {
                    return attempt.error("too many redirects");
                }
                match check(attempt.url()) {
                    Ok(()) => attempt.follow(),
                    Err(err) => attempt.error(err),
                }
            }))
            .build()?)
    }

    fn lookup_client(&self) -> Result<&Client, NetError> {
        if let Some(client) = self.client.get() {
            return Ok(client);
        }
        let built = Self::build_lookup_client(TIMEOUT, CONNECT_TIMEOUT)?;
        let _ = self.client.set(built);
        Ok(self.client.get().expect("lookup client initialized"))
    }

    fn json_lookup_client(&self) -> Result<&Client, NetError> {
        if let Some(client) = self.json_client.get() {
            return Ok(client);
        }
        let built = Self::build_lookup_client(JSON_TIMEOUT, JSON_CONNECT_TIMEOUT)?;
        let _ = self.json_client.set(built);
        Ok(self.json_client.get().expect("json lookup client initialized"))
    }

    fn api_client(&self) -> Result<&Client, NetError> {
        if let Some(client) = self.assistant_client.get() {
            return Ok(client);
        }
        let built = Client::builder()
            .user_agent(USER_AGENT)
            .https_only(true)
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(Duration::from_secs(90))
            .redirect(redirect::Policy::none())
            .build()?;
        let _ = self.assistant_client.set(built);
        Ok(self.assistant_client.get().expect("assistant client initialized"))
    }

    fn github_client(&self) -> Result<&Client, String> {
        if let Some(client) = self.github_client.get() {
            return Ok(client);
        }
        let built = Client::builder()
            .https_only(true)
            .connect_timeout(GITHUB_CONNECT_TIMEOUT)
            .timeout(GITHUB_TIMEOUT)
            .redirect(redirect::Policy::none())
            .user_agent(USER_AGENT)
            .build()
            .map_err(|err| format!("Couldn’t initialize HTTPS client: {}", err.without_url()))?;
        let _ = self.github_client.set(built);
        Ok(self.github_client.get().expect("github client initialized"))
    }

    /// Sends one authenticated or unauthenticated HTTPS request strictly to `api.github.com`
    /// with redirects disabled (`Policy::none()`) and bounded connect/request timeouts.
    pub async fn github_api_send(
        &self,
        method: reqwest::Method,
        path: &str,
        token: Option<&str>,
        body: Option<&[u8]>,
    ) -> Result<reqwest::Response, String> {
        let url = check_github_api_url(&format!("{GITHUB_API_BASE}{path}"))?;
        if cfg!(any(test, feature = "e2e")) {
            return Err("Real GitHub sync network access is disabled in tests.".to_owned());
        }
        let client = self.github_client()?;
        let mut req = client
            .request(method, url.clone())
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28");
        if github_should_send_auth(&url)
            && let Some(tok) = token.filter(|t| !t.trim().is_empty())
        {
            req = req.header("Authorization", format!("Bearer {}", tok.trim()));
        }
        if let Some(bytes) = body {
            req = req
                .header("Content-Type", "application/json")
                .body(bytes.to_vec());
        }
        req.send().await.map_err(format_github_reqwest_error)
    }

    /// Sends a GitHub commit tarball GET to `api.github.com` and follows at most one validated
    /// redirect (`api.github.com` or `codeload.github.com`), stripping `Authorization` for
    /// `codeload.github.com` and refusing any second redirect.
    pub async fn github_tarball_send(
        &self,
        path: &str,
        token: Option<&str>,
    ) -> Result<reqwest::Response, String> {
        let resp = self
            .github_api_send(reqwest::Method::GET, path, token, None)
            .await?;
        if resp.status().is_redirection() {
            let loc = resp
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or("GitHub tarball redirect missing Location header.")?;
            let redirect_url = check_github_tarball_redirect_url(loc)?;
            let mut r2 = self.github_client()?.get(redirect_url.clone());
            if github_should_send_auth(&redirect_url)
                && let Some(tok) = token.filter(|t| !t.trim().is_empty())
            {
                r2 = r2.header("Authorization", format!("Bearer {}", tok.trim()));
            }
            let second = r2.send().await.map_err(format_github_reqwest_error)?;
            if second.status().is_redirection() {
                return Err("GitHub tarball returned too many redirects.".into());
            }
            Ok(second)
        } else {
            Ok(resp)
        }
    }

    fn youtube_client(&self) -> Result<&Client, NetError> {
        if let Some(client) = self.youtube_client.get() {
            return Ok(client);
        }
        let built = Client::builder()
            .user_agent(USER_AGENT)
            .https_only(true)
            .timeout(YOUTUBE_TIMEOUT)
            .connect_timeout(YOUTUBE_CONNECT_TIMEOUT)
            .redirect(redirect::Policy::custom(|attempt| {
                if attempt.previous().len() >= YOUTUBE_MAX_REDIRECTS {
                    return attempt.error("too many redirects");
                }
                match check_youtube_url(attempt.url()) {
                    Ok(()) => attempt.follow(),
                    Err(err) => attempt.error(err),
                }
            }))
            .build()?;
        let _ = self.youtube_client.set(built);
        Ok(self.youtube_client.get().expect("youtube client initialized"))
    }

    async fn download_youtube(&self, url: Url, max_bytes: usize) -> Result<Vec<u8>, NetError> {
        check_youtube_url(&url)?;
        #[cfg(feature = "e2e")]
        if self.recorded {
            return e2e::youtube_answer(&url);
        }
        let mut response = self.youtube_client()?.get(url).send().await?;
        if !response.status().is_success() {
            return Err(NetError::Status(response.status().as_u16()));
        }
        if response
            .content_length()
            .is_some_and(|length| length > max_bytes as u64)
        {
            return Err(NetError::TooLarge);
        }
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await? {
            if body.len() + chunk.len() > max_bytes {
                return Err(NetError::TooLarge);
            }
            body.extend_from_slice(&chunk);
        }
        Ok(body)
    }

    /// Fetches YouTube oEmbed metadata (sanitized title and channel) for a validated video ID.
    pub async fn fetch_youtube_oembed(
        &self,
        video_id: &str,
    ) -> Result<(Option<String>, Option<String>), NetError> {
        let url = youtube_oembed_url(video_id)?;
        let bytes = self.download_youtube(url, YOUTUBE_OEMBED_MAX_BYTES).await?;
        parse_youtube_oembed(&bytes)
    }

    /// Fetches and validates a YouTube thumbnail (`<= 512 KiB`, JPEG/PNG magic bytes) for a validated video ID.
    pub async fn fetch_youtube_thumbnail(&self, video_id: &str) -> Result<Vec<u8>, NetError> {
        let url = youtube_thumbnail_url(video_id)?;
        let bytes = self.download_youtube(url, YOUTUBE_THUMB_MAX_BYTES).await?;
        validate_youtube_thumbnail(&bytes)?;
        Ok(bytes)
    }

    /// A JSON answer, such as a page of search results, bounded by a foreground budget with
    /// provider cooldowns and at most one jittered retry on transient 429/503 responses.
    pub async fn json(&self, url: &str) -> Result<serde_json::Value, NetError> {
        let bytes = self.get_json(url).await?;
        serde_json::from_slice(&bytes).map_err(|err| NetError::NotJson(err.to_string()))
    }

    /// An image's bytes, refused unless they are a JPEG, PNG, GIF or WebP.
    pub async fn image(&self, url: &str) -> Result<Vec<u8>, NetError> {
        let bytes = self.get(url).await?;
        ImageFormat::sniff(&bytes).ok_or(NetError::NotAnImage)?;
        Ok(bytes)
    }

    /// User-triggered assistant requests use a fixed authenticated endpoint. Credentials never
    /// reach lookup hosts, redirects, logs, or the frontend. The ordinary lookup allowlist stays separate.
    pub async fn assistant_post(&self, endpoint: &str, key: &str, content_type: &str, body: Vec<u8>, cancel: &tokio::sync::Notify) -> Result<Vec<u8>, String> {
        tokio::select! {
            biased;
            _ = cancel.notified() => Err("The assistant request was cancelled.".to_owned()),
            result = self.assistant_post_inner(endpoint, key, content_type, body) => result,
        }
    }

    async fn assistant_post_inner(&self, endpoint: &str, key: &str, content_type: &str, body: Vec<u8>) -> Result<Vec<u8>, String> {
        let url = match endpoint {
            "responses" => "https://api.openai.com/v1/responses",
            "audio/transcriptions" => "https://api.openai.com/v1/audio/transcriptions",
            "openrouter/transcriptions" => "https://openrouter.ai/api/v1/audio/transcriptions",
            _ => return Err("Unknown assistant endpoint.".to_owned()),
        };
        if body.len() > 21 * 1024 * 1024 { return Err("This assistant request is too large.".to_owned()); }
        // A test build can never accidentally send a real request, even if a fixture is missing.
        if cfg!(any(test, feature = "e2e")) { return Err("Real assistant network access is disabled in tests.".to_owned()); }
        let _guard = self.assistant_requests.lock().await;
        let client = self.api_client().map_err(|err| err.to_string())?;
        let mut response = client.post(url)
            .bearer_auth(key).header("Content-Type", content_type).body(body).send().await
            .map_err(|error| NetError::from(error).to_string())?;
        if !response.status().is_success() {
            return Err(match response.status().as_u16() {
                401 | 403 => "The AI connection was refused. Check your API key and model access.".to_owned(),
                429 => "The AI service reached a rate or usage limit. Check your account, then try again.".to_owned(),
                code => format!("The AI service could not complete this request (HTTP {code})."),
            });
        }
        let limit = 4 * 1024 * 1024;
        if response.content_length().is_some_and(|length| length > limit as u64) { return Err("The AI response was too large.".to_owned()); }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|error| NetError::from(error).to_string())? {
            if bytes.len() + chunk.len() > limit { return Err("The AI response was too large.".to_owned()); }
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    }

    async fn get(&self, url: &str) -> Result<Vec<u8>, NetError> {
        let url = allowed(url)?;
        #[cfg(feature = "e2e")]
        if self.recorded {
            return e2e::answer(&url);
        }
        self.pace(&url, None).await?;
        self.download(self.lookup_client()?, url).await.map_err(|(err, _)| err)
    }

    async fn get_json(&self, url: &str) -> Result<Vec<u8>, NetError> {
        let url = allowed(url)?;
        #[cfg(feature = "e2e")]
        if self.recorded {
            return e2e::answer(&url);
        }
        let started = Instant::now();
        let host = url.host_str().unwrap_or_default().to_owned();
        let client = self.json_lookup_client()?;
        for attempt in 0..2 {
            let remaining = FOREGROUND_BUDGET.saturating_sub(started.elapsed());
            if remaining.is_zero() {
                return Err(NetError::Http("the service took too long to answer".to_owned()));
            }
            self.pace(&url, Some(remaining)).await?;
            match self.download(client, url.clone()).await {
                Ok(bytes) => return Ok(bytes),
                Err((NetError::Status(code @ (429 | 503)), retry_after)) => {
                    let now_nanos = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map_or(0, |d| d.subsec_nanos());
                    let (delay, can_retry) = retry_delay_for_status(
                        code,
                        retry_after,
                        started.elapsed(),
                        jitter_millis(now_nanos),
                    );
                    {
                        let mut providers = self.providers.lock().await;
                        providers
                            .entry(host.clone())
                            .or_default()
                            .record_cooldown(Instant::now(), code, delay);
                    }
                    if attempt == 0 && can_retry {
                        tokio::time::sleep(delay).await;
                        continue;
                    }
                    return Err(NetError::Status(code));
                }
                Err((err, _)) => return Err(err),
            }
        }
        Err(NetError::Status(503))
    }

    /// Spaces requests per host and honors provider cooldowns without holding the mutex across sleeps.
    async fn pace(&self, url: &Url, budget: Option<Duration>) -> Result<(), NetError> {
        let Some(host) = url.host_str() else {
            return Ok(());
        };
        let gap = host_gap(host);
        let wait = {
            let mut providers = self.providers.lock().await;
            let schedule = providers.entry(host.to_owned()).or_default();
            schedule.reserve_slot(Instant::now(), gap, budget)?
        };
        if !wait.is_zero() {
            tokio::time::sleep(wait).await;
        }
        Ok(())
    }

    async fn download(&self, client: &Client, url: Url) -> Result<Vec<u8>, (NetError, Option<Duration>)> {
        let mut response = client.get(url).send().await.map_err(|err| (NetError::from(err), None))?;
        if !response.status().is_success() {
            let code = response.status().as_u16();
            let now_secs = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |d| d.as_secs());
            let retry_after = response
                .headers()
                .get(reqwest::header::RETRY_AFTER)
                .and_then(|value| value.to_str().ok())
                .and_then(|value| parse_retry_after(value, now_secs));
            return Err((NetError::Status(code), retry_after));
        }
        if response
            .content_length()
            .is_some_and(|length| length > MAX_BYTES as u64)
        {
            return Err((NetError::TooLarge, None));
        }
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|err| (NetError::from(err), None))? {
            if body.len() + chunk.len() > MAX_BYTES {
                return Err((NetError::TooLarge, None));
            }
            body.extend_from_slice(&chunk);
        }
        Ok(body)
    }
}

/// Test-only, compiled into the e2e build alone: recorded answers from `test/fixtures/lookup/`,
/// picked by the URL a lookup asks for, so the e2e run shows real result shapes offline.
#[cfg(feature = "e2e")]
mod e2e {
    use super::{NetError, Url};

    const COVERS: [&[u8]; 3] = [
        include_bytes!("../../test/fixtures/lookup/cover-1.png"),
        include_bytes!("../../test/fixtures/lookup/cover-2.png"),
        include_bytes!("../../test/fixtures/lookup/cover-3.png"),
    ];

    pub fn answer(url: &Url) -> Result<Vec<u8>, NetError> {
        let host = url.host_str().unwrap_or_default();
        let path = url.path();
        let query = url.query().unwrap_or_default();
        let param = |name: &str| {
            url.query_pairs()
                .find(|(key, _)| key == name)
                .map(|(_, value)| value.into_owned())
                .unwrap_or_default()
        };
        let json: &[u8] = match host {
            // Finding covers for notes the vault has (src/lib/covers.ts): Interpol's Antics,
            // searched by its title and artist, and Kurosawa's Ikiru with its Wikidata facts.
            "musicbrainz.org"
                if path == "/ws/2/release-group"
                    && param("query").starts_with("releasegroup:(antics)") =>
            {
                include_bytes!("../../test/fixtures/covers/musicbrainz-antics.json")
            }
            "en.wikipedia.org" if param("gsrsearch") == "Dog Man Star Suede album" => {
                include_bytes!("../../test/fixtures/lookup/wikipedia-dog-man-star.json")
            }
            "en.wikipedia.org" if param("gsrsearch") == "Antics Interpol album" => {
                include_bytes!("../../test/fixtures/covers/wikipedia-album.json")
            }
            "en.wikipedia.org" if param("gsrsearch").starts_with("Ikiru ") => {
                include_bytes!("../../test/fixtures/covers/wikipedia-ikiru.json")
            }
            "www.wikidata.org" if param("props") == "claims" && param("ids") == "Q152105" => {
                include_bytes!("../../test/fixtures/covers/wikidata-ikiru-claims.json")
            }
            "www.wikidata.org" if param("props") == "labels" && param("ids").contains("Q8006") => {
                include_bytes!("../../test/fixtures/covers/wikidata-ikiru-labels.json")
            }
            "musicbrainz.org" if path == "/ws/2/release-group" => {
                include_bytes!("../../test/fixtures/lookup/musicbrainz-search.json")
            }
            "musicbrainz.org" if path.starts_with("/ws/2/release-group/") => {
                include_bytes!("../../test/fixtures/lookup/musicbrainz-release-group.json")
            }
            // A show's episodes: asked by its id once the show is picked.
            "itunes.apple.com" if path == "/lookup" && query.contains("entity=podcastEpisode") => {
                include_bytes!("../../test/fixtures/lookup/itunes-episodes.json")
            }
            // A film or a book: Wikipedia's search for "<what was typed> film" or "… book".
            "en.wikipedia.org" if param("gsrsearch").ends_with(" film") => {
                include_bytes!("../../test/fixtures/lookup/wikipedia-film.json")
            }
            "en.wikipedia.org" if param("action") == "parse" && param("pageid") == "302094" => {
                include_bytes!("../../test/fixtures/lookup/wikipedia-album-tracks.json")
            }
            "en.wikipedia.org" if param("list") == "search" => {
                include_bytes!("../../test/fixtures/lookup/wikipedia-album-search.json")
            }
            "en.wikipedia.org" => include_bytes!("../../test/fixtures/lookup/wikipedia-book.json"),
            // A picked one's Wikidata item (Life 3.0's for a book, American Fiction's for a
            // film), then the names of the people and genres in it.
            "www.wikidata.org" if param("props") == "claims" && param("ids") == "Q48093278" => {
                include_bytes!("../../test/fixtures/lookup/wikidata-book-claims.json")
            }
            "www.wikidata.org" if param("props") == "claims" => {
                include_bytes!("../../test/fixtures/lookup/wikidata-film-claims.json")
            }
            "www.wikidata.org" if param("ids").contains("Q2076321") => {
                include_bytes!("../../test/fixtures/lookup/wikidata-book-labels.json")
            }
            "www.wikidata.org" => {
                include_bytes!("../../test/fixtures/lookup/wikidata-film-labels.json")
            }
            "itunes.apple.com" if query.contains("media=music") => {
                include_bytes!("../../test/fixtures/lookup/itunes-album.json")
            }
            "itunes.apple.com" if query.contains("media=podcast") => {
                include_bytes!("../../test/fixtures/lookup/itunes-podcast.json")
            }
            "openlibrary.org" => {
                include_bytes!("../../test/fixtures/lookup/openlibrary-search.json")
            }
            _ => {
                // Any cover: one of three, the same one for the same URL.
                let pick = url.as_str().bytes().map(usize::from).sum::<usize>() % COVERS.len();
                return Ok(COVERS[pick].to_vec());
            }
        };
        Ok(json.to_vec())
    }

    pub fn youtube_answer(url: &Url) -> Result<Vec<u8>, NetError> {
        match url.host_str().unwrap_or_default() {
            "www.youtube.com" => Ok(
                br#"{"title":"Sample YouTube Video","author_name":"Sample Channel"}"#.to_vec(),
            ),
            "i.ytimg.com" => Ok(COVERS[0].to_vec()),
            _ => Err(NetError::NotAllowed(url.as_str().to_owned())),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn user_agent_uses_cargo_package_version() {
        assert!(USER_AGENT.contains(env!("CARGO_PKG_VERSION")));
        assert!(!USER_AGENT.contains("Epizen/0.1.0"));
        assert!(USER_AGENT.contains("https://github.com/botsiti/epiZen"));
    }

    #[test]
    fn parses_retry_after_delta_seconds_and_http_dates_with_clamping() {
        assert_eq!(parse_retry_after("2", 1_000), Some(Duration::from_secs(2)));
        assert_eq!(parse_retry_after("  0 ", 1_000), Some(Duration::from_secs(0)));
        assert_eq!(parse_retry_after("120", 1_000), Some(MAX_RETRY_AFTER));
        // Sun, 06 Nov 1994 08:49:37 GMT == 784111777
        assert_eq!(
            parse_retry_after("Sun, 06 Nov 1994 08:49:37 GMT", 784_111_772),
            Some(Duration::from_secs(5))
        );
        // Past dates clamp to zero; far-future dates clamp to MAX_RETRY_AFTER.
        assert_eq!(
            parse_retry_after("Sun, 06 Nov 1994 08:49:37 GMT", 784_111_800),
            Some(Duration::from_secs(0))
        );
        assert_eq!(
            parse_retry_after("Sun, 06 Nov 1994 08:49:37 GMT", 784_111_700),
            Some(MAX_RETRY_AFTER)
        );
        assert_eq!(parse_retry_after("", 1_000), None);
        assert_eq!(parse_retry_after("not-a-date", 1_000), None);
    }

    #[test]
    fn provider_schedule_paces_requests_and_honors_retry_after_cooldown() {
        let base = Instant::now();
        let mut sched = ProviderSchedule::default();
        assert_eq!(sched.reserve_slot(base, MUSICBRAINZ_GAP, Some(FOREGROUND_BUDGET)).unwrap(), Duration::ZERO);
        // Second call immediately after must wait 1s.
        assert_eq!(
            sched.reserve_slot(base, MUSICBRAINZ_GAP, Some(FOREGROUND_BUDGET)).unwrap(),
            MUSICBRAINZ_GAP
        );
        // Short cooldown fits inside retry budget and shifts the next slot.
        sched.record_cooldown(base, 503, Duration::from_secs(2));
        assert_eq!(
            sched.reserve_slot(base, MUSICBRAINZ_GAP, Some(FOREGROUND_BUDGET)).unwrap(),
            Duration::from_secs(2)
        );
        // Long cooldown fast-fails with the recorded status instead of blocking foreground UI.
        sched.record_cooldown(base, 429, Duration::from_secs(12));
        assert!(matches!(
            sched.reserve_slot(base, MUSICBRAINZ_GAP, Some(FOREGROUND_BUDGET)),
            Err(NetError::Status(429))
        ));
    }

    #[test]
    fn retry_delay_respects_foreground_budget() {
        let (delay, can_retry) = retry_delay_for_status(503, Some(Duration::from_secs(1)), Duration::from_secs(1), Duration::from_millis(200));
        assert_eq!(delay, Duration::from_millis(1_200));
        assert!(can_retry);

        // Long Retry-After skips inline retry and falls back immediately.
        let (long_delay, can_retry_long) = retry_delay_for_status(429, Some(Duration::from_secs(10)), Duration::from_secs(1), Duration::from_millis(200));
        assert_eq!(long_delay, Duration::from_millis(10_200));
        assert!(!can_retry_long);

        // Exhausted foreground budget skips inline retry.
        let (_, can_retry_late) = retry_delay_for_status(503, Some(Duration::from_secs(1)), Duration::from_secs(7), Duration::from_millis(200));
        assert!(!can_retry_late);
    }

    #[test]
    fn allows_https_to_the_listed_hosts_and_their_mirrors() {
        for url in [
            "https://musicbrainz.org/ws/2/release-group?query=dog%20man%20star&fmt=json",
            "https://musicbrainz.org/ws/2/release-group/da15737e-3eb3-31e4-97f0-fe46299f75fb?inc=genres+tags+artist-credits&fmt=json",
            "https://coverartarchive.org/release-group/da15737e-3eb3-31e4-97f0-fe46299f75fb/front-500",
            "https://archive.org/download/mbid-b71f964d/front.jpg",
            "https://dn710902.ca.archive.org/0/items/mbid-b71f964d/front.jpg",
            "https://ia800505.us.archive.org/1/items/x.jpg",
            "https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&generator=search&gsrsearch=american%20fiction%20film&gsrlimit=8&gsrnamespace=0&prop=pageimages|description|pageprops&piprop=thumbnail&pithumbsize=500&pilicense=any&ppprop=wikibase_item",
            "https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&ids=Q116413183&props=claims",
            "https://upload.wikimedia.org/wikipedia/en/d/d7/American_fiction_xxlg.jpg",
            "https://thumb.wikimedia.org/wikipedia/en/thumb/9/97/Maschinenmensch.jpg/500px-Maschinenmensch.jpg",
            "https://itunes.apple.com/lookup?id=1434243584&media=podcast&entity=podcastEpisode&limit=200",
            "https://is1-ssl.mzstatic.com/image/thumb/Video116/v4/6d/600x600bb.jpg",
            "https://openlibrary.org/search.json?q=life%203.0",
            "https://covers.openlibrary.org/b/id/10239283-L.jpg",
            "https://MusicBrainz.ORG/ws/2/release-group?query=x",
            "https://openlibrary.org:443/search.json?q=x",
        ] {
            assert!(allowed(url).is_ok(), "{url} should be allowed");
        }
    }

    #[test]
    fn refuses_everything_else() {
        for url in [
            "http://musicbrainz.org/ws/2/release-group?query=x",
            "ftp://archive.org/x.jpg",
            "file:///etc/hosts",
            "https://example.com/",
            "https://rateyourmusic.com/search?searchterm=x",
            "https://evilarchive.org/x.jpg",
            "https://archive.org.evil.com/x.jpg",
            "https://musicbrainz.org.evil.com/",
            "https://notmusicbrainz.org/",
            "https://mzstatic.com/x.jpg",
            "https://.mzstatic.com/x.jpg",
            "https://wikimedia.org/x.jpg",
            "https://upload.wikimedia.org.evil.com/x.jpg",
            "https://de.wikipedia.org/w/api.php",
            "https://wikipedia.org/",
            "https://en.wikipedia.org.evil.com/w/api.php",
            "https://wikidata.org/w/api.php",
            "https://musicbrainz.org./ws/2/",
            "https://musicbrainz.org:8443/ws/2/",
            "https://user:secret@musicbrainz.org/ws/2/",
            "https://user@openlibrary.org/",
            "https://93.184.216.34/",
            "https://[::1]/",
            "https://localhost/",
            "musicbrainz.org/ws/2/",
            "",
        ] {
            assert!(
                matches!(allowed(url), Err(NetError::NotAllowed(_))),
                "{url} should be refused"
            );
        }
    }

    #[test]
    fn asks_musicbrainz_at_most_once_a_second() {
        let now = Instant::now();
        assert_eq!(wait_after(None, now), Duration::ZERO);
        assert_eq!(wait_after(Some(now), now), MUSICBRAINZ_GAP);
        assert_eq!(
            wait_after(Some(now), now + Duration::from_millis(400)),
            Duration::from_millis(600)
        );
        assert_eq!(
            wait_after(Some(now), now + Duration::from_secs(3)),
            Duration::ZERO
        );
    }

    #[test]
    fn tells_an_image_by_its_bytes() {
        assert_eq!(
            ImageFormat::sniff(b"\xff\xd8\xff\xe0\0\x10JFIF"),
            Some(ImageFormat::Jpeg)
        );
        assert_eq!(
            ImageFormat::sniff(b"\x89PNG\r\n\x1a\n\0\0"),
            Some(ImageFormat::Png)
        );
        assert_eq!(ImageFormat::sniff(b"GIF89a.."), Some(ImageFormat::Gif));
        assert_eq!(
            ImageFormat::sniff(b"RIFF\x10\0\0\0WEBPVP8 "),
            Some(ImageFormat::Webp)
        );
        for not_an_image in [
            &b"<svg xmlns='http://www.w3.org/2000/svg'/>"[..],
            b"<html>",
            b"{}",
            b"",
            b"RIFF\0\0\0\0WAVE",
        ] {
            assert_eq!(ImageFormat::sniff(not_an_image), None);
        }
    }

    #[test]
    fn gives_a_cover_the_extension_its_bytes_have() {
        let path = "Rating/music/_attachments/dog-man-star.jpg";
        assert_eq!(image_path(path, ImageFormat::Jpeg).unwrap(), path);
        assert_eq!(
            image_path("a/b.JPEG", ImageFormat::Jpeg).unwrap(),
            "a/b.JPEG"
        );
        assert_eq!(
            image_path(path, ImageFormat::Png).unwrap(),
            "Rating/music/_attachments/dog-man-star.png"
        );
        assert_eq!(
            image_path("v1.2/cover.webp", ImageFormat::Gif).unwrap(),
            "v1.2/cover.gif"
        );
        for not_an_image_path in [
            "Rating/music/Dog Man Star.md",
            "cover",
            "a.b/cover",
            "notes.txt",
            ".jpg",
            "a/.png",
        ] {
            assert!(
                image_path(not_an_image_path, ImageFormat::Jpeg).is_err(),
                "{not_an_image_path:?} should be refused"
            );
        }
    }

    #[test]
    fn stores_a_cover_only_as_a_new_image_file() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(dir.path()).unwrap();
        let png = b"\x89PNG\r\n\x1a\nrest";
        let saved = store_image(&vault, "Rating/books/_attachments/life-3-0.jpg", png).unwrap();
        assert_eq!(saved, "Rating/books/_attachments/life-3-0.png");
        assert_eq!(fs::read(dir.path().join(&saved)).unwrap(), png);
        // Never over a file that is there, and never anything that isn't an image.
        assert!(matches!(
            store_image(&vault, &saved, b"\x89PNG\r\n\x1a\nother"),
            Err(NetError::Vault(VaultError::Exists(_)))
        ));
        assert_eq!(fs::read(dir.path().join(&saved)).unwrap(), png);
        assert!(matches!(
            store_image(&vault, "x.jpg", b"<svg onload='alert(1)'/>"),
            Err(NetError::NotAnImage)
        ));
        assert!(store_image(&vault, "Note.md", b"\xff\xd8\xff").is_err());
        assert!(store_image(&vault, "../outside.jpg", b"\xff\xd8\xff").is_err());
        assert!(!dir.path().join("Note.md").exists());
    }

    #[test]
    fn net_defers_tls_client_creation_until_first_use() {
        let net = Net::new().unwrap();
        assert!(net.client.get().is_none());
        assert!(net.assistant_client.get().is_none());
        assert!(net.youtube_client.get().is_none());
    }

    #[test]
    fn youtube_video_id_parsing_accepts_strict_ids_and_urls_and_refuses_everything_else() {
        for valid in [
            "dQw4w9WgXcQ",
            "abc_DEF-123",
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://youtube.com/watch?v=dQw4w9WgXcQ&t=42s",
            "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://youtu.be/dQw4w9WgXcQ?si=test",
            "https://www.youtube.com/shorts/dQw4w9WgXcQ",
            "https://www.youtube.com/embed/dQw4w9WgXcQ",
            "https://www.youtube.com/live/dQw4w9WgXcQ",
            "http://youtu.be/dQw4w9WgXcQ",
        ] {
            let expected = if valid == "abc_DEF-123" { "abc_DEF-123" } else { "dQw4w9WgXcQ" };
            assert_eq!(parse_youtube_video_id(valid).unwrap(), expected, "failed for {valid}");
        }

        for invalid in [
            "",
            "short",
            "toolong12345",
            "../etc/pass",
            "dQw4w9WgXc/",
            "dQw4w9WgXc?",
            "https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ",
            "https://evilyoutu.be/dQw4w9WgXcQ",
            "https://vimeo.com/123456789",
            "https://user:pass@www.youtube.com/watch?v=dQw4w9WgXcQ",
            "javascript:alert(1)",
            "file:///etc/passwd",
            "https://www.youtube.com/watch?v=invalid",
            "https://www.youtube.com/channel/UC123456789",
            "https://www.youtube.com/watch/extra?v=dQw4w9WgXcQ",
        ] {
            assert!(
                matches!(parse_youtube_video_id(invalid), Err(NetError::NotAllowed(_))),
                "{invalid:?} should be rejected"
            );
        }
    }

    #[test]
    fn youtube_host_allowlist_and_url_builders_prevent_ssrf() {
        let oembed = youtube_oembed_url("dQw4w9WgXcQ").unwrap();
        assert_eq!(
            oembed.as_str(),
            "https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ&format=json"
        );
        let thumb = youtube_thumbnail_url("dQw4w9WgXcQ").unwrap();
        assert_eq!(thumb.as_str(), "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");

        assert!(youtube_oembed_url("../bad").is_err());
        assert!(youtube_thumbnail_url("dQw4w9WgXcQ&x=1").is_err());

        for blocked in [
            "http://www.youtube.com/oembed?format=json",
            "http://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
            "https://youtube.com/oembed?format=json",
            "https://evil.youtube.com/oembed",
            "https://www.youtube.com.evil.com/oembed",
            "https://i.ytimg.com.evil.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
            "https://www.youtube.com:8443/oembed",
            "https://user:pass@www.youtube.com/oembed",
            "https://127.0.0.1/oembed",
            "https://[::1]/oembed",
            "https://localhost/oembed",
            "https://169.254.169.254/latest/meta-data/",
            "https://example.com/hqdefault.jpg",
        ] {
            let parsed = Url::parse(blocked).unwrap();
            assert!(
                matches!(check_youtube_url(&parsed), Err(NetError::NotAllowed(_))),
                "{blocked} must be blocked by YouTube SSRF guard"
            );
        }
        // General lookup allowlist must NOT include YouTube hosts.
        assert!(matches!(allowed(oembed.as_str()), Err(NetError::NotAllowed(_))));
        assert!(matches!(allowed(thumb.as_str()), Err(NetError::NotAllowed(_))));
    }

    #[test]
    fn youtube_oembed_parser_sanitizes_fields_and_ignores_untrusted_urls() {
        let json = br#"{
            "title": "  Designing\tcalm\nsoftware  ",
            "author_name": "Studio\u0007 Talks",
            "thumbnail_url": "https://evil.example/ssrf.jpg",
            "html": "<script>alert(1)</script>"
        }"#;
        let (title, author) = parse_youtube_oembed(json).unwrap();
        assert_eq!(title.as_deref(), Some("Designing calm software"));
        assert_eq!(author.as_deref(), Some("Studio Talks"));

        assert!(matches!(parse_youtube_oembed(b"not json"), Err(NetError::NotJson(_))));
        assert!(matches!(parse_youtube_oembed(b"[]"), Err(NetError::NotJson(_))));
        let oversized = vec![b' '; YOUTUBE_OEMBED_MAX_BYTES + 1];
        assert!(matches!(parse_youtube_oembed(&oversized), Err(NetError::TooLarge)));
    }

    #[test]
    fn youtube_thumbnail_validates_jpeg_png_magic_bytes_and_size_cap() {
        let mut jpeg = vec![0xff, 0xd8, 0xff, 0xe0];
        jpeg.resize(YOUTUBE_THUMB_MAX_BYTES, 0x00);
        assert_eq!(validate_youtube_thumbnail(&jpeg).unwrap(), ImageFormat::Jpeg);

        let png = b"\x89PNG\r\n\x1a\nrest";
        assert_eq!(validate_youtube_thumbnail(png).unwrap(), ImageFormat::Png);

        // One byte over the 512 KiB limit must be rejected.
        jpeg.push(0x00);
        assert!(matches!(validate_youtube_thumbnail(&jpeg), Err(NetError::TooLarge)));

        // Non-JPEG/PNG formats (GIF, WebP, SVG, HTML, empty) must be rejected.
        for bad in [
            &b""[..],
            &b"GIF89a123456"[..],
            &b"RIFF\x00\x00\x00\x00WEBP"[..],
            &b"<svg onload='alert(1)'/>"[..],
            &b"<html>not an image</html>"[..],
        ] {
            assert!(
                matches!(validate_youtube_thumbnail(bad), Err(NetError::NotAnImage)),
                "payload should fail JPEG/PNG magic-byte check"
            );
        }
    }

    #[test]
    fn youtube_thumbnail_stores_atomically_hits_cache_and_confines_symlinks() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(dir.path()).unwrap();
        let jpeg_one = b"\xff\xd8\xff\xe0first-thumb";
        let jpeg_two = b"\xff\xd8\xff\xe0second-thumb";

        assert_eq!(find_cached_youtube_thumbnail(&vault, "dQw4w9WgXcQ").unwrap(), None);

        let saved = store_youtube_thumbnail(&vault, "dQw4w9WgXcQ", jpeg_one).unwrap();
        assert_eq!(saved, "_attachments/thumbs/yt-dQw4w9WgXcQ.jpg");
        assert_eq!(fs::read(dir.path().join(&saved)).unwrap(), jpeg_one);

        // Cache hit finds existing thumbnail without downloading again.
        assert_eq!(
            find_cached_youtube_thumbnail(&vault, "dQw4w9WgXcQ").unwrap().as_deref(),
            Some("_attachments/thumbs/yt-dQw4w9WgXcQ.jpg")
        );

        // Storing again for the same ID never clobbers the existing cached file.
        let again = store_youtube_thumbnail(&vault, "dQw4w9WgXcQ", jpeg_two).unwrap();
        assert_eq!(again, saved);
        assert_eq!(fs::read(dir.path().join(&saved)).unwrap(), jpeg_one);

        // No temporary hidden files remain in `_attachments/thumbs`.
        let entries: Vec<_> = fs::read_dir(dir.path().join("_attachments/thumbs"))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(entries, vec!["yt-dQw4w9WgXcQ.jpg"]);

        // Symlink confinement: a symlinked thumb or symlinked thumbs folder must be refused.
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let outside = tempfile::tempdir().unwrap();
            let outside_img = outside.path().join("secret.jpg");
            fs::write(&outside_img, jpeg_one).unwrap();

            symlink(
                &outside_img,
                dir.path().join("_attachments/thumbs/yt-abc_DEF-123.jpg"),
            )
            .unwrap();
            assert!(find_cached_youtube_thumbnail(&vault, "abc_DEF-123").is_err());
            assert!(store_youtube_thumbnail(&vault, "abc_DEF-123", jpeg_two).is_err());

            // Symlinked `_attachments` directory escaping the vault must also be refused.
            let dir2 = tempfile::tempdir().unwrap();
            let vault2 = Vault::open(dir2.path()).unwrap();
            symlink(outside.path(), dir2.path().join("_attachments")).unwrap();
            assert!(find_cached_youtube_thumbnail(&vault2, "dQw4w9WgXcQ").is_err());
            assert!(store_youtube_thumbnail(&vault2, "dQw4w9WgXcQ", jpeg_one).is_err());
        }
    }

    #[test]
    fn github_sync_routing_enforces_hosts_auth_scoping_timeouts_and_blocks_test_network() {
        let api_url = check_github_api_url("https://api.github.com/repos/org/notes").unwrap();
        assert!(github_should_send_auth(&api_url));
        assert!(check_github_api_url("http://api.github.com/repos/org/notes").is_err());
        assert!(check_github_api_url("https://codeload.github.com/org/notes").is_err());
        assert!(check_github_api_url("https://api.github.com:8443/repos/org/notes").is_err());
        assert!(check_github_api_url("https://user:pass@api.github.com/repos/org/notes").is_err());

        let codeload_url = check_github_tarball_redirect_url(
            "https://codeload.github.com/org/notes/legacy.tar.gz/0123456789abcdef0123456789abcdef01234567",
        )
        .unwrap();
        assert!(!github_should_send_auth(&codeload_url));
        assert!(check_github_tarball_redirect_url("https://evil.example/tarball").is_err());

        assert_eq!(GITHUB_CONNECT_TIMEOUT, Duration::from_secs(10));
        assert_eq!(GITHUB_TIMEOUT, Duration::from_secs(30));

        let net = Net::new().unwrap();
        assert!(net.github_client().is_ok());
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let api_err = rt
            .block_on(net.github_api_send(reqwest::Method::GET, "/repos/org/notes", Some("ghp_test"), None))
            .unwrap_err();
        assert!(api_err.contains("disabled in tests"));
        let tarball_err = rt
            .block_on(net.github_tarball_send("/repos/org/notes/tarball/0123456789abcdef0123456789abcdef01234567", Some("ghp_test")))
            .unwrap_err();
        assert!(tarball_err.contains("disabled in tests"));
    }
}
