//! An open workspace: the files and the watcher that reports changes to them.

use std::path::Path;
use std::sync::Arc;

use markdown_os_core::{Boot, Os, Result, Watch, Workspace, WorkspaceInfo, WorkspaceKind};

use crate::events::Events;

pub struct Session {
    pub workspace: Arc<Workspace>,
    /// Stops watching when the session is replaced.
    _watch: Option<Watch>,
}

/// A session and the boot payload that shows it.
pub struct Opened {
    pub session: Session,
    pub boot: Boot,
}

/// Opens the file or folder at `path`. With `read_doc`, a file workspace's document is read
/// into the boot payload. A document that cannot be read (not UTF-8, too large) is left out:
/// the page reads it again and shows why it failed.
pub fn open(path: &Path, events: &Arc<Events>, read_doc: bool) -> Result<Opened> {
    let workspace = Arc::new(Workspace::open(path)?);
    let info = workspace.info();
    let (files, doc) = match (&info.kind, &info.file) {
        (WorkspaceKind::Folder, _) => (Some(workspace.list()), None),
        (WorkspaceKind::File, Some(file)) if read_doc => (None, workspace.read(file).ok()),
        _ => (None, None),
    };
    let sink = Arc::clone(events);
    // Without a watcher the app still works; it only misses changes made by other programs.
    let watch = workspace
        .watch(move |event| sink.send(&event))
        .map_err(|error| eprintln!("markdown-os: {error}"))
        .ok();
    Ok(Opened {
        boot: boot(info, files, doc),
        session: Session {
            workspace,
            _watch: watch,
        },
    })
}

pub fn empty_boot() -> Boot {
    let info = WorkspaceInfo {
        kind: WorkspaceKind::Empty,
        location: None,
        file: None,
    };
    boot(info, None, None)
}

/// The payload of an open session without its document, which the page then reads itself.
pub fn current_boot(session: &Session) -> Boot {
    let info = session.workspace.info();
    let files = (info.kind == WorkspaceKind::Folder).then(|| session.workspace.list());
    boot(info, files, None)
}

fn boot(
    workspace: WorkspaceInfo,
    files: Option<Vec<String>>,
    doc: Option<markdown_os_core::Doc>,
) -> Boot {
    Boot {
        workspace,
        files,
        doc,
        app_version: env!("CARGO_PKG_VERSION").to_owned(),
        os: Os::current(),
    }
}
