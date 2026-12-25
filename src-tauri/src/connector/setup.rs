//! One-click local MCP client setup for Agent access.
//!
//! Security & privacy invariants:
//! - Only narrow enum selections (`client`, `profile`, `replace`) cross IPC — never arbitrary
//!   renderer-supplied commands, paths, or config bodies.
//! - Main-window-only ACL is enforced on the Tauri command and in `lib.rs`.
//! - Under `cfg(any(test, feature = "e2e"))`, the Tauri command returns a deterministic stub
//!   without probing real CLIs or user config files.
//! - Subprocess execution uses fixed argument vectors with absolute executables, no shell,
//!   bounded output, bounded timeout, and redacted errors (never leaking stdout/stderr/paths).
//! - JSON client updates validate interpreter and bundled adapter, reject symlinks, malformed
//!   JSON, duplicate keys, and wrong shapes, serialize per target, recheck the read digest,
//!   save a private (`0600`) backup before replacing, preserve unrelated keys and file
//!   permissions, and commit atomically via a same-directory temp file + rename.

#![cfg_attr(feature = "e2e", allow(dead_code))]

use serde::{
    Deserialize, Serialize,
    de::{self, Deserializer, MapAccess, SeqAccess, Visitor},
};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fmt,
    fs::{self, OpenOptions},
    future::Future,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    pin::Pin,
    process::Stdio,
    sync::{
        Arc, LazyLock, Mutex as StdMutex,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager, WebviewWindow};
use tokio::{io::AsyncReadExt, process::Command, sync::Mutex as AsyncMutex};

const CODEX_DESTINATION: &str = "Codex CLI (~/.codex)";
const CLAUDE_DESKTOP_DESTINATION: &str =
    "~/Library/Application Support/Claude/claude_desktop_config.json";
const CURSOR_DESTINATION: &str = "~/.cursor/mcp.json";
const CLAUDE_DESKTOP_COMPONENTS: &[&str] = &[
    "Library",
    "Application Support",
    "Claude",
    "claude_desktop_config.json",
];
const CURSOR_COMPONENTS: &[&str] = &[".cursor", "mcp.json"];

const CODEX_SERVER_NAME: &str = "epizen";
const CODEX_MARKETPLACE_NAME: &str = "epizen-local";
const CODEX_PLUGIN_ID: &str = "epizen@epizen-local";
#[cfg_attr(any(test, feature = "e2e"), allow(dead_code))]
const COMMAND_TIMEOUT: Duration = Duration::from_secs(20);
#[cfg_attr(any(test, feature = "e2e"), allow(dead_code))]
const MAX_COMMAND_OUTPUT: u64 = 256 * 1024;
const MAX_JSON_CONFIG_BYTES: u64 = 4 * 1024 * 1024;

static BACKUP_COUNTER: AtomicU64 = AtomicU64::new(1);

#[cfg(not(any(test, feature = "e2e")))]
static CODEX_SETUP_LOCK: LazyLock<AsyncMutex<()>> = LazyLock::new(|| AsyncMutex::new(()));
#[cfg(any(test, feature = "e2e"))]
#[allow(dead_code)]
static CODEX_SETUP_LOCK: LazyLock<AsyncMutex<()>> = LazyLock::new(|| AsyncMutex::new(()));

static JSON_TARGET_LOCKS: LazyLock<StdMutex<HashMap<PathBuf, Arc<AsyncMutex<()>>>>> =
    LazyLock::new(|| StdMutex::new(HashMap::new()));

fn json_target_lock(target: &Path) -> Arc<AsyncMutex<()>> {
    let mut locks = JSON_TARGET_LOCKS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    Arc::clone(
        locks
            .entry(target.to_path_buf())
            .or_insert_with(|| Arc::new(AsyncMutex::new(()))),
    )
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum SetupClient {
    Codex,
    ClaudeDesktop,
    Cursor,
}

impl SetupClient {
    fn label(self) -> &'static str {
        match self {
            Self::Codex => "Codex",
            Self::ClaudeDesktop => "Claude Desktop",
            Self::Cursor => "Cursor",
        }
    }

    fn destination(self) -> &'static str {
        match self {
            Self::Codex => CODEX_DESTINATION,
            Self::ClaudeDesktop => CLAUDE_DESKTOP_DESTINATION,
            Self::Cursor => CURSOR_DESTINATION,
        }
    }

    fn json_components(self) -> Option<&'static [&'static str]> {
        match self {
            Self::Codex => None,
            Self::ClaudeDesktop => Some(CLAUDE_DESKTOP_COMPONENTS),
            Self::Cursor => Some(CURSOR_COMPONENTS),
        }
    }

    fn restart_hint(self) -> &'static str {
        match self {
            Self::Codex => "Restart Codex to load Epizen.",
            Self::ClaudeDesktop => "Restart Claude Desktop to load Epizen.",
            Self::Cursor => "Restart Cursor (or reload MCP servers) to load Epizen.",
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SetupProfile {
    Default,
    Compact,
}

impl SetupProfile {
    fn label(self) -> &'static str {
        match self {
            Self::Default => "Default (5-tool)",
            Self::Compact => "Compact (3-tool)",
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SetupClientRequest {
    pub client: SetupClient,
    pub profile: SetupProfile,
    #[serde(default)]
    pub replace: bool,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SetupOutcome {
    Configured,
    AlreadyConfigured,
    Replaced,
    Conflict,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SetupClientResult {
    pub client: SetupClient,
    pub profile: SetupProfile,
    pub outcome: SetupOutcome,
    pub destination: String,
    pub summary: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub restart_hint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub conflict_detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub backup_created: Option<bool>,
}

#[derive(Clone, Debug)]
struct BundledConnector {
    connector_dir: PathBuf,
    adapter_path: PathBuf,
}

impl BundledConnector {
    fn from_dir(connector_dir: PathBuf) -> Self {
        let adapter_path = connector_dir.join("plugins").join("epizen").join("epizen.py");
        Self {
            connector_dir,
            adapter_path,
        }
    }

    fn validate_adapter(&self, copy_hint: &str) -> Result<(), String> {
        if !self.adapter_path.is_absolute() || !self.adapter_path.is_file() {
            return Err(format!(
                "Couldn’t find Epizen’s bundled MCP adapter in this app package. Reinstall Epizen or use {copy_hint}."
            ));
        }
        Ok(())
    }

    fn validate_for_compact(&self) -> Result<(), String> {
        self.validate_adapter("Copy command")
    }

    fn validate_for_default(&self) -> Result<(), String> {
        if !self.connector_dir.is_absolute() || !self.connector_dir.is_dir() {
            return Err("Couldn’t find Epizen’s bundled Codex plugin directory in this app package. Reinstall Epizen or use Copy command.".to_owned());
        }
        let required = [
            self.connector_dir.join(".agents/plugins/marketplace.json"),
            self.connector_dir.join("plugins/epizen/plugin.json"),
            self.connector_dir.join("plugins/epizen/mcp.json"),
            self.connector_dir.join("plugins/epizen/epizen.py"),
            self.connector_dir.join("plugins/epizen/skills/epizen/SKILL.md"),
        ];
        if required.iter().any(|path| !path.is_file()) {
            return Err("Epizen’s bundled Codex plugin files are incomplete in this app package. Reinstall Epizen or use Copy command.".to_owned());
        }
        Ok(())
    }
}

#[derive(Clone, Debug)]
struct CommandOutput {
    success: bool,
    stdout: Vec<u8>,
    stderr: Vec<u8>,
}

type RunnerFuture<'a> = Pin<Box<dyn Future<Output = Result<CommandOutput, String>> + Send + 'a>>;

trait CodexRunner: Send + Sync {
    fn run<'a>(&'a self, executable: &'a Path, args: &'a [String], timeout: Duration) -> RunnerFuture<'a>;
}

struct SystemCodexRunner;

#[cfg_attr(any(test, feature = "e2e"), allow(dead_code))]
fn is_executable_file(path: &Path) -> bool {
    if !path.is_absolute() {
        return false;
    }
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn validate_executable(path: &Path, label: &str) -> Result<PathBuf, String> {
    if !path.is_absolute() {
        return Err(format!("Couldn’t run {label}: executable path must be absolute."));
    }
    if !is_executable_file(path) {
        return Err(format!("Couldn’t verify the local {label} executable. Check your installation or copy the snippet manually."));
    }
    Ok(path.to_path_buf())
}

#[cfg_attr(any(test, feature = "e2e"), allow(dead_code))]
fn discover_python() -> Result<PathBuf, String> {
    let mut candidates = vec![
        PathBuf::from("/opt/homebrew/bin/python3"),
        PathBuf::from("/usr/local/bin/python3"),
        PathBuf::from("/Library/Frameworks/Python.framework/Versions/Current/bin/python3"),
        PathBuf::from("/usr/bin/python3"),
    ];
    if let Some(path_var) = std::env::var_os("PATH") {
        for folder in std::env::split_paths(&path_var) {
            if folder.is_absolute() {
                candidates.push(folder.join("python3"));
            }
        }
    }
    candidates
        .into_iter()
        .find(|candidate| is_executable_file(candidate))
        .ok_or_else(|| "Couldn’t find a local python3 executable on this Mac. Install Python 3 or copy the snippet manually.".to_owned())
}

#[cfg_attr(any(test, feature = "e2e"), allow(dead_code))]
fn resolve_bundled_connector(app: &AppHandle) -> Result<BundledConnector, String> {
    let connector_dir = app
        .path()
        .resolve("connector", tauri::path::BaseDirectory::Resource)
        .map_err(|_| "Couldn’t locate Epizen’s bundled connector resources. Reinstall Epizen or copy the snippet manually.".to_owned())?;
    Ok(BundledConnector::from_dir(connector_dir))
}

#[cfg_attr(any(test, feature = "e2e"), allow(dead_code))]
fn resolve_home_dir() -> Result<PathBuf, String> {
    let home = std::env::var_os("HOME")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute() && path.is_dir())
        .ok_or_else(|| "Couldn’t locate your home directory on this Mac. Use Copy JSON instead.".to_owned())?;
    Ok(home)
}

async fn read_bounded(stream: impl tokio::io::AsyncRead + Unpin, limit: u64) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    stream
        .take(limit + 1)
        .read_to_end(&mut out)
        .await
        .map_err(|_| "Couldn’t read output from Codex CLI. Try again or use Copy command.".to_owned())?;
    if out.len() as u64 > limit {
        return Err("Codex CLI returned too much output. Try again or use Copy command.".to_owned());
    }
    Ok(out)
}

impl SystemCodexRunner {
    async fn run_with_limit(
        &self,
        executable: &Path,
        args: &[String],
        timeout: Duration,
        output_limit: u64,
    ) -> Result<CommandOutput, String> {
        let binary = validate_executable(executable, "Codex CLI")?;
        let mut command = Command::new(&binary);
        command
            .args(args)
            .env_remove("OPENAI_API_KEY")
            .env_remove("CODEX_API_KEY")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        #[cfg(unix)]
        {
            command.process_group(0);
        }
        let mut child = command
            .spawn()
            .map_err(|_| "Couldn’t start Codex CLI. Check that Codex is installed, or use Copy command.".to_owned())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Codex CLI output stream is unavailable.".to_owned())?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| "Codex CLI error stream is unavailable.".to_owned())?;

        let work = async {
            let wait = async {
                child
                    .wait()
                    .await
                    .map_err(|_| "Couldn’t wait for Codex CLI to finish.".to_owned())
            };
            let (out, err, status) = tokio::try_join!(
                read_bounded(stdout, output_limit),
                read_bounded(stderr, output_limit),
                wait
            )?;
            Ok::<CommandOutput, String>(CommandOutput {
                success: status.success(),
                stdout: out,
                stderr: err,
            })
        };

        let result = tokio::time::timeout(timeout, work)
            .await
            .unwrap_or_else(|_| Err("Codex CLI took too long to respond. Try again or use Copy command.".to_owned()));

        if result.is_err()
            && let Some(pid) = child.id()
        {
            #[cfg(unix)]
            // SAFETY: child was spawned in its own process group (`process_group(0)`),
            // so signaling `-pid` terminates only this child and its descendants.
            unsafe {
                libc::kill(-(pid as i32), libc::SIGKILL);
            }
            let _ = child.kill().await;
            let _ = child.wait().await;
        }
        result
    }
}

impl CodexRunner for SystemCodexRunner {
    fn run<'a>(&'a self, executable: &'a Path, args: &'a [String], timeout: Duration) -> RunnerFuture<'a> {
        Box::pin(async move {
            self.run_with_limit(executable, args, timeout, MAX_COMMAND_OUTPUT).await
        })
    }
}

fn argv_mcp_get() -> Vec<String> {
    vec![
        "mcp".to_owned(),
        "get".to_owned(),
        CODEX_SERVER_NAME.to_owned(),
        "--json".to_owned(),
    ]
}

fn argv_mcp_add_compact(python: &Path, adapter: &Path) -> Result<Vec<String>, String> {
    let python_str = python
        .to_str()
        .ok_or_else(|| "Couldn’t encode the local python3 path.".to_owned())?;
    let adapter_str = adapter
        .to_str()
        .ok_or_else(|| "Couldn’t encode Epizen’s bundled adapter path.".to_owned())?;
    Ok(vec![
        "mcp".to_owned(),
        "add".to_owned(),
        CODEX_SERVER_NAME.to_owned(),
        "--".to_owned(),
        python_str.to_owned(),
        "-I".to_owned(),
        adapter_str.to_owned(),
        "--profile".to_owned(),
        "compact".to_owned(),
    ])
}

fn argv_mcp_remove() -> Vec<String> {
    vec!["mcp".to_owned(), "remove".to_owned(), CODEX_SERVER_NAME.to_owned()]
}

fn argv_plugin_list() -> Vec<String> {
    vec!["plugin".to_owned(), "list".to_owned(), "--json".to_owned()]
}

fn argv_plugin_add() -> Vec<String> {
    vec![
        "plugin".to_owned(),
        "add".to_owned(),
        CODEX_PLUGIN_ID.to_owned(),
        "--json".to_owned(),
    ]
}

fn argv_plugin_remove() -> Vec<String> {
    vec![
        "plugin".to_owned(),
        "remove".to_owned(),
        CODEX_PLUGIN_ID.to_owned(),
        "--json".to_owned(),
    ]
}

fn argv_marketplace_list() -> Vec<String> {
    vec![
        "plugin".to_owned(),
        "marketplace".to_owned(),
        "list".to_owned(),
        "--json".to_owned(),
    ]
}

fn argv_marketplace_add(connector_dir: &Path) -> Result<Vec<String>, String> {
    let dir_str = connector_dir
        .to_str()
        .ok_or_else(|| "Couldn’t encode Epizen’s bundled plugin directory path.".to_owned())?;
    Ok(vec![
        "plugin".to_owned(),
        "marketplace".to_owned(),
        "add".to_owned(),
        dir_str.to_owned(),
        "--json".to_owned(),
    ])
}

fn argv_marketplace_remove() -> Vec<String> {
    vec![
        "plugin".to_owned(),
        "marketplace".to_owned(),
        "remove".to_owned(),
        CODEX_MARKETPLACE_NAME.to_owned(),
        "--json".to_owned(),
    ]
}

fn default_true() -> bool {
    true
}

#[derive(Deserialize)]
struct CodexMcpEntry {
    name: String,
    #[serde(default = "default_true")]
    enabled: bool,
    transport: CodexMcpTransport,
}

#[derive(Deserialize)]
struct CodexMcpTransport {
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    command: Option<String>,
    #[serde(default)]
    args: Vec<String>,
    #[serde(default)]
    env: Option<Map<String, Value>>,
    #[serde(default)]
    env_vars: Vec<String>,
    #[serde(default)]
    cwd: Option<String>,
}

impl CodexMcpEntry {
    fn is_plugin_provided(&self) -> bool {
        self.transport
            .env
            .as_ref()
            .and_then(|env| env.get("PLUGIN_ROOT"))
            .and_then(Value::as_str)
            .is_some_and(|root| !root.is_empty())
    }
}

#[derive(Deserialize)]
struct CodexPluginList {
    #[serde(default)]
    installed: Vec<CodexInstalledPlugin>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CodexInstalledPlugin {
    #[serde(default)]
    plugin_id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    marketplace_name: String,
    #[serde(default = "default_true")]
    installed: bool,
    #[serde(default = "default_true")]
    enabled: bool,
    #[serde(default)]
    source: Option<CodexPluginSource>,
    #[serde(default)]
    marketplace_source: Option<CodexMarketplaceSource>,
}

#[derive(Deserialize)]
struct CodexPluginSource {
    #[serde(default)]
    source: String,
    #[serde(default)]
    path: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CodexMarketplaceList {
    #[serde(default)]
    marketplaces: Vec<CodexMarketplaceEntry>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CodexMarketplaceEntry {
    name: String,
    #[serde(default)]
    root: Option<String>,
    #[serde(default)]
    marketplace_source: Option<CodexMarketplaceSource>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CodexMarketplaceSource {
    #[serde(default)]
    source_type: String,
    #[serde(default)]
    source: Option<String>,
}

fn paths_equivalent(a: &Path, b: &Path) -> bool {
    if a == b {
        return true;
    }
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(ca), Ok(cb)) => ca == cb,
        _ => false,
    }
}

fn is_mcp_not_found(stdout: &[u8], stderr: &[u8]) -> bool {
    let combined = format!(
        "{}\n{}",
        String::from_utf8_lossy(stdout).to_ascii_lowercase(),
        String::from_utf8_lossy(stderr).to_ascii_lowercase()
    );
    (combined.contains("no mcp server") && combined.contains(CODEX_SERVER_NAME))
        || combined.contains("not found")
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum PluginState {
    None,
    MatchesBundled,
    DifferentLocal,
    ForeignMarketplace,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum MarketplaceState {
    None,
    MatchesBundled,
    Different,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum DirectMcpState {
    None,
    MatchesCompact,
    Different,
}

fn classify_marketplace(entry: Option<&CodexMarketplaceEntry>, connector_dir: &Path) -> MarketplaceState {
    let Some(entry) = entry else {
        return MarketplaceState::None;
    };
    if let Some(source) = &entry.marketplace_source {
        if source.source_type == "local"
            && source
                .source
                .as_deref()
                .is_some_and(|path| paths_equivalent(Path::new(path), connector_dir))
        {
            return MarketplaceState::MatchesBundled;
        }
        return MarketplaceState::Different;
    }
    if entry
        .root
        .as_deref()
        .is_some_and(|root| paths_equivalent(Path::new(root), connector_dir))
    {
        return MarketplaceState::MatchesBundled;
    }
    MarketplaceState::Different
}

fn classify_plugin(plugins: &[CodexInstalledPlugin], connector_dir: &Path) -> PluginState {
    let matching: Vec<&CodexInstalledPlugin> = plugins
        .iter()
        .filter(|plugin| plugin.plugin_id == CODEX_PLUGIN_ID || plugin.name == CODEX_SERVER_NAME)
        .collect();
    if matching.is_empty() {
        return PluginState::None;
    }
    if matching
        .iter()
        .any(|plugin| plugin.plugin_id != CODEX_PLUGIN_ID || plugin.marketplace_name != CODEX_MARKETPLACE_NAME)
    {
        return PluginState::ForeignMarketplace;
    }
    let expected_plugin_dir = connector_dir.join("plugins").join("epizen");
    if matching.len() == 1 {
        let plugin = matching[0];
        let marketplace_matches = plugin.marketplace_source.as_ref().is_some_and(|src| {
            src.source_type == "local"
                && src
                    .source
                    .as_deref()
                    .is_some_and(|path| paths_equivalent(Path::new(path), connector_dir))
        });
        let source_matches = plugin.source.as_ref().is_some_and(|src| {
            src.source == "local"
                && src
                    .path
                    .as_deref()
                    .is_some_and(|path| paths_equivalent(Path::new(path), &expected_plugin_dir))
        });
        let path_matches = match (&plugin.marketplace_source, &plugin.source) {
            (Some(_), Some(_)) => marketplace_matches && source_matches,
            (Some(_), None) => marketplace_matches,
            (None, Some(_)) => source_matches,
            (None, None) => false,
        };
        if plugin.installed && plugin.enabled && path_matches {
            return PluginState::MatchesBundled;
        }
    }
    PluginState::DifferentLocal
}

fn classify_direct_mcp(
    entry: Option<&CodexMcpEntry>,
    plugin_state: PluginState,
    python_path: &Path,
    adapter_path: &Path,
) -> DirectMcpState {
    let Some(entry) = entry else {
        return DirectMcpState::None;
    };
    if plugin_state != PluginState::None && entry.is_plugin_provided() {
        return DirectMcpState::None;
    }
    let command_matches = entry
        .transport
        .command
        .as_deref()
        .is_some_and(|cmd| paths_equivalent(Path::new(cmd), python_path));
    let args_match = entry.transport.args.len() == 4
        && entry.transport.args[0] == "-I"
        && paths_equivalent(Path::new(&entry.transport.args[1]), adapter_path)
        && entry.transport.args[2] == "--profile"
        && entry.transport.args[3] == "compact";
    let env_empty = entry.transport.env.as_ref().is_none_or(|env| env.is_empty());
    let clean_stdio = entry.enabled
        && entry.transport.kind == "stdio"
        && command_matches
        && args_match
        && env_empty
        && entry.transport.env_vars.is_empty()
        && entry.transport.cwd.is_none();
    if clean_stdio {
        DirectMcpState::MatchesCompact
    } else {
        DirectMcpState::Different
    }
}

struct CodexState {
    direct_mcp: DirectMcpState,
    plugin: PluginState,
    marketplace: MarketplaceState,
}

async fn inspect_codex(
    runner: &dyn CodexRunner,
    codex_bin: &Path,
    python_path: &Path,
    bundled: &BundledConnector,
    timeout: Duration,
) -> Result<CodexState, String> {
    let mcp_out = runner.run(codex_bin, &argv_mcp_get(), timeout).await?;
    let mcp_entry = if mcp_out.success {
        let parsed: CodexMcpEntry = serde_json::from_slice(&mcp_out.stdout).map_err(|_| {
            "Couldn’t read the existing epizen MCP entry from Codex CLI. Try again or use Copy command.".to_owned()
        })?;
        if parsed.name != CODEX_SERVER_NAME {
            return Err("Couldn’t verify the existing epizen MCP entry from Codex CLI. Try again or use Copy command.".to_owned());
        }
        Some(parsed)
    } else if is_mcp_not_found(&mcp_out.stdout, &mcp_out.stderr) {
        None
    } else {
        return Err("Couldn’t inspect existing Codex MCP servers. Check that Codex CLI is up to date, or use Copy command.".to_owned());
    };

    let plugin_out = runner.run(codex_bin, &argv_plugin_list(), timeout).await?;
    if !plugin_out.success {
        return Err("Couldn’t inspect installed Codex plugins. Check that Codex CLI is up to date, or use Copy command.".to_owned());
    }
    let plugin_list: CodexPluginList = serde_json::from_slice(&plugin_out.stdout).map_err(|_| {
        "Couldn’t read installed Codex plugins from Codex CLI. Try again or use Copy command.".to_owned()
    })?;

    let marketplace_out = runner.run(codex_bin, &argv_marketplace_list(), timeout).await?;
    if !marketplace_out.success {
        return Err("Couldn’t inspect Codex plugin marketplaces. Check that Codex CLI is up to date, or use Copy command.".to_owned());
    }
    let marketplace_list: CodexMarketplaceList =
        serde_json::from_slice(&marketplace_out.stdout).map_err(|_| {
            "Couldn’t read Codex plugin marketplaces from Codex CLI. Try again or use Copy command.".to_owned()
        })?;

    let marketplace_entry = marketplace_list
        .marketplaces
        .iter()
        .find(|entry| entry.name == CODEX_MARKETPLACE_NAME);
    let plugin = classify_plugin(&plugin_list.installed, &bundled.connector_dir);
    let marketplace = classify_marketplace(marketplace_entry, &bundled.connector_dir);
    let direct_mcp = classify_direct_mcp(
        mcp_entry.as_ref(),
        plugin,
        python_path,
        &bundled.adapter_path,
    );

    Ok(CodexState {
        direct_mcp,
        plugin,
        marketplace,
    })
}

async fn setup_codex(
    runner: &dyn CodexRunner,
    codex_bin: &Path,
    python_path: &Path,
    bundled: &BundledConnector,
    profile: SetupProfile,
    replace: bool,
    timeout: Duration,
) -> Result<SetupClientResult, String> {
    let codex_bin = validate_executable(codex_bin, "Codex CLI")?;
    let python_path = validate_executable(python_path, "python3")?;
    match profile {
        SetupProfile::Compact => bundled.validate_for_compact()?,
        SetupProfile::Default => bundled.validate_for_default()?,
    }

    let state = inspect_codex(runner, &codex_bin, &python_path, bundled, timeout).await?;

    if state.plugin == PluginState::ForeignMarketplace {
        return Err("Codex has an Epizen plugin installed from a different marketplace. Remove it in Codex first, then try again.".to_owned());
    }

    match profile {
        SetupProfile::Compact => {
            if state.direct_mcp == DirectMcpState::MatchesCompact && state.plugin == PluginState::None {
                return Ok(SetupClientResult {
                    client: SetupClient::Codex,
                    profile,
                    outcome: SetupOutcome::AlreadyConfigured,
                    destination: CODEX_DESTINATION.to_owned(),
                    summary: "Codex is already set up for Epizen’s Compact (3-tool) profile.".to_owned(),
                    restart_hint: Some("Restart Codex if it is currently running.".to_owned()),
                    conflict_detail: None,
                    backup_created: None,
                });
            }

            let has_conflict = state.direct_mcp != DirectMcpState::None || state.plugin != PluginState::None;
            if has_conflict && !replace {
                let conflict_detail = match (state.plugin != PluginState::None, state.direct_mcp != DirectMcpState::None) {
                    (true, true) => "Codex currently has both an Epizen plugin and a direct epizen MCP server registered. Replace both with the Compact (3-tool) profile?".to_owned(),
                    (true, false) => "Codex already has Epizen installed via the Default plugin (epizen@epizen-local). Replacing will uninstall that plugin and register the Compact (3-tool) profile instead.".to_owned(),
                    (false, true) => "Codex already has a differently configured epizen MCP server. Replacing will remove the existing entry and register Epizen’s Compact (3-tool) profile.".to_owned(),
                    (false, false) => unreachable!(),
                };
                return Ok(SetupClientResult {
                    client: SetupClient::Codex,
                    profile,
                    outcome: SetupOutcome::Conflict,
                    destination: CODEX_DESTINATION.to_owned(),
                    summary: "Codex already has another Epizen registration.".to_owned(),
                    restart_hint: None,
                    conflict_detail: Some(conflict_detail),
                    backup_created: None,
                });
            }

            let replacing = has_conflict;
            if state.plugin != PluginState::None {
                let removed = runner.run(&codex_bin, &argv_plugin_remove(), timeout).await?;
                if !removed.success {
                    return Err("Couldn’t remove the existing Epizen plugin from Codex. Try again or use Copy command.".to_owned());
                }
            }
            if state.plugin != PluginState::None && state.marketplace != MarketplaceState::None {
                let removed = runner.run(&codex_bin, &argv_marketplace_remove(), timeout).await?;
                if !removed.success {
                    return Err("Couldn’t remove the existing epizen-local marketplace from Codex. Try again or use Copy command.".to_owned());
                }
            }
            if state.direct_mcp != DirectMcpState::None {
                let removed = runner.run(&codex_bin, &argv_mcp_remove(), timeout).await?;
                if !removed.success {
                    return Err("Couldn’t remove the existing epizen MCP server from Codex. Try again or use Copy command.".to_owned());
                }
            }

            let add_args = argv_mcp_add_compact(&python_path, &bundled.adapter_path)?;
            let added = runner.run(&codex_bin, &add_args, timeout).await?;
            if !added.success {
                return Err("Couldn’t register Epizen’s Compact MCP server in Codex. Try again or use Copy command.".to_owned());
            }

            Ok(SetupClientResult {
                client: SetupClient::Codex,
                profile,
                outcome: if replacing { SetupOutcome::Replaced } else { SetupOutcome::Configured },
                destination: CODEX_DESTINATION.to_owned(),
                summary: if replacing {
                    "Replaced the existing Codex setup with Epizen’s Compact (3-tool) profile.".to_owned()
                } else {
                    "Set up Epizen’s Compact (3-tool) profile in Codex.".to_owned()
                },
                restart_hint: Some("Restart Codex to load the updated Epizen MCP server.".to_owned()),
                conflict_detail: None,
                backup_created: None,
            })
        }
        SetupProfile::Default => {
            if state.plugin == PluginState::MatchesBundled
                && state.marketplace == MarketplaceState::MatchesBundled
                && state.direct_mcp == DirectMcpState::None
            {
                return Ok(SetupClientResult {
                    client: SetupClient::Codex,
                    profile,
                    outcome: SetupOutcome::AlreadyConfigured,
                    destination: CODEX_DESTINATION.to_owned(),
                    summary: "Codex is already set up with Epizen’s Default plugin (epizen@epizen-local).".to_owned(),
                    restart_hint: Some("Restart Codex if it is currently running.".to_owned()),
                    conflict_detail: None,
                    backup_created: None,
                });
            }

            // Partial previous install: epizen-local marketplace already points to our bundle,
            // plugin isn't installed yet, and no direct MCP server conflicts. Retry step 2 directly.
            let has_conflict = state.direct_mcp != DirectMcpState::None
                || state.plugin != PluginState::None
                || state.marketplace == MarketplaceState::Different;

            if has_conflict && !replace {
                let conflict_detail = match (state.direct_mcp, state.plugin, state.marketplace) {
                    (DirectMcpState::MatchesCompact, _, _) => "Codex already has Epizen’s Compact (3-tool) MCP server registered. Replacing will remove it and install the Default plugin (epizen@epizen-local) with the Epizen skill.".to_owned(),
                    (DirectMcpState::Different, _, _) => "Codex already has a differently configured epizen MCP server. Replacing will remove it and install the Default plugin (epizen@epizen-local).".to_owned(),
                    _ => "Codex already has a differently configured Epizen plugin or local marketplace. Replacing will reinstall epizen@epizen-local from this Epizen app.".to_owned(),
                };
                return Ok(SetupClientResult {
                    client: SetupClient::Codex,
                    profile,
                    outcome: SetupOutcome::Conflict,
                    destination: CODEX_DESTINATION.to_owned(),
                    summary: "Codex already has another Epizen registration.".to_owned(),
                    restart_hint: None,
                    conflict_detail: Some(conflict_detail),
                    backup_created: None,
                });
            }

            let replacing = has_conflict;
            if state.direct_mcp != DirectMcpState::None {
                let removed = runner.run(&codex_bin, &argv_mcp_remove(), timeout).await?;
                if !removed.success {
                    return Err("Couldn’t remove the existing epizen MCP server from Codex. Try again or use Copy command.".to_owned());
                }
            }
            if state.plugin != PluginState::None {
                let removed = runner.run(&codex_bin, &argv_plugin_remove(), timeout).await?;
                if !removed.success {
                    return Err("Couldn’t remove the existing Epizen plugin from Codex. Try again or use Copy command.".to_owned());
                }
            }
            if state.marketplace == MarketplaceState::Different {
                let removed = runner.run(&codex_bin, &argv_marketplace_remove(), timeout).await?;
                if !removed.success {
                    return Err("Couldn’t remove the existing epizen-local marketplace from Codex. Try again or use Copy command.".to_owned());
                }
            }

            if state.marketplace != MarketplaceState::MatchesBundled {
                let add_marketplace = argv_marketplace_add(&bundled.connector_dir)?;
                let added_marketplace = runner.run(&codex_bin, &add_marketplace, timeout).await?;
                if !added_marketplace.success {
                    return Err("Couldn’t add Epizen’s local plugin marketplace in Codex. Try again or use Copy command.".to_owned());
                }
            }

            let added_plugin = runner.run(&codex_bin, &argv_plugin_add(), timeout).await?;
            if !added_plugin.success {
                return Err("Added Epizen’s local marketplace in Codex, but installing epizen@epizen-local failed. Retry setup to finish installing the plugin.".to_owned());
            }

            Ok(SetupClientResult {
                client: SetupClient::Codex,
                profile,
                outcome: if replacing { SetupOutcome::Replaced } else { SetupOutcome::Configured },
                destination: CODEX_DESTINATION.to_owned(),
                summary: if replacing {
                    "Replaced the existing Codex setup with Epizen’s Default plugin (epizen@epizen-local).".to_owned()
                } else {
                    "Installed Epizen’s Default plugin (epizen@epizen-local) in Codex.".to_owned()
                },
                restart_hint: Some("Restart Codex to load the Epizen plugin and skill.".to_owned()),
                conflict_detail: None,
                backup_created: None,
            })
        }
    }
}

// ---------------------------------------------------------------------------
// Shared atomic JSON config transaction (Claude Desktop & Cursor)
// ---------------------------------------------------------------------------

const DUPLICATE_KEY_SENTINEL: &str = "epizen_duplicate_json_key";

struct StrictJsonValue(Value);

impl<'de> Deserialize<'de> for StrictJsonValue {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        struct StrictVisitor;

        impl<'de> Visitor<'de> for StrictVisitor {
            type Value = StrictJsonValue;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("a valid JSON value without duplicate object keys")
            }

            fn visit_bool<E>(self, v: bool) -> Result<Self::Value, E> {
                Ok(StrictJsonValue(Value::Bool(v)))
            }

            fn visit_i64<E>(self, v: i64) -> Result<Self::Value, E> {
                Ok(StrictJsonValue(Value::Number(v.into())))
            }

            fn visit_u64<E>(self, v: u64) -> Result<Self::Value, E> {
                Ok(StrictJsonValue(Value::Number(v.into())))
            }

            fn visit_f64<E>(self, v: f64) -> Result<Self::Value, E>
            where
                E: de::Error,
            {
                let num = serde_json::Number::from_f64(v)
                    .ok_or_else(|| de::Error::custom("invalid JSON number"))?;
                Ok(StrictJsonValue(Value::Number(num)))
            }

            fn visit_str<E>(self, v: &str) -> Result<Self::Value, E> {
                Ok(StrictJsonValue(Value::String(v.to_owned())))
            }

            fn visit_string<E>(self, v: String) -> Result<Self::Value, E> {
                Ok(StrictJsonValue(Value::String(v)))
            }

            fn visit_none<E>(self) -> Result<Self::Value, E> {
                Ok(StrictJsonValue(Value::Null))
            }

            fn visit_unit<E>(self) -> Result<Self::Value, E> {
                Ok(StrictJsonValue(Value::Null))
            }

            fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
            where
                A: SeqAccess<'de>,
            {
                let mut vec = Vec::new();
                while let Some(StrictJsonValue(elem)) = seq.next_element()? {
                    vec.push(elem);
                }
                Ok(StrictJsonValue(Value::Array(vec)))
            }

            fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
            where
                A: MapAccess<'de>,
            {
                let mut obj = Map::new();
                while let Some((key, StrictJsonValue(val))) = map.next_entry::<String, StrictJsonValue>()? {
                    if obj.contains_key(&key) {
                        return Err(de::Error::custom(DUPLICATE_KEY_SENTINEL));
                    }
                    obj.insert(key, val);
                }
                Ok(StrictJsonValue(Value::Object(obj)))
            }
        }

        deserializer.deserialize_any(StrictVisitor)
    }
}

fn parse_strict_json(bytes: &[u8]) -> Result<Value, String> {
    let mut de = serde_json::Deserializer::from_slice(bytes);
    let parsed = StrictJsonValue::deserialize(&mut de).map_err(|err| {
        if err.to_string().contains(DUPLICATE_KEY_SENTINEL) {
            "The existing config file contains duplicate JSON keys. Fix it manually or use Copy JSON.".to_owned()
        } else {
            "The existing config file is not valid JSON. Fix it manually or use Copy JSON.".to_owned()
        }
    })?;
    de.end().map_err(|_| {
        "The existing config file is not valid JSON. Fix it manually or use Copy JSON.".to_owned()
    })?;
    Ok(parsed.0)
}

fn expected_json_args(adapter_path: &Path, profile: SetupProfile) -> Result<Vec<String>, String> {
    let adapter_str = adapter_path
        .to_str()
        .ok_or_else(|| "Couldn’t encode Epizen’s bundled adapter path.".to_owned())?;
    Ok(match profile {
        SetupProfile::Default => vec!["-I".to_owned(), adapter_str.to_owned()],
        SetupProfile::Compact => vec![
            "-I".to_owned(),
            adapter_str.to_owned(),
            "--profile".to_owned(),
            "compact".to_owned(),
        ],
    })
}

fn json_epizen_entry_matches(
    existing: &Value,
    python_path: &Path,
    adapter_path: &Path,
    profile: SetupProfile,
) -> bool {
    let Some(obj) = existing.as_object() else {
        return false;
    };
    if obj.len() != 2 {
        return false;
    }
    let Some(cmd) = obj.get("command").and_then(Value::as_str) else {
        return false;
    };
    if !paths_equivalent(Path::new(cmd), python_path) {
        return false;
    }
    let Some(args) = obj.get("args").and_then(Value::as_array) else {
        return false;
    };
    let str_args: Option<Vec<&str>> = args.iter().map(Value::as_str).collect();
    let Some(str_args) = str_args else {
        return false;
    };
    match profile {
        SetupProfile::Default => {
            str_args.len() == 2
                && str_args[0] == "-I"
                && paths_equivalent(Path::new(str_args[1]), adapter_path)
        }
        SetupProfile::Compact => {
            str_args.len() == 4
                && str_args[0] == "-I"
                && paths_equivalent(Path::new(str_args[1]), adapter_path)
                && str_args[2] == "--profile"
                && str_args[3] == "compact"
        }
    }
}

struct ExistingConfigFile {
    bytes: Vec<u8>,
    digest: [u8; 32],
    permissions: fs::Permissions,
}

fn sha256_bytes(bytes: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hasher.finalize().into()
}

fn verify_safe_path(base_root: &Path, components: &[&str]) -> Result<PathBuf, String> {
    if !base_root.is_absolute() || !base_root.is_dir() {
        return Err("Couldn’t verify the config base directory. Use Copy JSON instead.".to_owned());
    }
    let (file_name, parent_parts) = components
        .split_last()
        .ok_or_else(|| "Invalid config target.".to_owned())?;
    let mut cur = base_root.to_path_buf();
    for part in parent_parts {
        cur.push(part);
        match fs::symlink_metadata(&cur) {
            Ok(meta) => {
                if meta.file_type().is_symlink() {
                    return Err("Refusing to follow a symbolic link in the config directory path. Update it manually or use Copy JSON.".to_owned());
                }
                if !meta.is_dir() {
                    return Err("The config parent path is not a directory. Use Copy JSON instead.".to_owned());
                }
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                // Remaining directories don't exist yet; append them to compute the full path.
                let idx = parent_parts.iter().position(|p| p == part).unwrap_or(parent_parts.len());
                for rest in &parent_parts[idx + 1..] {
                    cur.push(rest);
                }
                cur.push(file_name);
                return Ok(cur);
            }
            Err(_) => {
                return Err("Couldn’t inspect the config directory path. Use Copy JSON instead.".to_owned());
            }
        }
    }
    cur.push(file_name);
    match fs::symlink_metadata(&cur) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err("Refusing to modify a symbolic link config file. Update it manually or use Copy JSON.".to_owned());
            }
            if !meta.is_file() {
                return Err("The config target path is not a regular file. Use Copy JSON instead.".to_owned());
            }
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(_) => {
            return Err("Couldn’t inspect the existing config file. Use Copy JSON instead.".to_owned());
        }
    }
    Ok(cur)
}

fn read_existing_config_nofollow(path: &Path) -> Result<Option<ExistingConfigFile>, String> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW);
    }
    let file = match options.open(path) {
        Ok(file) => file,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(None),
        #[cfg(unix)]
        Err(err) if err.raw_os_error() == Some(libc::ELOOP) => {
            return Err("Refusing to modify a symbolic link config file. Update it manually or use Copy JSON.".to_owned());
        }
        Err(_) => {
            return Err("Couldn’t read the existing config file. Check file permissions or use Copy JSON.".to_owned());
        }
    };

    let meta = file
        .metadata()
        .map_err(|_| "Couldn’t inspect the existing config file. Use Copy JSON instead.".to_owned())?;
    if !meta.is_file() {
        return Err("The config target path is not a regular file. Use Copy JSON instead.".to_owned());
    }
    if meta.len() > MAX_JSON_CONFIG_BYTES {
        return Err("The existing config file is too large for automatic setup. Use Copy JSON instead.".to_owned());
    }
    let mut bytes = Vec::new();
    Read::take(file, MAX_JSON_CONFIG_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "Couldn’t read the existing config file. Use Copy JSON instead.".to_owned())?;
    if bytes.len() as u64 > MAX_JSON_CONFIG_BYTES {
        return Err("The existing config file is too large for automatic setup. Use Copy JSON instead.".to_owned());
    }
    let digest = sha256_bytes(&bytes);
    Ok(Some(ExistingConfigFile {
        bytes,
        digest,
        permissions: meta.permissions(),
    }))
}

fn ensure_safe_parent_dirs(base_root: &Path, parent_parts: &[&str]) -> Result<PathBuf, String> {
    let mut cur = base_root.to_path_buf();
    for part in parent_parts {
        cur.push(part);
        match fs::symlink_metadata(&cur) {
            Ok(meta) => {
                if meta.file_type().is_symlink() {
                    return Err("Refusing to follow a symbolic link in the config directory path. Update it manually or use Copy JSON.".to_owned());
                }
                if !meta.is_dir() {
                    return Err("The config parent path is not a directory. Use Copy JSON instead.".to_owned());
                }
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                fs::create_dir(&cur).map_err(|_| {
                    "Couldn’t create the client config directory. Check folder permissions or use Copy JSON.".to_owned()
                })?;
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = fs::set_permissions(&cur, fs::Permissions::from_mode(0o700));
                }
            }
            Err(_) => {
                return Err("Couldn’t inspect the config directory path. Use Copy JSON instead.".to_owned());
            }
        }
    }
    Ok(cur)
}

fn write_private_backup(target: &Path, original_bytes: &[u8]) -> Result<PathBuf, String> {
    let parent = target
        .parent()
        .ok_or_else(|| "Couldn’t determine the config directory for backup.".to_owned())?;
    let file_name = target
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| "Couldn’t determine the config file name for backup.".to_owned())?;
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();

    for _ in 0..16 {
        let seq = BACKUP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let candidate = parent.join(format!("{file_name}.epizen-backup-{millis}-{seq}"));
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        match options.open(&candidate) {
            Ok(mut file) => {
                file.write_all(original_bytes).map_err(|_| {
                    let _ = fs::remove_file(&candidate);
                    "Couldn’t write a private backup of the existing config file. The original file was not changed.".to_owned()
                })?;
                file.sync_all().map_err(|_| {
                    let _ = fs::remove_file(&candidate);
                    "Couldn’t flush the private backup of the existing config file. The original file was not changed.".to_owned()
                })?;
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = fs::set_permissions(&candidate, fs::Permissions::from_mode(0o600));
                }
                return Ok(candidate);
            }
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(_) => {
                return Err("Couldn’t create a private backup of the existing config file. The original file was not changed.".to_owned());
            }
        }
    }
    Err("Couldn’t allocate a private backup file name. The original file was not changed.".to_owned())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum JsonWriteHook {
    None,
    #[cfg(test)]
    FailBeforeRename,
}

#[allow(clippy::too_many_arguments)]
async fn setup_json_client_with_hook(
    client: SetupClient,
    base_root: &Path,
    components: &[&str],
    python_path: &Path,
    bundled: &BundledConnector,
    profile: SetupProfile,
    replace: bool,
    hook: JsonWriteHook,
) -> Result<SetupClientResult, String> {
    let python_path = validate_executable(python_path, "python3")?;
    bundled.validate_adapter("Copy JSON")?;
    let python_str = python_path
        .to_str()
        .ok_or_else(|| "Couldn’t encode the local python3 path.".to_owned())?;
    let expected_args = expected_json_args(&bundled.adapter_path, profile)?;

    let mut lock_key = base_root.to_path_buf();
    for part in components {
        lock_key.push(part);
    }
    let target_lock = json_target_lock(&lock_key);
    let _guard = target_lock.lock().await;

    let target_path = verify_safe_path(base_root, components)?;
    let existing = read_existing_config_nofollow(&target_path)?;

    let mut root_map = match &existing {
        Some(file) => {
            let parsed = parse_strict_json(&file.bytes)?;
            match parsed {
                Value::Object(map) => map,
                _ => {
                    return Err("The existing config file must contain a JSON object at the top level. Fix it manually or use Copy JSON.".to_owned());
                }
            }
        }
        None => Map::new(),
    };

    let mut had_epizen = false;
    if let Some(servers_value) = root_map.get("mcpServers") {
        let Some(servers_map) = servers_value.as_object() else {
            return Err("The existing config file’s mcpServers field must be a JSON object. Fix it manually or use Copy JSON.".to_owned());
        };
        if let Some(epizen_entry) = servers_map.get(CODEX_SERVER_NAME) {
            had_epizen = true;
            if json_epizen_entry_matches(epizen_entry, &python_path, &bundled.adapter_path, profile) {
                return Ok(SetupClientResult {
                    client,
                    profile,
                    outcome: SetupOutcome::AlreadyConfigured,
                    destination: client.destination().to_owned(),
                    summary: format!(
                        "{} is already set up for Epizen’s {} profile.",
                        client.label(),
                        profile.label()
                    ),
                    restart_hint: Some(client.restart_hint().to_owned()),
                    conflict_detail: None,
                    backup_created: None,
                });
            }
            if !replace {
                return Ok(SetupClientResult {
                    client,
                    profile,
                    outcome: SetupOutcome::Conflict,
                    destination: client.destination().to_owned(),
                    summary: format!("{} already has another epizen entry.", client.label()),
                    restart_hint: None,
                    conflict_detail: Some(format!(
                        "{} already has a differently configured mcpServers.epizen entry. Replacing will back up the current file privately and update only mcpServers.epizen.",
                        client.label()
                    )),
                    backup_created: None,
                });
            }
        }
    }

    let servers_entry = root_map
        .entry("mcpServers".to_owned())
        .or_insert_with(|| Value::Object(Map::new()));
    let Some(servers_map) = servers_entry.as_object_mut() else {
        return Err("The existing config file’s mcpServers field must be a JSON object. Fix it manually or use Copy JSON.".to_owned());
    };
    servers_map.insert(
        CODEX_SERVER_NAME.to_owned(),
        json!({
            "command": python_str,
            "args": expected_args,
        }),
    );

    let mut serialized = serde_json::to_vec_pretty(&Value::Object(root_map))
        .map_err(|_| "Couldn’t format the updated MCP JSON configuration.".to_owned())?;
    serialized.push(b'\n');

    // Recheck read version & symlink safety immediately before creating directories/backup/write.
    let rechecked_path = verify_safe_path(base_root, components)?;
    let rechecked_existing = read_existing_config_nofollow(&rechecked_path)?;
    match (&existing, &rechecked_existing) {
        (Some(before), Some(now)) if before.digest == now.digest => {}
        (None, None) => {}
        _ => {
            return Err("The config file changed while Epizen was updating it. Try again.".to_owned());
        }
    }

    let (_, parent_parts) = components
        .split_last()
        .ok_or_else(|| "Invalid config target.".to_owned())?;
    let parent_dir = ensure_safe_parent_dirs(base_root, parent_parts)?;

    let backup_created = if let Some(before) = &existing {
        write_private_backup(&rechecked_path, &before.bytes)?;
        Some(true)
    } else {
        None
    };

    let mut temp = tempfile::Builder::new()
        .prefix(".epizen-mcp-tmp-")
        .tempfile_in(&parent_dir)
        .map_err(|_| "Couldn’t stage the updated config file. The original file was not changed.".to_owned())?;
    temp.write_all(&serialized)
        .map_err(|_| "Couldn’t write the updated config file. The original file was not changed.".to_owned())?;
    temp.as_file()
        .sync_all()
        .map_err(|_| "Couldn’t flush the updated config file. The original file was not changed.".to_owned())?;

    if let Some(before) = &existing {
        fs::set_permissions(temp.path(), before.permissions.clone())
            .map_err(|_| "Couldn’t preserve permissions on the updated config file. The original file was not changed.".to_owned())?;
    } else {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(temp.path(), fs::Permissions::from_mode(0o600))
                .map_err(|_| "Couldn’t set permissions on the new config file.".to_owned())?;
        }
    }

    #[cfg(test)]
    if hook == JsonWriteHook::FailBeforeRename {
        return Err("Simulated failure before atomic rename.".to_owned());
    }
    #[cfg(not(test))]
    let _ = hook;

    temp.persist(&rechecked_path)
        .map_err(|_| "Couldn’t atomically replace the config file. The original file was left intact.".to_owned())?;

    let outcome = if had_epizen {
        SetupOutcome::Replaced
    } else {
        SetupOutcome::Configured
    };
    let summary = if had_epizen {
        format!(
            "Replaced mcpServers.epizen in {} with Epizen’s {} profile.",
            client.label(),
            profile.label()
        )
    } else {
        format!(
            "Added Epizen’s {} profile to {}.",
            profile.label(),
            client.label()
        )
    };

    Ok(SetupClientResult {
        client,
        profile,
        outcome,
        destination: client.destination().to_owned(),
        summary,
        restart_hint: Some(client.restart_hint().to_owned()),
        conflict_detail: None,
        backup_created,
    })
}

async fn setup_json_client(
    client: SetupClient,
    base_root: &Path,
    components: &[&str],
    python_path: &Path,
    bundled: &BundledConnector,
    profile: SetupProfile,
    replace: bool,
) -> Result<SetupClientResult, String> {
    setup_json_client_with_hook(
        client,
        base_root,
        components,
        python_path,
        bundled,
        profile,
        replace,
        JsonWriteHook::None,
    )
    .await
}

#[cfg(any(test, feature = "e2e"))]
fn stub_setup_result(request: SetupClientRequest) -> SetupClientResult {
    let outcome = if request.replace {
        SetupOutcome::Replaced
    } else {
        SetupOutcome::Configured
    };
    let summary = match request.client {
        SetupClient::Codex => match request.profile {
            SetupProfile::Compact => "Set up Epizen’s Compact (3-tool) profile in Codex.".to_owned(),
            SetupProfile::Default => "Installed Epizen’s Default plugin (epizen@epizen-local) in Codex.".to_owned(),
        },
        SetupClient::ClaudeDesktop | SetupClient::Cursor => format!(
            "Added Epizen’s {} profile to {}.",
            request.profile.label(),
            request.client.label()
        ),
    };
    SetupClientResult {
        client: request.client,
        profile: request.profile,
        outcome,
        destination: request.client.destination().to_owned(),
        summary,
        restart_hint: Some(request.client.restart_hint().to_owned()),
        conflict_detail: None,
        backup_created: None,
    }
}

pub async fn setup_client(
    window: WebviewWindow,
    request: SetupClientRequest,
) -> Result<SetupClientResult, String> {
    crate::require_main_window(&window)?;
    #[cfg(any(test, feature = "e2e"))]
    {
        Ok(stub_setup_result(request))
    }
    #[cfg(not(any(test, feature = "e2e")))]
    {
        let bundled = resolve_bundled_connector(window.app_handle())?;
        let python_path = discover_python()?;
        match request.client {
            SetupClient::Codex => {
                let _guard = CODEX_SETUP_LOCK.lock().await;
                let codex_bin = crate::assistant::codex::discover_executable().ok_or_else(|| {
                    "Install Codex CLI, then try again or use Copy command.".to_owned()
                })?;
                setup_codex(
                    &SystemCodexRunner,
                    &codex_bin,
                    &python_path,
                    &bundled,
                    request.profile,
                    request.replace,
                    COMMAND_TIMEOUT,
                )
                .await
            }
            SetupClient::ClaudeDesktop | SetupClient::Cursor => {
                let home = resolve_home_dir()?;
                let components = request
                    .client
                    .json_components()
                    .ok_or_else(|| "Unsupported JSON client.".to_owned())?;
                setup_json_client(
                    request.client,
                    &home,
                    components,
                    &python_path,
                    &bundled,
                    request.profile,
                    request.replace,
                )
                .await
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;
    use tempfile::TempDir;

    struct FakeCodexRunner {
        calls: StdMutex<Vec<(PathBuf, Vec<String>)>>,
        responses: StdMutex<VecDeque<Result<CommandOutput, String>>>,
    }

    impl FakeCodexRunner {
        fn new(responses: Vec<Result<CommandOutput, String>>) -> Self {
            Self {
                calls: StdMutex::new(Vec::new()),
                responses: StdMutex::new(VecDeque::from(responses)),
            }
        }

        fn calls(&self) -> Vec<(PathBuf, Vec<String>)> {
            self.calls.lock().unwrap().clone()
        }
    }

    impl CodexRunner for FakeCodexRunner {
        fn run<'a>(&'a self, executable: &'a Path, args: &'a [String], _timeout: Duration) -> RunnerFuture<'a> {
            self.calls
                .lock()
                .unwrap()
                .push((executable.to_path_buf(), args.to_vec()));
            let next = self
                .responses
                .lock()
                .unwrap()
                .pop_front()
                .expect("unexpected extra Codex CLI invocation");
            Box::pin(async move { next })
        }
    }

    fn ok_json(value: Value) -> Result<CommandOutput, String> {
        Ok(CommandOutput {
            success: true,
            stdout: serde_json::to_vec(&value).unwrap(),
            stderr: Vec::new(),
        })
    }

    fn ok_text(text: &str) -> Result<CommandOutput, String> {
        Ok(CommandOutput {
            success: true,
            stdout: text.as_bytes().to_vec(),
            stderr: Vec::new(),
        })
    }

    fn err_text(stderr: &str) -> Result<CommandOutput, String> {
        Ok(CommandOutput {
            success: false,
            stdout: Vec::new(),
            stderr: stderr.as_bytes().to_vec(),
        })
    }

    fn make_executable(dir: &Path, name: &str, body: &str) -> PathBuf {
        let path = dir.join(name);
        fs::write(&path, body).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
        }
        path
    }

    fn make_bundled_connector(dir: &Path) -> BundledConnector {
        let connector_dir = dir.join("connector");
        fs::create_dir_all(connector_dir.join(".agents/plugins")).unwrap();
        fs::create_dir_all(connector_dir.join("plugins/epizen/skills/epizen")).unwrap();
        fs::write(connector_dir.join(".agents/plugins/marketplace.json"), "{}").unwrap();
        fs::write(connector_dir.join("plugins/epizen/plugin.json"), "{}").unwrap();
        fs::write(connector_dir.join("plugins/epizen/mcp.json"), "{}").unwrap();
        fs::write(connector_dir.join("plugins/epizen/epizen.py"), "#!/usr/bin/env python3\n").unwrap();
        fs::write(connector_dir.join("plugins/epizen/skills/epizen/SKILL.md"), "# Epizen\n").unwrap();
        BundledConnector::from_dir(connector_dir)
    }

    #[tokio::test]
    async fn rejects_relative_executables_and_missing_bundled_adapter() {
        let tmp = TempDir::new().unwrap();
        let bundled = make_bundled_connector(tmp.path());
        let python = make_executable(tmp.path(), "python3", "#!/bin/sh\n");
        let codex = make_executable(tmp.path(), "codex", "#!/bin/sh\n");
        let runner = FakeCodexRunner::new(vec![]);

        let err = setup_codex(
            &runner,
            Path::new("codex"),
            &python,
            &bundled,
            SetupProfile::Compact,
            false,
            Duration::from_secs(5),
        )
        .await
        .unwrap_err();
        assert!(err.contains("absolute"));
        assert!(runner.calls().is_empty());

        let err = setup_codex(
            &runner,
            &codex,
            Path::new("python3"),
            &bundled,
            SetupProfile::Compact,
            false,
            Duration::from_secs(5),
        )
        .await
        .unwrap_err();
        assert!(err.contains("absolute"));
        assert!(runner.calls().is_empty());

        let missing_bundle = BundledConnector::from_dir(tmp.path().join("missing-connector"));
        let err = setup_codex(
            &runner,
            &codex,
            &python,
            &missing_bundle,
            SetupProfile::Default,
            false,
            Duration::from_secs(5),
        )
        .await
        .unwrap_err();
        assert!(err.contains("bundled"));
        assert!(runner.calls().is_empty());
    }

    #[tokio::test]
    async fn configures_compact_profile_with_fixed_argv_and_is_idempotent() {
        let tmp = TempDir::new().unwrap();
        let bundled = make_bundled_connector(tmp.path());
        let python = make_executable(tmp.path(), "python3", "#!/bin/sh\n");
        let codex = make_executable(tmp.path(), "codex", "#!/bin/sh\n");

        let runner = FakeCodexRunner::new(vec![
            err_text("Error: No MCP server named 'epizen' found."),
            ok_json(json!({ "installed": [], "available": [] })),
            ok_json(json!({ "marketplaces": [] })),
            ok_text("Added global MCP server 'epizen'."),
        ]);

        let result = setup_codex(
            &runner,
            &codex,
            &python,
            &bundled,
            SetupProfile::Compact,
            false,
            Duration::from_secs(5),
        )
        .await
        .unwrap();
        assert_eq!(result.outcome, SetupOutcome::Configured);
        assert_eq!(result.destination, CODEX_DESTINATION);
        assert!(result.restart_hint.is_some());

        let calls = runner.calls();
        assert_eq!(calls.len(), 4);
        assert_eq!(calls[0].0, codex);
        assert_eq!(calls[0].1, vec!["mcp", "get", "epizen", "--json"]);
        assert_eq!(calls[1].1, vec!["plugin", "list", "--json"]);
        assert_eq!(calls[2].1, vec!["plugin", "marketplace", "list", "--json"]);
        assert_eq!(
            calls[3].1,
            vec![
                "mcp",
                "add",
                "epizen",
                "--",
                python.to_str().unwrap(),
                "-I",
                bundled.adapter_path.to_str().unwrap(),
                "--profile",
                "compact",
            ]
        );

        let idempotent_runner = FakeCodexRunner::new(vec![
            ok_json(json!({
                "name": "epizen",
                "enabled": true,
                "transport": {
                    "type": "stdio",
                    "command": python.to_str().unwrap(),
                    "args": ["-I", bundled.adapter_path.to_str().unwrap(), "--profile", "compact"],
                    "env": null,
                    "env_vars": [],
                    "cwd": null
                }
            })),
            ok_json(json!({ "installed": [], "available": [] })),
            ok_json(json!({ "marketplaces": [] })),
        ]);

        let second = setup_codex(
            &idempotent_runner,
            &codex,
            &python,
            &bundled,
            SetupProfile::Compact,
            false,
            Duration::from_secs(5),
        )
        .await
        .unwrap();
        assert_eq!(second.outcome, SetupOutcome::AlreadyConfigured);
        assert_eq!(idempotent_runner.calls().len(), 3);
    }

    #[tokio::test]
    async fn configures_default_plugin_with_marketplace_and_is_idempotent() {
        let tmp = TempDir::new().unwrap();
        let bundled = make_bundled_connector(tmp.path());
        let python = make_executable(tmp.path(), "python3", "#!/bin/sh\n");
        let codex = make_executable(tmp.path(), "codex", "#!/bin/sh\n");

        let runner = FakeCodexRunner::new(vec![
            err_text("Error: No MCP server named 'epizen' found."),
            ok_json(json!({ "installed": [], "available": [] })),
            ok_json(json!({ "marketplaces": [] })),
            ok_json(json!({ "marketplaceName": "epizen-local", "alreadyAdded": false })),
            ok_json(json!({ "pluginId": "epizen@epizen-local" })),
        ]);

        let result = setup_codex(
            &runner,
            &codex,
            &python,
            &bundled,
            SetupProfile::Default,
            false,
            Duration::from_secs(5),
        )
        .await
        .unwrap();
        assert_eq!(result.outcome, SetupOutcome::Configured);
        let calls = runner.calls();
        assert_eq!(calls.len(), 5);
        assert_eq!(
            calls[3].1,
            vec![
                "plugin",
                "marketplace",
                "add",
                bundled.connector_dir.to_str().unwrap(),
                "--json"
            ]
        );
        assert_eq!(calls[4].1, vec!["plugin", "add", "epizen@epizen-local", "--json"]);

        let idempotent_runner = FakeCodexRunner::new(vec![
            ok_json(json!({
                "name": "epizen",
                "enabled": true,
                "transport": {
                    "type": "stdio",
                    "command": "python3",
                    "args": ["-I", "/cache/epizen-local/epizen/0.3.0/epizen.py"],
                    "env": { "PLUGIN_ROOT": "/cache/epizen-local/epizen/0.3.0" },
                    "env_vars": [],
                    "cwd": "/cache/epizen-local/epizen/0.3.0"
                }
            })),
            ok_json(json!({
                "installed": [{
                    "pluginId": "epizen@epizen-local",
                    "name": "epizen",
                    "marketplaceName": "epizen-local",
                    "installed": true,
                    "enabled": true,
                    "source": { "source": "local", "path": bundled.connector_dir.join("plugins/epizen").to_str().unwrap() },
                    "marketplaceSource": { "sourceType": "local", "source": bundled.connector_dir.to_str().unwrap() }
                }]
            })),
            ok_json(json!({
                "marketplaces": [{
                    "name": "epizen-local",
                    "root": bundled.connector_dir.to_str().unwrap(),
                    "marketplaceSource": { "sourceType": "local", "source": bundled.connector_dir.to_str().unwrap() }
                }]
            })),
        ]);

        let second = setup_codex(
            &idempotent_runner,
            &codex,
            &python,
            &bundled,
            SetupProfile::Default,
            false,
            Duration::from_secs(5),
        )
        .await
        .unwrap();
        assert_eq!(second.outcome, SetupOutcome::AlreadyConfigured);
        assert_eq!(idempotent_runner.calls().len(), 3);
    }

    #[tokio::test]
    async fn detects_cross_form_conflict_and_replaces_only_on_explicit_confirmation() {
        let tmp = TempDir::new().unwrap();
        let bundled = make_bundled_connector(tmp.path());
        let python = make_executable(tmp.path(), "python3", "#!/bin/sh\n");
        let codex = make_executable(tmp.path(), "codex", "#!/bin/sh\n");

        let plugin_mcp = json!({
            "name": "epizen",
            "enabled": true,
            "transport": {
                "type": "stdio",
                "command": "python3",
                "args": ["-I", "/cache/epizen.py"],
                "env": { "PLUGIN_ROOT": "/cache" }
            }
        });
        let plugin_list = json!({
            "installed": [{
                "pluginId": "epizen@epizen-local",
                "name": "epizen",
                "marketplaceName": "epizen-local",
                "installed": true,
                "enabled": true,
                "marketplaceSource": { "sourceType": "local", "source": bundled.connector_dir.to_str().unwrap() }
            }]
        });
        let marketplace_list = json!({
            "marketplaces": [{
                "name": "epizen-local",
                "marketplaceSource": { "sourceType": "local", "source": bundled.connector_dir.to_str().unwrap() }
            }]
        });

        let conflict_runner = FakeCodexRunner::new(vec![
            ok_json(plugin_mcp.clone()),
            ok_json(plugin_list.clone()),
            ok_json(marketplace_list.clone()),
        ]);
        let conflict = setup_codex(
            &conflict_runner,
            &codex,
            &python,
            &bundled,
            SetupProfile::Compact,
            false,
            Duration::from_secs(5),
        )
        .await
        .unwrap();
        assert_eq!(conflict.outcome, SetupOutcome::Conflict);
        assert!(conflict.conflict_detail.unwrap().contains("epizen@epizen-local"));
        assert_eq!(conflict_runner.calls().len(), 3);

        let replace_runner = FakeCodexRunner::new(vec![
            ok_json(plugin_mcp),
            ok_json(plugin_list),
            ok_json(marketplace_list),
            ok_json(json!({ "pluginId": "epizen@epizen-local" })),
            ok_json(json!({ "marketplaceName": "epizen-local" })),
            ok_text("Added global MCP server 'epizen'."),
        ]);
        let replaced = setup_codex(
            &replace_runner,
            &codex,
            &python,
            &bundled,
            SetupProfile::Compact,
            true,
            Duration::from_secs(5),
        )
        .await
        .unwrap();
        assert_eq!(replaced.outcome, SetupOutcome::Replaced);
        let calls = replace_runner.calls();
        assert_eq!(calls[3].1, vec!["plugin", "remove", "epizen@epizen-local", "--json"]);
        assert_eq!(calls[4].1, vec!["plugin", "marketplace", "remove", "epizen-local", "--json"]);
        assert_eq!(calls[5].1[0..4], ["mcp", "add", "epizen", "--"]);

        let compact_mcp = json!({
            "name": "epizen",
            "enabled": true,
            "transport": {
                "type": "stdio",
                "command": python.to_str().unwrap(),
                "args": ["-I", bundled.adapter_path.to_str().unwrap(), "--profile", "compact"],
                "env": null,
                "env_vars": [],
                "cwd": null
            }
        });
        let conflict_default = FakeCodexRunner::new(vec![
            ok_json(compact_mcp.clone()),
            ok_json(json!({ "installed": [] })),
            ok_json(json!({ "marketplaces": [] })),
        ]);
        let res = setup_codex(
            &conflict_default,
            &codex,
            &python,
            &bundled,
            SetupProfile::Default,
            false,
            Duration::from_secs(5),
        )
        .await
        .unwrap();
        assert_eq!(res.outcome, SetupOutcome::Conflict);
        assert!(res.conflict_detail.unwrap().contains("Compact"));

        let replace_default = FakeCodexRunner::new(vec![
            ok_json(compact_mcp),
            ok_json(json!({ "installed": [] })),
            ok_json(json!({ "marketplaces": [] })),
            ok_text("Removed global MCP server 'epizen'."),
            ok_json(json!({ "marketplaceName": "epizen-local" })),
            ok_json(json!({ "pluginId": "epizen@epizen-local" })),
        ]);
        let res = setup_codex(
            &replace_default,
            &codex,
            &python,
            &bundled,
            SetupProfile::Default,
            true,
            Duration::from_secs(5),
        )
        .await
        .unwrap();
        assert_eq!(res.outcome, SetupOutcome::Replaced);
        let calls = replace_default.calls();
        assert_eq!(calls[3].1, vec!["mcp", "remove", "epizen"]);
        assert_eq!(calls[4].1[0..3], ["plugin", "marketplace", "add"]);
        assert_eq!(calls[5].1, vec!["plugin", "add", "epizen@epizen-local", "--json"]);
    }

    #[tokio::test]
    async fn retries_cleanly_when_marketplace_added_but_plugin_install_failed() {
        let tmp = TempDir::new().unwrap();
        let bundled = make_bundled_connector(tmp.path());
        let python = make_executable(tmp.path(), "python3", "#!/bin/sh\n");
        let codex = make_executable(tmp.path(), "codex", "#!/bin/sh\n");

        let first_runner = FakeCodexRunner::new(vec![
            err_text("Error: No MCP server named 'epizen' found."),
            ok_json(json!({ "installed": [] })),
            ok_json(json!({ "marketplaces": [] })),
            ok_json(json!({ "marketplaceName": "epizen-local", "alreadyAdded": false })),
            err_text("secret-token-should-not-leak: plugin install failed"),
        ]);
        let err = setup_codex(
            &first_runner,
            &codex,
            &python,
            &bundled,
            SetupProfile::Default,
            false,
            Duration::from_secs(5),
        )
        .await
        .unwrap_err();
        assert!(err.contains("Retry"));
        assert!(!err.contains("secret-token-should-not-leak"));

        let retry_runner = FakeCodexRunner::new(vec![
            err_text("Error: No MCP server named 'epizen' found."),
            ok_json(json!({ "installed": [] })),
            ok_json(json!({
                "marketplaces": [{
                    "name": "epizen-local",
                    "root": bundled.connector_dir.to_str().unwrap(),
                    "marketplaceSource": { "sourceType": "local", "source": bundled.connector_dir.to_str().unwrap() }
                }]
            })),
            ok_json(json!({ "pluginId": "epizen@epizen-local" })),
        ]);
        let res = setup_codex(
            &retry_runner,
            &codex,
            &python,
            &bundled,
            SetupProfile::Default,
            false,
            Duration::from_secs(5),
        )
        .await
        .unwrap();
        assert_eq!(res.outcome, SetupOutcome::Configured);
        let calls = retry_runner.calls();
        assert_eq!(calls.len(), 4);
        assert_eq!(calls[3].1, vec!["plugin", "add", "epizen@epizen-local", "--json"]);
    }

    #[tokio::test]
    async fn system_runner_enforces_timeout_output_cap_and_redaction() {
        let tmp = TempDir::new().unwrap();
        let slow_cli = make_executable(
            tmp.path(),
            "fake-slow-codex",
            "#!/bin/sh\nprintf 'TOP_SECRET_STDOUT'\nprintf 'TOP_SECRET_STDERR' >&2\nsleep 10\n",
        );
        let err = SystemCodexRunner
            .run_with_limit(&slow_cli, &[], Duration::from_millis(120), 1024)
            .await
            .unwrap_err();
        assert!(err.contains("too long"));
        assert!(!err.contains("TOP_SECRET_STDOUT"));
        assert!(!err.contains("TOP_SECRET_STDERR"));

        let noisy_cli = make_executable(
            tmp.path(),
            "fake-noisy-codex",
            "#!/bin/sh\nhead -c 4096 /dev/zero | tr '\\0' 'S'\n",
        );
        let err = SystemCodexRunner
            .run_with_limit(&noisy_cli, &[], Duration::from_secs(5), 512)
            .await
            .unwrap_err();
        assert!(err.contains("too much output"));
        assert!(!err.contains("SSSS"));
    }

    #[test]
    fn rejects_unknown_ipc_fields_and_keeps_deterministic_test_stub() {
        let bad = serde_json::from_str::<SetupClientRequest>(
            r#"{"client":"codex","profile":"compact","command":"/bin/sh"}"#,
        );
        assert!(bad.is_err());

        // Unsupported clients (claude-code, chatgpt-local) are rejected at IPC deserialization.
        assert!(serde_json::from_str::<SetupClientRequest>(
            r#"{"client":"claude-code","profile":"compact"}"#
        ).is_err());
        assert!(serde_json::from_str::<SetupClientRequest>(
            r#"{"client":"chatgpt-local","profile":"compact"}"#
        ).is_err());

        for (client, expected_dest) in [
            (SetupClient::Codex, CODEX_DESTINATION),
            (SetupClient::ClaudeDesktop, CLAUDE_DESKTOP_DESTINATION),
            (SetupClient::Cursor, CURSOR_DESTINATION),
        ] {
            let stub = stub_setup_result(SetupClientRequest {
                client,
                profile: SetupProfile::Compact,
                replace: false,
            });
            assert_eq!(stub.outcome, SetupOutcome::Configured);
            assert_eq!(stub.destination, expected_dest);
            assert!(!stub.summary.contains("/Users/"));
        }
    }

    #[tokio::test]
    async fn reports_conflict_for_differently_managed_direct_entry_and_blocks_foreign_plugin() {
        let tmp = TempDir::new().unwrap();
        let bundled = make_bundled_connector(tmp.path());
        let python = make_executable(tmp.path(), "python3", "#!/bin/sh\n");
        let codex = make_executable(tmp.path(), "codex", "#!/bin/sh\n");

        let custom_mcp = json!({
            "name": "epizen",
            "enabled": true,
            "transport": {
                "type": "streamable_http",
                "url": "https://example.invalid/mcp"
            }
        });
        let conflict_runner = FakeCodexRunner::new(vec![
            ok_json(custom_mcp.clone()),
            ok_json(json!({ "installed": [] })),
            ok_json(json!({ "marketplaces": [] })),
        ]);
        let res = setup_codex(
            &conflict_runner,
            &codex,
            &python,
            &bundled,
            SetupProfile::Compact,
            false,
            Duration::from_secs(5),
        )
        .await
        .unwrap();
        assert_eq!(res.outcome, SetupOutcome::Conflict);
        assert!(!res.conflict_detail.unwrap().contains("example.invalid"));

        let replace_runner = FakeCodexRunner::new(vec![
            ok_json(custom_mcp),
            ok_json(json!({ "installed": [] })),
            ok_json(json!({ "marketplaces": [] })),
            ok_text("Removed global MCP server 'epizen'."),
            ok_text("Added global MCP server 'epizen'."),
        ]);
        let replaced = setup_codex(
            &replace_runner,
            &codex,
            &python,
            &bundled,
            SetupProfile::Compact,
            true,
            Duration::from_secs(5),
        )
        .await
        .unwrap();
        assert_eq!(replaced.outcome, SetupOutcome::Replaced);

        let foreign_runner = FakeCodexRunner::new(vec![
            err_text("Error: No MCP server named 'epizen' found."),
            ok_json(json!({
                "installed": [{
                    "pluginId": "epizen@third-party",
                    "name": "epizen",
                    "marketplaceName": "third-party",
                    "installed": true,
                    "enabled": true
                }]
            })),
            ok_json(json!({ "marketplaces": [] })),
        ]);
        let err = setup_codex(
            &foreign_runner,
            &codex,
            &python,
            &bundled,
            SetupProfile::Compact,
            true,
            Duration::from_secs(5),
        )
        .await
        .unwrap_err();
        assert!(err.contains("different marketplace"));
        assert!(!err.contains("third-party"));
        assert_eq!(foreign_runner.calls().len(), 3);
    }

    // -----------------------------------------------------------------------
    // Claude Desktop & Cursor atomic JSON tests
    // -----------------------------------------------------------------------

    fn backup_files_in(dir: &Path, prefix: &str) -> Vec<PathBuf> {
        fs::read_dir(dir)
            .unwrap()
            .filter_map(|entry| entry.ok().map(|e| e.path()))
            .filter(|path| {
                path.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|name| name.starts_with(prefix))
            })
            .collect()
    }

    #[tokio::test]
    async fn json_creates_missing_parent_dirs_and_file_and_is_idempotent() {
        let tmp = TempDir::new().unwrap();
        let home = tmp.path().join("home");
        fs::create_dir(&home).unwrap();
        let bundled = make_bundled_connector(tmp.path());
        let python = make_executable(tmp.path(), "python3", "#!/bin/sh\n");

        // Claude Desktop: creates nested missing parent directories and file.
        let res = setup_json_client(
            SetupClient::ClaudeDesktop,
            &home,
            SetupClient::ClaudeDesktop.json_components().unwrap(),
            &python,
            &bundled,
            SetupProfile::Compact,
            false,
        )
        .await
        .unwrap();
        assert_eq!(res.outcome, SetupOutcome::Configured);
        assert_eq!(res.destination, CLAUDE_DESKTOP_DESTINATION);
        assert_eq!(res.backup_created, None);

        let claude_path = home.join("Library/Application Support/Claude/claude_desktop_config.json");
        let parsed: Value = serde_json::from_slice(&fs::read(&claude_path).unwrap()).unwrap();
        assert_eq!(parsed["mcpServers"]["epizen"]["command"], python.to_str().unwrap());
        assert_eq!(
            parsed["mcpServers"]["epizen"]["args"],
            json!(["-I", bundled.adapter_path.to_str().unwrap(), "--profile", "compact"])
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&claude_path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }

        // Second identical call is idempotent and writes no backup.
        let second = setup_json_client(
            SetupClient::ClaudeDesktop,
            &home,
            CLAUDE_DESKTOP_COMPONENTS,
            &python,
            &bundled,
            SetupProfile::Compact,
            false,
        )
        .await
        .unwrap();
        assert_eq!(second.outcome, SetupOutcome::AlreadyConfigured);
        assert_eq!(second.backup_created, None);
        assert!(backup_files_in(claude_path.parent().unwrap(), "claude_desktop_config.json.epizen-backup-").is_empty());

        // Cursor: existing parent dir, missing mcp.json, Default profile (no --profile compact).
        fs::create_dir(home.join(".cursor")).unwrap();
        assert_eq!(SetupClient::Codex.json_components(), None);
        assert_eq!(SetupClient::Cursor.json_components(), Some(CURSOR_COMPONENTS));

        let cursor_res = setup_json_client(
            SetupClient::Cursor,
            &home,
            SetupClient::Cursor.json_components().unwrap(),
            &python,
            &bundled,
            SetupProfile::Default,
            false,
        )
        .await
        .unwrap();
        assert_eq!(cursor_res.outcome, SetupOutcome::Configured);
        assert_eq!(cursor_res.destination, CURSOR_DESTINATION);
        let cursor_path = home.join(".cursor/mcp.json");
        let cursor_json: Value = serde_json::from_slice(&fs::read(&cursor_path).unwrap()).unwrap();
        assert_eq!(
            cursor_json["mcpServers"]["epizen"]["args"],
            json!(["-I", bundled.adapter_path.to_str().unwrap()])
        );

        // Missing interpreter / adapter rejects before creating directories or files.
        let clean_home = tmp.path().join("clean-home");
        fs::create_dir(&clean_home).unwrap();
        let err = setup_json_client(
            SetupClient::Cursor,
            &clean_home,
            CURSOR_COMPONENTS,
            Path::new("python3"),
            &bundled,
            SetupProfile::Compact,
            false,
        )
        .await
        .unwrap_err();
        assert!(err.contains("absolute"));
        assert!(!clean_home.join(".cursor").exists());

        let missing_bundle = BundledConnector::from_dir(tmp.path().join("no-connector"));
        let err = setup_json_client(
            SetupClient::ClaudeDesktop,
            &clean_home,
            CLAUDE_DESKTOP_COMPONENTS,
            &python,
            &missing_bundle,
            SetupProfile::Compact,
            false,
        )
        .await
        .unwrap_err();
        assert!(err.contains("bundled"));
        assert!(!clean_home.join("Library").exists());
    }

    #[tokio::test]
    async fn json_preserves_unrelated_keys_permissions_and_creates_private_backup_on_update_and_replace() {
        let tmp = TempDir::new().unwrap();
        let home = tmp.path().join("home");
        fs::create_dir_all(home.join(".cursor")).unwrap();
        let bundled = make_bundled_connector(tmp.path());
        let python = make_executable(tmp.path(), "python3", "#!/bin/sh\n");

        let cursor_path = home.join(".cursor/mcp.json");
        let initial = r#"{
  "theme": "dark",
  "mcpServers": {
    "other": { "command": "/usr/local/bin/other", "args": ["--flag"] }
  }
}
"#;
        fs::write(&cursor_path, initial).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&cursor_path, fs::Permissions::from_mode(0o640)).unwrap();
        }

        // Adding epizen to existing file preserves unrelated keys, permissions, and backs up privately.
        let added = setup_json_client(
            SetupClient::Cursor,
            &home,
            CURSOR_COMPONENTS,
            &python,
            &bundled,
            SetupProfile::Default,
            false,
        )
        .await
        .unwrap();
        assert_eq!(added.outcome, SetupOutcome::Configured);
        assert_eq!(added.backup_created, Some(true));

        let after_add: Value = serde_json::from_slice(&fs::read(&cursor_path).unwrap()).unwrap();
        assert_eq!(after_add["theme"], "dark");
        assert_eq!(after_add["mcpServers"]["other"]["command"], "/usr/local/bin/other");
        assert_eq!(after_add["mcpServers"]["epizen"]["args"].as_array().unwrap().len(), 2);

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&cursor_path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o640);
        }

        let backups = backup_files_in(cursor_path.parent().unwrap(), "mcp.json.epizen-backup-");
        assert_eq!(backups.len(), 1);
        assert_eq!(fs::read_to_string(&backups[0]).unwrap(), initial);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let bmode = fs::metadata(&backups[0]).unwrap().permissions().mode() & 0o777;
            assert_eq!(bmode, 0o600);
        }

        // Switching to Compact without replace returns Conflict and leaves file & backup count untouched.
        let bytes_before_conflict = fs::read(&cursor_path).unwrap();
        let conflict = setup_json_client(
            SetupClient::Cursor,
            &home,
            CURSOR_COMPONENTS,
            &python,
            &bundled,
            SetupProfile::Compact,
            false,
        )
        .await
        .unwrap();
        assert_eq!(conflict.outcome, SetupOutcome::Conflict);
        assert!(conflict.conflict_detail.is_some());
        assert_eq!(fs::read(&cursor_path).unwrap(), bytes_before_conflict);
        assert_eq!(backup_files_in(cursor_path.parent().unwrap(), "mcp.json.epizen-backup-").len(), 1);

        // Explicit replace updates only mcpServers.epizen and saves a second private backup.
        let replaced = setup_json_client(
            SetupClient::Cursor,
            &home,
            CURSOR_COMPONENTS,
            &python,
            &bundled,
            SetupProfile::Compact,
            true,
        )
        .await
        .unwrap();
        assert_eq!(replaced.outcome, SetupOutcome::Replaced);
        assert_eq!(replaced.backup_created, Some(true));
        let after_replace: Value = serde_json::from_slice(&fs::read(&cursor_path).unwrap()).unwrap();
        assert_eq!(after_replace["theme"], "dark");
        assert_eq!(after_replace["mcpServers"]["other"]["command"], "/usr/local/bin/other");
        assert_eq!(after_replace["mcpServers"]["epizen"]["args"][3], "compact");
        assert_eq!(backup_files_in(cursor_path.parent().unwrap(), "mcp.json.epizen-backup-").len(), 2);
    }

    #[tokio::test]
    async fn json_rejects_malformed_duplicate_keys_and_wrong_shapes_without_overwriting() {
        let tmp = TempDir::new().unwrap();
        let home = tmp.path().join("home");
        fs::create_dir_all(home.join(".cursor")).unwrap();
        let bundled = make_bundled_connector(tmp.path());
        let python = make_executable(tmp.path(), "python3", "#!/bin/sh\n");
        let cursor_path = home.join(".cursor/mcp.json");

        let bad_cases = [
            ("{ \"secret\": \"DO_NOT_LEAK\", ", "not valid JSON"),
            ("", "not valid JSON"),
            ("{\"a\":1}{\"b\":2}", "not valid JSON"),
            ("{\"mcpServers\":{},\"mcpServers\":{}}", "duplicate JSON keys"),
            ("{\"mcpServers\":{\"epizen\":{},\"epizen\":{}}}", "duplicate JSON keys"),
            ("[\"not-an-object\"]", "JSON object at the top level"),
            ("{\"mcpServers\":[\"wrong-shape\"]}", "mcpServers field must be a JSON object"),
            ("{\"mcpServers\":null}", "mcpServers field must be a JSON object"),
        ];

        for (content, expected_msg) in bad_cases {
            fs::write(&cursor_path, content).unwrap();
            let err = setup_json_client(
                SetupClient::Cursor,
                &home,
                CURSOR_COMPONENTS,
                &python,
                &bundled,
                SetupProfile::Compact,
                true,
            )
            .await
            .unwrap_err();
            assert!(err.contains(expected_msg), "expected {expected_msg:?} in {err:?}");
            assert!(!err.contains("DO_NOT_LEAK"));
            assert_eq!(fs::read_to_string(&cursor_path).unwrap(), content);
            assert!(backup_files_in(cursor_path.parent().unwrap(), "mcp.json.epizen-backup-").is_empty());
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn json_rejects_target_and_parent_symlinks_without_modifying_target() {
        use std::os::unix::fs::symlink;

        let tmp = TempDir::new().unwrap();
        let home = tmp.path().join("home");
        fs::create_dir_all(home.join(".cursor")).unwrap();
        let bundled = make_bundled_connector(tmp.path());
        let python = make_executable(tmp.path(), "python3", "#!/bin/sh\n");

        // 1. Target file is a symlink.
        let outside = tmp.path().join("outside.json");
        fs::write(&outside, "{\"untouched\":true}\n").unwrap();
        let cursor_path = home.join(".cursor/mcp.json");
        symlink(&outside, &cursor_path).unwrap();

        let err = setup_json_client(
            SetupClient::Cursor,
            &home,
            CURSOR_COMPONENTS,
            &python,
            &bundled,
            SetupProfile::Compact,
            true,
        )
        .await
        .unwrap_err();
        assert!(err.contains("symbolic link"));
        assert_eq!(fs::read_to_string(&outside).unwrap(), "{\"untouched\":true}\n");

        // 2. Parent directory is a symlink.
        let outside_dir = tmp.path().join("outside-claude-dir");
        fs::create_dir(&outside_dir).unwrap();
        fs::create_dir_all(home.join("Library/Application Support")).unwrap();
        symlink(&outside_dir, home.join("Library/Application Support/Claude")).unwrap();

        let err = setup_json_client(
            SetupClient::ClaudeDesktop,
            &home,
            CLAUDE_DESKTOP_COMPONENTS,
            &python,
            &bundled,
            SetupProfile::Compact,
            true,
        )
        .await
        .unwrap_err();
        assert!(err.contains("symbolic link"));
        assert!(!outside_dir.join("claude_desktop_config.json").exists());
    }

    #[tokio::test]
    async fn json_rolls_back_cleanly_on_failed_write_and_serializes_concurrent_calls() {
        let tmp = TempDir::new().unwrap();
        let home = tmp.path().join("home");
        fs::create_dir_all(home.join(".cursor")).unwrap();
        let bundled = make_bundled_connector(tmp.path());
        let python = make_executable(tmp.path(), "python3", "#!/bin/sh\n");

        let cursor_path = home.join(".cursor/mcp.json");
        let original = "{\n  \"keep\": 42\n}\n";
        fs::write(&cursor_path, original).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&cursor_path, fs::Permissions::from_mode(0o644)).unwrap();
        }

        // Simulated write failure before atomic rename leaves original intact and no temp files.
        let err = setup_json_client_with_hook(
            SetupClient::Cursor,
            &home,
            CURSOR_COMPONENTS,
            &python,
            &bundled,
            SetupProfile::Compact,
            false,
            JsonWriteHook::FailBeforeRename,
        )
        .await
        .unwrap_err();
        assert!(err.contains("Simulated failure"));
        assert_eq!(fs::read_to_string(&cursor_path).unwrap(), original);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&cursor_path).unwrap().permissions().mode() & 0o777, 0o644);
        }
        assert!(backup_files_in(cursor_path.parent().unwrap(), ".epizen-mcp-tmp-").is_empty());

        // Concurrent calls on the same target serialize cleanly without corruption.
        let tasks = (0..6).map(|_| {
            let home = home.clone();
            let python = python.clone();
            let bundled = bundled.clone();
            tokio::spawn(async move {
                setup_json_client(
                    SetupClient::Cursor,
                    &home,
                    CURSOR_COMPONENTS,
                    &python,
                    &bundled,
                    SetupProfile::Compact,
                    false,
                )
                .await
            })
        });

        let mut configured = 0usize;
        let mut already = 0usize;
        for task in tasks {
            let res = task.await.unwrap().unwrap();
            match res.outcome {
                SetupOutcome::Configured => configured += 1,
                SetupOutcome::AlreadyConfigured => already += 1,
                other => panic!("unexpected concurrent outcome: {other:?}"),
            }
        }
        assert_eq!(configured, 1);
        assert_eq!(already, 5);
        let final_json: Value = serde_json::from_slice(&fs::read(&cursor_path).unwrap()).unwrap();
        assert_eq!(final_json["keep"], 42);
        assert_eq!(final_json["mcpServers"]["epizen"]["args"][3], "compact");
    }
}
