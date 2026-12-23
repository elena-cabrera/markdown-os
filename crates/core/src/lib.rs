//! The Markdown-OS workspace on disk, shared by the desktop app and the `markdown-os` command.
//!
//! [`Workspace`] implements the file semantics behind `packages/app/src/platform/types.ts`:
//! listing, reading with a content revision, atomic writes with conflict detection, confined
//! create / rename / delete, images and watching. It has no async runtime and no UI.

mod api;
mod atomic;
mod error;
mod image;
mod list;
mod path;
mod state;
#[cfg(feature = "tiff")]
mod tiff;
mod watch;
mod workspace;

pub use api::{Boot, Doc, Os, WatchEvent, WorkspaceInfo, WorkspaceKind};
pub use error::{Error, ErrorCode, Result};
pub use image::{ImageType, MAX_IMAGE_BYTES};
pub use state::{MAX_DOC_BYTES, revision};
pub use watch::Watch;
pub use workspace::{ResolvedImage, Workspace};
