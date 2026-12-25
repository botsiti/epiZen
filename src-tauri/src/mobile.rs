//! Mobile platform helpers, vault discovery, and desktop-command stubs.
//! Keeps desktop and mobile frontends speaking the same Tauri IPC contract.

use crate::{Settings, Shared, SharedSettings, Vault, VaultState, VaultStatus, run_blocking_result};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Manager};

pub const DEFAULT_VAULT_FOLDER: &str = "Epizen Vault";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PlatformInfo {
    pub os: &'static str,
    #[serde(rename = "isMobile")]
    pub is_mobile: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct MobileVaultLocation {
    pub id: String,
    pub label: String,
    pub path: String,
    pub kind: String,
    pub exists: bool,
    pub active: bool,
}

#[tauri::command]
pub fn platform_info() -> PlatformInfo {
    PlatformInfo {
        os: std::env::consts::OS,
        is_mobile: cfg!(any(target_os = "android", target_os = "ios")),
    }
}

/// Discovers allowed local/iCloud/container vault locations for mobile and desktop fallback UI.
pub fn discover_vault_locations(
    docs_dir: Option<&Path>,
    app_data_dir: Option<&Path>,
    icloud_dir: Option<&Path>,
    recent: &[String],
    current_root: Option<&str>,
) -> Vec<MobileVaultLocation> {
    let mut locations = Vec::new();
    let mut seen = std::collections::HashSet::new();

    let mut push_candidate = |id: &str, label: &str, path: PathBuf, kind: &str| {
        let normalized = fs::canonicalize(&path).unwrap_or(path);
        let path_str = normalized.to_string_lossy().into_owned();
        if !seen.insert(path_str.clone()) {
            return;
        }
        let exists = normalized.is_dir();
        let active = current_root.is_some_and(|root| root == path_str);
        locations.push(MobileVaultLocation {
            id: id.to_owned(),
            label: label.to_owned(),
            path: path_str,
            kind: kind.to_owned(),
            exists,
            active,
        });
    };

    if let Some(docs) = docs_dir {
        push_candidate(
            "documents",
            if cfg!(target_os = "ios") {
                "On My iPhone (Documents)"
            } else if cfg!(target_os = "android") {
                "Device Documents"
            } else {
                "Documents"
            },
            docs.join(DEFAULT_VAULT_FOLDER),
            "documents",
        );
    }

    if let Some(icloud) = icloud_dir {
        push_candidate(
            "icloud",
            "iCloud Drive",
            icloud.join(DEFAULT_VAULT_FOLDER),
            "icloud",
        );
    }

    if let Some(data) = app_data_dir {
        push_candidate(
            "app-data",
            "App Storage",
            data.join(DEFAULT_VAULT_FOLDER),
            "app_data",
        );
    }

    for (idx, root) in recent.iter().enumerate() {
        let path = PathBuf::from(root);
        let label = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("Recent Vault")
            .to_owned();
        push_candidate(&format!("recent-{idx}"), &label, path, "recent");
    }

    locations
}

/// Checks whether a requested path matches one of the discovered container or recent locations.
pub fn is_allowed_mobile_vault_path(candidate: &Path, locations: &[MobileVaultLocation]) -> bool {
    let normalized = fs::canonicalize(candidate)
        .unwrap_or_else(|_| candidate.to_path_buf())
        .to_string_lossy()
        .into_owned();
    locations.iter().any(|loc| loc.path == normalized)
}

/// Seeds a minimal starter vault only when the directory is completely empty.
/// Uses `create_new(true)` so seeding can never overwrite an existing file even under races.
pub fn seed_starter_vault(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|err| format!("Couldn’t prepare vault folder: {err}"))?;
    if dir_has_any_entry_recursive(dir)? {
        return Ok(());
    }

    let today = today_iso_date();
    let year = &today[0..4];
    let month = &today[0..7];
    let habits_dir = dir.join("Habits");
    fs::create_dir_all(&habits_dir).map_err(|err| err.to_string())?;

    let welcome = format!(
        "---\ntitle: Welcome to Epizen\n---\n\n# Welcome to Epizen Mobile\n\nPlain Markdown notes, daily planning, habits, and Git sync in one calm workspace.\n\n- Open [[{today}]] for today’s daily note\n- Connect a GitHub repository or choose an iCloud Drive / local folder in Vault Sync\n"
    );
    write_starter_file(&dir.join("Welcome.md"), &welcome)?;

    let daily = format!(
        "---\ndate: {today}\nperiod: {month}\nyear: {year}\nsummary: Calm planning on mobile\n---\n\n# {today}\n\n## Focus\n\n- [ ] Review priorities for today\n- [ ] Capture one quick note\n- [x] Set up Epizen Mobile\n\n## Notes\n\nReady for calm daily planning and writing.\n"
    );
    write_starter_file(&dir.join(format!("{today}.md")), &daily)?;

    let habit = "---\ntype: habit\nfrequency: daily\n---\n\n# Daily Reading\n\nRead 20 pages each day.\n";
    write_starter_file(&habits_dir.join("Daily Reading.md"), habit)?;
    Ok(())
}

fn dir_has_any_entry_recursive(dir: &Path) -> Result<bool, String> {
    let mut stack = vec![dir.to_path_buf()];
    while let Some(current) = stack.pop() {
        for entry in
            fs::read_dir(&current).map_err(|err| format!("Couldn’t inspect vault folder: {err}"))?
        {
            let entry = entry.map_err(|err| format!("Couldn’t inspect vault folder: {err}"))?;
            let path = entry.path();
            if path.is_dir() || path.is_file() || path.is_symlink() {
                return Ok(true);
            }
            stack.push(path);
        }
    }
    Ok(false)
}

fn write_starter_file(path: &Path, content: &str) -> Result<(), String> {
    use std::io::Write;
    match fs::OpenOptions::new().write(true).create_new(true).open(path) {
        Ok(mut file) => file
            .write_all(content.as_bytes())
            .map_err(|err| err.to_string()),
        Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => Ok(()),
        Err(err) => Err(err.to_string()),
    }
}

fn today_iso_date() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    #[cfg(unix)]
    {
        let mut tm: libc::tm = unsafe { std::mem::zeroed() };
        let t = secs as libc::time_t;
        // SAFETY: `t` and `tm` are valid stack values and `localtime_r` is thread-safe.
        if !unsafe { libc::localtime_r(&t, &mut tm) }.is_null() {
            return format!(
                "{:04}-{:02}-{:02}",
                tm.tm_year + 1900,
                tm.tm_mon + 1,
                tm.tm_mday
            );
        }
    }
    let days = secs.div_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    format!("{year:04}-{month:02}-{day:02}")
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

fn icloud_drive_dir() -> Option<PathBuf> {
    #[cfg(any(target_os = "ios", target_os = "macos"))]
    {
        if let Ok(home) = std::env::var("HOME") {
            let candidate = PathBuf::from(home)
                .join("Library")
                .join("Mobile Documents")
                .join("com~apple~CloudDocs");
            if candidate.is_dir() {
                return Some(candidate);
            }
        }
    }
    None
}

fn resolve_locations(app: &AppHandle, settings: &Settings, current_root: Option<&str>) -> Vec<MobileVaultLocation> {
    let docs = app.path().document_dir().ok();
    let app_data = app.path().app_data_dir().ok();
    let icloud = icloud_drive_dir();
    let recent = settings.recent_vaults();
    discover_vault_locations(
        docs.as_deref(),
        app_data.as_deref(),
        icloud.as_deref(),
        &recent,
        current_root,
    )
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn bootstrap_mobile_vault(app: &AppHandle, settings: &Settings) -> VaultState {
    let base = app
        .path()
        .document_dir()
        .ok()
        .or_else(|| app.path().app_data_dir().ok());
    let Some(base) = base else {
        return VaultState::NoVault;
    };
    let folder = base.join(DEFAULT_VAULT_FOLDER);
    if let Err(err) = seed_starter_vault(&folder) {
        return VaultState::Failed(err);
    }
    match Vault::open(&folder) {
        Ok(vault) => {
            let _ = settings.set_last_vault(Path::new(&vault.root()));
            VaultState::Open(vault)
        }
        Err(err) => VaultState::Failed(format!("Couldn’t open default mobile vault: {err}")),
    }
}

#[tauri::command]
pub async fn mobile_vault_locations(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: Shared<'_>,
    settings: SharedSettings<'_>,
) -> Result<Vec<MobileVaultLocation>, String> {
    if window.label() != "main" {
        return Err("Vault locations are only accessible from the main workspace.".into());
    }
    let state = Arc::clone(&*state);
    let settings = Arc::clone(&*settings);
    run_blocking_result(move || {
        let guard = state.read().unwrap_or_else(|e| e.into_inner());
        let current = guard.vault().ok().map(Vault::root);
        Ok(resolve_locations(&app, &settings, current.as_deref()))
    })
    .await
}

#[tauri::command]
pub async fn open_mobile_vault(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: Shared<'_>,
    settings: SharedSettings<'_>,
    path: String,
) -> Result<VaultStatus, String> {
    if window.label() != "main" {
        return Err("Switch vaults from the main workspace.".into());
    }
    let state = Arc::clone(&*state);
    let settings = Arc::clone(&*settings);
    run_blocking_result(move || {
        let mut guard = state.write().unwrap_or_else(|e| e.into_inner());
        let current = guard.vault().ok().map(Vault::root);
        let locations = resolve_locations(&app, &settings, current.as_deref());
        let candidate = PathBuf::from(&path);
        if !is_allowed_mobile_vault_path(&candidate, &locations) {
            return Err("Choose a discovered local, iCloud Drive, or recent vault folder.".into());
        }
        if !candidate.exists() {
            seed_starter_vault(&candidate)?;
        }
        let vault = Vault::open(&candidate).map_err(|err| format!("Couldn’t open the vault: {err}"))?;
        settings
            .set_last_vault(Path::new(&vault.root()))
            .map_err(|err| format!("Couldn’t remember the vault: {err}"))?;
        *guard = VaultState::Open(vault);
        Ok(VaultStatus::from(&*guard))
    })
    .await
}

#[tauri::command]
pub async fn ensure_mobile_default_vault(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: Shared<'_>,
    settings: SharedSettings<'_>,
) -> Result<VaultStatus, String> {
    if window.label() != "main" {
        return Err("Open the default vault from the main workspace.".into());
    }
    let state = Arc::clone(&*state);
    let settings = Arc::clone(&*settings);
    run_blocking_result(move || {
        let mut guard = state.write().unwrap_or_else(|e| e.into_inner());
        if guard.vault().is_ok() {
            return Ok(VaultStatus::from(&*guard));
        }
        let base = app
            .path()
            .document_dir()
            .ok()
            .or_else(|| app.path().app_data_dir().ok())
            .ok_or("No writable mobile documents directory is available.")?;
        let folder = base.join(DEFAULT_VAULT_FOLDER);
        seed_starter_vault(&folder)?;
        let vault = Vault::open(&folder).map_err(|err| format!("Couldn’t open default vault: {err}"))?;
        settings
            .set_last_vault(Path::new(&vault.root()))
            .map_err(|err| format!("Couldn’t remember the vault: {err}"))?;
        *guard = VaultState::Open(vault);
        Ok(VaultStatus::from(&*guard))
    })
    .await
}

/// Mobile-safe command stubs for desktop-only features (tray, global quick entry, local sockets).
#[cfg(any(target_os = "android", target_os = "ios"))]
pub mod stubs {
    use serde_json::{Value, json};
    use tauri::ipc::Response;

    #[tauri::command]
    pub fn tray_publish(_status: Value) -> Result<(), String> {
        Ok(())
    }

    #[tauri::command]
    pub fn tray_state() -> Value {
        json!({ "visible": false })
    }

    #[tauri::command]
    pub async fn tray_recording(_sound: String) -> Result<Response, String> {
        Err("Ambient tray audio is desktop-only.".into())
    }

    #[tauri::command]
    pub fn tray_command(_command: Value) -> Result<(), String> {
        Ok(())
    }

    #[tauri::command]
    pub async fn tray_open_main(_destination: Option<Value>, _scope: Option<String>) -> Result<(), String> {
        Ok(())
    }

    #[tauri::command]
    pub fn tray_hide() {}

    #[tauri::command]
    pub fn tray_quit() {}

    #[tauri::command]
    pub fn quick_entry_show() -> Result<(), String> {
        Ok(())
    }

    #[tauri::command]
    pub fn quick_entry_hide(_restore_previous: Option<bool>) {}

    #[tauri::command]
    pub fn quick_entry_state() -> Value {
        json!({})
    }

    #[tauri::command]
    pub fn quick_entry_publish(_state: Value) {}

    #[tauri::command]
    pub fn quick_entry_submit(_payload: Value) -> Result<(), String> {
        Ok(())
    }

    #[tauri::command]
    pub fn capture_list_pending() -> Result<Vec<Value>, String> {
        Ok(Vec::new())
    }

    #[tauri::command]
    pub fn capture_ack_pending(_batch_id: String) -> Result<(), String> {
        Ok(())
    }

    #[tauri::command]
    pub fn get_global_capture_shortcut() -> String {
        String::new()
    }

    #[tauri::command]
    pub fn set_global_capture_shortcut(_shortcut: String) -> Result<String, String> {
        Ok(String::new())
    }

    #[tauri::command]
    pub fn begin_hotkey_capture(_lease_ms: Option<u64>) -> Result<u64, String> {
        Ok(0)
    }

    #[tauri::command]
    pub fn end_hotkey_capture(_session_id: Option<u64>) -> Result<(), String> {
        Ok(())
    }

    #[tauri::command]
    pub async fn control_start(_root: String, _scope: String) -> Result<(), String> {
        Ok(())
    }

    #[tauri::command]
    pub fn control_stop(_scope: String) -> Result<(), String> {
        Ok(())
    }

    #[tauri::command]
    pub fn control_reply(_scope: String, _serial: u64, _result: Value) -> Result<(), String> {
        Ok(())
    }

    #[tauri::command]
    pub async fn connector_start(_root: String, _scope: String) -> Result<(), String> {
        Ok(())
    }

    #[tauri::command]
    pub fn connector_stop(_scope: String) -> Result<(), String> {
        Ok(())
    }

    #[tauri::command]
    pub fn connector_reply(_scope: String, _serial: u64, _result: Value) -> Result<(), String> {
        Ok(())
    }

    #[tauri::command]
    pub async fn connector_setup_client(_request: Value) -> Result<Value, String> {
        Err("Local agent setup is only available on macOS.".to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovers_documents_icloud_app_data_and_deduplicates_recent() {
        let tmp = tempfile::tempdir().unwrap();
        let docs = tmp.path().join("Documents");
        let icloud = tmp.path().join("iCloud");
        let app_data = tmp.path().join("AppData");
        fs::create_dir_all(docs.join(DEFAULT_VAULT_FOLDER)).unwrap();
        fs::create_dir_all(&icloud).unwrap();
        fs::create_dir_all(&app_data).unwrap();

        let docs_vault = fs::canonicalize(docs.join(DEFAULT_VAULT_FOLDER)).unwrap();
        let docs_vault_str = docs_vault.to_string_lossy().into_owned();
        let extra = tmp.path().join("CustomVault");
        fs::create_dir_all(&extra).unwrap();
        let extra_str = fs::canonicalize(&extra).unwrap().to_string_lossy().into_owned();

        let found = discover_vault_locations(
            Some(&docs),
            Some(&app_data),
            Some(&icloud),
            &[docs_vault_str.clone(), extra_str.clone()],
            Some(&docs_vault_str),
        );
        assert_eq!(found.len(), 4);
        assert_eq!(found[0].kind, "documents");
        assert!(found[0].exists);
        assert!(found[0].active);
        assert_eq!(found[1].kind, "icloud");
        assert!(!found[1].exists);
        assert_eq!(found[2].kind, "app_data");
        assert_eq!(found[3].kind, "recent");
        assert_eq!(found[3].path, extra_str);
        assert!(is_allowed_mobile_vault_path(&docs_vault, &found));
        assert!(!is_allowed_mobile_vault_path(Path::new("/etc"), &found));
    }

    #[test]
    fn seeds_starter_vault_only_once_without_overwriting_existing_notes() {
        let tmp = tempfile::tempdir().unwrap();
        let vault_dir = tmp.path().join("MyVault");
        seed_starter_vault(&vault_dir).unwrap();
        assert!(vault_dir.join("Welcome.md").is_file());
        assert!(vault_dir.join("Habits/Daily Reading.md").is_file());

        fs::write(vault_dir.join("Welcome.md"), "Custom user text").unwrap();
        seed_starter_vault(&vault_dir).unwrap();
        assert_eq!(
            fs::read_to_string(vault_dir.join("Welcome.md")).unwrap(),
            "Custom user text"
        );
    }

    #[test]
    fn seed_starter_vault_skips_nested_existing_habit_without_overwriting_or_creating_files() {
        let tmp = tempfile::tempdir().unwrap();
        let vault_dir = tmp.path().join("SubfolderOnlyVault");
        let habits_dir = vault_dir.join("Habits");
        fs::create_dir_all(&habits_dir).unwrap();
        let custom_habit = "---\ntype: habit\nhabit_id: reading-42\n---\n\n# Custom Reading Log\n";
        fs::write(habits_dir.join("Daily Reading.md"), custom_habit).unwrap();

        seed_starter_vault(&vault_dir).unwrap();

        assert_eq!(
            fs::read_to_string(habits_dir.join("Daily Reading.md")).unwrap(),
            custom_habit
        );
        assert!(!vault_dir.join("Welcome.md").exists());
        let top_entries: Vec<_> = fs::read_dir(&vault_dir)
            .unwrap()
            .filter_map(Result::ok)
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(top_entries, vec!["Habits".to_owned()]);
    }
}
