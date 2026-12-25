//! Global Quick Entry floating window, configurable macOS hotkey, AppKit Services, and `epizen://capture` deep link.
//!
//! All untrusted external payloads (deep links, Services) are strictly validated and routed
//! through `capture::enqueue_inbox_batch` into Quick Entry for explicit review — never written
//! blindly to a vault note.

use std::collections::HashSet;
use std::ffi::{CStr, c_char};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock, PoisonError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::window::{Effect, EffectState, EffectsBuilder};
use tauri::{AppHandle, Emitter, Manager, Runtime, State, Theme, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::capture::{self, PendingInboxBatch, StagedFileToken};
use crate::{Settings, validate_external_url};

pub const WINDOW: &str = "capture";
pub const STATE_EVENT: &str = "epizen://quick-entry-state";
pub const SHOWN_EVENT: &str = "epizen://quick-entry-shown";
pub const FILES_EVENT: &str = "epizen://quick-entry-files";
pub const SUBMIT_EVENT: &str = "epizen://quick-entry-submit";
pub const PENDING_EVENT: &str = "epizen://capture-pending";
pub const HOTKEY_CAPTURE_EVENT: &str = "epizen://hotkey-captured";

const DEFAULT_CAPTURE_LEASE: Duration = Duration::from_secs(15);
const MAX_CAPTURE_LEASE: Duration = Duration::from_secs(30);

const PANEL_WIDTH: f64 = 500.0;
const PANEL_HEIGHT: f64 = 430.0;
const MAX_DEEP_LINK_TEXT: usize = 16 * 1024;
const MAX_DEEP_LINK_TITLE: usize = 512;
const MAX_SERVICE_TEXT: usize = 64 * 1024;
const SHORTCUT_SETTING_KEY: &str = "globalCaptureShortcut";

// Carbon modifier flags (from <Carbon/HIToolbox/Events.h>)
const CMD_KEY: u32 = 1 << 8;
const SHIFT_KEY: u32 = 1 << 9;
const OPTION_KEY: u32 = 1 << 11;
const CONTROL_KEY: u32 = 1 << 12;

#[derive(Default)]
pub struct QuickEntry {
    state: Mutex<Value>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HotkeyDispatch {
    OpenQuickEntry,
    ForwardToRecorder { session_id: u64, shortcut: String },
}

#[derive(Debug, Clone)]
struct ActiveCaptureSession {
    id: u64,
    expires_at: Instant,
}

#[derive(Debug, Default)]
struct CaptureSessionState {
    active: Option<ActiveCaptureSession>,
    next_id: u64,
}

impl CaptureSessionState {
    fn begin(&mut self, now: Instant, lease: Duration) -> u64 {
        let clamped = lease.clamp(Duration::from_millis(250), MAX_CAPTURE_LEASE);
        self.next_id = self.next_id.saturating_add(1);
        let id = self.next_id;
        self.active = Some(ActiveCaptureSession {
            id,
            expires_at: now + clamped,
        });
        id
    }

    fn end(&mut self, session_id: Option<u64>) {
        match (session_id, &self.active) {
            (None, _) => self.active = None,
            (Some(id), Some(current)) if current.id == id => self.active = None,
            _ => {}
        }
    }

    fn route_hotkey(&mut self, now: Instant, main_focused: bool, saved_shortcut: &str) -> HotkeyDispatch {
        let Some(current) = self.active.as_ref() else {
            return HotkeyDispatch::OpenQuickEntry;
        };
        if now >= current.expires_at || !main_focused {
            self.active = None;
            return HotkeyDispatch::OpenQuickEntry;
        }
        let session = self.active.take().expect("checked active session");
        let clean = saved_shortcut.trim();
        if clean.is_empty() {
            return HotkeyDispatch::OpenQuickEntry;
        }
        HotkeyDispatch::ForwardToRecorder {
            session_id: session.id,
            shortcut: clean.to_owned(),
        }
    }
}

static APP_HANDLE: OnceLock<AppHandle> = OnceLock::new();
static CONFIG_DIR: OnceLock<PathBuf> = OnceLock::new();
static CAPTURE_SESSION: OnceLock<Mutex<CaptureSessionState>> = OnceLock::new();
static SAVED_SHORTCUT: OnceLock<Mutex<String>> = OnceLock::new();

fn capture_session() -> &'static Mutex<CaptureSessionState> {
    CAPTURE_SESSION.get_or_init(|| Mutex::new(CaptureSessionState::default()))
}

fn saved_shortcut_store() -> &'static Mutex<String> {
    SAVED_SHORTCUT.get_or_init(|| Mutex::new(String::new()))
}

pub fn release_hotkey_capture() {
    capture_session()
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .end(None);
}

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn epizen_register_global_hotkey(keycode: u32, carbon_mods: u32, cb: extern "C" fn()) -> i32;
    fn epizen_unregister_global_hotkey();
    fn epizen_app_is_active() -> i32;
    fn epizen_capture_previous_app();
    fn epizen_restore_previous_app();
    fn epizen_install_services(cb: extern "C" fn(*const c_char, *mut c_char, usize) -> i32);
    fn epizen_install_url_handler(cb: extern "C" fn(*const c_char));
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedDeepLink {
    pub url: Option<String>,
    pub title: Option<String>,
    pub text: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RawServicePayload {
    #[serde(default)]
    files: Vec<String>,
    #[serde(default)]
    url: Option<String>,
    #[serde(default)]
    text: Option<String>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn unique_batch_id(prefix: &str) -> String {
    static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let n = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    format!("{prefix}-{:x}-{n:x}", now_ms())
}

/// Parses a human shortcut string like `"Cmd+Shift+Space"` or `"Alt+Shift+E"` into
/// `(macOS virtual keycode, Carbon modifier mask)`. Empty input returns `Ok(None)` (disabled).
pub fn parse_global_shortcut(spec: &str) -> Result<Option<(u32, u32)>, String> {
    let trimmed = spec.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let parts: Vec<&str> = trimmed.split('+').map(str::trim).filter(|p| !p.is_empty()).collect();
    if parts.len() < 2 {
        return Err("Include at least one modifier (Cmd, Opt, or Ctrl) and a key, e.g. Cmd+Shift+Space.".to_owned());
    }
    let mut mods: u32 = 0;
    let mut primary_mod = false;
    let mut key_token: Option<&str> = None;

    for token in parts {
        match token.to_ascii_lowercase().as_str() {
            "cmd" | "command" | "meta" | "super" => {
                mods |= CMD_KEY;
                primary_mod = true;
            }
            "ctrl" | "control" => {
                mods |= CONTROL_KEY;
                primary_mod = true;
            }
            "opt" | "option" | "alt" => {
                mods |= OPTION_KEY;
                primary_mod = true;
            }
            "shift" => {
                mods |= SHIFT_KEY;
            }
            _ => {
                if key_token.is_some() {
                    return Err("Choose only one key alongside modifiers.".to_owned());
                }
                key_token = Some(token);
            }
        }
    }

    if !primary_mod {
        return Err("Include Cmd, Opt, or Ctrl so the shortcut does not interfere with typing.".to_owned());
    }
    let key = key_token.ok_or_else(|| "Choose a key, such as Space or a letter.".to_owned())?;
    let keycode = mac_keycode(key).ok_or_else(|| format!("Unsupported shortcut key \"{key}\"."))?;
    Ok(Some((keycode, mods)))
}

fn mac_keycode(key: &str) -> Option<u32> {
    match key.to_ascii_uppercase().as_str() {
        "A" => Some(0),
        "S" => Some(1),
        "D" => Some(2),
        "F" => Some(3),
        "H" => Some(4),
        "G" => Some(5),
        "Z" => Some(6),
        "X" => Some(7),
        "C" => Some(8),
        "V" => Some(9),
        "B" => Some(11),
        "Q" => Some(12),
        "W" => Some(13),
        "E" => Some(14),
        "R" => Some(15),
        "Y" => Some(16),
        "T" => Some(17),
        "1" => Some(18),
        "2" => Some(19),
        "3" => Some(20),
        "4" => Some(21),
        "6" => Some(22),
        "5" => Some(23),
        "9" => Some(25),
        "7" => Some(26),
        "8" => Some(28),
        "0" => Some(29),
        "O" => Some(31),
        "U" => Some(32),
        "I" => Some(34),
        "P" => Some(35),
        "L" => Some(37),
        "J" => Some(38),
        "K" => Some(40),
        "N" => Some(45),
        "M" => Some(46),
        "SPACE" => Some(49),
        _ => None,
    }
}

/// Strictly validates an `epizen://capture` deep link.
/// Rejects file paths, embedded credentials, ports, paths, fragments, duplicate keys,
/// control characters, unsupported schemes, and oversized payloads.
pub fn parse_capture_deep_link(raw_url: &str) -> Result<ParsedDeepLink, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() || trimmed.len() > 24 * 1024 || trimmed.chars().any(|c| c.is_control()) {
        return Err("Capture link is empty or exceeds size limits.".to_owned());
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| "Malformed capture URL.".to_owned())?;
    if parsed.scheme() != "epizen" || parsed.host_str() != Some("capture") {
        return Err("Only epizen://capture links are accepted here.".to_owned());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Capture links may not carry credentials.".to_owned());
    }
    if parsed.port().is_some() {
        return Err("Capture links may not specify a port.".to_owned());
    }
    if !parsed.path().is_empty() && parsed.path() != "/" {
        return Err("Capture links may not include a URL path.".to_owned());
    }
    if parsed.fragment().is_some() {
        return Err("Capture links may not include a URL fragment.".to_owned());
    }

    let mut seen_keys: HashSet<String> = HashSet::new();
    let mut url: Option<String> = None;
    let mut title: Option<String> = None;
    let mut text: Option<String> = None;

    for (key, value) in parsed.query_pairs() {
        let key_str = key.as_ref();
        if !seen_keys.insert(key_str.to_owned()) {
            return Err(format!("Duplicate capture parameter \"{key_str}\"."));
        }
        match key_str {
            "url" => {
                let candidate = value.trim();
                if !candidate.is_empty() {
                    url = Some(validate_external_url(candidate)?);
                }
            }
            "title" => {
                if value.chars().any(|c| c == '\0' || c.is_control()) {
                    return Err("Capture link title contains invalid control characters.".to_owned());
                }
                let clean = value.trim();
                if clean.len() > MAX_DEEP_LINK_TITLE {
                    return Err("Capture link title is too long.".to_owned());
                }
                if !clean.is_empty() {
                    title = Some(clean.to_owned());
                }
            }
            "text" => {
                if value.chars().any(|c| c == '\0' || (c.is_control() && c != '\n' && c != '\r' && c != '\t')) {
                    return Err("Capture link text contains invalid control characters.".to_owned());
                }
                let clean = value.trim();
                if clean.len() > MAX_DEEP_LINK_TEXT {
                    return Err("Capture link text exceeds the 16 KB limit.".to_owned());
                }
                if !clean.is_empty() {
                    text = Some(clean.to_owned());
                }
            }
            "file" | "files" | "path" | "attachment" | "command" | "vault" => {
                return Err(format!("Capture links cannot pass local parameter \"{key_str}\"."));
            }
            _ => {
                return Err(format!("Unsupported capture parameter \"{key_str}\"."));
            }
        }
    }

    if url.is_none() && text.is_none() {
        return Err("Capture link must include text or a valid http(s) url.".to_owned());
    }

    Ok(ParsedDeepLink { url, title, text })
}

/// Normalizes an incoming macOS AppKit `NSServices` pasteboard payload, staging regular files
/// safely and durably enqueuing a `PendingInboxBatch` BEFORE returning to AppKit.
pub fn normalize_service_payload(config_dir: &Path, raw_json: &str) -> Result<PendingInboxBatch, String> {
    let payload: RawServicePayload =
        serde_json::from_str(raw_json).map_err(|_| "Could not read the shared items.".to_owned())?;

    let batch_id = unique_batch_id("svc");
    let paths: Vec<PathBuf> = payload.files.into_iter().filter(|p| !p.is_empty()).map(PathBuf::from).collect();
    let files = if paths.is_empty() {
        Vec::new()
    } else {
        capture::stage_native_paths(config_dir, &batch_id, &paths)?
    };

    let url = match payload.url {
        Some(raw) if !raw.trim().is_empty() => Some(validate_external_url(&raw)?),
        _ => None,
    };

    let text = match payload.text {
        Some(raw) if !raw.trim().is_empty() => {
            if raw.len() > MAX_SERVICE_TEXT {
                return Err("Shared text exceeds the 64 KB limit.".to_owned());
            }
            Some(raw.trim().to_owned())
        }
        _ => None,
    };

    if files.is_empty() && url.is_none() && text.is_none() {
        return Err("Nothing shareable was selected.".to_owned());
    }

    let batch = PendingInboxBatch {
        version: 1,
        id: batch_id,
        source: "macos-service".to_owned(),
        created_at_ms: now_ms(),
        text,
        url,
        url_title: None,
        files,
    };
    capture::enqueue_inbox_batch(config_dir, &batch)?;
    Ok(batch)
}

pub fn enqueue_deep_link(config_dir: &Path, raw_url: &str) -> Result<PendingInboxBatch, String> {
    let parsed = parse_capture_deep_link(raw_url)?;
    let batch = PendingInboxBatch {
        version: 1,
        id: unique_batch_id("url"),
        source: "deep-link".to_owned(),
        created_at_ms: now_ms(),
        text: parsed.text,
        url: parsed.url,
        url_title: parsed.title,
        files: Vec::new(),
    };
    capture::enqueue_inbox_batch(config_dir, &batch)?;
    Ok(batch)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DeepLinkRoute {
    Capture(PendingInboxBatch),
    Clip(crate::clip::PendingClipRequest),
}

/// Dispatches an incoming `epizen://` URL to its strictly validated route (`capture` or `clip`).
pub fn route_deep_link(config_dir: &Path, raw_url: &str) -> Result<DeepLinkRoute, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() || trimmed.len() > crate::clip::MAX_CLIP_URI_BYTES || trimmed.chars().any(|c| c.is_control()) {
        return Err("Deep link is empty or exceeds size limits.".to_owned());
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| "Malformed deep link URL.".to_owned())?;
    if parsed.scheme() != "epizen" {
        return Err("Only epizen:// links are accepted here.".to_owned());
    }
    match parsed.host_str() {
        Some("capture") => enqueue_deep_link(config_dir, trimmed).map(DeepLinkRoute::Capture),
        Some("clip") => crate::clip::enqueue_clip_deep_link(config_dir, trimmed).map(DeepLinkRoute::Clip),
        _ => Err("Unsupported epizen:// route.".to_owned()),
    }
}

fn desktop_only() -> bool {
    cfg!(feature = "e2e") || std::env::var_os("EPIZEN_PREVIEW_DESKTOP_ONLY").is_some()
}

fn build_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    WebviewWindowBuilder::new(app, WINDOW, WebviewUrl::App("capture.html".into()))
        .title("Quick Entry")
        .inner_size(PANEL_WIDTH, PANEL_HEIGHT)
        .resizable(true)
        .min_inner_size(420.0, 320.0)
        .maximizable(false)
        .minimizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(true)
        .always_on_top(true)
        .visible_on_all_workspaces(!desktop_only())
        .accept_first_mouse(true)
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .theme(Some(Theme::Dark))
        .effects(EffectsBuilder::new().effect(Effect::HudWindow).state(EffectState::Active).radius(14.0).build())
        .center()
        .focused(false)
        .visible(false)
        .build()
}

pub fn show_window(app: &AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    unsafe {
        epizen_capture_previous_app();
    }
    let window = match app.get_webview_window(WINDOW) {
        Some(existing) => existing,
        None => build_window(app).map_err(|err| err.to_string())?,
    };
    let _ = window.center();
    let _ = window.show();
    let _ = window.set_focus();
    let _ = app.emit_to(WINDOW, SHOWN_EVENT, ());
    Ok(())
}

pub fn hide_window<R: Runtime>(app: &AppHandle<R>, restore_previous: bool) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.hide();
    }
    if restore_previous {
        #[cfg(target_os = "macos")]
        unsafe {
            epizen_restore_previous_app();
        }
    }
}

pub fn close_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.destroy();
    }
}

pub fn handle_dropped_paths(app: &AppHandle, config_dir: &Path, batch_id: &str, paths: &[PathBuf]) {
    match capture::stage_native_paths(config_dir, batch_id, paths) {
        Ok(tokens) if !tokens.is_empty() => {
            let _ = app.emit_to(WINDOW, FILES_EVENT, &tokens);
        }
        Ok(_) => {}
        Err(err) => {
            let _ = app.emit_to(WINDOW, FILES_EVENT, serde_json::json!({ "error": err }));
        }
    }
}

#[cfg(target_os = "macos")]
extern "C" fn on_hotkey_pressed() {
    let _ = catch_unwind(AssertUnwindSafe(|| {
        if let Some(app) = APP_HANDLE.get() {
            let app_active = unsafe { epizen_app_is_active() != 0 };
            let main_focused = app_active
                && app
                    .get_webview_window(crate::tray::MAIN)
                    .and_then(|window| window.is_focused().ok())
                    .unwrap_or(false);
            let saved = saved_shortcut_store()
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .clone();
            let dispatch = capture_session()
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .route_hotkey(Instant::now(), main_focused, &saved);
            match dispatch {
                HotkeyDispatch::ForwardToRecorder { session_id, shortcut } => {
                    let _ = app.emit_to(
                        crate::tray::MAIN,
                        HOTKEY_CAPTURE_EVENT,
                        serde_json::json!({ "sessionId": session_id, "shortcut": shortcut }),
                    );
                }
                HotkeyDispatch::OpenQuickEntry => {
                    let _ = show_window(app);
                }
            }
        }
    }));
}

#[cfg(target_os = "macos")]
extern "C" fn on_service_invoked(json_ptr: *const c_char, err_buf: *mut c_char, err_cap: usize) -> i32 {
    catch_unwind(AssertUnwindSafe(|| {
        if json_ptr.is_null() {
            return -1;
        }
        let raw = unsafe { CStr::from_ptr(json_ptr) }.to_string_lossy();
        let Some(config_dir) = CONFIG_DIR.get() else {
            write_c_error("Epizen is still starting up.", err_buf, err_cap);
            return -1;
        };
        match normalize_service_payload(config_dir, &raw) {
            Ok(batch) => {
                if let Some(app) = APP_HANDLE.get() {
                    let _ = app.emit(PENDING_EVENT, &batch);
                    let _ = show_window(app);
                }
                0
            }
            Err(message) => {
                write_c_error(&message, err_buf, err_cap);
                -1
            }
        }
    }))
    .unwrap_or_else(|_| {
        write_c_error("Unexpected error while handling shared items.", err_buf, err_cap);
        -1
    })
}

#[cfg(target_os = "macos")]
extern "C" fn on_url_received(url_ptr: *const c_char) {
    let _ = catch_unwind(AssertUnwindSafe(|| {
        if url_ptr.is_null() {
            return;
        }
        let raw = unsafe { CStr::from_ptr(url_ptr) }.to_string_lossy();
        let Some(config_dir) = CONFIG_DIR.get() else {
            return;
        };
        let Some(app) = APP_HANDLE.get() else {
            return;
        };
        match route_deep_link(config_dir, &raw) {
            Ok(DeepLinkRoute::Capture(batch)) => {
                let _ = app.emit(PENDING_EVENT, &batch);
                let _ = show_window(app);
            }
            Ok(DeepLinkRoute::Clip(clip)) => {
                let _ = app.emit_to(crate::tray::MAIN, crate::clip::PENDING_EVENT, &clip);
                if let Some(main) = app.get_webview_window(crate::tray::MAIN) {
                    let _ = main.unminimize();
                    let _ = main.show();
                    let _ = main.set_focus();
                }
            }
            Err(_) => {}
        }
    }));
}

#[cfg(target_os = "macos")]
fn write_c_error(message: &str, err_buf: *mut c_char, err_cap: usize) {
    if err_buf.is_null() || err_cap == 0 {
        return;
    }
    let bytes = message.as_bytes();
    let len = bytes.len().min(err_cap - 1);
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr() as *const c_char, err_buf, len);
        *err_buf.add(len) = 0;
    }
}

/// Installs native macOS Services provider, `epizen://capture` URL handler, and configured hotkey.
/// Skipped in hidden background smoke tests so they never touch desktop state.
pub fn install(app: &AppHandle, settings: &Settings, background: bool) {
    let _ = APP_HANDLE.set(app.clone());
    let _ = CONFIG_DIR.set(settings.config_dir());
    if background || cfg!(feature = "e2e") {
        return;
    }
    #[cfg(target_os = "macos")]
    unsafe {
        epizen_install_services(on_service_invoked);
        epizen_install_url_handler(on_url_received);
    }
    if let Some(saved) = settings.load().get(SHORTCUT_SETTING_KEY).and_then(Value::as_str)
        && !saved.trim().is_empty()
        && apply_global_shortcut(saved).is_ok()
    {
        *saved_shortcut_store()
            .lock()
            .unwrap_or_else(PoisonError::into_inner) = saved.trim().to_owned();
    }
}

pub fn shutdown() {
    release_hotkey_capture();
    #[cfg(target_os = "macos")]
    unsafe {
        epizen_unregister_global_hotkey();
    }
}

fn apply_global_shortcut(spec: &str) -> Result<(), String> {
    let parsed = parse_global_shortcut(spec)?;
    #[cfg(target_os = "macos")]
    {
        match parsed {
            None => unsafe {
                epizen_unregister_global_hotkey();
            },
            Some((keycode, mods)) => {
                let status = unsafe { epizen_register_global_hotkey(keycode, mods, on_hotkey_pressed) };
                if status != 0 {
                    return Err("That global shortcut is already in use by another app or macOS. Choose a different combination.".to_owned());
                }
            }
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = parsed;
    Ok(())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickEntrySubmission {
    pub request_id: String,
    pub batch_id: String,
    pub text: String,
    pub url: String,
    pub url_title: String,
    pub mentions: Vec<Value>,
    pub destination: Value,
    pub files: Vec<StagedFileToken>,
    #[serde(default)]
    pub pending_inbox_id: Option<String>,
}

#[tauri::command]
pub fn quick_entry_show(app: AppHandle) -> Result<(), String> {
    show_window(&app)
}

#[tauri::command]
pub fn quick_entry_hide(app: AppHandle, restore_previous: Option<bool>) {
    hide_window(&app, restore_previous.unwrap_or(true));
}

#[tauri::command]
pub fn quick_entry_state(quick: State<'_, QuickEntry>) -> Value {
    quick.state.lock().unwrap_or_else(PoisonError::into_inner).clone()
}

#[tauri::command]
pub fn quick_entry_publish(app: AppHandle, quick: State<'_, QuickEntry>, state: Value) {
    *quick.state.lock().unwrap_or_else(PoisonError::into_inner) = state.clone();
    let _ = app.emit_to(WINDOW, STATE_EVENT, state);
}

#[tauri::command]
pub fn quick_entry_submit(app: AppHandle, payload: QuickEntrySubmission) -> Result<(), String> {
    app.emit_to(crate::tray::MAIN, SUBMIT_EVENT, payload)
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub fn capture_list_pending(settings: crate::SharedSettings<'_>) -> Result<Vec<PendingInboxBatch>, String> {
    capture::list_pending_inbox(&settings.config_dir())
}

#[tauri::command]
pub fn capture_ack_pending(settings: crate::SharedSettings<'_>, batch_id: String) -> Result<(), String> {
    capture::remove_pending_inbox(&settings.config_dir(), &batch_id)
}

#[tauri::command]
pub fn get_global_capture_shortcut(settings: crate::SharedSettings<'_>) -> String {
    settings
        .load()
        .get(SHORTCUT_SETTING_KEY)
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_owned()
}

#[tauri::command]
pub fn set_global_capture_shortcut(settings: crate::SharedSettings<'_>, shortcut: String) -> Result<String, String> {
    let clean = shortcut.trim().to_owned();
    apply_global_shortcut(&clean)?;
    *saved_shortcut_store()
        .lock()
        .unwrap_or_else(PoisonError::into_inner) = clean.clone();
    let value = if clean.is_empty() { Value::Null } else { Value::String(clean.clone()) };
    settings
        .update(Map::from_iter([(SHORTCUT_SETTING_KEY.to_owned(), value)]))
        .map_err(|err| err.to_string())?;
    Ok(clean)
}

#[tauri::command]
pub fn begin_hotkey_capture(window: WebviewWindow, lease_ms: Option<u64>) -> Result<u64, String> {
    if window.label() != crate::tray::MAIN {
        return Err("Hotkey capture requires the main workspace.".to_owned());
    }
    if !window.is_focused().unwrap_or(false) {
        return Err("Focus the main window to capture a hotkey.".to_owned());
    }
    let lease = lease_ms.map(Duration::from_millis).unwrap_or(DEFAULT_CAPTURE_LEASE);
    let session_id = capture_session()
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .begin(Instant::now(), lease);
    Ok(session_id)
}

#[tauri::command]
pub fn end_hotkey_capture(window: WebviewWindow, session_id: Option<u64>) -> Result<(), String> {
    if window.label() != crate::tray::MAIN {
        return Err("Hotkey capture requires the main workspace.".to_owned());
    }
    capture_session()
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .end(session_id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_global_shortcuts_and_rejects_unsafe_ones() {
        assert_eq!(parse_global_shortcut("").unwrap(), None);
        assert_eq!(parse_global_shortcut("Cmd+Shift+Space").unwrap(), Some((49, CMD_KEY | SHIFT_KEY)));
        assert_eq!(parse_global_shortcut("Opt+Ctrl+E").unwrap(), Some((14, OPTION_KEY | CONTROL_KEY)));
        // Bare key or Shift-only cannot hijack normal typing
        assert!(parse_global_shortcut("Space").is_err());
        assert!(parse_global_shortcut("Shift+A").is_err());
        assert!(parse_global_shortcut("Cmd+UnknownKey").is_err());
    }

    #[test]
    fn validates_capture_deep_links_and_blocks_paths_credentials_and_bad_schemes() {
        let ok = parse_capture_deep_link(
            "epizen://capture?url=https%3A%2F%2Fexample.org%2Fmaps&title=Urban%20sound%20maps&text=Worth%20reading",
        )
        .unwrap();
        assert_eq!(ok.url.as_deref(), Some("https://example.org/maps"));
        assert_eq!(ok.title.as_deref(), Some("Urban sound maps"));
        assert_eq!(ok.text.as_deref(), Some("Worth reading"));

        // Rejects wrong host, file paths, credentials, javascript/file URLs, empty payload
        assert!(parse_capture_deep_link("epizen://other?text=hi").is_err());
        assert!(parse_capture_deep_link("epizen://capture?path=/etc/passwd").is_err());
        assert!(parse_capture_deep_link("epizen://capture?file=/tmp/a.pdf").is_err());
        assert!(parse_capture_deep_link("epizen://capture?url=file:///etc/passwd").is_err());
        assert!(parse_capture_deep_link("epizen://capture?url=javascript:alert(1)").is_err());
        assert!(parse_capture_deep_link("epizen://capture?url=https://user:pass@example.org").is_err());
        assert!(parse_capture_deep_link("epizen://capture").is_err());
    }

    #[test]
    fn normalizes_macos_service_payloads_and_queues_for_cold_start_drain() {
        let cfg = tempfile::tempdir().unwrap();
        let src = tempfile::tempdir().unwrap();
        let pdf = src.path().join("Field notes.pdf");
        std::fs::write(&pdf, b"%PDF-1.7 test").unwrap();

        let json = serde_json::json!({
            "files": [pdf.to_string_lossy()],
            "url": "https://example.org/maps",
            "text": "Selected paragraph"
        })
        .to_string();

        let batch = normalize_service_payload(cfg.path(), &json).unwrap();
        assert_eq!(batch.source, "macos-service");
        assert_eq!(batch.files.len(), 1);
        assert_eq!(batch.files[0].original_name, "Field notes.pdf");
        assert_eq!(batch.url.as_deref(), Some("https://example.org/maps"));
        assert_eq!(batch.text.as_deref(), Some("Selected paragraph"));

        // Cold-start inbox contains the staged batch until acknowledged
        let pending = capture::list_pending_inbox(cfg.path()).unwrap();
        assert_eq!(pending.len(), 1);
        assert_eq!(pending[0].id, batch.id);

        // Rejects directories and unsafe URLs
        let folder_json = serde_json::json!({ "files": [src.path().to_string_lossy()] }).to_string();
        assert!(normalize_service_payload(cfg.path(), &folder_json).is_err());
        let bad_url_json = serde_json::json!({ "url": "javascript:alert(1)" }).to_string();
        assert!(normalize_service_payload(cfg.path(), &bad_url_json).is_err());
    }

    #[test]
    fn routes_capture_and_clip_deep_links_and_rejects_unknown_hosts() {
        let cfg = tempfile::tempdir().unwrap();

        let cap = route_deep_link(
            cfg.path(),
            "epizen://capture?text=Hello%20today",
        )
        .unwrap();
        assert!(matches!(cap, DeepLinkRoute::Capture(_)));

        let clip = route_deep_link(
            cfg.path(),
            "epizen://clip?kind=note&folder=Clippings&title=Test&content=Body",
        )
        .unwrap();
        assert!(matches!(clip, DeepLinkRoute::Clip(_)));

        assert!(route_deep_link(cfg.path(), "epizen://unknown?text=hi").is_err());
        assert!(route_deep_link(cfg.path(), "epizen://clip?kind=note&folder=../bad&title=A&content=B").is_err());
    }

    #[test]
    fn rejects_capture_deep_link_ports_paths_fragments_duplicates_and_controls_and_caps_queue() {
        // Allows newline and tab in text, rejects NUL and other controls.
        let multiline = parse_capture_deep_link("epizen://capture?text=Line%201%0ALine%202%09Indented").unwrap();
        assert_eq!(multiline.text.as_deref(), Some("Line 1\nLine 2\tIndented"));

        assert!(parse_capture_deep_link("epizen://capture:80?text=hi").is_err());
        assert!(parse_capture_deep_link("epizen://capture/extra?text=hi").is_err());
        assert!(parse_capture_deep_link("epizen://capture?text=hi#frag").is_err());
        assert!(parse_capture_deep_link("epizen://capture?text=a&text=b").is_err());
        assert!(parse_capture_deep_link("epizen://capture?title=a%00b&text=hi").is_err());
        assert!(parse_capture_deep_link("epizen://capture?title=a%0Ab&text=hi").is_err());
        assert!(parse_capture_deep_link("epizen://capture?text=hello%00world").is_err());
        assert!(parse_capture_deep_link("epizen://capture?text=hello%1Bworld").is_err());

        // Cap pending capture queue at 64 items.
        let cfg = tempfile::tempdir().unwrap();
        for i in 0..capture::MAX_PENDING_INBOX {
            enqueue_deep_link(cfg.path(), &format!("epizen://capture?text=item%20{i}")).unwrap();
        }
        assert!(enqueue_deep_link(cfg.path(), "epizen://capture?text=overflow").is_err());
    }

    #[test]
    fn hotkey_capture_lease_routes_focused_sessions_and_releases_on_capture_blur_cancel_and_expiry() {
        let mut state = CaptureSessionState::default();
        let t0 = Instant::now();

        // Idle -> opens Quick Entry
        assert_eq!(state.route_hotkey(t0, true, "Cmd+Shift+Space"), HotkeyDispatch::OpenQuickEntry);

        // Active & focused within lease -> forwards canonical saved shortcut and consumes session
        let s1 = state.begin(t0, Duration::from_secs(10));
        assert_eq!(
            state.route_hotkey(t0 + Duration::from_secs(2), true, "Cmd+Shift+Space"),
            HotkeyDispatch::ForwardToRecorder {
                session_id: s1,
                shortcut: "Cmd+Shift+Space".to_owned(),
            }
        );
        // Subsequent press after capture opens Quick Entry again
        assert_eq!(
            state.route_hotkey(t0 + Duration::from_secs(3), true, "Cmd+Shift+Space"),
            HotkeyDispatch::OpenQuickEntry
        );

        // Blurred main window -> releases session and opens Quick Entry
        let _s2 = state.begin(t0, Duration::from_secs(10));
        assert_eq!(
            state.route_hotkey(t0 + Duration::from_secs(1), false, "Cmd+Shift+Space"),
            HotkeyDispatch::OpenQuickEntry
        );
        // Even if focus returns, the blurred session stays cleared
        assert_eq!(
            state.route_hotkey(t0 + Duration::from_secs(2), true, "Cmd+Shift+Space"),
            HotkeyDispatch::OpenQuickEntry
        );

        // Lease expiration -> bounded at MAX_CAPTURE_LEASE even if caller requests huge duration
        let _s3 = state.begin(t0, Duration::from_secs(3600));
        assert_eq!(
            state.route_hotkey(t0 + MAX_CAPTURE_LEASE, true, "Cmd+Shift+Space"),
            HotkeyDispatch::OpenQuickEntry
        );

        // Cancel by matching session ID releases; mismatched ID does not clear newer session
        let s4 = state.begin(t0, Duration::from_secs(10));
        let s5 = state.begin(t0, Duration::from_secs(10));
        state.end(Some(s4));
        assert_eq!(
            state.route_hotkey(t0 + Duration::from_secs(1), true, "Cmd+Shift+Space"),
            HotkeyDispatch::ForwardToRecorder {
                session_id: s5,
                shortcut: "Cmd+Shift+Space".to_owned(),
            }
        );
        let s6 = state.begin(t0, Duration::from_secs(10));
        state.end(Some(s6));
        assert_eq!(
            state.route_hotkey(t0 + Duration::from_secs(1), true, "Cmd+Shift+Space"),
            HotkeyDispatch::OpenQuickEntry
        );
    }
}
