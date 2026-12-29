//! The app's own settings: the last vault opened and how periodic notes are named. They live
//! in a JSON file in the app's config folder, never in the vault, so a vault stays plain
//! Markdown that only Obsidian's own files sit beside.

mod vaults;
#[cfg(target_os = "macos")]
mod projects;

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct FileStamp {
    mtime_secs: u64,
    mtime_nanos: u32,
    size: u64,
    #[cfg(unix)]
    ino: u64,
}

impl FileStamp {
    pub(crate) fn of(path: &Path) -> Option<Self> {
        let meta = fs::metadata(path).ok()?;
        let dur = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .unwrap_or_default();
        #[cfg(unix)]
        let ino = std::os::unix::fs::MetadataExt::ino(&meta);
        Some(Self {
            mtime_secs: dur.as_secs(),
            mtime_nanos: dur.subsec_nanos(),
            size: meta.len(),
            #[cfg(unix)]
            ino,
        })
    }
}

type CachedSettings = Option<(Option<FileStamp>, Map<String, Value>)>;

pub struct Settings {
    file: PathBuf,
    /// One update at a time, so two merges can't drop each other's keys.
    lock: Mutex<()>,
    cache: Mutex<CachedSettings>,
    assistant_actions_cache: Mutex<Option<(Option<FileStamp>, Value)>>,
}

const LAST_VAULT: &str = "lastVault";
const CAPTURE_SETTINGS: &str = "capture";

fn default_true() -> bool {
    true
}

/// Capture preferences stored under `"capture"` in `settings.json`.
/// Missing keys default to `true` for backward compatibility with older settings files.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureSettings {
    #[serde(default = "default_true")]
    pub fetch_youtube_metadata: bool,
}

impl Default for CaptureSettings {
    fn default() -> Self {
        Self {
            fetch_youtube_metadata: true,
        }
    }
}

impl Settings {
    pub fn forget_wallpaper(&self, id: &str) -> io::Result<()> {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let _file_lock = self.lock_settings_file()?;
        let mut settings = self.read_settings()?;
        if let Some(appearance) = settings.get_mut("appearance").and_then(Value::as_object_mut)
            && appearance.get("wallpaper").and_then(Value::as_str) == Some(id)
        {
            appearance.remove("wallpaper");
            self.save(&settings)?;
        }
        Ok(())
    }

    pub fn assistant_runtime_dir(&self) -> PathBuf { self.file.with_file_name("assistant-runtime") }
    pub fn new(dir: impl AsRef<Path>) -> Self {
        Self {
            file: dir.as_ref().join("settings.json"),
            lock: Mutex::new(()),
            cache: Mutex::new(None),
            assistant_actions_cache: Mutex::new(None),
        }
    }

    /// Startup can show defaults while a file is unavailable. Writers must read it successfully.
    pub fn load(&self) -> Map<String, Value> {
        self.read_settings().unwrap_or_default()
    }

    fn read_settings(&self) -> io::Result<Map<String, Value>> {
        let stamp = FileStamp::of(&self.file);
        {
            let cache = self.cache.lock().unwrap_or_else(|e| e.into_inner());
            if let Some((cached_stamp, cached_map)) = cache.as_ref()
                && *cached_stamp == stamp
            {
                return Ok(cached_map.clone());
            }
        }
        let parsed = match fs::read(&self.file) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|error| io::Error::new(
                io::ErrorKind::InvalidData,
                format!("Could not read settings.json. Restore a valid settings file before saving changes. {error}"),
            ))?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => Map::new(),
            Err(error) => return Err(error),
        };
        let fresh_stamp = FileStamp::of(&self.file);
        *self.cache.lock().unwrap_or_else(|e| e.into_inner()) = Some((fresh_stamp, parsed.clone()));
        Ok(parsed)
    }

    // Other Epizen processes can share this config directory. Lock a stable file because
    // saving atomically replaces settings.json and therefore changes its inode.
    fn lock_settings_file(&self) -> io::Result<fs::File> {
        fs::create_dir_all(self.file.parent().unwrap_or(Path::new(".")))?;
        let lock = fs::File::options().read(true).write(true).create(true).truncate(false)
            .open(self.file.with_extension("lock"))?;
        lock.lock()?;
        Ok(lock)
    }

    /// Merges `patch` into the settings by top-level key; a `null` value removes the key.
    pub fn update(&self, patch: Map<String, Value>) -> io::Result<Map<String, Value>> {
        self.merge(patch, false)
    }

    fn merge(&self, patch: Map<String, Value>, opening_vault: bool) -> io::Result<Map<String, Value>> {
        let _guard = self
            .lock
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let _file_lock = self.lock_settings_file()?;
        let mut settings = match self.read_settings() {
            Ok(settings) => settings,
            // Explicitly picking a vault can recover from malformed JSON. Keep its bytes first.
            Err(error) if opening_vault && error.kind() == io::ErrorKind::InvalidData => {
                let dir = self.file.parent().unwrap_or(Path::new("."));
                let mut backup = tempfile::Builder::new().prefix("settings-recovery-")
                    .suffix(".json").tempfile_in(dir)?;
                io::copy(&mut fs::File::open(&self.file)?, &mut backup)?;
                backup.as_file().sync_all()?;
                backup.keep()?;
                Map::new()
            }
            Err(error) => return Err(error),
        };
        let before = settings.clone();
        if let Some(root) = patch.get(LAST_VAULT).and_then(Value::as_str) {
            vaults::remember(&mut settings, root);
        }
        if let Some(workspace) = patch.get("workspace")
            && let Some(root) = workspace["vault"].as_str()
        {
            let collection = settings.entry("workspaceByVault").or_insert_with(|| Value::Object(Map::new()));
            if let Some(collection) = collection.as_object_mut() {
                collection.insert(root.into(), workspace.clone());
            }
        }
        for (key, value) in patch {
            if value.is_null() {
                settings.remove(&key);
            } else {
                settings.insert(key, value);
            }
        }
        if settings != before || !self.file.exists() {
            self.save(&settings)?;
        }
        Ok(settings)
    }

    /// Keys only the backend sets: the page may not choose the folder the app opens.
    pub fn is_private(key: &str) -> bool {
        vaults::private(key)
    }

    pub fn last_vault(&self) -> Option<PathBuf> {
        self.load().get(LAST_VAULT)?.as_str().map(PathBuf::from)
    }

    pub fn capture_settings(&self) -> CaptureSettings {
        self.load()
            .get(CAPTURE_SETTINGS)
            .cloned()
            .and_then(|value| serde_json::from_value(value).ok())
            .unwrap_or_default()
    }

    pub fn set_last_vault(&self, path: &Path) -> io::Result<()> {
        let value = Value::String(path.to_string_lossy().into_owned());
        self.merge(Map::from_iter([(LAST_VAULT.to_owned(), value)]), true)
            .map(|_| ())
    }

    /// The app configuration directory (isolated by `EPIZEN_CONFIG_DIR` in tests).
    pub fn config_dir(&self) -> PathBuf {
        self.file.parent().unwrap_or(Path::new(".")).to_path_buf()
    }

    /// Resolve the config location before creating app-owned media or per-vault XP rules.
    pub fn directory_outside_vault(&self, root: &str) -> io::Result<PathBuf> {
        if root.is_empty() || root.len() > 4096 { return Err(io::Error::other("Invalid vault identifier.")); }
        let vault_root = Path::new(root).canonicalize()?;
        if !vault_root.is_dir() { return Err(io::Error::other("The vault is unavailable.")); }
        let parent = self.file.parent().unwrap_or(Path::new("."));
        // Resolve existing ancestors before creating anything, including a missing config folder.
        let mut existing = parent;
        let mut missing = Vec::new();
        while !existing.exists() {
            missing.push(existing.file_name().ok_or_else(|| io::Error::other("Invalid settings location."))?.to_owned());
            existing = existing.parent().ok_or_else(|| io::Error::other("Invalid settings location."))?;
        }
        let mut resolved = existing.canonicalize()?;
        for component in missing.iter().rev() { resolved.push(component); }
        if resolved.starts_with(&vault_root) { return Err(io::Error::other("Keep Epizen settings outside the vault.")); }
        Ok(resolved)
    }

    fn reward_location(&self, root: &str) -> io::Result<(PathBuf, String)> {
        Ok((self.directory_outside_vault(root)?, format!("xp-rules-{:x}.md", Sha256::digest(self.vault_storage(root).as_bytes()))))
    }

    fn reward_document(&self, root: &str) -> io::Result<Option<(u64, Value, String)>> {
        let (parent, name) = self.reward_location(root)?;
        match fs::symlink_metadata(parent.join(&name)) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error),
            Ok(metadata) if metadata.file_type().is_symlink() || !metadata.is_file() => return Err(io::Error::other("The XP settings file is not a regular file.")),
            Ok(metadata) if metadata.len() > 20 * 1024 * 1024 => return Err(io::Error::other("The XP settings history is too large to open safely.")),
            Ok(_) => {},
        }
        let vault = crate::Vault::open(&parent).map_err(io::Error::other)?;
        let text = vault.read_note(&name).map_err(io::Error::other)?;
        if text.len() > 20 * 1024 * 1024 { return Err(io::Error::other("The XP settings history is too large to open safely.")); }
        let parsed: Value = serde_json::from_str(&text).map_err(|_| io::Error::other("The XP settings could not be read. The original file has not been changed."))?;
        let revision = parsed.get("revision").and_then(Value::as_u64).filter(|number| *number > 0).ok_or_else(|| io::Error::other("The XP settings revision is invalid. The original file has not been changed."))?;
        let state = parsed.get("state").filter(|value| value.is_object()).ok_or_else(|| io::Error::other("The XP settings are invalid. The original file has not been changed."))?.clone();
        Ok(Some((revision, state, text)))
    }

    pub fn reward_settings(&self, root: &str) -> io::Result<Option<Value>> {
        self.reward_document(root).map(|document| document.map(|(revision, state, _)| serde_json::json!({ "revision": revision, "state": state })))
    }

    /// Revision-checked, no-clobber creation and conditional atomic replacement. Retrying a
    /// completed save is safe: the same state returns its existing revision without writing.
    pub fn save_reward_settings(&self, root: &str, expected: u64, state: &Value) -> io::Result<u64> {
        self.save_reward_settings_with(root, expected, state, || {})
    }

    fn save_reward_settings_with(&self, root: &str, expected: u64, state: &Value, before_write: impl FnOnce()) -> io::Result<u64> {
        if !state.is_object() || state.get("version").and_then(Value::as_u64) != Some(1) { return Err(io::Error::other("These XP rules need a different version of Epizen. They have not been replaced.")); }
        let current = self.reward_document(root)?;
        if let Some((revision, previous, _)) = &current {
            if previous.get("version").and_then(Value::as_u64) != Some(1) { return Err(io::Error::other("These XP rules need a different version of Epizen. They have not been replaced.")); }
            if previous == state { return Ok(*revision); }
        }
        let revision = current.as_ref().map_or(0, |(revision, _, _)| *revision);
        if revision != expected { return Err(io::Error::other("XP settings changed in another window. Your draft has been retained.")); }
        let next = revision.checked_add(1).ok_or_else(|| io::Error::other("XP settings revision overflow."))?;
        let text = serde_json::to_string_pretty(&serde_json::json!({ "revision": next, "state": state }))?;
        if text.len() > 20 * 1024 * 1024 { return Err(io::Error::other("The XP settings history is too large. Export your draft before making changes.")); }
        let (parent, name) = self.reward_location(root)?;
        fs::create_dir_all(&parent)?;
        // Re-check after creation so a settings folder inside the vault cannot be used.
        self.reward_location(root)?;
        let vault = crate::Vault::open(parent).map_err(io::Error::other)?;
        before_write();
        match current {
            Some((_, _, previous)) => vault.write_note(&name, &text, &previous),
            None => vault.create_note(&name, &text),
        }.map_err(|error| io::Error::other(format!("XP settings were not saved: {error}")))?;
        Ok(next)
    }

    /// Assistant action receipts are kept outside the vault. Corruption must block actions,
    /// never silently erase the evidence that a write may already have happened.
    pub fn assistant_actions(&self) -> io::Result<Value> {
        let path = self.file.with_file_name("assistant-actions.json");
        let stamp = FileStamp::of(&path);
        {
            let cache = self.assistant_actions_cache.lock().unwrap_or_else(|p| p.into_inner());
            if let Some((cached_stamp, cached_value)) = cache.as_ref()
                && *cached_stamp == stamp
            {
                return Ok(cached_value.clone());
            }
        }
        let value = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(io::Error::other)?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => Value::Array(vec![]),
            Err(error) => return Err(error),
        };
        let fresh_stamp = FileStamp::of(&path);
        *self.assistant_actions_cache.lock().unwrap_or_else(|p| p.into_inner()) = Some((fresh_stamp, value.clone()));
        Ok(value)
    }

    pub fn save_assistant_actions(&self, value: &Value) -> io::Result<()> {
        let _guard = self.lock.lock().unwrap_or_else(|p| p.into_inner());
        let _file_lock = self.lock_settings_file()?;
        let path = self.file.with_file_name("assistant-actions.json");
        let dir = path.parent().unwrap_or(Path::new("."));
        fs::create_dir_all(dir)?;
        let temp = path.with_extension(format!("{}.tmp", std::process::id()));
        let mut file = fs::File::create(&temp)?;
        file.write_all(&serde_json::to_vec(value)?)?;
        crate::vault::barrier_sync(&file)?;
        drop(file);
        fs::rename(&temp, &path)?;
        crate::vault::sync_parent_dir(&path);
        let fresh_stamp = FileStamp::of(&path);
        *self.assistant_actions_cache.lock().unwrap_or_else(|p| p.into_inner()) = Some((fresh_stamp, value.clone()));
        Ok(())
    }

    #[cfg(feature = "e2e")]
    pub fn fixture_export_folder(&self) -> io::Result<PathBuf> {
        let folder = self.file.parent().unwrap_or(Path::new(".")).join("exports"); fs::create_dir_all(&folder)?; Ok(folder)
    }

    /// Written beside the file and renamed over it, so a crash never leaves half a file.
    fn save(&self, settings: &Map<String, Value>) -> io::Result<()> {
        let dir = self.file.parent().unwrap_or(Path::new("."));
        fs::create_dir_all(dir)?;
        let temp = self
            .file
            .with_extension(format!("json.{}.tmp", std::process::id()));
        let mut file = fs::File::create(&temp)?;
        file.write_all(&serde_json::to_vec(settings)?)?;
        crate::vault::barrier_sync(&file)?;
        drop(file);
        fs::rename(&temp, &self.file)?;
        crate::vault::sync_parent_dir(&self.file);
        let fresh_stamp = FileStamp::of(&self.file);
        *self.cache.lock().unwrap_or_else(|e| e.into_inner()) = Some((fresh_stamp, settings.clone()));
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn object(value: Value) -> Map<String, Value> {
        match value {
            Value::Object(map) => map,
            _ => panic!("not an object"),
        }
    }

    #[test]
    fn reward_settings_are_scoped_revision_checked_and_idempotent() {
        let dir = tempfile::tempdir().unwrap();
        let first = dir.path().join("first"); let second = dir.path().join("second");
        fs::create_dir_all(&first).unwrap(); fs::create_dir_all(&second).unwrap();
        let first = first.canonicalize().unwrap().to_string_lossy().into_owned();
        let second = second.canonicalize().unwrap().to_string_lossy().into_owned();
        let settings = Settings::new(dir.path().join("config"));
        let initial = json!({"version":1,"id":"first","policies":[{"id":"initial"}]});
        let changed = json!({"version":1,"id":"first","policies":[{"id":"future"}]});
        assert!(settings.reward_settings(&first).unwrap().is_none());
        assert_eq!(settings.save_reward_settings(&first, 0, &initial).unwrap(), 1);
        assert_eq!(settings.save_reward_settings(&second, 0, &json!({"version":1,"id":"second"})).unwrap(), 1);
        assert_eq!(settings.save_reward_settings(&first, 0, &initial).unwrap(), 1, "a retry must not duplicate a revision");
        assert!(settings.save_reward_settings(&first, 0, &changed).unwrap_err().to_string().contains("draft has been retained"));
        assert_eq!(settings.save_reward_settings(&first, 1, &changed).unwrap(), 2);
        assert_eq!(settings.reward_settings(&first).unwrap().unwrap(), json!({"revision":2,"state":changed}));
        assert_eq!(settings.reward_settings(&second).unwrap().unwrap()["state"]["id"], "second");
    }

    #[test]
    fn competing_reward_saves_preserve_the_winner_and_report_the_conflict() {
        use std::sync::{Arc, Barrier};
        let dir = tempfile::tempdir().unwrap(); let root = dir.path().join("vault"); fs::create_dir(&root).unwrap();
        let root = root.canonicalize().unwrap().to_string_lossy().into_owned();
        let first = Settings::new(dir.path().join("config")); let second = Settings::new(dir.path().join("config"));
        first.save_reward_settings(&root, 0, &json!({"version":1,"value":"original"})).unwrap();
        let barrier = Arc::new(Barrier::new(2));
        let (a, b) = std::thread::scope(|scope| {
            let left_barrier = barrier.clone(); let right_barrier = barrier.clone();
            let left_settings = &first; let right_settings = &second; let root = &root;
            let left = scope.spawn(move || left_settings.save_reward_settings_with(root, 1, &json!({"version":1,"value":"left"}), || { left_barrier.wait(); }));
            let right = scope.spawn(move || right_settings.save_reward_settings_with(root, 1, &json!({"version":1,"value":"right"}), || { right_barrier.wait(); }));
            (left.join().unwrap(), right.join().unwrap())
        });
        assert_ne!(a.is_ok(), b.is_ok());
        let saved = first.reward_settings(&root).unwrap().unwrap();
        assert_eq!(saved["revision"], 2);
        assert_eq!(saved["state"]["value"], if a.is_ok() { "left" } else { "right" });
    }

    #[test]
    fn damaged_or_newer_reward_settings_are_never_replaced_and_other_settings_still_work() {
        let dir = tempfile::tempdir().unwrap(); let root = dir.path().join("vault"); fs::create_dir(&root).unwrap();
        let root = root.canonicalize().unwrap().to_string_lossy().into_owned();
        let settings = Settings::new(dir.path().join("config"));
        settings.save_reward_settings(&root, 0, &json!({"version":1})).unwrap();
        let (parent, name) = settings.reward_location(&root).unwrap(); let path = parent.join(name);
        for original in ["{broken", "{\"revision\":3,\"state\":{\"version\":2,\"future\":true}}"] {
            fs::write(&path, original).unwrap();
            assert!(settings.save_reward_settings(&root, 3, &json!({"version":1})).is_err());
            assert_eq!(fs::read_to_string(&path).unwrap(), original);
            settings.update(object(json!({"theme":"dark"}))).unwrap();
            assert_eq!(settings.load()["theme"], "dark");
        }
    }

    #[test]
    fn refuses_a_settings_location_inside_the_vault_without_creating_anything() {
        let dir = tempfile::tempdir().unwrap(); let root = dir.path().join("vault"); fs::create_dir(&root).unwrap();
        let settings = Settings::new(root.join("not-created"));
        let error = settings.save_reward_settings(&root.canonicalize().unwrap().to_string_lossy(), 0, &json!({"version":1})).unwrap_err();
        assert!(error.to_string().contains("outside the vault"));
        assert!(!root.join("not-created").exists());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_a_symlinked_reward_file_without_touching_the_target_note() {
        let dir = tempfile::tempdir().unwrap(); let root = dir.path().join("vault"); fs::create_dir(&root).unwrap();
        let note = root.join("Keep.md"); fs::write(&note, "Original\n").unwrap();
        let settings = Settings::new(dir.path().join("config"));
        let root = root.canonicalize().unwrap().to_string_lossy().into_owned();
        let (parent, name) = settings.reward_location(&root).unwrap(); fs::create_dir_all(&parent).unwrap();
        std::os::unix::fs::symlink(&note, parent.join(name)).unwrap();
        assert!(settings.save_reward_settings(&root, 0, &json!({"version":1})).is_err());
        assert_eq!(fs::read_to_string(note).unwrap(), "Original\n");
    }

    #[test]
    fn starts_empty_and_merges_updates_by_key() {
        let dir = tempfile::tempdir().unwrap();
        let settings = Settings::new(dir.path().join("config"));
        assert!(settings.load().is_empty());
        assert_eq!(settings.last_vault(), None);

        settings
            .set_last_vault(Path::new("/vaults/sample-vault"))
            .unwrap();
        settings
            .update(object(
                json!({ "periodic": { "day": { "format": "DD.MM.YYYY" } } }),
            ))
            .unwrap();
        assert_eq!(
            settings.last_vault(),
            Some(PathBuf::from("/vaults/sample-vault"))
        );
        assert_eq!(settings.load()["periodic"]["day"]["format"], "DD.MM.YYYY");

        settings
            .update(object(json!({ "lastVault": null })))
            .unwrap();
        assert_eq!(settings.last_vault(), None);
        assert!(settings.load().contains_key("periodic"));
    }

    #[test]
    fn an_appearance_save_preserves_unreadable_settings_and_can_retry_after_recovery() {
        let dir = tempfile::tempdir().unwrap();
        let settings = Settings::new(dir.path());
        let patch = || object(json!({"appearance": {"theme": "Matrix"}}));
        for damaged in ["{ not json", "null", "[]"] {
            fs::write(&settings.file, damaged).unwrap();
            assert_eq!(settings.update(patch()).unwrap_err().kind(), io::ErrorKind::InvalidData);
            assert_eq!(fs::read_to_string(&settings.file).unwrap(), damaged);
        }
        let mut original = object(json!({
            "lastVault": "/demo",
            "vaults": {"/demo": {"complete":true,"plugins":{"timer":true,"calendar":false}}},
            "timer": {"session": {"id": "focus"}},
            "workspace": {"vault":"/demo","tabs":[{"id":1}]},
            "appearance": {"theme":"Nord"}
        }));
        fs::write(&settings.file, serde_json::to_vec(&original).unwrap()).unwrap();
        settings.update(patch()).unwrap();
        original.extend(patch());
        assert_eq!(Settings::new(dir.path()).load(), original);
    }

    #[test]
    fn choosing_a_vault_recovers_from_malformed_settings_and_preserves_the_original() {
        let dir = tempfile::tempdir().unwrap();
        let settings = Settings::new(dir.path());
        fs::write(&settings.file, "{ not json").unwrap();
        assert!(settings.load().is_empty());
        settings.set_last_vault(Path::new("/v")).unwrap();
        assert_eq!(settings.last_vault(), Some(PathBuf::from("/v")));
        let original = fs::read_dir(dir.path()).unwrap().map(|entry| entry.unwrap().path())
            .find(|path| path.file_name().unwrap().to_string_lossy().starts_with("settings-recovery-")).unwrap();
        assert_eq!(fs::read_to_string(original).unwrap(), "{ not json");
    }

    #[test]
    fn independent_settings_handles_merge_concurrent_appearance_and_workspace_saves() {
        let dir = tempfile::tempdir().unwrap();
        let first = Settings::new(dir.path());
        let second = Settings::new(dir.path());
        first.set_last_vault(Path::new("/demo")).unwrap();
        let barrier = std::sync::Barrier::new(2);
        std::thread::scope(|scope| {
            scope.spawn(|| {
                barrier.wait();
                first.update(object(json!({"appearance": {"theme": "Nord"}}))).unwrap();
            });
            barrier.wait();
            second.update(object(json!({"vaults": {"/demo": {"plugins": {"calendar": true}}}}))).unwrap();
        });
        let kept = first.load();
        assert_eq!(kept["lastVault"], "/demo");
        assert_eq!(kept["appearance"]["theme"], "Nord");
        assert_eq!(kept["vaults"]["/demo"]["plugins"]["calendar"], true);
    }

    #[test]
    fn caches_reads_skips_noop_writes_and_invalidates_on_external_change() {
        let dir = tempfile::tempdir().unwrap();
        let settings = Settings::new(dir.path());
        settings.update(object(json!({ "theme": "dark" }))).unwrap();
        let path = dir.path().join("settings.json");
        let stamp_before = FileStamp::of(&path).unwrap();

        // Identical patch must skip rewriting settings.json (inode stays identical!).
        settings.update(object(json!({ "theme": "dark" }))).unwrap();
        assert_eq!(FileStamp::of(&path).unwrap(), stamp_before);
        assert_eq!(settings.load().get("theme"), Some(&json!("dark")));

        // External write invalidates cache immediately via (mtime, ino, size).
        let other = dir.path().join("settings.external.tmp");
        fs::write(&other, br#"{"theme":"light","extra":123}"#).unwrap();
        fs::rename(&other, &path).unwrap();
        assert_eq!(settings.load().get("theme"), Some(&json!("light")));
        assert_eq!(settings.load().get("extra"), Some(&json!(123)));
    }

    #[test]
    fn capture_settings_default_to_true_and_persist_toggle_cleanly() {
        let dir = tempfile::tempdir().unwrap();
        let settings = Settings::new(dir.path());
        // Absent settings.json defaults to enabled.
        assert_eq!(settings.capture_settings(), CaptureSettings { fetch_youtube_metadata: true });

        // Older settings.json without a "capture" object still defaults to enabled.
        settings.update(object(json!({ "theme": "dark" }))).unwrap();
        assert!(settings.capture_settings().fetch_youtube_metadata);

        // Empty "capture" object defaults missing boolean field to true.
        settings.update(object(json!({ "capture": {} }))).unwrap();
        assert!(settings.capture_settings().fetch_youtube_metadata);

        // Explicit false persists and reads back as false.
        settings
            .update(object(json!({ "capture": { "fetchYoutubeMetadata": false } })))
            .unwrap();
        assert!(!settings.capture_settings().fetch_youtube_metadata);

        // Explicit true re-enables.
        settings
            .update(object(json!({ "capture": { "fetchYoutubeMetadata": true } })))
            .unwrap();
        assert!(settings.capture_settings().fetch_youtube_metadata);

        // Malformed "capture" value falls back safely to default true.
        settings.update(object(json!({ "capture": "invalid" }))).unwrap();
        assert!(settings.capture_settings().fetch_youtube_metadata);
    }

    #[test]
    fn concurrent_save_assistant_actions_across_handles_stays_valid_json() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().to_path_buf();
        let barrier = std::sync::Arc::new(std::sync::Barrier::new(4));
        let mut threads = Vec::new();
        for worker in 0..4 {
            let dir_path = path.clone();
            let b = std::sync::Arc::clone(&barrier);
            threads.push(std::thread::spawn(move || {
                let handle = Settings::new(&dir_path);
                b.wait();
                for iter in 0..10 {
                    handle
                        .save_assistant_actions(&json!([{ "worker": worker, "iter": iter }]))
                        .unwrap();
                }
            }));
        }
        for t in threads {
            t.join().unwrap();
        }
        let final_val = Settings::new(&path).assistant_actions().unwrap();
        assert!(final_val.is_array());
        assert_eq!(final_val.as_array().unwrap().len(), 1);
    }
}
