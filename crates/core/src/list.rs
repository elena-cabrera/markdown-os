//! Finds the markdown files under a folder with a small pool of threads.

use std::cmp::Ordering;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex};
use std::thread;

use crate::path::{check_name, is_markdown_name};

/// Folders that hold tools' data rather than documents.
const SKIPPED_DIRS: [&str; 8] = [
    ".git",
    ".hg",
    ".svn",
    "node_modules",
    ".venv",
    "venv",
    "__pycache__",
    ".cache",
];

/// Marks a cache folder (https://bford.info/cachedir/).
pub(crate) const CACHEDIR_TAG: &str = "CACHEDIR.TAG";

const MAX_THREADS: usize = 8;

pub(crate) fn is_skipped_dir(name: &str) -> bool {
    SKIPPED_DIRS.contains(&name)
}

/// Markdown files under `root/start` (`start` empty for the whole tree), as sorted relative paths.
///
/// Unreadable folders are skipped. Symlinked folders are not entered; symlinked files are listed
/// when their target is inside `root`.
pub(crate) fn list_markdown(root: &Path, start: &str) -> Vec<String> {
    let first = if start.is_empty() {
        root.to_path_buf()
    } else {
        let mut dir = root.to_path_buf();
        dir.extend(start.split('/'));
        dir
    };
    let queue = Queue {
        state: Mutex::new(QueueState {
            dirs: vec![(first, start.to_owned())],
            busy: 0,
        }),
        changed: Condvar::new(),
    };
    let threads = thread::available_parallelism().map_or(2, |n| n.get().min(MAX_THREADS));
    let mut files: Vec<String> = thread::scope(|scope| {
        let workers: Vec<_> = (0..threads)
            .map(|_| scope.spawn(|| work(root, &queue)))
            .collect();
        workers
            .into_iter()
            .flat_map(|worker| worker.join().unwrap_or_default())
            .collect()
    });
    files.sort_unstable_by(|a, b| tree_order(a, b));
    files
}

struct Queue {
    state: Mutex<QueueState>,
    changed: Condvar,
}

struct QueueState {
    dirs: Vec<(PathBuf, String)>,
    /// Workers reading a folder; they may still add more.
    busy: usize,
}

fn work(root: &Path, queue: &Queue) -> Vec<String> {
    let mut found = Vec::new();
    loop {
        let (dir, rel) = {
            let mut state = queue.state.lock().unwrap_or_else(|e| e.into_inner());
            loop {
                if let Some(next) = state.dirs.pop() {
                    state.busy += 1;
                    break next;
                }
                if state.busy == 0 {
                    return found;
                }
                state = queue.changed.wait(state).unwrap_or_else(|e| e.into_inner());
            }
        };
        let subdirs = read_dir(root, &dir, &rel, &mut found);
        let mut state = queue.state.lock().unwrap_or_else(|e| e.into_inner());
        state.dirs.extend(subdirs);
        state.busy -= 1;
        queue.changed.notify_all();
    }
}

/// Adds the markdown files of `dir` to `found` and returns its subfolders.
fn read_dir(root: &Path, dir: &Path, rel: &str, found: &mut Vec<String>) -> Vec<(PathBuf, String)> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let entries: Vec<fs::DirEntry> = entries.filter_map(|entry| entry.ok()).collect();
    if entries
        .iter()
        .any(|entry| entry.file_name() == CACHEDIR_TAG)
    {
        return Vec::new();
    }
    let mut subdirs = Vec::new();
    for entry in entries {
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if check_name(&name).is_err() {
            continue;
        }
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let child_rel = if rel.is_empty() {
            name.clone()
        } else {
            format!("{rel}/{name}")
        };
        if kind.is_dir() {
            if !is_skipped_dir(&name) {
                subdirs.push((entry.path(), child_rel));
            }
        } else if is_markdown_name(&name)
            && (kind.is_file() || (kind.is_symlink() && is_file_inside(root, &entry.path())))
        {
            found.push(child_rel);
        }
    }
    subdirs
}

fn is_file_inside(root: &Path, path: &Path) -> bool {
    fs::canonicalize(path).is_ok_and(|target| target.starts_with(root) && target.is_file())
}

/// Folders before files at each level, then case-insensitive name, then exact name.
pub(crate) fn tree_order(a: &str, b: &str) -> Ordering {
    let mut left = a.split('/').peekable();
    let mut right = b.split('/').peekable();
    loop {
        match (left.next(), right.next()) {
            (Some(l), Some(r)) => {
                if l == r {
                    continue;
                }
                let l_is_dir = left.peek().is_some();
                let r_is_dir = right.peek().is_some();
                return r_is_dir
                    .cmp(&l_is_dir)
                    .then_with(|| caseless(l).cmp(caseless(r)))
                    .then_with(|| l.cmp(r));
            }
            (l, r) => return l.is_some().cmp(&r.is_some()),
        }
    }
}

fn caseless(name: &str) -> impl Iterator<Item = char> + '_ {
    name.chars().flat_map(char::to_lowercase)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folders_come_before_files_at_every_level() {
        let mut paths = vec!["b.md", "A.md", "z/a.md", "a/z/x.md", "a/b.md", "a.md"];
        paths.sort_by(|a, b| tree_order(a, b));
        assert_eq!(
            paths,
            ["a/z/x.md", "a/b.md", "z/a.md", "A.md", "a.md", "b.md"]
        );
    }
}
