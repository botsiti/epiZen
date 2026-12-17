use crate::{Shared, SharedSettings, local_socket};
use serde_json::Value;
use tauri::{State, WebviewWindow};
pub type Control = local_socket::Socket<true>;
#[tauri::command]
pub async fn control_start(
    window: WebviewWindow,
    state: State<'_, Control>,
    vault: Shared<'_>,
    settings: SharedSettings<'_>,
    root: String,
    scope: String,
) -> Result<(), String> {
    local_socket::start(window, state, vault, settings, root, scope).await
}
#[tauri::command]
pub fn control_stop(
    window: WebviewWindow,
    state: State<'_, Control>,
    scope: String,
) -> Result<(), String> {
    local_socket::stop(window, state, scope)
}
#[tauri::command]
pub fn control_reply(
    window: WebviewWindow,
    state: State<'_, Control>,
    scope: String,
    serial: u64,
    result: Value,
) -> Result<(), String> {
    local_socket::reply(window, state, scope, serial, result)
}
