//! Hands URLs and folders to the desktop: the default browser, Finder or Explorer.

use std::env;
use std::io;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::thread;

/// Opens `url` in the program named by `BROWSER`, like Python's `webbrowser`, or else the default browser.
pub fn open_url(url: &str) -> io::Result<()> {
    let mut command = match env::var_os("BROWSER").filter(|browser| !browser.is_empty()) {
        Some(browser) => Command::new(browser),
        None => default_opener(),
    };
    command.arg(url);
    run_detached(command)
}

/// Shows a file selected in its folder, or a folder, in the system file manager.
pub fn reveal(path: &Path, is_file: bool) -> io::Result<()> {
    run_detached(reveal_command(path, is_file))
}

fn run_detached(mut command: Command) -> io::Result<()> {
    let child = command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    reap(child);
    Ok(())
}

/// Waits for the child in the background so it does not linger as a zombie.
fn reap(mut child: Child) {
    thread::spawn(move || child.wait());
}

#[cfg(target_os = "macos")]
fn default_opener() -> Command {
    Command::new("open")
}

#[cfg(windows)]
fn default_opener() -> Command {
    let mut command = Command::new("rundll32");
    command.arg("url.dll,FileProtocolHandler");
    command
}

#[cfg(not(any(target_os = "macos", windows)))]
fn default_opener() -> Command {
    Command::new("xdg-open")
}

#[cfg(target_os = "macos")]
fn reveal_command(path: &Path, is_file: bool) -> Command {
    let mut command = Command::new("open");
    if is_file {
        command.arg("-R");
    }
    command.arg(path);
    command
}

#[cfg(windows)]
fn reveal_command(path: &Path, is_file: bool) -> Command {
    use std::os::windows::process::CommandExt;
    let mut command = Command::new("explorer");
    if is_file {
        // Explorer parses `/select,"<path>"` itself, so the quotes must reach it verbatim.
        command.raw_arg(format!("/select,\"{}\"", path.display()));
    } else {
        command.arg(path);
    }
    command
}

#[cfg(not(any(target_os = "macos", windows)))]
fn reveal_command(path: &Path, is_file: bool) -> Command {
    let mut command = Command::new("xdg-open");
    command.arg(if is_file {
        path.parent().unwrap_or(path)
    } else {
        path
    });
    command
}
