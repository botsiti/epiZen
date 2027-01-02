//! Only explicit, reviewed, create-only bundle transfers. A review names every
//! file, binds all bytes and modes, and is invalidated by a source change.
use super::catalog::{Catalog, GLOBAL, private_name};
use super::inventory::{Inventory, Kind, globals, inventory};
use crate::vault::{barrier_sync, open_no_follow_read, sync_parent_dir};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::ffi::CString;
use std::fs;
use std::io::{Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

const MAX_BYTES: u64 = 32 * 1024 * 1024;
const MAX_FILES: usize = 512;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Destination {
    Agents,
    Claude,
    Codex,
    Plugins,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Transfer {
    pub(super) from: String,
    pub(super) item: String,
    pub(super) to: String,
    pub(super) destination: Destination,
    pub(super) review: Option<String>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Plan {
    pub(super) files: Vec<String>,
    bytes: u64,
    executables: usize,
    destination: String,
    pub(super) review: String,
    pub(super) copied: bool,
}

struct Part {
    relative: PathBuf,
    bytes: Vec<u8>,
    executable: bool,
}

#[derive(Default)]
struct Bundle {
    parts: Vec<Part>,
    size: u64,
    count: usize,
}

fn component(name: &str) -> bool {
    !matches!(name, "" | "." | "..")
        && !private_name(name)
        && !name
            .chars()
            .any(|c| c.is_control() || matches!(c, '/' | '\\' | ':'))
}

impl Bundle {
    fn collect(&mut self, root: &Path, dir: &Path, depth: usize) -> Result<(), String> {
        if depth > 12 {
            return Err("This bundle has more than 12 nested folders.".into());
        }
        for entry in fs::read_dir(dir).map_err(|_| "Couldn’t read this folder.")? {
            let path = entry.map_err(|e| e.to_string())?.path();
            self.count += 1;
            if self.count > MAX_FILES {
                return Err("This bundle exceeds 512 entries.".into());
            }
            let name = path
                .file_name()
                .and_then(|n| n.to_str())
                .ok_or("Unsupported file name.")?;
            if name == ".DS_Store" {
                continue;
            }
            if !component(name)
                || (name.starts_with('.')
                    && !matches!(
                        name,
                        ".claude-plugin" | ".codex-plugin" | ".gitignore" | ".mcp.json"
                    ))
            {
                return Err("This bundle contains private, hidden or unsupported files. Review it in Finder.".into());
            }
            let meta = path.symlink_metadata().map_err(|e| e.to_string())?;
            if meta.is_dir() {
                self.collect(root, &path, depth + 1)?;
            } else if meta.is_file() {
                let (file, info) =
                    open_no_follow_read(&path).map_err(|_| "A source file moved or changed.")?;
                if info.len() > MAX_BYTES - self.size {
                    return Err("This bundle exceeds 32 MB.".into());
                }
                let mut bytes = Vec::new();
                file.take(MAX_BYTES - self.size + 1)
                    .read_to_end(&mut bytes)
                    .map_err(|e| e.to_string())?;
                self.size += bytes.len() as u64;
                if self.size > MAX_BYTES {
                    return Err("This bundle exceeds 32 MB.".into());
                }
                let relative = path
                    .strip_prefix(root)
                    .map_err(|_| "Invalid source.")?
                    .to_owned();
                self.parts.push(Part {
                    relative,
                    bytes,
                    executable: info.mode() & 0o111 != 0,
                });
            } else {
                return Err(
                    "A linked or special file can’t be safely copied. Review the bundle in Finder."
                        .into(),
                );
            }
        }
        Ok(())
    }
}

fn directory(path: &Path) -> Result<fs::File, String> {
    fs::File::options()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_DIRECTORY)
        .open(path)
        .map_err(|_| "Choose a writable project without linked destination folders.".into())
}

fn same_folder(handle: &fs::File, path: &Path) -> bool {
    let Ok(a) = handle.metadata() else {
        return false;
    };
    let Ok(b) = path.symlink_metadata() else {
        return false;
    };
    a.dev() == b.dev() && a.ino() == b.ino()
}

fn entry_name(path: &Path) -> Result<CString, String> {
    CString::new(path.file_name().ok_or("Invalid folder.")?.as_bytes())
        .map_err(|_| "Invalid folder.".into())
}

fn publish(parent: &Path, staged: &Path, target: &Path, handle: &fs::File) -> Result<(), String> {
    let from = entry_name(staged)?;
    let to = entry_name(target)?;
    if !same_folder(handle, parent) {
        return Err("Destination moved. Review the copy again.".into());
    }
    // SAFETY: both single-component C strings and the descriptor live through this call.
    // RENAME_EXCL prevents replacement even if another writer races the final step.
    let result = unsafe {
        libc::renameatx_np(
            handle.as_raw_fd(),
            from.as_ptr(),
            handle.as_raw_fd(),
            to.as_ptr(),
            libc::RENAME_EXCL,
        )
    };
    if result != 0 {
        return Err(format!(
            "Nothing was replaced. {}",
            std::io::Error::last_os_error()
        ));
    }
    sync_parent_dir(target);
    Ok(())
}

pub(super) fn load_inventory(
    catalog: &Catalog,
    home: &Path,
    project: &str,
) -> Result<Inventory, String> {
    if project == GLOBAL {
        globals(home)
    } else {
        Ok(inventory(catalog.project(project)?))
    }
}

pub(super) fn transfer(
    catalog: &Catalog,
    home: &Path,
    vault: &Path,
    request: &Transfer,
) -> Result<Plan, String> {
    let index = load_inventory(catalog, home, &request.from)?;
    let item = index.item(&request.item)?;
    let source = item
        .bundle
        .as_deref()
        .ok_or("Choose a skill or plugin bundle.")?;
    let prefix =
        match (item.kind, request.destination) {
            (Kind::Skill, Destination::Agents) => ".agents/skills",
            (Kind::Skill, Destination::Claude) => ".claude/skills",
            (Kind::Skill, Destination::Codex) => ".codex/skills",
            (Kind::Plugin, Destination::Plugins) if request.to != GLOBAL => "plugins",
            _ => return Err(
                "Select a compatible destination. Plugins copy into a project’s plugins folder."
                    .into(),
            ),
        };
    let base = if request.to == GLOBAL {
        home
    } else {
        let target = catalog
            .project(&request.to)?
            .sources
            .first()
            .ok_or("Link a main project folder before copying a skill or plugin.")?;
        if !target.folder {
            return Err("A single file can’t contain a skill or plugin.".into());
        }
        target.checked()?
    };
    let name = item.name.as_str();
    if !component(name) || name.starts_with('.') {
        return Err("The bundle name is invalid.".into());
    }
    let destination = Path::new(prefix).join(name);
    let absolute = base.join(&destination);
    if absolute.starts_with(vault) || vault.starts_with(&absolute) || absolute.starts_with(source) {
        return Err("The destination must be outside the source bundle and vault.".into());
    }
    let mut parent = base.to_owned();
    let mut handle = directory(base)?;
    for segment in Path::new(prefix) {
        let next = parent.join(segment);
        match next.symlink_metadata() {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => break,
            Ok(meta) if meta.is_dir() => {
                handle = directory(&next)?;
                parent = next;
            }
            _ => {
                return Err(
                    "A destination folder is linked or unavailable. Nothing was copied.".into(),
                );
            }
        }
    }
    match absolute.symlink_metadata() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        _ => {
            return Err(
                "That name is already in use or can’t be checked. Nothing was replaced.".into(),
            );
        }
    }
    let mut bundle = Bundle::default();
    bundle.collect(source, source, 0)?;
    bundle.parts.sort_by(|a, b| a.relative.cmp(&b.relative));
    if !bundle
        .parts
        .iter()
        .any(|part| source.join(&part.relative) == item.path)
    {
        return Err("The manifest changed or is linked. Review its original folder.".into());
    }
    let mut digest = Sha256::new();
    let meta = handle.metadata().map_err(|e| e.to_string())?;
    for text in [source, &absolute, &parent] {
        digest.update(text.as_os_str().as_bytes());
        digest.update([0]);
    }
    digest.update(meta.dev().to_le_bytes());
    digest.update(meta.ino().to_le_bytes());
    for part in &bundle.parts {
        digest.update(part.relative.as_os_str().as_bytes());
        digest.update([0, part.executable as u8]);
        digest.update((part.bytes.len() as u64).to_le_bytes());
        digest.update(&part.bytes);
    }
    let mut plan = Plan {
        files: bundle
            .parts
            .iter()
            .map(|p| p.relative.to_string_lossy().to_string())
            .collect(),
        bytes: bundle.size,
        executables: bundle.parts.iter().filter(|p| p.executable).count(),
        destination: absolute.to_string_lossy().to_string(),
        review: format!("{:x}", digest.finalize()),
        copied: false,
    };
    let Some(review) = &request.review else {
        return Ok(plan);
    };
    if review != &plan.review {
        return Err("The bundle or destination changed. Review the new copy first.".into());
    }
    let mut segments = absolute
        .strip_prefix(&parent)
        .map_err(|_| "Invalid destination.")?
        .iter();
    let target = parent.join(segments.next().ok_or("Invalid destination.")?);
    if !same_folder(&handle, &parent) {
        return Err("Destination moved.".into());
    }
    let temp = tempfile::Builder::new()
        .prefix(".epizen-transfer-")
        .tempdir_in(&parent)
        .map_err(|e| e.to_string())?;
    let output: PathBuf = segments.fold(temp.path().to_owned(), |path, part| path.join(part));
    for part in &bundle.parts {
        let path = output.join(&part.relative);
        fs::create_dir_all(path.parent().ok_or("Missing destination folder.")?)
            .map_err(|e| e.to_string())?;
        let mut file = fs::File::options()
            .create_new(true)
            .write(true)
            .mode(if part.executable { 0o700 } else { 0o600 })
            .custom_flags(libc::O_NOFOLLOW_ANY)
            .open(&path)
            .map_err(|e| e.to_string())?;
        file.write_all(&part.bytes).map_err(|e| e.to_string())?;
        barrier_sync(&file).map_err(|e| e.to_string())?;
    }
    publish(&parent, temp.path(), &target, &handle)?;
    let _ = temp.keep();
    plan.copied = true;
    Ok(plan)
}
