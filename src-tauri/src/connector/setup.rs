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

#![cfg_attr(feature = "e2e", allow(dead_code))]

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    future::Future,
    path::{Path, PathBuf},
    pin::Pin,
    process::Stdio,
    sync::LazyLock,
    time::Duration,
};
use tauri::{AppHandle, Manager, WebviewWindow};
use tokio::{io::AsyncReadExt, process::Command, sync::Mutex as AsyncMutex};

const CODEX_DESTINATION: &str = "Codex CLI (~/.codex)";
const CODEX_SERVER_NAME: &str = "epizen";
const CODEX_MARKETPLACE_NAME: &str = "epizen-local";
const CODEX_PLUGIN_ID: &str = "epizen@epizen-local";
#[cfg_attr(any(test, feature = "e2e"), allow(dead_code))]
const COMMAND_TIMEOUT: Duration = Duration::from_secs(20);
#[cfg_attr(any(test, feature = "e2e"), allow(dead_code))]
const MAX_COMMAND_OUTPUT: u64 = 256 * 1024;

#[cfg(not(any(test, feature = "e2e")))]
static CODEX_SETUP_LOCK: LazyLock<AsyncMutex<()>> = LazyLock::new(|| AsyncMutex::new(()));
#[cfg(any(test, feature = "e2e"))]
#[allow(dead_code)]
static CODEX_SETUP_LOCK: LazyLock<AsyncMutex<()>> = LazyLock::new(|| AsyncMutex::new(()));

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum SetupClient {
    Codex,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SetupProfile {
    Default,
    Compact,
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

    fn validate_for_compact(&self) -> Result<(), String> {
        if !self.adapter_path.is_absolute() || !self.adapter_path.is_file() {
            return Err("Couldn’t find Epizen’s bundled MCP adapter in this app package. Reinstall Epizen or use Copy command.".to_owned());
        }
        Ok(())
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
        return Err(format!("Couldn’t verify the local {label} executable. Check your installation or use Copy command."));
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
        .ok_or_else(|| "Couldn’t find a local python3 executable on this Mac. Install Python 3 or use Copy command.".to_owned())
}

#[cfg_attr(any(test, feature = "e2e"), allow(dead_code))]
fn resolve_bundled_connector(app: &AppHandle) -> Result<BundledConnector, String> {
    let connector_dir = app
        .path()
        .resolve("connector", tauri::path::BaseDirectory::Resource)
        .map_err(|_| "Couldn’t locate Epizen’s bundled connector resources. Reinstall Epizen or use Copy command.".to_owned())?;
    Ok(BundledConnector::from_dir(connector_dir))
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
    env: Option<serde_json::Map<String, Value>>,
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

#[cfg(any(test, feature = "e2e"))]
fn stub_setup_result(request: SetupClientRequest) -> SetupClientResult {
    let outcome = if request.replace {
        SetupOutcome::Replaced
    } else {
        SetupOutcome::Configured
    };
    let summary = match request.profile {
        SetupProfile::Compact => "Set up Epizen’s Compact (3-tool) profile in Codex.",
        SetupProfile::Default => "Installed Epizen’s Default plugin (epizen@epizen-local) in Codex.",
    };
    SetupClientResult {
        client: request.client,
        profile: request.profile,
        outcome,
        destination: CODEX_DESTINATION.to_owned(),
        summary: summary.to_owned(),
        restart_hint: Some("Restart Codex to load Epizen.".to_owned()),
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
        let _guard = CODEX_SETUP_LOCK.lock().await;
        let bundled = resolve_bundled_connector(window.app_handle())?;
        let codex_bin = crate::assistant::codex::discover_executable().ok_or_else(|| {
            "Install Codex CLI, then try again or use Copy command.".to_owned()
        })?;
        let python_path = discover_python()?;
        match request.client {
            SetupClient::Codex => {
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
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{
        collections::VecDeque,
        sync::Mutex,
    };
    use tempfile::TempDir;

    struct FakeCodexRunner {
        calls: Mutex<Vec<(PathBuf, Vec<String>)>>,
        responses: Mutex<VecDeque<Result<CommandOutput, String>>>,
    }

    impl FakeCodexRunner {
        fn new(responses: Vec<Result<CommandOutput, String>>) -> Self {
            Self {
                calls: Mutex::new(Vec::new()),
                responses: Mutex::new(VecDeque::from(responses)),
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

        // Second call sees identical Compact registration -> idempotent success, no mutations.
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

        // Idempotence: when epizen@epizen-local is installed, `codex mcp get epizen --json`
        // also reports the plugin-provided MCP entry with PLUGIN_ROOT in env.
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

        // 1. Default plugin installed -> requesting Compact returns Conflict without mutations.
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

        // 2. Explicit replace removes plugin + marketplace, then adds Compact.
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

        // 3. Compact installed -> requesting Default returns Conflict, then replace switches cleanly.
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

        // Attempt 1: marketplace add succeeds, plugin add fails.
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

        // Attempt 2 (retry with replace = false): detects matching marketplace and completes step 2 only.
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

        let req = SetupClientRequest {
            client: SetupClient::Codex,
            profile: SetupProfile::Compact,
            replace: false,
        };
        let stub = stub_setup_result(req);
        assert_eq!(stub.outcome, SetupOutcome::Configured);
        assert_eq!(stub.destination, CODEX_DESTINATION);
        assert!(!stub.summary.contains("/Users/"));
    }

    #[tokio::test]
    async fn reports_conflict_for_differently_managed_direct_entry_and_blocks_foreign_plugin() {
        let tmp = TempDir::new().unwrap();
        let bundled = make_bundled_connector(tmp.path());
        let python = make_executable(tmp.path(), "python3", "#!/bin/sh\n");
        let codex = make_executable(tmp.path(), "codex", "#!/bin/sh\n");

        // Differently managed direct entry (remote URL transport) -> conflict, then replace.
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

        // Foreign marketplace plugin named `epizen` -> rejected without passing untrusted name to CLI.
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
}
