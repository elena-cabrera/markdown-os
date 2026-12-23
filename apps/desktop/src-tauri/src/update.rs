//! Updates from GitHub releases, with the official Tauri updater (`plugins.updater` in
//! tauri.conf.json). The page has no updater permission; it calls the commands behind these:
//! - [`download`] reads the release manifest and keeps the verified package in memory;
//! - [`install`] puts the new version in place and starts it with [`UPDATED`]. The new process
//!   opens what [`Reopen`] in the app's cache folder says, not what its arguments say: on Windows
//!   the installer hands it the old launch arguments too.

use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::async_runtime::Mutex;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::events::{ShellEvent, lock};
use crate::shell::Shell;

/// The argument a restart after an update starts the app with.
pub const UPDATED: &str = "--updated";
/// What the Windows installer gets after the app's own launch arguments, and passes on to the
/// new version.
const INSTALLER_ARGS: [&str; 1] = [UPDATED];
const REOPEN_FILE: &str = "reopen.json";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(30);
/// A download that receives nothing for this long has stalled. A slow one that still receives
/// is never cut.
const STALL_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Default)]
pub struct Updates {
    /// Held for the whole download, so a second request waits for the first and can reuse it.
    downloaded: Mutex<Option<Downloaded>>,
    /// While installing: what the new version opens. A file the system asks to open meanwhile
    /// replaces it.
    installing: std::sync::Mutex<Option<Installing>>,
}

struct Downloaded {
    update: Update,
    bytes: Vec<u8>,
}

struct Installing {
    file: Option<PathBuf>,
    opened: Option<PathBuf>,
}

/// What the new version opens after the restart.
#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Reopen {
    /// The file or folder; none when nothing was open.
    pub location: Option<PathBuf>,
    #[serde(flatten)]
    pub tabs: Tabs,
}

/// A folder's tabs, in order, and the active one.
#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tabs {
    pub tabs: Vec<String>,
    pub active: Option<String>,
}

/// The page's state when it asks to install.
#[derive(Deserialize)]
pub struct InstallRequest {
    /// A file or folder the system asked to open while the page was saving.
    open: Option<PathBuf>,
    #[serde(flatten)]
    tabs: Tabs,
}

/// The folder of the app's own files, beside `instance.lock` (macOS) and WebView2's data
/// (Windows).
pub fn cache_dir(identifier: &str) -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    let base = std::env::var_os("HOME").map(|home| Path::new(&home).join("Library/Caches"));
    #[cfg(windows)]
    let base = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    #[cfg(not(any(target_os = "macos", windows)))]
    let base: Option<PathBuf> = None;
    base.map(|base| base.join(identifier))
}

/// For a launch with [`UPDATED`]: what the previous version had open, read once. None for any
/// other launch.
pub fn reopened(identifier: &str, args: &[OsString]) -> Option<Reopen> {
    args.iter().any(|arg| arg == UPDATED).then(|| {
        cache_dir(identifier)
            .map(|dir| take_reopen(&dir.join(REOPEN_FILE)))
            .unwrap_or_default()
    })
}

fn take_reopen(file: &Path) -> Reopen {
    let reopen = fs::read(file)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok());
    let _ = fs::remove_file(file);
    reopen.unwrap_or_default()
}

/// Whether this copy can replace itself. On macOS it cannot when it runs outside an app bundle,
/// from a disk image, or from where App Translocation put a downloaded app that was never moved.
pub fn can_install() -> bool {
    #[cfg(target_os = "macos")]
    {
        std::env::current_exe().is_ok_and(|exe| {
            bundle_of(&exe).is_some_and(|bundle| !is_translocated(bundle) && !read_only(bundle))
        })
    }
    #[cfg(not(target_os = "macos"))]
    true
}

/// The `.app` that holds `exe` in `Contents/MacOS`.
#[cfg(any(target_os = "macos", test))]
fn bundle_of(exe: &Path) -> Option<&Path> {
    let macos = exe.parent()?;
    let contents = macos.parent()?;
    let bundle = contents.parent()?;
    (macos.file_name()? == "MacOS"
        && contents.file_name()? == "Contents"
        && bundle.extension()? == "app")
        .then_some(bundle)
}

#[cfg(any(target_os = "macos", test))]
fn is_translocated(path: &Path) -> bool {
    path.components()
        .any(|part| part.as_os_str() == "AppTranslocation")
}

/// On a read-only volume: a disk image, or a translocated app.
#[cfg(target_os = "macos")]
fn read_only(path: &Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    let Ok(path) = std::ffi::CString::new(path.as_os_str().as_bytes()) else {
        return true;
    };
    let mut stats = std::mem::MaybeUninit::<libc::statfs>::uninit();
    // SAFETY: `path` is NUL-terminated and `stats` is written by `statfs` before it is read.
    if unsafe { libc::statfs(path.as_ptr(), stats.as_mut_ptr()) } != 0 {
        return true;
    }
    // SAFETY: `statfs` succeeded, so it filled `stats`.
    let flags = unsafe { stats.assume_init() }.f_flags;
    flags & libc::MNT_RDONLY as u32 != 0
}

/// Downloads the newest version and checks its signature. `progress` gets the percentage done,
/// or null when the size is unknown, each time it changes. A finished download is kept: a
/// later call downloads again only when another version has come out since.
pub async fn download(app: &AppHandle, progress: Channel<Option<u8>>) -> Result<(), String> {
    let updates = app.state::<Updates>();
    let mut downloaded = updates.downloaded.lock().await;
    let updater = app
        .updater_builder()
        .installer_args(INSTALLER_ARGS)
        .configure_client(|client| {
            client
                .connect_timeout(CONNECT_TIMEOUT)
                .read_timeout(STALL_TIMEOUT)
        })
        .build()
        .map_err(|error| error.to_string())?;
    let found = updater.check().await;
    if let Some(kept) = downloaded.as_ref()
        && !matches!(&found, Ok(Some(newest)) if newest.version != kept.update.version)
    {
        return Ok(());
    }
    let update = found
        .map_err(|error| error.to_string())?
        .ok_or("The release manifest offers no newer version.")?;
    let mut received = 0;
    let mut sent = None;
    let bytes = update
        .download(
            |chunk, total| {
                received += chunk as u64;
                let done = percent(received, total);
                if sent != Some(done) {
                    sent = Some(done);
                    let _ = progress.send(done);
                }
            },
            || {},
        )
        .await
        .map_err(|error| error.to_string())?;
    *downloaded = Some(Downloaded { update, bytes });
    Ok(())
}

fn percent(received: u64, total: Option<u64>) -> Option<u8> {
    let total = total.filter(|total| *total > 0)?;
    Some((received.saturating_mul(100) / total).min(100) as u8)
}

/// Installs the downloaded version and restarts into it. On Windows the installer ends this
/// process and starts the new one. Returns an error, with the app as it was, when nothing was
/// installed.
pub async fn install(app: AppHandle, request: InstallRequest) -> Result<(), String> {
    let updates = app.state::<Updates>();
    let Some(Downloaded { update, bytes }) = updates.downloaded.lock().await.take() else {
        return Err("No update was downloaded.".to_owned());
    };
    let shell = app.state::<Shell>();
    if !shell.closing.begin_update() {
        *updates.downloaded.lock().await = Some(Downloaded { update, bytes });
        return Err("The app is quitting.".to_owned());
    }
    let reopen = match request.open {
        Some(path) => Reopen {
            location: Some(path),
            tabs: Tabs::default(),
        },
        None => Reopen {
            location: shell.location(),
            tabs: request.tabs,
        },
    };
    let file = cache_dir(&app.config().identifier).map(|dir| dir.join(REOPEN_FILE));
    write_reopen(file.as_deref(), &reopen);
    *lock(&updates.installing) = Some(Installing { file, opened: None });

    let (update, bytes, installed) = tauri::async_runtime::spawn_blocking(move || {
        let installed = update.install(&bytes);
        (update, bytes, installed)
    })
    .await
    .map_err(|error| error.to_string())?;

    let Installing { file, opened } = lock(&updates.installing).take().unwrap_or(Installing {
        file: None,
        opened: None,
    });
    match installed {
        Ok(()) => {
            #[cfg(target_os = "macos")]
            if let Err(error) = macos::relaunch_when_gone() {
                eprintln!("markdown-os: the new version could not be started: {error}");
            }
            shell.closing.end_update(&app, true);
            Ok(())
        }
        Err(error) => {
            if let Some(file) = file {
                let _ = fs::remove_file(file);
            }
            *updates.downloaded.lock().await = Some(Downloaded { update, bytes });
            // Windows hides the window just before it would start the installer.
            crate::window::reveal(&app);
            shell.closing.end_update(&app, false);
            if let Some(path) = opened {
                let path = path.to_string_lossy().into_owned();
                shell.events().send(&ShellEvent::OpenPath { path });
            }
            Err(error.to_string())
        }
    }
}

/// While an update installs, a file or folder the system asks to open becomes what the new
/// version opens. False when no update is installing.
pub fn hold_open(app: &AppHandle, path: &Path) -> bool {
    let updates = app.state::<Updates>();
    let mut installing = lock(&updates.installing);
    let Some(installing) = installing.as_mut() else {
        return false;
    };
    installing.opened = Some(path.to_path_buf());
    let reopen = Reopen {
        location: Some(path.to_path_buf()),
        tabs: Tabs::default(),
    };
    write_reopen(installing.file.as_deref(), &reopen);
    true
}

/// Without it the new version starts with nothing open, which loses no work.
fn write_reopen(file: Option<&Path>, reopen: &Reopen) {
    let written = file.ok_or("no cache folder".to_owned()).and_then(|file| {
        if let Some(dir) = file.parent() {
            fs::create_dir_all(dir).map_err(|error| error.to_string())?;
        }
        let json = serde_json::to_vec(reopen).map_err(|error| error.to_string())?;
        fs::write(file, json).map_err(|error| error.to_string())
    });
    if let Err(error) = written {
        eprintln!("markdown-os: what is open will not reopen after the update: {error}");
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use std::os::unix::process::CommandExt;
    use std::process::{Command, Stdio};

    use super::{UPDATED, bundle_of};

    /// Waits up to 30 s for the app ($1) to end, then opens the bundle ($2) with $3. Started
    /// while this process is alive, the new one would hand over to it and exit; an app still
    /// running after that keeps the user's work, and nothing is started.
    pub(super) const RELAUNCH: &str = r#"i=0; while /bin/kill -0 "$1" 2>/dev/null; do [ "$i" -ge 300 ] && exit 1; i=$((i + 1)); /bin/sleep 0.1; done; exec /usr/bin/open -n "$2" --args "$3""#;

    pub fn relaunch_when_gone() -> std::io::Result<()> {
        let exe = std::env::current_exe()?;
        let bundle = bundle_of(&exe).ok_or(std::io::ErrorKind::NotFound)?;
        Command::new("/bin/sh")
            .args(["-c", RELAUNCH, "markdown-os-relaunch"])
            .arg(std::process::id().to_string())
            .arg(bundle)
            .arg(UPDATED)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .process_group(0)
            .spawn()
            .map(drop)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_bundle_is_the_app_around_contents_macos() {
        let exe = Path::new("/Applications/Markdown-OS.app/Contents/MacOS/Markdown-OS");
        assert_eq!(
            bundle_of(exe),
            Some(Path::new("/Applications/Markdown-OS.app"))
        );
        // `cargo run`, or a copy of the binary on its own.
        assert_eq!(bundle_of(Path::new("/repo/target/debug/Markdown-OS")), None);
        assert_eq!(
            bundle_of(Path::new("/tmp/Contents/MacOS/Markdown-OS")),
            None
        );
        assert_eq!(bundle_of(Path::new("Markdown-OS")), None);
    }

    #[test]
    fn a_translocated_app_is_recognised() {
        let translocated =
            Path::new("/private/var/folders/xy/abc/T/AppTranslocation/0A1B-2C3D/d/Markdown-OS.app");
        assert!(is_translocated(translocated));
        assert!(!is_translocated(Path::new("/Applications/Markdown-OS.app")));
        assert!(!is_translocated(Path::new(
            "/Users/me/AppTranslocations/Markdown-OS.app"
        )));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn read_only_volumes_are_recognised() {
        // The system volume is sealed and mounted read-only.
        assert!(read_only(Path::new("/System")));
        let dir = tempfile::tempdir().unwrap();
        assert!(!read_only(dir.path()));
        assert!(read_only(Path::new("/no/such/path")));
    }

    #[test]
    fn percentages_change_only_with_the_size_known() {
        assert_eq!(percent(0, Some(200)), Some(0));
        assert_eq!(percent(199, Some(200)), Some(99));
        assert_eq!(percent(200, Some(200)), Some(100));
        assert_eq!(percent(300, Some(200)), Some(100));
        assert_eq!(percent(10, None), None);
        assert_eq!(percent(10, Some(0)), None);
    }

    fn args(list: &[&str]) -> Vec<OsString> {
        list.iter().map(OsString::from).collect()
    }

    #[test]
    fn a_restart_after_an_update_reopens_what_was_open_once() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("id").join(REOPEN_FILE);
        let reopen = Reopen {
            location: Some(PathBuf::from("/notes/-it's \"a\" café & 100% done")),
            tabs: Tabs {
                tabs: vec!["a b.md".into(), "sub/ü.md".into()],
                active: Some("sub/ü.md".into()),
            },
        };
        write_reopen(Some(&file), &reopen);
        assert_eq!(take_reopen(&file), reopen);
        // Read once: a later restart opens nothing.
        assert_eq!(take_reopen(&file), Reopen::default());
        assert_eq!(
            reopened("com.markdownos.desktop.test", &args(&["a.md"])),
            None
        );
    }

    /// On Windows the updater starts the installer with `/P /UPDATE /R /ARGS`, the app's own
    /// launch arguments quoted as `escape` does, then [`INSTALLER_ARGS`]. NSIS reads what follows
    /// `/ARGS` with `GetOptions` and starts the new version with it as its command line. The
    /// flag must come through whatever those arguments hold.
    #[test]
    fn the_flag_comes_through_the_windows_installer() {
        let originals: &[&[&str]] = &[
            &[],
            &[r"C:\Users\me\notes.md"],
            &[r"C:\Users\me\my notes\a b.md"],
            &[r"C:\Users\Ana Pérez\Documents\todo.md"],
            &[r"C:\Users\me\it's\café & 100% -x.md"],
            &[r"C:\Users\O'Brien\notes.md"],
            &[r"C:\a`b\c.md", "--flag", "-psn"],
            &["C:/Users/me/forward/slashes.md", r"\\server\share\x.md"],
            &[r"C:\ends with backslash\"],
            &[r#"say "hi" /S"#],
        ];
        for original in originals {
            let mut parameters = vec!["/P".to_owned(), "/UPDATE".to_owned(), "/R".to_owned()];
            parameters.push("/ARGS".to_owned());
            parameters.extend(original.iter().map(|arg| nsis::escape(arg)));
            parameters.extend(INSTALLER_ARGS.map(str::to_owned));
            let parameters = parameters.join(" ");
            assert!(nsis::get_option(&parameters, "/R").is_some());
            let launch = nsis::get_option(&parameters, "/ARGS").unwrap();
            let argv = nsis::command_line_to_argv(&launch);
            assert_eq!(
                argv.last().map(String::as_str),
                Some(UPDATED),
                "{parameters}"
            );
        }
    }

    /// Models of the code on the other side, for the test above.
    mod nsis {
        /// tauri-plugin-updater's `escape_nsis_current_exe_arg`: quotes arguments with a space,
        /// a tab or a `/`, with backslashes doubled before quotes as Windows reads them.
        pub fn escape(arg: &str) -> String {
            let quote = arg.is_empty() || arg.contains([' ', '\t', '/']);
            let mut out = String::new();
            if quote {
                out.push('"');
            }
            let mut backslashes = 0;
            for c in arg.chars() {
                if c == '\\' {
                    backslashes += 1;
                } else {
                    if c == '"' {
                        out.extend(std::iter::repeat_n('\\', backslashes + 1));
                    }
                    backslashes = 0;
                }
                out.push(c);
            }
            if quote {
                out.extend(std::iter::repeat_n('\\', backslashes));
                out.push('"');
            }
            out
        }

        /// NSIS's `GetOptions` (Include/FileFunc.nsh): the text after `option`, up to the next
        /// `/` outside "", '' or `` quotes, trimmed, without quotes around all of it.
        pub fn get_option(parameters: &str, option: &str) -> Option<String> {
            let chars: Vec<char> = parameters.chars().collect();
            let name: Vec<char> = option[1..].to_lowercase().chars().collect();
            let mut quote = None;
            let mut start = None;
            let mut i = 0;
            while i < chars.len() {
                let c = chars[i];
                match quote {
                    Some(open) if c == open => quote = None,
                    Some(_) => {}
                    None if matches!(c, '"' | '\'' | '`') => quote = Some(c),
                    None if c == '/' => {
                        if start.is_some() {
                            break;
                        }
                        let word: String = chars[i + 1..].iter().take(name.len()).collect();
                        if word.to_lowercase().chars().eq(name.iter().copied()) {
                            i += 1 + name.len();
                            while chars.get(i) == Some(&' ') {
                                i += 1;
                            }
                            start = Some(i);
                            quote = None;
                            continue;
                        }
                    }
                    None => {}
                }
                i += 1;
            }
            let value: String = chars[start?..i].iter().collect();
            let value = value.trim_end_matches(' ');
            let (first, last) = (value.chars().next(), value.chars().last());
            let quoted =
                value.len() >= 2 && first == last && matches!(first, Some('"' | '\'' | '`'));
            Some(if quoted {
                value[1..value.len() - 1].to_owned()
            } else {
                value.to_owned()
            })
        }

        /// How a Windows program splits its command line: spaces separate arguments outside
        /// quotes; 2n backslashes before a quote are n and the quote counts, 2n+1 are n and a
        /// literal quote.
        pub fn command_line_to_argv(line: &str) -> Vec<String> {
            let mut args = Vec::new();
            let mut current = String::new();
            let mut in_arg = false;
            let mut quoted = false;
            let mut chars = line.chars().peekable();
            while let Some(c) = chars.next() {
                match c {
                    '\\' => {
                        let mut count = 1;
                        while chars.peek() == Some(&'\\') {
                            chars.next();
                            count += 1;
                        }
                        if chars.peek() == Some(&'"') {
                            current.extend(std::iter::repeat_n('\\', count / 2));
                            if count % 2 == 1 {
                                chars.next();
                                current.push('"');
                            }
                        } else {
                            current.extend(std::iter::repeat_n('\\', count));
                        }
                        in_arg = true;
                    }
                    '"' => {
                        quoted = !quoted;
                        in_arg = true;
                    }
                    ' ' | '\t' if !quoted => {
                        if in_arg {
                            args.push(std::mem::take(&mut current));
                            in_arg = false;
                        }
                    }
                    c => {
                        current.push(c);
                        in_arg = true;
                    }
                }
            }
            if in_arg {
                args.push(current);
            }
            args
        }
    }

    #[test]
    fn the_page_sends_tabs_and_what_it_was_asked_to_open() {
        let request: InstallRequest =
            serde_json::from_str(r#"{"open":null,"tabs":["a.md"],"active":"a.md"}"#).unwrap();
        assert_eq!(request.open, None);
        assert_eq!(request.tabs.tabs, ["a.md"]);
        assert_eq!(request.tabs.active.as_deref(), Some("a.md"));
    }
}
