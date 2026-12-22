//! One running app per user on macOS. Finder and `open` already reuse the running app; this covers
//! launching the binary itself, for example several at once from a script. The first process to
//! lock `instance.lock` in the app's cache folder serves `instance.sock`; any later one hands it
//! its working directory and arguments, then exits before Tauri starts.
//!
//! Both files live in the user's own Library, so other users can neither take the socket nor
//! read what is sent over it. The lock is released by the system when the process ends, however
//! it ends, so a crash never leaves the app unable to start.

use std::ffi::OsString;
use std::fs::{self, File, TryLockError};
use std::io::{self, Read, Write};
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::{Duration, Instant};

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
    claim_in(&dir).unwrap_or_else(|error| {
        eprintln!("markdown-os: single instance unavailable: {error}");
        Claim::Alone
    })
}

fn claim_in(dir: &Path) -> io::Result<Claim> {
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
                if hand_over(&socket).is_ok() {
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

/// The working directory, then each argument after the program name, each ended by NUL.
fn hand_over(socket: &Path) -> io::Result<()> {
    let mut stream = UnixStream::connect(socket)?;
    let cwd = std::env::current_dir().unwrap_or_default();
    let mut message = Vec::new();
    for part in std::iter::once(cwd.into_os_string()).chain(std::env::args_os().skip(1)) {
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
        let Claim::First(primary) = claim_in(dir.path()).unwrap() else {
            panic!("the first claim should win");
        };
        let (sender, received) = std::sync::mpsc::channel();
        primary.listen(move |args, cwd| sender.send((args, cwd)).unwrap());
        assert!(matches!(claim_in(dir.path()).unwrap(), Claim::HandedOver));
        let (_, cwd) = received.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(cwd, std::env::current_dir().unwrap());
    }

    #[test]
    fn claims_racing_each_other_find_one_first() {
        let dir = tempfile::tempdir().unwrap();
        let claims: Vec<Claim> = thread::scope(|scope| {
            let racers: Vec<_> = (0..8)
                .map(|_| scope.spawn(|| claim_in(dir.path()).unwrap()))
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
        assert!(matches!(claim_in(dir.path()).unwrap(), Claim::First(_)));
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
