//! Recent folders and the app-owned state that follows a vault when its directory moves.
use super::*;

pub(super) const RECENTS: &str = "recentVaults";
const WORKSPACES: &str = "workspaceByVault";
const STORAGE: &str = "vaultStorage";
const MAX_RECENTS: usize = 20;

pub(super) fn private(key: &str) -> bool {
    matches!(key, LAST_VAULT | RECENTS | STORAGE | WORKSPACES)
}

fn recent_roots(settings: &Map<String, Value>) -> Vec<String> {
    let mut roots = Vec::new();
    if let Some(last) = settings.get(LAST_VAULT).and_then(Value::as_str) {
        roots.push(last.to_owned());
    }
    if let Some(saved) = settings.get(RECENTS).and_then(Value::as_array) {
        for root in saved.iter().filter_map(Value::as_str).filter(|root| Path::new(root).is_absolute()) {
            if !roots.iter().any(|known| known == root) { roots.push(root.to_owned()); }
            if roots.len() == MAX_RECENTS { break; }
        }
    }
    roots
}

pub(super) fn remember(settings: &mut Map<String, Value>, root: &str) {
    let mut roots = recent_roots(settings);
    roots.retain(|known| known != root && Path::new(known).canonicalize().ok().as_deref() != Some(Path::new(root)));
    roots.insert(0, root.to_owned());
    roots.truncate(MAX_RECENTS);
    settings.insert(LAST_VAULT.into(), root.into());
    settings.insert(RECENTS.into(), serde_json::json!(roots));
}

impl Settings {
    pub(crate) fn recent_vaults(&self) -> Vec<String> {
        recent_roots(&self.load())
    }

    pub(super) fn vault_storage(&self, root: &str) -> String {
        self.load().get(STORAGE).and_then(|map| map.get(root)).and_then(Value::as_str).unwrap_or(root).to_owned()
    }

    /// The settings lock covers preflight, the exclusive directory rename and the settings
    /// commit. If the commit fails, put the directory back without replacing anything.
    pub(crate) fn relocate_vault(
        &self, source: &str, destination: &Path, apply: impl FnOnce() -> io::Result<()>,
        rollback: impl FnOnce() -> io::Result<()>,
    ) -> io::Result<()> {
        let _guard = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let _file_lock = self.lock_settings_file()?;
        let mut settings = self.read_settings()?;
        let target = destination.to_str().ok_or_else(|| io::Error::other("The destination name must be valid text."))?;
        let mut roots = recent_roots(&settings);
        let preferences = settings.get("vaults").and_then(Value::as_object);
        if roots.iter().map(String::as_str).chain(preferences.into_iter().flat_map(|map| map.keys().map(String::as_str)))
            .any(|root| root != source && Path::new(root).starts_with(source))
        {
            return Err(io::Error::other("This folder contains another vault known to Epizen. Move that vault first."));
        }
        let remembered_workspace = settings.get(WORKSPACES).and_then(|value| value.get(target)).is_some();
        if roots.iter().any(|root| root == target) || preferences.is_some_and(|map| map.contains_key(target)) || remembered_workspace {
            return Err(io::Error::other("Epizen already has a vault associated with this destination. Choose another location."));
        }

        for root in &mut roots {
            if root == source { *root = target.to_owned(); }
        }
        settings.insert(RECENTS.into(), serde_json::json!(roots));
        for key in [LAST_VAULT, "legacyPeriodicVault"] {
            if settings.get(key).and_then(Value::as_str) == Some(source) { settings.insert(key.into(), target.into()); }
        }
        if let Some(vaults) = settings.get_mut("vaults").and_then(Value::as_object_mut)
            && let Some(value) = vaults.remove(source)
        {
            vaults.insert(target.into(), value);
        }
        if let Some(workspace) = settings.get_mut("workspace").and_then(Value::as_object_mut)
            && workspace.get("vault").and_then(Value::as_str) == Some(source)
        {
            workspace.insert("vault".into(), target.into());
        }

        if let Some(workspaces) = settings.get_mut(WORKSPACES).and_then(Value::as_object_mut)
            && let Some(mut workspace) = workspaces.remove(source)
        {
            if workspace.is_object() { workspace["vault"] = target.into(); }
            workspaces.insert(target.into(), workspace);
        }

        // Retain the storage namespace for existing XP rules, conversations and prompt drafts.
        // If the old path is later reused, assign it a fresh namespace.
        let aliases = settings.entry(STORAGE).or_insert_with(|| Value::Object(Map::new()))
            .as_object_mut().ok_or_else(|| io::Error::other("The vault storage index is invalid."))?;
        let storage = aliases.get(source).and_then(Value::as_str).unwrap_or(source).to_owned();
        let replacement = (1..).map(|n| format!("{source}\0{n}"))
            .find(|key| !aliases.values().any(|value| value.as_str() == Some(key))).unwrap();
        aliases.insert(source.into(), replacement.into());
        aliases.insert(target.into(), storage.into());

        apply()?;
        if let Err(error) = self.save(&settings) {
            return match rollback() {
                Ok(()) => Err(error),
                Err(rollback_error) => Err(io::Error::other(format!(
                    "Could not save vault settings or restore the original location. The folder is preserved at {}. {rollback_error}",
                    destination.display()
                ))),
            };
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restoring_a_failed_settings_commit_preserves_the_old_location() {
        let dir = tempfile::tempdir().unwrap();
        let settings = Settings::new(dir.path().join("config"));
        let source = dir.path().join("Source");
        let target = dir.path().join("Target");
        fs::create_dir(&source).unwrap();
        fs::write(source.join("Keep.md"), b"Unchanged\r\n").unwrap();
        settings.set_last_vault(&source).unwrap();
        fs::create_dir(settings.file.with_extension(format!("json.{}.tmp", std::process::id()))).unwrap();
        let result = settings.relocate_vault(source.to_str().unwrap(), &target,
            || fs::rename(&source, &target),
            || fs::rename(&target, &source),
        );
        assert!(result.is_err());
        assert_eq!(settings.last_vault().as_deref(), Some(source.as_path()));
        assert_eq!(fs::read(source.join("Keep.md")).unwrap(), b"Unchanged\r\n");
        assert!(!target.exists());
    }
}
