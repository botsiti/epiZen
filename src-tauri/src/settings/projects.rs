//! Project grants are scoped to one vault. They are never exposed to generic settings
//! updates, written into notes or sent through the vault sync machinery.
use super::Settings;
use crate::projects::Catalog;
use crate::vault::{barrier_sync, open_no_follow_read, sync_parent_dir};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Read, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::path::PathBuf;

const CATALOG_LIMIT: u64 = 8 * 1024 * 1024;

impl Settings {
    fn project_path(&self, root: &str) -> io::Result<PathBuf> {
        let dir = self.directory_outside_vault(root)?;
        self.read_settings()?;
        let key = Sha256::digest(self.vault_storage(root).as_bytes());
        Ok(dir.join(format!("projects-{key:x}.json")))
    }

    pub(crate) fn projects(&self, root: &str) -> Result<Catalog, String> {
        let path = self.project_path(root).map_err(|e| e.to_string())?;
        let file = match open_no_follow_read(&path) {
            Ok((file, metadata)) if metadata.len() <= CATALOG_LIMIT => file,
            Ok(_) => return Err("The project list exceeds 8 MB.".into()),
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Catalog::default()),
            Err(e) => return Err(format!("Couldn’t open the project list. {e}")),
        };
        let mut bytes = Vec::new();
        file.take(CATALOG_LIMIT + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| e.to_string())?;
        let mut catalog: Catalog = serde_json::from_slice(&bytes)
            .map_err(|_| "Couldn’t read the project list. Restore a valid copy before saving.")?;
        catalog.validate()?;
        catalog.restrict_locations(
            root,
            path.parent().ok_or("Missing project settings folder.")?,
        );
        Ok(catalog)
    }

    pub(crate) fn edit_projects(
        &self,
        root: &str,
        revision: u64,
        change: impl FnOnce(&mut Catalog) -> Result<(), String>,
    ) -> Result<Catalog, String> {
        let path = self.project_path(root).map_err(|e| e.to_string())?;
        let dir = path.parent().ok_or("Missing project settings folder.")?;
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        let lock = fs::File::options()
            .read(true)
            .write(true)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
            .create(true)
            .truncate(false)
            .open(path.with_extension("lock"))
            .map_err(|e| e.to_string())?;
        lock.lock().map_err(|e| e.to_string())?;
        let mut catalog = self.projects(root)?;
        if revision != catalog.revision {
            return Err(
                "Projects changed in another window. Refresh and review your changes.".into(),
            );
        }
        change(&mut catalog)?;
        catalog.revision = revision.checked_add(1).ok_or("Invalid project revision.")?;
        catalog.validate()?;
        let bytes = serde_json::to_vec_pretty(&catalog).map_err(|e| e.to_string())?;
        if bytes.len() as u64 > CATALOG_LIMIT {
            return Err("The project list exceeds 8 MB.".into());
        }
        let mut staged = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
        staged.write_all(&bytes).map_err(|e| e.to_string())?;
        barrier_sync(staged.as_file()).map_err(|e| e.to_string())?;
        staged.persist(&path).map_err(|e| e.to_string())?;
        sync_parent_dir(&path);
        Ok(catalog)
    }
}
