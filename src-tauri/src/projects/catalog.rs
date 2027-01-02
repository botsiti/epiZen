use super::tasks::{self, Task};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::os::fd::AsRawFd;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::path::{Path, PathBuf};

pub(super) const GLOBAL: &str = "global";
pub(super) const MAX_SOURCES: usize = 32;

pub(super) fn key(value: &str) -> String {
    format!("{:x}", Sha256::digest(value.as_bytes()))[..24].to_owned()
}

fn label(path: &Path) -> String {
    path.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string()
}

pub(super) fn private_name(s: &str) -> bool {
    let name = s.to_ascii_lowercase();
    name.starts_with(".env")
        || name.ends_with(".pem")
        || name.ends_with(".key")
        || name.ends_with(".p12")
        || name.ends_with(".pfx")
        || name.ends_with(".keychain")
        || matches!(
            name.as_str(),
            ".git"
                | ".ssh"
                | ".gnupg"
                | ".aws"
                | ".secrets"
                | ".worktrees"
                | "worktrees"
                | "node_modules"
                | "target"
                | ".npmrc"
                | ".netrc"
                | "id_rsa"
                | "id_ed25519"
                | "auth.json"
                | "credentials.json"
                | "secrets.json"
                | ".ds_store"
        )
}

// A macOS device number can change when a drive is remounted. Ask for the
// persistent volume ID on the same descriptor that supplies the directory inode.
fn volume_id(dir: &fs::File) -> Option<[u8; 16]> {
    let mut attrs = libc::attrlist {
        bitmapcount: libc::ATTR_BIT_MAP_COUNT,
        reserved: 0,
        commonattr: 0,
        volattr: libc::ATTR_VOL_INFO | libc::ATTR_VOL_UUID,
        dirattr: 0,
        fileattr: 0,
        forkattr: 0,
    };
    // Darwin packs a 32-bit response length followed by the requested UUID.
    let mut buffer = [0u8; 20];
    // SAFETY: the directory descriptor, attribute list and writable response
    // buffer stay alive for this call. No variable-sized fields are requested.
    let status = unsafe {
        libc::fgetattrlist(
            dir.as_raw_fd(),
            std::ptr::from_mut(&mut attrs).cast(),
            buffer.as_mut_ptr().cast(),
            buffer.len(),
            0,
        )
    };
    let uuid: [u8; 16] = buffer[4..].try_into().ok()?;
    (status == 0
        && u32::from_ne_bytes(buffer[..4].try_into().ok()?) == buffer.len() as u32
        && uuid != [0; 16])
        .then_some(uuid)
}

fn file_key(path: &Path, folder: bool, saved: Option<&str>) -> Result<String, String> {
    // Editors often save individual files by replacing them. Pin the enclosing
    // folder and the exact selected filename in that case.
    let parent = if folder {
        path
    } else {
        path.parent().ok_or("Missing parent folder.")?
    };
    let dir = fs::File::options()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_DIRECTORY)
        .open(parent)
        .map_err(|_| "Couldn’t open the source folder. Check its location and permissions.")?;
    let meta = dir
        .metadata()
        .map_err(|_| "Source is offline or was moved.")?;
    let device_key = format!("{}:{}", meta.dev(), meta.ino());
    if let Some(old) = saved
        && !old.starts_with("volume:")
    {
        // Legacy grants cannot prove a drive is the same from its path and inode
        // alone. A new picker selection is required after a device number change.
        if old != device_key && old.ends_with(&format!(":{}", meta.ino())) {
            return Err(
                "The drive may have been remounted. Relink this location once to confirm it."
                    .into(),
            );
        }
        return Ok(device_key);
    }
    Ok(match volume_id(&dir) {
        Some(uuid) => format!("volume:{:x}:{}", Sha256::digest(uuid), meta.ino()),
        // Filesystems without a UUID retain the original device + inode guard.
        None => device_key,
    })
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Source {
    pub id: String,
    pub path: PathBuf,
    pub name: String,
    pub folder: bool,
    pub identity: String,
    #[serde(skip)]
    pub blocked: bool,
}

impl Source {
    fn disallowed(path: &Path, root: &str, config: &Path) -> bool {
        path.components().count() < 3
            || path.file_name().is_none()
            || path.to_string_lossy().chars().any(char::is_control)
            || path
                .components()
                .any(|part| private_name(&part.as_os_str().to_string_lossy()))
            || path.starts_with(root)
            || Path::new(root).starts_with(path)
            || path.starts_with(config)
            || config.starts_with(path)
            || (path.starts_with("/Volumes") && path.components().count() <= 3)
            || std::env::var_os("HOME").is_some_and(|home| path == Path::new(&home))
    }

    pub(super) fn pick(path: &Path, root: &str, config: &Path) -> Result<Self, String> {
        let path = path
            .canonicalize()
            .map_err(|_| "Select an available local file or folder.")?;
        let meta = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
        if !meta.is_file() && !meta.is_dir() {
            return Err("Choose a regular file or folder.".into());
        }
        let name = label(&path);
        let path_text = path
            .to_str()
            .ok_or("This location must have a valid name.")?;
        if Self::disallowed(&path, root, config) {
            return Err("Choose a specific project outside your vault, worktrees, private settings and build folders.".into());
        }
        let folder = meta.is_dir();
        let identity = file_key(&path, folder, None)?;
        Ok(Self {
            id: key(path_text),
            name,
            path,
            folder,
            identity,
            blocked: false,
        })
    }

    pub(super) fn checked(&self) -> Result<&Path, String> {
        if self.blocked {
            return Err("This location now overlaps a private folder or the active vault. Relink it to continue.".into());
        }
        let path = &self.path;
        if path.canonicalize().ok().as_ref() != Some(path) {
            return Err("Source is offline or was moved. Reconnect the drive or relink it.".into());
        }
        let meta = fs::symlink_metadata(path).map_err(|_| "Source is unavailable.")?;
        if (self.folder && !meta.is_dir())
            || (!self.folder && !meta.is_file())
            || file_key(path, self.folder, Some(&self.identity))? != self.identity
        {
            return Err("The source changed identity. Relink it to continue.".into());
        }
        Ok(path)
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) enum Phase {
    #[default]
    Active,
    Planning,
    Waiting,
    Paused,
    Done,
    Archived,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) enum Category {
    Software,
    Studio,
    #[default]
    General,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Details {
    pub(super) name: String,
    pub(super) category: Category,
    pub(super) business: String,
    pub(super) phase: Phase,
    pub(super) brief: String,
    pub(super) next: String,
    pub(super) pinned: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Project {
    pub id: String,
    pub details: Details,
    pub sources: Vec<Source>,
    pub shared: bool,
    pub documents: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tasks: Vec<Task>,
}

impl Project {
    pub(super) fn source(&self, id: &str) -> Result<&Source, String> {
        self.sources
            .iter()
            .find(|source| source.id == id)
            .ok_or("Source is no longer linked.".into())
    }

    fn from_source(source: Source) -> Self {
        let path = &source.path;
        let category = if source.folder
            && [
                ".git",
                "Cargo.toml",
                "package.json",
                "pyproject.toml",
                "Package.swift",
            ]
            .iter()
            .any(|f| path.join(f).symlink_metadata().is_ok())
        {
            Category::Software
        } else if source.name.to_lowercase().contains("video")
            || path.extension().and_then(|e| e.to_str()).is_some_and(|s| {
                matches!(
                    s.to_ascii_lowercase().as_str(),
                    "mov" | "mp4" | "m4v" | "fcpxml" | "prproj" | "drp"
                )
            })
        {
            Category::Studio
        } else {
            Category::General
        };
        let details = Details {
            name: source.name.clone(),
            category,
            ..Details::default()
        };
        Self::new(source.id.clone(), details, vec![source])
    }

    fn new(id: String, details: Details, sources: Vec<Source>) -> Self {
        Self {
            id,
            details,
            sources,
            shared: false,
            documents: BTreeMap::new(),
            tasks: Vec::new(),
        }
    }

    fn reset_sharing(&mut self) {
        self.shared = false;
        self.documents.clear();
    }
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Catalog {
    version: u8,
    pub(crate) revision: u64,
    pub(super) projects: Vec<Project>,
}

impl Default for Catalog {
    fn default() -> Self {
        Self {
            version: 1,
            revision: 0,
            projects: vec![],
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", tag = "type", deny_unknown_fields)]
pub(crate) enum Change {
    Create {
        details: Details,
    },
    Task {
        project: String,
        task: Option<String>,
        title: String,
        due: Option<String>,
        done: bool,
    },
    DeleteTask {
        project: String,
        task: String,
    },
    Link {
        folders: bool,
        project: Option<String>,
    },
    Relink {
        project: String,
        source: String,
        folders: bool,
    },
    Edit {
        project: String,
        details: Details,
    },
    Remove {
        project: String,
    },
    Detach {
        project: String,
        source: String,
    },
    Share {
        project: String,
        enabled: bool,
    },
    Document {
        project: String,
        item: String,
        fingerprint: Option<String>,
    },
}

impl Catalog {
    // A vault can be moved underneath an existing project. Keep other projects usable
    // and let the user repair this record without granting access to the moved vault.
    pub(crate) fn restrict_locations(&mut self, root: &str, config: &Path) {
        for p in &mut self.projects {
            for source in &mut p.sources {
                source.blocked = Source::disallowed(&source.path, root, config);
            }
            if p.sources.iter().any(|s| s.blocked) {
                p.reset_sharing();
            }
        }
    }

    pub(crate) fn validate(&self) -> Result<(), String> {
        let mut ids = HashSet::new();
        if !matches!(self.version, 1 | 2)
            || self.projects.len() > 512
            || self.revision > 9_007_199_254_740_991
        {
            return Err("Unsupported project list or more than 512 projects.".into());
        }
        for project in &self.projects {
            let d = &project.details;
            let mut locations = HashSet::new();
            if !ids.insert(&project.id)
                || project.id.len() != 24
                || !project.id.bytes().all(|v| v.is_ascii_hexdigit())
                || d.name.trim().is_empty()
                || d.name.chars().count() > 256
                || d.business.chars().count() > 100
                || d.brief.chars().count() > 3000
                || d.brief
                    .chars()
                    .chain(d.next.chars())
                    .any(|c| c.is_control() && !c.is_ascii_whitespace())
                || d.next.chars().count() > 500
                || d.name
                    .chars()
                    .chain(d.business.chars())
                    .any(char::is_control)
                || (self.version == 1 && (project.sources.is_empty() || !project.tasks.is_empty()))
                || (project.sources.is_empty() && !project.documents.is_empty())
                || project.sources.len() > MAX_SOURCES
                || project.documents.len() > 100
                || (!project.shared && !project.documents.is_empty())
                || project.sources.iter().any(|s| {
                    !s.path.is_absolute()
                        || s.path.as_os_str().len() > 4096
                        || s.name != label(&s.path)
                        || s.id != key(&s.path.to_string_lossy())
                        || !locations.insert(&s.id)
                })
            {
                return Err("Check the project name, fields and linked locations. Each project supports 32 sources and 100 shared documents.".into());
            }
            tasks::validate(&project.tasks)?;
        }
        Ok(())
    }

    pub(super) fn project(&self, id: &str) -> Result<&Project, String> {
        self.projects
            .iter()
            .find(|p| p.id == id)
            .ok_or("Project is no longer linked.".into())
    }

    fn find(&mut self, id: &str) -> Result<&mut Project, String> {
        self.projects
            .iter_mut()
            .find(|p| p.id == id)
            .ok_or("Project is no longer linked.".into())
    }

    pub(super) fn change(&mut self, change: Change, picks: Vec<Source>) -> Result<(), String> {
        match change {
            Change::Create { mut details } => {
                details.name = details.name.trim().to_owned();
                details.business = details.business.trim().to_owned();
                let id = key(&format!("local-project:{}", self.revision));
                self.projects.push(Project::new(id, details, vec![]));
            }
            Change::Task {
                project,
                task,
                title,
                due,
                done,
            } => {
                let next_id = key(&format!("task:{project}:{}", self.revision));
                let tasks = &mut self.find(&project)?.tasks;
                let title = title.trim().to_owned();
                if let Some(id) = task {
                    let current = tasks
                        .iter_mut()
                        .find(|t| t.id == id)
                        .ok_or("Task no longer exists.")?;
                    *current = Task {
                        id,
                        title,
                        due,
                        done,
                    };
                } else {
                    tasks.push(Task {
                        id: next_id,
                        title,
                        due,
                        done,
                    });
                }
            }
            Change::DeleteTask { project, task } => {
                let tasks = &mut self.find(&project)?.tasks;
                let index = tasks
                    .iter()
                    .position(|t| t.id == task)
                    .ok_or("Task no longer exists.")?;
                tasks.remove(index);
            }
            Change::Link { project, .. } => {
                for source in picks {
                    let main = match project.as_ref() {
                        Some(id) => self.project(id)?.sources.is_empty(),
                        None => true,
                    };
                    if main
                        && self
                            .projects
                            .iter()
                            .any(|p| p.sources.first().is_some_and(|s| s.id == source.id))
                    {
                        return Err("That project is already linked.".into());
                    }
                    if let Some(id) = &project {
                        let p = self.find(id)?;
                        if p.source(&source.id).is_ok() {
                            return Err("That location is already linked to this project.".into());
                        }
                        p.sources.push(source);
                    } else {
                        let mut entry = Project::from_source(source);
                        if self.projects.iter().any(|p| p.id == entry.id) {
                            entry.id = key(&format!("{}-{}", entry.id, self.revision));
                        }
                        self.projects.push(entry);
                    }
                }
            }
            Change::Relink {
                project, source, ..
            } => {
                let new_source = picks.into_iter().next().ok_or("Choose a location.")?;
                if self
                    .project(&project)?
                    .sources
                    .first()
                    .is_some_and(|s| s.id == source)
                    && self.projects.iter().any(|p| {
                        p.id != project && p.sources.first().is_some_and(|s| s.id == new_source.id)
                    })
                {
                    return Err(
                        "That folder is already the main location of another project.".into(),
                    );
                }
                let p = self.find(&project)?;
                let slot = p
                    .sources
                    .iter_mut()
                    .find(|s| s.id == source)
                    .ok_or("Source is no longer linked.")?;
                if slot.folder != new_source.folder {
                    return Err("Choose the same kind of source.".into());
                }
                *slot = new_source;
                p.reset_sharing();
            }
            Change::Edit {
                project,
                mut details,
            } => {
                details.name = details.name.trim().to_owned();
                details.business = details.business.trim().to_owned();
                self.find(&project)?.details = details;
            }
            Change::Remove { project } => {
                self.project(&project)?;
                self.projects.retain(|p| p.id != project);
            }
            Change::Detach { project, source } => {
                let p = self.find(&project)?;
                p.source(&source)?;
                if p.sources.first().is_some_and(|s| s.id == source) {
                    return Err("Relink or remove this project to change its main source.".into());
                }
                p.sources.retain(|s| s.id != source);
                p.documents.retain(|key, _| !key.starts_with(&source));
            }
            Change::Share { project, enabled } => {
                let p = self.find(&project)?;
                if enabled && p.sources.iter().any(|s| s.blocked) {
                    return Err("Relink unavailable project locations before sharing.".into());
                }
                p.shared = enabled;
                if !enabled {
                    p.reset_sharing();
                }
            }
            Change::Document {
                project,
                item,
                fingerprint,
            } => {
                let p = self.find(&project)?;
                if !p.shared {
                    return Err("Share the project brief with the connector first.".into());
                }
                if let Some(value) = fingerprint {
                    let preview = super::inventory::inventory(p).document(&item)?;
                    if preview.fingerprint != value {
                        return Err("This document changed. Review it again before sharing.".into());
                    }
                    p.documents.insert(item, value);
                } else {
                    p.documents.remove(&item);
                }
            }
        }
        // Opening an existing vault never migrates it. Keep the original format
        // whenever no record needs a private checklist or a source-free project.
        self.version = if self
            .projects
            .iter()
            .any(|p| p.sources.is_empty() || !p.tasks.is_empty())
        {
            2
        } else {
            1
        };
        Ok(())
    }
}
