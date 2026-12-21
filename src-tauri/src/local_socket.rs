//! Local, session-scoped workspace transport. Only the workspace can grant access and
//! answer requests. The external client cannot invoke a Tauri command directly.
use crate::{Shared, SharedSettings, SharedVault, VaultState};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs, io,
    os::unix::fs::{FileTypeExt, MetadataExt, PermissionsExt},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex, RwLock,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{UnixListener, UnixStream},
    sync::{Mutex as AsyncMutex, Semaphore, oneshot},
    time::timeout,
};

const MAX_FRAME: u64 = 96 * 1024;
const MAX_CONCURRENT_CLIENTS: usize = 16;
static SERIAL: AtomicU64 = AtomicU64::new(1);

#[derive(Deserialize, Serialize, Clone)]
#[serde(deny_unknown_fields)]
struct Request {
    scope: Option<String>,
    tool: String,
    arguments: Value,
}

struct Endpoint {
    path: PathBuf,
    inode: u64,
}
impl Drop for Endpoint {
    fn drop(&mut self) {
        if fs::symlink_metadata(&self.path)
            .is_ok_and(|m| m.file_type().is_socket() && m.ino() == self.inode)
        {
            let _ = fs::remove_file(&self.path);
        }
    }
}

fn ensure_private_dir(dir: &Path) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    fs::set_permissions(dir, fs::Permissions::from_mode(0o700))
}

fn bind_std<const CONTROL: bool>(config: &Path) -> io::Result<(Endpoint, std::os::unix::net::UnixListener)> {
    ensure_private_dir(config)?;
    let path = config.join(if CONTROL { "control.sock" } else { "agent.sock" });
    if let Ok(meta) = fs::symlink_metadata(&path) {
        // A former run may have exited without cleaning up. Never evict a live
        // instance or replace a file, symlink, or another user's socket.
        if !meta.file_type().is_socket()
            || meta.uid() != unsafe { libc::geteuid() }
            || !std::os::unix::net::UnixStream::connect(&path)
                .is_err_and(|e| e.kind() == io::ErrorKind::ConnectionRefused)
        {
            return Err(io::Error::new(
                io::ErrorKind::AddrInUse,
                "Another connector is active or its path is occupied.",
            ));
        }
        fs::remove_file(&path)?;
    }
    let listener = std::os::unix::net::UnixListener::bind(&path)?;
    listener.set_nonblocking(true)?;
    let endpoint = Endpoint {
        inode: fs::symlink_metadata(&path)?.ino(),
        path,
    };
    fs::set_permissions(&endpoint.path, fs::Permissions::from_mode(0o600))?;
    Ok((endpoint, listener))
}

#[cfg(test)]
fn bind<const CONTROL: bool>(config: &Path) -> io::Result<(Endpoint, UnixListener)> {
    let (endpoint, std_listener) = bind_std::<CONTROL>(config)?;
    Ok((endpoint, UnixListener::from_std(std_listener)?))
}

type Pending = (u64, oneshot::Sender<Value>);
struct Link {
    root: String,
    scope: String,
    pending: Option<Pending>,
    worker: tauri::async_runtime::JoinHandle<()>,
    _endpoint: Endpoint,
}
impl Drop for Link {
    fn drop(&mut self) {
        self.worker.abort();
    }
}

#[derive(Default)]
pub struct Socket<const CONTROL: bool>(Mutex<Option<Link>>);

impl Socket<true> {
    pub fn shutdown(&self) {
        if let Ok(mut slot) = self.0.lock() {
            slot.take();
        }
    }
}

fn same_user(stream: &UnixStream) -> bool {
    stream
        .peer_cred()
        .is_ok_and(|peer| peer.uid() == unsafe { libc::geteuid() })
}

fn current(vault: &RwLock<VaultState>, root: &str) -> bool {
    vault
        .read()
        .is_ok_and(|state| state.vault().is_ok_and(|v| v.root() == root))
}

fn workspace(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Only the workspace can manage local access.".into())
    }
}

pub async fn start<const CONTROL: bool>(
    window: WebviewWindow,
    state: State<'_, Socket<CONTROL>>,
    vault: Shared<'_>,
    settings: SharedSettings<'_>,
    root: String,
    scope: String,
) -> Result<(), String> {
    workspace(&window)?;
    if scope.len() != 36
        || !current(&vault, &root)
        || (!cfg!(feature = "e2e") && std::env::var_os("EPIZEN_BACKGROUND_PREVIEW").is_some())
    {
        return Err("Open a vault to connect a local client.".into());
    }
    let settings_arc = std::sync::Arc::clone(&*settings);
    let root_for_dir = root.clone();
    let config = crate::run_blocking_result(move || {
        let config = settings_arc
            .directory_outside_vault(&root_for_dir)
            .map_err(|e| e.to_string())?;
        ensure_private_dir(&config).map_err(|e| e.to_string())?;
        Ok(config)
    })
    .await?;
    {
        let slot = state.0.lock().map_err(|_| "Local access is unavailable.")?;
        if slot.is_some() {
            return Err("Disconnect the previous vault first.".into());
        }
    }
    let (endpoint, std_listener) = crate::run_blocking_result(move || {
        bind_std::<CONTROL>(&config)
            .map_err(|e| format!("Couldn't open the local client connection. {e}"))
    })
    .await?;
    let listener = UnixListener::from_std(std_listener)
        .map_err(|e| format!("Couldn't open the local client connection. {e}"))?;
    let mut slot = state.0.lock().map_err(|_| "Local access is unavailable.")?;
    if slot.is_some() {
        return Err("Disconnect the previous vault first.".into());
    }
    let app = window.app_handle().clone();
    let session = scope.clone();
    let permits = Arc::new(Semaphore::new(MAX_CONCURRENT_CLIENTS));
    let dispatch_gate = Arc::new(AsyncMutex::new(()));
    let worker = tauri::async_runtime::spawn(async move {
        // Accept connections concurrently up to MAX_CONCURRENT_CLIENTS so a stalled client
        // cannot head-of-line block reads/writes, while serializing workspace command dispatch.
        while let Ok((mut stream, _)) = listener.accept().await {
            if !same_user(&stream) {
                continue;
            }
            let Ok(permit) = Arc::clone(&permits).try_acquire_owned() else {
                let _ = timeout(
                    Duration::from_secs(1),
                    stream.write_all(br#"{"error":"Too many concurrent local requests."}"#),
                )
                .await;
                continue;
            };
            let app = app.clone();
            let session = session.clone();
            let gate = Arc::clone(&dispatch_gate);
            tauri::async_runtime::spawn(async move {
                let _permit = permit;
                let reply = match timeout(Duration::from_secs(3), receive(&mut stream)).await {
                    Ok(Ok(request)) => {
                        let _serial_guard = gate.lock().await;
                        dispatch::<CONTROL>(&app, &session, request).await
                    }
                    _ => Err("Invalid or oversized local request."),
                };
                let value = match reply {
                    Ok(result) => json!({"scope":session,"result":result}),
                    Err(message) => json!({"error":message}),
                };
                let frame = value.to_string();
                let payload = if CONTROL && frame.len() > MAX_FRAME as usize {
                    r#"{"error":"Local response too large."}"#
                } else {
                    &frame
                };
                let _ = timeout(Duration::from_secs(5), stream.write_all(payload.as_bytes())).await;
            });
        }
    });
    *slot = Some(Link {
        root,
        scope,
        pending: None,
        worker,
        _endpoint: endpoint,
    });
    Ok(())
}

async fn receive(stream: &mut UnixStream) -> io::Result<Request> {
    let mut bytes = Vec::new();
    BufReader::new(stream.take(MAX_FRAME + 1))
        .read_until(b'\n', &mut bytes)
        .await?;
    if bytes.len() as u64 > MAX_FRAME || bytes.last() != Some(&b'\n') {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let message: Request = serde_json::from_slice(&bytes)?;
    if !message.arguments.is_object() || message.tool.len() > 80 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(message)
}

async fn dispatch<const CONTROL: bool>(
    app: &AppHandle,
    scope: &str,
    request: Request,
) -> Result<Value, &'static str> {
    if CONTROL && request.tool != "hello" && request.scope.as_deref() != Some(scope) {
        return Err("Reconnect to local control.");
    }
    if request.scope.as_deref().is_some_and(|s| s != scope) {
        return Err("The vault session changed. Reconnect explicitly before continuing.");
    }
    let serial = SERIAL.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = oneshot::channel();
    let state = app.state::<Socket<CONTROL>>();
    let vault = app.state::<SharedVault>();
    {
        let mut slot = state.0.lock().map_err(|_| "Local access is unavailable.")?;
        let link = slot
            .as_mut()
            .filter(|s| s.scope == scope && current(&vault, &s.root))
            .ok_or("Disconnected.")?;
        link.pending = Some((serial, tx));
    }
    let event =
        json!({"scope":scope,"serial":serial,"tool":request.tool,"arguments":request.arguments});
    app.emit_to(
        "main",
        if CONTROL {
            "epizen://control-request"
        } else {
            "epizen://agent-request"
        },
        event,
    )
    .map_err(|_| "Workspace unavailable.")?;
    let result = timeout(Duration::from_secs(if CONTROL { 5 } else { 45 }), rx)
        .await
        .map_err(|_| "Request timed out. Check status before repeating a change.")?
        .map_err(|_| "Disconnected.")?;
    let slot = state.0.lock().map_err(|_| "Local access is unavailable.")?;
    if !slot
        .as_ref()
        .is_some_and(|s| s.scope == scope && current(&vault, &s.root))
    {
        return Err("Disconnected.");
    }
    Ok(result)
}

pub fn reply<const CONTROL: bool>(
    window: WebviewWindow,
    state: State<'_, Socket<CONTROL>>,
    scope: String,
    serial: u64,
    result: Value,
) -> Result<(), String> {
    workspace(&window)?;
    let mut slot = state.0.lock().map_err(|_| "Local access is unavailable.")?;
    let link = slot
        .as_mut()
        .filter(|s| s.scope == scope)
        .ok_or("Disconnected.")?;
    let (_, tx) = link
        .pending
        .take_if(|(id, _)| *id == serial)
        .ok_or("Request expired.")?;
    tx.send(result).map_err(|_| "Local request expired.".into())
}

pub fn stop<const CONTROL: bool>(
    window: WebviewWindow,
    state: State<'_, Socket<CONTROL>>,
    scope: String,
) -> Result<(), String> {
    workspace(&window)?;
    state
        .0
        .lock()
        .map_err(|_| "Local access is unavailable.")?
        .take_if(|s| s.scope == scope);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn control_peer_uid_and_socket_isolation() {
        tauri::async_runtime::block_on(async {
            let temp = tempfile::tempdir().unwrap();
            let (_agent, _a) = bind::<false>(temp.path()).unwrap();
            let (_control, listener) = bind::<true>(temp.path()).unwrap();
            let path = temp.path().join("control.sock");
            let _client = UnixStream::connect(&path).await.unwrap();
            let (peer, _) = listener.accept().await.unwrap();
            assert!(same_user(&peer));
            assert_eq!(fs::metadata(temp.path()).unwrap().mode() & 0o777, 0o700);
            assert_eq!(fs::metadata(&path).unwrap().mode() & 0o777, 0o600);
            assert!(bind::<true>(temp.path()).is_err());
        });
    }

    #[test]
    fn protects_files_and_live_sockets_and_cleans_up() {
        tauri::async_runtime::block_on(async {
            let temp = tempfile::tempdir().unwrap();
            let path = temp.path().join("agent.sock");
            fs::write(&path, b"occupied").unwrap();
            assert!(bind::<false>(temp.path()).is_err());
            assert_eq!(fs::read(&path).unwrap(), b"occupied");
            fs::remove_file(&path).unwrap();
            let (endpoint, listener) = bind::<false>(temp.path()).unwrap();
            assert_eq!(fs::metadata(&path).unwrap().mode() & 0o777, 0o600);
            assert!(bind::<false>(temp.path()).is_err());
            drop(listener);
            drop(endpoint);
            assert!(!path.exists());
        });
    }

    #[test]
    fn accepts_only_bounded_typed_requests() {
        tauri::async_runtime::block_on(async {
            for (payload, valid) in [
                (r#"{"tool":"epizen_week","arguments":{}}"#.to_owned(), true),
                (
                    r#"{"tool":"epizen_action","root":"/other","arguments":{}}"#.to_owned(),
                    false,
                ),
                (
                    r#"{"tool":"epizen_query","arguments":[]}"#.to_owned(),
                    false,
                ),
                ("x".repeat(MAX_FRAME as usize), false),
            ] {
                let (mut peer, mut host) = UnixStream::pair().unwrap();
                let send = async move { peer.write_all(format!("{payload}\n").as_bytes()).await };
                let (_, result) = tokio::join!(send, receive(&mut host));
                assert_eq!(result.is_ok(), valid);
            }
        });
    }
}
