//! Replacing a file so that readers see either the old or the new content, never a mix.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use crate::error::{Error, ErrorCode, Result};

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Writes `bytes` to a temporary file next to `target`, with `target`'s permissions, syncs it,
/// runs `check`, and renames it over `target`. Nothing changes when `check` fails.
/// `label` names the file in error messages.
pub(crate) fn replace(
    target: &Path,
    label: &str,
    bytes: &[u8],
    check: impl FnOnce() -> Result<()>,
) -> Result<()> {
    let io_error = |error: io::Error| Error::io(label, &error);
    check_writable(target, label)?;
    let (temp, mut file) = create_temp(target).map_err(io_error)?;
    let result = (|| {
        file.write_all(bytes).map_err(io_error)?;
        if let Ok(metadata) = fs::metadata(target) {
            file.set_permissions(metadata.permissions())
                .map_err(io_error)?;
        }
        file.sync_all().map_err(io_error)?;
        drop(file);
        check()?;
        rename(&temp, target).map_err(io_error)?;
        sync_parent(target);
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

/// On Unix a rename replaces even a file that we may not write to, so ask the file first.
#[cfg(not(windows))]
fn check_writable(target: &Path, label: &str) -> Result<()> {
    match OpenOptions::new().write(true).open(target) {
        Ok(_) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::PermissionDenied => Err(read_only(label)),
        Err(error) => Err(Error::io(label, &error)),
    }
}

/// Windows refuses to rename over a read-only file anyway; this only gives a clear message.
/// Opening the file instead could fail while an indexer briefly holds it.
#[cfg(windows)]
fn check_writable(target: &Path, label: &str) -> Result<()> {
    match fs::metadata(target) {
        Ok(metadata) if metadata.permissions().readonly() => Err(read_only(label)),
        _ => Ok(()),
    }
}

fn read_only(label: &str) -> Error {
    Error::new(ErrorCode::Io, format!("{label} is read-only."))
}

fn create_temp(target: &Path) -> io::Result<(PathBuf, File)> {
    let name = target
        .file_name()
        .map_or_else(Default::default, |name| name.to_string_lossy());
    loop {
        let suffix = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
        let temp = target.with_file_name(format!(".{name}.{}-{suffix}.tmp", std::process::id()));
        match OpenOptions::new().write(true).create_new(true).open(&temp) {
            Ok(file) => return Ok((temp, file)),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
}

/// Antivirus and indexers on Windows briefly hold files open, which makes a rename fail.
#[cfg(windows)]
fn rename(from: &Path, to: &Path) -> io::Result<()> {
    let mut attempts = 0;
    loop {
        match fs::rename(from, to) {
            Err(error) if error.kind() == io::ErrorKind::PermissionDenied && attempts < 10 => {
                attempts += 1;
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            result => return result,
        }
    }
}

#[cfg(not(windows))]
fn rename(from: &Path, to: &Path) -> io::Result<()> {
    fs::rename(from, to)
}

/// Makes the rename itself durable. Windows has no directory handles to sync.
fn sync_parent(target: &Path) {
    #[cfg(unix)]
    if let Some(dir) = target.parent() {
        let _ = File::open(dir).and_then(|dir| dir.sync_all());
    }
    #[cfg(not(unix))]
    let _ = target;
}
