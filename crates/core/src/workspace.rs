use std::collections::HashSet;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

use crate::api::{Doc, WatchEvent, WorkspaceInfo, WorkspaceKind};
use crate::atomic;
use crate::error::{Error, ErrorCode, Result};
use crate::image::{self, IMAGES_DIR, ImageType};
use crate::list::list_markdown;
use crate::path::{RelPath, display_path, is_markdown_name};
use crate::state::{self, MAX_DOC_BYTES, State, read_capped, revision};
use crate::watch::{self, Watch};

/// A markdown file or a folder on disk. Every path it accepts is relative to its root and
/// stays inside it, symlinks included.
pub struct Workspace {
    /// Canonical folder: the opened folder, or the folder of the opened file.
    root: PathBuf,
    /// A single-file workspace. Its document is `State::file`, which follows renames on disk.
    single: bool,
    state: Arc<Mutex<State>>,
}

/// An image inside the workspace, ready to be served.
#[derive(Debug, PartialEq, Eq)]
pub struct ResolvedImage {
    pub path: PathBuf,
    pub kind: ImageType,
}

impl Workspace {
    /// Opens a folder, or a `.md` / `.markdown` file (any case).
    pub fn open(path: &Path) -> Result<Self> {
        let absolute = std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf());
        let shown = display_path(&absolute);
        let metadata = fs::metadata(path).map_err(|error| match error.kind() {
            io::ErrorKind::NotFound => {
                Error::new(ErrorCode::NotFound, format!("Path does not exist: {shown}"))
            }
            _ => Error::io(&shown, &error),
        })?;
        // Some network shares cannot be canonicalised; their absolute path is the best we have.
        let canonical = fs::canonicalize(path).unwrap_or(absolute);
        if metadata.is_dir() {
            return Ok(Self::new(canonical, None));
        }
        let name = canonical
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or_default();
        if !metadata.is_file() || !is_markdown_name(name) {
            return Err(Error::new(
                ErrorCode::Unsupported,
                "Only markdown files are supported (.md, .markdown).",
            ));
        }
        let file = RelPath::parse(name)?;
        let root = canonical
            .parent()
            .map(Path::to_path_buf)
            .unwrap_or_default();
        Ok(Self::new(root, Some(file)))
    }

    fn new(root: PathBuf, file: Option<RelPath>) -> Self {
        Self {
            root,
            single: file.is_some(),
            state: Arc::new(Mutex::new(State {
                file,
                ..State::default()
            })),
        }
    }

    pub fn info(&self) -> WorkspaceInfo {
        match self.file() {
            Some(file) => WorkspaceInfo {
                kind: WorkspaceKind::File,
                location: Some(display_path(&file.to_path(&self.root))),
                file: Some(file.as_str().to_owned()),
            },
            None => WorkspaceInfo {
                kind: WorkspaceKind::Folder,
                location: Some(display_path(&self.root)),
                file: None,
            },
        }
    }

    /// Every markdown file, sorted with folders first at each level. A file workspace lists its file.
    pub fn list(&self) -> Vec<String> {
        let files = match self.file() {
            Some(file) => vec![file.as_str().to_owned()],
            None => list_markdown(&self.root, ""),
        };
        self.lock().files = Some(files.iter().cloned().collect::<HashSet<_>>());
        files
    }

    pub fn read(&self, path: &str) -> Result<Doc> {
        let rel = self.document(path)?;
        let target = self.existing(&rel)?;
        let bytes = read_capped(&target, rel.as_str())?;
        let text = String::from_utf8(bytes).map_err(|_| {
            Error::new(
                ErrorCode::NotUtf8,
                format!("{} is not valid UTF-8 text.", rel.as_str()),
            )
        })?;
        let revision = revision(text.as_bytes());
        self.lock()
            .revisions
            .insert(rel.as_str().to_owned(), Some(revision.clone()));
        Ok(Doc {
            path: rel.as_str().to_owned(),
            text,
            revision,
        })
    }

    /// Replaces the document atomically and returns its new revision. With `base_revision`, fails
    /// with `conflict` when the file no longer has that content, and `not-found` when it is gone.
    pub fn write(&self, path: &str, text: &str, base_revision: Option<&str>) -> Result<String> {
        let rel = self.document(path)?;
        if text.len() > MAX_DOC_BYTES {
            return Err(Error::new(
                ErrorCode::TooLarge,
                format!("{} would be larger than 64 MB.", rel.as_str()),
            ));
        }
        let target = match self.existing(&rel) {
            Ok(target) => target,
            Err(error) if error.code == ErrorCode::NotFound && base_revision.is_none() => {
                let target = rel.to_path(&self.root);
                self.check_parent(&target, rel.as_str())?;
                target
            }
            Err(error) => return Err(error),
        };
        let new_revision = revision(text.as_bytes());
        let mut state = self.lock();
        atomic::replace(&target, rel.as_str(), text.as_bytes(), || {
            let Some(base) = base_revision else {
                return Ok(());
            };
            let current = fs::read(&target).map_err(|e| Error::io(rel.as_str(), &e))?;
            if revision(&current) == base {
                Ok(())
            } else {
                Err(Error::new(
                    ErrorCode::Conflict,
                    format!("{} changed on disk since it was read.", rel.as_str()),
                ))
            }
        })?;
        state
            .revisions
            .insert(rel.as_str().to_owned(), Some(new_revision.clone()));
        if let Some(files) = state.files.as_mut() {
            files.insert(rel.as_str().to_owned());
        }
        Ok(new_revision)
    }

    /// Creates a document and its parent folders. Fails with `exists`, also when only the case differs
    /// on a case-insensitive file system.
    pub fn create(&self, path: &str, text: &str) -> Result<Doc> {
        self.require_folder()?;
        let rel = self.document(path)?;
        let target = rel.to_path(&self.root);
        self.create_parents(&target, rel.as_str())?;
        let mut state = self.lock();
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map_err(|error| match error.kind() {
                io::ErrorKind::AlreadyExists => Error::new(
                    ErrorCode::Exists,
                    format!("A file named {} already exists.", rel.as_str()),
                ),
                _ => Error::io(rel.as_str(), &error),
            })?;
        fill(file, &target, text.as_bytes()).map_err(|e| Error::io(rel.as_str(), &e))?;
        let doc = Doc {
            path: rel.as_str().to_owned(),
            text: text.to_owned(),
            revision: revision(text.as_bytes()),
        };
        state
            .revisions
            .insert(doc.path.clone(), Some(doc.revision.clone()));
        if let Some(files) = state.files.as_mut() {
            files.insert(doc.path.clone());
        }
        Ok(doc)
    }

    /// Renames a document or a folder. Documents keep a markdown extension. Never overwrites,
    /// but a case-only rename of the same file works on case-insensitive file systems.
    pub fn rename(&self, from: &str, to: &str) -> Result<()> {
        self.require_folder()?;
        let from = RelPath::parse(from)?;
        let to = RelPath::parse(to)?;
        let source = from.to_path(&self.root);
        let destination = to.to_path(&self.root);
        self.check_parent(&source, from.as_str())?;
        let metadata = fs::symlink_metadata(&source).map_err(|e| Error::io(from.as_str(), &e))?;
        if from == to {
            return Ok(());
        }
        if metadata.is_dir() {
            if to.as_str().starts_with(&format!("{}/", from.as_str())) {
                return Err(Error::invalid_path(
                    to.as_str(),
                    "a folder cannot move into itself",
                ));
            }
        } else if !from.is_markdown() {
            return Err(Error::invalid_path(
                from.as_str(),
                "only markdown files can be renamed",
            ));
        } else if !to.is_markdown() {
            return Err(Error::invalid_path(
                to.as_str(),
                "files must keep a .md or .markdown extension",
            ));
        }
        self.create_parents(&destination, to.as_str())?;
        let mut state = self.lock();
        if fs::symlink_metadata(&destination).is_ok() && !is_case_change(&from, &to, &destination) {
            return Err(Error::new(
                ErrorCode::Exists,
                format!("{} already exists.", to.as_str()),
            ));
        }
        fs::rename(&source, &destination).map_err(|e| Error::io(from.as_str(), &e))?;
        state.rename(from.as_str(), to.as_str());
        Ok(())
    }

    /// Deletes a markdown file permanently. Folders and other files are refused.
    pub fn delete(&self, path: &str) -> Result<()> {
        self.require_folder()?;
        let rel = self.document(path)?;
        let target = rel.to_path(&self.root);
        self.check_parent(&target, rel.as_str())?;
        let metadata = fs::symlink_metadata(&target).map_err(|e| Error::io(rel.as_str(), &e))?;
        if metadata.is_dir() {
            return Err(Error::invalid_path(
                rel.as_str(),
                "folders cannot be deleted",
            ));
        }
        let mut state = self.lock();
        fs::remove_file(&target).map_err(|e| Error::io(rel.as_str(), &e))?;
        state.revisions.remove(rel.as_str());
        if let Some(files) = state.files.as_mut() {
            files.remove(rel.as_str());
        }
        Ok(())
    }

    /// Stores an image in `<root>/images/` and returns its `src` as seen from the document `doc`.
    /// The type comes from the bytes, not from `name`.
    pub fn save_image(&self, doc: &str, name: &str, bytes: &[u8]) -> Result<String> {
        let doc = self.document(doc)?;
        let (kind, data) = image::prepare_upload(bytes)?;
        let dir = self.root.join(IMAGES_DIR);
        fs::create_dir_all(&dir).map_err(|e| Error::io(IMAGES_DIR, &e))?;
        self.check_inside(&dir, IMAGES_DIR)?;
        loop {
            let file_name = image::upload_name(name, kind, SystemTime::now());
            let created = OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(dir.join(&file_name));
            let file = match created {
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
                other => other.map_err(|e| Error::io(&file_name, &e))?,
            };
            fill(file, &dir.join(&file_name), &data).map_err(|e| Error::io(&file_name, &e))?;
            return Ok(image::src_from(doc.parent(), &file_name));
        }
    }

    /// The file an image `src` in document `doc` points to. Only image files inside the workspace.
    pub fn resolve_image(&self, doc: &str, src: &str) -> Result<ResolvedImage> {
        let doc = self.document(doc)?;
        let rel = image::path_from_src(doc.parent(), src)
            .ok_or_else(|| Error::invalid_path(src, "not an image inside the workspace"))?;
        let rel = RelPath::parse(&rel)?;
        let kind = ImageType::from_name(rel.name())
            .ok_or_else(|| Error::new(ErrorCode::Unsupported, format!("{src} is not an image.")))?;
        let path = self.existing(&rel)?;
        if !path.is_file() {
            return Err(Error::not_found(rel.as_str()));
        }
        Ok(ResolvedImage { path, kind })
    }

    /// Reports changes made on disk by other programs until the returned [`Watch`] is dropped.
    pub fn watch(&self, on_event: impl Fn(WatchEvent) + Send + 'static) -> Result<Watch> {
        watch::start(
            self.root.clone(),
            self.single,
            Arc::clone(&self.state),
            on_event,
        )
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        state::lock(&self.state)
    }

    /// The document of a single-file workspace, under its current name.
    fn file(&self) -> Option<RelPath> {
        self.lock().file.clone()
    }

    fn require_folder(&self) -> Result<()> {
        if self.single {
            return Err(Error::new(
                ErrorCode::Unsupported,
                "A single-file workspace cannot create, rename or delete files.",
            ));
        }
        Ok(())
    }

    /// A markdown document of this workspace.
    fn document(&self, path: &str) -> Result<RelPath> {
        let rel = RelPath::parse(path)?;
        if !rel.is_markdown() {
            return Err(Error::invalid_path(path, "not a markdown file"));
        }
        match self.file() {
            Some(file) if file != rel => Err(Error::invalid_path(
                path,
                "not the document of this workspace",
            )),
            _ => Ok(rel),
        }
    }

    /// The real location of an existing path, after following symlinks, if it is inside the root.
    fn existing(&self, rel: &RelPath) -> Result<PathBuf> {
        let target =
            fs::canonicalize(rel.to_path(&self.root)).map_err(|e| Error::io(rel.as_str(), &e))?;
        if target.starts_with(&self.root) {
            Ok(target)
        } else {
            Err(Error::invalid_path(
                rel.as_str(),
                "it points outside the workspace",
            ))
        }
    }

    fn check_inside(&self, path: &Path, label: &str) -> Result<()> {
        match fs::canonicalize(path) {
            Ok(real) if real.starts_with(&self.root) => Ok(()),
            Ok(_) => Err(Error::invalid_path(
                label,
                "it points outside the workspace",
            )),
            Err(error) => Err(Error::io(label, &error)),
        }
    }

    /// Fails unless the folder that holds `path` exists and is inside the root.
    fn check_parent(&self, path: &Path, label: &str) -> Result<()> {
        let parent = path.parent().unwrap_or(&self.root);
        self.check_inside(parent, label)
    }

    /// Creates the missing folders above `path`, refusing to create anything outside the root.
    fn create_parents(&self, path: &Path, label: &str) -> Result<()> {
        let parent = path.parent().unwrap_or(&self.root);
        let existing = parent
            .ancestors()
            .find(|dir| dir.exists())
            .unwrap_or(&self.root);
        self.check_inside(existing, label)?;
        fs::create_dir_all(parent).map_err(|e| Error::io(label, &e))?;
        self.check_inside(parent, label)
    }
}

/// Writes a file that was just created, and removes it when that fails (a full disk, say), so
/// no truncated file is left behind.
fn fill(mut file: File, path: &Path, bytes: &[u8]) -> io::Result<()> {
    let written = file.write_all(bytes).and_then(|()| file.sync_all());
    if written.is_err() {
        drop(file);
        let _ = fs::remove_file(path);
    }
    written
}

/// True when `destination` exists only because the file system ignores case and it is `from`.
fn is_case_change(from: &RelPath, to: &RelPath, destination: &Path) -> bool {
    if from.as_str().to_lowercase() != to.as_str().to_lowercase() {
        return false;
    }
    let listed_exactly = destination
        .parent()
        .and_then(|dir| fs::read_dir(dir).ok())
        .is_some_and(|mut entries| {
            entries.any(|entry| entry.is_ok_and(|entry| entry.file_name() == to.name()))
        });
    !listed_exactly
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_file_that_cannot_be_written_is_removed() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("new.md");
        fs::write(&path, "").unwrap();
        let read_only = File::open(&path).unwrap();
        assert!(fill(read_only, &path, b"text").is_err());
        assert!(!path.exists());
    }
}
