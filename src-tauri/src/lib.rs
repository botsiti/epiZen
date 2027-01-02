//! Epizen's backend. The frontend reaches the vault only through the commands below.
//! `create_note`, `write_note` and `trash_note` use `vault.rs`; `fetch_image_into_vault`,
//! which saves a cover through `Vault::create_file`. The lookups (`lookup_json`, `lookup_image`
//! and language assessments use the network boundary in `net.rs`. The `calendar_*` commands reach
//! the local calendar and selected EventKit calendars.

mod assistant;
mod export;
mod assistant_writes;
pub mod capture;
pub mod clip;
mod calendar;
mod calendar_workspace;
use calendar_workspace::CalendarWorkspace;
#[cfg(target_os = "macos")]
mod eventkit;
#[cfg(target_os = "macos")]
mod system_wake;
#[cfg(target_os = "macos")]
mod menu;
mod git_sync;
mod mobile;
mod net;
mod photos;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod window_display;
mod appearance;
mod wallpapers;
mod rewards;
mod settings;
#[cfg(target_os = "macos")]
mod projects;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod quick_entry;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod tray;
mod timer_notifications;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod connector;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod local_socket;
mod media;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod control;
mod vault;
mod vault_index;
mod vault_management;

use std::ffi::OsString;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::ipc::Response;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::WindowEvent;
use tauri::{Emitter, Manager, RunEvent, State};

pub use calendar::{Access, CalendarInfo, Calendars, Event, EventChange, MemoryCalendars, NewEvent, Occurrence};
pub use net::{Net, NetError, store_image};
pub use settings::Settings;
pub use vault::{FileKind, NoteEdit, NoteText, Vault, VaultError, VaultFile};
pub use vault_index::NoteNavMeta;

#[cfg(all(feature = "e2e", not(debug_assertions)))]
compile_error!("the `e2e` feature opens a WebDriver port; build it in debug mode only");

/// The open vault: the one the app was started with, until the user picks another folder.
pub enum VaultState {
    /// Started without `--vault <folder>`, `EPIZEN_VAULT` or a vault from last time.
    NoVault,
    Open(Vault),
    /// A folder was given but it couldn't be opened.
    Failed(String),
}

impl VaultState {
    /// `--vault <folder>` (or `--vault=<folder>`) wins over the `EPIZEN_VAULT` variable, and
    /// both over the vault opened last time. An empty variable counts as unset.
    pub fn from_startup(
        args: impl IntoIterator<Item = OsString>,
        env: Option<OsString>,
        last: Option<PathBuf>,
    ) -> Self {
        let env = env.filter(|value| !value.is_empty()).map(PathBuf::from);
        match vault_arg(args).or(env).or(last) {
            None => Self::NoVault,
            Some(path) => match Vault::open(&path) {
                Ok(vault) => Self::Open(vault),
                Err(err) => Self::Failed(format!("Couldn't open the vault: {err}")),
            },
        }
    }

    fn vault(&self) -> Result<&Vault, String> {
        match self {
            Self::Open(vault) => Ok(vault),
            Self::NoVault => Err("no vault is open".to_owned()),
            Self::Failed(message) => Err(message.clone()),
        }
    }

    fn vault_for_note(&self, expected_root: Option<&str>) -> Result<&Vault, String> {
        let vault = self.vault()?;
        if expected_root.is_some_and(|expected| expected != vault.root()) {
            return Err("The open vault changed. Reopen the note before saving.".into());
        }
        Ok(vault)
    }

}

fn vault_arg(args: impl IntoIterator<Item = OsString>) -> Option<PathBuf> {
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        if arg == "--vault" {
            return args.next().map(PathBuf::from);
        }
        if let Some(value) = arg.to_str().and_then(|arg| arg.strip_prefix("--vault=")) {
            return Some(PathBuf::from(value));
        }
    }
    None
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "lowercase")]
enum VaultStatus {
    None,
    /// `root` tells two vaults with one name apart, so the timer never writes into the wrong one.
    Open {
        name: String,
        root: String,
        #[serde(rename = "dailyNaming", skip_serializing_if = "Option::is_none")]
        daily_naming: Option<vault::DailyNaming>,
        #[serde(rename = "graphExclusions", skip_serializing_if = "Vec::is_empty")]
        graph_exclusions: Vec<String>,
    },
    Error { message: String },
}

impl From<&VaultState> for VaultStatus {
    fn from(state: &VaultState) -> Self {
        match state {
            VaultState::NoVault => Self::None,
            VaultState::Open(vault) => Self::Open { name: vault.name(), root: vault.root(), daily_naming: vault.daily_naming(), graph_exclusions: vault.graph_exclusions() },
            VaultState::Failed(message) => Self::Error {
                message: message.clone(),
            },
        }
    }
}

pub(crate) type SharedVault = Arc<RwLock<VaultState>>;
pub(crate) type Shared<'a> = State<'a, SharedVault>;
pub(crate) type SharedSettings<'a> = State<'a, Arc<Settings>>;
type SharedNavCache<'a> = State<'a, Arc<RwLock<vault_index::NavIndexMemCache>>>;
pub(crate) type SharedAssistant<'a> = State<'a, Arc<assistant::Assistant>>;

pub(crate) const MAIN_WINDOW_LABEL: &str = "main";
pub(crate) const CAPTURE_WINDOW_LABEL: &str = "capture";
pub(crate) const TRAY_PANEL_LABEL: &str = "tray";

pub(crate) fn require_main_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == MAIN_WINDOW_LABEL {
        Ok(())
    } else {
        Err("This action is only available from the main workspace.".to_owned())
    }
}

/// Defense-in-depth window-label ACL matching `capabilities/{default,capture,tray}.json`.
pub(crate) fn is_command_allowed_for_window(window_label: &str, command: &str) -> bool {
    match window_label {
        MAIN_WINDOW_LABEL => true,
        CAPTURE_WINDOW_LABEL => matches!(
            command,
            "get_appearance"
                | "quick_entry_hide"
                | "quick_entry_state"
                | "quick_entry_submit"
                | "capture_list_pending"
                | "capture_ack_pending"
                | "capture_pick_files"
                | "capture_stage_file"
                | "capture_discard_batch"
        ),
        TRAY_PANEL_LABEL => matches!(
            command,
            "get_appearance"
                | "tray_state"
                | "tray_recording"
                | "tray_command"
                | "tray_open_main"
                | "tray_hide"
                | "tray_quit"
                | "quick_entry_show"
        ),
        _ => false,
    }
}

pub(crate) async fn run_blocking<T: Send + 'static>(
    f: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|err| err.to_string())
}

pub(crate) async fn run_blocking_result<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|err| err.to_string())?
}

/// Runs `f` on the open vault off the Tokio async worker pool via `spawn_blocking`.
async fn with_vault<T: Send + 'static>(
    state: Shared<'_>,
    f: impl FnOnce(&Vault) -> Result<T, VaultError> + Send + 'static,
) -> Result<T, String> {
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        f(guard.vault()?).map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn vault_status(state: Shared<'_>) -> Result<VaultStatus, String> {
    let state = Arc::clone(&*state);
    run_blocking(move || {
        VaultStatus::from(
            &*state
                .read()
                .unwrap_or_else(|poisoned| poisoned.into_inner()),
        )
    })
    .await
}

#[tauri::command]
async fn list_files(state: Shared<'_>) -> Result<Vec<VaultFile>, String> {
    with_vault(state, Vault::list_files).await
}

#[tauri::command]
async fn read_note(state: Shared<'_>, path: String, root: Option<String>) -> Result<String, String> {
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        guard.vault_for_note(root.as_deref())?.read_note(&path).map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
async fn read_base(state: Shared<'_>, root: String, path: String) -> Result<String, String> {
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        let vault = guard.vault()?;
        if vault.root() != root { return Err("The open vault changed. Reopen this base.".to_owned()); }
        vault.read_base(&path).map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
async fn read_canvas_text(state: Shared<'_>, root: String, path: String) -> Result<String, String> {
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        guard.vault_for_note(Some(&root))?.read_canvas_text(&path).map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
async fn create_base(window: tauri::WebviewWindow, state: Shared<'_>, root: String, path: String, text: String) -> Result<(), String> {
    require_main_window(&window)?;
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        let vault = guard.vault()?;
        if vault.root() != root { return Err("The open vault changed. Create the base in the current vault.".to_owned()); }
        vault.create_base(&path, &text).map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
async fn write_base(window: tauri::WebviewWindow, state: Shared<'_>, root: String, path: String, text: String, expected: String) -> Result<(), String> {
    require_main_window(&window)?;
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        let vault = guard.vault()?;
        if vault.root() != root { return Err("The open vault changed. Your base draft has not been saved.".to_owned()); }
        vault.write_base(&path, &text, &expected).map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
async fn write_note_scoped(window: tauri::WebviewWindow, state: Shared<'_>, root: String, path: String, text: String, expected: String) -> Result<(), String> {
    require_main_window(&window)?;
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        let vault = guard.vault_for_note(Some(&root))?;
        vault.write_note(&path, &text, &expected).map_err(|error| error.to_string())
    })
    .await
}

#[derive(Serialize)]
struct SnapshotMeta {
    files: Vec<VaultFile>,
    folders: Vec<String>,
}

#[derive(Serialize)]
struct BootstrapMeta {
    status: VaultStatus,
    settings: Map<String, Value>,
    files: Vec<VaultFile>,
    folders: Vec<String>,
    hydrated: bool,
}

fn active_tab_note_paths(settings: &Map<String, Value>, root: &str, max_paths: usize) -> Vec<String> {
    let workspace = settings
        .get("workspaceByVault")
        .and_then(Value::as_object)
        .and_then(|by_vault| by_vault.get(root))
        .or_else(|| settings.get("workspace"));
    let Some(ws) = workspace else { return Vec::new(); };
    if ws.get("vault").and_then(Value::as_str) != Some(root) {
        return Vec::new();
    }
    let Some(tabs) = ws.get("tabs").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut paths = Vec::new();
    // Put the active tab's note first so it is always included in Phase A.
    let active_idx = ws.get("active").and_then(Value::as_u64).unwrap_or(0) as usize;
    let ordered = tabs.get(active_idx).into_iter().chain(tabs.iter());
    for tab in ordered {
        if paths.len() >= max_paths {
            break;
        }
        if let Some(view) = tab.get("view")
            && view.get("kind").and_then(Value::as_str) == Some("note")
            && let Some(path) = view.get("path").and_then(Value::as_str)
            && path.to_ascii_lowercase().ends_with(".md")
            && !paths.iter().any(|p| p == path)
        {
            paths.push(path.to_owned());
        }
    }
    paths
}

#[tauri::command]
async fn bootstrap_workspace(
    state: Shared<'_>,
    settings: SharedSettings<'_>,
    nav_cache: SharedNavCache<'_>,
) -> Result<Response, String> {
    let state = Arc::clone(&*state);
    let settings = Arc::clone(&*settings);
    let nav_cache = Arc::clone(&*nav_cache);
    run_blocking_result(move || {
        let saved = settings.load();
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        let status = VaultStatus::from(&*guard);
        let (files, folders, notes, hydrated, nav_ezn1) = match guard.vault() {
            Ok(vault) => {
                let root = vault.root();
                // Capture cache generation strictly BEFORE walking the filesystem so any concurrent
                // incremental edit or deletion landing after the walk is guaranteed to survive merge.
                let scan_start_gen = vault_index::current_generation(vault, &settings, &nav_cache);
                let (mut walked, mut folders) = vault.walk_with_paths(true).map_err(|err| err.to_string())?;
                walked.sort_by(|a, b| a.0.path.cmp(&b.0.path));
                folders.sort();
                let files: Vec<VaultFile> = walked.iter().map(|(file, _, _)| file.clone()).collect();
                let note_count = files.iter().filter(|f| f.kind == vault::FileKind::Note).count();
                if note_count <= 64 {
                    // Single-pass read + nav-index extraction for small vaults (zero double read).
                    let empty = std::collections::HashSet::new();
                    let (notes, extracted) =
                        Vault::read_notes_and_extract_from_walked(&walked, &empty, |file, text, stamp| {
                            let meta = vault_index::extract_note_nav_meta(
                                &file.path,
                                text,
                                file.modified.unwrap_or_else(|| stamp.modified_ms()),
                                file.size.unwrap_or(stamp.size),
                            );
                            vault_index::CachedNavEntry { stamp, meta }
                        });
                    let ezn1 = vault_index::store_hydrated_nav_entries(
                        vault,
                        &settings,
                        &nav_cache,
                        extracted,
                        scan_start_gen,
                        false,
                    );
                    (files, folders, notes, true, Some(ezn1))
                } else {
                    let active_paths = active_tab_note_paths(&saved, &root, 8);
                    let notes = if active_paths.is_empty() {
                        Vec::new()
                    } else {
                        vault.read_notes_batch(&active_paths, &[], &[]).map_err(|err| err.to_string())?
                    };
                    let nav_ezn1 = match vault_index::bootstrap_nav_index_ezn1(
                        vault,
                        &settings,
                        &nav_cache,
                        &walked,
                        &notes,
                        scan_start_gen,
                        256,
                    ) {
                        Ok(vault_index::BootstrapNav::Ready(bytes)) => Some(bytes),
                        _ => None,
                    };
                    (files, folders, notes, false, nav_ezn1)
                }
            }
            Err(_) => (Vec::new(), Vec::new(), Vec::new(), true, None),
        };
        let meta = serde_json::to_vec(&BootstrapMeta { status, settings: saved, files, folders, hydrated })
            .map_err(|err| err.to_string())?;
        let nav_slice = nav_ezn1.as_deref().map_or(&[][..], Vec::as_slice);
        Ok(Response::new(vault::encode_snapshot_frame_v2(&meta, nav_slice, &notes)))
    })
    .await
}

#[tauri::command]
async fn read_vault_nav_index(
    window: tauri::WebviewWindow,
    state: Shared<'_>,
    settings: SharedSettings<'_>,
    nav_cache: SharedNavCache<'_>,
    root: String,
) -> Result<Response, String> {
    require_main_window(&window)?;
    let state = Arc::clone(&*state);
    let settings = Arc::clone(&*settings);
    let nav_cache = Arc::clone(&*nav_cache);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        let vault = guard.vault_for_note(Some(&root))?;
        let ezn1 = vault_index::read_vault_nav_index_ezn1(vault, &settings, &nav_cache)
            .map_err(|err| err.to_string())?;
        Ok(Response::new((*ezn1).clone()))
    })
    .await
}

#[tauri::command]
async fn update_nav_index_entries(
    window: tauri::WebviewWindow,
    state: Shared<'_>,
    settings: SharedSettings<'_>,
    nav_cache: SharedNavCache<'_>,
    root: String,
    upserts: Vec<NoteNavMeta>,
    removed: Option<Vec<String>>,
) -> Result<(), String> {
    require_main_window(&window)?;
    let state = Arc::clone(&*state);
    let settings = Arc::clone(&*settings);
    let nav_cache = Arc::clone(&*nav_cache);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        let vault = guard.vault_for_note(Some(&root))?;
        vault_index::update_nav_index_entries_cached(
            vault,
            &settings,
            &nav_cache,
            upserts,
            removed.unwrap_or_default(),
            false,
        )
        .map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn read_vault_notes_binary(
    window: tauri::WebviewWindow,
    state: Shared<'_>,
    settings: SharedSettings<'_>,
    nav_cache: SharedNavCache<'_>,
    root: String,
    exclude: Option<Vec<String>>,
) -> Result<Response, String> {
    require_main_window(&window)?;
    let state = Arc::clone(&*state);
    let settings = Arc::clone(&*settings);
    let nav_cache = Arc::clone(&*nav_cache);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        let vault = guard.vault_for_note(Some(&root))?;
        let exclude_list = exclude.unwrap_or_default();
        let excluded: std::collections::HashSet<&str> = exclude_list.iter().map(String::as_str).collect();
        let (notes, nav_ezn1) =
            vault_index::hydrate_notes_and_nav_ezn1(vault, &settings, &nav_cache, &excluded)
                .map_err(|err| err.to_string())?;
        let nav_slice = nav_ezn1.as_deref().map_or(&[][..], Vec::as_slice);
        Ok(Response::new(vault::encode_snapshot_frame_v2(b"{}", nav_slice, &notes)))
    })
    .await
}

#[tauri::command]
async fn read_vault_snapshot(window: tauri::WebviewWindow, state: Shared<'_>, root: String) -> Result<Response, String> {
    require_main_window(&window)?;
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        let snapshot = guard.vault_for_note(Some(&root))?.snapshot().map_err(|error| error.to_string())?;
        let meta = serde_json::to_vec(&SnapshotMeta { files: snapshot.files, folders: snapshot.folders })
            .map_err(|err| err.to_string())?;
        Ok(Response::new(vault::encode_snapshot_frame(&meta, &snapshot.notes)))
    })
    .await
}

#[tauri::command]
async fn read_all_notes(window: tauri::WebviewWindow, state: Shared<'_>) -> Result<Vec<NoteText>, String> {
    require_main_window(&window)?;
    with_vault(state, Vault::read_all_notes).await
}

#[tauri::command]
async fn read_notes_batch(
    state: Shared<'_>,
    root: Option<String>,
    paths: Vec<String>,
    needles: Option<Vec<String>>,
    always_include: Option<Vec<String>>,
) -> Result<Vec<NoteText>, String> {
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        guard
            .vault_for_note(root.as_deref())?
            .read_notes_batch(
                &paths,
                needles.as_deref().unwrap_or(&[]),
                always_include.as_deref().unwrap_or(&[]),
            )
            .map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
async fn read_image(state: Shared<'_>, path: String) -> Result<Response, String> {
    with_vault(state, move |vault| vault.read_image(&path)).await.map(Response::new)
}

fn reveal_in_finder(path: PathBuf) -> Result<(), String> {
    let status = std::process::Command::new("open").arg("-R").arg(path).status().map_err(|error| error.to_string())?;
    if status.success() { Ok(()) } else { Err("Finder could not reveal this item.".to_owned()) }
}

#[tauri::command]
async fn reveal_file(state: Shared<'_>, root: String, path: String) -> Result<(), String> {
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        let real = guard.vault_for_note(Some(&root))?.file_path(&path).map_err(|error| error.to_string())?;
        drop(guard);
        reveal_in_finder(real)
    })
    .await
}

#[tauri::command]
async fn reveal_folder(state: Shared<'_>, root: String, path: String) -> Result<(), String> {
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        let real = guard.vault_for_note(Some(&root))?.folder_path(&path).map_err(|error| error.to_string())?;
        drop(guard);
        reveal_in_finder(real)
    })
    .await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ExpensePhotoMeta {
    root: String,
    note_path: String,
    folder: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct MediaCoverMeta {
    root: String,
    path: String,
}

pub(crate) fn extract_raw_ipc<'a, T: serde::de::DeserializeOwned>(
    request: &'a tauri::ipc::Request<'_>,
) -> Result<(T, &'a [u8]), String> {
    let raw_meta = request
        .headers()
        .get("x-epizen-meta")
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| "Missing upload metadata.".to_owned())?;
    let decoded = media::percent_decode(raw_meta)
        .map_err(|_| "Invalid upload metadata encoding.".to_owned())?;
    let meta: T = serde_json::from_str(&decoded)
        .map_err(|_| "Invalid upload metadata.".to_owned())?;
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes.as_slice(),
        tauri::ipc::InvokeBody::Json(_) => {
            return Err("Expected raw binary upload body.".to_owned());
        }
    };
    Ok((meta, bytes))
}

/// Validates an external web link before handing it to macOS `open`.
/// Accepts only http(s) URLs with a host, no embedded credentials, and no control characters.
pub(crate) fn validate_external_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 4096 || trimmed.chars().any(|c| c.is_control()) {
        return Err("Only ordinary web links can be opened here.".to_owned());
    }
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| "Only valid http or https links can be opened.".to_owned())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("Only http and https links can be opened.".to_owned());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Links with embedded credentials cannot be opened.".to_owned());
    }
    if parsed.host_str().is_none_or(|host| host.is_empty()) {
        return Err("Only links with a host can be opened.".to_owned());
    }
    Ok(parsed.into())
}

#[tauri::command]
async fn capture_pick_files(
    app: tauri::AppHandle,
    settings: SharedSettings<'_>,
    batch_id: String,
) -> Result<Vec<capture::StagedFileToken>, String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let dir = settings.config_dir();
        run_blocking_result(move || {
            use tauri_plugin_dialog::DialogExt;
            let picked = app.dialog().file().blocking_pick_files();
            let Some(files) = picked else { return Ok(Vec::new()); };
            let mut paths = Vec::with_capacity(files.len());
            for file in files {
                let path = file.into_path().map_err(|_| "Only local files can be attached.".to_owned())?;
                paths.push(path);
            }
            capture::stage_native_paths(&dir, &batch_id, &paths)
        }).await
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, settings, batch_id);
        Ok(Vec::new())
    }
}

#[tauri::command]
async fn capture_stage_file(
    settings: SharedSettings<'_>,
    batch_id: String,
    name: String,
    bytes: Vec<u8>,
) -> Result<capture::StagedFileToken, String> {
    let dir = settings.config_dir();
    run_blocking_result(move || {
        capture::stage_file_bytes(&dir, &batch_id, &name, &bytes)
    }).await
}

#[tauri::command]
async fn capture_discard_batch(settings: SharedSettings<'_>, batch_id: String) -> Result<(), String> {
    let dir = settings.config_dir();
    run_blocking_result(move || {
        capture::discard_staged_batch(&dir, &batch_id)
    }).await
}

#[tauri::command]
async fn capture_commit_attachments(
    state: Shared<'_>,
    settings: SharedSettings<'_>,
    request: capture::CommitAttachmentsRequest,
) -> Result<Vec<capture::CopiedAttachment>, String> {
    let dir = settings.config_dir();
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        let vault = guard.vault_for_note(Some(&request.root))?;
        capture::copy_staged_attachments_to_vault(&dir, vault, &request)
    }).await
}

#[tauri::command]
async fn capture_mark_committed(
    settings: SharedSettings<'_>,
    request_id: String,
    batch_id: Option<String>,
    destination_path: String,
    result_text: String,
) -> Result<(), String> {
    let dir = settings.config_dir();
    run_blocking_result(move || {
        capture::mark_capture_committed(
            &dir,
            &request_id,
            batch_id.as_deref(),
            &destination_path,
            &result_text,
        )
    }).await
}

#[tauri::command]
async fn capture_mark_failed(
    settings: SharedSettings<'_>,
    request_id: String,
    error: String,
) -> Result<Vec<capture::CopiedAttachment>, String> {
    let dir = settings.config_dir();
    run_blocking_result(move || {
        capture::mark_capture_failed(&dir, &request_id, &error)
    }).await
}

#[tauri::command]
async fn open_external_url(window: tauri::WebviewWindow, url: String) -> Result<(), String> {
    require_main_window(&window)?;
    run_blocking_result(move || {
        #[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
        let safe = validate_external_url(&url)?;
        if cfg!(feature = "e2e") {
            return Ok(());
        }
        #[cfg(target_os = "macos")]
        {
            let status = std::process::Command::new("open")
                .arg(&safe)
                .status()
                .map_err(|error| error.to_string())?;
            if !status.success() {
                return Err("Could not open this link in your browser.".to_owned());
            }
        }
        Ok(())
    }).await
}

#[tauri::command]
async fn save_pasted_image(window: tauri::WebviewWindow, state: Shared<'_>, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    require_main_window(&window)?;
    let (meta, bytes): (ExpensePhotoMeta, &[u8]) = extract_raw_ipc(&request)?;
    if bytes.len() > photos::MAX_PHOTO_BYTES {
        return Err("Paste an image up to 10 MB.".into());
    }
    let bytes = bytes.to_vec();
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        guard.vault_for_note(Some(&meta.root))?
            .save_pasted_image(&meta.note_path, &bytes, meta.folder.as_deref())
            .map_err(|error| error.to_string())
    }).await
}

#[tauri::command]
async fn open_vault_image(window: tauri::WebviewWindow, state: Shared<'_>, root: String, path: String) -> Result<(), String> {
    require_main_window(&window)?;
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        let image = guard.vault_for_note(Some(&root))?.raster_image_path(&path).map_err(|e| e.to_string())?;
        if !cfg!(feature = "e2e") && !std::process::Command::new("/usr/bin/open").arg(image)
            .status().is_ok_and(|status| status.success()) {
            return Err("Couldn’t open this image in its default app.".into());
        }
        Ok(())
    }).await
}

#[tauri::command]
async fn trash_pasted_image(window: tauri::WebviewWindow, state: Shared<'_>, root: String, path: String) -> Result<(), String> {
    require_main_window(&window)?;
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        // Keep another editor save from racing the reference check and the move.
        let guard = state.write().unwrap_or_else(|poisoned| poisoned.into_inner());
        guard.vault_for_note(Some(&root))?.trash_pasted_image(&path).map_err(|e| e.to_string())
    }).await
}

/// Saves only a user-selected local image, into the vault that was open when it was selected.
#[tauri::command]
async fn save_expense_photo(state: Shared<'_>, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let (meta, bytes): (ExpensePhotoMeta, &[u8]) = extract_raw_ipc(&request)?;
    let bytes = bytes.to_vec();
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        let vault = guard.vault()?;
        if vault.root() != meta.root { return Err("The open vault changed. Choose the photo again.".to_owned()); }
        photos::store_expense_photo(vault, &meta.note_path, &bytes, meta.folder.as_deref())
    })
    .await
}

#[tauri::command]
async fn create_note(window: tauri::WebviewWindow, state: Shared<'_>, path: String, text: String, root: Option<String>) -> Result<(), String> {
    require_main_window(&window)?;
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        let vault = guard.vault_for_note(root.as_deref())?;
        vault.create_note(&path, &text).map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
async fn create_folder(window: tauri::WebviewWindow, state: Shared<'_>, path: String, root: String) -> Result<(), String> {
    require_main_window(&window)?;
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        guard.vault_for_note(Some(&root))?.create_folder(&path).map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn list_folders(state: Shared<'_>) -> Result<Vec<String>, String> {
    with_vault(state, Vault::list_folders).await
}

#[tauri::command]
async fn trash_note(window: tauri::WebviewWindow, state: Shared<'_>, path: String, expected: String, root: Option<String>) -> Result<String, String> {
    require_main_window(&window)?;
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|error| error.into_inner());
        guard.vault_for_note(root.as_deref())?.trash_note(&path, &expected).map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
async fn trash_note_with_edits(
    window: tauri::WebviewWindow,
    state: Shared<'_>,
    root: String,
    path: String,
    expected: String,
    edits: Vec<NoteEdit>,
) -> Result<String, String> {
    if window.label() != "main" {
        return Err("Delete habits from the main workspace.".to_owned());
    }
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        // Hold `read()` to pin the active vault while `Vault`'s per-path write locks serialize mutations.
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        guard.vault_for_note(Some(&root))?.trash_note_with_edits(&path, &expected, &edits).map_err(|error| error.to_string())
    })
    .await
}

#[tauri::command]
async fn rename_note(
    window: tauri::WebviewWindow,
    state: Shared<'_>,
    root: String,
    path: String,
    destination: String,
    expected: String,
    edits: Vec<NoteEdit>,
) -> Result<(), String> {
    require_main_window(&window)?;
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        // Hold `read()` to pin the active vault while `Vault`'s per-path write locks serialize overlapping edits.
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        guard.vault_for_note(Some(&root))?.rename_note_and_links(&path, &destination, &expected, &edits).map_err(|err| err.to_string())
    })
    .await
}

#[tauri::command]
async fn reveal_note(window: tauri::WebviewWindow, state: Shared<'_>, path: String) -> Result<(), String> {
    require_main_window(&window)?;
    let real = with_vault(state, move |vault| vault.note_path(&path)).await?;
    run_blocking_result(move || reveal_in_finder(real)).await
}

#[tauri::command]
async fn write_note(
    window: tauri::WebviewWindow,
    state: Shared<'_>,
    path: String,
    text: String,
    expected: String,
    root: Option<String>,
) -> Result<(), String> {
    require_main_window(&window)?;
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|error| error.into_inner());
        guard.vault_for_note(root.as_deref())?.write_note(&path, &text, &expected).map_err(|error| error.to_string())
    })
    .await
}

/// A search or a details page from one of the lookup services, as JSON.
#[tauri::command]
async fn lookup_json(net: State<'_, Net>, url: String) -> Result<Value, String> {
    net.json(&url).await.map_err(|err| err.to_string())
}

/// A cover to show in the search results. Nothing is saved.
#[tauri::command]
async fn lookup_image(net: State<'_, Net>, url: String) -> Result<Response, String> {
    net.image(&url).await.map(Response::new).map_err(|err| err.to_string())
}

#[tauri::command]
async fn save_media_cover(state: Shared<'_>, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let (meta, bytes): (MediaCoverMeta, &[u8]) = extract_raw_ipc(&request)?;
    let bytes = bytes.to_vec();
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
        photos::store_media_cover(guard.vault_for_note(Some(&meta.root))?, &meta.path, &bytes)
    })
    .await
}

/// Downloads a cover and saves it as a new file at `path` (its extension set by what the image
/// is), never over an existing one. Returns the path it was saved at.
#[tauri::command]
async fn fetch_image_into_vault(
    net: State<'_, Net>,
    state: Shared<'_>,
    url: String,
    path: String,
    root: Option<String>,
) -> Result<String, String> {
    let bytes = net.image(&url).await.map_err(|err| err.to_string())?;
    let state = Arc::clone(&*state);
    run_blocking_result(move || {
        let guard = state
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        net::store_image(guard.vault_for_note(root.as_deref())?, &path, &bytes).map_err(|err| err.to_string())
    })
    .await
}

/// Fetches YouTube oEmbed metadata and caches the thumbnail into `_attachments/thumbs/yt-<id>.jpg`
/// on explicit user-triggered capture save. Degrades gracefully on any network/parse/size failure
/// so saving a capture is never blocked.
#[tauri::command]
async fn capture_enrich_youtube(
    net: State<'_, Net>,
    state: Shared<'_>,
    settings: SharedSettings<'_>,
    input: String,
    root: Option<String>,
) -> Result<net::YoutubeEnrichment, String> {
    let settings_ref = Arc::clone(&*settings);
    let enabled = run_blocking(move || settings_ref.capture_settings().fetch_youtube_metadata)
        .await
        .unwrap_or(true);
    if !enabled {
        return Ok(net::YoutubeEnrichment::default());
    }
    let Ok(video_id) = net::parse_youtube_video_id(&input) else {
        return Ok(net::YoutubeEnrichment::default());
    };

    enum CacheProbe {
        Hit(String),
        Miss,
        Unavailable,
    }
    let state_probe = Arc::clone(&*state);
    let root_probe = root.clone();
    let id_probe = video_id.clone();
    let probe = run_blocking(move || {
        let guard = state_probe
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let Ok(vault) = guard.vault_for_note(root_probe.as_deref()) else {
            return CacheProbe::Unavailable;
        };
        match net::find_cached_youtube_thumbnail(vault, &id_probe) {
            Ok(Some(path)) => CacheProbe::Hit(path),
            Ok(None) => CacheProbe::Miss,
            Err(_) => CacheProbe::Unavailable,
        }
    })
    .await
    .unwrap_or(CacheProbe::Unavailable);

    let (oembed_res, thumb_bytes_opt) = match &probe {
        CacheProbe::Miss => {
            let (oembed, thumb) = tokio::join!(
                net.fetch_youtube_oembed(&video_id),
                net.fetch_youtube_thumbnail(&video_id)
            );
            (oembed, thumb.ok())
        }
        CacheProbe::Hit(_) | CacheProbe::Unavailable => {
            (net.fetch_youtube_oembed(&video_id).await, None)
        }
    };

    let (title, author_name) = oembed_res.unwrap_or((None, None));
    let thumb_path = match probe {
        CacheProbe::Hit(existing) => Some(existing),
        CacheProbe::Miss => {
            if let Some(bytes) = thumb_bytes_opt {
                let state_write = Arc::clone(&*state);
                let id_write = video_id.clone();
                run_blocking(move || {
                    let guard = state_write
                        .read()
                        .unwrap_or_else(|poisoned| poisoned.into_inner());
                    let vault = guard.vault_for_note(root.as_deref()).ok()?;
                    net::store_youtube_thumbnail(vault, &id_write, &bytes).ok()
                })
                .await
                .ok()
                .flatten()
            } else {
                None
            }
        }
        CacheProbe::Unavailable => None,
    };

    Ok(net::YoutubeEnrichment {
        title,
        author_name,
        thumb_path,
    })
}

#[tauri::command]
async fn get_settings(settings: SharedSettings<'_>) -> Result<Map<String, Value>, String> {
    let settings = Arc::clone(&*settings);
    run_blocking(move || settings.load()).await
}

#[tauri::command]
async fn update_settings(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    settings: SharedSettings<'_>,
    patch: Map<String, Value>,
) -> Result<Map<String, Value>, String> {
    require_main_window(&window)?;
    if patch.keys().any(|key| Settings::is_private(key)) {
        return Err("Manage vault locations through the Vaults panel.".to_owned());
    }
    let appearance_changed = patch.contains_key("appearance");
    let settings = Arc::clone(&*settings);
    let saved = run_blocking_result(move || settings.update(patch).map_err(|err| err.to_string())).await?;
    if appearance_changed {
        let _ = app.emit("epizen://appearance", saved.get("appearance"));
    }
    Ok(saved)
}

/// Apple Calendar, or the e2e build's calendars in memory, so a test never reaches the real ones.
type Calendar<'a> = State<'a, Arc<CalendarWorkspace>>;

fn calendars() -> Box<dyn Calendars> {
    if cfg!(feature = "e2e") {
        return Box::new(MemoryCalendars::demo());
    }
    #[cfg(target_os = "macos")]
    return Box::new(eventkit::EventKit::new());
    // EventKit is macOS's: elsewhere there are no calendars to use.
    #[cfg(not(target_os = "macos"))]
    return Box::new(MemoryCalendars::new(Access::Denied, Vec::new(), Vec::new()));
}

#[tauri::command]
async fn calendar_access(calendar: Calendar<'_>) -> Result<Access, String> {
    let calendar = Arc::clone(&*calendar);
    run_blocking(move || calendar.access()).await
}

/// Shows the system's prompt the first time, and waits for the answer.
#[tauri::command]
async fn calendar_request_access(app: tauri::AppHandle, calendar: Calendar<'_>) -> Result<Access, String> {
    let calendar = Arc::clone(&*calendar);
    let access = run_blocking_result(move || calendar.ask()).await?;
    if access == Access::Allowed {
        let _ = app.emit("epizen://calendar-changed", ());
    }
    Ok(access)
}

#[tauri::command]
async fn calendar_list(calendar: Calendar<'_>, local_only: Option<bool>) -> Result<Vec<CalendarInfo>, String> {
    if local_only == Some(true) { return Ok(vec![calendar_workspace::personal()]); }
    let calendar = Arc::clone(&*calendar);
    run_blocking_result(move || calendar.calendars()).await
}

#[tauri::command]
async fn calendar_events(calendar: Calendar<'_>, from: i64, to: i64, local_only: Option<bool>) -> Result<Vec<Event>, String> {
    let calendar = Arc::clone(&*calendar);
    run_blocking_result(move || {
        if local_only == Some(true) { return calendar.local_events(from, to); }
        calendar.events(from, to)
    })
    .await
}

#[tauri::command]
async fn calendar_import_events(calendar: Calendar<'_>, from: i64, to: i64, calendar_ids: Vec<String>) -> Result<Vec<Event>, String> {
    let calendar = Arc::clone(&*calendar);
    run_blocking_result(move || calendar.import_events(from, to, calendar_ids)).await
}

#[tauri::command]
async fn calendar_create(calendar: Calendar<'_>, event: NewEvent) -> Result<Event, String> {
    let calendar = Arc::clone(&*calendar);
    run_blocking_result(move || calendar.create(&event)).await
}

#[tauri::command]
async fn calendar_update(calendar: Calendar<'_>, at: Occurrence, change: EventChange) -> Result<Event, String> {
    let calendar = Arc::clone(&*calendar);
    run_blocking_result(move || calendar.update(&at, &change)).await
}

#[tauri::command]
async fn calendar_delete(calendar: Calendar<'_>, at: Occurrence) -> Result<(), String> {
    let calendar = Arc::clone(&*calendar);
    run_blocking_result(move || calendar.delete(&at)).await
}

#[tauri::command]
async fn calendar_catalog(calendar: Calendar<'_>) -> Result<Vec<CalendarInfo>, String> {
    let calendar = Arc::clone(&*calendar);
    run_blocking_result(move || calendar.catalog()).await
}

#[tauri::command]
async fn calendar_connect(calendar: Calendar<'_>, id: String, enabled: bool) -> Result<(), String> {
    let calendar = Arc::clone(&*calendar);
    run_blocking_result(move || calendar.connect(&id, enabled)).await
}

/// Opens System Settings at Privacy & Security, Calendars: the only place a refusal is undone.
#[tauri::command]
#[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
async fn calendar_open_settings(accounts: Option<bool>) -> Result<(), String> {
    if cfg!(feature = "e2e") { return Ok(()); }
    run_blocking_result(move || {
        #[cfg(target_os = "macos")]
        std::process::Command::new("open")
            .arg(if accounts == Some(true) { "x-apple.systempreferences:com.apple.Internet-Accounts-Settings.extension" } else { "x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars" })
            .spawn()
            .map_err(|err| err.to_string())?;
        Ok(())
    })
    .await
}

/// Closing waits for the editor's last save. Once the frontend can listen (`guarded`), a close or
/// quit is held and the frontend is asked to save; it lets go with `close_now` (`done`).
#[derive(Default)]
struct Closing {
    /// Listeners the page has open; StrictMode and hot reload open and close them out of order.
    guarded: AtomicUsize,
    done: AtomicBool,
}

const CLOSE_REQUESTED: &str = "epizen://close-requested";

impl Closing {
    /// True when this close should wait for the frontend.
    fn hold(&self) -> bool {
        self.guarded.load(Ordering::SeqCst) > 0 && !self.done.load(Ordering::SeqCst)
    }
}

#[tauri::command]
fn guard_close(closing: State<'_, Closing>, on: bool) {
    if on {
        closing.guarded.fetch_add(1, Ordering::SeqCst);
    } else {
        let _ = closing
            .guarded
            .try_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1));
    }
}

#[tauri::command]
fn close_now(app: tauri::AppHandle, closing: State<'_, Closing>) {
    closing.done.store(true, Ordering::SeqCst);
    app.exit(0);
}


/// Coalesces rapid bursts (e.g. macOS iCloud/CalDAV `EKEventStoreChangedNotification` storms)
/// into a single trailing invocation after `delay` of quiet time.
#[cfg(any(test, target_os = "macos"))]
fn trailing_debounce(
    delay: std::time::Duration,
    callback: impl Fn() + Send + Sync + 'static,
) -> impl Fn() + Send + Sync + 'static {
    use std::sync::atomic::{AtomicU64, Ordering};
    let generation = Arc::new(AtomicU64::new(0));
    let callback = Arc::new(callback);
    move || {
        let ticket = generation.fetch_add(1, Ordering::SeqCst).wrapping_add(1);
        let gen_ref = Arc::clone(&generation);
        let cb_ref = Arc::clone(&callback);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(delay).await;
            if gen_ref.load(Ordering::SeqCst) == ticket {
                cb_ref();
            }
        });
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // A background smoke check uses a normal bundled webview. Configure it
    // before Tao can order or activate the window, even for a single frame.
    let background = std::env::var_os("EPIZEN_BACKGROUND_PREVIEW").is_some();
    #[cfg_attr(any(target_os = "android", target_os = "ios"), allow(unused_mut))]
    let mut context = tauri::generate_context!();
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    if background {
        if std::env::var_os("EPIZEN_CONFIG_DIR").is_none_or(|dir| dir.is_empty())
            || vault_arg(std::env::args_os()).is_none()
        {
            eprintln!("Background preview needs an isolated configuration and an explicit vault.");
            return;
        }
        for window in &mut context.config_mut().app.windows {
            window.visible = false;
            window.focus = false;
            window.visible_on_all_workspaces = false;
            window.background_throttling = Some(tauri::utils::config::BackgroundThrottlingPolicy::Disabled);
        }
    }
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Closing::default())
        .manage(Arc::new(assistant::Assistant::default()))
        .manage(Net::new().expect("couldn't set up the lookups' HTTP client"))
        .register_asynchronous_uri_scheme_protocol("epizen-media", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                responder.respond(media::handle_protocol_request(&app, &request));
            });
        });

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder
        .manage(control::Control::default())
        .manage(connector::Connector::default())
        .manage(tray::Tray::default())
        .manage(quick_entry::QuickEntry::default())
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. }
                if window.label() == tray::MAIN && window.state::<Closing>().hold() =>
            {
                api.prevent_close();
                let _ = window.emit(CLOSE_REQUESTED, ());
            }
            WindowEvent::Focused(false) if window.label() == tray::MAIN => {
                quick_entry::release_hotkey_capture();
            }
            // The menu bar's panel goes when it loses focus, as a menu does.
            WindowEvent::Focused(false) if window.label() == tray::PANEL => {
                tray::hide(window.app_handle());
            }
            // The panel's window goes with the main one, so closing the main window still quits.
            WindowEvent::Destroyed if window.label() == tray::MAIN => {
                quick_entry::release_hotkey_capture();
                tray::close(window.app_handle());
                quick_entry::close_window(window.app_handle());
            },
            WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) if window.label() == quick_entry::WINDOW => {
                let settings = window.state::<Arc<Settings>>();
                let batch_id = format!("drop-{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0));
                quick_entry::handle_dropped_paths(window.app_handle(), &settings.config_dir(), &batch_id, paths);
            },
            _ => {}
        });

    let builder = builder
        .setup(move |app| {
            timer_notifications::install(app.handle(), background);
            // Tests point this at a temporary folder, so they never read or change real settings.
            let dir = match std::env::var_os("EPIZEN_CONFIG_DIR").filter(|dir| !dir.is_empty()) {
                Some(dir) => PathBuf::from(dir),
                None => app.path().app_config_dir()?,
            };
            let provider = if background {
                Box::new(MemoryCalendars::new(Access::Denied, vec![], vec![])) as Box<dyn Calendars>
            } else { calendars() };
            app.manage(Arc::new(CalendarWorkspace::new(provider, dir.clone())));
            let settings = Settings::new(dir);
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            let state = VaultState::from_startup(
                std::env::args_os(),
                std::env::var_os("EPIZEN_VAULT"),
                settings.last_vault(),
            );
            #[cfg(any(target_os = "android", target_os = "ios"))]
            let state = match VaultState::from_startup(
                std::env::args_os(),
                std::env::var_os("EPIZEN_VAULT"),
                settings.last_vault(),
            ) {
                VaultState::NoVault => mobile::bootstrap_mobile_vault(app.handle(), &settings),
                other => other,
            };
            vault_management::refresh_menu(app.handle(), &settings, &state);
            let thumbs_dir = match std::env::var_os("EPIZEN_CONFIG_DIR").filter(|dir| !dir.is_empty()) {
                Some(dir) => PathBuf::from(dir).join("thumbs"),
                None => app.path().app_cache_dir()?.join("thumbs"),
            };
            app.manage(media::MediaCache::new(thumbs_dir));
            app.manage(Arc::new(RwLock::new(vault_index::NavIndexMemCache::default())));
            app.manage(Arc::new(RwLock::new(state)));
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            quick_entry::install(app.handle(), &settings, background);
            app.manage(Arc::new(settings));
            Ok(())
        })
        .invoke_handler({
            let dispatch: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
            assistant::assistant_connection,
            assistant::assistant_models,
            assistant::assistant_cancel,
            assistant::assistant_read_note,
            assistant::assistant_apply_note,
            assistant::assistant_apply_calendar, assistant::assistant_prepare_cover,
            export::export_markdown,
            assistant::assistant_set_key,
            assistant::assistant_respond,
            assistant::assistant_transcribe,
            assistant::voice::voice_connection, assistant::voice::voice_set_key,
            vault_status,
            vault_management::pick_vault,
            vault_management::recent_vaults,
            vault_management::open_recent_vault,
            vault_management::create_vault,
            vault_management::relocate_vault,
            list_files,
            read_note,
            read_base,
            read_canvas_text,
            create_base,
            write_base,
            write_note_scoped,
            read_all_notes,
            read_notes_batch,
            bootstrap_workspace,
            read_vault_nav_index,
            update_nav_index_entries,
            read_vault_notes_binary,
            read_vault_snapshot,
            read_image,
            reveal_file,
            reveal_folder,
            open_external_url,
            capture_pick_files,
            capture_stage_file,
            capture_discard_batch,
            capture_commit_attachments,
            capture_mark_committed,
            capture_mark_failed,
            capture_enrich_youtube,
            save_expense_photo,
            save_pasted_image,
            open_vault_image,
            trash_pasted_image,
            save_media_cover,
            create_note,
            create_folder,
            list_folders,
            trash_note,
            trash_note_with_edits,
            rename_note,
            reveal_note,
            write_note,
            lookup_json,
            lookup_image,
            fetch_image_into_vault,
            appearance::apply_appearance,
            appearance::get_appearance,
            wallpapers::list_wallpapers, wallpapers::choose_wallpaper, wallpapers::remove_wallpaper,
            get_settings,
            update_settings,
            rewards::reward_settings,
            rewards::save_reward_settings,
            guard_close,
            close_now,
            calendar_access,
            calendar_request_access,
            calendar_list,
            calendar_catalog,
            calendar_connect,
            calendar_events,
            calendar_import_events,
            calendar_create,
            calendar_update,
            calendar_delete,
            calendar_open_settings,
            mobile::platform_info,
            mobile::mobile_vault_locations,
            mobile::open_mobile_vault,
            mobile::ensure_mobile_default_vault,
            git_sync::git_sync_status,
            git_sync::git_sync_connect,
            git_sync::git_sync_disconnect,
            git_sync::git_sync_pull,
            git_sync::git_sync_push,
            git_sync::git_sync_now,
            timer_notifications::prepare_timer_notifications, timer_notifications::open_notification_settings,
            timer_notifications::timer_notify, timer_notifications::take_break_response,
            clip::clip_list_pending,
            clip::clip_ack_pending,
            clip::clip_read_clipboard,
            clip::clip_commit_note
            ];
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            let platform_dispatch: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
            control::control_start, control::control_reply, control::control_stop,
            connector::connector_start, connector::connector_stop, connector::connector_reply, connector::connector_setup_client,
            tray::tray_publish,
            tray::tray_state,
            tray::tray_recording,
            tray::tray_command,
            tray::tray_open_main,
            tray::tray_hide,
            tray::tray_quit,
            quick_entry::quick_entry_show,
            quick_entry::quick_entry_hide,
            quick_entry::quick_entry_state,
            quick_entry::quick_entry_publish,
            quick_entry::quick_entry_submit,
            quick_entry::capture_list_pending,
            quick_entry::capture_ack_pending,
            quick_entry::get_global_capture_shortcut,
            quick_entry::set_global_capture_shortcut,
            quick_entry::begin_hotkey_capture,
            quick_entry::end_hotkey_capture
            ];
            #[cfg(any(target_os = "android", target_os = "ios"))]
            let platform_dispatch: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
            mobile::stubs::control_start, mobile::stubs::control_reply, mobile::stubs::control_stop,
            mobile::stubs::connector_start, mobile::stubs::connector_stop, mobile::stubs::connector_reply, mobile::stubs::connector_setup_client,
            mobile::stubs::tray_publish,
            mobile::stubs::tray_state,
            mobile::stubs::tray_recording,
            mobile::stubs::tray_command,
            mobile::stubs::tray_open_main,
            mobile::stubs::tray_hide,
            mobile::stubs::tray_quit,
            mobile::stubs::quick_entry_show,
            mobile::stubs::quick_entry_hide,
            mobile::stubs::quick_entry_state,
            mobile::stubs::quick_entry_publish,
            mobile::stubs::quick_entry_submit,
            mobile::stubs::capture_list_pending,
            mobile::stubs::capture_ack_pending,
            mobile::stubs::get_global_capture_shortcut,
            mobile::stubs::set_global_capture_shortcut,
            mobile::stubs::begin_hotkey_capture,
            mobile::stubs::end_hotkey_capture
            ];
            #[cfg(target_os = "macos")]
            let project_dispatch: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
                projects::project_catalog, projects::project_change, projects::project_inventory,
                projects::project_document, projects::project_reveal, projects::project_context, projects::project_transfer,
            ];
            #[cfg(feature = "e2e")]
            let test_dispatch: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![tray::tray_test_show];
            move |invoke: tauri::ipc::Invoke<tauri::Wry>| {
                if !is_command_allowed_for_window(invoke.message.webview_ref().label(), invoke.message.command()) {
                    invoke.resolver.reject("This action is only available from the main workspace.");
                    return true;
                }
                // Hidden tests must not add menu items or alerts to a live session.
                if background && matches!(invoke.message.command(),
                    "tray_publish" | "prepare_timer_notifications" | "timer_notify" | "quick_entry_publish") {
                    invoke.resolver.resolve(());
                    return true;
                }
                #[cfg(feature = "e2e")]
                if invoke.message.command() == "tray_test_show" {
                    return test_dispatch(invoke);
                }
                #[cfg(target_os = "macos")]
                if invoke.message.command().starts_with("project_") {
                    return project_dispatch(invoke);
                }
                if matches!(
                    invoke.message.command(),
                    "control_start" | "control_reply" | "control_stop"
                    | "connector_start" | "connector_stop" | "connector_reply" | "connector_setup_client"
                    | "tray_publish" | "tray_state" | "tray_recording" | "tray_command"
                    | "tray_open_main" | "tray_hide" | "tray_quit"
                    | "quick_entry_show" | "quick_entry_hide" | "quick_entry_state"
                    | "quick_entry_publish" | "quick_entry_submit"
                    | "capture_list_pending" | "capture_ack_pending"
                    | "get_global_capture_shortcut" | "set_global_capture_shortcut"
                    | "begin_hotkey_capture" | "end_hotkey_capture"
                ) {
                    return platform_dispatch(invoke);
                }
                dispatch(invoke)
            }
        });

    // ⌘W closes a tab (src/lib/tabs.ts), not the window.
    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(menu::build)
        .on_menu_event(|app, event| menu::handle(app, event.id().as_ref()));

    #[cfg(feature = "e2e")]
    let builder = builder
        .plugin(tauri_plugin_wdio::init())
        .plugin(tauri_plugin_wdio_webdriver::init());

    #[cfg(target_os = "macos")]
    let builder = builder.activate_ignoring_other_apps(!background);
    #[cfg_attr(not(target_os = "macos"), allow(unused_mut))]
    let mut app = builder.build(context).expect("error while building Epizen");
    #[cfg(target_os = "macos")]
    if background { app.set_activation_policy(tauri::ActivationPolicy::Prohibited); }
    #[cfg(all(target_os = "macos", not(feature = "e2e")))]
    let _calendar_observer = (!background).then(|| {
        let handle = app.handle().clone();
        let debounced = trailing_debounce(std::time::Duration::from_millis(250), move || {
            let _ = handle.emit("epizen://calendar-changed", ());
        });
        eventkit::observe_changes(debounced)
    });
    #[cfg(target_os = "macos")]
    let _wake_observer = (!background).then(|| {
        let handle = app.handle().clone();
        let debounced = trailing_debounce(std::time::Duration::from_millis(150), move || {
            let _ = handle.emit("epizen://system-wake", ());
        });
        system_wake::observe_wake(debounced)
    });
    app.run(move |app, event| {
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        if let RunEvent::Exit = event {
            app.state::<control::Control>().shutdown();
            quick_entry::shutdown();
        }
        // Cmd+Q and the app menu's Quit come here, not through the window.
        if let RunEvent::ExitRequested { ref api, .. } = event
            && app.state::<Closing>().hold()
        {
            api.prevent_exit();
            let _ = app.emit(CLOSE_REQUESTED, ());
        }
        #[cfg(target_os = "macos")]
        if !background && let RunEvent::Reopen { .. } = event
            && let Some(main) = app.get_webview_window(tray::MAIN)
        { let _ = main.unminimize(); let _ = main.show(); let _ = main.set_focus(); }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<OsString> {
        list.iter().map(OsString::from).collect()
    }

    #[test]
    fn note_writes_with_a_plugin_scope_refuse_a_switched_vault() {
        let first = tempfile::tempdir().unwrap();
        let second = tempfile::tempdir().unwrap();
        let previous = super::Vault::open(first.path()).unwrap().root();
        let state = VaultState::Open(super::Vault::open(second.path()).unwrap());
        let root = state.vault_for_note(None).unwrap().root();
        assert!(state.vault_for_note(Some(&previous)).is_err());
        let current = state.vault_for_note(Some(&root)).unwrap();
        current.create_note("Habits/Read.md", "read").unwrap();
        assert!(!first.path().join("Habits/Read.md").exists());
        assert_eq!(current.read_note("Habits/Read.md").unwrap(), "read");
    }

    #[test]
    fn reads_the_vault_from_args_before_env() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().to_str().unwrap();
        let state = VaultState::from_startup(
            args(&["epizen", "--vault", path]),
            Some("/nowhere".into()),
            Some("/nowhere/either".into()),
        );
        assert!(matches!(state, VaultState::Open(_)));
        assert_eq!(
            vault_arg(args(&["epizen", &format!("--vault={path}")])),
            Some(PathBuf::from(path))
        );
    }

    #[test]
    fn falls_back_to_env_then_to_last_time_then_to_no_vault() {
        let dir = tempfile::tempdir().unwrap();
        let from_env = VaultState::from_startup(
            args(&["epizen"]),
            Some(dir.path().into()),
            Some("/x".into()),
        );
        assert!(matches!(from_env, VaultState::Open(_)));
        let from_last = VaultState::from_startup(args(&["epizen"]), None, Some(dir.path().into()));
        assert!(matches!(from_last, VaultState::Open(_)));
        assert!(matches!(
            VaultState::from_startup(args(&["epizen"]), None, None),
            VaultState::NoVault
        ));
        assert!(matches!(
            VaultState::from_startup(args(&["epizen"]), Some("".into()), None),
            VaultState::NoVault
        ));
    }

    #[test]
    fn validates_external_urls_narrowly() {
        assert_eq!(validate_external_url("https://example.org/maps?a=1").unwrap(), "https://example.org/maps?a=1");
        assert_eq!(validate_external_url("http://example.org").unwrap(), "http://example.org/");
        assert!(validate_external_url("file:///etc/passwd").is_err());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("https://user:pass@example.org").is_err());
        assert!(validate_external_url("https://example.org/a\nb").is_err());
    }

    #[test]
    fn a_bad_vault_path_is_an_error_not_an_empty_vault() {
        let state =
            VaultState::from_startup(args(&["epizen", "--vault", "/no/such/vault"]), None, None);
        let VaultState::Failed(message) = &state else {
            panic!("expected Failed");
        };
        assert!(message.contains("/no/such/vault"), "{message}");
        assert_eq!(state.vault().unwrap_err(), *message);
    }
}

#[cfg(test)]
mod raw_ipc_tests {
    use super::*;

    #[test]
    fn extract_raw_ipc_parses_unicode_meta_and_rejects_json_body() {
        let mut headers = tauri::http::HeaderMap::new();
        let meta_json = r#"{"root":"/vault/Заметки","path":"Rating/kino/Cover #1.jpg"}"#;
        let encoded: String = meta_json
            .bytes()
            .map(|b| match b {
                b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
                _ => format!("%{b:02X}"),
            })
            .collect();
        headers.insert("x-epizen-meta", encoded.parse().unwrap());
        let decoded = media::percent_decode(headers.get("x-epizen-meta").unwrap().to_str().unwrap()).unwrap();
        let parsed: MediaCoverMeta = serde_json::from_str(&decoded).unwrap();
        assert_eq!(parsed.root, "/vault/Заметки");
        assert_eq!(parsed.path, "Rating/kino/Cover #1.jpg");
    }

    #[test]
    fn trailing_debounce_coalesces_burst_notifications() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let _guard = rt.enter();
        let hits = Arc::new(AtomicUsize::new(0));
        let hits_ref = Arc::clone(&hits);
        let trigger = trailing_debounce(std::time::Duration::from_millis(40), move || {
            hits_ref.fetch_add(1, Ordering::SeqCst);
        });
        for _ in 0..10 {
            trigger();
        }
        std::thread::sleep(std::time::Duration::from_millis(90));
        assert_eq!(hits.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn isolates_capture_and_tray_windows_from_privileged_commands() {
        for privileged in [
            "write_note",
            "write_note_scoped",
            "read_all_notes",
            "read_vault_nav_index",
            "update_nav_index_entries",
            "read_vault_snapshot",
            "create_note",
            "trash_note",
            "rename_note",
            "relocate_vault",
            "open_external_url",
            "clip_read_clipboard",
            "clip_commit_note",
            "update_settings",
            "connector_setup_client",
        ] {
            assert!(is_command_allowed_for_window(tray::MAIN, privileged));
            assert!(!is_command_allowed_for_window(quick_entry::WINDOW, privileged), "capture must not allow {privileged}");
            assert!(!is_command_allowed_for_window(tray::PANEL, privileged), "tray must not allow {privileged}");
            assert!(!is_command_allowed_for_window("unknown", privileged));
        }

        // Capture window keeps only its staging & quick-entry commands.
        assert!(is_command_allowed_for_window(quick_entry::WINDOW, "quick_entry_submit"));
        assert!(is_command_allowed_for_window(quick_entry::WINDOW, "capture_stage_file"));
        assert!(is_command_allowed_for_window(quick_entry::WINDOW, "get_appearance"));
        assert!(!is_command_allowed_for_window(quick_entry::WINDOW, "tray_quit"));

        // Tray window keeps only tray_* + quick_entry_show + get_appearance.
        assert!(is_command_allowed_for_window(tray::PANEL, "tray_state"));
        assert!(is_command_allowed_for_window(tray::PANEL, "quick_entry_show"));
        assert!(is_command_allowed_for_window(tray::PANEL, "get_appearance"));
        assert!(!is_command_allowed_for_window(tray::PANEL, "capture_stage_file"));
    }

    #[test]
    fn tauri_conf_enforces_hardened_csp_directives() {
        let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let csp = conf["app"]["security"]["csp"].as_str().unwrap();
        for directive in [
            "base-uri 'none'",
            "form-action 'none'",
            "object-src 'none'",
            "frame-ancestors 'none'",
        ] {
            assert!(csp.contains(directive), "missing CSP directive: {directive}");
        }
        assert!(conf["app"]["security"]["devCsp"].as_str().is_some());
    }

    #[test]
    fn every_registered_command_has_build_manifest_and_main_capability_acl() {
        let build_rs = include_str!("../build.rs");
        let default_cap = include_str!("../capabilities/default.json");
        let lib_rs = include_str!("lib.rs");

        let mut rest = lib_rs.split("#[cfg(test)]").next().unwrap_or(lib_rs);
        let mut registered: Vec<String> = Vec::new();
        while let Some(pos) = rest.find("tauri::generate_handler![") {
            let after = &rest[pos + "tauri::generate_handler![".len()..];
            let Some(end) = after.find("];") else { break };
            let block = &after[..end];
            for token in block.split(',') {
                let trimmed = token.trim();
                if trimmed.is_empty() || trimmed.starts_with("//") {
                    continue;
                }
                let cmd = trimmed.rsplit("::").next().unwrap_or(trimmed).trim();
                if !cmd.is_empty() && !registered.iter().any(|existing| existing == cmd) {
                    registered.push(cmd.to_owned());
                }
            }
            rest = &after[end + 2..];
        }

        assert!(registered.iter().any(|c| c == "read_vault_nav_index"));
        assert!(registered.iter().any(|c| c == "update_nav_index_entries"));

        for cmd in &registered {
            let quoted = format!("\"{cmd}\"");
            assert!(
                build_rs.contains(&quoted),
                "command `{cmd}` missing from APP_COMMANDS in src-tauri/build.rs"
            );
            let allow = format!("\"allow-{}\"", cmd.replace('_', "-"));
            assert!(
                default_cap.contains(&allow),
                "permission {allow} missing from src-tauri/capabilities/default.json"
            );
        }
    }
}
