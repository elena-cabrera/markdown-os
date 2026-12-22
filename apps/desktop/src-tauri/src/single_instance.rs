//! One running app per user on macOS. Finder and `open` already reuse the running app; this covers
//! launching the binary itself, for example several at once from a script. The first process to
//! lock `instance.lock` in the app's cache folder serves `instance.sock`; any later one hands it
//! its working directory and arguments, then exits before Tauri starts. A later launch without a
//! file in its arguments may have been given one by Launch Services (`open -n`): it waits for
//! that first (see `launch_files.rs`).
//!
//! Both files live in the user's own Library, so other users can neither take the socket nor
//! read what is sent over it. The lock is released by the system when the process ends, however
//! it ends, so a crash never leaves the app unable to start.

use std::ffi::OsString;
use std::fs::{self, File, TryLockError};
use std::io::{self, Read, Write};
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::{Duration, Instant};

use crate::{launch, launch_files};

/// How long a later process keeps trying while the first one is still starting or quitting.
const HANDOVER_TIMEOUT: Duration = Duration::from_secs(3);
const RETRY: Duration = Duration::from_millis(20);

pub enum Claim {
    /// This process is the app; it listens for later launches.
    First(Primary),
    /// The running app has the arguments; this process should exit.
    HandedOver,
    /// Neither worked (no cache folder, say): run on its own.
    Alone,
}

pub struct Primary {
    /// Held for the life of the process.
    lock: File,
    listener: UnixListener,
}

pub fn claim(identifier: &str) -> Claim {
    let Some(dir) = std::env::var_os("HOME")
        .map(|home| Path::new(&home).join("Library/Caches").join(identifier))
    else {
        return Claim::Alone;
    };
    if std::env::var_os(ALONE).is_some() {
        return Claim::Alone;
    }
    let mut started_appkit = None;
    let claim = claim_in(&dir, || {
        let (args, appkit) = launch_args();
        if appkit {
            started_appkit = Some(args.clone());
        }
        args
    })
    .unwrap_or_else(|error| {
        eprintln!("markdown-os: single instance unavailable: {error}");
        Claim::Alone
    });
    match (claim, started_appkit) {
        // The app that held the lock quit meanwhile: let go of it, for the new image to claim.
        (Claim::First(primary), Some(args)) => {
            drop(primary);
            restart(args, false)
        }
        (Claim::Alone, Some(args)) => restart(args, true),
        (claim, _) => claim,
    }
}

/// Set in a process that `restart` started to run on its own, without asking again.
const ALONE: &str = "MARKDOWN_OS_ALONE";

/// What a later launch hands over: its arguments, or else the files Launch Services gave it.
/// True when AppKit was started to look for those.
fn launch_args() -> (Vec<OsString>, bool) {
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    let cwd = std::env::current_dir().unwrap_or_default();
    if launch::target_from_args(args.iter().cloned(), &cwd).is_some() {
        return (args, false);
    }
    let files = launch_files::launched_with();
    if files.is_empty() {
        (args, true)
    } else {
        (
            files.into_iter().map(PathBuf::into_os_string).collect(),
            true,
        )
    }
}

/// AppKit has finished launching, so Tauri could never start in this process: starts a fresh
/// image of this binary in its place, with the files it was given.
fn restart(args: Vec<OsString>, alone: bool) -> ! {
    let error = match std::env::current_exe() {
        Ok(exe) => {
            let mut command = Command::new(exe);
            command.args(args);
            if alone {
                command.env(ALONE, "1");
            }
            command.exec()
        }
        Err(error) => error,
    };
    eprintln!("markdown-os: cannot start: {error}");
    std::process::exit(1);
}

/// `args` gives what a later launch hands over; it is only called when one is needed.
fn claim_in(dir: &Path, args: impl FnOnce() -> Vec<OsString>) -> io::Result<Claim> {
    let mut args = Some(args);
    let mut handed: Option<Vec<OsString>> = None;
    fs::create_dir_all(dir)?;
    let lock = File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(dir.join("instance.lock"))?;
    let socket = dir.join("instance.sock");
    let deadline = Instant::now() + HANDOVER_TIMEOUT;
    loop {
        match lock.try_lock() {
            Ok(()) => {
                // A socket left by an app that ended without cleaning up.
                let _ = fs::remove_file(&socket);
                let listener = UnixListener::bind(&socket)?;
                return Ok(Claim::First(Primary { lock, listener }));
            }
            Err(TryLockError::WouldBlock) => {
                let message = handed
                    .get_or_insert_with(|| args.take().map(|args| args()).unwrap_or_default());
                if hand_over(&socket, message).is_ok() {
                    return Ok(Claim::HandedOver);
                }
            }
            Err(TryLockError::Error(error)) => return Err(error),
        }
        // The first app holds the lock but is not listening yet, or is quitting.
        if Instant::now() >= deadline {
            return Ok(Claim::Alone);
        }
        thread::sleep(RETRY);
    }
}

/// The working directory, then each argument, each ended by NUL.
fn hand_over(socket: &Path, args: &[OsString]) -> io::Result<()> {
    let mut stream = UnixStream::connect(socket)?;
    let cwd = std::env::current_dir().unwrap_or_default();
    let mut message = Vec::new();
    for part in std::iter::once(cwd.as_os_str()).chain(args.iter().map(OsString::as_os_str)) {
        message.extend_from_slice(part.as_bytes());
        message.push(0);
    }
    stream.write_all(&message)
}

impl Primary {
    /// Calls `launched` with the arguments and working directory of every later launch.
    pub fn listen(self, launched: impl Fn(Vec<OsString>, PathBuf) + Send + 'static) {
        thread::spawn(move || {
            let _held = self.lock;
            for mut stream in self.listener.incoming().flatten() {
                let mut message = Vec::new();
                if stream.read_to_end(&mut message).is_err() {
                    continue;
                }
                if let Some((cwd, args)) = parse(&message) {
                    launched(args, cwd);
                }
            }
        });
    }
}

fn parse(message: &[u8]) -> Option<(PathBuf, Vec<OsString>)> {
    let mut parts = message
        .strip_suffix(&[0])?
        .split(|&byte| byte == 0)
        .map(|part| OsString::from_vec(part.to_vec()));
    let cwd = PathBuf::from(parts.next()?);
    Some((cwd, parts.collect()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_second_claim_hands_its_arguments_to_the_first() {
        let dir = tempfile::tempdir().unwrap();
        let Claim::First(primary) = claim_in(dir.path(), Vec::new).unwrap() else {
            panic!("the first claim should win");
        };
        let (sender, received) = std::sync::mpsc::channel();
        primary.listen(move |args, cwd| sender.send((args, cwd)).unwrap());
        assert!(matches!(
            claim_in(dir.path(), Vec::new).unwrap(),
            Claim::HandedOver
        ));
        let (_, cwd) = received.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(cwd, std::env::current_dir().unwrap());
    }

    #[test]
    fn claims_racing_each_other_find_one_first() {
        let dir = tempfile::tempdir().unwrap();
        let claims: Vec<Claim> = thread::scope(|scope| {
            let racers: Vec<_> = (0..8)
                .map(|_| scope.spawn(|| claim_in(dir.path(), Vec::new).unwrap()))
                .collect();
            racers
                .into_iter()
                .map(|racer| racer.join().unwrap())
                .collect()
        });
        let first = claims
            .iter()
            .filter(|claim| matches!(claim, Claim::First(_)))
            .count();
        assert_eq!(first, 1);
    }

    #[test]
    fn a_stale_socket_does_not_stop_the_app() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("instance.sock"), "").unwrap();
        assert!(matches!(
            claim_in(dir.path(), Vec::new).unwrap(),
            Claim::First(_)
        ));
    }

    #[test]
    fn messages_keep_bytes_that_are_not_utf8() {
        let message = b"/work\0a.md\0caf\xe9.md\0";
        let (cwd, args) = parse(message).unwrap();
        assert_eq!(cwd, PathBuf::from("/work"));
        assert_eq!(
            args,
            [
                OsString::from("a.md"),
                OsString::from_vec(b"caf\xe9.md".to_vec())
            ]
        );
        assert_eq!(parse(b"no terminator"), None);
    }
}
