//! Deliberately shallow. Opening Business does not traverse a repository, check
//! out a worktree, parse source code, open media or initialise an external tool.
use super::catalog::{GLOBAL, Project, Source, key, private_name};
use crate::vault::open_no_follow_read;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

const MAX_ITEMS: usize = 600;
const MAX_ENTRIES: usize = 1024;
const MAX_PREVIEW: u64 = 256 * 1024;

#[derive(Clone, Copy, PartialEq, Eq, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Kind {
    Instruction,
    Document,
    Skill,
    Plugin,
    Media,
    File,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Item {
    pub(super) id: String,
    pub(super) source: String,
    pub(super) name: String,
    pub(super) relative: String,
    pub(super) kind: Kind,
    providers: Vec<String>,
    bytes: u64,
    modified: Option<u64>,
    linked: bool,
    pub(super) available: bool,
    preview: bool,
    #[serde(skip)]
    pub(super) path: PathBuf,
    #[serde(skip)]
    pub(super) bundle: Option<PathBuf>,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Inventory {
    pub(super) items: Vec<Item>,
    problems: BTreeMap<String, String>,
    pub(super) limited: bool,
    #[serde(skip)]
    seen: HashMap<PathBuf, usize>,
    #[serde(skip)]
    examined: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Document {
    pub(super) text: String,
    pub(super) fingerprint: String,
}

fn document_type(file: &Path) -> Kind {
    let name = file
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    if matches!(
        name.as_str(),
        "agents.md" | "agents.override.md" | "claude.md" | "gemini.md" | "copilot-instructions.md"
    ) {
        return Kind::Instruction;
    }
    let ext = file
        .extension()
        .unwrap_or_default()
        .to_string_lossy()
        .to_ascii_lowercase();
    match ext.as_str() {
        "md" | "markdown" | "txt" | "mdc" | "srt" | "vtt" => Kind::Document,
        "mov" | "mp4" | "m4v" | "mkv" | "avi" | "webm" | "wav" | "m4a" | "mp3" | "aiff" | "png"
        | "jpg" | "jpeg" | "heic" | "dng" | "webp" | "pdf" | "drp" | "prproj" | "fcpxml"
        | "fcpbundle" => Kind::Media,
        _ => Kind::File,
    }
}

fn inside(path: &Path, root: &Path, global: bool) -> Option<PathBuf> {
    let real = path.canonicalize().ok()?;
    let suffix = real.strip_prefix(root).ok()?;
    if suffix
        .components()
        .any(|c| private_name(&c.as_os_str().to_string_lossy()))
    {
        return None;
    }
    if global
        && ![
            ".agents/skills",
            ".claude/skills",
            ".codex/skills",
            ".codex/plugins/cache",
            ".claude/plugins/cache",
        ]
        .iter()
        .any(|prefix| suffix.starts_with(prefix))
    {
        return None;
    }
    Some(real)
}

fn allowed_filename(file: &Path) -> bool {
    let name = file.file_name().unwrap_or_default().to_string_lossy();
    !name.is_empty()
        && !name.starts_with('.')
        && !private_name(&name)
        && !name.chars().any(char::is_control)
}

struct Scanner<'a> {
    result: &'a mut Inventory,
    source: &'a Source,
    root: &'a Path,
    global: bool,
}

impl Scanner<'_> {
    fn entries(&mut self, dir: &Path) -> Vec<PathBuf> {
        if self.result.examined >= MAX_ENTRIES * 4 || self.result.items.len() >= MAX_ITEMS {
            self.result.limited = true;
            return vec![];
        }
        let Some(real) = inside(dir, self.root, self.global) else {
            return vec![];
        };
        let Ok(read_dir) = fs::read_dir(real) else {
            return vec![];
        };
        let mut entries = Vec::new();
        for (index, entry) in read_dir.enumerate() {
            if index >= MAX_ENTRIES || self.result.examined >= MAX_ENTRIES * 4 {
                self.result.limited = true;
                break;
            }
            self.result.examined += 1;
            if let Ok(entry) = entry {
                let path = dir.join(entry.file_name());
                if allowed_filename(&path) || (self.global && entry.file_name() == ".system") {
                    entries.push(path);
                }
            }
        }
        entries.sort();
        entries
    }

    fn item(&mut self, file: &Path, kind: Kind, provider: &str, bundle: Option<&Path>) {
        if self.result.items.len() >= MAX_ITEMS {
            self.result.limited = true;
            return;
        }
        let relative = if !self.source.folder {
            self.source.name.clone()
        } else {
            file.strip_prefix(self.root)
                .unwrap_or(file)
                .to_string_lossy()
                .to_string()
        };
        let known_bundle = bundle.and_then(|folder| inside(folder, self.root, self.global));
        // Keep the alias visible, but never probe a skill file through a broken
        // link or a bundle that resolves outside the selected location.
        let target = if bundle.is_some() && known_bundle.is_none() {
            None
        } else {
            inside(file, self.root, self.global)
        };
        if let Some(real) = &target
            && let Some(index) = self.result.seen.get(real)
            && matches!(kind, Kind::Skill | Kind::Plugin)
        {
            let item = &mut self.result.items[*index];
            if !provider.is_empty() && !item.providers.iter().any(|s| s == provider) {
                item.providers.push(provider.to_owned());
            }
            item.linked |= real != file;
            return;
        }
        let metadata = target
            .as_deref()
            .and_then(|path| path.symlink_metadata().ok())
            .filter(|m| m.is_file());
        let label = if kind == Kind::Plugin && self.global {
            bundle.and_then(Path::parent)
        } else {
            bundle
        };
        let Some(name) = label.unwrap_or(file).file_name().and_then(|n| n.to_str()) else {
            return;
        };
        let available = metadata.is_some() && (bundle.is_none() || known_bundle.is_some());
        if !available && !bundle.is_some_and(Path::is_symlink) && !file.is_symlink() {
            return;
        }
        let bytes = metadata.as_ref().map_or(0, |m| m.len());
        let modified = metadata
            .and_then(|m| m.modified().ok())
            .and_then(|v| v.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs());
        let linked = target.as_deref() != Some(file);
        if available
            && let Some(real) = &target
            && matches!(kind, Kind::Skill | Kind::Plugin)
        {
            self.result
                .seen
                .insert(real.clone(), self.result.items.len());
        }
        let id = format!("{}-{}", self.source.id, key(&relative));
        self.result.items.push(Item {
            id,
            source: self.source.id.clone(),
            name: name.to_owned(),
            relative,
            kind,
            providers: if provider.is_empty() {
                vec![]
            } else {
                vec![provider.into()]
            },
            bytes,
            modified,
            linked,
            available,
            preview: available && bytes <= MAX_PREVIEW && !matches!(kind, Kind::File | Kind::Media),
            path: target.unwrap_or_default(),
            bundle: known_bundle,
        });
    }

    fn skills(&mut self, dir: &Path, provider: &str) {
        for folder in self.entries(dir) {
            if self.global
                && folder.file_name().is_some_and(|s| s == ".system")
                && folder == self.root.join(".codex/skills/.system")
            {
                self.skills(&folder, "Codex system");
                continue;
            }
            if inside(&folder, self.root, self.global).is_some() || folder.is_symlink() {
                self.item(
                    &folder.join("SKILL.md"),
                    Kind::Skill,
                    provider,
                    Some(&folder),
                );
            }
        }
    }

    fn plugin(&mut self, dir: &Path) {
        for (provider, path) in [
            ("Portable", "plugin.json"),
            ("Claude", ".claude-plugin/plugin.json"),
            ("Codex", ".codex-plugin/plugin.json"),
        ] {
            let manifest = dir.join(path);
            if inside(&manifest, self.root, self.global).is_some() {
                self.item(&manifest, Kind::Plugin, provider, Some(dir));
            }
        }
    }

    fn scan(&mut self) {
        let root = self.root;
        if !self.source.folder {
            self.item(root, document_type(root), "", None);
            return;
        }
        for (dir, provider) in [
            (".agents/skills", "Agents"),
            (".claude/skills", "Claude"),
            (".codex/skills", "Codex"),
        ] {
            self.skills(&root.join(dir), provider);
        }
        if self.global {
            for path in [".claude/plugins/cache", ".codex/plugins/cache"] {
                for market in self.entries(&root.join(path)) {
                    for plugin in self.entries(&market) {
                        for version in self.entries(&plugin) {
                            self.plugin(&version);
                            self.skills(&version.join("skills"), "Plugin");
                        }
                    }
                }
            }
            return;
        }
        self.item(&root.join("SKILL.md"), Kind::Skill, "Local", Some(root));
        self.plugin(root);
        self.skills(&root.join("skills"), "Local");
        for path in ["plugins", ".claude/plugins", ".codex/plugins"] {
            for dir in self.entries(&root.join(path)) {
                if inside(&dir, root, false).is_some() {
                    self.plugin(&dir);
                    self.skills(&dir.join("skills"), "Plugin");
                }
            }
        }
        for path in [
            "AGENTS.override.md",
            "AGENTS.md",
            "CLAUDE.md",
            "GEMINI.md",
            ".claude/CLAUDE.md",
            ".github/copilot-instructions.md",
        ] {
            let file = root.join(path);
            self.item(&file, Kind::Instruction, "", None);
        }
        for dir in ["", "brain", "docs", ".claude/rules", ".cursor/rules"] {
            for path in self.entries(&root.join(dir)) {
                let mut kind = document_type(&path);
                if matches!(kind, Kind::File)
                    || (dir.is_empty()
                        && (kind == Kind::Instruction
                            || path.file_name().is_some_and(|n| n == "SKILL.md")))
                {
                    continue;
                }
                if dir.ends_with("/rules") {
                    kind = Kind::Instruction;
                }
                self.item(&path, kind, "", None);
            }
        }
    }
}

pub(super) fn inventory(project: &Project) -> Inventory {
    let mut result = Inventory::default();
    for source in &project.sources {
        match source.checked() {
            Ok(root) => {
                Scanner {
                    result: &mut result,
                    source,
                    root,
                    global: false,
                }
                .scan();
            }
            Err(problem) => {
                result.problems.insert(source.id.clone(), problem);
            }
        }
    }
    result
}

pub(super) fn globals(home: &Path) -> Result<Inventory, String> {
    let root = home
        .canonicalize()
        .map_err(|_| "Your home folder is unavailable.")?;
    let mut result = Inventory::default();
    let source = Source {
        id: GLOBAL.into(),
        name: "Global".into(),
        folder: true,
        path: root.clone(),
        identity: String::new(),
        blocked: false,
    };
    Scanner {
        result: &mut result,
        source: &source,
        root: &root,
        global: true,
    }
    .scan();
    Ok(result)
}

impl Inventory {
    pub(super) fn item(&self, id: &str) -> Result<&Item, String> {
        self.items.iter().find(|i| i.id == id && i.available).ok_or(
            "This item is offline, has moved or points outside the selected location.".into(),
        )
    }

    pub(super) fn document(&self, id: &str) -> Result<Document, String> {
        let item = self.item(id)?;
        if !item.preview {
            return Err("Only text files up to 256 KB can be read here.".into());
        }
        let (file, meta) =
            open_no_follow_read(&item.path).map_err(|_| "Couldn’t open this document.")?;
        if meta.len() > MAX_PREVIEW {
            return Err("This document is larger than 256 KB.".into());
        }
        let mut text = String::new();
        file.take(MAX_PREVIEW + 1)
            .read_to_string(&mut text)
            .map_err(|_| "This document isn’t readable UTF-8 text.")?;
        if text.contains('\0') || text.len() as u64 > MAX_PREVIEW {
            return Err("This document isn’t supported.".into());
        }
        let fingerprint = format!("{:x}", Sha256::digest(text.as_bytes()));
        Ok(Document { text, fingerprint })
    }
}
