//! Access to a vault: a folder of plain Markdown notes and their images.
//!
//! This is the only code that touches the vault. Every path that comes from the frontend
//! goes through [`Vault::resolve`] or [`Vault::new_path`], which keep it inside the vault
//! folder. It creates a new note or a new image (a cover the library
//! downloaded), neither of which can replace an existing file, and a note's new text, renamed
//! over it whole and only while the note still holds what the app read. Deleting a note moves
//! it to a unique hidden trash folder, with the same expected-content check.

mod pasted;

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock, Weak};
use std::fmt;
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// Extensions served as images (covers, embeds). Everything else that isn't `.md` is ignored.
const IMAGE_EXTENSIONS: &[&str] = &["svg", "png", "jpg", "jpeg", "gif", "webp"];

#[derive(Debug)]
pub struct Vault {
    /// Canonical path, so symlinks can't hide where a file really lives.
    root: PathBuf,
    /// Per-path write locks shared by canonical vault root so independent `Vault::open`
    /// handles (main state, Git sync, background tasks) serialize overlapping writes without
    /// acquiring the global `VaultState` writer lock or blocking concurrent readers.
    path_locks: Arc<Mutex<HashMap<String, Arc<Mutex<()>>>>>,
}

type PathLockTable = Mutex<HashMap<String, Arc<Mutex<()>>>>;

fn shared_path_locks(root: &Path) -> Arc<PathLockTable> {
    static TABLES: OnceLock<Mutex<HashMap<PathBuf, Weak<PathLockTable>>>> = OnceLock::new();
    let mut map = TABLES
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap_or_else(|p| p.into_inner());
    map.retain(|_, weak| weak.strong_count() > 0);
    if let Some(existing) = map.get(root).and_then(Weak::upgrade) {
        return existing;
    }
    let fresh = Arc::new(Mutex::new(HashMap::new()));
    map.insert(root.to_path_buf(), Arc::downgrade(&fresh));
    fresh
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FileKind {
    Note,
    Base,
    Image,
    Attachment,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct VaultFile {
    /// Path relative to the vault folder, with `/` separators.
    pub path: String,
    pub kind: FileKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modified: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
}

/// Only the naming fields of Obsidian's core daily notes configuration cross the bridge.
#[derive(Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct DailyNaming {
    #[serde(default)]
    pub folder: String,
    #[serde(default)]
    pub format: String,
}

/// A note's path and text, for reading the whole vault at once.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NoteText {
    pub path: String,
    pub text: String,
}

/// Workspace indexes built from one traversal of the visible vault.
#[derive(Debug, Serialize)]
pub struct VaultSnapshot {
    pub files: Vec<VaultFile>,
    pub folders: Vec<String>,
    pub notes: Vec<NoteText>,
}

/// One note edit, conditional on the text the frontend parsed.
#[derive(Debug, Deserialize)]
pub struct NoteEdit {
    pub path: String,
    pub expected: String,
    pub text: String,
}

#[derive(Debug)]
pub enum VaultError {
    NotAFolder(PathBuf),
    InvalidPath(String),
    NotFound(String),
    WrongKind(String),
    /// Creating a note whose name is taken.
    Exists(String),
    /// The note on disk isn't the text the app last read or wrote, so saving would overwrite
    /// someone else's edit.
    Changed(String),
    Io(io::Error),
}

impl fmt::Display for VaultError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotAFolder(path) => write!(f, "not a folder: {}", path.display()),
            Self::InvalidPath(path) => write!(f, "not a path inside the vault: {path}"),
            Self::NotFound(path) => write!(f, "no such file in the vault: {path}"),
            Self::WrongKind(path) => write!(f, "wrong kind of file: {path}"),
            Self::Exists(path) => write!(f, "a file with this name already exists: {path}"),
            Self::Changed(path) => {
                write!(f, "the note changed on disk since it was opened: {path}")
            }
            Self::Io(err) => write!(f, "{err}"),
        }
    }
}

impl VaultError {
    pub fn is_exists(&self) -> bool {
        matches!(self, Self::Exists(_))
    }
}

impl std::error::Error for VaultError {}

impl From<io::Error> for VaultError {
    fn from(err: io::Error) -> Self {
        Self::Io(err)
    }
}

pub(crate) fn vault_folder_name(name: &str) -> io::Result<&str> {
    let name = name.trim();
    if name.is_empty() || name.starts_with('.') || name.len() > 255
        || name.chars().any(|character| character.is_control() || matches!(character, '/' | ':' | '\\'))
    {
        return Err(io::Error::other("Enter one folder name without a leading dot, slash, colon or control character."));
    }
    Ok(name)
}

impl Vault {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, VaultError> {
        let path = path.as_ref();
        let not_a_folder = || VaultError::NotAFolder(path.to_path_buf());
        let root = path.canonicalize().map_err(|_| not_a_folder())?;
        if !root.is_dir() {
            return Err(not_a_folder());
        }
        let path_locks = shared_path_locks(&root);
        Ok(Self { root, path_locks })
    }

    pub(crate) fn create_in(parent: &Path, name: &str) -> Result<Self, VaultError> {
        let target = parent.canonicalize()?.join(vault_folder_name(name)?);
        fs::create_dir(&target)?;
        Self::open(target)
    }

    pub(crate) fn relocation_target(&self, parent: &Path, name: Option<&str>) -> io::Result<PathBuf> {
        let parent = parent.canonicalize()?;
        if parent.starts_with(&self.root) {
            return Err(io::Error::other("Choose a location outside this vault."));
        }
        let name = match name {
            Some(name) => std::ffi::OsStr::new(vault_folder_name(name)?),
            None => self.root.file_name().ok_or_else(|| io::Error::other("This vault cannot be moved."))?,
        };
        Ok(parent.join(name))
    }

    pub(crate) fn move_directory(&self, target: &Path) -> io::Result<()> {
        if !fs::symlink_metadata(&self.root)?.is_dir() || self.root.canonicalize()? != self.root {
            return Err(io::Error::other("The original folder changed. Open it again before moving it."));
        }
        let parent = target.parent().ok_or_else(|| io::Error::other("The destination has no parent."))?;
        if parent.canonicalize()? != parent {
            return Err(io::Error::other("The destination folder changed. Choose it again."));
        }
        rename_exclusive(&self.root, target).map_err(|error| match error.kind() {
            io::ErrorKind::AlreadyExists => io::Error::other("A folder or file already exists at that destination."),
            io::ErrorKind::CrossesDevices => io::Error::other("Choose a destination on the same volume as this vault."),
            _ => error,
        })
    }

    pub(crate) fn restore_directory(target: &Path, original: &Path) -> io::Result<()> {
        rename_exclusive(target, original)
    }

    /// The folder name, which is what Obsidian calls the vault too.
    pub fn name(&self) -> String {
        self.root
            .file_name()
            .map(|name| name.to_string_lossy().into_owned())
            .unwrap_or_else(|| self.root.display().to_string())
    }

    /// The vault's canonical folder: which vault this is, when two share a name.
    pub fn root(&self) -> String {
        self.root.display().to_string()
    }

    pub fn daily_naming(&self) -> Option<DailyNaming> {
        self.obsidian_config("daily-notes.json", 16 * 1024)
    }

    pub fn graph_exclusions(&self) -> Vec<String> {
        #[derive(Deserialize)]
        struct Exclusions {
            #[serde(rename = "userIgnoreFilters", default)]
            filters: Vec<String>,
        }
        self.obsidian_config::<Exclusions>("app.json", 128 * 1024)
            .map(|app| app.filters).unwrap_or_default()
    }

    fn obsidian_config<T: serde::de::DeserializeOwned>(&self, filename: &str, limit: u64) -> Option<T> {
        use std::io::Read;
        let path = self.root.join(".obsidian").join(filename);
        if path.canonicalize().ok()? != path { return None; }
        let mut options = fs::OpenOptions::new();
        options.read(true);
        #[cfg(target_os = "macos")]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK);
        }
        let file = options.open(path).ok()?;
        let meta = file.metadata().ok()?;
        if !meta.is_file() || meta.len() > limit { return None; }
        let mut bytes = Vec::new();
        file.take(limit + 1).read_to_end(&mut bytes).ok()?;
        if bytes.len() > limit as usize { return None; }
        serde_json::from_slice(&bytes).ok()
    }

    /// Every note and image, sorted by path. Hidden files and folders (`.obsidian`,
    /// `.trash`, `.git`) and symlinks are skipped.
    pub fn list_files(&self) -> Result<Vec<VaultFile>, VaultError> {
        let (entries, _) = self.walk_with_paths(false)?;
        let mut files: Vec<VaultFile> = entries.into_iter().map(|(file, _, _)| file).collect();
        files.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(files)
    }

    /// Returns the live filesystem stamp (`mtime_secs`, `mtime_nanos`, `ino`, `size`) for an
    /// existing non-symlink Markdown note inside the vault.
    pub(crate) fn note_stamp(&self, path: &str) -> Result<FileStamp, VaultError> {
        let relative = plain_path(path, FileKind::Note)?;
        self.reject_symlinks(relative, path)?;
        let real = self.resolve(path, FileKind::Note)?;
        let meta = fs::metadata(&real)?;
        Ok(FileStamp::from_metadata(&meta))
    }

    pub fn read_note(&self, path: &str) -> Result<String, VaultError> {
        Ok(fs::read_to_string(self.resolve(path, FileKind::Note)?)?)
    }

    pub fn read_base(&self, path: &str) -> Result<String, VaultError> {
        Ok(fs::read_to_string(self.resolve(path, FileKind::Base)?)?)
    }

    /// Search only the labels and text stored in a JSON Canvas. Never follow embedded file or URL references.
    pub fn read_canvas_text(&self, path: &str) -> Result<String, VaultError> {
        use std::io::Read;
        let relative = plain_path(path, FileKind::Attachment)?;
        if !relative.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("canvas")) {
            return Err(VaultError::WrongKind(path.to_owned()));
        }
        let real = self.resolve(path, FileKind::Attachment)?;
        if real != self.root.join(relative) {
            return Err(VaultError::InvalidPath(path.to_owned()));
        }
        let mut options = fs::OpenOptions::new();
        options.read(true);
        #[cfg(target_os = "macos")]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK);
        }
        let file = options.open(real)?;
        let mut bytes = Vec::new();
        const LIMIT: u64 = 16 * 1024 * 1024;
        file.take(LIMIT + 1).read_to_end(&mut bytes)?;
        if bytes.len() as u64 > LIMIT { return Err(io::Error::other("Canvas exceeds the search size limit").into()); }
        #[derive(Deserialize)]
        struct Element { text: Option<String>, label: Option<String> }
        #[derive(Deserialize)]
        struct Canvas { nodes: Vec<Element>, #[serde(default)] edges: Vec<Element> }
        let canvas: Canvas = serde_json::from_slice(&bytes).map_err(io::Error::other)?;
        Ok(canvas.nodes.into_iter().chain(canvas.edges).flat_map(|node| [node.text, node.label]).flatten().collect::<Vec<_>>().join("\n"))
    }

    pub fn file_path(&self, path: &str) -> Result<PathBuf, VaultError> {
        let kind = kind_of(Path::new(path)).ok_or_else(|| VaultError::WrongKind(path.to_owned()))?;
        self.resolve(path, kind)
    }

    pub fn create_base(&self, path: &str, text: &str) -> Result<(), VaultError> {
        self.create(path, FileKind::Base, text.as_bytes())
    }

    pub fn write_base(&self, path: &str, text: &str, expected: &str) -> Result<(), VaultError> {
        self.write_text_with(path, FileKind::Base, text, expected, |_| {})
    }

    /// Every note's text, for links, backlinks and the graph. A note that can't be read as
    /// UTF-8 text is left out rather than failing the rest.
    pub fn read_all_notes(&self) -> Result<Vec<NoteText>, VaultError> {
        self.read_notes_excluding(&HashSet::new())
    }

    /// Reads a targeted set of notes without transferring unrelated notes over IPC.
    ///
    /// - When `needles` is empty, reads only `paths` + `always_include` (no vault directory walk).
    /// - When `needles` is non-empty, reads `paths` (or walks the vault once if `paths` is empty)
    ///   and returns every note whose path is in `always_include` or whose UTF-8 text contains at
    ///   least one needle (case-insensitive).
    pub fn read_notes_batch(
        &self,
        paths: &[String],
        needles: &[String],
        always_include: &[String],
    ) -> Result<Vec<NoteText>, VaultError> {
        let lowered: Vec<String> = needles
            .iter()
            .filter(|needle| !needle.is_empty())
            .map(|needle| needle.to_lowercase())
            .collect();
        let always: HashSet<&str> = always_include.iter().map(String::as_str).collect();
        let owned_candidates: Vec<String>;
        let candidate_refs: Vec<&str> = if lowered.is_empty() {
            let mut seen = HashSet::new();
            paths
                .iter()
                .chain(always_include.iter())
                .map(String::as_str)
                .filter(|path| seen.insert(*path))
                .collect()
        } else if !paths.is_empty() {
            let mut seen = HashSet::new();
            paths
                .iter()
                .chain(always_include.iter())
                .map(String::as_str)
                .filter(|path| seen.insert(*path))
                .collect()
        } else {
            owned_candidates = self
                .list_files()?
                .into_iter()
                .filter(|file| file.kind == FileKind::Note)
                .map(|file| file.path)
                .collect();
            let mut seen = HashSet::new();
            owned_candidates
                .iter()
                .chain(always_include.iter())
                .map(String::as_str)
                .filter(|path| seen.insert(*path))
                .collect()
        };

        Ok(self.read_note_paths_filtered(&candidate_refs, &lowered, &always))
    }

    fn read_note_paths_filtered(
        &self,
        paths: &[&str],
        lowered_needles: &[String],
        always_include: &HashSet<&str>,
    ) -> Vec<NoteText> {
        let read = |chunk: &[&str]| -> Vec<NoteText> {
            chunk.iter().filter_map(|&path| {
                let text = self.read_note(path).ok()?;
                if !lowered_needles.is_empty() && !always_include.contains(path) {
                    let hay = text.to_lowercase();
                    if !lowered_needles.iter().any(|needle| hay.contains(needle.as_str())) {
                        return None;
                    }
                }
                Some(NoteText { path: path.to_owned(), text })
            }).collect()
        };

        // Small vaults stay on the calling thread. Larger vaults share disk reads across
        // a bounded number of workers, with at least 128 notes per worker on average.
        let budget = (paths.len() / 128).min(8);
        let workers = if budget < 2 { 1 } else {
            std::thread::available_parallelism().map_or(1, usize::from).min(budget)
        };
        if workers == 1 { return read(paths); }

        std::thread::scope(|scope| {
            let jobs: Vec<_> = paths.chunks(paths.len().div_ceil(workers)).map(|chunk| {
                (chunk, std::thread::Builder::new().spawn_scoped(scope, move || read(chunk)))
            }).collect();
            // Join in path order, reading locally if the OS couldn't start a worker.
            jobs.into_iter().flat_map(|(chunk, job)| match job {
                Ok(worker) => worker.join().expect("vault reader panicked"),
                Err(_) => read(chunk),
            }).collect()
        })
    }

    /// Fast parallel listing of all vault files and folders without reading note bodies.
    pub fn list_files_and_folders(&self) -> Result<(Vec<VaultFile>, Vec<String>), VaultError> {
        let (entries, mut folders) = self.walk_with_paths(true)?;
        let mut files: Vec<VaultFile> = entries.into_iter().map(|(file, _, _)| file).collect();
        files.sort_by(|a, b| a.path.cmp(&b.path));
        folders.sort();
        Ok((files, folders))
    }

    /// Reads all Markdown notes except those in `exclude`, using verified traversal paths
    /// and `O_NOFOLLOW_ANY` direct opens (eliminating per-note `canonicalize` + `stat`).
    pub fn read_notes_excluding(&self, exclude: &HashSet<&str>) -> Result<Vec<NoteText>, VaultError> {
        let entries = self.note_read_targets(exclude)?;
        let targets: Vec<(String, PathBuf)> = entries
            .into_iter()
            .filter(|(file, _, _)| file.kind == FileKind::Note && !exclude.contains(file.path.as_str()))
            .map(|(file, real, _)| (file.path, real))
            .collect();
        Ok(read_verified_note_entries(&targets))
    }

    /// Reads Markdown notes in `walked` (excluding `exclude`) in a single parallel disk pass,
    /// invoking `extract` on each read body while it is hot in CPU cache so cold startup never
    /// walks or reads the vault twice.
    pub(crate) fn read_notes_and_extract_from_walked<T: Send>(
        walked: &[(VaultFile, PathBuf, Option<FileStamp>)],
        exclude: &HashSet<&str>,
        extract: impl Fn(&VaultFile, &str, FileStamp) -> T + Sync,
    ) -> (Vec<NoteText>, Vec<T>) {
        let targets: Vec<(&VaultFile, &PathBuf, Option<FileStamp>)> = walked
            .iter()
            .filter(|(file, _, _)| file.kind == FileKind::Note && !exclude.contains(file.path.as_str()))
            .map(|(file, real, stamp)| (file, real, *stamp))
            .collect();
        read_and_extract_chunked(&targets, &extract)
    }

    pub fn snapshot(&self) -> Result<VaultSnapshot, VaultError> {
        let (mut entries, mut folders) = self.walk_with_paths(true)?;
        entries.sort_by(|a, b| a.0.path.cmp(&b.0.path));
        folders.sort();
        let note_targets: Vec<(String, PathBuf)> = entries
            .iter()
            .filter(|(file, _, _)| file.kind == FileKind::Note)
            .map(|(file, real, _)| (file.path.clone(), real.clone()))
            .collect();
        let notes = read_verified_note_entries(&note_targets);
        let files = entries.into_iter().map(|(file, _, _)| file).collect();
        Ok(VaultSnapshot { files, folders, notes })
    }

    pub fn read_image(&self, path: &str) -> Result<Vec<u8>, VaultError> {
        Ok(fs::read(self.resolve(path, FileKind::Image)?)?)
    }

    /// Resolves a vault-relative image path to its canonical file inside the vault.
    pub fn image_path(&self, path: &str) -> Result<PathBuf, VaultError> {
        self.resolve(path, FileKind::Image)
    }

    /// Creates a note, and its folders inside the vault. Never replaces a file: the check
    /// and the create are one step (`create_new`), so a name taken a moment ago is refused.
    pub fn create_note(&self, path: &str, text: &str) -> Result<(), VaultError> {
        self.create(path, FileKind::Note, text.as_bytes())
    }

    /// Creates a note exclusively, returning `Ok(true)` if created or `Ok(false)` if a file
    /// already existed at `path` (typed `VaultError::Exists`). Never replaces an existing file.
    pub fn create_note_if_absent(&self, path: &str, text: &str) -> Result<bool, VaultError> {
        match self.create(path, FileKind::Note, text.as_bytes()) {
            Ok(()) => Ok(true),
            Err(err) if err.is_exists() => Ok(false),
            Err(err) => Err(err),
        }
    }

    /// Resolve a visible, existing folder without following aliases.
    pub(crate) fn folder_path(&self, path: &str) -> Result<PathBuf, VaultError> {
        self.existing_folder(visible_folder_path(path)?)
    }

    /// The parent must already exist. Create one visible folder without replacing anything.
    pub fn create_folder(&self, path: &str) -> Result<(), VaultError> {
        let relative = visible_folder_path(path)?;
        let invalid = || VaultError::InvalidPath(path.to_owned());
        let parent = relative.parent().ok_or_else(invalid)?;
        let target = self.existing_folder(parent)?.join(relative.file_name().ok_or_else(invalid)?);
        match fs::create_dir(target) {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => Err(VaultError::Exists(path.to_owned())),
            Err(err) => Err(err.into()),
        }
    }

    /// Visible directories, including empty ones. Never follow aliases or hidden directories.
    pub fn list_folders(&self) -> Result<Vec<String>, VaultError> {
        fn walk(vault: &Vault, dir: &Path, folders: &mut Vec<String>) -> Result<(), VaultError> {
            for entry in fs::read_dir(dir)? {
                let entry = entry?;
                if entry.file_name().to_string_lossy().starts_with('.') || !entry.file_type()?.is_dir() { continue; }
                if let Some(path) = vault.relative(&entry.path()) { folders.push(path); }
                let _ = walk(vault, &entry.path(), folders);
            }
            Ok(())
        }
        let mut folders = Vec::new();
        walk(self, &self.root, &mut folders)?;
        folders.sort();
        Ok(folders)
    }

    /// Removes a note from the library by moving it into a unique folder in the vault's
    /// hidden `.trash`. No image or other note is removed, and no trash entry is replaced.
    pub fn trash_note(&self, path: &str, expected: &str) -> Result<String, VaultError> {
        self.trash_note_with(path, expected, || {})
    }

    fn trash_note_with(
        &self,
        path: &str,
        expected: &str,
        before_move: impl FnOnce(),
    ) -> Result<String, VaultError> {
        let locked = self.lock_paths(&[path.to_owned()]);
        let _guards: Vec<MutexGuard<'_, ()>> = locked
            .iter()
            .map(|m| m.lock().unwrap_or_else(|p| p.into_inner()))
            .collect();
        self.trash_note_with_unlocked(path, expected, before_move)
    }

    fn trash_note_with_unlocked(
        &self,
        path: &str,
        expected: &str,
        before_move: impl FnOnce(),
    ) -> Result<String, VaultError> {
        let relative = plain_path(path, FileKind::Note)?;
        // Never delete the target of an alias, including an alias to another note in the vault.
        self.reject_symlinks(relative, path)?;
        let real = self.resolve(path, FileKind::Note)?;
        if fs::read(&real)? != expected.as_bytes() {
            return Err(VaultError::Changed(path.to_owned()));
        }
        self.move_checked_to_trash(real, path, expected.as_bytes(), before_move)
    }

    fn move_checked_to_trash(
        &self,
        real: PathBuf,
        path: &str,
        expected: &[u8],
        before_move: impl FnOnce(),
    ) -> Result<String, VaultError> {
        let trash = self.root.join(".trash");
        match fs::create_dir(&trash) {
            Ok(()) => (),
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => (),
            Err(err) => return Err(err.into()),
        }
        let metadata = fs::symlink_metadata(&trash)?;
        if !metadata.is_dir() || metadata.file_type().is_symlink() {
            return Err(VaultError::InvalidPath(".trash".to_owned()));
        }
        static DELETIONS: AtomicU64 = AtomicU64::new(0);
        let folder = loop {
            let id = DELETIONS.fetch_add(1, Ordering::Relaxed);
            let folder = trash.join(format!("epizen-{}-{id}", std::process::id()));
            match fs::create_dir(&folder) {
                Ok(()) => break folder,
                Err(err) if err.kind() == io::ErrorKind::AlreadyExists => continue,
                Err(err) => return Err(err.into()),
            }
        };
        let target = folder.join(
            real.file_name()
                .ok_or_else(|| VaultError::InvalidPath(path.to_owned()))?,
        );
        before_move();
        if let Err(err) = fs::rename(&real, &target) {
            let _ = fs::remove_dir(&folder);
            return Err(err.into());
        }
        // Check the file actually moved, not just the earlier read. Restore a conflicting
        // version without ever replacing a note another writer created in the meantime.
        if !fs::symlink_metadata(&target).is_ok_and(|metadata| metadata.is_file())
            || !fs::read(&target).is_ok_and(|bytes| bytes == expected)
        {
            if fs::hard_link(&target, &real).is_ok() {
                fs::remove_file(&target)?;
                fs::remove_dir(&folder)?;
                sync_parent_dir(&real);
                return Err(VaultError::Changed(path.to_owned()));
            }
            return Err(VaultError::Io(io::Error::other(format!(
                "The file changed while deleting. Its moved version is preserved at {}",
                target.display()
            ))));
        }
        sync_parent_dir(&real);
        sync_parent_dir(&target);
        Ok(target
            .strip_prefix(&self.root)
            .map_err(|_| VaultError::InvalidPath(path.to_owned()))?
            .to_string_lossy()
            .into_owned())
    }

    /// Renames or moves one note to an existing folder. The moved file is
    /// checked after the atomic move, so an outside edit between the read and move survives.
    pub fn rename_note(
        &self,
        path: &str,
        destination: &str,
        expected: &str,
    ) -> Result<(), VaultError> {
        self.rename_note_with(path, destination, expected, || {})
    }

    fn rename_note_with(
        &self,
        path: &str,
        destination: &str,
        expected: &str,
        before_move: impl FnOnce(),
    ) -> Result<(), VaultError> {
        let locked = self.lock_paths(&[path.to_owned(), destination.to_owned()]);
        let _guards: Vec<MutexGuard<'_, ()>> = locked
            .iter()
            .map(|m| m.lock().unwrap_or_else(|p| p.into_inner()))
            .collect();
        self.rename_note_with_unlocked(path, destination, expected, before_move)
    }

    fn rename_note_with_unlocked(
        &self,
        path: &str,
        destination: &str,
        expected: &str,
        before_move: impl FnOnce(),
    ) -> Result<(), VaultError> {
        let from = plain_path(path, FileKind::Note)?;
        self.reject_symlinks(from, path)?;
        let source = self.resolve(path, FileKind::Note)?;
        let target = self.rename_target(path, destination)?;
        if fs::read(&source)? != expected.as_bytes() {
            return Err(VaultError::Changed(path.to_owned()));
        }
        before_move();
        // Recheck the destination folder after the edit/validation window.
        self.rename_target(path, destination)?;
        rename_exclusive(&source, &target).map_err(|err| match err.kind() {
            io::ErrorKind::AlreadyExists => VaultError::Exists(destination.to_owned()),
            _ => VaultError::Io(err),
        })?;
        if !fs::read(&target).is_ok_and(|bytes| bytes == expected.as_bytes()) {
            if rename_exclusive(&target, &source).is_ok() {
                sync_parent_dir(&source);
                sync_parent_dir(&target);
                return Err(VaultError::Changed(path.to_owned()));
            }
            return Err(VaultError::Io(io::Error::other(format!(
                "the note changed while renaming; its moved version is preserved at {destination}"
            ))));
        }
        sync_parent_dir(&source);
        sync_parent_dir(&target);
        Ok(())
    }

    /// Preflight every affected note, apply guarded link edits, and rename last. If any step
    /// conflicts, restore completed edits only while they still contain our text.
    pub fn rename_note_and_links(&self, path: &str, destination: &str, expected: &str, edits: &[NoteEdit]) -> Result<(), VaultError> {
        self.rename_note_and_links_with(path, destination, expected, edits, |_| {})
    }

    fn rename_note_and_links_with(&self, path: &str, destination: &str, expected: &str, edits: &[NoteEdit], before_step: impl FnMut(usize)) -> Result<(), VaultError> {
        let source = self.resolve(path, FileKind::Note)?;
        let target = self.rename_target(path, destination)?;
        if let Ok(meta) = fs::symlink_metadata(&target)
            && (meta.file_type().is_symlink() || target.canonicalize()? != source)
        {
            return Err(VaultError::Exists(destination.to_owned()));
        }
        let renamed_text = edits.iter().find(|edit| edit.path == path).map_or(expected, |edit| edit.text.as_str());
        self.edit_before_move(&source, Some(path), &[destination], expected, edits, before_step, || {
            self.rename_note_with_unlocked(path, destination, renamed_text, || {})
        })
    }

    fn rename_target(&self, path: &str, destination: &str) -> Result<PathBuf, VaultError> {
        let from = plain_path(path, FileKind::Note)?;
        let to = plain_path(destination, FileKind::Note)?;
        let invalid = || VaultError::InvalidPath(destination.to_owned());
        if path == destination || (from.parent() != to.parent() && from.file_name() != to.file_name()) {
            return Err(invalid());
        }
        Ok(self.existing_folder(to.parent().ok_or_else(invalid)?)?.join(to.file_name().ok_or_else(invalid)?))
    }

    fn existing_folder(&self, relative: &Path) -> Result<PathBuf, VaultError> {
        let mut path = self.root.clone();
        for part in relative.components() {
            path.push(part);
            if !fs::symlink_metadata(&path)?.is_dir() {
                return Err(VaultError::InvalidPath(relative.display().to_string()));
            }
        }
        Ok(path)
    }

    /// Move a definition to trash only after all its companion edits succeed.
    pub fn trash_note_with_edits(&self, path: &str, expected: &str, edits: &[NoteEdit]) -> Result<String, VaultError> {
        self.trash_note_with_edits_at(path, expected, edits, |_| {})
    }

    fn trash_note_with_edits_at(&self, path: &str, expected: &str, edits: &[NoteEdit], before_step: impl FnMut(usize)) -> Result<String, VaultError> {
        let source = self.resolve(path, FileKind::Note)?;
        self.edit_before_move(&source, None, &[], expected, edits, before_step, || {
            self.trash_note_with_unlocked(path, expected, || {})
        })
    }

    pub(crate) fn lock_paths(&self, paths: &[String]) -> Vec<Arc<Mutex<()>>> {
        let mut keys: Vec<String> = paths.iter().map(|p| normalize_lock_key(p)).collect();
        keys.sort();
        keys.dedup();
        let mut table = self.path_locks.lock().unwrap_or_else(|p| p.into_inner());
        keys.into_iter()
            .map(|key| Arc::clone(table.entry(key).or_insert_with(|| Arc::new(Mutex::new(())))))
            .collect()
    }

    #[allow(clippy::too_many_arguments)]
    fn edit_before_move<T>(
        &self,
        source: &Path,
        allowed_source_edit: Option<&str>,
        extra_lock_paths: &[&str],
        expected: &str,
        edits: &[NoteEdit],
        mut before_step: impl FnMut(usize),
        move_source: impl FnOnce() -> Result<T, VaultError>,
    ) -> Result<T, VaultError> {
        let mut lock_keys = Vec::with_capacity(edits.len() + extra_lock_paths.len() + 1);
        if let Some(rel) = self.relative(source) {
            lock_keys.push(rel);
        }
        for extra in extra_lock_paths {
            lock_keys.push((*extra).to_owned());
        }
        for edit in edits {
            lock_keys.push(edit.path.clone());
        }
        let locked_arcs = self.lock_paths(&lock_keys);
        let _guards: Vec<MutexGuard<'_, ()>> = locked_arcs
            .iter()
            .map(|mutex| mutex.lock().unwrap_or_else(|p| p.into_inner()))
            .collect();

        if fs::read(source)? != expected.as_bytes() {
            return Err(VaultError::Changed(self.relative(source).unwrap_or_default()));
        }
        let mut seen = std::collections::HashSet::new();
        let mut resolved: Vec<PathBuf> = Vec::with_capacity(edits.len());
        for edit in edits {
            let edit_rel = plain_path(&edit.path, FileKind::Note)?;
            self.reject_symlinks(edit_rel, &edit.path)?;
            let real = self.resolve(&edit.path, FileKind::Note)?;
            if !seen.insert(real.clone()) || (real == source && (Some(edit.path.as_str()) != allowed_source_edit || edit.expected != expected)) {
                return Err(VaultError::InvalidPath(edit.path.clone()));
            }
            if fs::read(&real)? != edit.expected.as_bytes() { return Err(VaultError::Changed(edit.path.clone())); }
            if edit.text != edit.expected && fs::metadata(&real)?.permissions().readonly() {
                return Err(VaultError::Io(io::Error::new(
                    io::ErrorKind::PermissionDenied,
                    "note is read-only",
                )));
            }
            resolved.push(real);
        }

        // For multi-file renames (4+ edits), stage temp files, metadata copies and F_BARRIERFSYNC
        // in parallel across worker threads, then run atomic conditional RENAME_SWAPs with full rollback.
        if edits.len() >= 4 {
            let staged_results: Vec<io::Result<Option<PathBuf>>> = std::thread::scope(|scope| {
                let workers = std::thread::available_parallelism()
                    .map_or(1, usize::from)
                    .min(6)
                    .min(edits.len());
                let chunk_size = edits.len().div_ceil(workers);
                let stage_chunk = |edit_chunk: &[NoteEdit], real_chunk: &[PathBuf]| -> Vec<io::Result<Option<PathBuf>>> {
                    edit_chunk
                        .iter()
                        .zip(real_chunk.iter())
                        .map(|(edit, real)| {
                            if edit.text == edit.expected {
                                return Ok(None);
                            }
                            let (temp, mut file) = create_temp(real)?;
                            let res = (|| {
                                file.write_all(edit.text.as_bytes())?;
                                copy_metadata(real, &temp, &file)?;
                                barrier_sync(&file)
                            })();
                            if let Err(err) = res {
                                drop(file);
                                let _ = fs::remove_file(&temp);
                                return Err(err);
                            }
                            Ok(Some(temp))
                        })
                        .collect()
                };
                let mut jobs = Vec::with_capacity(workers);
                for (edit_chunk, real_chunk) in edits.chunks(chunk_size).zip(resolved.chunks(chunk_size)) {
                    let handle = std::thread::Builder::new()
                        .spawn_scoped(scope, move || stage_chunk(edit_chunk, real_chunk));
                    jobs.push((edit_chunk, real_chunk, handle));
                }
                let mut out = Vec::with_capacity(edits.len());
                for (edit_chunk, real_chunk, job) in jobs {
                    match job {
                        Ok(worker) => match worker.join() {
                            Ok(chunk_res) => out.extend(chunk_res),
                            Err(_) => out.push(Err(io::Error::other("stage worker panicked"))),
                        },
                        Err(_) => out.extend(stage_chunk(edit_chunk, real_chunk)),
                    }
                }
                out
            });

            let mut staged: Vec<Option<PathBuf>> = Vec::with_capacity(edits.len());
            let mut stage_err: Option<io::Error> = None;
            for item in staged_results {
                match item {
                    Ok(opt) => staged.push(opt),
                    Err(err) => {
                        if stage_err.is_none() { stage_err = Some(err); }
                        staged.push(None);
                    }
                }
            }
            if let Some(err) = stage_err {
                for temp in staged.into_iter().flatten() {
                    let _ = fs::remove_file(temp);
                }
                return Err(err.into());
            }

            let mut applied: Vec<&NoteEdit> = Vec::new();
            for (index, ((edit, real), temp_opt)) in edits.iter().zip(resolved.iter()).zip(staged.iter_mut()).enumerate() {
                before_step(index);
                let Some(temp) = temp_opt.take() else {
                    applied.push(edit);
                    continue;
                };
                if let Err(error) = commit_staged_swap(&edit.path, real, temp, &edit.text, &edit.expected) {
                    for leftover in staged.into_iter().flatten() {
                        let _ = fs::remove_file(leftover);
                    }
                    return Err(self.rollback_note_edits(&applied, error));
                }
                applied.push(edit);
            }
            before_step(edits.len());
            return move_source().map_err(|error| self.rollback_note_edits(&applied, error));
        }

        let mut applied: Vec<&NoteEdit> = Vec::new();
        for (index, edit) in edits.iter().enumerate() {
            before_step(index);
            if let Err(error) = self.write_text_with_unlocked(&edit.path, FileKind::Note, &edit.text, &edit.expected, |_| {}) {
                return Err(self.rollback_note_edits(&applied, error));
            }
            applied.push(edit);
        }
        before_step(edits.len());
        move_source().map_err(|error| self.rollback_note_edits(&applied, error))
    }

    fn rollback_note_edits(&self, applied: &[&NoteEdit], cause: VaultError) -> VaultError {
        let mut conflicts = Vec::new();
        for edit in applied.iter().rev() {
            if self.write_text_with_unlocked(&edit.path, FileKind::Note, &edit.expected, &edit.text, |_| {}).is_err() {
                conflicts.push(edit.path.as_str());
            }
        }
        if conflicts.is_empty() { return cause; }
        VaultError::Io(io::Error::other(format!(
            "{cause}. These notes changed again and could not be rolled back; their current text was preserved: {}", conflicts.join(", ")
        )))
    }

    /// A validated local note path for Finder; aliases may not escape the vault.
    pub fn note_path(&self, path: &str) -> Result<PathBuf, VaultError> {
        self.resolve(path, FileKind::Note)
    }

    /// Creates an image (a cover the library downloaded), and its folders inside the vault.
    /// The path must end in an image extension. Like a note, it never replaces a file.
    pub fn create_file(&self, path: &str, bytes: &[u8]) -> Result<(), VaultError> {
        self.create(path, FileKind::Image, bytes)
    }

    /// Checks whether a regular, non-symlink image exists at `path` strictly inside the vault.
    /// Refuses traversal, hidden segments, non-image extensions, and any symlink along the path.
    pub fn has_confined_image(&self, path: &str) -> Result<bool, VaultError> {
        let relative = plain_path(path, FileKind::Image)?;
        let mut cursor = self.root.clone();
        for component in relative.components() {
            cursor.push(component);
            match fs::symlink_metadata(&cursor) {
                Ok(meta) => {
                    if meta.file_type().is_symlink() {
                        return Err(VaultError::InvalidPath(path.to_owned()));
                    }
                }
                Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(false),
                Err(err) => return Err(err.into()),
            }
        }
        let real = self.resolve(path, FileKind::Image)?;
        if fs::symlink_metadata(&real)?.file_type().is_symlink() {
            return Err(VaultError::InvalidPath(path.to_owned()));
        }
        Ok(true)
    }

    /// Atomically writes a new image into the vault (temp file + fsync + non-clobbering link)
    /// without ever overwriting an existing file or traversing any symlink along the path.
    /// Returns `Ok(true)` when newly created, or `Ok(false)` when a valid confined image already exists.
    pub fn create_image_if_absent_atomic(&self, path: &str, bytes: &[u8]) -> Result<bool, VaultError> {
        let relative = plain_path(path, FileKind::Image)?;
        // Refuse symlinks on every existing path component (parent folders and leaf).
        let mut cursor = self.root.clone();
        for component in relative.components() {
            cursor.push(component);
            match fs::symlink_metadata(&cursor) {
                Ok(meta) => {
                    if meta.file_type().is_symlink() {
                        return Err(VaultError::InvalidPath(path.to_owned()));
                    }
                }
                Err(err) if err.kind() == io::ErrorKind::NotFound => break,
                Err(err) => return Err(err.into()),
            }
        }
        if self.has_confined_image(path)? {
            return Ok(false);
        }
        let target = self.new_path(path, FileKind::Image)?;
        match fs::symlink_metadata(&target) {
            Ok(meta) if meta.file_type().is_file() && !meta.file_type().is_symlink() => {
                if self.has_confined_image(path)? {
                    return Ok(false);
                }
            }
            Ok(_) => return Err(VaultError::InvalidPath(path.to_owned())),
            Err(err) if err.kind() == io::ErrorKind::NotFound => {}
            Err(err) => return Err(err.into()),
        }
        let (temp, mut file) = create_temp(&target)?;
        let write_res = file.write_all(bytes).and_then(|()| barrier_sync(&file));
        drop(file);
        if let Err(err) = write_res {
            let _ = fs::remove_file(&temp);
            return Err(err.into());
        }
        match fs::hard_link(&temp, &target) {
            Ok(()) => {
                let _ = fs::remove_file(&temp);
                sync_parent_dir(&target);
                Ok(true)
            }
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
                let _ = fs::remove_file(&temp);
                if self.has_confined_image(path)? {
                    Ok(false)
                } else {
                    Err(VaultError::InvalidPath(path.to_owned()))
                }
            }
            Err(err) if err.kind() == io::ErrorKind::Unsupported => {
                let _ = fs::remove_file(&temp);
                match self.create_unlocked(path, FileKind::Image, bytes) {
                    Ok(()) => Ok(true),
                    Err(VaultError::Exists(_)) => {
                        if self.has_confined_image(path)? {
                            Ok(false)
                        } else {
                            Err(VaultError::InvalidPath(path.to_owned()))
                        }
                    }
                    Err(other) => Err(other),
                }
            }
            Err(err) => {
                let _ = fs::remove_file(&temp);
                Err(err.into())
            }
        }
    }

    /// Streams a general attachment or image into the vault atomically via hidden temp file,
    /// `barrier_sync`, and non-clobbering link so readers never observe empty or partial bytes.
    /// Refuses `.md` and `.base` paths so shared files cannot create rogue indexed notes or bases.
    pub fn create_attachment_from_reader<R: Read>(
        &self,
        path: &str,
        reader: &mut R,
        max_bytes: u64,
    ) -> Result<(FileKind, u64, String), VaultError> {
        let locked = self.lock_paths(&[path.to_owned()]);
        let _guards: Vec<MutexGuard<'_, ()>> = locked
            .iter()
            .map(|m| m.lock().unwrap_or_else(|p| p.into_inner()))
            .collect();
        let relative = plain_relative(path)?;
        let kind = match kind_of(relative) {
            Some(FileKind::Image) => FileKind::Image,
            Some(FileKind::Attachment) => FileKind::Attachment,
            _ => return Err(VaultError::WrongKind(path.to_owned())),
        };
        let target = self.new_path(path, kind)?;
        if fs::symlink_metadata(&target).is_ok() {
            return Err(VaultError::Exists(path.to_owned()));
        }
        let (temp, mut file) = create_temp(&target)?;
        let mut hasher = Sha256::new();
        let mut buf = [0u8; 64 * 1024];
        let mut total: u64 = 0;
        let write_result: Result<(), VaultError> = loop {
            match reader.read(&mut buf) {
                Ok(0) => break Ok(()),
                Ok(n) => {
                    total = total.saturating_add(n as u64);
                    if total > max_bytes {
                        break Err(VaultError::Io(io::Error::other(format!(
                            "Attachment exceeds the {max_bytes}-byte limit."
                        ))));
                    }
                    hasher.update(&buf[..n]);
                    if let Err(err) = file.write_all(&buf[..n]) {
                        break Err(err.into());
                    }
                }
                Err(err) => break Err(err.into()),
            }
        };
        if let Err(err) = write_result.and_then(|()| barrier_sync(&file).map_err(VaultError::from)) {
            drop(file);
            let _ = fs::remove_file(&temp);
            return Err(err);
        }
        drop(file);
        link_exclusive_temp(&temp, &target, path)?;
        sync_parent_dir(&target);
        Ok((kind, total, format!("{:x}", hasher.finalize())))
    }

    /// Checks whether an existing vault attachment or image matches an exact SHA-256 digest.
    /// Used for idempotent crash recovery within the same capture request.
    pub fn attachment_exists_with_digest(&self, path: &str, expected_sha256: &str) -> Result<bool, VaultError> {
        let relative = plain_relative(path)?;
        let kind = match kind_of(relative) {
            Some(FileKind::Image) => FileKind::Image,
            Some(FileKind::Attachment) => FileKind::Attachment,
            _ => return Err(VaultError::WrongKind(path.to_owned())),
        };
        let real = match self.resolve(path, kind) {
            Ok(real) => real,
            Err(VaultError::NotFound(_)) => return Ok(false),
            Err(err) => return Err(err),
        };
        let (mut file, _) = open_no_follow_read(&real)?;
        let mut hasher = Sha256::new();
        let mut buf = [0u8; 64 * 1024];
        loop {
            let n = file.read(&mut buf)?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
        }
        Ok(format!("{:x}", hasher.finalize()) == expected_sha256)
    }

    fn create(&self, path: &str, kind: FileKind, bytes: &[u8]) -> Result<(), VaultError> {
        let locked = self.lock_paths(&[path.to_owned()]);
        let _guards: Vec<MutexGuard<'_, ()>> = locked
            .iter()
            .map(|m| m.lock().unwrap_or_else(|p| p.into_inner()))
            .collect();
        self.create_unlocked(path, kind, bytes)
    }

    fn create_unlocked(&self, path: &str, kind: FileKind, bytes: &[u8]) -> Result<(), VaultError> {
        let target = self.new_path(path, kind)?;
        if fs::symlink_metadata(&target).is_ok() {
            return Err(VaultError::Exists(path.to_owned()));
        }
        let (temp, mut file) = create_temp(&target)?;
        if let Err(err) = file.write_all(bytes).and_then(|()| barrier_sync(&file)) {
            drop(file);
            let _ = fs::remove_file(&temp);
            return Err(err.into());
        }
        drop(file);
        link_exclusive_temp(&temp, &target, path)?;
        sync_parent_dir(&target);
        Ok(())
    }

    /// Replaces a note's text, only while the note still holds `expected`: the text the app
    /// last read or wrote. Saving the text it already holds writes nothing.
    ///
    /// The new text goes to a hidden file beside the note, with the note's extended attributes
    /// (Finder tags, comments), creation date and permissions, and then trades places with the
    /// note in one step. The file that comes out is exactly what was at the note's path at that
    /// moment: if it isn't `expected`, someone saved meanwhile, and it goes straight back, the
    /// same file, so their save stands as they wrote it and ours reports `Changed`.
    pub fn write_note(&self, path: &str, text: &str, expected: &str) -> Result<(), VaultError> {
        self.write_note_with(path, text, expected, |_| {})
    }

    /// `write_note`, with a hook that runs just before each swap, for tests to save "meanwhile".
    fn write_note_with(
        &self,
        path: &str,
        text: &str,
        expected: &str,
        before: impl FnMut(Step),
    ) -> Result<(), VaultError> {
        self.write_text_with(path, FileKind::Note, text, expected, before)
    }

    fn write_text_with(
        &self,
        path: &str,
        kind: FileKind,
        text: &str,
        expected: &str,
        before: impl FnMut(Step),
    ) -> Result<(), VaultError> {
        let locked = self.lock_paths(&[path.to_owned()]);
        let _guards: Vec<MutexGuard<'_, ()>> = locked
            .iter()
            .map(|m| m.lock().unwrap_or_else(|p| p.into_inner()))
            .collect();
        self.write_text_with_unlocked(path, kind, text, expected, before)
    }

    fn write_text_with_unlocked(
        &self,
        path: &str,
        kind: FileKind,
        text: &str,
        expected: &str,
        mut before: impl FnMut(Step),
    ) -> Result<(), VaultError> {
        let changed = || VaultError::Changed(path.to_owned());
        let relative = plain_path(path, kind)?;
        self.reject_symlinks(relative, path)?;
        let real = self.resolve(path, kind)?;
        if fs::read(&real)? != expected.as_bytes() {
            return Err(changed());
        }
        if text == expected {
            return Ok(());
        }
        if fs::metadata(&real)?.permissions().readonly() {
            return Err(VaultError::Io(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "note is read-only",
            )));
        }
        // Only a file this call creates is ever removed.
        let (temp, mut file) = create_temp(&real)?;
        let prepared = (|| {
            file.write_all(text.as_bytes())?;
            copy_metadata(&real, &temp, &file)?;
            barrier_sync(&file)
        })()
        .and_then(|()| {
            before(Step::Swap);
            swap(&temp, &real)
        });
        if let Err(err) = prepared {
            let _ = fs::remove_file(&temp);
            return Err(err.into());
        }
        // `temp` now holds whatever was at the note's path when the two traded places.
        if fs::read(&temp).is_ok_and(|replaced| replaced == expected.as_bytes()) {
            fs::remove_file(&temp)?;
            sync_parent_dir(&real);
            return Ok(());
        }
        before(Step::SwapBack);
        let kept = |detail: String| {
            // A version nobody checked stays beside the note, hidden, rather than being lost.
            VaultError::Io(io::Error::other(format!(
                "the note changed on disk while saving; another version of it is kept as {}{detail}",
                temp.display()
            )))
        };
        // The note should hold ours now. If it doesn't, someone saved after us: theirs is the newest
        // and stays the note; the older outside save we took out is kept aside.
        if !fs::read(&real).is_ok_and(|now| now == text.as_bytes()) {
            return Err(kept(String::new()));
        }
        if let Err(err) = swap(&temp, &real) {
            return Err(kept(format!(": {err}")));
        }
        // Their file is the note again. What came out is removed only if it is exactly ours;
        // if yet another save landed in that last instant, that one came out, and it is kept.
        if fs::read(&temp).is_ok_and(|ours| ours == text.as_bytes()) {
            fs::remove_file(&temp)?;
            sync_parent_dir(&real);
            return Err(changed());
        }
        Err(kept(String::new()))
    }

    /// Walks the visible vault, retaining paths and stamps for the guarded note reader.
    /// Directory discovery and metadata work share a single bounded queue.
    pub(crate) fn walk_with_paths(
        &self,
        collect_folders: bool,
    ) -> Result<WalkedEntries, VaultError> {
        self.walk_with_workers(WalkMode::Inventory { collect_folders }, walk_workers())
    }

    /// The guarded open returns a fresh stamp for every note being read. Only
    /// active tabs skipped by the reader need stamps during this traversal.
    pub(crate) fn note_read_targets(
        &self,
        already_open: &HashSet<&str>,
    ) -> Result<Vec<WalkedFile>, VaultError> {
        let (mut files, _) = self.walk_with_workers(WalkMode::Bodies { already_open }, walk_workers())?;
        files.sort_by(|a, b| a.0.path.cmp(&b.0.path));
        Ok(files)
    }

    fn walk_with_workers(
        &self,
        mode: WalkMode<'_>,
        workers: usize,
    ) -> Result<WalkedEntries, VaultError> {
        let mut files = Vec::new();
        let mut folders = Vec::new();
        let mut pending = VecDeque::new();

        discover_entries(
            &self.root,
            "",
            mode,
            &mut pending,
            &mut files,
            &mut folders,
            &mut Vec::new(),
        )?;
        if pending.is_empty() {
            return Ok((files, folders));
        }

        let queue = WalkQueue {
            state: Mutex::new((pending, 0)),
            ready: Condvar::new(),
        };
        let consume = || {
            let mut local_files = Vec::new();
            let mut local_folders = Vec::new();
            let mut raw = Vec::new();
            while let Some((job, mut active)) = queue.next() {
                match job {
                    WalkJob::Directory(dir, prefix) => {
                        // An unreadable subfolder does not hide its siblings.
                        let _ = discover_entries(
                            &dir,
                            &prefix,
                            mode,
                            &mut active.children,
                            &mut local_files,
                            &mut local_folders,
                            &mut raw,
                        );
                    }
                    WalkJob::Metadata(batch) => collect_metadata(batch.into_iter(), &mut local_files),
                }
            }
            (local_files, local_folders)
        };

        // Always consume on this thread too. A refused spawn cannot lose a batch.
        std::thread::scope(|scope| {
            let handles: Vec<_> = (1..workers)
                .filter_map(|_| std::thread::Builder::new().spawn_scoped(scope, consume).ok())
                .collect();
            let mut append = |(mut found, mut dirs): WalkedEntries| {
                files.append(&mut found);
                folders.append(&mut dirs);
            };
            append(consume());
            for handle in handles {
                append(handle.join().map_err(|_| io::Error::other("vault walker panicked"))?);
            }
            Ok((files, folders))
        })
    }

    fn relative(&self, path: &Path) -> Option<String> {
        let parts: Option<Vec<&str>> = path
            .strip_prefix(&self.root)
            .ok()?
            .components()
            .map(|part| part.as_os_str().to_str())
            .collect();
        Some(parts?.join("/"))
    }

    /// Refuses any symlink component along `relative` inside the vault (including in-vault aliases).
    fn reject_symlinks(&self, relative: &Path, display: &str) -> Result<(), VaultError> {
        let mut checked = self.root.clone();
        for part in relative.components() {
            checked.push(part);
            let meta = match fs::symlink_metadata(&checked) {
                Ok(meta) => meta,
                Err(err) if err.kind() == io::ErrorKind::NotFound => {
                    return Err(VaultError::NotFound(display.to_owned()));
                }
                Err(err) => return Err(err.into()),
            };
            if meta.file_type().is_symlink() {
                return Err(VaultError::InvalidPath(display.to_owned()));
            }
        }
        Ok(())
    }

    /// Turns a vault-relative path from the frontend into a real file inside the vault.
    fn resolve(&self, path: &str, expected: FileKind) -> Result<PathBuf, VaultError> {
        let relative = plain_path(path, expected)?;
        let real = match self.root.join(relative).canonicalize() {
            Ok(real) => real,
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                return Err(VaultError::NotFound(path.to_owned()));
            }
            Err(err) => return Err(err.into()),
        };
        // A symlink inside the vault can still point outside it.
        if !real.starts_with(&self.root) || !real.is_file() {
            return Err(VaultError::InvalidPath(path.to_owned()));
        }
        Ok(real)
    }

    /// Where a new note or image goes: a plain path whose existing folders all lie inside the
    /// vault (a symlinked folder can't carry it out), with the missing folders created.
    fn new_path(&self, path: &str, kind: FileKind) -> Result<PathBuf, VaultError> {
        let relative = plain_path(path, kind)?;
        let invalid = || VaultError::InvalidPath(path.to_owned());
        let name = relative.file_name().ok_or_else(invalid)?;
        let folder = self.root.join(relative.parent().ok_or_else(invalid)?);
        let mut existing = folder.as_path();
        while !existing.exists() {
            existing = existing.parent().ok_or_else(invalid)?;
        }
        let real = existing.canonicalize()?;
        if !real.starts_with(&self.root) || !real.is_dir() {
            return Err(invalid());
        }
        let missing = folder.strip_prefix(existing).map_err(|_| invalid())?;
        fs::create_dir_all(real.join(missing))?;
        Ok(real.join(missing).join(name))
    }
}

/// A new hidden file beside the note, which the vault listing skips, named for this one save.
/// A name that exists already (left by a crash) is passed over, never opened or removed.
fn create_temp(real: &Path) -> io::Result<(PathBuf, fs::File)> {
    static SAVES: AtomicU64 = AtomicU64::new(0);
    let raw_name = real
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let mut base_end = raw_name.len().min(180);
    while base_end > 0 && !raw_name.is_char_boundary(base_end) {
        base_end -= 1;
    }
    let name = &raw_name[..base_end];
    loop {
        let save = SAVES.fetch_add(1, Ordering::Relaxed);
        let temp = real.with_file_name(format!(".{name}.epizen-{}-{save}.tmp", std::process::id()));
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)
        {
            Ok(file) => return Ok((temp, file)),
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists && save < 1_000_000 => continue,
            Err(err) => return Err(err),
        }
    }
}

/// What a note keeps across a save besides its text: extended attributes, creation date and
/// permissions, in that order. Read-only files are refused before swapping; unsupported
/// creation-time or xattr updates are skipped rather than failing the save.
fn copy_metadata(from: &Path, to: &Path, file: &fs::File) -> io::Result<()> {
    let metadata = fs::metadata(from)?;
    if metadata.permissions().readonly() {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "note is read-only",
        ));
    }
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    if let Ok(names) = xattr::list(from) {
        for name in names {
            if let Ok(Some(value)) = xattr::get(from, &name) {
                let _ = xattr::set(to, &name, &value);
            }
        }
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let _ = to;
    #[cfg(target_os = "macos")]
    if let Ok(created) = metadata.created() {
        use std::os::macos::fs::FileTimesExt;
        if let Err(err) = file.set_times(fs::FileTimes::new().set_created(created)) {
            let ignorable = matches!(
                err.kind(),
                io::ErrorKind::Unsupported | io::ErrorKind::PermissionDenied
            ) || matches!(
                err.raw_os_error(),
                Some(libc::ENOTSUP | libc::EPERM | libc::EOPNOTSUPP)
            );
            if !ignorable {
                return Err(err);
            }
        }
    }
    file.set_permissions(metadata.permissions())
}

/// Atomically move only when the destination does not exist.
#[cfg(any(target_os = "macos", target_os = "ios"))]
fn rename_exclusive(from: &Path, to: &Path) -> io::Result<()> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let from = CString::new(from.as_os_str().as_bytes())?;
    let to = CString::new(to.as_os_str().as_bytes())?;
    // SAFETY: both paths are NUL-terminated and live for the duration of this call.
    if unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_EXCL) } == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(any(target_os = "android", target_os = "linux"))]
fn rename_exclusive(from: &Path, to: &Path) -> io::Result<()> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    const RENAME_NOREPLACE: libc::c_uint = 1;
    let from_c = CString::new(from.as_os_str().as_bytes())?;
    let to_c = CString::new(to.as_os_str().as_bytes())?;
    // SAFETY: both paths are NUL-terminated and live for the duration of the syscall.
    let rc = unsafe {
        libc::syscall(
            libc::SYS_renameat2,
            libc::AT_FDCWD,
            from_c.as_ptr(),
            libc::AT_FDCWD,
            to_c.as_ptr(),
            RENAME_NOREPLACE,
        )
    };
    if rc == 0 {
        return Ok(());
    }
    let err = io::Error::last_os_error();
    match err.raw_os_error() {
        Some(libc::EINVAL | libc::ENOSYS | libc::EOPNOTSUPP) => rename_exclusive_fallback(from, to),
        _ => Err(err),
    }
}

#[cfg(any(target_os = "android", target_os = "linux", test))]
fn rename_exclusive_fallback(from: &Path, to: &Path) -> io::Result<()> {
    match fs::hard_link(from, to) {
        Ok(()) => {
            if let Err(err) = fs::remove_file(from) {
                let _ = fs::remove_file(to);
                return Err(err);
            }
            Ok(())
        }
        Err(err) if err.kind() == io::ErrorKind::AlreadyExists => Err(err),
        Err(err)
            if matches!(
                err.raw_os_error(),
                Some(libc::EPERM | libc::EACCES | libc::EOPNOTSUPP | libc::EXDEV | libc::ENOSYS)
            ) =>
        {
            if fs::symlink_metadata(to).is_ok() {
                return Err(io::Error::new(
                    io::ErrorKind::AlreadyExists,
                    "destination already exists",
                ));
            }
            fs::rename(from, to)
        }
        Err(err) => Err(err),
    }
}

#[cfg(not(any(
    target_os = "macos",
    target_os = "ios",
    target_os = "android",
    target_os = "linux"
)))]
fn rename_exclusive(_: &Path, _: &Path) -> io::Result<()> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "Renaming notes requires macOS, iOS, Android, or Linux.",
    ))
}

/// Trades the two paths' files in one step (Darwin `renamex_np` with `RENAME_SWAP` on macOS/iOS,
/// `renameat2(RENAME_EXCHANGE)` with rollback-safe backup swap fallback on Android/Linux).
#[cfg(any(target_os = "macos", target_os = "ios"))]
fn swap(a: &Path, b: &Path) -> io::Result<()> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let (from, to) = (
        CString::new(a.as_os_str().as_bytes())?,
        CString::new(b.as_os_str().as_bytes())?,
    );
    // SAFETY: both are valid NUL-terminated paths that outlive the call; renamex_np only reads them.
    if unsafe { libc::renamex_np(from.as_ptr(), to.as_ptr(), libc::RENAME_SWAP) } == 0 {
        return Ok(());
    }
    let err = io::Error::last_os_error();
    match err.raw_os_error() {
        Some(libc::ENOTSUP | libc::EINVAL) => Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "this drive can't swap files in one step (exFAT, FAT or a network share), so Epizen doesn't save notes on it",
        )),
        _ => Err(err),
    }
}

#[cfg(any(target_os = "android", target_os = "linux"))]
fn swap(a: &Path, b: &Path) -> io::Result<()> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    const RENAME_EXCHANGE: libc::c_uint = 2;
    let (from, to) = (
        CString::new(a.as_os_str().as_bytes())?,
        CString::new(b.as_os_str().as_bytes())?,
    );
    // SAFETY: both are valid NUL-terminated paths that outlive the syscall.
    let rc = unsafe {
        libc::syscall(
            libc::SYS_renameat2,
            libc::AT_FDCWD,
            from.as_ptr(),
            libc::AT_FDCWD,
            to.as_ptr(),
            RENAME_EXCHANGE,
        )
    };
    if rc == 0 {
        return Ok(());
    }
    let err = io::Error::last_os_error();
    match err.raw_os_error() {
        Some(libc::EINVAL | libc::ENOSYS | libc::EOPNOTSUPP) => swap_fallback(a, b),
        _ => Err(err),
    }
}

#[cfg(any(target_os = "android", target_os = "linux", test))]
fn swap_fallback(a: &Path, b: &Path) -> io::Result<()> {
    static SWAPS: AtomicU64 = AtomicU64::new(0);
    let parent = b.parent().ok_or_else(|| {
        io::Error::new(io::ErrorKind::InvalidInput, "swap target has no parent directory")
    })?;
    let raw_name = b
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("note");
    let mut base_end = raw_name.len().min(180);
    while base_end > 0 && !raw_name.is_char_boundary(base_end) {
        base_end -= 1;
    }
    let base_name = &raw_name[..base_end];
    let pid = std::process::id();
    let backup = loop {
        let seq = SWAPS.fetch_add(1, Ordering::Relaxed);
        let candidate = parent.join(format!(".{base_name}.epizen-swap-{pid}-{seq}.tmp"));
        if fs::symlink_metadata(&candidate).is_err() {
            break candidate;
        }
    };
    fs::rename(b, &backup)?;
    if let Err(err) = fs::rename(a, b) {
        let _ = fs::rename(&backup, b);
        return Err(err);
    }
    if let Err(err) = fs::rename(&backup, a) {
        let _ = fs::rename(b, a);
        let _ = fs::rename(&backup, b);
        return Err(err);
    }
    Ok(())
}

#[cfg(not(any(
    target_os = "macos",
    target_os = "ios",
    target_os = "android",
    target_os = "linux"
)))]
fn swap(_: &Path, _: &Path) -> io::Result<()> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "Epizen saves notes only on macOS, iOS, Android, or Linux.",
    ))
}

/// The two moments a save trades files: putting the new text in, and putting an outside save back.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Step {
    Swap,
    SwapBack,
}

/// A vault-relative path made only of plain names, none hidden.
fn plain_relative(path: &str) -> Result<&Path, VaultError> {
    let relative = Path::new(path);
    let plain = !path.is_empty()
        && relative.components().all(|part| match part {
            Component::Normal(name) => !name.to_string_lossy().starts_with('.'),
            _ => false,
        });
    if !plain {
        return Err(VaultError::InvalidPath(path.to_owned()));
    }
    Ok(relative)
}

fn visible_folder_path(path: &str) -> Result<&Path, VaultError> {
    let relative = Path::new(path);
    if path.split('/').any(|part| part.is_empty() || part.starts_with('.') || part.contains(['\\', ':', '\0']))
        || relative.components().any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err(VaultError::InvalidPath(path.to_owned()));
    }
    Ok(relative)
}

pub(crate) fn plain_path(path: &str, expected: FileKind) -> Result<&Path, VaultError> {
    let relative = plain_relative(path)?;
    if kind_of(relative) != Some(expected) {
        return Err(VaultError::WrongKind(path.to_owned()));
    }
    Ok(relative)
}

fn kind_of(path: &Path) -> Option<FileKind> {
    let extension = path.extension().and_then(|extension| extension.to_str()).unwrap_or("").to_ascii_lowercase();
    if extension == "md" {
        Some(FileKind::Note)
    } else if extension == "base" {
        Some(FileKind::Base)
    } else if IMAGE_EXTENSIONS.contains(&extension.as_str()) {
        Some(FileKind::Image)
    } else {
        Some(FileKind::Attachment)
    }
}


#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) struct FileStamp {
    pub mtime_secs: i64,
    pub mtime_nanos: u32,
    pub ino: u64,
    pub size: u64,
}

impl FileStamp {
    pub(crate) fn from_metadata(meta: &fs::Metadata) -> Self {
        let (mtime_secs, mtime_nanos) = meta
            .modified()
            .ok()
            .map(system_time_to_stamp)
            .unwrap_or((0, 0));
        #[cfg(unix)]
        let ino = {
            use std::os::unix::fs::MetadataExt;
            meta.ino()
        };
        #[cfg(not(unix))]
        let ino = 0;
        Self {
            mtime_secs,
            mtime_nanos,
            ino,
            size: meta.len(),
        }
    }

    pub(crate) fn modified_ms(&self) -> u64 {
        if self.mtime_secs < 0 {
            return 0;
        }
        (self.mtime_secs as u64)
            .saturating_mul(1_000)
            .saturating_add(u64::from(self.mtime_nanos / 1_000_000))
    }
}

fn system_time_to_stamp(t: std::time::SystemTime) -> (i64, u32) {
    match t.duration_since(std::time::UNIX_EPOCH) {
        Ok(d) => (d.as_secs().min(i64::MAX as u64) as i64, d.subsec_nanos()),
        Err(err) => {
            let d = err.duration();
            let secs = d.as_secs().min(i64::MAX as u64) as i64;
            let nanos = d.subsec_nanos();
            if nanos == 0 {
                (-secs, 0)
            } else {
                (-secs - 1, 1_000_000_000 - nanos)
            }
        }
    }
}

pub(crate) type WalkedEntries = (Vec<WalkedFile>, Vec<String>);

pub const SNAPSHOT_FRAME_MAGIC: &[u8; 4] = b"EZB1";
pub const SNAPSHOT_FRAME_MAGIC_V2: &[u8; 4] = b"EZB2";

/// Compact length-prefixed binary framing for bulk snapshot/note transfers over Tauri IPC:
/// `[4B magic "EZB1"][u32 meta_len][meta_json][u32 note_count]([u32 path_len][path_utf8][u32 text_len][text_utf8])*`
pub fn encode_snapshot_frame(meta_json: &[u8], notes: &[NoteText]) -> Vec<u8> {
    let notes_bytes: usize = notes
        .iter()
        .map(|n| 8 + n.path.len() + n.text.len())
        .sum();
    let mut out = Vec::with_capacity(4 + 4 + meta_json.len() + 4 + notes_bytes);
    out.extend_from_slice(SNAPSHOT_FRAME_MAGIC);
    out.extend_from_slice(&(meta_json.len() as u32).to_le_bytes());
    out.extend_from_slice(meta_json);
    out.extend_from_slice(&(notes.len() as u32).to_le_bytes());
    for note in notes {
        out.extend_from_slice(&(note.path.len() as u32).to_le_bytes());
        out.extend_from_slice(note.path.as_bytes());
        out.extend_from_slice(&(note.text.len() as u32).to_le_bytes());
        out.extend_from_slice(note.text.as_bytes());
    }
    out
}

/// Binary snapshot frame v2 carrying raw `EZN1` nav-index bytes alongside `meta_json` and `notes`,
/// eliminating JSON serialization/deserialization of thousands of `NoteNavMeta` entries:
/// `[4B magic "EZB2"][u32 meta_len][meta_json][u32 nav_len][nav_ezn1_bytes][u32 note_count]([u32 path_len][path_utf8][u32 text_len][text_utf8])*`
pub fn encode_snapshot_frame_v2(meta_json: &[u8], nav_ezn1: &[u8], notes: &[NoteText]) -> Vec<u8> {
    let notes_bytes: usize = notes
        .iter()
        .map(|n| 8 + n.path.len() + n.text.len())
        .sum();
    let mut out = Vec::with_capacity(
        4 + 4 + meta_json.len() + 4 + nav_ezn1.len() + 4 + notes_bytes,
    );
    out.extend_from_slice(SNAPSHOT_FRAME_MAGIC_V2);
    out.extend_from_slice(&(meta_json.len() as u32).to_le_bytes());
    out.extend_from_slice(meta_json);
    out.extend_from_slice(&(nav_ezn1.len() as u32).to_le_bytes());
    out.extend_from_slice(nav_ezn1);
    out.extend_from_slice(&(notes.len() as u32).to_le_bytes());
    for note in notes {
        out.extend_from_slice(&(note.path.len() as u32).to_le_bytes());
        out.extend_from_slice(note.path.as_bytes());
        out.extend_from_slice(&(note.text.len() as u32).to_le_bytes());
        out.extend_from_slice(note.text.as_bytes());
    }
    out
}

fn walk_workers() -> usize {
    std::thread::available_parallelism().map_or(1, usize::from).min(6)
}

#[derive(Clone, Copy)]
enum WalkMode<'a> {
    Inventory { collect_folders: bool },
    Bodies { already_open: &'a HashSet<&'a str> },
}

type RawEntry = (String, FileKind, PathBuf, fs::DirEntry);
type WalkedFile = (VaultFile, PathBuf, Option<FileStamp>);

enum WalkJob {
    Directory(PathBuf, String),
    Metadata(Vec<RawEntry>),
}

struct WalkQueue {
    // Pending jobs and the number of workers currently discovering more.
    state: Mutex<(VecDeque<WalkJob>, usize)>,
    ready: Condvar,
}

struct ActiveWalk<'a> {
    queue: &'a WalkQueue,
    children: VecDeque<WalkJob>,
}

impl WalkQueue {
    fn next(&self) -> Option<(WalkJob, ActiveWalk<'_>)> {
        let mut state = self.state.lock().unwrap_or_else(|p| p.into_inner());
        loop {
            if let Some(job) = state.0.pop_front() {
                state.1 += 1;
                return Some((job, ActiveWalk { queue: self, children: VecDeque::new() }));
            }
            if state.1 == 0 {
                return None;
            }
            state = self.ready.wait(state).unwrap_or_else(|p| p.into_inner());
        }
    }
}

// Mark the job complete even if a worker unwinds. Other workers need to wake up
// before the caller can join them and report the failure.
impl Drop for ActiveWalk<'_> {
    fn drop(&mut self) {
        let mut state = self.queue.state.lock().unwrap_or_else(|p| p.into_inner());
        state.1 -= 1;
        if !self.children.is_empty() {
            // Drain the newly discovered metadata first. Keeping whole batches
            // of directory entries waiting behind thousands of folders is costly.
            while let Some(child) = self.children.pop_back() {
                state.0.push_front(child);
            }
            self.queue.ready.notify_all();
        } else if state.1 == 0 && state.0.is_empty() {
            self.queue.ready.notify_all();
        }
    }
}

fn discover_entries(
    dir: &Path,
    prefix: &str,
    mode: WalkMode<'_>,
    pending: &mut VecDeque<WalkJob>,
    files: &mut Vec<WalkedFile>,
    folders: &mut Vec<String>,
    raw: &mut Vec<RawEntry>,
) -> io::Result<()> {
    for entry in fs::read_dir(dir)? {
        let Ok(entry) = entry else { continue };
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        if name.starts_with('.') {
            continue;
        }
        // DirEntry::file_type does not follow symlinks.
        let Ok(file_type) = entry.file_type() else { continue };
        let path = entry.path();
        let relative = if prefix.is_empty() {
            name.to_owned()
        } else {
            let mut rel = String::with_capacity(prefix.len() + 1 + name.len());
            rel.push_str(prefix);
            rel.push('/');
            rel.push_str(name);
            rel
        };
        if file_type.is_dir() {
            if matches!(mode, WalkMode::Inventory { collect_folders: true }) {
                folders.push(relative.clone());
            }
            pending.push_back(WalkJob::Directory(path, relative));
        } else if file_type.is_file()
            && let Some(kind) = kind_of(&path)
        {
            if let WalkMode::Bodies { already_open } = mode {
                if kind != FileKind::Note {
                    continue;
                }
                if !already_open.contains(relative.as_str()) {
                    let file = VaultFile { path: relative, kind, created: None, modified: None, size: None };
                    files.push((file, path, None));
                    continue;
                }
            }
            raw.push((relative, kind, path, entry));
        }
    }

    // Large flat folders can share the same workers as deep folder trees.
    const BATCH: usize = 128;
    if raw.len() < BATCH * 2 {
        collect_metadata(raw.drain(..), files);
    } else {
        while raw.len() > BATCH {
            pending.push_front(WalkJob::Metadata(raw.split_off(raw.len() - BATCH)));
        }
        pending.push_front(WalkJob::Metadata(std::mem::take(raw)));
    }
    Ok(())
}

fn collect_metadata(batch: impl ExactSizeIterator<Item = RawEntry>, files: &mut Vec<WalkedFile>) {
    files.reserve(batch.len());
    for (relative, kind, path, entry) in batch {
        let (file, stamp) = file_entry_from_dir(relative, kind, &entry);
        files.push((file, path, stamp));
    }
}

fn file_entry_from_dir(
    relative: String,
    kind: FileKind,
    entry: &fs::DirEntry,
) -> (VaultFile, Option<FileStamp>) {
    let metadata = entry.metadata().ok();
    let millis = |time: std::io::Result<std::time::SystemTime>| {
        time.ok()?.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis().try_into().ok()
    };
    let stamp = metadata.as_ref().map(FileStamp::from_metadata);
    let file = VaultFile {
        path: relative,
        kind,
        created: metadata.as_ref().and_then(|m| millis(m.created())),
        modified: metadata.as_ref().and_then(|m| millis(m.modified())),
        size: metadata.as_ref().map(|m| m.len()),
    };
    (file, stamp)
}

/// Opens a regular file without following any symlink along its path (`O_NOFOLLOW_ANY` on macOS),
/// returning both the file handle and its `fstat` metadata so callers never pay a duplicate `fstat`.
pub(crate) fn open_no_follow_read(path: &Path) -> io::Result<(fs::File, fs::Metadata)> {
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK);
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = options.open(path)?;
    let meta = file.metadata()?;
    if !meta.is_file() {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "not a regular file"));
    }
    Ok((file, meta))
}

pub(crate) fn read_verified_note(path: &Path) -> Option<String> {
    read_verified_note_with_stamp(path).map(|(text, _)| text)
}

pub(crate) fn read_verified_note_with_stamp(path: &Path) -> Option<(String, FileStamp)> {
    use std::io::Read;
    let (mut file, meta) = open_no_follow_read(path).ok()?;
    let stamp = FileStamp::from_metadata(&meta);
    let capacity = meta.len().min(64 * 1024 * 1024) as usize;
    let mut text = String::with_capacity(capacity);
    file.read_to_string(&mut text).ok()?;
    Some((text, stamp))
}

fn read_and_extract_chunked<T: Send>(
    targets: &[(&VaultFile, &PathBuf, Option<FileStamp>)],
    extract: &(impl Fn(&VaultFile, &str, FileStamp) -> T + Sync),
) -> (Vec<NoteText>, Vec<T>) {
    let run_chunk = |chunk: &[(&VaultFile, &PathBuf, Option<FileStamp>)]| -> (Vec<NoteText>, Vec<T>) {
        let mut notes = Vec::with_capacity(chunk.len());
        let mut extracted = Vec::with_capacity(chunk.len());
        for (file, real, walked_stamp) in chunk {
            let Some((text, live_stamp)) = read_verified_note_with_stamp(real) else {
                continue;
            };
            let stamp = walked_stamp.unwrap_or(live_stamp);
            let meta = extract(file, &text, stamp);
            notes.push(NoteText {
                path: file.path.clone(),
                text,
            });
            extracted.push(meta);
        }
        (notes, extracted)
    };

    let budget = (targets.len() / 64).min(8);
    let workers = if budget < 2 {
        1
    } else {
        std::thread::available_parallelism()
            .map_or(1, usize::from)
            .min(budget)
    };
    if workers == 1 {
        return run_chunk(targets);
    }

    std::thread::scope(|scope| {
        let chunk_size = targets.len().div_ceil(workers);
        let jobs: Vec<_> = targets
            .chunks(chunk_size)
            .map(|chunk| {
                (
                    chunk,
                    std::thread::Builder::new().spawn_scoped(scope, move || run_chunk(chunk)),
                )
            })
            .collect();
        let mut all_notes = Vec::with_capacity(targets.len());
        let mut all_extracted = Vec::with_capacity(targets.len());
        for (chunk, job) in jobs {
            let (mut n, mut e) = match job {
                Ok(handle) => handle.join().unwrap_or_else(|_| run_chunk(chunk)),
                Err(_) => run_chunk(chunk),
            };
            all_notes.append(&mut n);
            all_extracted.append(&mut e);
        }
        (all_notes, all_extracted)
    })
}

fn read_verified_note_entries(entries: &[(String, PathBuf)]) -> Vec<NoteText> {
    let read_chunk = |chunk: &[(String, PathBuf)]| -> Vec<NoteText> {
        chunk
            .iter()
            .filter_map(|(rel, real)| {
                let text = read_verified_note(real)?;
                Some(NoteText { path: rel.clone(), text })
            })
            .collect()
    };

    let budget = (entries.len() / 128).min(8);
    let workers = if budget < 2 {
        1
    } else {
        std::thread::available_parallelism().map_or(1, usize::from).min(budget)
    };
    if workers == 1 {
        return read_chunk(entries);
    }

    std::thread::scope(|scope| {
        let jobs: Vec<_> = entries
            .chunks(entries.len().div_ceil(workers))
            .map(|chunk| (chunk, std::thread::Builder::new().spawn_scoped(scope, move || read_chunk(chunk))))
            .collect();
        jobs.into_iter()
            .flat_map(|(chunk, job)| match job {
                Ok(worker) => worker.join().expect("vault reader panicked"),
                Err(_) => read_chunk(chunk),
            })
            .collect()
    })
}


/// Crash-ordered APFS write barrier before `renamex_np(RENAME_SWAP)` / `rename`.
/// Uses `F_BARRIERFSYNC` on macOS (~1-3 ms vs ~15-60 ms `F_FULLFSYNC`), falling back to `sync_all`
/// on filesystems that do not support `F_BARRIERFSYNC`.
#[cfg(target_os = "macos")]
pub(crate) fn barrier_sync(file: &fs::File) -> io::Result<()> {
    use std::os::fd::AsRawFd;
    // SAFETY: `F_BARRIERFSYNC` takes no extra arguments and validates the fd in the kernel.
    let rc = unsafe { libc::fcntl(file.as_raw_fd(), libc::F_BARRIERFSYNC) };
    if rc == 0 {
        return Ok(());
    }
    file.sync_all()
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn barrier_sync(file: &fs::File) -> io::Result<()> {
    file.sync_all()
}

#[cfg(target_os = "macos")]
fn normalize_lock_key(path: &str) -> String {
    objc2_foundation::NSString::from_str(path)
        .precomposedStringWithCanonicalMapping()
        .to_string()
        .to_lowercase()
}

#[cfg(not(target_os = "macos"))]
fn normalize_lock_key(path: &str) -> String {
    path.to_lowercase()
}

/// Persists parent directory entries after atomic creates, swaps, or renames.
pub(crate) fn sync_parent_dir(path: &Path) {
    if let Some(parent) = path.parent()
        && let Ok(dir) = fs::File::open(parent)
    {
        let _ = barrier_sync(&dir);
    }
}

/// Atomically publishes a synced temp file at `target` without ever replacing an existing entry.
pub(crate) fn link_exclusive_temp(temp: &Path, target: &Path, display_path: &str) -> Result<(), VaultError> {
    match fs::hard_link(temp, target) {
        Ok(()) => {
            let _ = fs::remove_file(temp);
            Ok(())
        }
        Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
            let _ = fs::remove_file(temp);
            Err(VaultError::Exists(display_path.to_owned()))
        }
        Err(err) if err.kind() == io::ErrorKind::Unsupported => {
            match rename_exclusive(temp, target) {
                Ok(()) => Ok(()),
                Err(rename_err) => {
                    let _ = fs::remove_file(temp);
                    match rename_err.kind() {
                        io::ErrorKind::AlreadyExists => Err(VaultError::Exists(display_path.to_owned())),
                        _ => Err(rename_err.into()),
                    }
                }
            }
        }
        Err(err) => {
            let _ = fs::remove_file(temp);
            Err(err.into())
        }
    }
}

fn commit_staged_swap(
    path: &str,
    real: &Path,
    temp: PathBuf,
    text: &str,
    expected: &str,
) -> Result<(), VaultError> {
    let changed = || VaultError::Changed(path.to_owned());
    if let Err(err) = swap(&temp, real) {
        let _ = fs::remove_file(&temp);
        return Err(err.into());
    }
    if fs::read(&temp).is_ok_and(|replaced| replaced == expected.as_bytes()) {
        fs::remove_file(&temp)?;
        sync_parent_dir(real);
        return Ok(());
    }
    let kept = |detail: String| {
        VaultError::Io(io::Error::other(format!(
            "the note changed on disk while saving; another version of it is kept as {}{detail}",
            temp.display()
        )))
    };
    if !fs::read(real).is_ok_and(|now| now == text.as_bytes()) {
        return Err(kept(String::new()));
    }
    if let Err(err) = swap(&temp, real) {
        return Err(kept(format!(": {err}")));
    }
    if fs::read(&temp).is_ok_and(|ours| ours == text.as_bytes()) {
        fs::remove_file(&temp)?;
        return Err(changed());
    }
    Err(kept(String::new()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn vault_with(files: &[(&str, &str)]) -> (TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        for (path, content) in files {
            let full = dir.path().join(path);
            fs::create_dir_all(full.parent().unwrap()).unwrap();
            fs::write(full, content).unwrap();
        }
        let vault = Vault::open(dir.path()).unwrap();
        (dir, vault)
    }

    #[test]
    fn canvas_search_reads_text_and_labels_and_rejects_other_files() {
        let (_dir, vault) = vault_with(&[
            ("Plans/Board.CANVAS", r#"{"nodes":[{"text":"First"},{"file":"private.md"},{"label":"Group"}],"edges":[{"label":"Next"}]}"#),
            ("bad.canvas", "broken json"),
            ("Other.pdf", "{}"),
        ]);
        assert_eq!(vault.read_canvas_text("Plans/Board.CANVAS").unwrap(), "First\nGroup\nNext");
        for path in ["../Other.canvas", "Other.pdf", "bad.canvas", ".hidden/Board.canvas"] {
            assert!(vault.read_canvas_text(path).is_err());
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(vault.root.join("Plans/Board.CANVAS"), vault.root.join("Alias.canvas")).unwrap();
            assert!(vault.read_canvas_text("Alias.canvas").is_err());
        }
    }

    #[test]
    fn reads_only_the_graph_exclusion_list_from_obsidian_settings() {
        let (_dir, vault) = vault_with(&[(".obsidian/app.json", r#"{"userIgnoreFilters":["Private/","/archive/"],"other":"ignored"}"#)]);
        assert_eq!(vault.graph_exclusions(), vec!["Private/", "/archive/"]);
    }

    #[test]
    fn daily_naming_ignores_malformed_oversized_and_linked_configuration() {
        let (dir, vault) = vault_with(&[(".obsidian/daily-notes.json", "broken")]);
        let file = dir.path().join(".obsidian/daily-notes.json");
        assert!(vault.daily_naming().is_none());
        fs::write(&file, format!(r#"{{"format":"{}"}}"#, "X".repeat(17 * 1024))).unwrap();
        assert!(vault.daily_naming().is_none());
        #[cfg(unix)]
        {
            let outside = tempfile::tempdir().unwrap();
            let outside_file = outside.path().join("daily-notes.json");
            fs::write(&outside_file, r#"{"folder":"outside"}"#).unwrap();
            fs::remove_file(&file).unwrap();
            std::os::unix::fs::symlink(&outside_file, &file).unwrap();
            assert!(vault.daily_naming().is_none());
            fs::remove_file(&file).unwrap();
            fs::remove_dir(file.parent().unwrap()).unwrap();
            std::os::unix::fs::symlink(outside.path(), file.parent().unwrap()).unwrap();
            assert!(vault.daily_naming().is_none());
        }
    }

    fn link_edit(path: &str, expected: &str, text: &str) -> NoteEdit {
        NoteEdit { path: path.to_owned(), expected: expected.to_owned(), text: text.to_owned() }
    }

    #[test]
    fn rename_links_preflights_every_note_before_changing_anything() {
        let (dir, vault) = vault_with(&[("Old.md", "note"), ("a.md", "[[Old]]"), ("b.md", "outside edit")]);
        let before = snapshot(dir.path());
        let edits = [link_edit("a.md", "[[Old]]", "[[New]]"), link_edit("b.md", "stale", "[[New]]")];
        assert!(matches!(vault.rename_note_and_links("Old.md", "New.md", "note", &edits), Err(VaultError::Changed(_))));
        assert_eq!(snapshot(dir.path()), before);
    }

    #[test]
    fn rename_links_rolls_back_completed_edits_on_a_conflict() {
        let (dir, vault) = vault_with(&[("Old.md", "note"), ("a.md", "[[Old]]"), ("b.md", "[[Old]]")]);
        let edits = [link_edit("a.md", "[[Old]]", "[[New]]"), link_edit("b.md", "[[Old]]", "[[New]]")];
        let result = vault.rename_note_and_links_with("Old.md", "New.md", "note", &edits, |step| {
            if step == 1 { fs::write(dir.path().join("b.md"), "outside edit").unwrap(); }
        });
        assert!(matches!(result, Err(VaultError::Changed(_))));
        assert_eq!(vault.read_note("a.md").unwrap(), "[[Old]]");
        assert_eq!(vault.read_note("b.md").unwrap(), "outside edit");
        assert_eq!(vault.read_note("Old.md").unwrap(), "note");
        assert!(!dir.path().join("New.md").exists());
    }

    #[test]
    fn rename_links_never_rolls_back_over_a_second_outside_edit() {
        let (dir, vault) = vault_with(&[("Old.md", "note"), ("a.md", "[[Old]]"), ("b.md", "[[Old]]")]);
        let edits = [link_edit("a.md", "[[Old]]", "[[New]]"), link_edit("b.md", "[[Old]]", "[[New]]")];
        let result = vault.rename_note_and_links_with("Old.md", "New.md", "note", &edits, |step| {
            if step == 1 {
                fs::write(dir.path().join("a.md"), "keep this outside edit").unwrap();
                fs::write(dir.path().join("b.md"), "conflict").unwrap();
            }
        });
        assert!(result.unwrap_err().to_string().contains("could not be rolled back"));
        assert_eq!(vault.read_note("a.md").unwrap(), "keep this outside edit");
        assert_eq!(vault.read_note("b.md").unwrap(), "conflict");
        assert_eq!(vault.read_note("Old.md").unwrap(), "note");
    }

    #[test]
    fn rename_links_restores_links_when_the_destination_is_taken_during_the_operation() {
        let (dir, vault) = vault_with(&[("Old.md", "[[Old#Self]]"), ("a.md", "[[Old|label]]")]);
        let edits = [link_edit("Old.md", "[[Old#Self]]", "[[New#Self]]"), link_edit("a.md", "[[Old|label]]", "[[New|label]]")];
        let result = vault.rename_note_and_links_with("Old.md", "New.md", "[[Old#Self]]", &edits, |step| {
            if step == edits.len() { fs::write(dir.path().join("New.md"), "belongs to someone else").unwrap(); }
        });
        assert!(matches!(result, Err(VaultError::Exists(_))));
        assert_eq!(vault.read_note("Old.md").unwrap(), "[[Old#Self]]");
        assert_eq!(vault.read_note("a.md").unwrap(), "[[Old|label]]");
        assert_eq!(vault.read_note("New.md").unwrap(), "belongs to someone else");
    }

    #[test]
    fn rename_links_updates_self_links_and_incoming_links_together() {
        let (_dir, vault) = vault_with(&[("Old.md", "[[Old#Self]]"), ("a.md", "[[Old|label]]")]);
        let edits = [link_edit("Old.md", "[[Old#Self]]", "[[New#Self]]"), link_edit("a.md", "[[Old|label]]", "[[New|label]]")];
        vault.rename_note_and_links("Old.md", "New.md", "[[Old#Self]]", &edits).unwrap();
        assert_eq!(vault.read_note("New.md").unwrap(), "[[New#Self]]");
        assert_eq!(vault.read_note("a.md").unwrap(), "[[New|label]]");
    }

    #[test]
    fn rename_preserves_bytes_and_refuses_collisions_and_stale_text() {
        let (dir, vault) = vault_with(&[("folder/Old.md", "---\r\nname: Тест\r\n---\r\n"), ("folder/Taken.md", "keep")]);
        let text = vault.read_note("folder/Old.md").unwrap();
        assert!(matches!(vault.rename_note("folder/Old.md", "folder/Taken.md", &text), Err(VaultError::Exists(_))));
        assert!(matches!(vault.rename_note("folder/Old.md", "folder/New.md", "stale"), Err(VaultError::Changed(_))));
        for path in ["../New.md", "other/New.md", "folder/.hidden.md", "folder/cover.png"] {
            assert!(vault.rename_note("folder/Old.md", path, &text).is_err());
        }
        vault.rename_note("folder/Old.md", "folder/New.md", &text).unwrap();
        assert!(!dir.path().join("folder/Old.md").exists());
        assert_eq!(fs::read(dir.path().join("folder/New.md")).unwrap(), text.as_bytes());
        assert_eq!(fs::read_to_string(dir.path().join("folder/Taken.md")).unwrap(), "keep");
    }

    #[test]
    fn rename_supports_a_case_only_change() {
        let (dir, vault) = vault_with(&[("Album.md", "keep")]);
        vault.rename_note("Album.md", "album.md", "keep").unwrap();
        assert_eq!(fs::read_to_string(dir.path().join("album.md")).unwrap(), "keep");
        assert!(vault.list_files().unwrap().iter().any(|file| file.path == "album.md"));
    }

    #[test]
    fn rename_restores_an_outside_edit_and_never_replaces_a_racing_destination() {
        let (dir, vault) = vault_with(&[("a.md", "before")]);
        let changed = vault.rename_note_with("a.md", "b.md", "before", || fs::write(dir.path().join("a.md"), "outside").unwrap());
        assert!(matches!(changed, Err(VaultError::Changed(_))));
        assert_eq!(fs::read_to_string(dir.path().join("a.md")).unwrap(), "outside");
        assert!(!dir.path().join("b.md").exists());
        let occupied = vault.rename_note_with("a.md", "b.md", "outside", || fs::write(dir.path().join("b.md"), "other").unwrap());
        assert!(matches!(occupied, Err(VaultError::Exists(_))));
        assert_eq!(fs::read_to_string(dir.path().join("a.md")).unwrap(), "outside");
        assert_eq!(fs::read_to_string(dir.path().join("b.md")).unwrap(), "other");
    }

    #[cfg(unix)]
    #[test]
    fn rename_refuses_symlinked_sources() {
        use std::os::unix::fs::symlink;
        let (dir, vault) = vault_with(&[("original.md", "keep")]);
        symlink(dir.path().join("original.md"), dir.path().join("alias.md")).unwrap();
        assert!(vault.rename_note("alias.md", "new.md", "keep").is_err());
        assert_eq!(fs::read_to_string(dir.path().join("original.md")).unwrap(), "keep");
    }

    #[cfg(unix)]
    #[test]
    fn move_refuses_missing_hidden_and_symlinked_folders() {
        use std::os::unix::fs::symlink;
        let (dir, vault) = vault_with(&[("Folder/a.md", "keep"), ("Other/c.md", "unrelated")]);
        let outside = tempfile::tempdir().unwrap();
        symlink(outside.path(), dir.path().join("Outside")).unwrap();
        symlink(dir.path().join("Other"), dir.path().join("Alias")).unwrap();
        let before = snapshot(dir.path());
        for target in ["Missing/a.md", "Outside/a.md", "Alias/a.md", ".hidden/a.md", "Folder/../a.md"] {
            assert!(vault.rename_note_and_links("Folder/a.md", target, "keep", &[]).is_err());
        }
        assert_eq!(snapshot(dir.path()), before);
        assert_eq!(fs::read_dir(outside.path()).unwrap().count(), 0);
    }

    #[test]
    fn trash_keeps_each_markdown_file_recoverable_and_never_replaces_a_previous_one() {
        let (dir, vault) =
            vault_with(&[("Rating/music/Album.md", "first"), ("cover.png", "image")]);
        let first = vault.trash_note("Rating/music/Album.md", "first").unwrap();
        assert_eq!(
            fs::read_to_string(dir.path().join(&first)).unwrap(),
            "first"
        );
        assert!(!dir.path().join("Rating/music/Album.md").exists());
        vault
            .create_note("Rating/music/Album.md", "second")
            .unwrap();
        let second = vault.trash_note("Rating/music/Album.md", "second").unwrap();
        assert_ne!(first, second);
        assert_eq!(fs::read_to_string(dir.path().join(first)).unwrap(), "first");
        assert_eq!(
            fs::read_to_string(dir.path().join(second)).unwrap(),
            "second"
        );
        assert_eq!(vault.list_files().unwrap().len(), 1);
        assert_eq!(
            fs::read_to_string(dir.path().join("cover.png")).unwrap(),
            "image"
        );
    }

    #[test]
    fn trash_refuses_stale_text_and_restores_a_note_changed_during_the_move() {
        let (dir, vault) = vault_with(&[("note.md", "current")]);
        assert!(matches!(
            vault.trash_note("note.md", "old"),
            Err(VaultError::Changed(_))
        ));
        let result = vault.trash_note_with("note.md", "current", || {
            fs::write(dir.path().join("note.md"), "changed meanwhile").unwrap();
        });
        assert!(matches!(result, Err(VaultError::Changed(_))));
        assert_eq!(vault.read_note("note.md").unwrap(), "changed meanwhile");
        for path in ["../note.md", "/note.md", "cover.png", ".trash/note.md"] {
            assert!(vault.trash_note(path, "").is_err());
        }
    }

    #[cfg(unix)]
    #[test]
    fn trash_refuses_symlinked_notes_folders_and_trash() {
        use std::os::unix::fs::symlink;
        let (dir, vault) = vault_with(&[("folder/note.md", "keep")]);
        symlink(
            dir.path().join("folder/note.md"),
            dir.path().join("alias.md"),
        )
        .unwrap();
        symlink(dir.path().join("folder"), dir.path().join("alias-folder")).unwrap();
        assert!(vault.trash_note("alias.md", "keep").is_err());
        assert!(vault.trash_note("alias-folder/note.md", "keep").is_err());
        let outside = tempfile::tempdir().unwrap();
        symlink(outside.path(), dir.path().join(".trash")).unwrap();
        assert!(vault.trash_note("folder/note.md", "keep").is_err());
        assert_eq!(vault.read_note("folder/note.md").unwrap(), "keep");
        assert_eq!(fs::read_dir(outside.path()).unwrap().count(), 0);
    }

    #[test]
    fn lists_supported_files_and_attachment_metadata_but_skips_hidden_paths() {
        let (_dir, vault) = vault_with(&[
            ("b.md", ""),
            ("A/z.md", ""),
            ("A/_attachments/cover.SVG", "<svg/>"),
            ("A/board.canvas", "{}"),
            ("data.csv", ""),
            (".obsidian/app.json", "{}"),
            (".trash/old.md", ""),
            ("A/.hidden.md", ""),
        ]);
        let files = vault.list_files().unwrap();
        let listed: Vec<(&str, FileKind)> =
            files.iter().map(|f| (f.path.as_str(), f.kind)).collect();
        assert_eq!(
            listed,
            vec![
                ("A/_attachments/cover.SVG", FileKind::Image),
                ("A/board.canvas", FileKind::Attachment),
                ("A/z.md", FileKind::Note),
                ("b.md", FileKind::Note),
                ("data.csv", FileKind::Attachment),
            ]
        );
    }

    #[test]
    fn lists_real_file_metadata_without_changing_notes() {
        let (dir, vault) = vault_with(&[("album.md", "---\nrating: 90\n---\nMusic")]);
        let before = fs::read(dir.path().join("album.md")).unwrap();
        let file = vault.list_files().unwrap().pop().unwrap();
        assert_eq!(file.size, Some(before.len() as u64));
        assert!(file.modified.is_some_and(|time| time > 0));
        #[cfg(target_os = "macos")]
        assert!(file.created.is_some_and(|time| time > 0));
        assert_eq!(fs::read(dir.path().join("album.md")).unwrap(), before);
    }

    #[test]
    fn bases_use_the_guarded_text_boundary_and_preserve_other_files() {
        let (dir, vault) = vault_with(&[("albums.md", "---\nrating: 90\n---\nKeep me"), ("music.base", "# comment\r\nviews: [{type: table, name: Albums}]\r\n")]);
        let before = fs::read(dir.path().join("albums.md")).unwrap();
        let original = vault.read_base("music.base").unwrap();
        assert!(vault.list_files().unwrap().iter().any(|file| file.path == "music.base" && file.kind == FileKind::Base));
        assert_eq!(vault.read_all_notes().unwrap().len(), 1);
        vault.write_base("music.base", &original, &original).unwrap();
        assert_eq!(vault.read_base("music.base").unwrap(), original);
        let next = original.replace("table", "cards");
        vault.write_base("music.base", &next, &original).unwrap();
        assert_eq!(vault.read_base("music.base").unwrap(), next);
        assert!(matches!(vault.write_base("music.base", "bad", &original), Err(VaultError::Changed(_))));
        assert!(matches!(vault.create_base("music.base", "bad"), Err(VaultError::Exists(_))));
        assert!(vault.write_note("music.base", "bad", &next).is_err());
        assert!(vault.write_base("albums.md", "bad", "Keep me").is_err());
        assert_eq!(fs::read(dir.path().join("albums.md")).unwrap(), before);
        vault.create_base("nested/new.base", &original).unwrap();
        assert_eq!(vault.read_base("nested/new.base").unwrap(), original);
    }

    #[test]
    fn base_saves_preserve_a_racing_external_edit() {
        let (dir, vault) = vault_with(&[("music.base", "views: [{type: table}]")]);
        let result = vault.write_text_with("music.base", FileKind::Base, "views: [{type: cards}]", "views: [{type: table}]", |step| {
            if step == Step::Swap { fs::write(dir.path().join("music.base"), "outside edit").unwrap(); }
        });
        assert!(matches!(result, Err(VaultError::Changed(_))));
        assert_eq!(vault.read_base("music.base").unwrap(), "outside edit");
    }

    #[test]
    fn bases_refuse_traversal_hidden_paths_and_external_aliases() {
        use std::os::unix::fs::symlink;
        let (dir, vault) = vault_with(&[("safe.base", "views: [{type: table}]")]);
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("outside.base"), "private").unwrap();
        symlink(outside.path().join("outside.base"), dir.path().join("linked.base")).unwrap();
        symlink(outside.path(), dir.path().join("linked-folder")).unwrap();
        for path in ["../outside.base", ".hidden.base", "/outside.base", "linked.base", "linked-folder/new.base"] {
            assert!(vault.read_base(path).is_err());
            assert!(vault.create_base(path, "new").is_err());
            assert!(vault.write_base(path, "new", "private").is_err());
        }
        assert_eq!(fs::read_to_string(outside.path().join("outside.base")).unwrap(), "private");
    }

    #[test]
    fn reads_notes_byte_for_byte() {
        let text = "---\r\nmood: 7\r\n---\r\nДень — ok [minutes::45]";
        let (_dir, vault) = vault_with(&[("Calendar/01.08.2026.md", text)]);
        assert_eq!(vault.read_note("Calendar/01.08.2026.md").unwrap(), text);
    }

    #[test]
    fn rejects_paths_that_leave_the_vault() {
        let (_dir, vault) = vault_with(&[("note.md", "")]);
        for path in [
            "",
            "../note.md",
            "a/../../note.md",
            "/etc/hosts.md",
            "./note.md",
            ".obsidian/x.md",
        ] {
            assert!(
                matches!(vault.read_note(path), Err(VaultError::InvalidPath(_))),
                "{path:?} should be rejected"
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn rejects_symlinks_that_point_outside_the_vault() {
        let outside = tempfile::tempdir().unwrap();
        fs::write(outside.path().join("secret.md"), "secret").unwrap();
        let (dir, vault) = vault_with(&[]);
        std::os::unix::fs::symlink(outside.path().join("secret.md"), dir.path().join("link.md"))
            .unwrap();
        std::os::unix::fs::symlink(outside.path(), dir.path().join("linked-folder")).unwrap();

        assert!(matches!(
            vault.read_note("link.md"),
            Err(VaultError::InvalidPath(_))
        ));
        assert!(matches!(
            vault.read_note("linked-folder/secret.md"),
            Err(VaultError::InvalidPath(_))
        ));
        assert!(vault.list_files().unwrap().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn an_unreadable_folder_does_not_hide_the_rest() {
        use std::os::unix::fs::PermissionsExt;
        let (dir, vault) = vault_with(&[("Archive/old.md", ""), ("today.md", "")]);
        let archive = dir.path().join("Archive");
        fs::set_permissions(&archive, fs::Permissions::from_mode(0o000)).unwrap();
        let listed = vault.list_files();
        fs::set_permissions(&archive, fs::Permissions::from_mode(0o755)).unwrap();

        let paths: Vec<String> = listed.unwrap().into_iter().map(|f| f.path).collect();
        assert_eq!(paths, vec!["today.md"]);
    }

    #[test]
    fn reads_each_kind_only_through_its_own_command() {
        let (_dir, vault) =
            vault_with(&[("n.md", "text"), ("c.svg", "<svg/>"), ("b.canvas", "{}")]);
        assert_eq!(vault.read_image("c.svg").unwrap(), b"<svg/>");
        assert!(matches!(
            vault.read_note("c.svg"),
            Err(VaultError::WrongKind(_))
        ));
        assert!(matches!(
            vault.read_image("n.md"),
            Err(VaultError::WrongKind(_))
        ));
        assert!(matches!(
            vault.read_note("b.canvas"),
            Err(VaultError::WrongKind(_))
        ));
    }

    #[test]
    fn reads_every_note_at_once_and_skips_one_that_is_not_text() {
        let (dir, vault) =
            vault_with(&[("a.md", "[[b]]"), ("x/b.md", "День"), ("c.svg", "<svg/>")]);
        fs::write(dir.path().join("bad.md"), [0xff, 0xfe, 0x00]).unwrap();
        let notes = vault.read_all_notes().unwrap();
        let read: Vec<(&str, &str)> = notes
            .iter()
            .map(|n| (n.path.as_str(), n.text.as_str()))
            .collect();
        assert_eq!(read, vec![("a.md", "[[b]]"), ("x/b.md", "День")]);
    }

    #[test]
    fn caller_and_workers_agree_on_large_siblings_and_nested_folders() {
        let (dir, vault) = vault_with(&[
            ("A/Inner/Cover.png", "art"),
            ("A/Inner/Index.md", "visible"),
            ("B/.hidden.md", "private"),
            (".archive/skip.md", "private"),
        ]);
        for folder in ["A", "B"] {
            for i in 0..257 {
                let name = format!("{folder}/Note {i}.md");
                fs::write(dir.path().join(name), "Body").unwrap();
            }
        }
        let scan = |workers| {
            let mode = WalkMode::Inventory { collect_folders: true };
            let (mut files, mut folders) = vault.walk_with_workers(mode, workers).unwrap();
            files.sort_by(|a, b| a.0.path.cmp(&b.0.path));
            folders.sort();
            (files, folders)
        };
        // One caller is also the fallback when the OS refuses extra workers.
        let serial = scan(1);
        assert_eq!(serial.0.len(), 516);
        assert_eq!(serial.1, ["A", "A/Inner", "B"]);
        assert!(serial.0.iter().all(|(file, path, stamp)| {
            stamp.is_some() && path == &vault.root.join(&file.path)
        }));
        assert_eq!(scan(6), serial);
        assert_eq!(vault.snapshot().unwrap().notes, vault.read_all_notes().unwrap());
    }

    #[test]
    fn hydration_keeps_open_note_stamps_and_uses_live_stamps_for_read_bodies() {
        let (dir, vault) = vault_with(&[
            ("Open.md", "existing"),
            ("Folder/Other.md", "old"),
            ("Folder/Cover.png", "image"),
            ("Index.base", "base"),
            (".hidden/Note.md", "hidden"),
        ]);
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.path().join("Open.md"), dir.path().join("Alias.md")).unwrap();
            std::os::unix::fs::symlink(dir.path().join("Folder"), dir.path().join("OtherFolder")).unwrap();
        }
        let excluded = HashSet::from(["Open.md"]);
        let targets = vault.note_read_targets(&excluded).unwrap();
        assert_eq!(targets.len(), 2);
        assert_eq!(targets[1].2, Some(vault.note_stamp("Open.md").unwrap()));

        let body = "New text from a second editor.\r\n";
        fs::write(dir.path().join("Folder/Other.md"), body).unwrap();
        let (notes, stamps) = Vault::read_notes_and_extract_from_walked(
            &targets,
            &excluded,
            |_, _, stamp| stamp,
        );
        assert_eq!(notes, [NoteText { path: "Folder/Other.md".into(), text: body.into() }]);
        assert_eq!(notes, vault.read_notes_excluding(&excluded).unwrap());
        assert_eq!(stamps, [vault.note_stamp("Folder/Other.md").unwrap()]);
    }

    #[test]
    fn large_snapshot_keeps_path_order_and_skips_unreadable_notes() {
        let (dir, vault) = vault_with(&[("cover.png", "attachment")]);
        let mut expected = Vec::new();
        for index in 0..400 {
            let path = format!("Note {index:03}.md");
            if index % 57 == 0 {
                fs::write(dir.path().join(path), [0xff]).unwrap();
            } else {
                let text = format!("Заметка {index}\r\n");
                fs::write(dir.path().join(&path), &text).unwrap();
                expected.push(NoteText { path, text });
            }
        }
        let snapshot = vault.snapshot().unwrap();
        assert_eq!(snapshot.files.len(), 401);
        assert_eq!(snapshot.notes, expected);
    }

    #[test]
    fn reports_missing_files_as_not_found() {
        let (_dir, vault) = vault_with(&[]);
        assert!(matches!(
            vault.read_note("31.07.2026.md"),
            Err(VaultError::NotFound(_))
        ));
    }

    #[test]
    fn creates_a_note_and_its_folders_but_never_replaces_a_file() {
        let (dir, vault) = vault_with(&[("Inbox/taken.md", "keep me")]);
        vault.create_note("Inbox/new.md", "# New\n").unwrap();
        vault.create_note("Projects/2026/plan.md", "").unwrap();
        assert_eq!(
            fs::read_to_string(dir.path().join("Inbox/new.md")).unwrap(),
            "# New\n"
        );
        assert!(dir.path().join("Projects/2026/plan.md").is_file());

        assert!(matches!(
            vault.create_note("Inbox/taken.md", "lost?"),
            Err(VaultError::Exists(_))
        ));
        assert_eq!(
            fs::read_to_string(dir.path().join("Inbox/taken.md")).unwrap(),
            "keep me"
        );
        for path in [
            "../out.md",
            "/tmp/out.md",
            ".obsidian/x.md",
            "Inbox/.hidden.md",
            "x.txt",
            "",
        ] {
            assert!(
                vault.create_note(path, "").is_err(),
                "{path:?} should be refused"
            );
        }
        assert!(!dir.path().join(".obsidian").exists());
    }

    #[test]
    fn creates_an_image_and_its_folders_but_never_replaces_a_file() {
        let (dir, vault) = vault_with(&[("Rating/music/_attachments/taken.jpg", "keep me")]);
        let jpeg = [0xff, 0xd8, 0xff, 0xe0, 0, 1, 2];
        vault
            .create_file("Rating/books/_attachments/new.jpg", &jpeg)
            .unwrap();
        assert_eq!(
            fs::read(dir.path().join("Rating/books/_attachments/new.jpg")).unwrap(),
            jpeg
        );
        assert!(matches!(
            vault.create_file("Rating/music/_attachments/taken.jpg", &jpeg),
            Err(VaultError::Exists(_))
        ));
        assert_eq!(
            fs::read_to_string(dir.path().join("Rating/music/_attachments/taken.jpg")).unwrap(),
            "keep me"
        );
        // Only image extensions, and only plain paths inside the vault.
        for path in [
            "cover.md",
            "cover.txt",
            "cover",
            "../cover.jpg",
            "/tmp/cover.jpg",
            ".obsidian/cover.png",
            "Rating/.hidden.png",
            "",
        ] {
            assert!(
                vault.create_file(path, &jpeg).is_err(),
                "{path:?} should be refused"
            );
        }
        assert!(!dir.path().join("cover.md").exists());
        assert!(!dir.path().join(".obsidian").exists());
        // A note's name can't be taken by an image's command, nor an image's by a note's.
        assert!(matches!(
            vault.create_note("x.png", "text"),
            Err(VaultError::WrongKind(_))
        ));
    }

    #[cfg(unix)]
    #[test]
    fn creates_no_image_through_a_symlinked_folder_that_leaves_the_vault() {
        let outside = tempfile::tempdir().unwrap();
        let (dir, vault) = vault_with(&[]);
        std::os::unix::fs::symlink(outside.path(), dir.path().join("linked")).unwrap();
        assert!(matches!(
            vault.create_file("linked/_attachments/x.jpg", b"\xff\xd8\xff"),
            Err(VaultError::InvalidPath(_))
        ));
        assert_eq!(fs::read_dir(outside.path()).unwrap().count(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn creates_nothing_through_a_symlinked_folder_that_leaves_the_vault() {
        let outside = tempfile::tempdir().unwrap();
        let (dir, vault) = vault_with(&[]);
        std::os::unix::fs::symlink(outside.path(), dir.path().join("linked")).unwrap();
        assert!(matches!(
            vault.create_note("linked/deep/x.md", ""),
            Err(VaultError::InvalidPath(_))
        ));
        assert_eq!(fs::read_dir(outside.path()).unwrap().count(), 0);
    }

    #[test]
    fn writes_a_note_only_over_the_text_it_expects() {
        let text = "---\r\nmood: 7\r\n---\r\nДень — ok\r\n";
        let (dir, vault) = vault_with(&[("day.md", text)]);
        let path = dir.path().join("day.md");

        vault.write_note("day.md", text, text).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), text);

        let edited = text.replace("ok", "ok, edited");
        vault.write_note("day.md", &edited, text).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), edited);

        // Someone else changed it meanwhile: refuse, and leave their text alone.
        assert!(matches!(
            vault.write_note("day.md", "mine", text),
            Err(VaultError::Changed(_))
        ));
        assert_eq!(fs::read_to_string(&path).unwrap(), edited);
        assert!(matches!(
            vault.write_note("missing.md", "x", ""),
            Err(VaultError::NotFound(_))
        ));
        // No temporary file is left beside the note.
        let names: Vec<String> = fs::read_dir(dir.path())
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, vec!["day.md"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_write_keeps_the_note_s_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let (dir, vault) = vault_with(&[("private.md", "a")]);
        let path = dir.path().join("private.md");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
        vault.write_note("private.md", "b", "a").unwrap();
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_write_keeps_the_note_s_creation_date_and_extended_attributes() {
        let (dir, vault) = vault_with(&[("tagged.md", "a")]);
        let path = dir.path().join("tagged.md");
        let tag = b"<plist><array><string>Red\n6</string></array></plist>";
        xattr::set(&path, "com.apple.metadata:_kMDItemUserTags", tag).unwrap();
        let born =
            std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000);
        {
            use std::os::macos::fs::FileTimesExt;
            let file = fs::File::options().write(true).open(&path).unwrap();
            file.set_times(fs::FileTimes::new().set_created(born))
                .unwrap();
        }
        vault.write_note("tagged.md", "b", "a").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "b");
        assert_eq!(
            xattr::get(&path, "com.apple.metadata:_kMDItemUserTags")
                .unwrap()
                .as_deref(),
            Some(&tag[..])
        );
        assert_eq!(fs::metadata(&path).unwrap().created().unwrap(), born);
    }

    #[test]
    fn an_edit_saved_meanwhile_in_place_stands_and_ours_is_refused() {
        let (dir, vault) = vault_with(&[("day.md", "mine before")]);
        let path = dir.path().join("day.md");
        let result = vault.write_note_with("day.md", "mine after", "mine before", |step| {
            if step == Step::Swap {
                fs::write(&path, "theirs").unwrap();
            }
        });
        assert!(matches!(result, Err(VaultError::Changed(_))));
        assert_eq!(fs::read_to_string(&path).unwrap(), "theirs");
        assert_eq!(
            fs::read_dir(dir.path()).unwrap().count(),
            1,
            "no temporary file left"
        );
    }

    #[cfg(unix)]
    #[test]
    fn an_edit_saved_meanwhile_by_replacing_the_file_stands_as_that_same_file() {
        use std::os::unix::fs::MetadataExt;
        let (dir, vault) = vault_with(&[("day.md", "mine before")]);
        let path = dir.path().join("day.md");
        let theirs = dir.path().join("theirs.tmp");
        let result = vault.write_note_with("day.md", "mine after", "mine before", |step| {
            if step == Step::Swap {
                fs::write(&theirs, "theirs").unwrap();
                fs::rename(&theirs, &path).unwrap();
            }
        });
        assert!(matches!(result, Err(VaultError::Changed(_))));
        assert_eq!(fs::read_to_string(&path).unwrap(), "theirs");
        let inode = fs::metadata(&path).unwrap().ino();
        vault.write_note("day.md", "mine after", "theirs").unwrap();
        assert_ne!(fs::metadata(&path).unwrap().ino(), inode);
        assert_eq!(fs::read_to_string(&path).unwrap(), "mine after");
    }

    #[test]
    fn with_two_outside_saves_the_newest_stays_the_note_and_the_older_is_kept() {
        let (dir, vault) = vault_with(&[("day.md", "mine before")]);
        let path = dir.path().join("day.md");
        let result = vault.write_note_with("day.md", "mine after", "mine before", |step| {
            let text = if step == Step::Swap {
                "theirs"
            } else {
                "theirs, again"
            };
            fs::write(&path, text).unwrap();
        });
        assert!(matches!(result, Err(VaultError::Io(_))), "{result:?}");
        let mut texts: Vec<String> = fs::read_dir(dir.path())
            .unwrap()
            .map(|entry| fs::read_to_string(entry.unwrap().path()).unwrap())
            .collect();
        texts.sort();
        assert_eq!(
            texts,
            vec!["theirs", "theirs, again"],
            "both outside saves survive; ours goes"
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), "theirs, again");
    }

    #[cfg(unix)]
    #[test]
    fn a_read_only_note_is_refused_with_permission_denied() {
        use std::os::unix::fs::PermissionsExt;
        let (dir, vault) = vault_with(&[("locked.md", "a")]);
        let path = dir.path().join("locked.md");
        fs::set_permissions(&path, fs::Permissions::from_mode(0o444)).unwrap();
        let res = vault.write_note("locked.md", "b", "a");
        match res {
            Err(VaultError::Io(err)) => assert_eq!(err.kind(), io::ErrorKind::PermissionDenied),
            other => panic!("expected PermissionDenied on 0o444 note, got {other:?}"),
        }
        assert_eq!(fs::read_to_string(&path).unwrap(), "a");
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o444
        );
        // Restore writable perms so tempdir cleanup always succeeds cleanly.
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o644));
    }

    #[cfg(unix)]
    #[test]
    fn write_note_refuses_in_vault_symlink_target() {
        let (dir, vault) = vault_with(&[("Target.md", "old")]);
        let target = dir.path().join("Target.md");
        let alias = dir.path().join("Alias.md");
        std::os::unix::fs::symlink(&target, &alias).unwrap();
        assert!(matches!(
            vault.write_note("Alias.md", "new", "old"),
            Err(VaultError::InvalidPath(_))
        ));
        assert_eq!(fs::read_to_string(&target).unwrap(), "old");
    }

    #[test]
    fn write_note_handles_long_multibyte_utf8_filename_without_enametoolong() {
        // 115 Cyrillic chars (230 bytes) + ".md" = 233 bytes (< 255 NAME_MAX),
        // which would exceed NAME_MAX if create_temp did not truncate on a char boundary.
        let stem = "Ж".repeat(115);
        let rel = format!("{stem}.md");
        let (dir, vault) = vault_with(&[(rel.as_str(), "v1")]);
        vault.write_note(&rel, "v2", "v1").unwrap();
        assert_eq!(fs::read_to_string(dir.path().join(&rel)).unwrap(), "v2");
    }

    #[cfg(unix)]
    #[test]
    fn walk_with_paths_preserves_siblings_when_subdir_is_unreadable() {
        use std::os::unix::fs::PermissionsExt;
        let (dir, vault) = vault_with(&[
            ("Notes/Alpha.md", "a"),
            ("Notes/Blocked/Secret.md", "s"),
            ("Notes/Zulu.md", "z"),
        ]);
        let blocked = dir.path().join("Notes/Blocked");
        fs::set_permissions(&blocked, fs::Permissions::from_mode(0o000)).unwrap();
        let (entries, _) = vault.walk_with_paths(true).unwrap();
        let _ = fs::set_permissions(&blocked, fs::Permissions::from_mode(0o755));
        let paths: Vec<&str> = entries.iter().map(|(f, _, _)| f.path.as_str()).collect();
        assert!(paths.contains(&"Notes/Alpha.md"), "missing Alpha.md: {paths:?}");
        assert!(paths.contains(&"Notes/Zulu.md"), "missing Zulu.md: {paths:?}");
    }

    #[test]
    fn a_save_never_removes_a_file_it_did_not_create() {
        let (dir, vault) = vault_with(&[("day.md", "a")]);
        // Leftovers from an earlier run that happen to have the next saves' names.
        let leftovers: Vec<PathBuf> = (0..4)
            .map(|n| {
                dir.path()
                    .join(format!(".day.md.epizen-{}-{n}.tmp", std::process::id()))
            })
            .collect();
        for leftover in &leftovers {
            fs::write(leftover, "theirs, kept").unwrap();
        }
        vault.write_note("day.md", "b", "a").unwrap();
        vault.write_note("day.md", "c", "b").unwrap();
        for leftover in &leftovers {
            assert_eq!(fs::read_to_string(leftover).unwrap(), "theirs, kept");
        }
        assert_eq!(fs::read_to_string(dir.path().join("day.md")).unwrap(), "c");
    }

    /// Every file under `root`, hidden ones included, with its bytes.
    fn snapshot(root: &Path) -> std::collections::BTreeMap<PathBuf, Vec<u8>> {
        let mut files = std::collections::BTreeMap::new();
        let mut dirs = vec![root.to_path_buf()];
        while let Some(dir) = dirs.pop() {
            for entry in fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    dirs.push(path);
                } else {
                    let bytes = fs::read(&path).unwrap();
                    files.insert(path.strip_prefix(root).unwrap().to_path_buf(), bytes);
                }
            }
        }
        files
    }

    #[test]
    fn pasted_image_in_a_demo_copy_waits_for_last_reference_and_moves_to_recoverable_trash() {
        let demo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../demo-vault");
        let copy = tempfile::tempdir().unwrap();
        let mut expected = snapshot(&demo);
        for (path, bytes) in &expected {
            let target = copy.path().join(path);
            fs::create_dir_all(target.parent().unwrap()).unwrap();
            fs::write(target, bytes).unwrap();
        }
        let vault = Vault::open(copy.path()).unwrap();
        let png = include_bytes!("../../test/fixtures/lookup/cover-1.png");
        let note = "Rating/music/Glasshouse Weather.md";
        let pasted = vault.save_pasted_image(note, png, None).unwrap();
        let second = vault.save_pasted_image(note, png, None).unwrap();
        assert_ne!(pasted, second);
        assert!(pasted.starts_with("Rating/music/_attachments/pasted-") && pasted.ends_with(".png"));
        let image = vault.raster_image_path(&pasted).unwrap();
        assert_eq!(fs::read(&image).unwrap(), png);
        let name = image.file_name().unwrap().to_str().unwrap();
        let shared = "00. Home 2026.md";
        let original = vault.read_note(shared).unwrap();
        for link in [
            format!("![[{name}|280]]"),
            format!("![[{pasted}]]"),
            format!("![x](./{})", pasted.replace('-', "%2D").replace(' ', "%20")),
            format!("[[{}]]", name.trim_end_matches(".png").to_ascii_uppercase()),
        ] {
            let text = format!("{original}\n{link}");
            vault.write_note(shared, &text, &original).unwrap();
            assert!(vault.trash_pasted_image(&pasted).is_err());
            assert_eq!(fs::read(&image).unwrap(), png);
            vault.write_note(shared, &original, &text).unwrap();
        }
        vault.trash_pasted_image(&pasted).unwrap();
        assert!(!image.exists());
        let trash = fs::read_dir(copy.path().join(".trash")).unwrap().next().unwrap().unwrap().path();
        expected.insert(trash.strip_prefix(copy.path()).unwrap().join(name), png.to_vec());
        expected.insert(PathBuf::from(second), png.to_vec());
        assert_eq!(snapshot(copy.path()), expected);
    }

    #[test]
    fn pasted_image_preserves_other_files_replacements_and_unsafe_paths() {
        use std::os::unix::fs::symlink;
        let (dir, vault) = vault_with(&[("Journal.md", "Keep"), ("fake.png", "text")]);
        let outside = tempfile::tempdir().unwrap();
        let png = include_bytes!("../../test/fixtures/lookup/cover-1.png");
        let other = include_bytes!("../../test/fixtures/lookup/cover-2.png");
        let note = "Journal.md";
        symlink(outside.path(), dir.path().join("escape")).unwrap();
        for folder in ["escape", "../outside", ".hidden", "Media#one", "vault|folder"] {
            assert!(vault.save_pasted_image(note, png, Some(folder)).is_err());
        }
        assert!(vault.save_pasted_image("missing.md", png, None).is_err());
        assert!(vault.save_pasted_image(note, b"not an image", None).is_err());
        assert!(vault.save_pasted_image(note, &vec![0; crate::photos::MAX_PHOTO_BYTES + 1], None).is_err());
        let pasted = vault.save_pasted_image(note, png, Some("Медиа")).unwrap();
        assert!(pasted.starts_with("Медиа/pasted-"));
        symlink(dir.path().join(&pasted), dir.path().join("alias.png")).unwrap();
        for path in ["alias.png", "fake.png", "Journal.md", "../outside.png"] {
            assert!(vault.raster_image_path(path).is_err());
        }
        fs::write(dir.path().join("original.png"), png).unwrap();
        assert!(vault.trash_pasted_image("original.png").is_err());
        fs::write(dir.path().join(&pasted), other).unwrap();
        assert!(vault.trash_pasted_image(&pasted).is_err());
        assert_eq!(vault.read_image(&pasted).unwrap(), other);
        assert_eq!(vault.read_image("original.png").unwrap(), png);
        assert_eq!(vault.read_note(note).unwrap(), "Keep");
        assert_eq!(fs::read_dir(outside.path()).unwrap().count(), 0);
    }

    #[test]
    fn local_media_covers_in_a_demo_copy_are_scoped_and_retryable() {
        use crate::photos::{MAX_PHOTO_BYTES, store_media_cover};
        let demo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../demo-vault");
        let copy = tempfile::tempdir().unwrap();
        let mut expected = snapshot(&demo);
        for (path, bytes) in &expected {
            let target = copy.path().join(path);
            fs::create_dir_all(target.parent().unwrap()).unwrap();
            fs::write(target, bytes).unwrap();
        }
        let vault = Vault::open(copy.path()).unwrap();
        let png = include_bytes!("../../test/fixtures/lookup/cover-1.png");
        let other = include_bytes!("../../test/fixtures/lookup/cover-2.png");
        let path = "Rating/music/_attachments/my-cover.jpg";
        let saved = store_media_cover(&vault, path, png).unwrap();
        assert_eq!(saved, "Rating/music/_attachments/my-cover.png");
        assert_eq!(store_media_cover(&vault, path, png).unwrap(), saved);
        let next = store_media_cover(&vault, path, other).unwrap();
        assert_eq!(next, "Rating/music/_attachments/my-cover-2.png");
        expected.insert(PathBuf::from(saved), png.to_vec());
        expected.insert(PathBuf::from(next), other.to_vec());
        assert!(store_media_cover(&vault, "../outside.jpg", png).is_err());
        assert!(store_media_cover(&vault, "note.md", png).is_err());
        assert!(store_media_cover(&vault, path, b"not an image").is_err());
        assert!(store_media_cover(&vault, path, &vec![0; MAX_PHOTO_BYTES + 1]).is_err());
        assert_eq!(snapshot(copy.path()), expected);
    }

    #[test]
    fn creating_folders_preserves_every_file_in_a_demo_copy() {
        let demo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../demo-vault");
        let copy = tempfile::tempdir().unwrap();
        for (path, bytes) in snapshot(&demo) {
            let target = copy.path().join(path);
            fs::create_dir_all(target.parent().unwrap()).unwrap();
            fs::write(target, bytes).unwrap();
        }
        let before = snapshot(copy.path());
        let vault = Vault::open(copy.path()).unwrap();
        vault.create_folder("New ideas").unwrap();
        vault.create_folder("New ideas/Мысли").unwrap();
        assert!(vault.list_folders().unwrap().contains(&"New ideas/Мысли".to_owned()));
        assert_eq!(vault.folder_path("New ideas/Мысли").unwrap(), copy.path().canonicalize().unwrap().join("New ideas/Мысли"));
        assert!(matches!(vault.create_folder("New ideas"), Err(VaultError::Exists(_))));
        assert!(vault.create_folder("Missing/Child").is_err());
        assert!(!copy.path().join("Missing").exists());
        for path in ["", "/outside", "../outside", ".hidden", "New ideas/../outside", "New ideas//Child"] {
            assert!(vault.create_folder(path).is_err(), "accepted {path}");
            assert!(vault.folder_path(path).is_err(), "revealed {path}");
        }
        assert_eq!(snapshot(copy.path()), before);
        let reloaded = Vault::open(copy.path()).unwrap();
        assert!(reloaded.list_folders().unwrap().contains(&"New ideas/Мысли".to_owned()));
    }

    #[cfg(unix)]
    #[test]
    fn folder_creation_and_listing_do_not_follow_symlinks() {
        use std::os::unix::fs::symlink;
        let (dir, vault) = vault_with(&[("kept.md", "untouched"), (".hidden/n.md", "private")]);
        let outside = tempfile::tempdir().unwrap();
        symlink(outside.path(), dir.path().join("Alias")).unwrap();
        assert!(vault.create_folder("Alias/New").is_err());
        assert!(vault.create_folder("kept.md").is_err());
        for path in ["Alias", "kept.md", ".hidden", "Missing"] {
            assert!(vault.folder_path(path).is_err(), "revealed {path}");
        }
        assert!(vault.list_folders().unwrap().is_empty());
        assert!(fs::read_dir(outside.path()).unwrap().next().is_none());
        assert_eq!(vault.read_note("kept.md").unwrap(), "untouched");
    }

    #[test]
    fn writing_to_a_copy_of_the_demo_vault_changes_only_the_intended_files() {
        let demo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../demo-vault");
        let copy = tempfile::tempdir().unwrap();
        for (path, bytes) in snapshot(&demo) {
            let target = copy.path().join(path);
            fs::create_dir_all(target.parent().unwrap()).unwrap();
            fs::write(target, bytes).unwrap();
        }
        let before = snapshot(copy.path());
        let vault = Vault::open(copy.path()).unwrap();

        let day = "Calendar/2026/days 2026/14.08.2026.md";
        let text = vault.read_note(day).unwrap();
        let edited = text.replace("Busy but calm.", "Busy, then calm.");
        assert_ne!(edited, text);
        vault.write_note(day, &edited, &text).unwrap();
        vault.create_note("Inbox/Idea.md", "An idea\n").unwrap();
        let cover = "Rating/books/_attachments/a-new-book.jpg";
        vault.create_file(cover, b"\xff\xd8\xff\xe0jpeg").unwrap();

        let mut after = snapshot(copy.path());
        assert_eq!(after.remove(Path::new(day)).unwrap(), edited.as_bytes());
        assert_eq!(
            after.remove(Path::new("Inbox/Idea.md")).unwrap(),
            b"An idea\n"
        );
        assert_eq!(
            after.remove(Path::new(cover)).unwrap(),
            b"\xff\xd8\xff\xe0jpeg"
        );
        let mut before = before;
        before.remove(Path::new(day)).unwrap();
        assert_eq!(after, before, "only the edited and the new note may differ");
    }

    #[test]
    fn open_needs_an_existing_folder() {
        let (dir, _vault) = vault_with(&[("note.md", "")]);
        assert!(matches!(
            Vault::open(dir.path().join("missing")),
            Err(VaultError::NotAFolder(_))
        ));
        assert!(matches!(
            Vault::open(dir.path().join("note.md")),
            Err(VaultError::NotAFolder(_))
        ));
        assert_eq!(
            Vault::open(dir.path()).unwrap().name(),
            dir.path().file_name().unwrap().to_string_lossy()
        );
    }

    #[test]
    fn root_is_the_canonical_folder() {
        let (dir, vault) = vault_with(&[("note.md", "")]);
        let canonical = fs::canonicalize(dir.path()).unwrap();
        assert_eq!(vault.root(), canonical.display().to_string());
        // Two vaults with one name are told apart by their root.
        let other = tempfile::tempdir().unwrap();
        let twin = other.path().join(dir.path().file_name().unwrap());
        fs::create_dir(&twin).unwrap();
        let twin = Vault::open(&twin).unwrap();
        assert_eq!(twin.name(), vault.name());
        assert_ne!(twin.root(), vault.root());
    }
    #[test]
    fn trash_with_edits_restores_prior_days_after_a_conflict() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(dir.path()).unwrap();
        vault.create_note("habit.md", "definition").unwrap();
        vault.create_note("day-1.md", "keep 1 and check-in").unwrap();
        vault.create_note("day-2.md", "keep 2 and check-in").unwrap();
        let edits = [
            NoteEdit { path: "day-1.md".into(), expected: "keep 1 and check-in".into(), text: "keep 1".into() },
            NoteEdit { path: "day-2.md".into(), expected: "keep 2 and check-in".into(), text: "keep 2".into() },
        ];
        let result = vault.trash_note_with_edits_at("habit.md", "definition", &edits, |step| {
            if step == 1 { fs::write(dir.path().join("day-2.md"), "outside edit").unwrap(); }
        });
        assert!(matches!(result, Err(VaultError::Changed(path)) if path == "day-2.md"));
        assert_eq!(vault.read_note("day-1.md").unwrap(), "keep 1 and check-in");
        assert_eq!(vault.read_note("day-2.md").unwrap(), "outside edit");
        assert_eq!(vault.read_note("habit.md").unwrap(), "definition");
        assert!(!dir.path().join(".trash").exists());
    }

    #[test]
    fn read_notes_batch_reads_only_requested_or_matching_notes() {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(dir.path()).unwrap();
        vault.create_note("Target.md", "Primary note").unwrap();
        vault.create_note("Backlink.md", "References [[Target]] here").unwrap();
        vault.create_note("HabitDay.md", "Check-in [habit::h-1]").unwrap();
        vault.create_note("Unrelated.md", "Nothing relevant here").unwrap();

        // Direct path batch: no vault walk, deduplicated in order, skips missing/traversal.
        let direct = vault
            .read_notes_batch(
                &[
                    "Target.md".into(),
                    "Missing.md".into(),
                    "../escape.md".into(),
                    "Target.md".into(),
                ],
                &[],
                &[],
            )
            .unwrap();
        assert_eq!(direct.len(), 1);
        assert_eq!(direct[0].path, "Target.md");

        // Filtered batch over provided path list: includes always_include + case-insensitive needle matches.
        let filtered = vault
            .read_notes_batch(
                &["Target.md".into(), "Backlink.md".into(), "Unrelated.md".into()],
                &["target".into()],
                &["Target.md".into()],
            )
            .unwrap();
        let filtered_paths: Vec<&str> = filtered.iter().map(|n| n.path.as_str()).collect();
        assert_eq!(filtered_paths, vec!["Target.md", "Backlink.md"]);

        // Vault scan with needle + always_include (used for habit deletion).
        let scanned = vault
            .read_notes_batch(&[], &["[habit::h-1]".into()], &["Target.md".into()])
            .unwrap();
        let scanned_paths: Vec<&str> = scanned.iter().map(|n| n.path.as_str()).collect();
        assert_eq!(scanned_paths, vec!["HabitDay.md", "Target.md"]);
    }


    #[cfg(unix)]
    #[test]
    fn open_no_follow_read_rejects_symlinks_and_directories() {
        let dir = tempfile::tempdir().unwrap();
        // Canonicalize root (on macOS `/var` is a symlink to `/private/var`, which `O_NOFOLLOW_ANY` rejects).
        let canonical_dir = dir.path().canonicalize().unwrap();
        let real = canonical_dir.join("real.md");
        fs::write(&real, "hello").unwrap();
        let link = canonical_dir.join("link.md");
        std::os::unix::fs::symlink(&real, &link).unwrap();
        assert!(open_no_follow_read(&real).is_ok());
        assert!(open_no_follow_read(&link).is_err());
        assert!(open_no_follow_read(&canonical_dir).is_err());
    }

    #[test]
    fn encode_snapshot_frame_preserves_unicode_empty_and_large_notes() {
        let meta = br#"{"files":[],"folders":["Notes"]}"#;
        let large = "x".repeat(128 * 1024);
        let notes = vec![
            NoteText { path: "Empty.md".into(), text: String::new() },
            NoteText { path: "Заметки/Привет 🌍.md".into(), text: "Строка с эмодзи ✨
".into() },
            NoteText { path: "Large.md".into(), text: large.clone() },
        ];
        let frame = encode_snapshot_frame(meta, &notes);
        assert_eq!(&frame[..4], SNAPSHOT_FRAME_MAGIC);
        let meta_len = u32::from_le_bytes(frame[4..8].try_into().unwrap()) as usize;
        assert_eq!(&frame[8..8 + meta_len], meta);
        let mut cursor = 8 + meta_len;
        let count = u32::from_le_bytes(frame[cursor..cursor + 4].try_into().unwrap()) as usize;
        cursor += 4;
        assert_eq!(count, 3);
        let mut decoded = Vec::new();
        for _ in 0..count {
            let plen = u32::from_le_bytes(frame[cursor..cursor + 4].try_into().unwrap()) as usize;
            cursor += 4;
            let p = std::str::from_utf8(&frame[cursor..cursor + plen]).unwrap().to_owned();
            cursor += plen;
            let tlen = u32::from_le_bytes(frame[cursor..cursor + 4].try_into().unwrap()) as usize;
            cursor += 4;
            let t = std::str::from_utf8(&frame[cursor..cursor + tlen]).unwrap().to_owned();
            cursor += tlen;
            decoded.push(NoteText { path: p, text: t });
        }
        assert_eq!(cursor, frame.len());
        assert_eq!(decoded[0].path, "Empty.md");
        assert_eq!(decoded[0].text, "");
        assert_eq!(decoded[1].path, "Заметки/Привет 🌍.md");
        assert_eq!(decoded[1].text, "Строка с эмодзи ✨
");
        assert_eq!(decoded[2].text, large);
    }


    #[test]
    fn concurrent_reads_are_not_blocked_during_multi_file_rename() {
        use std::sync::{Arc, Barrier, RwLock};
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open(dir.path()).unwrap();
        vault.create_note("Hub.md", "# Hub").unwrap();
        vault.create_note("Unrelated.md", "Always readable").unwrap();
        let mut edits = Vec::new();
        for i in 0..6 {
            let p = format!("Backlink-{i}.md");
            let before = format!("See [[Hub]] ({i})");
            let after = format!("See [[Renamed]] ({i})");
            vault.create_note(&p, &before).unwrap();
            edits.push(NoteEdit { path: p, expected: before, text: after });
        }
        let shared = Arc::new(RwLock::new(crate::VaultState::Open(vault)));
        let entered = Arc::new(Barrier::new(2));
        let proceed = Arc::new(Barrier::new(2));

        let writer_state = Arc::clone(&shared);
        let writer_entered = Arc::clone(&entered);
        let writer_proceed = Arc::clone(&proceed);
        let writer = std::thread::spawn(move || {
            let guard = writer_state.read().unwrap();
            let v = guard.vault().unwrap();
            v.rename_note_and_links_with("Hub.md", "Renamed.md", "# Hub", &edits, |step| {
                if step == 2 {
                    writer_entered.wait();
                    writer_proceed.wait();
                }
            })
            .unwrap();
        });

        entered.wait();
        let reader_guard = shared.try_read().expect("reader must not be blocked during multi-file rename");
        assert_eq!(reader_guard.vault().unwrap().read_note("Unrelated.md").unwrap(), "Always readable");
        drop(reader_guard);
        proceed.wait();

        writer.join().unwrap();
        let final_guard = shared.read().unwrap();
        assert_eq!(final_guard.vault().unwrap().read_note("Renamed.md").unwrap(), "# Hub");
        assert_eq!(final_guard.vault().unwrap().read_note("Backlink-5.md").unwrap(), "See [[Renamed]] (5)");
    }


    #[test]
    fn streams_general_attachments_without_replacing_and_rejects_notes_and_oversized_files() {
        let (_dir, vault) = vault_with(&[]);
        let pdf_bytes = b"%PDF-1.7 sample document";
        let (kind, size, digest) = vault
            .create_attachment_from_reader(
                "Calendar/_attachments/2026-12-17-1725-field-notes.pdf",
                &mut &pdf_bytes[..],
                1024,
            )
            .unwrap();
        assert_eq!(kind, FileKind::Attachment);
        assert_eq!(size, pdf_bytes.len() as u64);
        assert!(vault.attachment_exists_with_digest("Calendar/_attachments/2026-12-17-1725-field-notes.pdf", &digest).unwrap());
        assert!(!vault.attachment_exists_with_digest("Calendar/_attachments/2026-12-17-1725-field-notes.pdf", "0000").unwrap());

        // Never replaces an existing file
        assert!(matches!(
            vault.create_attachment_from_reader(
                "Calendar/_attachments/2026-12-17-1725-field-notes.pdf",
                &mut &b"other"[..],
                1024
            ),
            Err(VaultError::Exists(_))
        ));

        // Accepts images as FileKind::Image
        let png = b"\x89PNG\r\n\x1a\n";
        let (img_kind, _, _) = vault
            .create_attachment_from_reader("_attachments/photo.png", &mut &png[..], 1024)
            .unwrap();
        assert_eq!(img_kind, FileKind::Image);

        // Refuses .md and .base so attachments cannot create rogue notes
        assert!(matches!(
            vault.create_attachment_from_reader("_attachments/2026-12-17.md", &mut &b"hi"[..], 1024),
            Err(VaultError::WrongKind(_))
        ));
        assert!(matches!(
            vault.create_attachment_from_reader("_attachments/view.base", &mut &b"hi"[..], 1024),
            Err(VaultError::WrongKind(_))
        ));

        // Enforces size limit and cleans up partial file on overflow
        let big = vec![b'x'; 2048];
        assert!(vault
            .create_attachment_from_reader("_attachments/too-big.pdf", &mut &big[..], 1024)
            .is_err());
        assert!(!vault.attachment_exists_with_digest("_attachments/too-big.pdf", "any").unwrap());

        // Rejects path escapes and hidden segments
        assert!(matches!(
            vault.create_attachment_from_reader("../outside.pdf", &mut &pdf_bytes[..], 1024),
            Err(VaultError::InvalidPath(_))
        ));
        assert!(matches!(
            vault.create_attachment_from_reader(".hidden/file.pdf", &mut &pdf_bytes[..], 1024),
            Err(VaultError::InvalidPath(_))
        ));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn serializes_concurrent_write_note_and_rename_note_and_links_with_zero_orphan_temps() {
        let (dir, vault) = vault_with(&[
            ("Old.md", "# Old\n"),
            ("Backlink.md", "See [[Old]]\n"),
            ("Other1.md", "Ref [[Old]] 1\n"),
            ("Other2.md", "Ref [[Old]] 2\n"),
            ("Other3.md", "Ref [[Old]] 3\n"),
        ]);
        let vault = Arc::new(vault);
        let barrier = Arc::new(std::sync::Barrier::new(2));

        let v1 = Arc::clone(&vault);
        let b1 = Arc::clone(&barrier);
        let rename_thread = std::thread::spawn(move || {
            let edits = vec![
                NoteEdit { path: "Backlink.md".into(), expected: "See [[Old]]\n".into(), text: "See [[New]]\n".into() },
                NoteEdit { path: "Other1.md".into(), expected: "Ref [[Old]] 1\n".into(), text: "Ref [[New]] 1\n".into() },
                NoteEdit { path: "Other2.md".into(), expected: "Ref [[Old]] 2\n".into(), text: "Ref [[New]] 2\n".into() },
                NoteEdit { path: "Other3.md".into(), expected: "Ref [[Old]] 3\n".into(), text: "Ref [[New]] 3\n".into() },
            ];
            b1.wait();
            v1.rename_note_and_links("Old.md", "New.md", "# Old\n", &edits)
        });

        let v2 = Arc::clone(&vault);
        let b2 = Arc::clone(&barrier);
        let write_thread = std::thread::spawn(move || {
            b2.wait();
            v2.write_note("Backlink.md", "See [[Old]] + edit\n", "See [[Old]]\n")
        });

        let rename_res = rename_thread.join().unwrap();
        let write_res = write_thread.join().unwrap();

        // Exactly one winner and one CAS Changed conflict — never both succeeding or corrupting disk.
        assert_ne!(rename_res.is_ok(), write_res.is_ok(), "rename={rename_res:?}, write={write_res:?}");
        if rename_res.is_ok() {
            assert!(matches!(write_res, Err(VaultError::Changed(_))));
            assert_eq!(vault.read_note("New.md").unwrap(), "# Old\n");
            assert_eq!(vault.read_note("Backlink.md").unwrap(), "See [[New]]\n");
        } else {
            assert!(matches!(rename_res, Err(VaultError::Changed(_))));
            assert_eq!(vault.read_note("Old.md").unwrap(), "# Old\n");
            assert_eq!(vault.read_note("Backlink.md").unwrap(), "See [[Old]] + edit\n");
        }

        // Zero orphaned hidden .epizen-*.tmp files left behind.
        for entry in fs::read_dir(dir.path()).unwrap() {
            let name = entry.unwrap().file_name().to_string_lossy().into_owned();
            assert!(!name.contains(".epizen-"), "orphaned temp file: {name}");
        }

        // Unicode NFC + case-folded lock key equality.
        assert_eq!(normalize_lock_key("Notes/Cafe\u{0301}.md"), normalize_lock_key("notes/caf\u{00e9}.md"));
    }

    #[test]
    fn non_macos_swap_and_rename_exclusive_fallbacks_preserve_round_trip_and_non_clobber() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.md");
        let b = dir.path().join("b.md");
        fs::write(&a, "version-new").unwrap();
        fs::write(&b, "version-old").unwrap();

        // swap_fallback exchanges the contents of both files cleanly without leaving temp files.
        swap_fallback(&a, &b).unwrap();
        assert_eq!(fs::read_to_string(&a).unwrap(), "version-old");
        assert_eq!(fs::read_to_string(&b).unwrap(), "version-new");
        let leftovers: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().contains(".epizen-swap-"))
            .collect();
        assert!(leftovers.is_empty(), "swap_fallback must not leave backup temp files");

        // rename_exclusive_fallback refuses to clobber an existing destination.
        let src = dir.path().join("src.md");
        let dst = dir.path().join("dst.md");
        fs::write(&src, "from-src").unwrap();
        fs::write(&dst, "existing-dst").unwrap();
        let err = rename_exclusive_fallback(&src, &dst).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read_to_string(&src).unwrap(), "from-src");
        assert_eq!(fs::read_to_string(&dst).unwrap(), "existing-dst");

        // rename_exclusive_fallback moves cleanly when destination does not exist.
        let fresh = dir.path().join("fresh.md");
        rename_exclusive_fallback(&src, &fresh).unwrap();
        assert!(!src.exists());
        assert_eq!(fs::read_to_string(&fresh).unwrap(), "from-src");
    }

    #[test]
    fn simultaneous_creators_produce_one_winner_and_typed_exists() {
        let (dir, vault) = vault_with(&[]);
        let vault_a = Arc::new(vault);
        let vault_b = Arc::new(Vault::open(dir.path()).unwrap());
        assert!(Arc::ptr_eq(&vault_a.path_locks, &vault_b.path_locks));

        let barrier = Arc::new(std::sync::Barrier::new(4));
        let handles: Vec<_> = (0..4)
            .map(|idx| {
                let v = if idx % 2 == 0 { Arc::clone(&vault_a) } else { Arc::clone(&vault_b) };
                let b = Arc::clone(&barrier);
                std::thread::spawn(move || {
                    b.wait();
                    let body = format!("# Day creator {idx}\n");
                    match v.create_note_if_absent("Daily/2026-12-25.md", &body) {
                        Ok(created) => (created, body),
                        Err(err) => panic!("unexpected create_note_if_absent error: {err}"),
                    }
                })
            })
            .collect();

        let results: Vec<(bool, String)> = handles.into_iter().map(|h| h.join().unwrap()).collect();
        let winners: Vec<&String> = results.iter().filter(|(ok, _)| *ok).map(|(_, b)| b).collect();
        assert_eq!(winners.len(), 1, "exactly one creator must win");
        assert_eq!(vault_a.read_note("Daily/2026-12-25.md").unwrap(), *winners[0]);
        // Typed Exists error on direct create_note too.
        let dup = vault_b.create_note("Daily/2026-12-25.md", "other");
        assert!(dup.as_ref().is_err_and(VaultError::is_exists));
        // Zero orphan temp files left in Daily/.
        let names: Vec<String> = fs::read_dir(dir.path().join("Daily"))
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, vec!["2026-12-25.md"]);
    }
}
