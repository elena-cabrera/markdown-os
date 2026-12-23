//! State shared by commands, menus and window events.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use markdown_os_core::{Boot, Error, ErrorCode, Result, Workspace};

use crate::events::{Events, lock};
use crate::launch::Prewarm;
use crate::lifecycle::Closing;
use crate::session::{self, Opened, Session};

pub struct Shell {
    session: Mutex<Option<Session>>,
    events: Arc<Events>,
    launch: Mutex<Launch>,
    pub closing: Closing,
    /// The window has been shown once: the page painted, or the fallback timer fired.
    shown: AtomicBool,
}

enum Launch {
    /// Before the window exists, a path to open becomes the content of its first paint.
    Waiting(Option<Prewarm>),
    Started,
}

impl Shell {
    pub fn new() -> Self {
        Self {
            session: Mutex::default(),
            events: Arc::default(),
            launch: Mutex::new(Launch::Waiting(None)),
            closing: Closing::default(),
            shown: AtomicBool::new(false),
        }
    }

    pub fn events(&self) -> &Arc<Events> {
        &self.events
    }

    /// Before the window exists: open `path` at launch. False once the app has started.
    /// Only macOS hands paths over before launch is done (`RunEvent::Opened`).
    #[cfg(target_os = "macos")]
    pub fn launch_with(&self, path: &Path) -> bool {
        match &mut *lock(&self.launch) {
            Launch::Started => false,
            Launch::Waiting(Some(_)) => true,
            Launch::Waiting(waiting) => {
                *waiting = Some(Prewarm::open(path.to_path_buf(), Arc::clone(&self.events)));
                true
            }
        }
    }

    /// Installs the launch workspace and returns the payload of the first paint.
    pub fn start(&self, from_args: Option<Prewarm>) -> Boot {
        let previous = std::mem::replace(&mut *lock(&self.launch), Launch::Started);
        let queued = match previous {
            Launch::Waiting(queued) => queued,
            Launch::Started => None,
        };
        let opened = from_args.or(queued).and_then(|prewarm| {
            prewarm
                .finish()
                .map_err(|error| eprintln!("markdown-os: {error}"))
                .ok()
        });
        match opened {
            Some(Opened { session, boot }) => {
                *lock(&self.session) = Some(session);
                boot
            }
            None => session::empty_boot(),
        }
    }

    pub fn workspace(&self) -> Result<Arc<Workspace>> {
        lock(&self.session)
            .as_ref()
            .map(|session| Arc::clone(&session.workspace))
            .ok_or_else(|| Error::new(ErrorCode::Unsupported, "No file or folder is open."))
    }

    /// The open file or folder.
    pub fn location(&self) -> Option<PathBuf> {
        lock(&self.session)
            .as_ref()
            .and_then(|session| session.workspace.info().location)
            .map(PathBuf::from)
    }

    pub fn boot(&self) -> Boot {
        match &*lock(&self.session) {
            Some(session) => session::current_boot(session),
            None => session::empty_boot(),
        }
    }

    /// Replaces the workspace with the one at `path`. Blocks on the disk.
    pub fn open(&self, path: &Path) -> Result<Boot> {
        let Opened { session, boot } = session::open(path, &self.events, false)?;
        // The old watcher stops outside the lock.
        let previous = lock(&self.session).replace(session);
        drop(previous);
        Ok(boot)
    }

    pub fn close(&self) -> Boot {
        let previous = lock(&self.session).take();
        drop(previous);
        session::empty_boot()
    }

    /// True the first time only.
    pub fn mark_shown(&self) -> bool {
        !self.shown.swap(true, Ordering::SeqCst)
    }

    pub fn is_shown(&self) -> bool {
        self.shown.load(Ordering::SeqCst)
    }
}
