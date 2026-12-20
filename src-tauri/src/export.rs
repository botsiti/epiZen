//! A user-selected Markdown destination for habit reports.

#[tauri::command]
pub async fn export_markdown(app: tauri::AppHandle, window: tauri::WebviewWindow, settings: crate::SharedSettings<'_>, name: String, text: String) -> Result<Option<String>, String> {
    if window.label() != "main" { return Err("Export from the main workspace.".to_owned()); }
    if name.len() > 240 || !name.ends_with(".md") || std::path::Path::new(&name).components().count() != 1 || text.len() > 40 * 1024 * 1024 { return Err("This Markdown export is invalid or too large.".to_owned()); }
    #[cfg(all(not(feature = "e2e"), not(any(target_os = "android", target_os = "ios"))))]
    let path = {
        use tauri_plugin_dialog::DialogExt;
        let _ = settings;
        let Some(selected) = app.dialog().file().set_file_name(&name).add_filter("Markdown", &["md"]).blocking_save_file() else { return Ok(None) };
        selected.into_path().map_err(|_| "Choose a local folder for the export.".to_owned())?
    };
    #[cfg(all(not(feature = "e2e"), any(target_os = "android", target_os = "ios")))]
    let path = {
        use tauri::Manager;
        let _ = settings;
        let base = app
            .path()
            .document_dir()
            .or_else(|_| app.path().app_data_dir())
            .map_err(|err| format!("Couldn’t locate exports folder: {err}"))?;
        let exports = base.join("Epizen Exports");
        std::fs::create_dir_all(&exports).map_err(|err| err.to_string())?;
        exports.join(&name)
    };
    #[cfg(feature = "e2e")]
    let path = { let _ = app; settings.fixture_export_folder().map_err(|error| error.to_string())?.join(&name) };
    // The selected parent is a one-file export scope. Reuse Vault's atomic, no-clobber creation
    // without switching the application's open vault or bypassing its filesystem boundary.
    let parent = path.parent().ok_or("Choose an export folder.")?;
    let filename = path.file_name().and_then(|name| name.to_str()).ok_or("Choose a valid export filename.")?;
    let destination = crate::Vault::open(parent).map_err(|error| error.to_string())?;
    destination.create_note(filename, &text).map_err(|error| error.to_string())?;
    Ok(Some(path.to_string_lossy().into_owned()))
}
