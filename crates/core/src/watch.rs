//! Turns file-system notifications into [`WatchEvent`]s.
//!
//! Notifications are debounced together with a trailing edge. When they settle, the disk is
//! compared with [`State`]: a document is reported as changed only when its content hash differs
//! from the last revision the workspace read or wrote, so our own writes are never reported and
//! atomic replaces by other programs (rename over the file) look like plain edits. A document
//! renamed by another program to a name that differs only in case is reported as renamed: on a
//! case-insensitive file system the old name still opens it, so nothing else would notice.

use std::collections::{HashMap, HashSet};
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use notify::event::{EventKind, ModifyKind};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};

use crate::api::WatchEvent;
use crate::error::{Error, ErrorCode, Result};
use crate::list::{CACHEDIR_TAG, is_skipped_dir, list_markdown};
use crate::path::{check_name, is_markdown_name};
use crate::state::{self, State, read_capped, revision};

/// Quiet time after the last notification before the batch is looked at.
const DEBOUNCE: Duration = Duration::from_millis(100);
/// A disk that never goes quiet is still looked at this often.
const MAX_DELAY: Duration = Duration::from_millis(500);

/// Stops watching when dropped.
pub struct Watch {
    watcher: Option<RecommendedWatcher>,
    thread: Option<JoinHandle<()>>,
}

impl Drop for Watch {
    fn drop(&mut self) {
        // Dropping the watcher closes the channel, which ends the thread.
        self.watcher.take();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

type Notification = notify::Result<notify::Event>;

pub(crate) fn start(
    root: PathBuf,
    single: bool,
    state: Arc<Mutex<State>>,
    on_event: impl Fn(WatchEvent) + Send + 'static,
) -> Result<Watch> {
    let (sender, receiver) = mpsc::channel::<Notification>();
    let cannot_watch =
        |e: notify::Error| Error::new(ErrorCode::Io, format!("Cannot watch for changes: {e}"));
    let mut watcher = notify::recommended_watcher(sender).map_err(cannot_watch)?;
    let mode = if single {
        RecursiveMode::NonRecursive
    } else {
        RecursiveMode::Recursive
    };
    watcher.watch(&root, mode).map_err(cannot_watch)?;
    let scope = Scope {
        root,
        single,
        state,
    };
    let thread = thread::Builder::new()
        .name("markdown-os-watch".into())
        .spawn(move || run(&scope, &receiver, &on_event))
        .map_err(|e| Error::new(ErrorCode::Io, format!("Cannot watch for changes: {e}")))?;
    Ok(Watch {
        watcher: Some(watcher),
        thread: Some(thread),
    })
}

/// Notifications that have not been looked at yet. They are settled together, once the disk has
/// been quiet for [`DEBOUNCE`], so a burst (a `git checkout`, a folder copy) becomes one batch.
#[derive(Default)]
struct Batch {
    /// Each path, and whether something may have been created, removed or renamed there.
    paths: HashMap<PathBuf, bool>,
    first: Option<Instant>,
    last: Option<Instant>,
}

impl Batch {
    fn due(&self) -> Option<Instant> {
        Some((self.last? + DEBOUNCE).min(self.first? + MAX_DELAY))
    }

    fn add(&mut self, root: &Path, event: notify::Event) {
        if matches!(event.kind, EventKind::Access(_)) {
            return;
        }
        let rescan = event.need_rescan();
        let structural = rescan
            || !matches!(
                event.kind,
                EventKind::Modify(ModifyKind::Data(_) | ModifyKind::Metadata(_))
            );
        let now = Instant::now();
        self.first.get_or_insert(now);
        self.last = Some(now);
        let mut paths = event.paths;
        if rescan {
            paths.push(root.to_path_buf());
        }
        for path in paths {
            *self.paths.entry(path).or_default() |= structural;
        }
    }

    fn take(&mut self) -> Vec<(PathBuf, bool)> {
        let mut paths: Vec<_> = std::mem::take(self).paths.into_iter().collect();
        paths.sort();
        paths
    }
}

fn run(scope: &Scope, receiver: &Receiver<Notification>, on_event: &dyn Fn(WatchEvent)) {
    scope.seed();
    let mut batch = Batch::default();
    loop {
        let received = match batch.due() {
            Some(due) => receiver.recv_timeout(due.saturating_duration_since(Instant::now())),
            None => receiver.recv().map_err(|_| RecvTimeoutError::Disconnected),
        };
        match received {
            Ok(Ok(event)) => batch.add(&scope.root, event),
            Ok(Err(_)) | Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
        if batch.due().is_some_and(|due| due <= Instant::now()) {
            for event in scope.reconcile(batch.take()) {
                on_event(event);
            }
        }
    }
}

struct Scope {
    root: PathBuf,
    /// A single-file workspace: only its document (`State::file`) is looked at.
    single: bool,
    state: Arc<Mutex<State>>,
}

impl Scope {
    /// Lists the files once, unless the workspace already did, so later events can be compared.
    fn seed(&self) {
        let file = {
            let state = state::lock(&self.state);
            if state.files.is_some() {
                return;
            }
            state.file.as_ref().map(|file| file.as_str().to_owned())
        };
        let files: HashSet<String> = match file {
            Some(file) => HashSet::from([file]),
            None => list_markdown(&self.root, "").into_iter().collect(),
        };
        state::lock(&self.state).files.get_or_insert(files);
    }

    fn reconcile(&self, paths: Vec<(PathBuf, bool)>) -> Vec<WatchEvent> {
        let mut state = state::lock(&self.state);
        let mut changes = Changes::default();
        let mut names = Names::default();
        for (path, structural) in paths {
            let Some(rel) = self.relative(&path) else {
                continue;
            };
            if is_markdown_name(&rel) {
                if self.concerns(&state, &rel) {
                    let names = structural.then_some(&mut names);
                    self.check_doc(&mut state, &rel, names, &mut changes);
                }
            } else if structural && !self.single {
                self.check_folder(&mut state, &rel, &mut names, &mut changes);
            }
        }
        self.pair_case_renames(&mut state, &mut changes);
        changes.into_events()
    }

    /// A single-file workspace looks at its document, under any case of its name.
    fn concerns(&self, state: &State, rel: &str) -> bool {
        !self.single
            || state
                .file
                .as_ref()
                .is_some_and(|file| same_ignoring_case(file.as_str(), rel))
    }

    /// Compares one document with what the workspace knows about it. With `names`, after a
    /// rename, a name that now differs in case from the one on disk counts as gone.
    fn check_doc(
        &self,
        state: &mut State,
        rel: &str,
        names: Option<&mut Names>,
        changes: &mut Changes,
    ) {
        let path = self.absolute(rel);
        let renamed_case = names.is_some_and(|names| names.differs_in_case(&path));
        if !renamed_case && path.is_file() && self.is_listed(rel, &path) {
            if let Some(files) = state.files.as_mut()
                && files.insert(rel.to_owned())
            {
                changes.files = true;
                changes.added.push(rel.to_owned());
            }
            if let Some(known) = state.revisions.get_mut(rel) {
                let current = read_capped(&path, rel).ok().map(|bytes| revision(&bytes));
                if current != *known {
                    *known = current;
                    changes
                        .docs
                        .push(WatchEvent::DocChanged { path: rel.into() });
                }
            }
        } else {
            if let Some(files) = state.files.as_mut() {
                changes.files |= files.remove(rel);
            }
            if let Some(known) = state.revisions.get_mut(rel)
                && let Some(previous) = known.take()
            {
                changes.removed.push((changes.docs.len(), previous));
                changes
                    .docs
                    .push(WatchEvent::DocRemoved { path: rel.into() });
            }
        }
    }

    /// A removed document whose name appeared in another case in the same batch was renamed.
    fn pair_case_renames(&self, state: &mut State, changes: &mut Changes) {
        for (index, previous) in std::mem::take(&mut changes.removed) {
            let WatchEvent::DocRemoved { path: from } = &changes.docs[index] else {
                continue;
            };
            let Some(found) = changes
                .added
                .iter()
                .position(|to| same_ignoring_case(from, to))
            else {
                continue;
            };
            let to = changes.added.swap_remove(found);
            let from = from.clone();
            state.rename(&from, &to);
            let current = read_capped(&self.absolute(&to), &to)
                .ok()
                .map(|bytes| revision(&bytes));
            if current.as_ref() != Some(&previous) {
                changes
                    .docs
                    .push(WatchEvent::DocChanged { path: to.clone() });
            }
            state.revisions.insert(to.clone(), current);
            changes.docs[index] = WatchEvent::DocRenamed { from, to };
        }
    }

    /// A folder appeared, disappeared or moved: compare the documents under it.
    fn check_folder(&self, state: &mut State, rel: &str, names: &mut Names, changes: &mut Changes) {
        let Some(files) = state.files.as_ref() else {
            return;
        };
        let prefix = if rel.is_empty() {
            String::new()
        } else {
            format!("{rel}/")
        };
        let path = self.absolute(rel);
        let is_real_dir = fs::symlink_metadata(&path).is_ok_and(|m| m.is_dir());
        let on_disk: HashSet<String> = if is_real_dir && self.is_listed(rel, &path) {
            list_markdown(&self.root, rel).into_iter().collect()
        } else {
            HashSet::new()
        };
        let gone: Vec<String> = files
            .iter()
            .filter(|file| file.starts_with(&prefix) && !on_disk.contains(*file))
            .cloned()
            .collect();
        let added: Vec<String> = on_disk
            .into_iter()
            .filter(|file| !files.contains(file))
            .collect();
        for rel in gone.iter().chain(&added) {
            self.check_doc(state, rel, Some(&mut *names), changes);
        }
    }

    /// The workspace-relative path of `path`, if it is one the listing would show.
    fn relative(&self, path: &Path) -> Option<String> {
        let rest = path.strip_prefix(&self.root).ok()?;
        let mut parts = Vec::new();
        for part in rest.components() {
            let name = part.as_os_str().to_str()?;
            if check_name(name).is_err() || is_skipped_dir(name) {
                return None;
            }
            parts.push(name);
        }
        Some(parts.join("/"))
    }

    fn absolute(&self, rel: &str) -> PathBuf {
        let mut path = self.root.clone();
        if !rel.is_empty() {
            path.extend(rel.split('/'));
        }
        path
    }

    /// False for paths the listing hides: inside a cache folder, or symlinked out of the root.
    fn is_listed(&self, rel: &str, path: &Path) -> bool {
        let mut dir = self.root.clone();
        let folders = rel.split('/').filter(|part| !part.is_empty());
        for part in std::iter::once("").chain(folders) {
            if !part.is_empty() {
                dir.push(part);
            }
            if dir.join(CACHEDIR_TAG).exists() {
                return false;
            }
        }
        fs::canonicalize(path).is_ok_and(|real| real.starts_with(&self.root))
    }
}

#[derive(Default)]
struct Changes {
    docs: Vec<WatchEvent>,
    files: bool,
    /// Index in `docs` of each `DocRemoved`, with the revision the document had.
    removed: Vec<(usize, String)>,
    /// Files that were not listed before.
    added: Vec<String>,
}

/// The entries of the folders looked at in one batch, each folder read once.
#[derive(Default)]
struct Names(HashMap<PathBuf, HashSet<OsString>>);

impl Names {
    /// True when the folder of `path` has no entry with its exact name, only one that differs in
    /// case: the file system ignores case, and the file was renamed.
    fn differs_in_case(&mut self, path: &Path) -> bool {
        let (Some(dir), Some(name)) = (path.parent(), path.file_name()) else {
            return false;
        };
        let entries = self.0.entry(dir.to_path_buf()).or_insert_with(|| {
            fs::read_dir(dir)
                .map(|entries| entries.flatten().map(|entry| entry.file_name()).collect())
                .unwrap_or_default()
        });
        if entries.contains(name) {
            return false;
        }
        let name = name.to_string_lossy();
        entries
            .iter()
            .any(|entry| same_ignoring_case(&entry.to_string_lossy(), &name))
    }
}

fn same_ignoring_case(a: &str, b: &str) -> bool {
    a.to_lowercase() == b.to_lowercase()
}

impl Changes {
    fn into_events(mut self) -> Vec<WatchEvent> {
        if self.files {
            self.docs.push(WatchEvent::FilesChanged);
        }
        self.docs
    }
}
