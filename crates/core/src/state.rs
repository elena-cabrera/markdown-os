//! What the workspace knows about the disk. The watcher compares events against it, so changes
//! made through [`crate::Workspace`] are recorded here before anyone can observe them on disk.

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::Read;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use xxhash_rust::xxh3::xxh3_64;

use crate::error::{Error, ErrorCode, Result};
use crate::path::RelPath;

pub const MAX_DOC_BYTES: usize = 64 * 1024 * 1024;

#[derive(Default)]
pub(crate) struct State {
    /// Last revision the app has read or written, per document. `None` once the file is gone.
    pub revisions: HashMap<String, Option<String>>,
    /// Markdown files on disk as of the last listing, kept current by our changes and the watcher.
    pub files: Option<HashSet<String>>,
    /// The document of a single-file workspace.
    pub file: Option<RelPath>,
}

impl State {
    /// Moves what is known about `from`, or everything under it when it is a folder, to `to`.
    pub fn rename(&mut self, from: &str, to: &str) {
        let moved = |path: &String| {
            if path == from {
                Some(to.to_owned())
            } else {
                path.strip_prefix(from)
                    .filter(|rest| rest.starts_with('/'))
                    .map(|rest| format!("{to}{rest}"))
            }
        };
        let revisions: Vec<_> = self
            .revisions
            .keys()
            .filter_map(|path| moved(path).map(|new| (path.clone(), new)))
            .collect();
        for (old, new) in revisions {
            if let Some(revision) = self.revisions.remove(&old) {
                self.revisions.insert(new, revision);
            }
        }
        if let Some(files) = self.files.as_mut() {
            let renamed: Vec<_> = files
                .iter()
                .filter_map(|path| moved(path).map(|new| (path.clone(), new)))
                .collect();
            for (old, new) in renamed {
                files.remove(&old);
                files.insert(new);
            }
        }
        if self.file.as_ref().is_some_and(|file| file.as_str() == from)
            && let Ok(file) = RelPath::parse(to)
        {
            self.file = Some(file);
        }
    }
}

pub(crate) fn lock(state: &Mutex<State>) -> MutexGuard<'_, State> {
    state
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// A short, fast fingerprint of file content (xxh3, 64 bits, hex).
pub fn revision(bytes: &[u8]) -> String {
    format!("{:016x}", xxh3_64(bytes))
}

/// Reads a document, refusing files above [`MAX_DOC_BYTES`]. `label` names it in errors.
pub(crate) fn read_capped(path: &Path, label: &str) -> Result<Vec<u8>> {
    let too_large = || {
        Error::new(
            ErrorCode::TooLarge,
            format!("{label} is larger than 64 MB."),
        )
    };
    let file = File::open(path).map_err(|e| Error::io(label, &e))?;
    let size = file.metadata().map_err(|e| Error::io(label, &e))?.len();
    if size > MAX_DOC_BYTES as u64 {
        return Err(too_large());
    }
    let mut bytes = Vec::with_capacity(size as usize);
    file.take(MAX_DOC_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| Error::io(label, &e))?;
    if bytes.len() > MAX_DOC_BYTES {
        return Err(too_large());
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rename_moves_a_folder_and_nothing_beside_it() {
        let mut state = State {
            files: Some(HashSet::from([
                "a/x.md".into(),
                "ab/y.md".into(),
                "a.md".into(),
            ])),
            ..State::default()
        };
        state.revisions.insert("a/x.md".into(), Some("1".into()));
        state.rename("a", "b");
        assert_eq!(state.revisions.get("b/x.md"), Some(&Some("1".into())));
        assert_eq!(
            state.files,
            Some(HashSet::from([
                "b/x.md".into(),
                "ab/y.md".into(),
                "a.md".into()
            ]))
        );
    }
}
