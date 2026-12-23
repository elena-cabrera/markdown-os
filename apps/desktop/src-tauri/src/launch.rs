//! What the app is asked to open: command-line arguments, a second launch, or Finder.

use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::thread::{self, JoinHandle};

use markdown_os_core::Result;
use tauri::{AppHandle, Manager};

use crate::events::{Events, ShellEvent};
use crate::session::{self, Opened};
use crate::shell::Shell;
use crate::update;
use crate::window;

/// Opens the launch workspace on its own thread, so the disk work overlaps with the start of
/// Tauri and the webview.
pub struct Prewarm(JoinHandle<Result<Opened>>);

impl Prewarm {
    pub fn from_args(
        args: impl IntoIterator<Item = OsString>,
        events: &Arc<Events>,
    ) -> Option<Self> {
        let cwd = std::env::current_dir().unwrap_or_default();
        let path = target_from_args(args, &cwd)?;
        Some(Self::open(path, Arc::clone(events)))
    }

    pub fn open(path: PathBuf, events: Arc<Events>) -> Self {
        Self(thread::spawn(move || session::open(&path, &events, true)))
    }

    pub fn finish(self) -> Result<Opened> {
        self.0.join().unwrap_or_else(|_| {
            Err(markdown_os_core::Error::new(
                markdown_os_core::ErrorCode::Io,
                "Opening the launch file failed.",
            ))
        })
    }
}

/// The first argument that names a markdown file or a folder. Flags such as macOS's `-psn_…`
/// are skipped.
pub fn target_from_args(args: impl IntoIterator<Item = OsString>, cwd: &Path) -> Option<PathBuf> {
    args.into_iter()
        .filter(|arg| !arg.to_string_lossy().starts_with('-'))
        .map(|arg| cwd.join(arg))
        .find(|path| is_openable(path))
}

/// Judged by the file's real name, as `Workspace::open` does: a Windows short name
/// (`NOTES~1.MAR` for `notes.markdown`) or a symlink has another extension.
fn is_openable(path: &Path) -> bool {
    match fs::metadata(path) {
        Ok(metadata) if metadata.is_dir() => true,
        Ok(metadata) if metadata.is_file() => {
            fs::canonicalize(path).is_ok_and(|real| is_markdown(&real))
        }
        _ => false,
    }
}

fn is_markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
}

/// A later launch handed its arguments (without the program name) to this instance.
pub fn second_instance(app: &AppHandle, args: Vec<OsString>, cwd: &Path) {
    if let Some(path) = target_from_args(args, cwd) {
        open_later(app, &path);
    }
    window::reveal(app);
}

/// macOS hands over Finder opens, `open file.md` and Dock drops as URLs, before or after the
/// app has started.
#[cfg(target_os = "macos")]
pub fn opened(app: &AppHandle, urls: &[url::Url]) {
    let Some(path) = urls
        .iter()
        .filter_map(|url| url.to_file_path().ok())
        .find(|path| is_openable(path))
    else {
        return;
    };
    if app.state::<Shell>().launch_with(&path) {
        return;
    }
    open_later(app, &path);
    window::reveal(app);
}

/// The page saves what it has, then opens `path`. While an update installs, the new version
/// opens it instead.
fn open_later(app: &AppHandle, path: &Path) {
    if update::hold_open(app, path) {
        return;
    }
    let path = path.to_string_lossy().into_owned();
    app.state::<Shell>()
        .events()
        .send(&ShellEvent::OpenPath { path });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<OsString> {
        list.iter().map(OsString::from).collect()
    }

    #[test]
    fn the_first_markdown_file_or_folder_is_the_target() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("notes.txt"), "").unwrap();
        fs::write(dir.path().join("a.MD"), "").unwrap();
        fs::write(dir.path().join("b.markdown"), "").unwrap();
        fs::create_dir(dir.path().join("folder")).unwrap();

        let found = |list: &[&str]| target_from_args(args(list), dir.path());
        assert_eq!(found(&["notes.txt", "a.MD"]), Some(dir.path().join("a.MD")));
        assert_eq!(
            found(&["missing.md", "b.markdown"]),
            Some(dir.path().join("b.markdown"))
        );
        assert_eq!(found(&["folder", "a.MD"]), Some(dir.path().join("folder")));
        assert_eq!(found(&["-psn_0_123", "--flag", "notes.txt"]), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_file_is_judged_by_its_real_name() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("notes.txt"), "").unwrap();
        fs::write(dir.path().join("real.markdown"), "").unwrap();
        std::os::unix::fs::symlink("notes.txt", dir.path().join("link.md")).unwrap();
        std::os::unix::fs::symlink("real.markdown", dir.path().join("short.mar")).unwrap();
        let found = |name: &str| target_from_args(args(&[name]), dir.path());
        assert_eq!(found("link.md"), None);
        assert_eq!(found("short.mar"), Some(dir.path().join("short.mar")));
    }

    #[test]
    fn absolute_paths_ignore_the_working_directory() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("doc.md");
        fs::write(&file, "").unwrap();
        let elsewhere = tempfile::tempdir().unwrap();
        assert_eq!(
            target_from_args(args(&[file.to_str().unwrap()]), elsewhere.path()),
            Some(file)
        );
    }
}
