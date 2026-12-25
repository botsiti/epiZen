pub mod setup;
use crate::{Shared, SharedSettings, local_socket};
use serde_json::Value;
use tauri::{State, WebviewWindow};
pub type Connector = local_socket::Socket<false>;
#[tauri::command]
pub async fn connector_start(
    window: WebviewWindow,
    state: State<'_, Connector>,
    vault: Shared<'_>,
    settings: SharedSettings<'_>,
    root: String,
    scope: String,
) -> Result<(), String> {
    local_socket::start(window, state, vault, settings, root, scope).await
}
#[tauri::command]
pub fn connector_stop(
    window: WebviewWindow,
    state: State<'_, Connector>,
    scope: String,
) -> Result<(), String> {
    local_socket::stop(window, state, scope)
}
#[tauri::command]
pub fn connector_reply(
    window: WebviewWindow,
    state: State<'_, Connector>,
    scope: String,
    serial: u64,
    result: Value,
) -> Result<(), String> {
    local_socket::reply(window, state, scope, serial, result)
}
#[tauri::command]
pub async fn connector_setup_client(
    window: WebviewWindow,
    request: setup::SetupClientRequest,
) -> Result<setup::SetupClientResult, String> {
    setup::setup_client(window, request).await
}
