//! Epizen's backend. The frontend reaches the vault only through the commands below.
//! `create_note`, `write_note` and `trash_note` use `vault.rs`; `fetch_image_into_vault`,
//! which saves a cover through `Vault::create_file`. The lookups (`lookup_json`, `lookup_image`
//! and assistant requests use the network boundary in `net.rs`. The `calendar_*` commands reach
//! the local calendar and selected EventKit calendars.

mod assistant;
mod export;
mod assistant_writes;
mod calendar;
mod calendar_workspace;
use calendar_workspace::CalendarWorkspace;
#[cfg(target_os = "macos")]
mod eventkit;
#[cfg(target_os = "macos")]
mod menu;
mod net;
mod photos;
mod pet;
mod prompt;
mod companion_display;
mod appearance;
mod wallpapers;
mod rewards;
mod settings;
mod tray;
mod timer_notifications;
mod connector;
mod vault;
mod vault_management;

use std::ffi::OsString;
use std::path::PathBuf;
use std::sync::RwLock;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

use serde::Serialize;
use serde_json::{Map, Value};
use tauri::ipc::Response;
use tauri::{Emitter, Manager, RunEvent, State, WindowEvent};

pub use calendar::{Access, CalendarInfo, Calendars, Event, EventChange, MemoryCalendars, NewEvent, Occurrence};
pub use net::{Net, NetError, store_image};
pub use settings::Settings;
pub use vault::{FileKind, NoteEdit, NoteText, Vault, VaultError, VaultFile};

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

type Shared<'a> = State<'a, RwLock<VaultState>>;

/// Runs `f` on the open vault. A poisoned lock still holds a whole `VaultState`.
fn with_vault<T>(
    state: Shared<'_>,
    f: impl FnOnce(&Vault) -> Result<T, VaultError>,
) -> Result<T, String> {
    let guard = state
        .read()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    f(guard.vault()?).map_err(|err| err.to_string())
}

#[tauri::command]
fn vault_status(state: Shared<'_>) -> VaultStatus {
    VaultStatus::from(
        &*state
            .read()
            .unwrap_or_else(|poisoned| poisoned.into_inner()),
    )
}

#[tauri::command]
async fn list_files(state: Shared<'_>) -> Result<Vec<VaultFile>, String> {
    with_vault(state, Vault::list_files)
}

#[tauri::command]
async fn read_note(state: Shared<'_>, path: String, root: Option<String>) -> Result<String, String> {
    let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
    guard.vault_for_note(root.as_deref())?.read_note(&path).map_err(|error| error.to_string())
}

#[tauri::command]
async fn read_base(state: Shared<'_>, root: String, path: String) -> Result<String, String> {
    let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
    let vault = guard.vault()?;
    if vault.root() != root { return Err("The open vault changed. Reopen this base.".to_owned()); }
    vault.read_base(&path).map_err(|error| error.to_string())
}

#[tauri::command]
async fn read_canvas_text(state: Shared<'_>, root: String, path: String) -> Result<String, String> {
    let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
    guard.vault_for_note(Some(&root))?.read_canvas_text(&path).map_err(|error| error.to_string())
}

#[tauri::command]
async fn create_base(state: Shared<'_>, root: String, path: String, text: String) -> Result<(), String> {
    let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
    let vault = guard.vault()?;
    if vault.root() != root { return Err("The open vault changed. Create the base in the current vault.".to_owned()); }
    vault.create_base(&path, &text).map_err(|error| error.to_string())
}

#[tauri::command]
async fn write_base(state: Shared<'_>, root: String, path: String, text: String, expected: String) -> Result<(), String> {
    let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
    let vault = guard.vault()?;
    if vault.root() != root { return Err("The open vault changed. Your base draft has not been saved.".to_owned()); }
    vault.write_base(&path, &text, &expected).map_err(|error| error.to_string())
}

#[tauri::command]
async fn write_note_scoped(state: Shared<'_>, root: String, path: String, text: String, expected: String) -> Result<(), String> {
    let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
    let vault = guard.vault_for_note(Some(&root))?;
    vault.write_note(&path, &text, &expected).map_err(|error| error.to_string())
}

#[tauri::command]
async fn read_vault_snapshot(state: Shared<'_>, root: String) -> Result<vault::VaultSnapshot, String> {
    let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
    guard.vault_for_note(Some(&root))?.snapshot().map_err(|error| error.to_string())
}

#[tauri::command]
async fn read_all_notes(state: Shared<'_>) -> Result<Vec<NoteText>, String> {
    with_vault(state, Vault::read_all_notes)
}

#[tauri::command]
async fn read_image(state: Shared<'_>, path: String) -> Result<Response, String> {
    with_vault(state, |vault| vault.read_image(&path)).map(Response::new)
}

#[tauri::command]
async fn reveal_file(state: Shared<'_>, root: String, path: String) -> Result<(), String> {
    let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
    let vault = guard.vault()?;
    if vault.root() != root { return Err("The open vault changed.".to_owned()); }
    let real = vault.file_path(&path).map_err(|error| error.to_string())?;
    let status = std::process::Command::new("open").arg("-R").arg(real).status().map_err(|error| error.to_string())?;
    if status.success() { Ok(()) } else { Err("Finder could not reveal this file.".to_owned()) }
}

/// Saves only a user-selected local image, into the vault that was open when it was selected.
#[tauri::command]
async fn save_expense_photo(state: Shared<'_>, root: String, note_path: String, bytes: Vec<u8>, folder: Option<String>) -> Result<String, String> {
    let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
    let vault = guard.vault()?;
    if vault.root() != root { return Err("The open vault changed. Choose the photo again.".to_owned()); }
    photos::store_expense_photo(vault, &note_path, &bytes, folder.as_deref())
}

#[tauri::command]
async fn create_note(state: Shared<'_>, path: String, text: String, root: Option<String>) -> Result<(), String> {
    let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
    let vault = guard.vault_for_note(root.as_deref())?;
    vault.create_note(&path, &text).map_err(|error| error.to_string())
}

#[tauri::command]
async fn create_folder(state: Shared<'_>, path: String, root: String) -> Result<(), String> {
    let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
    guard.vault_for_note(Some(&root))?.create_folder(&path).map_err(|err| err.to_string())
}

#[tauri::command]
async fn list_folders(state: Shared<'_>) -> Result<Vec<String>, String> {
    with_vault(state, Vault::list_folders)
}

#[tauri::command]
async fn trash_note(state: Shared<'_>, path: String, expected: String, root: Option<String>) -> Result<String, String> {
    let guard = state.read().unwrap_or_else(|error| error.into_inner());
    guard.vault_for_note(root.as_deref())?.trash_note(&path, &expected).map_err(|error| error.to_string())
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
    if window.label() != tray::MAIN {
        return Err("Delete habits from the main workspace.".to_owned());
    }
    let guard = state.write().unwrap_or_else(|poisoned| poisoned.into_inner());
    guard.vault_for_note(Some(&root))?.trash_note_with_edits(&path, &expected, &edits).map_err(|error| error.to_string())
}

#[tauri::command]
async fn rename_note(
    state: Shared<'_>,
    root: String,
    path: String,
    destination: String,
    expected: String,
    edits: Vec<NoteEdit>,
) -> Result<(), String> {
    // Keep other Epizen commands out until the rename and its link updates settle.
    let guard = state.write().unwrap_or_else(|poisoned| poisoned.into_inner());
    guard.vault_for_note(Some(&root))?.rename_note_and_links(&path, &destination, &expected, &edits).map_err(|err| err.to_string())
}

#[tauri::command]
async fn reveal_note(state: Shared<'_>, path: String) -> Result<(), String> {
    let real = with_vault(state, |vault| vault.note_path(&path))?;
    let status = std::process::Command::new("open")
        .arg("-R")
        .arg(real)
        .status()
        .map_err(|err| err.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err("Finder couldn't reveal the note.".to_owned())
    }
}

#[tauri::command]
async fn write_note(
    state: Shared<'_>,
    path: String,
    text: String,
    expected: String,
    root: Option<String>,
) -> Result<(), String> {
    let guard = state.read().unwrap_or_else(|error| error.into_inner());
    guard.vault_for_note(root.as_deref())?.write_note(&path, &text, &expected).map_err(|error| error.to_string())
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
async fn save_media_cover(state: Shared<'_>, root: String, path: String, bytes: Vec<u8>) -> Result<String, String> {
    let guard = state.read().unwrap_or_else(|poisoned| poisoned.into_inner());
    photos::store_media_cover(guard.vault_for_note(Some(&root))?, &path, &bytes)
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
    let guard = state
        .read()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    net::store_image(guard.vault_for_note(root.as_deref())?, &path, &bytes).map_err(|err| err.to_string())
}

#[tauri::command]
fn get_settings(settings: State<'_, Settings>) -> Map<String, Value> {
    settings.load()
}

#[tauri::command]
async fn update_settings(
    app: tauri::AppHandle,
    settings: State<'_, Settings>,
    patch: Map<String, Value>,
) -> Result<Map<String, Value>, String> {
    if patch.keys().any(|key| Settings::is_private(key)) {
        return Err("Manage vault locations through the Vaults panel.".to_owned());
    }
    let appearance_changed = patch.contains_key("appearance");
    let saved = settings.update(patch).map_err(|err| err.to_string())?;
    if appearance_changed {
        let _ = app.emit("epizen://appearance", saved.get("appearance"));
    }
    Ok(saved)
}

/// Apple Calendar, or the e2e build's calendars in memory, so a test never reaches the real ones.
type Calendar<'a> = State<'a, CalendarWorkspace>;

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
    Ok(calendar.access())
}

/// Shows the system's prompt the first time, and waits for the answer.
#[tauri::command]
async fn calendar_request_access(calendar: Calendar<'_>) -> Result<Access, String> {
    calendar.ask()
}

#[tauri::command]
async fn calendar_list(calendar: Calendar<'_>, local_only: Option<bool>) -> Result<Vec<CalendarInfo>, String> {
    if local_only == Some(true) { return Ok(vec![calendar_workspace::personal()]); }
    calendar.calendars()
}

#[tauri::command]
async fn calendar_events(calendar: Calendar<'_>, from: i64, to: i64, local_only: Option<bool>) -> Result<Vec<Event>, String> {
    if local_only == Some(true) { return calendar.local_events(from, to); }
    calendar.events(from, to)
}

#[tauri::command]
async fn calendar_import_events(calendar: Calendar<'_>, from: i64, to: i64, calendar_ids: Vec<String>) -> Result<Vec<Event>, String> {
    calendar.import_events(from, to, calendar_ids)
}

#[tauri::command]
async fn calendar_create(calendar: Calendar<'_>, event: NewEvent) -> Result<Event, String> {
    calendar.create(&event)
}

#[tauri::command]
async fn calendar_update(calendar: Calendar<'_>, at: Occurrence, change: EventChange) -> Result<Event, String> {
    calendar.update(&at, &change)
}

#[tauri::command]
async fn calendar_delete(calendar: Calendar<'_>, at: Occurrence) -> Result<(), String> {
    calendar.delete(&at)
}

#[tauri::command]
async fn calendar_catalog(calendar: Calendar<'_>) -> Result<Vec<CalendarInfo>, String> { calendar.catalog() }

#[tauri::command]
async fn calendar_connect(calendar: Calendar<'_>, id: String, enabled: bool) -> Result<(), String> { calendar.connect(&id, enabled) }

/// Opens System Settings at Privacy & Security, Calendars: the only place a refusal is undone.
#[tauri::command]
fn calendar_open_settings(accounts: Option<bool>) -> Result<(), String> {
    if cfg!(feature = "e2e") { return Ok(()); }
    #[cfg(target_os = "macos")]
    std::process::Command::new("open")
        .arg(if accounts == Some(true) { "x-apple.systempreferences:com.apple.Internet-Accounts-Settings.extension" } else { "x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars" })
        .spawn()
        .map_err(|err| err.to_string())?;
    Ok(())
}

/// Closing waits for the editor's last save. Once the frontend can listen (`guarded`), a close or
/// quit is held and the frontend is asked to save; it lets go with `close_now` (`done`).
#[derive(Default)]
struct Closing {
    /// Listeners the page has open; StrictMode and hot reload open and close them out of order.
    guarded: AtomicUsize,
    done: AtomicBool,
    quit_requested: AtomicBool,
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
    if (app.state::<pet::Pet>().enabled() || app.state::<prompt::Prompt>().enabled()) && !closing.quit_requested.load(Ordering::SeqCst) {
        if let Some(main) = app.get_webview_window(tray::MAIN) { let _ = main.hide(); }
        let _ = app.emit_to(tray::MAIN, "epizen://main-hidden", ());
        return;
    }
    pet::remember_position(&app);
    closing.done.store(true, Ordering::SeqCst);
    app.exit(0);
}

pub fn run() {
    // A background smoke check uses a normal bundled webview. Configure it
    // before Tao can order or activate the window, even for a single frame.
    let background = std::env::var_os("EPIZEN_BACKGROUND_PREVIEW").is_some();
    let mut context = tauri::generate_context!();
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
        .manage(connector::Connector::default())
        .manage(Closing::default())
        .manage(assistant::Assistant::default())
        .manage(pet::Pet::default())
        .manage(prompt::Prompt::default())

        .manage(Net::new().expect("couldn't set up the lookups' HTTP client"))
        .manage(tray::Tray::default())
        .on_window_event(|window, event| match event {
            WindowEvent::CloseRequested { api, .. }
                if window.label() == tray::MAIN && window.state::<Closing>().hold() =>
            {
                api.prevent_close();
                window.state::<Closing>().quit_requested.store(false, Ordering::SeqCst);
                let _ = window.emit(CLOSE_REQUESTED, ());
            }
            // The menu bar's panel goes when it loses focus, as a menu does.
            WindowEvent::Focused(false) if window.label() == tray::PANEL => {
                tray::hide(window.app_handle());
            }
            // The panel's window goes with the main one, so closing the main window still quits.
            WindowEvent::CloseRequested { api, .. } if window.label() == tray::MAIN && (window.state::<pet::Pet>().enabled() || window.state::<prompt::Prompt>().enabled()) => {
                api.prevent_close(); let _ = window.hide(); let _ = window.emit("epizen://main-hidden", ());
            }
            WindowEvent::Destroyed if window.label() == tray::MAIN => { pet::close(window.app_handle()); prompt::close(window.app_handle()); tray::close(window.app_handle()); },
            _ => {}
        })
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
            app.manage(CalendarWorkspace::new(provider, dir.clone()));
            let settings = Settings::new(dir);
            let state = VaultState::from_startup(
                std::env::args_os(),
                std::env::var_os("EPIZEN_VAULT"),
                settings.last_vault(),
            );
            vault_management::refresh_menu(app.handle(), &settings, &state);
            app.manage(RwLock::new(state));
            app.manage(settings);
            if !background { prompt::install(app.handle())?; }
            Ok(())
        })
        .invoke_handler({
            let dispatch: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![
            pet::pet_enable, pet::pet_publish, pet::pet_state, pet::pet_position, pet::pet_move, pet::drag::pet_drag,
            pet::pet_open_main, pet::pet_hide, pet::pet_motion,
            prompt::prompt_enable, prompt::prompt_publish, prompt::prompt_state, prompt::prompt_save,
            prompt::prompt_submit, prompt::prompt_finish, prompt::prompt_consumed, prompt::prompt_flush, prompt::prompt_flushed, prompt::prompt_open, prompt::prompt_hide, prompt::prompt_resize, prompt::prompt_open_main,
            assistant::assistant_has_message,
            assistant::assistant_connection,
            assistant::assistant_cancel,
            assistant::assistant_open_url,
            assistant::assistant_read_note,
            assistant::assistant_apply_note,
            assistant::assistant_abandon_action,
            assistant::assistant_apply_calendar, assistant::assistant_show_workspace, assistant::assistant_prepare_cover,
            assistant::assistant_list_chats,
            assistant::assistant_search_chats,
            export::export_markdown,
            assistant::assistant_load_chat,
            assistant::assistant_save_chat,
            assistant::assistant_set_key,
            assistant::assistant_respond,
            assistant::assistant_transcribe,
            assistant::voice::voice_connection, assistant::voice::voice_set_key,
            assistant::assistant_speak,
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
            read_vault_snapshot,
            read_image,
            reveal_file,
            save_expense_photo,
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
            connector::connector_start, connector::connector_stop, connector::connector_reply,
            timer_notifications::prepare_timer_notifications, timer_notifications::open_notification_settings,
            timer_notifications::timer_notify, timer_notifications::take_break_response,
            tray::tray_publish,
            tray::tray_state,
            tray::tray_recording,
            tray::tray_command,
            tray::tray_open_main,
            tray::tray_hide,
            tray::tray_quit
            ];
            #[cfg(feature = "e2e")]
            let test_dispatch: fn(tauri::ipc::Invoke<tauri::Wry>) -> bool = tauri::generate_handler![tray::tray_test_show];
            move |invoke: tauri::ipc::Invoke<tauri::Wry>| {
                // Background checks must not add menu items, global shortcuts,
                // companion windows or desktop alerts to a live session.
                if background && matches!(invoke.message.command(),
                    "tray_publish" | "pet_enable" | "prompt_enable" | "prepare_timer_notifications" | "timer_notify") {
                    invoke.resolver.resolve(());
                    return true;
                }
                #[cfg(feature = "e2e")]
                if invoke.message.command() == "tray_test_show" {
                    return test_dispatch(invoke);
                }
                if !prompt::command_allowed(invoke.message.webview_ref().label(), invoke.message.command()) {
                    invoke.resolver.reject("This companion window cannot access workspace commands.");
                    true
                } else { dispatch(invoke) }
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
    let mut app = builder.build(context).expect("error while building Epizen");
    #[cfg(target_os = "macos")]
    if background { app.set_activation_policy(tauri::ActivationPolicy::Prohibited); }
    #[cfg(all(target_os = "macos", not(feature = "e2e")))]
    let _calendar_observer = (!background).then(|| {
        let handle = app.handle().clone();
        eventkit::observe_changes(move || { let _ = handle.emit("epizen://calendar-changed", ()); })
    });
    app.run(move |app, event| {
        // Cmd+Q and the app menu's Quit come here, not through the window.
        if let RunEvent::ExitRequested { ref api, .. } = event
            && app.state::<Closing>().hold()
        {
            app.state::<Closing>().quit_requested.store(true, Ordering::SeqCst);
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
