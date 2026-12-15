use crate::{Settings, Shared, local_socket};
use serde_json::Value;
use tauri::{State, WebviewWindow};
pub type Deck = local_socket::Socket<true>;
#[tauri::command]
pub async fn deck_start(
    window: WebviewWindow,
    state: State<'_, Deck>,
    vault: Shared<'_>,
    settings: State<'_, Settings>,
    root: String,
    scope: String,
) -> Result<(), String> {
    local_socket::start(window, state, vault, settings, root, scope).await
}
#[tauri::command]
pub fn deck_stop(
    window: WebviewWindow,
    state: State<'_, Deck>,
    scope: String,
) -> Result<(), String> {
    local_socket::stop(window, state, scope)
}
#[tauri::command]
pub fn deck_reply(
    window: WebviewWindow,
    state: State<'_, Deck>,
    scope: String,
    serial: u64,
    result: Value,
) -> Result<(), String> {
    local_socket::reply(window, state, scope, serial, result)
}
