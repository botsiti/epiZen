//! Clipboard images are ordinary attachments. Their names bind a generated
//! timestamp and a short content fingerprint so a later replacement is kept.
use super::{FileKind, Vault, VaultError, open_no_follow_read, plain_path, visible_folder_path};
use crate::{
    net::{self, ImageFormat},
    photos::MAX_PHOTO_BYTES,
};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{self, Read};
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

fn problem(message: &str) -> VaultError {
    VaultError::Io(io::Error::other(message))
}

fn fingerprint(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))[..16].to_owned()
}

fn generated_stem(file: &Path) -> Result<(&str, &str), VaultError> {
    let stem = file
        .file_stem()
        .and_then(|v| v.to_str())
        .unwrap_or_default();
    if let Some((stamp, hash)) = stem.strip_prefix("pasted-").and_then(|s| s.split_once('-'))
        && stamp.len() == 13
        && stamp.bytes().all(|c| c.is_ascii_digit())
        && hash.len() == 16
        && hash
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
        && matches!(
            file.extension().and_then(|v| v.to_str()),
            Some("jpg" | "png" | "gif" | "webp")
        )
    {
        return Ok((stem, hash));
    }
    Err(problem(
        "Only a pasted image created by Epizen can be moved to Trash here.",
    ))
}

impl Vault {
    pub(crate) fn save_pasted_image(
        &self,
        note: &str,
        bytes: &[u8],
        folder: Option<&str>,
    ) -> Result<String, VaultError> {
        if bytes.len() > MAX_PHOTO_BYTES {
            return Err(problem("Paste an image up to 10 MB."));
        }
        let format = ImageFormat::sniff(bytes)
            .ok_or_else(|| problem("Paste a PNG, JPEG, GIF or WebP image."))?;
        self.reject_symlinks(plain_path(note, FileKind::Note)?, note)?;
        self.note_path(note)?;
        let folder = folder.map(str::to_owned).unwrap_or_else(|| {
            note.rsplit_once('/').map_or_else(
                || "_attachments".into(),
                |(dir, _)| format!("{dir}/_attachments"),
            )
        });
        if !folder.is_empty() {
            visible_folder_path(&folder)?;
            if folder
                .chars()
                .any(|c| c.is_control() || matches!(c, '[' | ']' | '|' | '#'))
            {
                return Err(problem(
                    "Choose an attachment folder that can be used in a Markdown link.",
                ));
            }
        }
        let prefix = if folder.is_empty() {
            folder
        } else {
            format!("{folder}/")
        };
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(io::Error::other)?
            .as_millis();
        let hash = fingerprint(bytes);
        for n in 0..1024 {
            let path = net::image_path(&format!("{prefix}pasted-{}-{hash}.jpg", stamp + n), format)
                .map_err(|e| problem(&e.to_string()))?;
            if self.create_image_if_absent_atomic(&path, bytes)? {
                return Ok(path);
            }
        }
        Err(problem("Couldn’t find a free image name."))
    }

    /// The macOS opener accepts only actual raster files with matching extensions.
    pub(crate) fn raster_image_path(&self, path: &str) -> Result<PathBuf, VaultError> {
        let relative = plain_path(path, FileKind::Image)?;
        self.reject_symlinks(relative, path)?;
        let file = self.image_path(path)?;
        let (handle, _) = open_no_follow_read(&file)?;
        let mut header = Vec::new();
        handle.take(12).read_to_end(&mut header)?;
        if let Some(format) = ImageFormat::sniff(&header)
            && net::image_path(path, format).is_ok_and(|expected| expected == path)
        {
            return Ok(file);
        }
        Err(problem(
            "Open a PNG, JPEG, GIF or WebP image with a matching extension.",
        ))
    }

    pub(crate) fn trash_pasted_image(&self, path: &str) -> Result<(), VaultError> {
        let locks = self.lock_paths(&[path.to_owned()]);
        let _guard = locks[0].lock().unwrap_or_else(|p| p.into_inner());
        let file = self.raster_image_path(path)?;
        let (stem, hash) = generated_stem(&file)?;
        let (handle, meta) = open_no_follow_read(&file)?;
        if meta.nlink() != 1 || meta.len() > MAX_PHOTO_BYTES as u64 {
            return Err(problem(
                "This attachment is linked or has changed. Its file was kept.",
            ));
        }
        let mut bytes = Vec::new();
        handle
            .take(MAX_PHOTO_BYTES as u64 + 1)
            .read_to_end(&mut bytes)?;
        if bytes.len() != meta.len() as usize || fingerprint(&bytes) != hash {
            return Err(problem("The pasted image changed. Its file was kept."));
        }
        self.check_image_references(stem)?;
        let (_, current) = open_no_follow_read(&file)?;
        if current.ino() != meta.ino() || current.dev() != meta.dev() || current.nlink() != 1 {
            return Err(problem(
                "The image changed during the check. Its file was kept.",
            ));
        }
        self.move_checked_to_trash(file, path, &bytes, || {})?;
        Ok(())
    }

    // The usual vault index deliberately skips unreadable files. A cleanup
    // must instead fail closed, including when a subfolder cannot be listed.
    fn check_image_references(&self, stem: &str) -> Result<(), VaultError> {
        let mut pending = vec![self.root.clone()];
        let mut text = String::new();
        while let Some(dir) = pending.pop() {
            for entry in fs::read_dir(dir)? {
                let entry = entry?;
                let kind = entry.file_type()?;
                if kind.is_symlink() || entry.file_name().to_string_lossy().starts_with('.') {
                    continue;
                }
                let path = entry.path();
                if kind.is_dir() {
                    pending.push(path);
                } else if kind.is_file()
                    && path.extension().is_some_and(|ext| {
                        ["md", "markdown", "base", "canvas"]
                            .iter()
                            .any(|s| ext.eq_ignore_ascii_case(s))
                    })
                {
                    let (file, _) = open_no_follow_read(&path)?;
                    text.clear();
                    const LIMIT: u64 = 64 * 1024 * 1024;
                    file.take(LIMIT + 1).read_to_string(&mut text)?;
                    if text.len() as u64 > LIMIT {
                        return Err(problem(
                            "A document was too large to check. The image was kept.",
                        ));
                    }
                    // Search for the generated stem, including extensionless wiki
                    // links, markdown, aliases, image dimensions and frontmatter.
                    text.make_ascii_lowercase();
                    if text.contains(stem)
                        || (text.contains('%')
                            && text.split_whitespace().any(|token| {
                                token.contains('%')
                                    && crate::media::percent_decode(token)
                                        .is_ok_and(|s| s.to_ascii_lowercase().contains(stem))
                            }))
                    {
                        return Err(problem(
                            "The image is still referenced in this vault. Its file was kept.",
                        ));
                    }
                }
            }
        }
        Ok(())
    }
}
