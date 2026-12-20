//! The main workspace can open user-picked folders and manage its own recent vaults.
use crate::{Settings, Shared, SharedSettings, Vault, VaultState, VaultStatus, run_blocking, run_blocking_result};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use tauri::{AppHandle, Manager};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri_plugin_dialog::DialogExt;

#[derive(Serialize)]
pub(crate) struct RecentVault {
    pub(crate) root: String,
    pub(crate) name: String,
}

#[tauri::command]
pub(crate) async fn recent_vaults(state: Shared<'_>, settings: SharedSettings<'_>) -> Result<Vec<RecentVault>, String> {
    let state = Arc::clone(&*state);
    let settings = Arc::clone(&*settings);
    run_blocking(move || {
        let guard = state.read().unwrap_or_else(|error| error.into_inner());
        recent_entries(&settings, guard.vault().ok())
    })
    .await
}

pub(crate) fn recent_entries(settings: &Settings, current: Option<&Vault>) -> Vec<RecentVault> {
    let mut roots = settings.recent_vaults();
    if let Some(vault) = current {
        let root = vault.root();
        roots.retain(|saved| *saved != root);
        roots.insert(0, root);
    }
    roots.into_iter().map(|root| {
        let name = Path::new(&root).file_name().and_then(|name| name.to_str()).unwrap_or(&root).to_owned();
        RecentVault { root, name }
    }).collect()
}

fn allowed(root: &str, state: &VaultState, settings: &Settings) -> Result<(), String> {
    if state.vault().is_ok_and(|vault| vault.root() == root) || settings.recent_vaults().iter().any(|entry| entry == root) {
        Ok(())
    } else {
        Err("Choose a vault from the recent list or open it with the folder picker.".into())
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn pick_folder(app: &AppHandle, title: &str) -> Result<Option<PathBuf>, String> {
    let mut picker = app.dialog().file().set_title(title);
    if let Some(window) = app.get_webview_window("main") { picker = picker.set_parent(&window); }
    picker.blocking_pick_folder().map(|picked| picked.into_path().map_err(|err| err.to_string())).transpose()
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn pick_folder(app: &AppHandle, _title: &str) -> Result<Option<PathBuf>, String> {
    let base = app
        .path()
        .document_dir()
        .ok()
        .or_else(|| app.path().app_data_dir().ok())
        .ok_or("Use Vault Sync to choose a local, iCloud Drive, or GitHub vault on mobile.")?;
    let folder = base.join(crate::mobile::DEFAULT_VAULT_FOLDER);
    crate::mobile::seed_starter_vault(&folder)?;
    Ok(Some(folder))
}

#[tauri::command]
pub(crate) async fn pick_vault(window: tauri::WebviewWindow, app: AppHandle, state: Shared<'_>, settings: SharedSettings<'_>) -> Result<Option<VaultStatus>, String> {
    crate::require_main_window(&window)?;
    let state = Arc::clone(&*state);
    let settings = Arc::clone(&*settings);
    run_blocking_result(move || {
        let Some(path) = pick_folder(&app, "Open a vault")? else { return Ok(None) };
        let vault = Vault::open(path).map_err(|err| format!("Couldn’t open the vault: {err}"))?;
        let mut guard = state.write().unwrap_or_else(|error| error.into_inner());
        let status = activate(&mut guard, &settings, vault)?;
        refresh_menu(&app, &settings, &guard);
        Ok(Some(status))
    })
    .await
}

#[tauri::command]
pub(crate) async fn open_recent_vault(window: tauri::WebviewWindow, app: AppHandle, state: Shared<'_>, settings: SharedSettings<'_>, root: String) -> Result<VaultStatus, String> {
    crate::require_main_window(&window)?;
    let state = Arc::clone(&*state);
    let settings = Arc::clone(&*settings);
    run_blocking_result(move || {
        let mut guard = state.write().unwrap_or_else(|error| error.into_inner());
        allowed(&root, &guard, &settings)?;
        let vault = known_folder(&root)?;
        let status = activate(&mut guard, &settings, vault)?;
        refresh_menu(&app, &settings, &guard);
        Ok(status)
    })
    .await
}

#[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
pub(crate) fn refresh_menu<R: tauri::Runtime>(app: &AppHandle<R>, settings: &Settings, state: &VaultState) {
    #[cfg(target_os = "macos")]
    {
        let entries = recent_entries(settings, state.vault().ok());
        let handle = app.clone();
        // Queue menu updates without waiting on the UI thread while the vault is locked.
        let _ = app.run_on_main_thread(move || { let _ = crate::menu::update_recent(&handle, entries); });
    }
}

fn activate(state: &mut VaultState, settings: &Settings, vault: Vault) -> Result<VaultStatus, String> {
    settings.set_last_vault(Path::new(&vault.root())).map_err(|err| format!("Couldn’t remember the vault: {err}"))?;
    *state = VaultState::Open(vault);
    Ok(VaultStatus::from(&*state))
}

#[tauri::command]
pub(crate) async fn create_vault(window: tauri::WebviewWindow, app: AppHandle, state: Shared<'_>, settings: SharedSettings<'_>, name: String) -> Result<Option<VaultStatus>, String> {
    crate::require_main_window(&window)?;
    let state = Arc::clone(&*state);
    let settings = Arc::clone(&*settings);
    run_blocking_result(move || {
        let name = crate::vault::vault_folder_name(&name).map_err(|err| err.to_string())?;
        let Some(parent) = pick_folder(&app, "Choose where to create the vault")? else { return Ok(None) };
        let mut guard = state.write().unwrap_or_else(|error| error.into_inner());
        let status = create_at(&mut guard, &settings, &parent, name)?;
        refresh_menu(&app, &settings, &guard);
        Ok(Some(status))
    })
    .await
}

fn create_at(state: &mut VaultState, settings: &Settings, parent: &Path, name: &str) -> Result<VaultStatus, String> {
    let vault = Vault::create_in(parent, name).map_err(|err| format!("Couldn’t create the vault: {err}"))?;
    let folder = vault.root();
    activate(state, settings, vault).map_err(|error| {
        // Leave the newly created folder available to reopen if remembering it fails.
        format!("{error}. The new folder is at {folder}.")
    })
}

fn known_folder(root: &str) -> Result<Vault, String> {
    let vault = Vault::open(root).map_err(|_| "This vault is unavailable. If it moved, use Open Folder to choose its new location.")?;
    if vault.root() == root { Ok(vault) }
    else { Err("This vault’s location changed. Use Open Folder to choose its location again.".into()) }
}

#[tauri::command]
pub(crate) async fn relocate_vault(
    window: tauri::WebviewWindow, app: AppHandle, state: Shared<'_>, settings: SharedSettings<'_>, root: String, name: Option<String>,
) -> Result<bool, String> {
    crate::require_main_window(&window)?;
    let state = Arc::clone(&*state);
    let settings = Arc::clone(&*settings);
    run_blocking_result(move || {
        let parent = if name.is_some() {
            Path::new(&root).parent().ok_or("This vault has no parent folder.")?.to_owned()
        } else {
            // Do not show a picker for an arbitrary path supplied by the webview.
            allowed(&root, &state.read().unwrap_or_else(|error| error.into_inner()), &settings)?;
            let Some(parent) = pick_folder(&app, "Choose where to move the vault")? else { return Ok(false) };
            parent
        };
        let changed = relocate_to(&state, &settings, &root, &parent, name.as_deref())?;
        if changed { refresh_menu(&app, &settings, &state.read().unwrap_or_else(|error| error.into_inner())); }
        Ok(changed)
    })
    .await
}

fn relocate_to(
    state: &RwLock<VaultState>, settings: &Settings, root: &str, parent: &Path, name: Option<&str>,
) -> Result<bool, String> {
    let mut guard = state.write().unwrap_or_else(|error| error.into_inner());
    allowed(root, &guard, settings)?;
    let source = known_folder(root)?;
    let is_open = guard.vault().is_ok_and(|vault| vault.root() == root);
    if !is_open && guard.vault().is_ok_and(|vault| Path::new(&vault.root()).starts_with(root)) {
        return Err("Switch away from the vault inside this folder before moving it.".into());
    }
    let target = source.relocation_target(parent, name).map_err(|err| err.to_string())?;
    if target == Path::new(root) { return Ok(false); }
    let config = settings.directory_outside_vault(root).map_err(|err| err.to_string())?;
    if config.starts_with(&target) {
        return Err("Keep Epizen settings outside the vault.".into());
    }
    settings.relocate_vault(root, &target,
        || source.move_directory(&target),
        || Vault::restore_directory(&target, Path::new(root)),
    ).map_err(|err| format!("Couldn’t move the vault: {err}"))?;
    if is_open {
        *guard = VaultState::from_startup([], None, Some(target));
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use serde_json::json;

    #[test]
    fn opens_and_creates_folders_without_replacing_existing_notes() {
        let dir = tempfile::tempdir().unwrap();
        let settings = Settings::new(dir.path().join("config"));
        let mut state = VaultState::NoVault;
        let first = create_at(&mut state, &settings, dir.path(), "First vault").unwrap();
        let VaultStatus::Open { root: first, .. } = first else { panic!("expected an open vault") };
        state.vault().unwrap().create_note("Keep.md", "Original text  \r\n").unwrap();
        assert!(create_at(&mut state, &settings, dir.path(), "First vault").is_err());
        assert!(create_at(&mut state, &settings, dir.path(), "../escape").is_err());
        assert_eq!(state.vault().unwrap().read_note("Keep.md").unwrap(), "Original text  \r\n");
        create_at(&mut state, &settings, dir.path(), "Second vault").unwrap();
        let second = state.vault().unwrap().root();
        assert_eq!(recent_entries(&settings, None).into_iter().map(|entry| entry.root).collect::<Vec<_>>(), [second.as_str(), first.as_str()]);
        assert!(allowed(dir.path().to_str().unwrap(), &state, &settings).is_err());
        allowed(&first, &state, &settings).unwrap();
        activate(&mut state, &settings, known_folder(&first).unwrap()).unwrap();
        assert_eq!(settings.recent_vaults(), [first, second]);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn rename_and_move_preserve_hidden_files_workspace_and_vault_data() {
        let dir = tempfile::tempdir().unwrap();
        let settings = Settings::new(dir.path().join("config"));
        let mut state = VaultState::NoVault;
        create_at(&mut state, &settings, dir.path(), "Original").unwrap();
        let vault = state.vault().unwrap();
        let root = vault.root();
        vault.create_note("Keep.md", "[[Keep]]  \r\n").unwrap();
        fs::create_dir(vault.root() + "/.obsidian").unwrap();
        fs::write(vault.root() + "/.obsidian/daily-notes.json", b"{\"folder\":\"Journal\"}").unwrap();
        settings.update(json!({"vaults":{(&root):{"complete":true}},"workspace":{"vault":root,"tabs":[]},"legacyPeriodicVault":root}).as_object().unwrap().clone()).unwrap();
        settings.save_reward_settings(&root, 0, &json!({"version":1})).unwrap();

        let state = RwLock::new(state);
        let parent = dir.path().join("elsewhere");
        fs::create_dir(&parent).unwrap();
        assert!(relocate_to(&state, &settings, &root, dir.path(), Some("Renamed")).unwrap());
        let renamed = state.read().unwrap().vault().unwrap().root();
        assert!(relocate_to(&state, &settings, &renamed, &parent, None).unwrap());
        let guard = state.read().unwrap();
        let vault = guard.vault().unwrap();
        let target = vault.root();
        assert!(!Path::new(&root).exists() && !Path::new(&renamed).exists());
        assert_eq!(vault.read_note("Keep.md").unwrap(), "[[Keep]]  \r\n");
        assert_eq!(fs::read(Path::new(&target).join(".obsidian/daily-notes.json")).unwrap(), b"{\"folder\":\"Journal\"}");
        assert_eq!(settings.recent_vaults(), [target.as_str()]);
        let data = settings.load();
        assert_eq!(data["vaults"][&target]["complete"], true);
        assert_eq!(data["workspaceByVault"][&target]["vault"], target);
        assert_eq!(data["legacyPeriodicVault"], target);
        assert_eq!(settings.reward_settings(&target).unwrap().unwrap()["revision"], 1);
        fs::create_dir(&root).unwrap();
        assert!(settings.reward_settings(&root).unwrap().is_none());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn collisions_nested_destinations_and_stale_symlinks_leave_the_source_alone() {
        use std::os::unix::fs::symlink;

        let dir = tempfile::tempdir().unwrap();
        let settings = Settings::new(dir.path().join("config"));
        let mut state = VaultState::NoVault;
        create_at(&mut state, &settings, dir.path(), "Source").unwrap();
        let root = state.vault().unwrap().root();
        fs::create_dir(Path::new(&root).join("nested")).unwrap();
        let occupied = dir.path().join("Occupied");
        fs::create_dir(&occupied).unwrap();
        fs::write(occupied.join("Keep.md"), b"keep").unwrap();
        let state = RwLock::new(state);
        assert!(relocate_to(&state, &settings, &root, dir.path(), Some("Occupied")).is_err());
        assert!(relocate_to(&state, &settings, &root, &Path::new(&root).join("nested"), None).is_err());
        assert_eq!(fs::read(occupied.join("Keep.md")).unwrap(), b"keep");
        assert_eq!(settings.recent_vaults(), [root.as_str()]);
        let moved = dir.path().join("Moved externally");
        fs::rename(&root, &moved).unwrap();
        symlink(&occupied, &root).unwrap();
        assert!(relocate_to(&state, &settings, &root, dir.path(), Some("Another name")).is_err());
        assert!(moved.is_dir());
    }
}
